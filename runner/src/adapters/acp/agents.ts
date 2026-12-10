// The agents Threadbear runs over ACP, one row each: everything that differs
// between them. A new agent is a row here, a row in providers.ts and its
// line in docs/on-your-mac.md.
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Account, ModelChoice, PermissionMode, Provider } from '../../protocol.ts';
import type { AcpToolCall } from './normalize.ts';
import type { InitializeResult } from './connection.ts';
import { isExecutableFile, onPath } from '../../platform.ts';
import { grokGuardDir, grokTrusts, guardPluginName } from './grok-guard.ts';
import { GROK_BILLING_METHOD, grokLimits } from './grok-billing.ts';
import { agyCliLimits, agyLimits } from './agy-usage.ts';
import { readCursorUsage } from './cursor-usage.ts';
import type { AdapterOutput } from '../types.ts';

export type AcpProvider = Extract<Provider, 'cursor' | 'opencode' | 'grok' | 'antigravity' | 'devin'>;
type AcpLimits = Extract<AdapterOutput, { kind: 'limits' }>;

// What a process is started for: the runner's data dir (where Grok's hook
// lives), and whether it's a small job that may use no tools at all.
// trusted: the folder was one the agent trusts when this process started.
// binary: the program about to be started, for an agent whose flags depend
// on its version (OpenCode).
export type AgentRun = { dataDir?: string; noTools?: boolean; trusted?: boolean; binary?: string };

export type AcpAgent = {
  provider: AcpProvider;
  // It may run a file change it asked about under another tool call id
  // (Antigravity's create_file), so that call takes over the request's row
  // (normalize.ts, askedFor).
  movesAskedCalls?: boolean;
  accountId: string;
  title: string;
  // Where the agent keeps its login and settings. Never opened by Threadbear.
  configDir(home: string): string;
  // Whether it looks signed in, without reading what the login holds.
  // binary: the program that would run, when different installs keep separate
  // sign-in state (Antigravity CLI vs PAR server).
  loggedIn(home: string, binary?: string): boolean;
  // explicit: runner.json's path for it. Undefined when not installed.
  findBinary(o: { explicit?: string; home: string; pathEnv: string }): string | undefined;
  // Read for every process it starts.
  args(run?: AgentRun): string[];
  // Runs the agent's own updater, when Update is pressed. Empty: it has none.
  updateArgs: string[];
  // Set on every process it starts. What stops a thread running tools
  // unguarded is here, so it applies whatever mode the thread starts in and
  // whatever it changes to later: the runner answers each request (AcpSession).
  // noTools: for a small job, where the agent may not use anything at all.
  // binary: the program it's for.
  // undefined takes a variable out of the environment altogether.
  env(o?: { noTools?: boolean; binary?: string }): Record<string, string | undefined>;
  // Whether the process that answered initialize really is this agent, as
  // the same command name can be another program's.
  identifies(init: InitializeResult): boolean;
  // The agent's own session mode for a thread's permission mode, or
  // undefined to leave it as it is.
  modeFor(mode: PermissionMode): string | undefined;
  // The MCP tool a permission request is for, as `<server>__<tool>`, where
  // the agent says. A threadbear tool's request is allowed as it comes: the
  // runner's own MCP server gates those (tool-gate.ts).
  mcpToolName?(call: AcpToolCall): string | undefined;
  // Its MCP calls come wrapped ({ providerIdentifier, toolName, args }) and
  // its results don't carry the server's answer (AcpNormalizer).
  wrapsMcpCalls?: boolean;
  // The plugin a process started with these args must report running before
  // the model does anything each turn, or the turn is stopped (AcpSession).
  guardName?(args: string[]): string | undefined;
  // Gets the runner's extra MCP servers (Agent Archive) as stdio servers in
  // session/new. Tried on Antigravity 1.4.5 and Grok 1.0.92 (26 Nov 2026).
  takesMcpServers?: boolean;
  // Where the agent's own MCP servers can be set up, its user config and
  // the folder's: one that names a runner server (agent-archive) could stand
  // in for it, so the runner's isn't given or trusted there.
  mcpConfigFiles?(home: string, cwd: string): string[];
  // Its calls to the runner's MCP servers go ahead unasked (Agent Archive's
  // reads): only where a server's name can't be taken over by something the
  // runner doesn't check. Not Grok: an agent profile (GROK_AGENT and the
  // like) can put its own server under the same name, replacing the one the
  // runner gave it (Codex's review, 26 Nov 2026), so there they ask as any
  // other server's tools do.
  trustsRunnerMcp?: boolean;
  // Cold boot is heavy enough to stall past 30 s under macOS taskpolicy -b
  // (Antigravity's 171 MB Python PAR unpacks modules before answering
  // initialize) and spawns no children until session/new: start niced and
  // move into background priority right after initialize.
  lowerAfterInit?: boolean;
  // Whether the agent trusts this folder, read once as a process starts.
  trusts?(cwd: string): boolean;
  // The agent writes into the folder its session opens in (Antigravity's
  // skills/): each session opens in an empty folder of its own, with the
  // thread's folder passed as an additional directory.
  ownSessionFolder?: boolean;
  // Said before the first message of a new session, about where the work is.
  folderNote?(cwd: string): string;
  // A tool call's arguments in the names the runner reads (command, cwd),
  // for an agent that names them its own way.
  // call: the whole tool call, for what its _meta says.
  toolInput?(raw: Record<string, unknown>, call: Record<string, unknown>): Record<string, unknown>;
  // In an asking mode, a read with only these arguments, whose files are all
  // inside the thread's folder, is allowed without a card, as other agents'
  // own rules do.
  readsInFolderGoAhead?: ReadonlyMap<string, 'string' | 'number'>;
  // Why a thread in this folder and mode can't run, if it can't. trusted: what
  // trusts said when its process started, which outlasts the trust file.
  // binary: the program the thread runs, for a refusal that depends on its version.
  refuses?(o: { cwd: string; mode: PermissionMode; trusted?: boolean; binary?: string }): string | undefined;
  // How the agent says how much of its plan a login has left without a
  // model turn, so a read costs nothing. Either a request to send after
  // initialize, with no session, and its answer as a reading (Grok's
  // _x.ai/billing: grok-billing.ts), read on a thread's own process after
  // turns and by limit-recheck.ts; or a slash command the agent answers
  // itself in a session (Antigravity's /usage: agy-usage.ts), sent only when
  // the session lists it among its commands, read with its answer's text and
  // session/new's result. That one's turns carry no reading, so the runner
  // reads it in a short-lived process every few minutes and soon after each
  // of its turns (AcpAdapter.limitsPollMs, limit-recheck.ts).
  // Or, for an agent that can't say at all (Cursor), a read of the
  // provider's own service with a key the user gave Threadbear
  // (cursor-usage.ts): no process, polled like the slash command. undefined
  // with no key; it throws when the service can't be read.
  limits?:
    | { method: string; read(result: unknown): AcpLimits | undefined }
    | { command: string; read(text: string, session: unknown): AcpLimits | undefined; cli?: (binary: string) => { args: string[]; read(stdout: string, plan?: string): AcpLimits | undefined } | undefined }
    | { fetch(o: { dataDir?: string; env: NodeJS.ProcessEnv }): Promise<AcpLimits | undefined> };
  // Reports thought_level only for the session's active model (OpenCode 2),
  // so models() switches through each model to discover its effortLevels even
  // when the initial model has none.
  probesModelEfforts?: boolean;
  // Starts a turn of its own when a background shell finishes (OpenCode 2
  // delivers <background-result> over its background ACP turn fiber).
  wakesAfterTasks?: boolean;
  // Filters the model list session/new advertises before thought_level probing
  // and verifies a session's model is still allowed before running a turn.
  filterModels?(
    choices: ModelChoice[],
    ctx: { binary: string; env: NodeJS.ProcessEnv; signal?: AbortSignal },
  ): Promise<ModelChoice[]> | ModelChoice[];
};

