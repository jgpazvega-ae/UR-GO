import * as crypto from 'crypto';
import { AiProvider } from '../../shared/interfaces/ai';
import { chunkDocument } from '../ingestion/chunker';
import { VectorStore, StoredChunk, DocMeta, cosine } from '../vector-store/store';

export interface Citation { source: string; section: string; chunkIndex: number; score: number; mode: 'semantic' | 'lexical' | 'hybrid' }
export interface SearchHit { citation: Citation; text: string }

const STOP = new Set('the a an of to in on and or is are for with by from at as be this that it how what de la el en y o es son para con por del los las un una que se'.split(' '));
const tok = (s: string) => (s.toLowerCase().match(/[a-z0-9áéíóúñü_.-]{2,}/g) ?? []).filter((w) => !STOP.has(w));

/**
 * Local knowledge base. Independent of the chat model: embeddings come from a separate embedding model (default
 * nomic-embed-text via Ollama). If no embedding model is available, retrieval transparently falls back to lexical BM25.
 */
export class KnowledgeBase {
  constructor(private store: VectorStore, private provider: AiProvider, private getEmbedModel: () => string) {}

  async addDocument(source: string, text: string): Promise<DocMeta & { warning?: string }> {
    const docId = crypto.createHash('sha1').update(source).digest('hex').slice(0, 12);
    const chunks = chunkDocument(source, text);
    const stored: StoredChunk[] = chunks.map((c) => ({ ...c, id: `${docId}-${c.index}`, docId }));
    let embedded = false; let warning: string | undefined; const model = this.getEmbedModel();
    try {
      for (let i = 0; i < stored.length; i += 16) {
        const batch = stored.slice(i, i + 16);
        const vecs = await this.provider.embed(model, batch.map((c) => `${c.section}\n${c.text}`));
        batch.forEach((c, k) => { c.embedding = vecs[k]; });
      }
      embedded = true;
    } catch (e) { warning = `Embeddings unavailable (${e instanceof Error ? e.message : e}). Document stored for lexical search only. Install an embedding model, e.g. "ollama pull ${model}".`; stored.forEach((c) => delete c.embedding); }
    const meta: DocMeta = { docId, source, addedAt: new Date().toISOString(), chunks: stored.length, bytes: Buffer.byteLength(text), embedded, embeddingModel: embedded ? model : undefined };
    this.store.upsertDoc(meta, stored);
    return { ...meta, warning };
  }

  removeDocument(docId: string): boolean { return this.store.removeDoc(docId); }
  listDocuments(): DocMeta[] { return this.store.listDocs(); }

  async search(query: string, k = 4): Promise<{ mode: 'semantic' | 'lexical' | 'hybrid'; hits: SearchHit[] }> {
    const chunks = this.store.all(); if (!chunks.length || !query.trim()) return { mode: 'lexical', hits: [] };
    // lexical BM25
    const qt = tok(query); const N = chunks.length; const df = new Map<string, number>(); const tfs = chunks.map((c) => { const m = new Map<string, number>(); for (const t of tok(c.section + ' ' + c.text)) m.set(t, (m.get(t) ?? 0) + 1); for (const t of m.keys()) df.set(t, (df.get(t) ?? 0) + 1); return m; });
    const avg = tfs.reduce((a, m) => a + [...m.values()].reduce((x, y) => x + y, 0), 0) / N || 1;
    const lex = chunks.map((_, i) => { const m = tfs[i]; const len = [...m.values()].reduce((x, y) => x + y, 0); let s = 0; for (const t of qt) { const f = m.get(t) ?? 0; if (!f) continue; const idf = Math.log(1 + (N - (df.get(t) ?? 0) + 0.5) / ((df.get(t) ?? 0) + 0.5)); s += idf * (f * 2.2) / (f + 1.2 * (0.25 + 0.75 * len / avg)); } return s; });
    const maxLex = Math.max(...lex, 1e-9);
    let sem: number[] | null = null;
    if (chunks.some((c) => c.embedding)) {
      try { const [qv] = await this.provider.embed(this.getEmbedModel(), [query]); sem = chunks.map((c) => (c.embedding ? cosine(qv, c.embedding) : 0)); } catch { sem = null; }
    }
    const mode = sem ? 'hybrid' : 'lexical';
    const scored = chunks.map((c, i) => ({ c, score: sem ? 0.65 * Math.max(0, sem[i]) + 0.35 * (lex[i] / maxLex) : lex[i] / maxLex, lexOnly: lex[i] }))
      .filter((x) => x.score > 0.05 && (sem ? true : x.lexOnly > 0)).sort((a, b) => b.score - a.score).slice(0, k);
    return { mode, hits: scored.map((x) => ({ text: x.c.text, citation: { source: x.c.source, section: x.c.section, chunkIndex: x.c.index, score: Math.round(x.score * 1000) / 1000, mode } })) };
  }
}
