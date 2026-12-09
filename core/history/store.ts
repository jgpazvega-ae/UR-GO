import * as fs from 'fs';
import * as path from 'path';
import { ChatMessage } from '../../shared/interfaces/ai';

export interface StoredMessage { role: 'user' | 'assistant'; content: string; ts: string; model?: string; contextLevel?: string; dataOrigin?: string; sources?: unknown }

/** Conversation history, persisted as JSONL per conversation. Only user/assistant turns are stored (never the robot context). */
export class HistoryStore {
  private mem = new Map<string, StoredMessage[]>();
  constructor(private dir: string | null) { if (dir) fs.mkdirSync(dir, { recursive: true }); }
  private file(id: string) { return path.join(this.dir as string, id + '.jsonl'); }
  get(id: string): StoredMessage[] {
    let m = this.mem.get(id);
    if (!m) { m = []; if (this.dir && fs.existsSync(this.file(id))) { try { m = fs.readFileSync(this.file(id), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { m = []; } } this.mem.set(id, m); }
    return m;
  }
  append(id: string, msg: StoredMessage) { this.get(id).push(msg); if (this.dir) fs.appendFileSync(this.file(id), JSON.stringify(msg) + '\n', { mode: 0o600 }); }
  clear(id: string) { this.mem.set(id, []); if (this.dir && fs.existsSync(this.file(id))) fs.unlinkSync(this.file(id)); }
  list(): string[] { return this.dir && fs.existsSync(this.dir) ? fs.readdirSync(this.dir).filter((f) => f.endsWith('.jsonl')).map((f) => f.slice(0, -6)) : [...this.mem.keys()]; }
  /** Recent turns for the model, trimmed to roughly `maxChars` (approx. 4 chars per token). */
  forModel(id: string, maxChars: number): ChatMessage[] {
    const all = this.get(id); const out: ChatMessage[] = []; let n = 0;
    for (let i = all.length - 1; i >= 0; i--) { n += all[i].content.length; if (n > maxChars && out.length) break; out.unshift({ role: all[i].role, content: all[i].content }); }
    return out;
  }
}
