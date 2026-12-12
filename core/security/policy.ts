/**
 * Security policy of UR GO.
 *
 * Operating mode is READ-ONLY. The set of operations reachable from the HTTP API / the AI layer is a closed allowlist.
 * There is deliberately NO operation that: sends URScript, sends Dashboard control commands (power, brake release, play,
 * stop, unlock protective stop, restart safety, shutdown), writes RTDE inputs, touches safety configuration, or runs
 * shell commands. `assertOperationAllowed` is the single choke point used by the conversation layer.
 */
export const READ_ONLY_OPERATIONS = [
  'robot.context', 'robot.events', 'robot.history',
  'program.analyze', 'installation.review', 'protective_stop.report', 'optimization.report',
  'knowledge.search', 'proposal.list', 'proposal.create', 'proposal.compare',
  // document generation / static analysis only - none of these talks to the controller (taught.capture only READS the live pose)
  'routine.templates', 'routine.compile', 'routine.propose', 'routine.from_text', 'program.errors', 'program.fix_proposal', 'taught.list', 'taught.capture', 'taught.remove',
] as const;
export type Operation = (typeof READ_ONLY_OPERATIONS)[number];

/** Operations that require explicit human approval before they have any effect (and even then only export documents). */
export const HUMAN_APPROVAL_OPERATIONS = ['proposal.approve', 'proposal.export'] as const;

export function assertOperationAllowed(op: string): asserts op is Operation {
  if (!(READ_ONLY_OPERATIONS as readonly string[]).includes(op)) throw new Error(`Operation "${op}" is not allowlisted (UR GO is read-only)`);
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