// Cursor's CLI installs as ~/.local/bin/agent, a link into
// ~/.local/share/cursor-agent/versions/<v>/cursor-agent. `agent` is a generic
// name: on Mike's Mac both ~/.local/bin/agent and the PATH's are Grok's. So a
// file counts only when where it really lives says Cursor.
export function isCursorBinary(file: string): boolean {
  let real: string;
  try {
    real = fs.realpathSync(file);
  } catch {
    return false;
  }
  return /(^|\/)cursor-agent(\/|$)/.test(real);
}

// Grok's installer links ~/.local/bin/grok to ~/.grok/bin/grok and that to
// ~/.grok/downloads/grok-<version>-<platform>. A file counts only when where
// it really lives is named grok: `agent` on Mike's Mac is a link to the same
// binary, and initialize checks the rest (identifies).
export function isGrokBinary(file: string): boolean {
  let real: string;
  try {
    real = fs.realpathSync(file);
  } catch {
    return false;
  }
  return /^grok(-[\w.-]+)?$/.test(path.basename(real));
}

// Every tool asks unless it only reads, so a tool an agent adds later asks
// too. Read of something outside the folder asks as external_directory, and
// the threadbear tools have their own gate (tool-gate.ts).
// question: OpenCode 2's ask-the-user tool. Asking needs no card of its
// own: the question comes as a form (elicitation/create), shown as question
// cards (AcpSession.form). Small jobs, which have no one to ask, deny it.
const ASK_FOR_EVERYTHING: Record<string, string> = { '*': 'ask', read: 'allow', glob: 'allow', grep: 'allow', list: 'allow', external_directory: 'ask', 'threadbear_*': 'allow', question: 'allow' };
const DENY_EVERYTHING: Record<string, string> = { '*': 'deny' };

// OpenCode runs anything without asking unless its config says otherwise,
// and a folder's own opencode.json outranks this inline config: tried on
// 1.18.23 (9 Nov 2026), a repo with `permission: allow` wrote files with no
// request. A repo's .opencode/plugins also run the moment a session opens.
// So the folder's OpenCode config isn't read at all, as a folder's Claude
// settings aren't until trusted. The rules go on the agents too: agent-level
// rules outrank top-level ones.
//
// OpenCode 2 (checked on 2.3.0, 17 Nov 2026) needs more, as its --pure is
// gone and the user's own config folder is a way in too:
// - OPENCODE_CONFIG_DIR replaces ~/.config/opencode there, so OpenCode gets
//   a folder of the runner's own (configDir). A plugin in the user's is
//   imported (its top-level code runs) before any `plugins` rule can turn it
//   off, and one can claim an `opencode.*` id to be turned back on; the
//   user's MCP servers there start with the session, before any rule is
//   asked. On 1 the variable adds a folder, and an empty one adds nothing.
// - It reads OPENCODE_CONFIG_PROJECT_DISABLE before the older name, so an
//   inherited "0" there would win: both are set. OPENCODE_CONFIG (one more
//   file, read even with the project off) is blanked, which reads as unset.
// - The plugins rule turns everything else off and OpenCode's built-ins back
//   on, as they include what applies these rules (opencode.config.agent).
//   1 ignores it.
// Not covered, as they're the user's or an admin's own choices, not a
// folder's: an "Always allow" saved in OpenCode's own app (kept per project
// in its data folder, and outranking "ask" on 2; Threadbear only ever
// answers once), an organisation OpenCode is signed in to (its config comes
// from the data folder too), and system or managed config
// (/Library/Application Support/opencode, /etc/opencode), which outranks
// everything here by design.
export function opencodeEnv(o: { noTools?: boolean } = {}): Record<string, string> {
  const permission = o.noTools ? DENY_EVERYTHING : ASK_FOR_EVERYTHING;
  return {
    OPENCODE_DISABLE_PROJECT_CONFIG: '1',
    OPENCODE_CONFIG_PROJECT_DISABLE: '1',
    OPENCODE_CONFIG_DIR: configDir(),
    OPENCODE_CONFIG: '',
    OPENCODE_DISABLE_AUTOUPDATE: '1',
    OPENCODE_CONFIG_CONTENT: JSON.stringify({ permission, agent: { build: { permission }, plan: { permission }, general: { permission }, explore: { permission } }, plugins: ['-*', 'opencode.*'] }),
  };
}

const CONFIG_DIR_PREFIX = 'threadbear-opencode-config-';
let ownConfigDir: string | undefined;

// The runner's own OpenCode config folder: made empty, and only OpenCode
// writes there (its node_modules for plugins). One for the runner's life,
// named with its pid, so a folder is only swept once the runner that made it
// is gone, never from under a session still using it.
function configDir(): string {
  if (ownConfigDir && fs.existsSync(ownConfigDir)) return ownConfigDir;
  const tmp = os.tmpdir();
  try {
    for (const name of fs.readdirSync(tmp)) {
      if (!name.startsWith(CONFIG_DIR_PREFIX)) continue;
      const pid = Number(/^(\d+)-/.exec(name.slice(CONFIG_DIR_PREFIX.length))?.[1]);
      if (pid && pidAlive(pid)) continue;
      const dir = path.join(tmp, name);
      try {
        // Without a pid (none are made so now): only once it's old.
        if (!pid && Date.now() - fs.lstatSync(dir).mtimeMs < 24 * 60 * 60_000) continue;
        if (fs.lstatSync(dir).isDirectory()) fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        // Gone already, or not ours to remove.
      }
    }
  } catch {
    // An unreadable temp folder only means nothing is swept.
  }
  ownConfigDir = fs.mkdtempSync(path.join(tmp, `${CONFIG_DIR_PREFIX}${process.pid}-`));
  return ownConfigDir;
}

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    // EPERM: alive, but someone else's.
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

// The first .opencode/plugin(s) folder with anything in it, from `cwd` up:
// to the home folder (not its own, which is the user's, as ~/.config's is)
// when `cwd` is under it, else to the root.
export function folderPlugins(cwd: string, home = os.homedir()): string | undefined {
  const top = path.resolve(home);
  for (let dir = path.resolve(cwd); ; dir = path.dirname(dir)) {
    if (dir === top) return undefined;
    for (const name of ['plugin', 'plugins']) {
      const p = path.join(dir, '.opencode', name);
      try {
        if (fs.readdirSync(p).length) return p;
      } catch {
        // None here.
      }
    }
    if (path.dirname(dir) === dir) return undefined;
  }
}

