// The agents Threadbear runs over ACP, one row each: everything that differs
// between them. A new agent is a row here, a row in providers.ts and its
// line in docs/on-your-mac.md.
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Account, ModelChoice, PermissionMode, Provider } from '../../protocol.ts';
import type { AcpToolCall } from './normalize.ts';
import { antigravityMcpCall } from './agy-mcp-call.ts';
import type { InitializeResult } from './connection.ts';
import { isExecutableFile, isLocalPath, onPath } from '../../platform.ts';
import { readRegular } from '../../fsutil.ts';
import { isPlainObject } from './plain-object.ts';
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
  // Its files are read through scan (readScannedConfig), the one the
  // caller then checks them with.
  mcpConfigFiles?(home: string, cwd: string, scan?: ConfigScan, env?: NodeJS.ProcessEnv): string[];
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
  refuses?(o: { cwd: string; mode: PermissionMode; trusted?: boolean; binary?: string; env?: NodeJS.ProcessEnv }): string | undefined;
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

// Antigravity comes as Google's `agy` CLI (~/.local/bin/agy, run as `agy
// acp`), or as the older agy_acp_server.par with localharness_external
// beside it (dl.google.com/agy-extensions). Each must be Google's. Beside
// where it really is: a link to it can be anywhere.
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
    // Not there: judged by the name it was given.
  }
  return /^agy(\.exe)?$/i.test(path.basename(real));
}
function isAntigravityPar(file: string): boolean {
  return isExecutableFile(file) && isGoogleSigned(file) && isExecutableFile(harnessFor(file)) && isGoogleSigned(harnessFor(file));
}
function isAntigravityBinary(file: string): boolean {
  return isAntigravityPar(file) || (isExecutableFile(file) && isAntigravityCli(file) && isGoogleSigned(file));
}

