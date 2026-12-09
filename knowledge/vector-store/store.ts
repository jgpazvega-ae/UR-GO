import * as fs from 'fs';
import * as path from 'path';
import { Chunk } from '../ingestion/chunker';

export interface StoredChunk extends Chunk { id: string; docId: string; embedding?: number[] }
export interface DocMeta { docId: string; source: string; addedAt: string; chunks: number; bytes: number; embedded: boolean; embeddingModel?: string }

/** Simple file-backed vector store (JSON). Documents can be added/removed at runtime without rebuilding any URCap. */
export class VectorStore {
  private chunks: StoredChunk[] = []; private docs = new Map<string, DocMeta>();
  constructor(private file: string | null) { if (file) this.load(); }
  private load() { try { const j = JSON.parse(fs.readFileSync(this.file as string, 'utf8')); this.chunks = j.chunks ?? []; for (const d of j.docs ?? []) this.docs.set(d.docId, d); } catch { /* new store */ } }
  save() { if (!this.file) return; fs.mkdirSync(path.dirname(this.file), { recursive: true }); fs.writeFileSync(this.file + '.tmp', JSON.stringify({ docs: [...this.docs.values()], chunks: this.chunks })); fs.renameSync(this.file + '.tmp', this.file); }
  upsertDoc(meta: DocMeta, chunks: StoredChunk[]) { this.removeDoc(meta.docId, false); this.docs.set(meta.docId, meta); this.chunks.push(...chunks); this.save(); }
  removeDoc(docId: string, save = true): boolean { const had = this.docs.delete(docId); this.chunks = this.chunks.filter((c) => c.docId !== docId); if (save) this.save(); return had; }
  listDocs(): DocMeta[] { return [...this.docs.values()]; }
  all(): StoredChunk[] { return this.chunks; }
}

export function cosine(a: number[], b: number[]): number {
  let d = 0, na = 0, nb = 0; const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) { d += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return na && nb ? d / Math.sqrt(na * nb) : 0;
}
