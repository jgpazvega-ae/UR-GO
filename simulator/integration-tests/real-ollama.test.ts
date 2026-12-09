import test from 'node:test';
import assert from 'node:assert/strict';
import { OllamaProvider } from '../../ai/providers/ollama/client';
import { ModelManager } from '../../ai/model-manager/manager';
import { DEFAULT_CONFIG } from '../../shared/configuration/config';

/** Runs only when UR_GO_E2E_OLLAMA=<endpoint> is set (a real Ollama with a Qwen model). Otherwise reported as skipped. */
const endpoint = process.env.UR_GO_E2E_OLLAMA;
const opts = { skip: endpoint ? false : 'set UR_GO_E2E_OLLAMA=http://host:11434 to run against a real Ollama' };

test('REAL Ollama: health, model resolution picks an installed Qwen, streaming chat answers', opts, async () => {
  const p = new OllamaProvider(() => ({ endpoint: endpoint!, connectTimeoutMs: 3000, requestTimeoutMs: 120000, maxRetries: 1 }));
  const h = await p.health(); assert.equal(h.reachable, true, h.error);
  const res = await new ModelManager(p, () => DEFAULT_CONFIG).resolve(); assert.ok(res.selected, res.warnings.join(' ')); assert.equal(res.isQwen, true);
  let text = ''; for await (const c of p.chatStream([{ role: 'user', content: 'Reply with the single word: READY' }], { model: res.selected!, think: false, temperature: 0, numCtx: 2048 })) if (c.content) text += c.content;
  assert.ok(text.length > 0); console.log('    real model:', res.selected, '->', JSON.stringify(text.slice(0, 60)));
});