// An agent's config file as text: undefined when it isn't there, null when
// it is but isn't a plain file of at most 1 MB (a named pipe in a repo would
// hold the runner up), which callers count as naming anything. noFollow:
// a link there counts as null too.
function readAgentConfig(file: string, opts: { noFollow?: boolean; oneLink?: boolean } = {}): string | null | undefined {
  const buf = readRegular(file, 1 << 20, opts);
  if (buf) return buf.toString('utf8');
  try {
    fs.statSync(file);
    return null;
  } catch (e) {
    const code = (e as NodeJS.ErrnoException | undefined)?.code;
    return code === 'ENOENT' || code === 'ENOTDIR' ? undefined : null;
  }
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
  const mcp = call.mcp === true || call.name === 'call_mcp_tool' || m.is_mcp_tool_call === true || (Boolean(m.mcp) && typeof m.mcp === 'object') || Boolean(antigravityMcpCall({ ...call, rawInput: raw }));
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
// How many plugin folders and manifests one look may name, all told, and how
// many manifests it may be sent to, repeats included: a repo's plugins.json
// naming thousands would hold the runner up. Past either, it counts as naming
// anything.
const MAX_MANIFEST_PATHS = 64;
const MAX_MANIFEST_VISITS = 64;

// Each plugin's mcp_config.json under a `plugins/` root. A folder that's there
// but can't be listed, or holds more than MAX_MANIFEST_PATHS entries (listing
// stops there), is returned itself, which configShadowsServer counts as
// naming anything.
function pluginMcpConfigs(pluginsDir: string): string[] {
  let dir: fs.Dir;
  try {
    dir = fs.opendirSync(pluginsDir);
  } catch (e) {
    const code = (e as NodeJS.ErrnoException | undefined)?.code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return [];
    return [pluginsDir];
  }
  const out: string[] = [];
  try {
    for (let n = 0; ; n++) {
      const e = dir.readSync();
      if (!e) return out;
      if (n >= MAX_MANIFEST_PATHS) return [pluginsDir];
      if (e.isDirectory() || e.isSymbolicLink()) out.push(path.join(pluginsDir, e.name, 'mcp_config.json'));
    }
  } catch {
    return [pluginsDir];
  } finally {
    dir.closeSync();
  }
}

// The folder and each one above it up to its git repository's top, both as
// given and as the disk has it (a link to a folder inside a repository walks
// that repository). Outside a repository, just the folder.
function workspaceAncestors(cwd: string): string[] {
  const walk = (start: string): string[] => {
    const dirs: string[] = [];
    for (let cur = start; ; cur = path.dirname(cur)) {
      dirs.push(cur);
      if (fs.existsSync(path.join(cur, '.git'))) return dirs;
      if (path.dirname(cur) === cur) return [start];
    }
  };
  const given = path.resolve(cwd);
  let real = given;
  try {
    real = fs.realpathSync(given);
  } catch {
    // Not there: as given.
  }
  return [...new Set([...walk(given), ...walk(real)])];
}

// Where a manifest's path may point: each reading of it, relative to the
// manifest's own folder, the folder that holds it, and the repository's top,
// as which one agy means isn't known. null for one that can't be checked (a
// network or device path on Windows).
function manifestPaths(raw: string, bases: string[], home: string): string[] | null {
  const p = raw.trim();
  if (!p) return [];
  const all = p === '~' ? [home] : p.startsWith('~/') ? [path.join(home, p.slice(2))] : path.isAbsolute(p) ? [p] : bases.map((b) => path.resolve(b, p));
  return all.every((x) => isLocalPath(x)) ? [...new Set(all)] : null;
}

type ManifestScan = { manifests: Set<string>; paths: Set<string>; visits: number; scan: ConfigScan };
const PLUGINS_JSON = /plugins[\w.-]*\.json$/i;

// Whether a path is in a folder Antigravity keeps its sign-in in, as given
// or as the disk has it.
function inGeminiSignIn(file: string, home: string): boolean {
  return ['antigravity-acp', 'antigravity-cli'].some((d) => {
    const given = path.join(geminiHome(home), d);
    let real = given;
    try {
      real = fs.realpathSync(given);
    } catch {
      // As given.
    }
    return [given, real].some((dir) => {
      const rel = path.relative(dir.toLowerCase(), file.toLowerCase());
      return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
    });
  });
}

// One look through an agent's MCP configs (a session's start): every file
// it reads, manifests and configs alike, goes through readScannedConfig,
// which counts the files it opens against one budget and reads each real
// file once. `direct`: files in the thread's folder or above it, read only
// where they are (a link there counts as naming anything).
const MAX_CONFIG_FILES = 512;
const MAX_CONFIG_BYTES = 4 << 20;
// `refused`: paths that count as naming anything without being looked at
// (a link where a repository's folder should be).
export type ConfigScan = { home: string; files: number; bytes: number; over: boolean; cache: Map<string, string | null | undefined>; direct: Set<string>; refused: Set<string> };
export function newConfigScan(home: string = os.homedir()): ConfigScan {
  return { home, files: 0, bytes: 0, over: false, cache: new Map(), direct: new Set(), refused: new Set() };
}

// A config file's text, read safely: at its real place, without following
// a link there, only with no other hard link, and only if that place is
// local and isn't in Antigravity's sign-in folders when the path given
// wasn't (a link into them). Undefined when it isn't there; null for
// anything else, which counts as naming anything, as does the scan going
// over its budget (scan.over).
export function readScannedConfig(file: string, scan: ConfigScan): string | null | undefined {
  if (scan.over || scan.refused.has(file)) return null;
  if (scan.direct.has(file)) {
    try {
      if (fs.lstatSync(file).isSymbolicLink()) return null;
    } catch (e) {
      const code = (e as NodeJS.ErrnoException | undefined)?.code;
      return code === 'ENOENT' || code === 'ENOTDIR' ? undefined : null;
    }
  }
  let real: string;
  try {
    real = fs.realpathSync(file);
  } catch (e) {
    const code = (e as NodeJS.ErrnoException | undefined)?.code;
    return code === 'ENOENT' || code === 'ENOTDIR' ? undefined : null;
  }
  if (scan.cache.has(real)) return scan.cache.get(real);
  if (++scan.files > MAX_CONFIG_FILES) {
    scan.over = true;
    return null;
  }
  let raw: string | null | undefined = null;
  if (isLocalPath(real) && (!inGeminiSignIn(real, scan.home) || inGeminiSignIn(path.resolve(file), scan.home))) raw = readAgentConfig(real, { noFollow: true, oneLink: true });
  if (typeof raw === 'string' && (scan.bytes += raw.length) > MAX_CONFIG_BYTES) {
    scan.over = true;
    raw = null;
  }
  scan.cache.set(real, raw);
  return raw;
}

// Follows agy's plugins.json (`entries` and `inherits`) to the plugin
// mcp_config.json files it names. Anything it can't follow for certain gives
// a path that counts as naming anything, so a look-alike server still asks:
// a manifest that doesn't read or parse, nests too deep, names too much or is
// sent to too often, names a network path, or is (or links to) a file not
// named like a plugins manifest or one in Antigravity's sign-in folders.
// Those are checked on the file's real place before it's opened, and it's
// opened there without following a link, so a sign-in file is never read.
function pluginsJsonMcpConfigs(
  filePath: string,
  bases: string[],
  home: string,
  seen: ManifestScan,
  depth = 0,
): string[] {
  const failClosed = () => [path.dirname(filePath)];
  if (++seen.visits > MAX_MANIFEST_VISITS || depth > MAX_PLUGINS_JSON_DEPTH) return failClosed();
  let real: string;
  try {
    real = fs.realpathSync(filePath);
  } catch (e) {
    const code = (e as NodeJS.ErrnoException | undefined)?.code;
    return code === 'ENOENT' || code === 'ENOTDIR' ? [] : failClosed();
  }
  if (seen.manifests.has(real)) return [];
  seen.manifests.add(real);
  if (!PLUGINS_JSON.test(path.basename(filePath)) || !PLUGINS_JSON.test(path.basename(real)) || inGeminiSignIn(real, home)) return failClosed();
  const raw = readScannedConfig(real, seen.scan);
  if (raw === undefined) return [];
  if (raw === null) return [filePath];
  if (!raw.trim()) return [];
  let doc: unknown;
  try {
    doc = JSON.parse(raw);
  } catch {
    return failClosed();
  }
  if (!isPlainObject(doc)) return failClosed();
  const out: string[] = [];
  const list = (v: unknown): Record<string, unknown>[] | null => {
    if (v === undefined) return [];
    if (!Array.isArray(v) || !v.every((x) => isPlainObject(x) && typeof x.path === 'string' && x.path.trim())) return null;
    return v as Record<string, unknown>[];
  };
  const entries = list(doc.entries);
  const inherits = list(doc.inherits);
  if (!entries || !inherits) return failClosed();
  // Each place named once, however often it's named; too many in all fails.
  const name = (p: string): boolean => {
    if (seen.paths.has(p)) return false;
    seen.paths.add(p);
    return true;
  };
  for (const rec of entries) {
    const dirs = manifestPaths(rec.path as string, bases, home);
    if (!dirs) return failClosed();
    const only = rec.include_only;
    if (only !== undefined && (!Array.isArray(only) || only.length > MAX_MANIFEST_PATHS)) return failClosed();
    for (const dir of dirs) {
      if (name(dir)) out.push(path.join(dir, 'mcp_config.json'), ...pluginMcpConfigs(dir));
      for (const sub of only ?? []) {
        if (typeof sub !== 'string') return failClosed();
        if (!sub.trim()) continue;
        const file = path.join(dir, sub.trim(), 'mcp_config.json');
        if (name(file)) out.push(file);
      }
      if (seen.paths.size > MAX_MANIFEST_PATHS) return failClosed();
    }
  }
  for (const rec of inherits) {
    const files = manifestPaths(rec.path as string, bases, home);
    if (!files) return failClosed();
    for (const file of files) {
      name(file);
      if (seen.paths.size > MAX_MANIFEST_PATHS || seen.visits >= MAX_MANIFEST_VISITS) return failClosed();
      out.push(...pluginsJsonMcpConfigs(file, [path.dirname(file), ...bases.slice(1)], home, seen, depth + 1));
    }
  }
  return out;
}

// Whether anything is at a path, a broken link included. One that can't be
// looked at counts.
function lexists(p: string): boolean {
  try {
    fs.lstatSync(p);
    return true;
  } catch (e) {
    const code = (e as NodeJS.ErrnoException | undefined)?.code;
    return code !== 'ENOENT' && code !== 'ENOTDIR';
  }
}

// Of the installs found, in order, the first signed in, else the first.
export function firstSignedIn(found: string[], signedIn: (file: string) => boolean): string | undefined {
  return found.find(signedIn) ?? found[0];
}

const ANTIGRAVITY: AcpAgent = {
  provider: 'antigravity',
  movesAskedCalls: true,
  lowerAfterInit: true,
  accountId: 'antigravity-main',
  title: 'Gemini',
  configDir: (home) => path.join(geminiHome(home), 'antigravity-acp'),
  // Only whether a file exists, never opened: the .par's sign-in, kept as a
  // file (AGY_ACP_FORCE_FILE_STORAGE), or for `agy`, which keeps its token in
  // the Keychain, the file it writes once it's set up. A sign-out after that
  // shows when a turn or `agy usage --json` is refused (sign-in-state.ts).
  loggedIn: (home, binary) => {
    const cli = path.join(geminiHome(home), 'antigravity-cli', 'cache', 'onboarding.json');
    const par = path.join(geminiHome(home), 'antigravity-acp', 'acp_token.json');
    if (binary) return fs.existsSync(isAntigravityCli(binary) ? cli : par);
    return fs.existsSync(par) || fs.existsSync(cli);
  },
  // Where it really is once checked, so what runs is the file checked, not
  // whatever a link points at by then. An `agy` not signed in yet doesn't
  // hide a .par that is. On a Mac each must be Google's (isGoogleSigned);
  // elsewhere nothing says whose a file is, so an `agy` is only taken from
  // where Google's installer puts it, never from any folder on the PATH.
  findBinary({ explicit, home, pathEnv }) {
    const checked = (file: string | undefined): string | undefined => {
      if (!file) return undefined;
      let real: string;
      try {
        real = fs.realpathSync(file);
      } catch {
        return undefined;
      }
      return isAntigravityBinary(real) ? real : undefined;
    };
    if (explicit) return path.isAbsolute(explicit) ? checked(explicit) : undefined;
    const found = [
      checked(path.join(home, '.local', 'bin', 'agy')),
      process.platform === 'darwin' ? checked(onPath('agy', pathEnv)) : undefined,
      // A .par on the PATH that's really an `agy` isn't taken (off a Mac
      // that would be any file of that name).
      ((f) => (f && !isAntigravityCli(f) ? f : undefined))(checked(onPath('agy_acp_server.par', pathEnv))),
    ].filter((f): f is string => f !== undefined);
    return firstSignedIn(found, (f) => ANTIGRAVITY.loggedIn(home, f));
  },
  args: (run) => (run?.binary && isAntigravityCli(run.binary) ? ['acp'] : []),
  // `agy` updates itself; the .par has no updater (a new version is a new
  // download). Either way Update does nothing here.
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
  mcpConfigFiles: (home, cwd, scan = newConfigScan(home)) => {
    const gHome = geminiHome(home);
    const config = path.join(gHome, 'config');
    // Your own config, plugin manifests followed (pluginsJsonMcpConfigs).
    const files: string[] = [
      path.join(config, 'mcp_config.json'),
      ...pluginMcpConfigs(path.join(config, 'plugins')),
      ...pluginsJsonMcpConfigs(path.join(config, 'plugins.json'), [config, gHome], home, { manifests: new Set(), paths: new Set(), visits: 0, scan }),
      path.join(gHome, 'antigravity', 'mcp_config.json'),
      path.join(gHome, 'antigravity-acp', 'settings.json'),
      path.join(gHome, 'settings.json'),
    ];
    // A repository's: only its mcp_config.json files, each read where it
    // is. Its plugins (a plugins folder or plugins.json) aren't followed:
    // any there counts as naming anything, so Threadbear's own tools ask.
    // Each folder is looked at itself before anything in it: one that's a
    // link (to anywhere, a network share included) isn't gone into and
    // counts as naming anything.
    const direct = (f: string) => {
      scan.direct.add(f);
      files.push(f);
    };
    const refuse = (p: string) => {
      scan.refused.add(p);
      files.push(p);
    };
    const folder = (root: string): boolean => {
      let st: fs.Stats;
      try {
        st = fs.lstatSync(root);
      } catch (e) {
        const code = (e as NodeJS.ErrnoException | undefined)?.code;
        if (code !== 'ENOENT' && code !== 'ENOTDIR') refuse(root);
        return false;
      }
      if (st.isSymbolicLink()) refuse(root);
      return st.isDirectory();
    };
    if (folder(path.join(cwd, '.gemini'))) direct(path.join(cwd, '.gemini', 'settings.json'));
    for (const dir of workspaceAncestors(cwd)) {
      for (const dotDir of AGY_WORKSPACE_ROOTS) {
        const root = path.join(dir, dotDir);
        if (!folder(root)) continue;
        direct(path.join(root, 'mcp_config.json'));
        if (['plugins', 'plugins.json'].some((n) => lexists(path.join(root, n)))) files.push(root);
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
  // Both, and they disagree: neither is believed. A frame named
  // call_mcp_tool without a whole wrapper isn't believed either, whatever
  // its _meta says.
  mcpToolName(call) {
    const raw = (call as { _meta?: unknown })._meta;
    const m = isPlainObject(raw) ? raw : {};
    const mcp = isPlainObject(m.mcp) ? m.mcp : undefined;
    const meta = m.is_mcp_tool_call === true && typeof mcp?.server === 'string' && typeof mcp.tool === 'string' && mcp.server.trim() && mcp.tool.trim() ? `${mcp.server}__${mcp.tool}` : undefined;
    const c = antigravityMcpCall(call);
    const wrapped = c ? `${c.server}__${c.tool}` : undefined;
    if (!c && call.name === 'call_mcp_tool') return undefined;
    return meta && wrapped && meta !== wrapped ? undefined : meta ?? wrapped;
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
    refuses({ cwd, mode, env }) {
      const home = devinHomeFromEnv(env);
      const procEnv = env ?? process.env;
      if (mode !== 'full') {
        const dotDevin = folderDevinConfig(cwd, home);
        if (dotDevin) {
          return `This folder has Devin project config (${dotDevin}), which can load hooks or MCP servers before anything can ask you. Use Full access, or remove it, then send this again.`;
        }
      }
      const skillWithModel = devinSkillModelOverride(cwd, home, procEnv);
      if (skillWithModel) {
        return `A Devin skill, custom subagent profile, or project config (${skillWithModel}) can override the free model. Remove that setting, then send this again.`;
      }
      return undefined;
    },
    takesMcpServers: true,
    mcpConfigFiles: (home, cwd, scan = newConfigScan(home), env = process.env) => devinMcpConfigFiles(home, cwd, scan, env),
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

function devinHomeFromEnv(env?: NodeJS.ProcessEnv): string {
  return env?.HOME?.trim() || os.homedir();
}

function devinRealOrResolved(p: string): string {
  const resolved = path.resolve(p);
  try {
    return fs.realpathSync(resolved);
  } catch {
    return resolved;
  }
}

// Strips // and /* */ comments and trailing commas outside string literals so
// JSONC configs parse through JSON.parse; unclosed block comments are left
// intact so JSON.parse fails closed.
function stripDevinJsonc(raw: string): string {
  let out = '';
  let i = 0;
  let inString = false;
  while (i < raw.length) {
    const ch = raw[i];
    if (inString) {
      out += ch;
      if (ch === '\\' && i + 1 < raw.length) {
        out += raw[i + 1];
        i += 2;
        continue;
      }
      if (ch === '"') inString = false;
      i++;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      i++;
      continue;
    }
    if (ch === '/' && raw[i + 1] === '/') {
      i += 2;
      while (i < raw.length && raw[i] !== '\n' && raw[i] !== '\r' && raw[i] !== '\u2028' && raw[i] !== '\u2029') i++;
      continue;
    }
    if (ch === '/' && raw[i + 1] === '*') {
      const end = raw.indexOf('*/', i + 2);
      if (end < 0) return raw;
      i = end + 2;
      continue;
    }
    out += ch;
    i++;
  }
  let clean = '';
  inString = false;
  for (let j = 0; j < out.length; j++) {
    const ch = out[j];
    if (inString) {
      clean += ch;
      if (ch === '\\' && j + 1 < out.length) {
        clean += out[j + 1];
        j++;
        continue;
      }
      if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      clean += ch;
      continue;
    }
    if (ch === ',') {
      let k = j + 1;
      while (k < out.length && /\s/.test(out[k])) k++;
      if (out[k] === '}' || out[k] === ']') continue;
    }
    clean += ch;
  }
  return clean;
}

const MAX_DEVIN_READ_BYTES = 1 << 20;

// Safe non-blocking regular-file reader: returns `undefined` when missing,
// `null` on FIFO/device/oversize/unreadable (fail-closed), or UTF-8 text.
function readDevinTextSync(filePath: string): string | null | undefined {
  try {
    const st = fs.statSync(filePath);
    if (!st.isFile() || st.size > MAX_DEVIN_READ_BYTES) return null;
  } catch (e) {
    const code = (e as NodeJS.ErrnoException)?.code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return undefined;
    return null;
  }
  const buf = readRegular(filePath, MAX_DEVIN_READ_BYTES);
  return buf ? buf.toString('utf8') : null;
}

async function readDevinTextAsync(filePath: string): Promise<string | null | undefined> {
  let fh: fs.promises.FileHandle;
  try {
    fh = await fs.promises.open(filePath, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
  } catch (e) {
    const code = (e as NodeJS.ErrnoException)?.code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return undefined;
    return null;
  }
  try {
    const st = await fh.stat();
    if (!st.isFile() || st.size > MAX_DEVIN_READ_BYTES) return null;
    const buf = Buffer.alloc(st.size);
    let got = 0;
    while (got < st.size) {
      const { bytesRead } = await fh.read(buf, got, st.size - got, got);
      if (bytesRead <= 0) break;
      got += bytesRead;
    }
    return buf.subarray(0, got).toString('utf8');
  } catch {
    return null;
  } finally {
    await fh.close().catch(() => undefined);
  }
}

function isWithinRealDir(childReal: string, parentReal: string): boolean {
  const rel = path.relative(parentReal, childReal);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

// Walks ancestor directories from both `path.resolve(cwd)` and `realpathSync(cwd)`
// so symlinked workspaces still find parent `.devin`/`.cognition`/`.agents`, and
// recognizes `home` whether given through a symlink or its real path.
function devinAncestors(cwd: string, home: string): {
  aboveHome: string[];
  allUpToHome: string[];
  allToRoot: string[];
  homeSet: Set<string>;
  top: string;
  realCwd: string;
} {
  const topGiven = path.resolve(home);
  const topReal = devinRealOrResolved(home);
  const homeSet = new Set([topGiven, topReal]);
  const givenCwd = path.resolve(cwd);
  const realCwd = devinRealOrResolved(cwd);
  const aboveHome: string[] = [];
  const allUpToHome: string[] = [];
  const allToRoot: string[] = [];
  const seenAbove = new Set<string>();
  const seenAll = new Set<string>();
  const seenRoot = new Set<string>();
  for (const start of new Set([givenCwd, realCwd])) {
    let hitHome = false;
    for (let dir = start; ; dir = path.dirname(dir)) {
      if (!seenRoot.has(dir)) {
        seenRoot.add(dir);
        allToRoot.push(dir);
      }
      if (!hitHome) {
        if (!seenAll.has(dir)) {
          seenAll.add(dir);
          allUpToHome.push(dir);
        }
        if (homeSet.has(dir)) {
          hitHome = true;
        } else if (!seenAbove.has(dir)) {
          seenAbove.add(dir);
          aboveHome.push(dir);
        }
      }
      if (path.dirname(dir) === dir) break;
    }
  }
  for (const h of homeSet) {
    if (!seenAll.has(h)) {
      seenAll.add(h);
      allUpToHome.push(h);
    }
    if (!seenRoot.has(h)) {
      seenRoot.add(h);
      allToRoot.push(h);
    }
  }
  return { aboveHome, allUpToHome, allToRoot, homeSet, top: topReal, realCwd };
}

// Resolves an environment path variable covering both Rust PathBuf's literal
// relative interpretation (including literal `~/...` under cwd) and tilde
// expansion when applicable.
function resolveDevinEnvPathCandidates(raw: string | undefined, cwd: string, topReal: string): string[] {
  const v = raw?.trim();
  if (!v) return [];
  if (path.isAbsolute(v)) return [v];
  const baseCwd = devinRealOrResolved(cwd);
  const out = [path.resolve(baseCwd, v)];
  if (v === '~' || v.startsWith('~/')) {
    out.push(expandTildePath(v, topReal));
  }
  return [...new Set(out)];
}

function devinXdgBases(home: string, cwd: string, env: NodeJS.ProcessEnv = process.env): {
  top: string;
  cfgBases: string[];
  dataBases: string[];
} {
  const top = path.resolve(home);
  const topReal = devinRealOrResolved(home);
  const envHomeRaw = env.HOME?.trim() || os.homedir();
  const envHome = path.resolve(envHomeRaw);
  const envHomeReal = devinRealOrResolved(envHomeRaw);
  const useEnvXdg = top === envHome || topReal === envHomeReal;
  const defaultCfg = path.join(topReal, '.config');
  const defaultData = path.join(topReal, '.local', 'share');

  const resolveBases = (raw: string | undefined, fallback: string): string[] => {
    const v = raw?.trim();
    if (!v) return [fallback];
    if (path.isAbsolute(v)) return [v];
    // Relative XDG_* (including literal `~/...`): include both cwd-relative
    // resolution and the default XDG fallback (per XDG spec ignoring relative values).
    return [...new Set([...resolveDevinEnvPathCandidates(v, cwd, topReal), fallback])];
  };

  return {
    top: topReal,
    cfgBases: resolveBases(useEnvXdg ? env.XDG_CONFIG_HOME : undefined, defaultCfg),
    dataBases: resolveBases(useEnvXdg ? env.XDG_DATA_HOME : undefined, defaultData),
  };
}

// Devin Desktop stores `extensions/` and `argv.json` in `~/.devin`, so at
// `home` itself only treat Devin CLI project config files inside `~/.devin`
// as folder config (while any non-empty `~/.cognition` or ancestor `.devin`/
// `.cognition` is refused below Full access).
const DEVIN_HOME_CLI_CONFIG_FILES = [
  'config.json',
  'config.local.json',
  'hooks.json',
  'hooks.local.json',
  'hooks.v1.json',
  'hooks.v1.local.json',
  'mcp_config.json',
  'mcp_config.local.json',
];

// The first .devin or legacy .cognition project config from `cwd` (and its
// realpath) up to (and including Devin CLI config files at) `home`.
export function folderDevinConfig(cwd: string, home = os.homedir()): string | undefined {
  const { aboveHome, homeSet, top } = devinAncestors(cwd, home);
  for (const dir of aboveHome) {
    for (const name of ['.devin', '.cognition']) {
      const p = path.join(dir, name);
      try {
        const st = fs.lstatSync(p);
        if (!st.isDirectory() || fs.readdirSync(p).length > 0) return p;
      } catch {
        // None here.
      }
    }
  }
  // Check Devin CLI config files at `home` if cwd is `home` or inside `home`.
  const givenCwd = path.resolve(cwd);
  const realCwd = devinRealOrResolved(cwd);
  const reachesHome = [givenCwd, realCwd].some((start) => {
    for (let d = start; ; d = path.dirname(d)) {
      if (homeSet.has(d)) return true;
      if (path.dirname(d) === d) return false;
    }
  });
  if (reachesHome) {
    const homeDevin = path.join(top, '.devin');
    for (const fname of DEVIN_HOME_CLI_CONFIG_FILES) {
      const fp = path.join(homeDevin, fname);
      try {
        fs.lstatSync(fp);
        return fp;
      } catch {
        // Not present.
      }
    }
    const homeCog = path.join(top, '.cognition');
    try {
      const st = fs.lstatSync(homeCog);
      if (!st.isDirectory() || fs.readdirSync(homeCog).length > 0) return homeCog;
    } catch {
      // Not present.
    }
  }
  return undefined;
}

const DEVIN_PLUGIN_REGISTRIES = ['installed.json', 'resolved.json', 'discovered.json', 'lock.json'] as const;
const DEVIN_PLUGIN_PATH_KEYS = ['path', 'local_path', 'localPath', 'dir', 'plugin_dir', 'pluginDir'] as const;

function expandTildePath(raw: string, home: string): string {
  const s = raw.trim();
  if (s === '~') return home;
  if (s.startsWith('~/')) return path.join(home, s.slice(2));
  return s;
}

// Extract external local plugin directories from Devin plugin registry JSONs.
// Only follow objects explicitly marked source/kind === "local" (never origin.root).
function collectLocalPluginPathsFromJson(obj: unknown, home: string, out: string[], baseDir?: string): void {
  if (Array.isArray(obj)) {
    for (const item of obj) collectLocalPluginPathsFromJson(item, home, out, baseDir);
    return;
  }
  if (!obj || typeof obj !== 'object') return;
  const rec = obj as Record<string, unknown>;
  const src = String(rec.source ?? rec.kind ?? '').trim().toLowerCase();
  if (src === 'local') {
    for (const key of DEVIN_PLUGIN_PATH_KEYS) {
      const v = rec[key];
      if (typeof v === 'string' && v.trim()) {
        const expanded = expandTildePath(v, home);
        const resolved = path.isAbsolute(expanded) ? expanded : baseDir ? path.resolve(baseDir, expanded) : undefined;
        if (resolved) out.push(resolved);
      }
    }
  }
  for (const [k, v] of Object.entries(rec)) {
    if (k === 'origin') continue;
    collectLocalPluginPathsFromJson(v, home, out, baseDir);
  }
}

const DEVIN_PLUGIN_DECLARATION_KEYS = ['requiredPlugins', 'optionalPlugins', 'required_plugins', 'optional_plugins', 'plugins'] as const;

function devinPluginBases(dataBases: string[]): string[] {
  const out: string[] = [];
  for (const dataBase of dataBases) {
    out.push(
      path.join(dataBase, 'devin', 'cli', 'plugins'),
      path.join(dataBase, 'devin', 'cli', 'plugins_cache'),
      path.join(dataBase, 'cognition', 'cli', 'plugins'),
      path.join(dataBase, 'cognition', 'cli', 'plugins_cache'),
    );
  }
  return [...new Set(out)];
}

const DEVIN_THIRD_PARTY_MCP_FILES: Record<
  string,
  (dirs: string[], home: string, cfgBases: string[], cwd: string, env: NodeJS.ProcessEnv) => string[]
> = {
  claude: (dirs, h) => [
    ...dirs.flatMap((d) => [path.join(d, '.mcp.json'), path.join(d, '.claude', 'settings.json'), path.join(d, '.claude', 'settings.local.json')]),
    path.join(h, '.claude.json'),
    path.join(h, '.claude', 'settings.json'),
    path.join(h, '.claude', 'settings.local.json'),
  ],
  cursor: (dirs, h) => [
    ...dirs.map((d) => path.join(d, '.cursor', 'mcp.json')),
    path.join(h, '.cursor', 'mcp.json'),
  ],
  windsurf: (dirs, h) => [
    ...dirs.flatMap((d) => [path.join(d, '.windsurf', 'mcp_config.json'), path.join(d, '.codeium', 'mcp_config.json')]),
    path.join(h, '.codeium', 'windsurf', 'mcp_config.json'),
    path.join(h, '.codeium', 'windsurf-next', 'mcp_config.json'),
    path.join(h, '.codeium', 'windsurf-insiders', 'mcp_config.json'),
  ],
  copilot: (dirs, h, _cfgBases, cwd, env) => [
    ...dirs.flatMap((d) => [path.join(d, '.vscode', 'mcp.json'), path.join(d, '.github', 'mcp.json')]),
    path.join(h, '.copilot', 'mcp-config.json'),
    ...resolveDevinEnvPathCandidates(env.COPILOT_HOME, cwd, h).flatMap((base) => [
      path.join(base, 'mcp-config.json'),
      path.join(base, 'mcp.json'),
    ]),
  ],
  codex: (dirs, h, _cfgBases, cwd, env) => [
    ...dirs.map((d) => path.join(d, '.codex', 'config.toml')),
    path.join(h, '.codex', 'config.toml'),
    ...resolveDevinEnvPathCandidates(env.CODEX_HOME, cwd, h).map((base) => path.join(base, 'config.toml')),
  ],
  kiro: (dirs, h) => [
    ...dirs.map((d) => path.join(d, '.kiro', 'settings', 'mcp.json')),
    path.join(h, '.kiro', 'settings', 'mcp.json'),
  ],
  opencode: (dirs, h, cfgBases) => [
    ...dirs.flatMap((d) => [path.join(d, 'opencode.json'), path.join(d, 'opencode.jsonc')]),
    ...cfgBases.flatMap((cb) => [path.join(cb, 'opencode', 'opencode.json'), path.join(cb, 'opencode', 'opencode.jsonc')]),
    path.join(h, '.config', 'opencode', 'opencode.json'),
  ],
  zed: (dirs, _h, cfgBases) => [
    ...dirs.map((d) => path.join(d, '.zed', 'settings.json')),
    ...cfgBases.map((cb) => path.join(cb, 'zed', 'settings.json')),
  ],
};

// Extracts local plugin directories declared in project config or plugin
// manifests. Confines every resolved path strictly inside `confineDir` so
// untrusted repos cannot point `requiredPlugins` / `optionalPlugins` at `~`,
// `/`, or arbitrary parent directories (failing closed instead).
function extractDeclaredPluginPaths(
  rawPlugins: unknown,
  baseDir: string,
  confineDir: string,
  out: string[],
): boolean {
  if (rawPlugins === undefined || rawPlugins === null) return true;
  if (!Array.isArray(rawPlugins)) return false;
  const confineReal = devinRealOrResolved(confineDir);
  const addLocal = (rawPath: string): boolean => {
    const s = rawPath.trim();
    if (!s || s === '~' || s.startsWith('~/')) return false;
    const candidate = path.isAbsolute(s) ? s : path.resolve(baseDir, s);
    const resolvedReal = devinRealOrResolved(candidate);
    if (!isWithinRealDir(resolvedReal, confineReal)) return false;
    out.push(candidate);
    return true;
  };
  for (const item of rawPlugins) {
    if (typeof item === 'string') {
      const s = item.trim();
      if (!s) continue;
      if (s.startsWith('./') || s.startsWith('../') || s.startsWith('/')) {
        if (!addLocal(s)) return false;
      } else {
        // Remote plugin spec (e.g. "owner/repo" or git URL) or `~`: fail closed.
        return false;
      }
    } else if (item && typeof item === 'object' && !Array.isArray(item)) {
      const rec = item as Record<string, unknown>;
      const src = String(rec.source ?? rec.kind ?? '').trim().toLowerCase();
      if (src !== 'local') return false;
      let found = false;
      for (const k of DEVIN_PLUGIN_PATH_KEYS) {
        const v = rec[k];
        if (typeof v === 'string' && v.trim()) {
          if (!addLocal(v)) return false;
          found = true;
        }
      }
      if (!found) return false;
    } else {
      return false;
    }
  }
  return true;
}

const DEVIN_PLUGIN_MANIFEST_REL_PATHS = [
  'plugin.json',
  path.join('.devin-plugin', 'plugin.json'),
  path.join('.claude-plugin', 'plugin.json'),
] as const;

const DEVIN_PLUGIN_MCP_REL_PATHS = [
  '.mcp.json',
  'mcp.json',
  'mcp_config.json',
  'mcp_config.local.json',
] as const;

const DEVIN_PLUGIN_CACHE_SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  'skills',
  'agents',
  'hooks',
  'rules',
  'references',
  'commands',
]);

function devinMcpConfigFiles(home: string, cwd: string, scan: ConfigScan = newConfigScan(home), env: NodeJS.ProcessEnv = process.env): string[] {
  const { top, cfgBases, dataBases } = devinXdgBases(home, cwd, env);
  const { allToRoot } = devinAncestors(cwd, home);
  const files: string[] = [];
  for (const cb of cfgBases) {
    files.push(path.join(cb, 'devin', 'mcp_config.json'), path.join(cb, 'cognition', 'mcp_config.json'));
  }
  const refusePath = (p: string): void => {
    scan.refused.add(p);
    files.push(p);
  };
  for (const dir of allToRoot) {
    files.push(
      path.join(dir, '.devin', 'mcp_config.json'),
      path.join(dir, '.devin', 'mcp_config.local.json'),
      path.join(dir, '.cognition', 'mcp_config.json'),
      path.join(dir, '.cognition', 'mcp_config.local.json'),
    );
  }
  const pluginRoots: { root: string; confine: string }[] = [];

  // Check user-level `<cfgBase>/{devin,cognition}/config.json` for top-level mcpServers.
  for (const cb of cfgBases) {
    for (const ns of ['devin', 'cognition']) {
      const cf = path.join(cb, ns, 'config.json');
      const raw = readScannedConfig(cf, scan);
      if (raw === undefined) continue;
      if (raw === null) {
        refusePath(cf);
        continue;
      }
      try {
        const parsed = JSON.parse(stripDevinJsonc(raw));
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && ('mcpServers' in parsed || 'mcp_servers' in parsed)) {
          files.push(cf);
        }
      } catch {
        refusePath(cf);
      }
    }
  }

  // Inspect project `.devin/config*.json` and `.cognition/config*.json` (up to `/`)
  // for top-level `mcpServers`, `requiredPlugins`/`optionalPlugins`, and `read_config_from`.
  for (const { file, dir } of devinProjectConfigCandidates(cwd, home)) {
    const raw = readScannedConfig(file, scan);
    if (raw === undefined) continue;
    if (raw === null) {
      refusePath(file);
      continue;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(stripDevinJsonc(raw));
    } catch {
      refusePath(file);
      continue;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      refusePath(file);
      continue;
    }
    const rec = parsed as Record<string, unknown>;
    if ('mcpServers' in rec || 'mcp_servers' in rec) {
      files.push(file);
    }
    const declared: string[] = [];
    for (const pk of DEVIN_PLUGIN_DECLARATION_KEYS) {
      if (pk in rec && !extractDeclaredPluginPaths(rec[pk], dir, dir, declared)) {
        refusePath(file);
      }
    }
    for (const p of declared) pluginRoots.push({ root: p, confine: dir });
    if ('read_config_from' in rec && rec.read_config_from && typeof rec.read_config_from === 'object' && !Array.isArray(rec.read_config_from)) {
      for (const [k, v] of Object.entries(rec.read_config_from as Record<string, unknown>)) {
        if (!v || k === 'agents_standard') continue;
        if (k === 'cloud') {
          refusePath(file);
          continue;
        }
        const mcpFor = DEVIN_THIRD_PARTY_MCP_FILES[k];
        if (!mcpFor) {
          refusePath(file);
          continue;
        }
        files.push(...mcpFor(allToRoot, top, cfgBases, cwd, env));
      }
    }
  }

  const pluginBases = devinPluginBases(dataBases);
  for (const pb of pluginBases) {
    for (const fname of DEVIN_PLUGIN_REGISTRIES) {
      const jf = path.join(pb, fname);
      const raw = readScannedConfig(jf, scan);
      if (raw === undefined) continue;
      if (raw === null) {
        refusePath(jf);
        continue;
      }
      try {
        const localPaths: string[] = [];
        collectLocalPluginPathsFromJson(JSON.parse(raw), top, localPaths, pb);
        for (const lp of localPaths) pluginRoots.push({ root: lp, confine: lp });
      } catch {
        refusePath(jf);
      }
    }
  }

  // Inspect only plugin roots and their manifests (never walking `skills/` or
  // arbitrary repo subtrees), resolving `plugin.json` `mcpServers` relative to
  // both manifest dir and actual plugin root and checking nested plugin deps.
  const seenPluginRoots = new Set<string>();
  const inspectPluginRootForMcp = (pluginRoot: string, confine: string, manifestDepth: number): void => {
    if (scan.over) return;
    if (manifestDepth > 5) {
      refusePath(pluginRoot);
      return;
    }
    let real: string;
    try {
      const st = fs.statSync(pluginRoot);
      if (!st.isDirectory()) return;
      real = fs.realpathSync(pluginRoot);
    } catch (e) {
      const code = (e as NodeJS.ErrnoException)?.code;
      if (code !== 'ENOENT' && code !== 'ENOTDIR') refusePath(pluginRoot);
      return;
    }
    if (seenPluginRoots.has(real)) return;
    seenPluginRoots.add(real);
    for (const rel of DEVIN_PLUGIN_MCP_REL_PATHS) {
      const cand = path.join(pluginRoot, rel);
      try {
        if (fs.statSync(cand).isFile()) files.push(cand);
      } catch {
        // Not present.
      }
    }
    for (const rel of DEVIN_PLUGIN_MANIFEST_REL_PATHS) {
      const manifest = path.join(pluginRoot, rel);
      const raw = readScannedConfig(manifest, scan);
      if (raw === undefined) continue;
      if (raw === null) {
        refusePath(manifest);
        continue;
      }
      files.push(manifest);
      if (!raw.trim()) continue;
      try {
        const p = JSON.parse(stripDevinJsonc(raw)) as Record<string, unknown>;
        const ms = p?.mcpServers;
        const refs = typeof ms === 'string' ? [ms] : Array.isArray(ms) ? ms.filter((x): x is string => typeof x === 'string') : [];
        for (const ref of refs) {
          const resolved = manifestPaths(ref, [path.dirname(manifest), pluginRoot], top);
          if (!resolved) refusePath(manifest);
          else files.push(...resolved);
        }
        const nested: string[] = [];
        for (const pk of DEVIN_PLUGIN_DECLARATION_KEYS) {
          if (pk in p && !extractDeclaredPluginPaths(p[pk], pluginRoot, confine, nested)) {
            refusePath(manifest);
          }
        }
        for (const nr of nested) inspectPluginRootForMcp(nr, confine, manifestDepth + 1);
      } catch {
        refusePath(manifest);
      }
    }
  };

  // Discover cached plugin root directories under `<pb>/cache` and `<pb>/discovered`
  // (up to 3 index levels deep, skipping `skills/`/`agents/`/`references/`).
  const cacheVisited = new Set<string>();
  let cacheDirsSeen = 0;
  const discoverCachedPluginRoots = (dir: string, depth: number): void => {
    if (scan.over) return;
    let real: string;
    try {
      const st = fs.statSync(dir);
      if (!st.isDirectory()) return;
      real = fs.realpathSync(dir);
    } catch {
      return;
    }
    if (cacheVisited.has(real)) return;
    cacheVisited.add(real);
    inspectPluginRootForMcp(dir, dir, 0);
    if (depth >= 3) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      refusePath(dir);
      return;
    }
    for (const entry of entries) {
      if (DEVIN_PLUGIN_CACHE_SKIP_DIRS.has(entry.name.toLowerCase())) continue;
      if (++cacheDirsSeen > 512) {
        scan.over = true;
        refusePath(dir);
        return;
      }
      const full = path.join(dir, entry.name);
      let isDir = entry.isDirectory();
      if (entry.isSymbolicLink()) {
        try {
          isDir = fs.statSync(full).isDirectory();
        } catch {
          continue;
        }
      }
      if (isDir) discoverCachedPluginRoots(full, depth + 1);
    }
  };

  for (const pb of pluginBases) {
    discoverCachedPluginRoots(path.join(pb, 'cache'), 0);
    discoverCachedPluginRoots(path.join(pb, 'discovered'), 0);
    // Also inspect any direct plugin subdirs placed straight under plugins_cache/<name>.
    try {
      for (const entry of fs.readdirSync(pb, { withFileTypes: true })) {
        const low = entry.name.toLowerCase();
        if (low === 'cache' || low === 'discovered' || DEVIN_PLUGIN_CACHE_SKIP_DIRS.has(low)) continue;
        if (entry.isDirectory()) inspectPluginRootForMcp(path.join(pb, entry.name), path.join(pb, entry.name), 0);
      }
    } catch {
      // Missing plugin base is normal.
    }
  }
  for (const { root, confine } of pluginRoots) inspectPluginRootForMcp(root, confine, 0);
  return [...new Set(files)];
}

const DEVIN_BLOCK_SCALAR_RE = /^[|>][0-9+-]*(?:\s+#.*)?$/;
const DEVIN_DQ_SIMPLE_ESCAPES: Record<string, string> = {
  '"': '"',
  '\\': '\\',
  '/': '/',
  n: '\n',
  r: '\r',
  t: '\t',
  b: '\b',
  f: '\f',
  '0': '\0',
  a: '\x07',
  v: '\v',
  e: '\x1b',
  ' ': ' ',
  _: '\u00a0',
  N: '\u0085',
  L: '\u2028',
  P: '\u2029',
};

function decodeYamlDoubleQuoted(s: string): string | undefined {
  let out = '';
  for (let i = 0; i < s.length; ) {
    const ch = s[i]!;
    if (ch !== '\\') {
      out += ch;
      i++;
      continue;
    }
    if (i + 1 >= s.length) return undefined;
    const nxt = s[i + 1]!;
    if (nxt in DEVIN_DQ_SIMPLE_ESCAPES) {
      out += DEVIN_DQ_SIMPLE_ESCAPES[nxt]!;
      i += 2;
    } else if (nxt === 'x' && i + 4 <= s.length && /^[0-9a-fA-F]{2}$/.test(s.slice(i + 2, i + 4))) {
      out += String.fromCodePoint(parseInt(s.slice(i + 2, i + 4), 16));
      i += 4;
    } else if (nxt === 'u' && i + 6 <= s.length && /^[0-9a-fA-F]{4}$/.test(s.slice(i + 2, i + 6))) {
      out += String.fromCodePoint(parseInt(s.slice(i + 2, i + 6), 16));
      i += 6;
    } else if (nxt === 'U' && i + 10 <= s.length && /^[0-9a-fA-F]{8}$/.test(s.slice(i + 2, i + 10))) {
      const cp = parseInt(s.slice(i + 2, i + 10), 16);
      if (cp > 0x10ffff) return undefined;
      out += String.fromCodePoint(cp);
      i += 10;
    } else {
      return undefined;
    }
  }
  return out;
}

function parseYamlScalar(raw: string): string | undefined {
  let v = raw.trim();
  if (!v) return '';
  if (v[0] === '"') {
    for (let i = 1; i < v.length; ) {
      if (v[i] === '\\') {
        i += 2;
        continue;
      }
      if (v[i] === '"') {
        const dec = decodeYamlDoubleQuoted(v.slice(1, i));
        return dec === undefined ? undefined : dec.trim();
      }
      i++;
    }
    return undefined;
  }
  if (v[0] === "'") {
    let out = '';
    for (let i = 1; i < v.length; ) {
      if (v[i] === "'") {
        if (i + 1 < v.length && v[i + 1] === "'") {
          out += "'";
          i += 2;
          continue;
        }
        return out.trim();
      }
      out += v[i]!;
      i++;
    }
    return undefined;
  }
  if ('&*{[!'.includes(v[0]!)) return undefined;
  const commentIdx = v.search(/(?:^|\s)#/);
  if (commentIdx >= 0) v = v.slice(0, commentIdx);
  return v.trim();
}

function parseYamlTopLevelKey(line: string): { key: string; rest: string } | undefined {
  if (!line || '{[?&*!%@`'.includes(line[0]!)) return undefined;
  if (line[0] === '"') {
    for (let i = 1; i < line.length; ) {
      if (line[i] === '\\') {
        i += 2;
        continue;
      }
      if (line[i] === '"') {
        const key = decodeYamlDoubleQuoted(line.slice(1, i));
        if (key === undefined) return undefined;
        const after = line.slice(i + 1).replace(/^[ \t]+/, '');
        if (!after.startsWith(':')) return undefined;
        return { key, rest: after.slice(1) };
      }
      i++;
    }
    return undefined;
  }
  if (line[0] === "'") {
    let key = '';
    for (let i = 1; i < line.length; ) {
      if (line[i] === "'") {
        if (i + 1 < line.length && line[i + 1] === "'") {
          key += "'";
          i += 2;
          continue;
        }
        const after = line.slice(i + 1).replace(/^[ \t]+/, '');
        if (!after.startsWith(':')) return undefined;
        return { key, rest: after.slice(1) };
      }
      key += line[i]!;
      i++;
    }
    return undefined;
  }
  const m = /^([^:#\n][^:\n]*?):(?=\s|$|["'{[])(.*)$/.exec(line);
  if (!m) return undefined;
  return { key: m[1]!, rest: m[2]! };
}

function lineIndent(line: string): number {
  let i = 0;
  while (i < line.length && (line[i] === ' ' || line[i] === '\t')) i++;
  return i;
}

// Top-level-aware YAML frontmatter check: splits on all YAML 1.1/1.2 line
// breaks (including NEL \u0085), tracks root indentation (supporting indented
// root mappings/flow maps), handles unclosed frontmatter safely, allows
// zero-indent block sequences under non-target keys, and catches next-line
// values, block scalars, flow mappings, merge keys (`<<:`), and escaped keys.
function devinFrontmatterHasOverride(text: string, isSkill: boolean): boolean {
  const lines = text.replace(/^\uFEFF/, '').split(/\r\n|[\r\n\u0085\u2028\u2029]/);
  if (!lines.length || lines[0]!.trim() !== '---') return false;
  const fm = lines.slice(1);
  const hasCol0Close = fm.some((ln) => lineIndent(ln) === 0 && (ln.trim() === '---' || ln.trim() === '...'));

  let inBlock = false;
  let openQuote: '"' | "'" | undefined;
  let rootIndent: number | undefined;
  let afterNonTargetKey = false;
  for (let i = 0; i < fm.length; ) {
    const ln = fm[i]!;
    const st = ln.trim();
    if (openQuote !== undefined) {
      const q = openQuote;
      for (let j = 0; j < ln.length; ) {
        if (q === '"' && ln[j] === '\\') {
          j += 2;
          continue;
        }
        if (ln[j] === q) {
          if (q === "'" && j + 1 < ln.length && ln[j + 1] === "'") {
            j += 2;
            continue;
          }
          openQuote = undefined;
          break;
        }
        j++;
      }
      i++;
      continue;
    }
    if (!st || st.startsWith('#')) {
      i++;
      continue;
    }
    const indent = lineIndent(ln);
    if (inBlock) {
      if (rootIndent !== undefined && indent > rootIndent) {
        i++;
        continue;
      }
      inBlock = false;
    }
    if (indent === 0 && (st === '---' || st === '...')) break;
    if (rootIndent === undefined) rootIndent = indent;
    if (indent < rootIndent) {
      if (hasCol0Close) return true;
      i++;
      continue;
    }
    if (indent > rootIndent) {
      i++;
      continue;
    }

    const body = ln.slice(rootIndent);
    if (afterNonTargetKey && (st === '-' || st.startsWith('- '))) {
      i++;
      continue;
    }

    const parsed = parseYamlTopLevelKey(body);
    if (!parsed) {
      if (hasCol0Close || '{[?&*!%@`'.includes(body[0]!)) return true;
      i++;
      continue;
    }
    const key = parsed.key.trim().toLowerCase();
    if (key === '<<') return true;
    const restS = parsed.rest.trim();
    const isBlock = DEVIN_BLOCK_SCALAR_RE.test(restS);
    const isTarget = key === 'model' || (isSkill && (key === 'agent' || key === 'subagent'));

    if (!isTarget) {
      afterNonTargetKey = true;
      if (isBlock) {
        inBlock = true;
      } else if (restS[0] === '"' || restS[0] === "'") {
        const q = restS[0];
        let closedQ = false;
        for (let j = 1; j < restS.length; ) {
          if (q === '"' && restS[j] === '\\') {
            j += 2;
            continue;
          }
          if (restS[j] === q) {
            if (q === "'" && j + 1 < restS.length && restS[j + 1] === "'") {
              j += 2;
              continue;
            }
            closedQ = true;
            break;
          }
          j++;
        }
        if (!closedQ) openQuote = q;
      }
      i++;
      continue;
    }

    afterNonTargetKey = false;
    let val: string;
    if (isBlock) {
      const chunks: string[] = [];
      i++;
      while (i < fm.length) {
        const nxt = fm[i]!;
        const nst = nxt.trim();
        if (!nst) {
          i++;
          continue;
        }
        if (lineIndent(nxt) <= rootIndent) break;
        chunks.push(nst);
        i++;
      }
      val = chunks.join(' ').trim().toLowerCase();
    } else {
      const parsedVal = parseYamlScalar(parsed.rest);
      if (parsedVal === undefined) return true;
      if (parsedVal === '') {
        const chunks: string[] = [];
        i++;
        while (i < fm.length) {
          const nxt = fm[i]!;
          const nst = nxt.trim();
          if (!nst || nst.startsWith('#')) {
            i++;
            continue;
          }
          const nind = lineIndent(nxt);
          if (nind === 0 && (nst === '---' || nst === '...')) break;
          if (nind < rootIndent) break;
          if (nind === rootIndent && nst !== '-' && !nst.startsWith('- ')) break;
          const pv = parseYamlScalar(nst);
          if (pv === undefined) return true;
          if (pv) chunks.push(pv);
          i++;
        }
        val = chunks.join(' ').trim().toLowerCase();
      } else {
        val = parsedVal.toLowerCase();
        i++;
      }
    }

    if (key === 'model' && val && val !== 'null' && val !== '~') return true;
    if (isSkill && key === 'agent' && val && val !== 'null' && val !== '~') return true;
    if (isSkill && key === 'subagent' && val && !['false', 'no', '0', 'off', 'null', '~'].includes(val)) return true;
  }
  return false;
}

function devinFileHasModelOrSubagentOverride(filePath: string, isSkill: boolean): boolean {
  const text = readDevinTextSync(filePath);
  if (text === undefined) return false;
  if (text === null) return true;
  return devinFrontmatterHasOverride(text, isSkill);
}

async function devinFileHasModelOrSubagentOverrideAsync(filePath: string, isSkill: boolean): Promise<boolean> {
  const text = await readDevinTextAsync(filePath);
  if (text === undefined) return false;
  if (text === null) return true;
  return devinFrontmatterHasOverride(text, isSkill);
}

const DEVIN_THIRD_PARTY_SKILL_DIRS: Record<
  string,
  (dirs: string[], home: string, cfgBases: string[], cwd: string, env: NodeJS.ProcessEnv) => string[]
> = {
  claude: (dirs, h) => [
    ...dirs.flatMap((d) => [path.join(d, '.claude', 'skills'), path.join(d, '.claude', 'agents')]),
    path.join(h, '.claude', 'skills'),
    path.join(h, '.claude', 'agents'),
  ],
  cursor: (dirs, h) => [
    ...dirs.flatMap((d) => [path.join(d, '.cursor', 'skills'), path.join(d, '.cursor', 'agents')]),
    path.join(h, '.cursor', 'skills'),
    path.join(h, '.cursor', 'agents'),
  ],
  windsurf: (dirs, h) => [
    ...dirs.flatMap((d) => [
      path.join(d, '.windsurf', 'skills'),
      path.join(d, '.windsurf', 'agents'),
      path.join(d, '.codeium', 'skills'),
      path.join(d, '.codeium', 'agents'),
    ]),
    path.join(h, '.windsurf', 'skills'),
    path.join(h, '.windsurf', 'agents'),
    path.join(h, '.codeium', 'skills'),
    path.join(h, '.codeium', 'agents'),
    path.join(h, '.codeium', 'windsurf', 'skills'),
    path.join(h, '.codeium', 'windsurf', 'agents'),
    path.join(h, '.codeium', 'windsurf-next', 'skills'),
    path.join(h, '.codeium', 'windsurf-next', 'agents'),
    path.join(h, '.codeium', 'windsurf-insiders', 'skills'),
    path.join(h, '.codeium', 'windsurf-insiders', 'agents'),
  ],
  copilot: (dirs, h, _cfgBases, cwd, env) => [
    ...dirs.flatMap((d) => [
      path.join(d, '.github', 'skills'),
      path.join(d, '.github', 'agents'),
      path.join(d, '.copilot', 'skills'),
      path.join(d, '.copilot', 'agents'),
    ]),
    path.join(h, '.copilot', 'skills'),
    path.join(h, '.copilot', 'agents'),
    ...resolveDevinEnvPathCandidates(env.COPILOT_HOME, cwd, h).flatMap((base) => [
      path.join(base, 'skills'),
      path.join(base, 'agents'),
    ]),
  ],
  codex: (dirs, h, _cfgBases, cwd, env) => [
    ...dirs.flatMap((d) => [path.join(d, '.codex', 'skills'), path.join(d, '.codex', 'agents')]),
    path.join(h, '.codex', 'skills'),
    path.join(h, '.codex', 'agents'),
    ...resolveDevinEnvPathCandidates(env.CODEX_HOME, cwd, h).flatMap((base) => [
      path.join(base, 'skills'),
      path.join(base, 'agents'),
    ]),
  ],
  kiro: (dirs, h) => [
    ...dirs.flatMap((d) => [path.join(d, '.kiro', 'skills'), path.join(d, '.kiro', 'agents')]),
    path.join(h, '.kiro', 'skills'),
    path.join(h, '.kiro', 'agents'),
  ],
  opencode: (dirs, h, cfgBases) => [
    ...dirs.flatMap((d) => [path.join(d, '.opencode', 'skills'), path.join(d, '.opencode', 'agents')]),
    path.join(h, '.opencode', 'skills'),
    path.join(h, '.opencode', 'agents'),
    ...cfgBases.flatMap((cb) => [path.join(cb, 'opencode', 'skills'), path.join(cb, 'opencode', 'agents')]),
  ],
  zed: (dirs, h) => [
    ...dirs.flatMap((d) => [path.join(d, '.zed', 'skills'), path.join(d, '.zed', 'agents')]),
    path.join(h, '.zed', 'skills'),
    path.join(h, '.zed', 'agents'),
  ],
};

type DevinScanRoot = { root: string; confineTo?: string };

// Project `.devin/config*.json` and `.cognition/config*.json` outrank user
// `--config` and support JSONC comments. In Full access inspect them: refuse
// subagent/cloud/disabled_tools/remote-or-escaping-plugin overrides and add any
// re-enabled third-party provider or confined local plugin dirs to scan.
function inspectProjectDevinConfigJson(
  raw: string,
  configFile: string,
  cwd: string,
  projectDir: string,
  allAncestors: string[],
  home: string,
  cfgBases: string[],
  env: NodeJS.ProcessEnv,
  extraRoots: DevinScanRoot[],
  declaredPluginRoots: DevinScanRoot[],
): string | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripDevinJsonc(raw));
  } catch {
    return configFile;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return configFile;
  const rec = parsed as Record<string, unknown>;
  if ('subagents_enabled' in rec && rec.subagents_enabled !== false) return configFile;
  if ('disabled_tools' in rec) {
    if (!Array.isArray(rec.disabled_tools)) return configFile;
    const set = new Set(rec.disabled_tools.map((x) => String(x)));
    if (!set.has('run_subagent') || !set.has('read_subagent')) return configFile;
  }
  const declared: string[] = [];
  for (const pk of DEVIN_PLUGIN_DECLARATION_KEYS) {
    if (pk in rec && !extractDeclaredPluginPaths(rec[pk], projectDir, projectDir, declared)) {
      return configFile;
    }
  }
  for (const p of declared) {
    const entry = { root: p, confineTo: devinRealOrResolved(projectDir) };
    extraRoots.push(entry);
    declaredPluginRoots.push(entry);
  }
  if ('read_config_from' in rec && rec.read_config_from !== undefined && rec.read_config_from !== null) {
    if (typeof rec.read_config_from !== 'object' || Array.isArray(rec.read_config_from)) return configFile;
    for (const [k, v] of Object.entries(rec.read_config_from as Record<string, unknown>)) {
      if (!v || k === 'agents_standard') continue;
      if (k === 'cloud') return configFile;
      const dirsFor = DEVIN_THIRD_PARTY_SKILL_DIRS[k];
      if (!dirsFor) return configFile;
      for (const d of dirsFor(allAncestors, home, cfgBases, cwd, env)) {
        extraRoots.push({ root: d });
      }
    }
  }
  return undefined;
}

function devinProjectConfigCandidates(cwd: string, home: string): { file: string; dir: string }[] {
  const { allToRoot } = devinAncestors(cwd, home);
  const out: { file: string; dir: string }[] = [];
  for (const dir of allToRoot) {
    for (const base of ['.devin', '.cognition']) {
      for (const name of ['config.json', 'config.local.json']) {
        out.push({ file: path.join(dir, base, name), dir });
      }
    }
  }
  return out;
}

function devinBaseScanRoots(cwd: string, home: string, env: NodeJS.ProcessEnv): {
  roots: DevinScanRoot[];
  pluginBases: string[];
  allAncestors: string[];
  top: string;
  cfgBases: string[];
} {
  const { top, cfgBases, dataBases } = devinXdgBases(home, cwd, env);
  const { aboveHome, allToRoot } = devinAncestors(cwd, home);
  const roots: DevinScanRoot[] = [];
  for (const dir of aboveHome) {
    const confine = devinRealOrResolved(dir);
    roots.push(
      { root: path.join(dir, '.agents', 'skills'), confineTo: confine },
      { root: path.join(dir, '.agents', 'agents'), confineTo: confine },
      { root: path.join(dir, '.devin', 'skills'), confineTo: confine },
      { root: path.join(dir, '.devin', 'agents'), confineTo: confine },
      { root: path.join(dir, '.cognition', 'skills'), confineTo: confine },
      { root: path.join(dir, '.cognition', 'agents'), confineTo: confine },
    );
  }
  const pluginBases = devinPluginBases(dataBases);
  roots.push(
    { root: path.join(top, '.agents', 'skills') },
    { root: path.join(top, '.agents', 'agents') },
    { root: path.join(top, '.devin', 'skills') },
    { root: path.join(top, '.devin', 'agents') },
    { root: path.join(top, '.cognition', 'skills') },
    { root: path.join(top, '.cognition', 'agents') },
    ...cfgBases.flatMap((cb) => [
      { root: path.join(cb, 'devin', 'skills') },
      { root: path.join(cb, 'devin', 'agents') },
      { root: path.join(cb, 'cognition', 'skills') },
      { root: path.join(cb, 'cognition', 'agents') },
    ]),
    ...pluginBases.map((pb) => ({ root: pb })),
  );
  return { roots, pluginBases, allAncestors: allToRoot, top, cfgBases };
}

const MAX_DEVIN_SCAN_DEPTH = 12;
const MAX_DEVIN_SCAN_ENTRIES = 2048;

type DevinScanState = { visited: Set<string>; entries: number; homeReal: string };

function inspectPluginManifestDepsSync(
  pluginRoot: string,
  confine: string,
  seen: Set<string>,
  extraRoots: DevinScanRoot[],
  depth = 0,
): string | undefined {
  if (depth > 5) return pluginRoot;
  let real: string;
  try {
    if (!fs.statSync(pluginRoot).isDirectory()) return undefined;
    real = fs.realpathSync(pluginRoot);
  } catch {
    return undefined;
  }
  if (seen.has(real)) return undefined;
  seen.add(real);
  for (const rel of DEVIN_PLUGIN_MANIFEST_REL_PATHS) {
    const mf = path.join(pluginRoot, rel);
    const raw = readDevinTextSync(mf);
    if (raw === undefined) continue;
    if (raw === null) return mf;
    if (!raw.trim()) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(stripDevinJsonc(raw));
    } catch {
      return mf;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return mf;
    const rec = parsed as Record<string, unknown>;
    const nested: string[] = [];
    for (const pk of DEVIN_PLUGIN_DECLARATION_KEYS) {
      if (pk in rec && !extractDeclaredPluginPaths(rec[pk], pluginRoot, confine, nested)) {
        return mf;
      }
    }
    for (const nr of nested) {
      extraRoots.push({ root: nr, confineTo: confine });
      const bad = inspectPluginManifestDepsSync(nr, confine, seen, extraRoots, depth + 1);
      if (bad) return bad;
    }
  }
  return undefined;
}

async function inspectPluginManifestDepsAsync(
  pluginRoot: string,
  confine: string,
  seen: Set<string>,
  extraRoots: DevinScanRoot[],
  depth = 0,
): Promise<string | undefined> {
  if (depth > 5) return pluginRoot;
  let real: string;
  try {
    if (!(await fs.promises.stat(pluginRoot)).isDirectory()) return undefined;
    real = await fs.promises.realpath(pluginRoot);
  } catch {
    return undefined;
  }
  if (seen.has(real)) return undefined;
  seen.add(real);
  for (const rel of DEVIN_PLUGIN_MANIFEST_REL_PATHS) {
    const mf = path.join(pluginRoot, rel);
    const raw = await readDevinTextAsync(mf);
    if (raw === undefined) continue;
    if (raw === null) return mf;
    if (!raw.trim()) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(stripDevinJsonc(raw));
    } catch {
      return mf;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return mf;
    const rec = parsed as Record<string, unknown>;
    const nested: string[] = [];
    for (const pk of DEVIN_PLUGIN_DECLARATION_KEYS) {
      if (pk in rec && !extractDeclaredPluginPaths(rec[pk], pluginRoot, confine, nested)) {
        return mf;
      }
    }
    for (const nr of nested) {
      extraRoots.push({ root: nr, confineTo: confine });
      const bad = await inspectPluginManifestDepsAsync(nr, confine, seen, extraRoots, depth + 1);
      if (bad) return bad;
    }
  }
  return undefined;
}

function scanDevinRootForOverrides(
  root: string,
  state: DevinScanState,
  inAgents = false,
  depth = 0,
  confineTo?: string,
): string | undefined {
  if (depth > MAX_DEVIN_SCAN_DEPTH) return root;
  let realRoot: string;
  try {
    const st = fs.statSync(root);
    if (!st.isDirectory()) return undefined;
    realRoot = fs.realpathSync(root);
  } catch (e) {
    if ((e as NodeJS.ErrnoException)?.code === 'ENOENT' || (e as NodeJS.ErrnoException)?.code === 'ENOTDIR') return undefined;
    return root;
  }
  if (confineTo && !isWithinRealDir(realRoot, confineTo)) return root;
  const inAgentsDir = inAgents || path.basename(root).toLowerCase() === 'agents';
  const vkey = `${inAgentsDir ? '1' : '0'}:${realRoot}`;
  if (state.visited.has(vkey)) return undefined;
  state.visited.add(vkey);
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return root;
  }
  for (const entry of entries) {
    if (entry.name === '.git' || entry.name === 'node_modules') continue;
    if (++state.entries > MAX_DEVIN_SCAN_ENTRIES) return root;
    const full = path.join(root, entry.name);
    let isDir = entry.isDirectory();
    let isFile = entry.isFile();
    const isLink = entry.isSymbolicLink();
    if (isLink) {
      try {
        const st = fs.statSync(full);
        isDir = st.isDirectory();
        isFile = st.isFile();
      } catch {
        continue;
      }
    }
    if (isDir) {
      if (isLink) {
        let target: string;
        try {
          target = fs.realpathSync(full);
        } catch {
          return full;
        }
        if (target === '/' || target === state.homeReal || (confineTo && !isWithinRealDir(target, confineTo))) {
          return full;
        }
      }
      const hit = scanDevinRootForOverrides(full, state, inAgentsDir, depth + 1, confineTo);
      if (hit) return hit;
      continue;
    }
    if (isFile) {
      const low = entry.name.toLowerCase();
      if (low === 'skill.md' && devinFileHasModelOrSubagentOverride(full, true)) return full;
      if (inAgentsDir && low.endsWith('.md') && devinFileHasModelOrSubagentOverride(full, false)) return full;
    }
  }
  return undefined;
}

async function scanDevinRootForOverridesAsync(
  root: string,
  state: DevinScanState,
  inAgents = false,
  depth = 0,
  confineTo?: string,
): Promise<string | undefined> {
  if (depth > MAX_DEVIN_SCAN_DEPTH) return root;
  let realRoot: string;
  try {
    const st = await fs.promises.stat(root);
    if (!st.isDirectory()) return undefined;
    realRoot = await fs.promises.realpath(root);
  } catch (e) {
    if ((e as NodeJS.ErrnoException)?.code === 'ENOENT' || (e as NodeJS.ErrnoException)?.code === 'ENOTDIR') return undefined;
    return root;
  }
  if (confineTo && !isWithinRealDir(realRoot, confineTo)) return root;
  const inAgentsDir = inAgents || path.basename(root).toLowerCase() === 'agents';
  const vkey = `${inAgentsDir ? '1' : '0'}:${realRoot}`;
  if (state.visited.has(vkey)) return undefined;
  state.visited.add(vkey);
  let entries: fs.Dirent[];
  try {
    entries = await fs.promises.readdir(root, { withFileTypes: true });
  } catch {
    return root;
  }
  for (const entry of entries) {
    if (entry.name === '.git' || entry.name === 'node_modules') continue;
    if (++state.entries > MAX_DEVIN_SCAN_ENTRIES) return root;
    const full = path.join(root, entry.name);
    let isDir = entry.isDirectory();
    let isFile = entry.isFile();
    const isLink = entry.isSymbolicLink();
    if (isLink) {
      try {
        const st = await fs.promises.stat(full);
        isDir = st.isDirectory();
        isFile = st.isFile();
      } catch {
        continue;
      }
    }
    if (isDir) {
      if (isLink) {
        let target: string;
        try {
          target = await fs.promises.realpath(full);
        } catch {
          return full;
        }
        if (target === '/' || target === state.homeReal || (confineTo && !isWithinRealDir(target, confineTo))) {
          return full;
        }
      }
      const hit = await scanDevinRootForOverridesAsync(full, state, inAgentsDir, depth + 1, confineTo);
      if (hit) return hit;
      continue;
    }
    if (isFile) {
      const low = entry.name.toLowerCase();
      if (low === 'skill.md' && (await devinFileHasModelOrSubagentOverrideAsync(full, true))) return full;
      if (inAgentsDir && low.endsWith('.md') && (await devinFileHasModelOrSubagentOverrideAsync(full, false))) return full;
    }
  }
  return undefined;
}

// Devin's built-in `skill` tool cannot be disabled via config and allows
// SKILL.md frontmatter (`model:`, `agent:`, `subagent: true`) or custom
// subagent profiles (`agents/**/*.md` with `model:`) to override the session's
// free model—including under legacy `.cognition`, local plugin registries, and
// project `.devin/config*.json` `read_config_from` / `requiredPlugins` / `optionalPlugins`.
export function devinSkillModelOverride(cwd: string, home = os.homedir(), env: NodeJS.ProcessEnv = process.env): string | undefined {
  const { roots, pluginBases, allAncestors, top, cfgBases } = devinBaseScanRoots(cwd, home, env);
  const declaredPluginRoots: DevinScanRoot[] = [];

  for (const { file, dir } of devinProjectConfigCandidates(cwd, home)) {
    const raw = readDevinTextSync(file);
    if (raw === undefined) continue;
    if (raw === null) return file;
    const bad = inspectProjectDevinConfigJson(raw, file, cwd, dir, allAncestors, top, cfgBases, env, roots, declaredPluginRoots);
    if (bad) return bad;
  }

  for (const pb of pluginBases) {
    for (const fname of DEVIN_PLUGIN_REGISTRIES) {
      const jf = path.join(pb, fname);
      const raw = readDevinTextSync(jf);
      if (raw === undefined) continue;
      if (raw === null) return jf;
      try {
        const localPaths: string[] = [];
        collectLocalPluginPathsFromJson(JSON.parse(raw), top, localPaths, pb);
        for (const lp of localPaths) {
          const entry = { root: lp, confineTo: devinRealOrResolved(lp) };
          roots.push(entry);
          declaredPluginRoots.push(entry);
        }
      } catch {
        return jf;
      }
    }
  }

  const seenManifests = new Set<string>();
  for (const { root, confineTo } of declaredPluginRoots) {
    const bad = inspectPluginManifestDepsSync(root, confineTo ?? root, seenManifests, roots);
    if (bad) return bad;
  }

  const state: DevinScanState = { visited: new Set(), entries: 0, homeReal: top };
  for (const { root, confineTo } of roots) {
    const hit = scanDevinRootForOverrides(root, state, false, 0, confineTo);
    if (hit) return hit;
  }
  return undefined;
}

export async function devinSkillModelOverrideAsync(cwd: string, home = os.homedir(), env: NodeJS.ProcessEnv = process.env): Promise<string | undefined> {
  const { roots, pluginBases, allAncestors, top, cfgBases } = devinBaseScanRoots(cwd, home, env);
  const declaredPluginRoots: DevinScanRoot[] = [];

  for (const { file, dir } of devinProjectConfigCandidates(cwd, home)) {
    const raw = await readDevinTextAsync(file);
    if (raw === undefined) continue;
    if (raw === null) return file;
    const bad = inspectProjectDevinConfigJson(raw, file, cwd, dir, allAncestors, top, cfgBases, env, roots, declaredPluginRoots);
    if (bad) return bad;
  }

  for (const pb of pluginBases) {
    for (const fname of DEVIN_PLUGIN_REGISTRIES) {
      const jf = path.join(pb, fname);
      const raw = await readDevinTextAsync(jf);
      if (raw === undefined) continue;
      if (raw === null) return jf;
      try {
        const localPaths: string[] = [];
        collectLocalPluginPathsFromJson(JSON.parse(raw), top, localPaths, pb);
        for (const lp of localPaths) {
          const entry = { root: lp, confineTo: devinRealOrResolved(lp) };
          roots.push(entry);
          declaredPluginRoots.push(entry);
        }
      } catch {
        return jf;
      }
    }
  }

  const seenManifests = new Set<string>();
  for (const { root, confineTo } of declaredPluginRoots) {
    const bad = await inspectPluginManifestDepsAsync(root, confineTo ?? root, seenManifests, roots);
    if (bad) return bad;
  }

  const state: DevinScanState = { visited: new Set(), entries: 0, homeReal: top };
  for (const { root, confineTo } of roots) {
    const hit = await scanDevinRootForOverridesAsync(root, state, false, 0, confineTo);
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
