/**
 * Downloads a local Qwen model into the user's Ollama server (POST /api/pull, NDJSON progress).
 *
 * Why this exists: the URCap cannot (and must not) run a language model on the robot controller. It can, however, ask
 * the UR GO Core to make the AI host ready, one explicit action at a time.
 *
 * Safety/scope:
 *  - closed allowlist of models (no arbitrary names reach Ollama);
 *  - one download at a time, cancellable, never started automatically;
 *  - touches only the Ollama server, never the robot.
 * The Ollama server itself must already be installed (see docs/local-ai.md); the Core cannot install software on another machine.
 */
export interface CatalogModel { name: string; label: string; approxDownloadGB: number; minMemoryGB: number; role: 'chat' | 'embedding'; note: string }

export const MODEL_CATALOG: readonly CatalogModel[] = [
  { name: 'qwen3:1.7b', label: 'Qwen3 1.7B (light)', approxDownloadGB: 1.4, minMemoryGB: 4, role: 'chat', note: 'Runs on small CPU-only PCs; limited reasoning quality.' },
  { name: 'qwen3:4b', label: 'Qwen3 4B', approxDownloadGB: 2.5, minMemoryGB: 6, role: 'chat', note: 'Good CPU-only default.' },
  { name: 'qwen3:8b', label: 'Qwen3 8B (recommended with 8+ GB GPU or 16 GB RAM)', approxDownloadGB: 5.2, minMemoryGB: 10, role: 'chat', note: 'Best quality/size balance.' },
  { name: 'qwen3:14b', label: 'Qwen3 14B', approxDownloadGB: 9.3, minMemoryGB: 16, role: 'chat', note: 'Needs a strong GPU or lots of RAM.' },
  { name: 'nomic-embed-text', label: 'Embedding model (knowledge base search)', approxDownloadGB: 0.3, minMemoryGB: 1, role: 'embedding', note: 'Needed only to search imported manuals.' },
];

export type PullState = 'idle' | 'pulling' | 'done' | 'error' | 'cancelled';
export interface PullStatus { state: PullState; model?: string; message: string; completedBytes?: number; totalBytes?: number; percent?: number; error?: string; startedAt?: number; finishedAt?: number }

export class ModelInstaller {
  private st: PullStatus = { state: 'idle', message: 'No download in progress.' };
  private ac: AbortController | null = null;
  constructor(private endpoint: () => string, private onInstalled?: () => void) {}

  catalog(): readonly CatalogModel[] { return MODEL_CATALOG; }
  status(): PullStatus { return { ...this.st }; }

  /** Starts a download in the background. Returns an error string if it cannot start. */
  start(model: string): string | null {
    const entry = MODEL_CATALOG.find((m) => m.name === model);
    if (!entry) return `Model "${model}" is not in the allowed list (${MODEL_CATALOG.map((m) => m.name).join(', ')}).`;
    if (this.st.state === 'pulling') return `A download is already in progress (${this.st.model}). Cancel it first.`;
    this.ac = new AbortController();
    this.st = { state: 'pulling', model, message: 'Starting…', startedAt: Date.now() };
    void this.run(model, this.ac);
    return null;
  }

  cancel(): boolean { if (this.st.state !== 'pulling' || !this.ac) return false; this.ac.abort(); return true; }

  private async run(model: string, ac: AbortController): Promise<void> {
    try {
      const res = await fetch(this.endpoint().replace(/\/+$/, '') + '/api/pull', { method: 'POST', body: JSON.stringify({ model, stream: true }), signal: ac.signal });
      if (!res.ok || !res.body) throw new Error(`Ollama HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
      const reader = res.body.getReader(); const dec = new TextDecoder(); let buf = ''; let success = false;
      for (;;) {
        const { value, done } = await reader.read(); if (done) break;
        buf += dec.decode(value, { stream: true }); let i: number;
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (!line) continue;
          let ev: { status?: string; error?: string; total?: number; completed?: number }; try { ev = JSON.parse(line); } catch { continue; }
          if (ev.error) throw new Error(ev.error);
          const total = typeof ev.total === 'number' ? ev.total : this.st.totalBytes; const completed = typeof ev.completed === 'number' ? ev.completed : this.st.completedBytes;
          this.st = { ...this.st, message: ev.status ?? this.st.message, totalBytes: total, completedBytes: completed, percent: total && completed !== undefined ? Math.min(100, Math.round((completed / total) * 100)) : this.st.percent };
          if (ev.status === 'success') success = true;
        }
      }
      if (!success) throw new Error('The download ended before Ollama reported success.');
      this.st = { state: 'done', model, message: `Model ${model} is installed.`, percent: 100, startedAt: this.st.startedAt, finishedAt: Date.now() };
      this.onInstalled?.();
    } catch (e) {
      if (ac.signal.aborted) { this.st = { state: 'cancelled', model, message: 'Download cancelled.', startedAt: this.st.startedAt, finishedAt: Date.now() }; return; }
      const msg = e instanceof Error ? e.message : String(e); const unreachable = e instanceof TypeError && /fetch failed/i.test(msg);
      this.st = { state: 'error', model, message: 'Download failed.', error: unreachable ? `Cannot reach Ollama at ${this.endpoint()}. Is it installed and running?` : msg, startedAt: this.st.startedAt, finishedAt: Date.now() };
    }
  }
}
