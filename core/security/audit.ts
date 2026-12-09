import * as fs from 'fs';
import * as path from 'path';

export interface AuditEntry { ts: string; actor: string; action: string; outcome: 'ok' | 'denied' | 'error'; details?: Record<string, unknown> }

/** Append-only JSONL audit log. Never logs secrets; callers pass only metadata (lengths, hashes, names). */
export class AuditLog {
  constructor(private file: string | null) { if (file) fs.mkdirSync(path.dirname(file), { recursive: true }); }
  private mem: AuditEntry[] = [];
  write(actor: string, action: string, outcome: AuditEntry['outcome'], details?: Record<string, unknown>) {
    const e: AuditEntry = { ts: new Date().toISOString(), actor, action, outcome, details };
    this.mem.push(e); if (this.mem.length > 500) this.mem.shift();
    if (this.file) { try { fs.appendFileSync(this.file, JSON.stringify(e) + '\n', { mode: 0o600 }); } catch { /* never throw from audit */ } }
  }
  recent(n = 100): AuditEntry[] { return this.mem.slice(-n); }
}
