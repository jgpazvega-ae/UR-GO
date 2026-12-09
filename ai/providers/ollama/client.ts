import { AiProvider, ChatChunk, ChatMessage, ChatOptions, ProviderHealth, ProviderModelInfo } from '../../../shared/interfaces/ai';

export class OllamaError extends Error {
  constructor(message: string, public kind: 'unreachable' | 'timeout' | 'http' | 'protocol', public status?: number) { super(message); }
}

export interface OllamaSettings { endpoint: string; connectTimeoutMs: number; requestTimeoutMs: number; maxRetries: number }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Ollama REST client (https://github.com/ollama/ollama/blob/main/docs/api.md):
 *   GET /api/version, GET /api/tags, POST /api/show, POST /api/chat (NDJSON stream), POST /api/embed.
 * `getSettings` is a getter so that endpoint/timeouts changed in the configuration apply without restart.
 */
export class OllamaProvider implements AiProvider {
  readonly id = 'ollama';
  constructor(private getSettings: () => OllamaSettings) {}

  private url(p: string): string { return this.getSettings().endpoint.replace(/\/+$/, '') + p; }

  private async fetchJson<T>(path: string, init: RequestInit | undefined, timeoutMs: number): Promise<T> {
    const ac = new AbortController(); const t = setTimeout(() => ac.abort(), timeoutMs);
    try {
      const res = await fetch(this.url(path), { ...init, signal: ac.signal });
      if (!res.ok) throw new OllamaError(`Ollama HTTP ${res.status} on ${path}: ${(await res.text()).slice(0, 200)}`, 'http', res.status);
      return (await res.json()) as T;
    } catch (e) { throw this.wrap(e, path, ac.signal.aborted); } finally { clearTimeout(t); }
  }

  private wrap(e: unknown, path: string, aborted: boolean): OllamaError {
    if (e instanceof OllamaError) return e;
    if (aborted) return new OllamaError(`Ollama did not answer ${path} in time. Check that the server is running and the endpoint is correct (${this.getSettings().endpoint}).`, 'timeout');
    const msg = e instanceof Error ? e.message : String(e);
    const cause = (e as { cause?: { code?: string; message?: string } })?.cause;
    return new OllamaError(`Cannot reach Ollama at ${this.getSettings().endpoint} (${cause?.code ?? cause?.message ?? msg}). Is "ollama serve" running and reachable from this machine?`, 'unreachable');
  }

  async health(): Promise<ProviderHealth> {
    const t0 = Date.now();
    try {
      const v = await this.fetchJson<{ version?: string }>('/api/version', undefined, this.getSettings().connectTimeoutMs);
      return { reachable: true, version: v.version, latencyMs: Date.now() - t0 };
    } catch (e) { const oe = e as OllamaError; return { reachable: false, error: oe.message, errorKind: oe.kind, latencyMs: Date.now() - t0 }; }
  }

  async listModels(): Promise<ProviderModelInfo[]> {
    const r = await this.fetchJson<{ models?: Array<{ name: string; size?: number; details?: { parameter_size?: string; family?: string; quantization_level?: string; context_length?: number }; capabilities?: string[] }> }>('/api/tags', undefined, this.getSettings().connectTimeoutMs * 2);
    return (r.models ?? []).map((m) => ({ name: m.name, sizeBytes: m.size, parameterSize: m.details?.parameter_size, family: m.details?.family, quantization: m.details?.quantization_level, capabilities: m.capabilities, contextLength: m.details?.context_length }));
  }

  /** Capabilities (completion/tools/thinking/embedding) of one model via /api/show. */
  async capabilities(model: string): Promise<string[]> {
    try { const r = await this.fetchJson<{ capabilities?: string[] }>('/api/show', { method: 'POST', body: JSON.stringify({ model }) }, this.getSettings().connectTimeoutMs * 2); return r.capabilities ?? []; } catch { return []; }
  }

  async *chatStream(messages: ChatMessage[], opts: ChatOptions): AsyncGenerator<ChatChunk> {
    const s = this.getSettings();
    const body: Record<string, unknown> = { model: opts.model, messages, stream: true, options: { temperature: opts.temperature, num_ctx: opts.numCtx } };
    if (opts.think !== undefined) body.think = opts.think;
    if (opts.tools?.length) body.tools = opts.tools;
    if (opts.format) body.format = opts.format;

    let res: Response | null = null; let lastErr: OllamaError | null = null;
    for (let attempt = 0; attempt <= s.maxRetries && !res; attempt++) {
      if (opts.signal?.aborted) throw new OllamaError('Cancelled', 'protocol');
      const ac = new AbortController();
      const hdrTimer = setTimeout(() => ac.abort(), s.requestTimeoutMs);
      const onAbort = () => ac.abort(); opts.signal?.addEventListener('abort', onAbort);
      try {
        const r = await fetch(this.url('/api/chat'), { method: 'POST', body: JSON.stringify(body), signal: ac.signal, headers: { 'content-type': 'application/json' } });
        if (!r.ok) {
          const txt = (await r.text()).slice(0, 300);
          // 404 = model not found: not retryable, give an actionable message.
          if (r.status === 404) throw new OllamaError(`Model "${opts.model}" is not installed on the Ollama server. Run: ollama pull ${opts.model}`, 'http', 404);
          throw new OllamaError(`Ollama HTTP ${r.status}: ${txt}`, 'http', r.status);
        }
        res = r;
      } catch (e) {
        lastErr = this.wrap(e, '/api/chat', ac.signal.aborted && !opts.signal?.aborted);
        if (lastErr.kind === 'http' || opts.signal?.aborted) throw lastErr;
        if (attempt < s.maxRetries) await sleep(400 * 2 ** attempt);
      } finally { clearTimeout(hdrTimer); opts.signal?.removeEventListener('abort', onAbort); }
    }
    if (!res) throw lastErr ?? new OllamaError('Ollama request failed', 'unreachable');
    if (!res.body) throw new OllamaError('Ollama returned no body', 'protocol');

    const reader = res.body.getReader(); const dec = new TextDecoder(); let buf = '';
    const cancelled = new Promise<never>((_, rej) => { const f = () => rej(new OllamaError('Cancelled', 'protocol')); if (opts.signal?.aborted) f(); else opts.signal?.addEventListener('abort', f, { once: true }); });
    cancelled.catch(() => { /* handled by the race below */ });
    try {
      for (;;) {
        let timer: NodeJS.Timeout | undefined;
        const idle = new Promise<never>((_, rej) => { timer = setTimeout(() => rej(new OllamaError('Ollama stopped sending data (idle timeout)', 'timeout')), s.requestTimeoutMs); });
        let step: ReadableStreamReadResult<Uint8Array>;
        try { step = await Promise.race([reader.read(), idle, cancelled]); } finally { clearTimeout(timer); }
        const { done, value } = step;
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
          if (!line) continue;
          let j: any;
          try { j = JSON.parse(line); } catch { throw new OllamaError('Malformed stream line from Ollama', 'protocol'); }
          if (j.error) throw new OllamaError(String(j.error), 'http');
          const chunk: ChatChunk = { content: j.message?.content || undefined, thinking: j.message?.thinking || undefined, toolCalls: j.message?.tool_calls };
          if (j.done) { chunk.done = true; chunk.stats = { promptTokens: j.prompt_eval_count, evalTokens: j.eval_count, totalMs: j.total_duration ? Math.round(j.total_duration / 1e6) : undefined, model: j.model }; }
          yield chunk;
        }
      }
    } finally { try { await reader.cancel(); } catch { /* ignore */ } }
  }

  async embed(model: string, input: string[]): Promise<number[][]> {
    const r = await this.fetchJson<{ embeddings?: number[][] }>('/api/embed', { method: 'POST', body: JSON.stringify({ model, input }) }, this.getSettings().requestTimeoutMs);
    if (!r.embeddings || r.embeddings.length !== input.length) throw new OllamaError('Ollama returned an unexpected embeddings payload', 'protocol');
    return r.embeddings;
  }
}
