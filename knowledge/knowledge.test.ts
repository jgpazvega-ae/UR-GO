import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { chunkDocument } from './ingestion/chunker';
import { VectorStore } from './vector-store/store';
import { KnowledgeBase } from './retrieval/knowledge';
import { OllamaProvider } from '../ai/providers/ollama/client';
import { MockOllama } from '../simulator/mock-ollama/server';

const DOC = `# Protective stops\n\n## Payload\nA wrong payload mass or center of gravity is a frequent cause of protective stops. Weigh the tool and workpiece.\n\n## Singularities\nNear a wrist singularity joint speeds rise sharply; use movej or avoid the region.\n\n# Networking\n\n## RTDE\nRTDE listens on port 30004 and streams robot state at up to 500 Hz on e-Series.`;

test('chunker keeps heading path as the citable section', () => {
  const c = chunkDocument('guide.md', DOC); const sections = c.map((x) => x.section);
  assert.ok(sections.includes('Protective stops > Payload')); assert.ok(sections.includes('Networking > RTDE')); assert.ok(c.every((x) => x.source === 'guide.md'));
});

test('long sections are split and chunks stay bounded', () => { const big = '# T\n\n' + Array.from({ length: 60 }, (_, i) => `Paragraph ${i} ` + 'word '.repeat(40)).join('\n\n'); const c = chunkDocument('b', big, 900); assert.ok(c.length > 3); assert.ok(c.every((x) => x.text.length <= 1100)); });

test('semantic+lexical retrieval returns source and section citations; documents can be removed at runtime', async () => {
  const mo = new MockOllama({ embedDim: 64 }); await mo.start();
  const p = new OllamaProvider(() => ({ endpoint: mo.url, connectTimeoutMs: 500, requestTimeoutMs: 2000, maxRetries: 0 }));
  const store = new VectorStore(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'urgo-kb-')), 'store.json')); const kb = new KnowledgeBase(store, p, () => 'nomic-embed-text');
  const meta = await kb.addDocument('ur-guide.md', DOC); assert.equal(meta.embedded, true);
  const r = await kb.search('which port does RTDE use?', 2); assert.equal(r.mode, 'hybrid');
  assert.equal(r.hits[0].citation.source, 'ur-guide.md'); assert.equal(r.hits[0].citation.section, 'Networking > RTDE'); assert.match(r.hits[0].text, /30004/);
  assert.equal(kb.removeDocument(meta.docId), true); assert.equal((await kb.search('RTDE port')).hits.length, 0);
  await mo.stop();
});

test('without an embedding model retrieval falls back to lexical search and says so', async () => {
  const mo = new MockOllama({ embedFails: true }); await mo.start();
  const p = new OllamaProvider(() => ({ endpoint: mo.url, connectTimeoutMs: 500, requestTimeoutMs: 2000, maxRetries: 0 }));
  const kb = new KnowledgeBase(new VectorStore(null), p, () => 'nomic-embed-text');
  const meta = await kb.addDocument('ur-guide.md', DOC); assert.equal(meta.embedded, false); assert.match(meta.warning!, /lexical search only/);
  const r = await kb.search('wrist singularity speeds'); assert.equal(r.mode, 'lexical'); assert.equal(r.hits[0].citation.section, 'Protective stops > Singularities');
  assert.equal((await kb.search('zzzz qqqq')).hits.length, 0, 'no match -> no fabricated source');
  await mo.stop();
});

test('store persists to disk', () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'urgo-kbp-')), 's.json'); const s = new VectorStore(f);
  s.upsertDoc({ docId: 'd1', source: 'x', addedAt: 'now', chunks: 1, bytes: 1, embedded: false }, [{ id: 'd1-0', docId: 'd1', source: 'x', section: 's', index: 0, text: 't' }]);
  assert.equal(new VectorStore(f).all().length, 1);
});
