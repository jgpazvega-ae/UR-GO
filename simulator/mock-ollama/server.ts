import * as http from 'http';

/** Mock Ollama server for tests (SIMULATED responses; never used in production). Records every request body. */
export interface MockOllamaOptions {
  models?: string[];
  reply?: (messages: Array<{ role: string; content: string }>) => string;
  mode?: 'ok' | 'http500' | 'hang' | 'drop-mid-stream' | 'bad-json' | 'slow';
  embedDim?: number;
  embedFails?: boolean;
  pullFails?: boolean;
  pullIntervalMs?: number;
}

export class MockOllama {
  requests: Array<{ path: string; body: any }> = [];
  private server: http.Server | null = null;
  constructor(public opts: MockOllamaOptions = {}) {}
  get url(): string { return `http://127.0.0.1:${(this.server!.address() as any).port}`; }
  async start(): Promise<void> {
    this.server = http.createServer((req, res) => {
      const chunks: Buffer[] = []; req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        let body: any = {}; try { body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {}; } catch { /* ignore */ }
        this.requests.push({ path: req.url ?? '', body });
        this.handle(req.url ?? '', body, res);
      });
    });
    await new Promise<void>((r) => this.server!.listen(0, '127.0.0.1', r));
  }
  slowClosed = false;
  async stop(): Promise<void> { this.server?.closeAllConnections?.(); await new Promise<void>((r) => this.server ? this.server.close(() => r()) : r()); }
  private json(res: http.ServerResponse, status: number, o: unknown) { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); }
  private handle(url: string, body: any, res: http.ServerResponse) {
    const mode = this.opts.mode ?? 'ok'; const models = this.opts.models ?? ['qwen3:8b'];
    if (url === '/api/version') return this.json(res, 200, { version: '0.0.0-mock' });
    if (url === '/api/tags') return this.json(res, 200, { models: models.map((name) => ({ name, size: 1000, details: { parameter_size: '8B', family: name.split(':')[0], quantization_level: 'Q4_K_M' } })) });
    if (url === '/api/pull') {
      // NDJSON progress as documented for POST /api/pull; adds the model to the list when it completes.
      if (this.opts.pullFails) return this.json(res, 500, { error: 'pull model manifest: file does not exist' });
      res.writeHead(200, { 'content-type': 'application/x-ndjson' });
      res.write(JSON.stringify({ status: 'pulling manifest' }) + '\n');
      const total = 1000; let done = 0;
      const t = setInterval(() => {
        done += 250; res.write(JSON.stringify({ status: 'pulling abc123', digest: 'sha256:abc123', total, completed: done }) + '\n');
        if (done >= total) { clearInterval(t); this.opts.models = [...(this.opts.models ?? []), body.model ?? body.name]; res.write(JSON.stringify({ status: 'success' }) + '\n'); res.end(); }
      }, this.opts.pullIntervalMs ?? 20);
      res.on('close', () => clearInterval(t));
      return;
    }
    if (url === '/api/show') return this.json(res, 200, { capabilities: ['completion', 'tools', 'thinking'] });
    if (url === '/api/embed') {
      if (this.opts.embedFails) return this.json(res, 404, { error: 'model not found' });
      const dim = this.opts.embedDim ?? 8;
      // deterministic bag-of-words hashing embedding so semantic search is testable
      const emb = (body.input as string[]).map((t) => { const v = new Array(dim).fill(0); for (const w of t.toLowerCase().match(/[a-z]{3,}/g) ?? []) { let h = 0; for (const c of w) h = (h * 31 + c.charCodeAt(0)) >>> 0; v[h % dim] += 1; } return v; });
      return this.json(res, 200, { embeddings: emb });
    }
    if (url === '/api/chat') {
      if (!models.includes(body.model)) return this.json(res, 404, { error: `model '${body.model}' not found` });
      if (mode === 'http500') return this.json(res, 500, { error: 'boom' });
      if (mode === 'hang') return; // never answers
      res.writeHead(200, { 'content-type': 'application/x-ndjson' });
      if (mode === 'slow') { // endless slow stream; records whether the client hung up (cancel propagation)
        res.on('close', () => { this.slowClosed = true; });
        const t = setInterval(() => { if (res.writableEnded || res.destroyed) return clearInterval(t); res.write(JSON.stringify({ model: body.model, message: { role: 'assistant', content: 'tok ' }, done: false }) + '\n'); }, 30);
        res.on('close', () => clearInterval(t)); return;
      }
      if (mode === 'bad-json') { res.write('this is not json\n'); return res.end(); }
      const text = (this.opts.reply ?? (() => 'OK from mock'))(body.messages);
      const parts = text.match(/.{1,12}/gs) ?? [''];
      parts.forEach((p, i) => { if (mode === 'drop-mid-stream' && i === 2) { res.destroy(); return; } res.write(JSON.stringify({ model: body.model, message: { role: 'assistant', content: p }, done: false }) + '\n'); });
      if (mode !== 'drop-mid-stream') res.end(JSON.stringify({ model: body.model, message: { role: 'assistant', content: '' }, done: true, prompt_eval_count: 10, eval_count: parts.length, total_duration: 5e6 }) + '\n');
      return;
    }
    this.json(res, 404, { error: 'not found' });
  }
}