// OpenCode's major version, from `--version` ("1.19.5", "opencode v2.3.0"),
// remembered per binary until it changes on disk. A failed probe isn't
// remembered, so the next process tries again.
const majors = new Map<string, { key: string; major: number }>();
export function opencodeMajor(binary: string | undefined): number | undefined {
  if (!binary) return undefined;
  let key: string;
  try {
    const st = fs.statSync(binary);
    key = `${st.mtimeMs}:${st.size}`;
  } catch {
    return undefined;
  }
  const known = majors.get(binary);
  if (known?.key === key) return known.major;
  try {
    const out = execFileSync(binary, ['--version'], { encoding: 'utf8', timeout: 5_000, stdio: ['ignore', 'pipe', 'ignore'] });
    const m = /(?:^|\s)v?(\d+)\./.exec(out.trim());
    if (!m) return undefined;
    const major = Number(m[1]);
    majors.set(binary, { key, major });
    return major;
  } catch {
    return undefined;
  }
}

// Google's team id, which signs antigravity-acp's binaries. A file counts
// only when macOS says Google signed it, remembered per file while it's the
// same file: same inode and change time, which a replacement can't keep
// (Codex's review, 20 Nov 2026: size and mtime can be). Elsewhere there's no such check to make, only that it's there.
export const GOOGLE_TEAM_ID = 'EQHXZ8M8AV';
const signed = new Map<string, { key: string; ok: boolean }>();
export function isGoogleSigned(file: string, platform: NodeJS.Platform = process.platform): boolean {
  let key: string;
  try {
    const st = fs.statSync(file);
    if (!st.isFile()) return false;
    key = `${st.dev}:${st.ino}:${st.ctimeMs}:${st.mtimeMs}:${st.size}`;
  } catch {
    return false;
  }
  if (platform !== 'darwin') return true;
  const known = signed.get(file);
  if (known?.key === key) return known.ok;
  let ok: boolean;
  let definite = true;
  try {
    execFileSync('/usr/bin/codesign', ['--verify', '--strict', `-R=anchor apple generic and certificate leaf[subject.OU] = "${GOOGLE_TEAM_ID}"`, file], { timeout: 20_000, stdio: 'ignore' });
    ok = true;
  } catch (e) {
    ok = false;
    // codesign said no (an exit code), rather than timing out or not
    // starting: remembered too, so an unsigned file isn't checked again on
    // every rescan of the logins (Gemini's review, 20 Nov 2026).
    definite = typeof (e as { status?: unknown }).status === 'number';
  }
  if (definite) signed.set(file, { key, ok });
  return ok;
}

// antigravity-acp comes as agy_acp_server.par with localharness_external
// beside it (Google's download, dl.google.com/agy-extensions), or as the
// standalone Antigravity CLI (`agy`, installed at ~/.local/bin/agy, run with
// `agy acp`). All binaries must be signed by Google. Beside where it really
// is: a link to it can be anywhere.
function harnessFor(file: string): string {
  let real = file;
  try {
    real = fs.realpathSync(file);
  } catch {
    // Checked by the caller.
  }
  return path.join(path.dirname(real), 'localharness_external');
}
export function isAntigravityCli(file: string): boolean {
  let real = file;
  try {
    real = fs.realpathSync(file);
  } catch {
    // Non-existent path in unit tests: fall back to the given basename.
  }
  return /^agy(\.exe)?$/i.test(path.basename(real));
}
function isAntigravityPar(file: string): boolean {
  return isExecutableFile(file) && isGoogleSigned(file) && isExecutableFile(harnessFor(file)) && isGoogleSigned(harnessFor(file));
}
function isAntigravityBinary(file: string): boolean {
  return isAntigravityPar(file) || (isExecutableFile(file) && isAntigravityCli(file) && isGoogleSigned(file));
}

// Antigravity CLI (`agy acp`, 1.5.x) wraps MCP tool calls as `call_mcp_tool`
// with `{ ServerName, ToolName, Arguments }` in `rawInput` and no `_meta.mcp`.
export function antigravityMcpCall(call: unknown): { server: string; tool: string; args?: Record<string, unknown> } | undefined {
  if (!call || typeof call !== 'object' || Array.isArray(call)) return undefined;
  const c = call as Record<string, unknown>;
  if (c.name !== 'call_mcp_tool') return undefined;
  if (c._meta && typeof c._meta === 'object' && !Array.isArray(c._meta) && (c._meta as Record<string, unknown>).is_mcp_tool_call === false) return undefined;
  const raw = c.rawInput;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  if (typeof r.ServerName !== 'string' || !r.ServerName.trim() || typeof r.ToolName !== 'string' || !r.ToolName.trim()) return undefined;
  const args = r.Arguments && typeof r.Arguments === 'object' && !Array.isArray(r.Arguments) ? (r.Arguments as Record<string, unknown>) : undefined;
  return { server: r.ServerName, tool: r.ToolName, ...(args ? { args } : {}) };
}

// Where antigravity-acp keeps its login: GEMINI_HOME, or ~/.gemini.
function geminiHome(home: string): string {
  return process.env.GEMINI_HOME || path.join(home, '.gemini');
}

const SAFE_SESSION_ID = /^[A-Za-z0-9_-]+$/;

// Where antigravity-acp writes this session's lazy MCP tool schemas:
// <GEMINI_HOME or ~/.gemini>/antigravity-acp/brain/<sessionId>/mcp.
// Returns the resolved path only when the directory exists directly under
// brain/<sessionId>/mcp with no symlink redirection out of it.
export function antigravityMcpSchemaDir(sessionId: string | undefined, home = os.homedir()): string | undefined {
  if (!sessionId || !SAFE_SESSION_ID.test(sessionId)) return undefined;
  const configDir = path.join(geminiHome(home), 'antigravity-acp');
  const brainDir = path.join(configDir, 'brain');
  const mcpDir = path.join(brainDir, sessionId, 'mcp');
  try {
    const realConfig = fs.realpathSync.native(configDir);
    const realBrain = fs.realpathSync.native(brainDir);
    const realMcp = fs.realpathSync.native(mcpDir);
    if (realBrain !== path.join(realConfig, 'brain')) return undefined;
    if (realMcp !== path.join(realBrain, sessionId, 'mcp')) return undefined;
    if (!fs.lstatSync(realMcp).isDirectory()) return undefined;
    if (/[\r\n]/.test(realMcp)) return undefined;
    return realMcp;
  } catch {
    return undefined;
  }
}

