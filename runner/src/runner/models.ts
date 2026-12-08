// A model's and an effort level's names, as a thread's chips show them.
// Split out of runner.ts (24 Nov 2026) so its parts under runner/ can use them
// without importing runner.ts back (mikecann-lint's no-import-cycle).
import type { Account, EffortLevel, ModelChoice, Provider, UsageWindow } from '../protocol.ts';
import { ErrorCode, RpcError } from '../protocol.ts';
import { stripModelSuffix } from '../accounts.ts';
import { accountRoom, MIN_ROOM_PERCENT } from '../usage.ts';

// Routing can stop before creating a thread so the caller can wait for
// just the catalogs it needs, then re-evaluate the pick.
export class ModelListsPending extends RpcError {
  readonly accountIds: string[];

  constructor(accounts: Account[]) {
    super(ErrorCode.busy, "Couldn't confirm which login offers that model while model lists are unavailable. Try again, or choose the default model.");
    this.name = 'ModelListsPending';
    this.accountIds = accounts.map((a) => a.id);
  }
}

// Claude's own ids: its aliases, and anything starting claude- (with or
// without a [1m] suffix).
export function isClaudeModel(id: string): boolean {
  const bare = stripModelSuffix(id).toLowerCase();
  return ['opus', 'sonnet', 'haiku', 'default', 'opusplan'].includes(bare) || bare.startsWith('claude-');
}

export function nativeModelProvider(id: string): Provider | undefined {
  if (isClaudeModel(id)) return 'claude';
  if (id.startsWith('gpt-')) return 'codex';
  return undefined;
}

// The account's row for a model id, matched by picker id or full id.
export function modelRow(account: Account, model: string | undefined): ModelChoice | undefined {
  if (!model) return undefined;
  return pickerModelRow(account, model) ?? account.models?.find((m) => m.model === model);
}

export function pickerModelRow(account: Account, model: string): ModelChoice | undefined {
  return account.models?.find((m) => m.id === model);
}

export function explicitModelKind(account: Account, model: string): 'unresolved' | 'pickerId' | 'modelId' {
  if (account.models === undefined) return 'unresolved';
  return pickerModelRow(account, model) ? 'pickerId' : 'modelId';
}

// The pickers send the id, which can also be another row's resolved model.
export function modelAccounts(accounts: Account[], model: string): Account[] {
  const exact = accounts.filter((a) => pickerModelRow(a, model));
  return exact.length ? exact : accounts.filter((a) => modelRow(a, model));
}

export function isExhaustedModelWindow(window: UsageWindow, now: number): boolean {
  return window.kind === 'weekly_model' && window.remainingPercent < MIN_ROOM_PERCENT
    && !(window.resetsAt && Date.parse(window.resetsAt) <= now);
}

export type AntigravityModelGroup = 'gemini' | 'claude_gpt';

// Antigravity CLI (`agy`) exposes two quota groups on one login:
// Gemini Models (Weekly / 5-hour) and Claude and GPT models (Weekly Claude
// and GPT / 5-hour Claude and GPT).
export function antigravityModelGroup(account: Account, model: string): AntigravityModelGroup | undefined {
  if (account.provider !== 'antigravity') return undefined;
  const row = modelRow(account, model);
  const id = stripModelSuffix(row?.model ?? model).toLowerCase();
  const title = (row?.title ?? '').toLowerCase();
  if (/^(?:claude|gpt)(?:$|-)/.test(id) || /\b(?:claude|gpt)\b/.test(title)) return 'claude_gpt';
  if (/^(?:gemini|orchestrator)(?:$|-)/.test(id) || /\b(?:gemini|orchestrator)\b/.test(title)) return 'gemini';
  return undefined;
}

export function antigravityGroupWindows(account: Account, group: AntigravityModelGroup): UsageWindow[] {
  const windows = account.usage?.windows ?? [];
  if (group === 'gemini') return windows.filter((w) => w.kind === 'weekly' || w.kind === 'five_hour');
  return windows.filter((w) => /^(?:weekly|5-hour)\s+claude\b/i.test(w.title));
}

function windowExhaustedAt(w: UsageWindow, now: number): boolean {
  return w.remainingPercent < MIN_ROOM_PERCENT && !(w.resetsAt && Date.parse(w.resetsAt) <= now);
}

