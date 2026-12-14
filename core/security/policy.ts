/**
 * Security policy of UR GO.
 *
 * Operating mode is READ-ONLY toward the robot by default. The set of operations reachable from the HTTP API / the AI layer is a
 * closed allowlist. There is deliberately NO operation that: sends URScript, sends Dashboard control commands (power, brake release,
 * play, stop, load, unlock protective stop, restart safety, shutdown), writes RTDE inputs, touches safety configuration, or runs
 * shell commands. `assertOperationAllowed` is the single choke point used by the conversation layer.
 *
 * The only exception is the OPT-IN guarded write mode (docs/security.md, core/writer): when a person enables it AND the URCap's own
 * local switch is on, an approved, validated correction can be handed to the URCap, which creates a NEW file on the controller.
 * It never overwrites/renames/moves/deletes a file, never touches the safety configuration and never sends robot commands.
 */
export const READ_ONLY_OPERATIONS = [
  'robot.context', 'robot.events', 'robot.history',
  'program.analyze', 'installation.review', 'protective_stop.report', 'optimization.report',
  'knowledge.search', 'proposal.list', 'proposal.create', 'proposal.compare',
  // Diagnose + backup: read data the Core already has and write ONLY into the Core's own data directory (never to the robot).
  'diagnostic.run', 'backup.create', 'backup.verify', 'backup.download', 'work.copy',
] as const;
/** Opt-in guarded write mode (default OFF). These never reach the robot connector; delivery is done by the URCap as a NEW file. */
export const GUARDED_WRITE_OPERATIONS = ['correction.propose', 'write.status', 'write.enable', 'write.disable', 'write.queue', 'write.deliver', 'write.result'] as const;
export type Operation = (typeof READ_ONLY_OPERATIONS)[number] | (typeof GUARDED_WRITE_OPERATIONS)[number];

/** Operations that require explicit human approval before they have any effect (and even then only export documents). */
export const HUMAN_APPROVAL_OPERATIONS = ['proposal.approve', 'proposal.export'] as const;

export function assertOperationAllowed(op: string): asserts op is Operation {
  if (!(READ_ONLY_OPERATIONS as readonly string[]).includes(op) && !(GUARDED_WRITE_OPERATIONS as readonly string[]).includes(op)) throw new Error(`Operation "${op}" is not allowlisted (UR GO is read-only toward the robot)`);
}

/** Patterns that must never appear in anything UR GO could forward to a controller. Used as defence-in-depth in tests. */
export const FORBIDDEN_CONTROLLER_COMMANDS = [
  /^power\s+(on|off)/i, /^brake\s+release/i, /^play$/i, /^pause$/i, /^stop$/i, /^unlock\s+protective\s+stop/i,
  /^restart\s+safety/i, /^shutdown/i, /^close\s+safety\s+popup/i, /^load\s/i, /^popup/i, /^set_/i,
];

export function sanitizeUserText(s: unknown, max: number): { ok: true; text: string } | { ok: false; error: string } {
  if (typeof s !== 'string') return { ok: false, error: 'message must be a string' };
  // Strip control characters except newline/tab.
  const t = s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
  if (!t) return { ok: false, error: 'message is empty' };
  if (t.length > max) return { ok: false, error: `message too long (max ${max} characters)` };
  return { ok: true, text: t };
}

export function safeId(s: unknown): string | null { return typeof s === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(s) ? s : null; }

/**
 * Explicit-user-action marker. Routes that create a correction proposal, approve a proposal, enable write mode or queue a file for the
 * robot are reachable ONLY from an explicit user action in a UI (web UI button, URCap button), which sends `X-UR-GO-Action: user`.
 * Requests without it get 403. It is also a CSRF barrier (a cross-site "simple" request cannot set a custom header).
 * The chat / AI path never calls these routes or the Core methods behind them (a test checks the chat code for that).
 */
export const USER_ACTION_HEADER = 'x-ur-go-action';
export const USER_ACTION_VALUE = 'user';
const USER_ACTION_ROUTES = [/^\/api\/correct\/propose$/, /^\/api\/proposals\/[^/]+\/approve$/, /^\/api\/write\/queue$/, /^\/api\/write\/enable$/];
export function requiresUserAction(method: string, pathname: string): boolean { return method === 'POST' && USER_ACTION_ROUTES.some((r) => r.test(pathname)); }
export function isUserAction(headers: Record<string, string | string[] | undefined>): boolean { const v = headers[USER_ACTION_HEADER]; return typeof v === 'string' && v.trim().toLowerCase() === USER_ACTION_VALUE; }