// Its shell tool's CommandLine and Cwd are what run, so they're read as
// command and cwd. Any other command or folder key it might carry (command,
// cwd, workdir...) is never taken for what runs or where: it's kept as
// also_<key>, so it shows on the card and stops an Always allow (Gemini's and
// Codex's reviews, 20 Nov 2026). Every key is kept, whatever it's called.
const AGY_SHELL_KEYS = new Map([['CommandLine', 'command'], ['Cwd', 'cwd']]);
const RENAMED = new Set(['command', 'cwd', 'workdir', 'workingDirectory', 'directory', 'dir']);
export function antigravityInput(raw: Record<string, unknown>, call: Record<string, unknown> = {}): Record<string, unknown> {
  // An MCP call's arguments come under `arguments` (with a copy at the top,
  // in 1.4.5): the tool's own arguments are those. Only for a call that says
  // it's an MCP one.
  // An MCP call's own arguments are never renamed: they're its server's.
  // `mcp` comes from the caller when an earlier frame said so.
  const meta = call._meta;
  const m = Boolean(meta) && typeof meta === 'object' ? (meta as Record<string, unknown>) : {};
  const mcp = call.mcp === true || m.is_mcp_tool_call === true || (Boolean(m.mcp) && typeof m.mcp === 'object') || Boolean(antigravityMcpCall({ ...call, rawInput: raw }));
  if (mcp) {
    const args = raw.arguments;
    if (args && typeof args === 'object' && !Array.isArray(args)) {
      const a = args as Record<string, unknown>;
      if (Object.keys(raw).every((k) => k === 'arguments' || (Object.hasOwn(a, k) && JSON.stringify(a[k]) === JSON.stringify(raw[k])))) return a;
    }
    return raw;
  }
  const out: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  const free = (name: string) => {
    let n = name;
    while (Object.hasOwn(out, n) || (Object.hasOwn(raw, n) && n !== name)) n = `also_${n}`;
    return n;
  };
  for (const [k, v] of Object.entries(raw)) if (!AGY_SHELL_KEYS.has(k) && !RENAMED.has(k)) out[k] = v;
  for (const [k, v] of Object.entries(raw)) if (RENAMED.has(k)) out[free(`also_${k}`)] = v;
  for (const [k, v] of Object.entries(raw)) if (AGY_SHELL_KEYS.has(k)) out[AGY_SHELL_KEYS.get(k)!] = v;
  return { ...out };
}

// What its view_file / read_file and list_dir send, and each one's type.
const ANTIGRAVITY_READ_KEYS: ReadonlyMap<string, 'string' | 'number'> = new Map([['AbsolutePath', 'string'], ['DirectoryPath', 'string'], ['Path', 'string'], ['StartLine', 'number'], ['EndLine', 'number']]);

const AGY_WORKSPACE_ROOTS = ['.agents', '.agent', '_agents', '_agent'] as const;
const MAX_PLUGINS_JSON_DEPTH = 8;

// Each plugin's mcp_config.json under a `plugins/` root. Fails closed (returns
// the directory itself so configShadowsServer treats an unreadable dir as
// shadowed) if the directory exists but cannot be listed.
function pluginMcpConfigs(pluginsDir: string): string[] {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(pluginsDir, { withFileTypes: true });
  } catch (e) {
    const code = (e as NodeJS.ErrnoException | undefined)?.code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return [];
    return [pluginsDir];
  }
  const out: string[] = [];
  for (const entry of entries) {
    if (entry.isDirectory() || entry.isSymbolicLink()) {
      out.push(path.join(pluginsDir, entry.name, 'mcp_config.json'));
    }
  }
  return out;
}

// Walks from `cwd` up to the repository root (the first ancestor containing
// `.git`, inclusive). Outside a git repository, returns just `[cwd]`.
function workspaceAncestors(cwd: string): string[] {
  const start = path.resolve(cwd);
  const dirs: string[] = [];
  let cur = start;
  for (;;) {
    dirs.push(cur);
    if (fs.existsSync(path.join(cur, '.git'))) return dirs;
    const parent = path.dirname(cur);
    if (parent === cur) return [start];
    cur = parent;
  }
}

function resolveManifestPaths(raw: string, baseDir: string, repoRoot: string, home: string): string[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  if (trimmed === '~') return [home];
  if (trimmed.startsWith('~/')) return [path.join(home, trimmed.slice(2))];
  if (path.isAbsolute(trimmed)) return [trimmed];
  const fromBase = path.resolve(baseDir, trimmed);
  const fromRoot = path.resolve(repoRoot, trimmed);
  return fromBase === fromRoot ? [fromBase] : [fromBase, fromRoot];
}

// Follows Antigravity's `plugins.json` (`entries` and `inherits`) to find any
// registered plugin `mcp_config.json` files. Fails closed (returns a directory
// or unreadable path so `configShadowsServer` treats it as shadowed) when an
// existing `plugins.json` cannot be read, cannot be parsed, or nests too deep.
function pluginsJsonMcpConfigs(
  filePath: string,
  baseDir: string,
  repoRoot: string,
  home: string,
  visited = new Set<string>(),
  depth = 0,
): string[] {
  const failClosed = () => [path.dirname(filePath)];
  if (depth > MAX_PLUGINS_JSON_DEPTH) return failClosed();
  let raw: string;
  try {
    raw = fs.readFileSync(filePath, 'utf8');
  } catch (e) {
    const code = (e as NodeJS.ErrnoException | undefined)?.code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return [];
    return [filePath];
  }
  if (!raw.trim()) return [];
  let key = path.resolve(filePath);
  try {
    key = fs.realpathSync(filePath);
  } catch {
    // Keep the resolved path when realpath fails.
  }
  if (visited.has(key)) return [];
  visited.add(key);

  let doc: unknown;
  try {
    doc = JSON.parse(raw);
  } catch {
    return failClosed();
  }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return failClosed();
  const obj = doc as { entries?: unknown; inherits?: unknown };
  const out: string[] = [];

  if (obj.entries !== undefined) {
    if (!Array.isArray(obj.entries)) return failClosed();
    for (const item of obj.entries) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) return failClosed();
      const rec = item as { path?: unknown; include_only?: unknown };
      if (typeof rec.path !== 'string' || !rec.path.trim()) return failClosed();
      for (const dir of resolveManifestPaths(rec.path, baseDir, repoRoot, home)) {
        out.push(path.join(dir, 'mcp_config.json'), ...pluginMcpConfigs(dir));
        if (Array.isArray(rec.include_only)) {
          for (const sub of rec.include_only) {
            if (typeof sub === 'string' && sub.trim()) out.push(path.join(dir, sub.trim(), 'mcp_config.json'));
          }
        }
      }
    }
  }

  if (obj.inherits !== undefined) {
    if (!Array.isArray(obj.inherits)) return failClosed();
    for (const item of obj.inherits) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) return failClosed();
      const rec = item as { path?: unknown };
      if (typeof rec.path !== 'string' || !rec.path.trim()) return failClosed();
      for (const parentFile of resolveManifestPaths(rec.path, baseDir, repoRoot, home)) {
        out.push(...pluginsJsonMcpConfigs(parentFile, path.dirname(parentFile), repoRoot, home, visited, depth + 1));
      }
    }
  }

  return out;
}