// Whether Antigravity's OTHER quota group (Gemini vs Claude/GPT) is offered by
// this login and currently has room, so a mid-turn usageLimit in `group` should
// only exhaust `group` instead of blocking the entire login.
export function antigravityOtherGroupRunnable(account: Account, group: AntigravityModelGroup, now: number): boolean {
  if (account.provider !== 'antigravity') return false;
  const other: AntigravityModelGroup = group === 'gemini' ? 'claude_gpt' : 'gemini';
  // PAR only serves Gemini models: never treat Claude/GPT as runnable when the
  // account's published catalog contains no Claude/GPT models.
  if (other === 'claude_gpt' && account.models !== undefined && !account.models.some((m) => antigravityModelGroup(account, m.id) === 'claude_gpt')) {
    return false;
  }
  const windows = antigravityGroupWindows(account, other);
  return windows.length > 0 && windows.every((w) => !windowExhaustedAt(w, now));
}

// When a reading carries both Antigravity quota groups (Gemini and Claude/GPT),
// returns the better of the two groups' rooms so a recovery in either group
// lifts a whole-login ranDry block.
export function antigravityBestGroupRoom(windows: UsageWindow[]): number | undefined {
  const gemini = windows.filter((w) => w.kind === 'weekly' || w.kind === 'five_hour');
  const claude = windows.filter((w) => /^(?:weekly|5-hour)\s+claude\b/i.test(w.title));
  if (!gemini.length || !claude.length) return undefined;
  return Math.max(
    Math.min(...gemini.map((w) => w.remainingPercent)),
    Math.min(...claude.map((w) => w.remainingPercent)),
  );
}

// Effective room for a specific model on an account: on Antigravity, uses the
// model's own quota group (Gemini vs Claude and GPT) so exhausting one group
// never misreports room for the other.
export function accountRoomForModel(account: Account, model: string | undefined, now: number): number | undefined {
  if (account.provider === 'antigravity' && model) {
    const group = antigravityModelGroup(account, model);
    if (group) {
      const windows = antigravityGroupWindows(account, group);
      if (!windows.length) return undefined;
      return Math.min(...windows.map((w) => (w.resetsAt && Date.parse(w.resetsAt) <= now ? 100 : w.remainingPercent)));
    }
  }
  return accountRoom(account);
}

// Claude reports these separate weekly quotas by family, not by picker ID;
// Antigravity CLI reports separate 5-hour and weekly quotas for Gemini vs
// Claude and GPT models.
export function exhaustedModelWindow(account: Account, model: string, now: number): UsageWindow | undefined {
  if (account.provider === 'antigravity') {
    const group = antigravityModelGroup(account, model);
    if (!group) return undefined;
    const dry = antigravityGroupWindows(account, group).filter((w) => windowExhaustedAt(w, now));
    if (!dry.length) return undefined;
    return dry.sort((a, b) => (Date.parse(b.resetsAt ?? '') || 0) - (Date.parse(a.resetsAt ?? '') || 0))[0];
  }
  if (account.provider !== 'claude') return undefined;
  const id = stripModelSuffix(modelRow(account, model)?.model ?? model).toLowerCase();
  const family = /^(?:claude-)?(fable|opus|sonnet)(?:$|-)/.exec(id)?.[1];
  if (!family) return undefined;
  return account.usage?.windows.find((w) => w.title.toLowerCase() === `weekly ${family}` && isExhaustedModelWindow(w, now));
}

// Whether a login can run a turn with `model` right now. On Antigravity, a
// model in one quota group (e.g. Claude Sonnet) stays runnable while only the
// other group (Gemini) is at its limit, and stops when its own group is dry.
// Other providers keep the standard login-level room check (Claude handles its
// separate model windows via exhaustedModelWindow + scheduleFallbackModel).
export function modelLoginOk(account: Account, model: string | undefined, now: number): boolean {
  if (account.usage?.blocked || account.signedOut || account.planEnded) return false;
  if (account.provider === 'antigravity' && model && antigravityModelGroup(account, model)) {
    const room = accountRoomForModel(account, model, now);
    return room === undefined || room >= MIN_ROOM_PERCENT;
  }
  const room = accountRoom(account);
  return room === undefined || room >= MIN_ROOM_PERCENT;
}

export function modelTitle(account: Account, model: string): string {
  return modelRow(account, model)?.title ?? model;
}

const EFFORT_TITLES: Record<EffortLevel, string> = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max', ultra: 'Ultra' };

export function effortTitle(e: EffortLevel): string {
  return EFFORT_TITLES[e] ?? e;
}