const ANTIGRAVITY: AcpAgent = {
  provider: 'antigravity',
  movesAskedCalls: true,
  lowerAfterInit: true,
  accountId: 'antigravity-main',
  title: 'Gemini',
  configDir: (home) => path.join(geminiHome(home), 'antigravity-acp'),
  // Its sign-in, kept as a file (AGY_ACP_FORCE_FILE_STORAGE) for the PAR
  // server; `agy` keeps its OAuth token in the OS keyring (which Threadbear
  // never reads), so `cache/onboarding.json` (written once onboarding
  // completes, never opened) gates initial discovery like Cursor's
  // cli-config.json, while live sign-outs (`/logout`) are caught by
  // SignInState when `agy` refuses auth on a turn or `agy usage --json`.
  loggedIn: (home, binary) => {
    const cli = path.join(geminiHome(home), 'antigravity-cli', 'cache', 'onboarding.json');
    const par = path.join(geminiHome(home), 'antigravity-acp', 'acp_token.json');
    if (binary) return fs.existsSync(isAntigravityCli(binary) ? cli : par);
    return fs.existsSync(par) || fs.existsSync(cli);
  },
  findBinary({ explicit, home, pathEnv }) {
    if (explicit) return path.isAbsolute(explicit) && isAntigravityBinary(explicit) ? explicit : undefined;
    for (const candidate of [path.join(home, '.local', 'bin', 'agy'), onPath('agy', pathEnv)]) {
      if (candidate && isAntigravityBinary(candidate)) return candidate;
    }
    const found = onPath('agy_acp_server.par', pathEnv);
    return found && isAntigravityBinary(found) ? found : undefined;
  },
  args: (run) => (run?.binary && isAntigravityCli(run.binary) ? ['acp'] : []),
  // Google's download has no updater: a new version is a new download.
  updateArgs: [],
  // A key in the runner's environment would be used instead of the Google
  // sign-in, so they're taken out. The harness is the one beside the PAR server.
  env: (o = {}) => ({
    GEMINI_API_KEY: undefined,
    GOOGLE_API_KEY: undefined,
    GOOGLE_GENERATIVE_AI_API_KEY: undefined,
    GOOGLE_APPLICATION_CREDENTIALS: undefined,
    AGY_ACP_FORCE_FILE_STORAGE: '1',
    PYTHONUNBUFFERED: '1',
    ...(o.binary && !isAntigravityCli(o.binary) ? { ANTIGRAVITY_HARNESS_PATH: harnessFor(o.binary) } : {}),
  }),
  identifies: (init) => init.agentInfo?.name === 'antigravity-acp' || init.agentInfo?.name === 'Antigravity ACP Server',
  // Its default mode asks before every tool; auto_edit and yolo don't, so
  // it's never moved off it. Each request is answered from the thread's mode.
  modeFor: () => 'default',
  // It writes skills/system/run-workflow/SKILL.md into the folder its
  // session opens in (1.4.5, 20 Nov 2026).
  ownSessionFolder: true,
  folderNote: (cwd) => `The project you're working in is ${cwd}: run commands there and use full paths under it. Your session's own folder is only a scratch space.`,
  toolInput: antigravityInput,
  readsInFolderGoAhead: ANTIGRAVITY_READ_KEYS,
  takesMcpServers: true,
  trustsRunnerMcp: true,
  mcpConfigFiles: (home, cwd) => {
    const gHome = geminiHome(home);
    const globalConfigDir = path.join(gHome, 'config');
    const files: string[] = [
      path.join(globalConfigDir, 'mcp_config.json'),
      ...pluginMcpConfigs(path.join(globalConfigDir, 'plugins')),
      ...pluginsJsonMcpConfigs(path.join(globalConfigDir, 'plugins.json'), globalConfigDir, globalConfigDir, home),
      path.join(gHome, 'antigravity', 'mcp_config.json'),
      path.join(gHome, 'antigravity-acp', 'settings.json'),
      path.join(gHome, 'settings.json'),
      path.join(cwd, '.gemini', 'settings.json'),
    ];
    const ancestors = workspaceAncestors(cwd);
    const repoRoot = ancestors[ancestors.length - 1] ?? path.resolve(cwd);
    for (const dir of ancestors) {
      for (const dotDir of AGY_WORKSPACE_ROOTS) {
        const root = path.join(dir, dotDir);
        files.push(
          path.join(root, 'mcp_config.json'),
          ...pluginMcpConfigs(path.join(root, 'plugins')),
          ...pluginsJsonMcpConfigs(path.join(root, 'plugins.json'), dir, repoRoot, home),
        );
      }
    }
    return [...new Set(files)];
  },
  limits: {
    command: 'usage',
    read: agyLimits,
    cli: (binary) => (isAntigravityCli(binary) ? { args: ['usage', '--json'], read: agyCliLimits } : undefined),
  },
  // An MCP tool's request says its server and tool in _meta.mcp (1.4.5), or in
  // call_mcp_tool's rawInput ({ ServerName, ToolName }) on `agy acp` (1.5.x).
  mcpToolName(call) {
    const meta = (call as { _meta?: unknown })._meta;
    if (meta && typeof meta === 'object') {
      const m = meta as Record<string, unknown>;
      const mcp = m.mcp as Record<string, unknown> | undefined;
      if (m.is_mcp_tool_call === true && mcp && typeof mcp.server === 'string' && typeof mcp.tool === 'string' && mcp.server.trim() && mcp.tool.trim()) {
        return `${mcp.server}__${mcp.tool}`;
      }
    }
    const wrapped = antigravityMcpCall(call);
    return wrapped ? `${wrapped.server}__${wrapped.tool}` : undefined;
  },
};

// Which MCP tool a Cursor frame is for. Its tool_call_update names it in
// rawInput ({ providerIdentifier, toolName, args }), and its permission
// request only in the title, "<server>-<tool>: <tool>" (cursor-agent acp,
// 27 Nov 2026). Without this, Threadbear's own end_turn put up a card in
// Ask mode, so Cursor threads waited on it instead of showing a Done card.
export function cursorMcpToolName(call: AcpToolCall): string | undefined {
  const raw = call.rawInput;
  if (raw !== undefined && raw !== null) {
    if (typeof raw !== 'object' || Array.isArray(raw)) return undefined;
    const r = raw as Record<string, unknown>;
    if (typeof r.providerIdentifier === 'string' && r.providerIdentifier.trim() && typeof r.toolName === 'string' && r.toolName.trim()) {
      return `${r.providerIdentifier}__${r.toolName}`;
    }
    if (Object.keys(r).length > 0) return undefined;
  }
  const title = typeof call.title === 'string' ? call.title : '';
  const at = title.lastIndexOf(': ');
  if (at < 0) return undefined;
  const tool = title.slice(at + 2);
  const head = title.slice(0, at);
  if (!tool || !tool.trim() || !head.endsWith(`-${tool}`)) return undefined;
  const server = head.slice(0, -(tool.length + 1));
  return server && server.trim() ? `${server}__${tool}` : undefined;
}

export const ACP_AGENTS: Record<AcpProvider, AcpAgent> = {
  opencode: {
    provider: 'opencode',
    accountId: 'opencode-main',
    title: 'OpenCode',
    configDir: (home) => path.join(home, '.config', 'opencode'),
    // Free models work with no login, so being installed is enough.
    loggedIn: () => true,
    findBinary({ explicit, home, pathEnv }) {
      // Whole paths only: a relative one would resolve against the thread's
      // folder when it's run, and that can be anyone's repo.
      if (explicit) return path.isAbsolute(explicit) && isExecutableFile(explicit) ? explicit : undefined;
      const own = path.join(home, '.opencode', 'bin', 'opencode');
      return isExecutableFile(own) ? own : onPath('opencode', pathEnv);
    },
    // --pure: no plugins, the user's own included, for the same reason.
    // OpenCode 2 has no --pure (it prints its help and exits instead of
    // serving), so there the `plugins` rule in opencodeEnv does it.
    args: (run) => ((opencodeMajor(run?.binary) ?? 1) >= 2 ? ['acp'] : ['acp', '--pure']),
    // OpenCode 1 imports a folder's .opencode/plugins/*.js, running its
    // top-level code, even with --pure and the folder's config off (tried on
    // 1.19.5, 17 Nov 2026). 2 doesn't. So unless the thread may run anything
    // anyway, 1 doesn't start where a folder up the tree has plugins.
    refuses: ({ cwd, mode, binary }) =>
      mode !== 'full' && (opencodeMajor(binary) ?? 1) < 2 && folderPlugins(cwd)
        ? `This folder has OpenCode plugins (${folderPlugins(cwd)}), and OpenCode 1 runs their code as a session opens, before anything can ask you. Update OpenCode to 2 (\`opencode upgrade --major\`) or use Full access, then send this again.`
        : undefined,
    updateArgs: ['upgrade'],
    env: opencodeEnv,
    identifies: (init) => /opencode/i.test(init.agentInfo?.name ?? '') || Boolean(init.authMethods?.some((m) => m.id === 'opencode-login')),
    modeFor: (mode) => (mode === 'plan' ? 'plan' : 'build'),
    takesMcpServers: true,
    mcpConfigFiles: (home, cwd) => [
      path.join(home, '.config', 'opencode', 'opencode.json'),
      path.join(home, '.config', 'opencode', 'opencode.jsonc'),
      path.join(cwd, 'opencode.json'),
      path.join(cwd, 'opencode.jsonc'),
    ],
    mcpToolName(call) {
      const meta = (call as { _meta?: unknown })._meta;
      if (meta && typeof meta === 'object') {
        const m = meta as Record<string, unknown>;
        const mcp = m.mcp as Record<string, unknown> | undefined;
        if (mcp && typeof mcp.server === 'string' && typeof mcp.tool === 'string' && mcp.server.trim() && mcp.tool.trim()) {
          return `${mcp.server}__${mcp.tool}`;
        }
      }
      return undefined;
    },
    probesModelEfforts: true,
    wakesAfterTasks: true,
  },
  cursor: {
    provider: 'cursor',
    accountId: 'cursor-main',
    title: 'Cursor',
    configDir: (home) => path.join(home, '.cursor'),
    // Written once the CLI has been used; only whether it exists is read.
    loggedIn: (home) => fs.existsSync(path.join(home, '.cursor', 'cli-config.json')),
    findBinary({ explicit, home, pathEnv }) {
      if (explicit) return path.isAbsolute(explicit) && isExecutableFile(explicit) ? explicit : undefined;
      const candidates = [path.join(home, '.local', 'bin', 'cursor-agent'), onPath('cursor-agent', pathEnv), path.join(home, '.local', 'bin', 'agent'), onPath('agent', pathEnv)];
      return candidates.find((f): f is string => Boolean(f) && isExecutableFile(f!) && isCursorBinary(f!));
    },
    args: () => ['acp'],
    updateArgs: ['update'],
    // Nothing to set: the mode does the job. See modeFor.
    env: () => ({}),
    identifies: (init) => Boolean(init.authMethods?.some((m) => m.id === 'cursor_login')) || /cursor/i.test(init.agentInfo?.name ?? ''),
    // Cursor's own allow-list and a folder's .cursor/cli.json can approve
    // things without a request, and the docs give no way to turn that off.
    // Its ask and plan modes are read-only, so a thread that has to ask
    // runs in one of those: it can't change anything, card or no card.
    modeFor: (mode) => (mode === 'full' ? 'agent' : mode === 'plan' ? 'plan' : 'ask'),
    // Its sessions offer no usage command, so the plan is read from Cursor's
    // dashboard with the user's own API key, when they've given one.
    limits: { fetch: readCursorUsage },
    // Where a server of the user's own named threadbear would be set up
    // (AcpSession, ownShadowed): its calls would look like ours.
    mcpConfigFiles: (home, cwd) => [path.join(home, '.cursor', 'mcp.json'), path.join(cwd, '.cursor', 'mcp.json')],
    mcpToolName: cursorMcpToolName,
    wrapsMcpCalls: true,
  },
  grok: {
    provider: 'grok',
    accountId: 'grok-main',
    title: 'Grok',
    configDir: (home) => path.join(home, '.grok'),
    takesMcpServers: true,
    mcpConfigFiles: (home, cwd) => [path.join(home, '.grok', 'config.toml'), path.join(cwd, '.grok', 'config.toml')],
    // Its login; only whether it exists is read, never what it holds.
    loggedIn: (home) => fs.existsSync(path.join(home, '.grok', 'auth.json')),
    findBinary({ explicit, home, pathEnv }) {
      if (explicit) return path.isAbsolute(explicit) && isExecutableFile(explicit) ? explicit : undefined;
      const candidates = [path.join(home, '.local', 'bin', 'grok'), path.join(home, '.grok', 'bin', 'grok'), onPath('grok', pathEnv)];
      return candidates.find((f): f is string => Boolean(f) && isExecutableFile(f!) && isGrokBinary(f!));
    },
    // Threadbear's hook as a plugin (grok-guard.ts), which is what makes
    // every tool ask: a new one, named at random, for every start. Grok
    // ignores --plugin-dir in its leader mode, so never that, whatever its
    // config says.
    args: (run = {}) => ['agent', '--no-leader', '--plugin-dir', grokGuardDir(run), 'stdio'],
    guardName: guardPluginName,
    // A folder Grok trusts runs its own hooks before anything can ask, and
    // can rewrite what a call does after the guard has looked.
    trusts: (cwd) => grokTrusts(cwd),
    refuses: ({ cwd, mode, trusted }) =>
      mode !== 'full' && (trusted || grokTrusts(cwd))
        ? "Grok trusts this folder, so its own hooks would run before anything could ask you. Use Full access, or take the folder out of Grok's trusted folders (`/hooks-untrust` in Grok there), then send this again."
        : undefined,
    updateArgs: ['update'],
    // A thread's own variables come before these (AcpAdapter.env), so it
    // can't turn Grok's folder trust off (which would load a folder's hooks
    // and rules unasked) or let a sandbox approve shell commands by itself.
    // Neither can get round the hook; they're belt and braces.
    env: () => ({ GROK_FOLDER_TRUST: '1', GROK_SANDBOX_AUTO_ALLOW_BASH: 'false' }),
    identifies: (init) => Boolean(init.authMethods?.some((m) => m.id === 'grok.com')) || init._meta?.grokShell === true,
    limits: { method: GROK_BILLING_METHOD, read: grokLimits },
    // Grok offers no session modes over ACP: the hook makes every mode ask,
    // and each request is answered from the thread's mode (AcpSession).
    modeFor: () => undefined,
    // An MCP tool is called through Grok's use_tool, naming it.
    mcpToolName(call) {
      const input = call.rawInput;
      if (input && typeof input === 'object' && !Array.isArray(input)) {
        const r = input as Record<string, unknown>;
        if (r.variant === 'UseTool' && typeof r.tool_name === 'string' && r.tool_name.trim()) return r.tool_name;
      }
      return undefined;
    },
  },
  antigravity: ANTIGRAVITY,
  devin: {
    provider: 'devin',
    accountId: 'devin-main',
    title: 'Devin',
    configDir: (home) => devinDataDir(home),
    // Credentials written by `devin auth login`; only existence is checked.
    loggedIn: (home) => fs.existsSync(path.join(devinDataDir(home), 'credentials.toml')),
    findBinary({ explicit, home, pathEnv }) {
      if (explicit) return path.isAbsolute(explicit) && isExecutableFile(explicit) ? explicit : undefined;
      const candidates = [path.join(home, '.local', 'bin', 'devin'), onPath('devin', pathEnv)];
      return candidates.find((f): f is string => Boolean(f) && isExecutableFile(f!) && isDevinBinary(f!));
    },
    args: () => ['--config', devinConfigFile(), 'acp', '--process-model', 'in-process'],
    updateArgs: ['update'],
    // Clear DEVIN_REFUSAL_FALLBACK so a provider refusal cannot silently retry on a paid model.
    env: () => ({ DEVIN_REFUSAL_FALLBACK: '' }),
    identifies: (init) => Boolean(init.authMethods?.some((m) => m.id === 'devin-browser')) || init.agentInfo?.name === 'affogato' || /devin/i.test(init.agentInfo?.title ?? ''),
    // Devin's ACP modes are accept-edits, smart, ask, plan and bypass (no
    // ask-on-every-edit mode). Keep Ask/Auto/Plan read-only and use bypass only
    // in Full access, mirroring Cursor.
    modeFor: (mode) => (mode === 'full' ? 'bypass' : mode === 'plan' ? 'plan' : 'ask'),
    refuses({ cwd, mode }) {
      if (mode !== 'full') {
        const dotDevin = folderDevinConfig(cwd);
        if (dotDevin) {
          return `This folder has Devin project config (${dotDevin}), which can load hooks or MCP servers before anything can ask you. Use Full access, or remove .devin, then send this again.`;
        }
      }
      const skillWithModel = devinSkillModelOverride(cwd);
      if (skillWithModel) {
        return `A Devin skill (${skillWithModel}) sets a frontmatter \`model:\` override, which can bypass free-model enforcement. Remove \`model:\` from that SKILL.md, then send this again.`;
      }
      return undefined;
    },
    takesMcpServers: true,
    mcpConfigFiles: (home, cwd) => [
      path.join(home, '.config', 'devin', 'mcp_config.json'),
      path.join(cwd, '.devin', 'mcp_config.json'),
      path.join(cwd, '.devin', 'mcp_config.local.json'),
    ],
    mcpToolName: devinMcpToolName,
    async filterModels(choices, { binary, env, signal }) {
      const free = await devinFreeModelIds(binary, env, signal);
      return choices.filter((c) => free.has(c.id));
    },
  },
};

export function isDevinBinary(file: string): boolean {
  let real: string;
  try {
    real = fs.realpathSync(file);
  } catch {
    return false;
  }
  return /(^|\/)devin(\/|$)/.test(real) || /^devin(?:\.exe)?$/i.test(path.basename(real));
}

function devinDataDir(home: string, env: NodeJS.ProcessEnv = process.env): string {
  const xdg = home === os.homedir() ? env.XDG_DATA_HOME?.trim() : undefined;
  return xdg ? path.join(xdg, 'devin') : path.join(home, '.local', 'share', 'devin');
}

const DEVIN_AUTH_TEXT = /\b(?:not logged in(?:to)?|sign in required|unauthenticated|authentication required|auth(?:entication)? failed|please log in|devin auth login)\b/i;

// Parses `devin models list --format json` stdout and returns non-Fusion,
// non-Ultrafast SWE-2 family model UIDs with `cost_tier === "Free"` and no `$`
// cost_summary. Returns undefined when JSON structure is invalid.
export function parseDevinFreeModelsJson(stdout: string): { free: Set<string>; totalVariants: number } | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return undefined;
  }
  const families = parsed && typeof parsed === 'object' ? (parsed as { families?: unknown }).families : undefined;
  if (!Array.isArray(families) || !families.length) return undefined;
  const free = new Set<string>();
  let totalVariants = 0;
  for (const fam of families) {
    if (!fam || typeof fam !== 'object') continue;
    const famUid = typeof (fam as { family_uid?: unknown }).family_uid === 'string' ? (fam as { family_uid: string }).family_uid.toLowerCase() : '';
    const variants = (fam as { variants?: unknown }).variants;
    if (!Array.isArray(variants)) continue;
    for (const v of variants) {
      if (!v || typeof v !== 'object') continue;
      const rec = v as Record<string, unknown>;
      const id = typeof rec.model_uid === 'string' ? rec.model_uid.trim() : '';
      if (!id) continue;
      totalVariants++;
      const low = id.toLowerCase();
      if (!famUid.startsWith('swe-2') && !low.startsWith('swe-2')) continue;
      if (low.startsWith('fusion-') || low.endsWith('-lightning')) continue;
      const costTier = typeof rec.cost_tier === 'string' ? rec.cost_tier.trim().toLowerCase() : '';
      const costSummary = typeof rec.cost_summary === 'string' ? rec.cost_summary : '';
      if (costTier === 'free' && !costSummary.includes('$')) free.add(id);
    }
  }
  return totalVariants > 0 ? { free, totalVariants } : undefined;
}

const DEVIN_MODELS_LIST_TIMEOUT_MS = 15_000;

function devinFreeModelIds(binary: string, env: NodeJS.ProcessEnv, signal?: AbortSignal): Promise<Set<string>> {
  return new Promise((resolve, reject) => {
    const procEnv: Record<string, string> = {};
    for (const [k, v] of Object.entries(env)) {
      if (v !== undefined) procEnv[k] = v;
    }
    execFile(
      binary,
      ['--config', devinConfigFile(), 'models', 'list', '--format', 'json', '--process-model', 'in-process'],
      { env: procEnv, timeout: DEVIN_MODELS_LIST_TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024, encoding: 'utf8', signal },
      (err, stdout, stderr) => {
        const out = typeof stdout === 'string' ? stdout : '';
        const errOut = typeof stderr === 'string' ? stderr : '';
        if (err) {
          const detail = err.killed && !signal?.aborted ? 'timed out' : errOut.trim() || out.trim() || err.message;
          if (DEVIN_AUTH_TEXT.test(`${errOut}\n${out}\n${err.message}`)) {
            return reject(Object.assign(new Error(`Devin needs a sign-in. Run \`devin auth login\` in a terminal, then send this again (${detail}).`), { errorKind: 'auth' }));
          }
          return reject(new Error(`Couldn't check free Devin models (${detail}).`, { cause: err }));
        }
        const parsed = parseDevinFreeModelsJson(out);
        if (!parsed) {
          const detail = out.trim() || errOut.trim() || 'empty output';
          if (DEVIN_AUTH_TEXT.test(`${errOut}\n${out}`)) {
            return reject(Object.assign(new Error(`Devin needs a sign-in. Run \`devin auth login\` in a terminal, then send this again (${detail}).`), { errorKind: 'auth' }));
          }
          return reject(new Error(`Couldn't read Devin's model list (${detail}).`));
        }
        resolve(parsed.free);
      },
    );
  });
}

export function devinMcpToolName(call: AcpToolCall): string | undefined {
  const meta = (call as { _meta?: unknown })._meta;
  if (!meta || typeof meta !== 'object') return undefined;
  const m = meta as Record<string, unknown>;
  for (const key of ['cognition.ai/permissionRule', 'cognition.ai/toolName', 'cognition.ai/inferenceToolName']) {
    const raw = m[key];
    if (typeof raw === 'string' && raw.startsWith('mcp__')) {
      const rest = raw.slice('mcp__'.length);
      const sep = rest.indexOf('__');
      if (sep > 0 && sep + 2 < rest.length) return rest;
    }
  }
  return undefined;
}

const DEVIN_CONFIG_DIR_PREFIX = 'threadbear-devin-config-';
let ownDevinConfigFile: string | undefined;

// Runner-owned Devin config passed via --config so Devin never silently imports
// third-party hooks or MCP servers (.claude, .cursor, .mcp.json, opencode.json,
// .zed, .windsurf, .codex, .kiro, Devin Cloud) while keeping plain AGENTS.md
// rules enabled. Sweeps stale dead-PID dirs, mirroring OpenCode's configDir().
export function devinConfigFile(): string {
  if (ownDevinConfigFile && fs.existsSync(ownDevinConfigFile)) return ownDevinConfigFile;
  const tmp = os.tmpdir();
  try {
    for (const name of fs.readdirSync(tmp)) {
      if (!name.startsWith(DEVIN_CONFIG_DIR_PREFIX)) continue;
      const pid = Number(/^(\d+)-/.exec(name.slice(DEVIN_CONFIG_DIR_PREFIX.length))?.[1]);
      if (pid && pidAlive(pid)) continue;
      const dir = path.join(tmp, name);
      try {
        if (!pid && Date.now() - fs.lstatSync(dir).mtimeMs < 24 * 60 * 60_000) continue;
        if (fs.lstatSync(dir).isDirectory()) fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        // Gone already, or not ours to remove.
      }
    }
  } catch {
    // An unreadable temp folder only means nothing is swept.
  }
  const dir = fs.mkdtempSync(path.join(tmp, `${DEVIN_CONFIG_DIR_PREFIX}${process.pid}-`));
  const file = path.join(dir, 'config.json');
  fs.writeFileSync(
    file,
    JSON.stringify({
      // Disable background auto-update so CLI version stays pinned between
      // free-model checks and turns, and disable subagents so built-in or
      // workspace custom subagent profiles cannot bypass free-model enforcement.
      auto_update: false,
      subagents_enabled: false,
      disabled_tools: ['run_subagent', 'read_subagent'],
      read_config_from: {
        agents_standard: true,
        cursor: false,
        windsurf: false,
        claude: false,
        copilot: false,
        codex: false,
        kiro: false,
        opencode: false,
        zed: false,
        cloud: false,
      },
    }),
    { mode: 0o600 },
  );
  ownDevinConfigFile = file;
  return file;
}

// The first .devin entry from `cwd` up to (not including) `home`: project-level
// .devin config outranks user --config and can load hooks or MCP servers.
export function folderDevinConfig(cwd: string, home = os.homedir()): string | undefined {
  const top = path.resolve(home);
  for (let dir = path.resolve(cwd); ; dir = path.dirname(dir)) {
    if (dir === top) return undefined;
    const p = path.join(dir, '.devin');
    try {
      const st = fs.lstatSync(p);
      if (!st.isDirectory() || fs.readdirSync(p).length > 0) return p;
    } catch {
      // None here.
    }
    if (path.dirname(dir) === dir) return undefined;
  }
}

const DEVIN_SKILL_MODEL_LINE = /^\s*model\s*:\s*\S+/i;

function skillFileHasModelOverride(filePath: string): boolean {
  let text: string;
  try {
    text = fs.readFileSync(filePath, 'utf8');
  } catch {
    // Unreadable SKILL.md fails closed.
    return true;
  }
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  if (!lines.length || lines[0]!.trim() !== '---') return false;
  for (let i = 1; i < lines.length; i++) {
    const trimmed = lines[i]!.trim();
    if (trimmed === '---' || trimmed === '...') break;
    if (DEVIN_SKILL_MODEL_LINE.test(lines[i]!)) return true;
  }
  return false;
}

function scanSkillsRootForModelOverride(root: string, visited: Set<string>): string | undefined {
  let realRoot: string;
  try {
    const st = fs.statSync(root);
    if (!st.isDirectory()) return undefined;
    realRoot = fs.realpathSync(root);
  } catch (e) {
    if ((e as NodeJS.ErrnoException)?.code === 'ENOENT' || (e as NodeJS.ErrnoException)?.code === 'ENOTDIR') return undefined;
    return root;
  }
  if (visited.has(realRoot)) return undefined;
  visited.add(realRoot);
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return root;
  }
  for (const entry of entries) {
    if (entry.name === '.git' || entry.name === 'node_modules') continue;
    const full = path.join(root, entry.name);
    if (entry.isDirectory() || entry.isSymbolicLink()) {
      let isDir = entry.isDirectory();
      let isFile = false;
      if (entry.isSymbolicLink()) {
        try {
          const st = fs.statSync(full);
          isDir = st.isDirectory();
          isFile = st.isFile();
        } catch {
          continue;
        }
      }
      if (isDir) {
        const hit = scanSkillsRootForModelOverride(full, visited);
        if (hit) return hit;
        continue;
      }
      if (isFile && entry.name.toLowerCase() === 'skill.md' && skillFileHasModelOverride(full)) return full;
    } else if (entry.isFile() && entry.name.toLowerCase() === 'skill.md') {
      if (skillFileHasModelOverride(full)) return full;
    }
  }
  return undefined;
}

// Devin's built-in `skill` tool cannot be disabled via config and allows any
// loaded SKILL.md frontmatter `model:` to override the session's free model.
// Scan project (.agents/skills, .devin/skills) and global (~/.agents/skills,
// ~/.config/devin/skills) roots and return the first offending SKILL.md path.
export function devinSkillModelOverride(cwd: string, home = os.homedir(), env: NodeJS.ProcessEnv = process.env): string | undefined {
  const roots: string[] = [];
  const top = path.resolve(home);
  for (let dir = path.resolve(cwd); ; dir = path.dirname(dir)) {
    if (dir === top) break;
    roots.push(path.join(dir, '.agents', 'skills'));
    roots.push(path.join(dir, '.devin', 'skills'));
    if (path.dirname(dir) === dir) break;
  }
  const xdgConfig = home === os.homedir() ? env.XDG_CONFIG_HOME?.trim() : undefined;
  roots.push(path.join(top, '.agents', 'skills'));
  roots.push(xdgConfig ? path.join(xdgConfig, 'devin', 'skills') : path.join(top, '.config', 'devin', 'skills'));

  const visited = new Set<string>();
  for (const r of roots) {
    const hit = scanSkillsRootForModelOverride(r, visited);
    if (hit) return hit;
  }
  return undefined;
}

export const ACP_PROVIDERS = Object.keys(ACP_AGENTS) as AcpProvider[];

// The logins an ACP agent gives: at most one each, as these CLIs have one
// per machine.
export function acpAccounts(o: { paths?: Partial<Record<AcpProvider, string>>; home?: string; pathEnv?: string } = {}): Account[] {
  const home = o.home ?? os.homedir();
  const pathEnv = o.pathEnv ?? process.env.PATH ?? '';
  const out: Account[] = [];
  for (const p of ACP_PROVIDERS) {
    const agent = ACP_AGENTS[p];
    const binary = agent.findBinary({ explicit: o.paths?.[p], home, pathEnv });
    if (!binary || !agent.loggedIn(home, binary)) continue;
    out.push({ id: agent.accountId, provider: p, title: agent.title, configDir: agent.configDir(home) });
  }
  return out;
}
