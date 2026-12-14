import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import * as zlib from 'zlib';
import { Readable } from 'stream';

/**
 * Immutable backups + work copies (see docs/backup.md).
 *
 * - Originals uploaded by the URCap / web UI are STAGED in memory, then written once into `<dataDir>/backups/<id>/`
 *   (temp dir + rename, never overwrite, files 0444 / dirs 0555, sha256 re-verified right after writing).
 * - Any change is made on a COPY in `<dataDir>/work/<workId>/`; the backup itself is never modified.
 * - Nothing here talks to the robot. This module only reads/writes inside the Core's data directory.
 */
export const BACKUP_ID_RE = /^b_\d{8}-\d{6}_[0-9a-f]{4}$/;
export const WORK_ID_RE = /^w_[0-9a-f]{8}$/;
export const ALLOWED_EXTENSIONS = ['.urp', '.urpx', '.installation', '.script', '.urscript', '.txt', '.json', '.xml', '.variables', '.nodes'] as const;
export const FILE_KINDS = ['program', 'installation', 'script', 'other'] as const;
export type FileKind = (typeof FILE_KINDS)[number];
const EDITABLE_EXT = new Set(['.script', '.urscript', '.txt']);
const UNEDITABLE_FORMAT_EXT = new Set(['.urp', '.urpx', '.installation']);
const NAME_CHARS = /^[A-Za-z0-9._ ()-]+$/;
const MAX_NAME = 120;
const MAX_LABEL = 80;

export interface BackupLimits { maxFiles: number; maxFileBytes: number; maxTotalBytes: number; stageTtlMs: number }
export const DEFAULT_LIMITS: BackupLimits = { maxFiles: 200, maxFileBytes: 20 * 1024 * 1024, maxTotalBytes: 100 * 1024 * 1024, stageTtlMs: 15 * 60 * 1000 };

export class BackupError extends Error { constructor(public status: number, message: string) { super(message); } }

export interface StagedFile { name: string; kind: FileKind; data: Buffer; sha256: string; mtime?: string; source: 'urcap' | 'web' }
export interface ManifestFile { path: string; bytes: number; sha256: string; source: 'robot-file' | 'core-capture'; kind?: FileKind; mtime?: string }
export interface Manifest {
  format: 1; id: string; createdAt: string; label: string;
  tool: { name: 'UR GO'; version: string };
  robot: { model: string | null; software: string | null; serial: string | null; dataOrigin: string };
  files: ManifestFile[]; missing: string[];
}
export interface BackupSummary { id: string; createdAt: string; label: string; fileCount: number; bytes: number; robotModel: string | null; software: string | null }
export interface VerifyResult { ok: boolean; checked: number; problems: Array<{ path: string; problem: 'missing' | 'modified' }> }
export interface WorkItem { workId: string; name: string; fromBackup: string; sourcePath: string; sourceSha256: string; createdAt: string; editable: boolean }

const sha = (b: Buffer | string) => crypto.createHash('sha256').update(b).digest('hex');
const extOf = (n: string) => path.extname(n).toLowerCase();

/** Returns null when the name is acceptable as-is, otherwise the rejection reason. Names are never "repaired": a suspicious name is refused. */
export function fileNameProblem(name: unknown): string | null {
  if (typeof name !== 'string' || !name) return 'name is required';
  if (name.length > MAX_NAME) return `name longer than ${MAX_NAME} characters`;
  if (/[\\/]/.test(name)) return 'path separators are not allowed (basename only)';
  if (name.includes('..')) return '".." is not allowed';
  if (!NAME_CHARS.test(name)) return 'name contains characters outside [A-Za-z0-9._ -()]';
  if (/^[. ]|[. ]$/.test(name)) return 'name must not start or end with a dot or space';
  if (!(ALLOWED_EXTENSIONS as readonly string[]).includes(extOf(name))) return `extension not allowed (allowed: ${ALLOWED_EXTENSIONS.join(' ')})`;
  return null;
}
const kindFor = (name: string): FileKind => { const e = extOf(name); return e === '.urp' || e === '.urpx' ? 'program' : e === '.installation' ? 'installation' : e === '.script' || e === '.urscript' ? 'script' : 'other'; };

/** Read a regular file without following symlinks (O_NOFOLLOW + fstat). Throws ENOENT/ELOOP/ENOTREG. */
function readRegular(p: string): Buffer {
  const fd = fs.openSync(p, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
  try { if (!fs.fstatSync(fd).isFile()) { const e: NodeJS.ErrnoException = new Error('not a regular file'); e.code = 'ENOTREG'; throw e; } return fs.readFileSync(fd); } finally { fs.closeSync(fd); }
}
/** Create-only write (flag "wx": fails if the path exists, never follows a symlink at the leaf) + fsync. */
function writeNew(p: string, data: Buffer | string, mode = 0o644) {
  const fd = fs.openSync(p, 'wx', mode);
  try { const b = typeof data === 'string' ? Buffer.from(data) : data; let off = 0; while (off < b.length) off += fs.writeSync(fd, b, off, b.length - off); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}
function fsyncDir(p: string) { try { const fd = fs.openSync(p, 'r'); try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); } } catch { /* best effort */ } }
const isRealDir = (p: string) => { try { const s = fs.lstatSync(p); return s.isDirectory() && !s.isSymbolicLink(); } catch { return false; } };

/** Manifest paths are either a fixed core-capture name or "robot-files/<valid name>"; anything else is treated as tampering. */
const CAPTURE_RE = /^[a-z-]+\.json$/;
function manifestPathOk(p: unknown): p is string {
  if (typeof p !== 'string') return false;
  if (p.startsWith('robot-files/')) return fileNameProblem(p.slice(12)) === null;
  return CAPTURE_RE.test(p) && p !== 'manifest.json';
}

export interface CreateInput {
  label: string; toolVersion: string;
  robot: Manifest['robot'];
  captures: Array<{ path: string; data: unknown }>;
  missing: string[];
}

export class BackupStore {
  readonly backupsDir: string; readonly workDir: string; readonly limits: BackupLimits;
  private staged = new Map<string, StagedFile>(); private stagedAt = 0;
  private now: () => Date; private rand: () => string;

  constructor(dataDir: string, opts: { limits?: Partial<BackupLimits>; now?: () => Date; rand?: () => string } = {}) {
    this.backupsDir = path.join(path.resolve(dataDir), 'backups'); this.workDir = path.join(path.resolve(dataDir), 'work');
    this.limits = { ...DEFAULT_LIMITS, ...opts.limits }; this.now = opts.now ?? (() => new Date()); this.rand = opts.rand ?? (() => crypto.randomBytes(2).toString('hex'));
    fs.mkdirSync(this.backupsDir, { recursive: true, mode: 0o700 }); fs.mkdirSync(this.workDir, { recursive: true, mode: 0o700 });
    // Leftovers of an interrupted create (never renamed into place, so never a valid backup).
    for (const d of fs.readdirSync(this.backupsDir)) if (d.startsWith('.tmp-')) { try { fs.rmSync(path.join(this.backupsDir, d), { recursive: true, force: true }); } catch { /* ignore */ } }
  }

  /** Largest JSON body /api/backup/files can need (base64 of the total cap + slack). */
  get maxUploadBodyBytes() { return Math.ceil((this.limits.maxTotalBytes * 4) / 3) + 1024 * 1024; }

  // ---------------- staging ----------------
  private expire() { if (this.staged.size && Date.now() - this.stagedAt > this.limits.stageTtlMs) this.staged.clear(); }
  stagedList(): Array<{ name: string; kind: FileKind; bytes: number; sha256: string }> { this.expire(); return [...this.staged.values()].map((f) => ({ name: f.name, kind: f.kind, bytes: f.data.length, sha256: f.sha256 })); }
  stagedBytes() { let n = 0; for (const f of this.staged.values()) n += f.data.length; return n; }
  clearStaged() { this.staged.clear(); }

  stage(files: unknown, source: 'urcap' | 'web') {
    this.expire();
    if (!Array.isArray(files)) throw new BackupError(400, 'files must be an array');
    const rejected: Array<{ name: string; reason: string }> = []; let staged = 0; const seen = new Set<string>();
    for (const raw of files) {
      const f = (raw ?? {}) as Record<string, unknown>; const shownName = typeof f.name === 'string' ? f.name.slice(0, 200) : String(f.name ?? '');
      const reject = (reason: string) => rejected.push({ name: shownName, reason });
      const np = fileNameProblem(f.name); if (np) { reject(np); continue; }
      const name = f.name as string;
      if (seen.has(name)) { reject('duplicate name in this request'); continue; }
      let kind: FileKind = kindFor(name);
      if (f.kind !== undefined) { if (!(FILE_KINDS as readonly string[]).includes(f.kind as string)) { reject('invalid kind'); continue; } kind = f.kind as FileKind; }
      if (typeof f.contentBase64 !== 'string') { reject('contentBase64 is required'); continue; }
      const b64 = f.contentBase64.replace(/\s+/g, '');
      if (b64.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(b64)) { reject('contentBase64 is not valid base64'); continue; }
      const size = (b64.length / 4) * 3 - (b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0);
      if (size > this.limits.maxFileBytes) { reject(`file larger than ${this.limits.maxFileBytes} bytes`); continue; }
      const prev = this.staged.get(name);
      if (!prev && this.staged.size >= this.limits.maxFiles) { reject(`more than ${this.limits.maxFiles} files staged`); continue; }
      if (this.stagedBytes() - (prev?.data.length ?? 0) + size > this.limits.maxTotalBytes) { reject(`total staged size would exceed ${this.limits.maxTotalBytes} bytes`); continue; }
      const data = Buffer.from(b64, 'base64');
      const mtime = typeof f.mtime === 'string' && f.mtime.length <= 40 && !Number.isNaN(Date.parse(f.mtime)) ? new Date(f.mtime).toISOString() : undefined;
      // A later upload of the same name replaces the earlier staged one (the user re-picked the file); backups are never overwritten.
      this.staged.set(name, { name, kind, data, sha256: sha(data), mtime, source }); seen.add(name); staged++;
    }
    if (staged) this.stagedAt = Date.now();
    return { staged, total: this.staged.size, bytes: this.stagedBytes(), rejected };
  }

  // ---------------- backups ----------------
  private stamp(d: Date) { const p = (n: number, w = 2) => String(n).padStart(w, '0'); return `${p(d.getUTCFullYear(), 4)}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}-${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}`; }
  private dirOf(id: string): string {
    if (!BACKUP_ID_RE.test(id)) throw new BackupError(400, 'invalid backup id');
    const d = path.join(this.backupsDir, id);
    if (!isRealDir(d)) throw new BackupError(404, 'backup not found');
    return d;
  }

  create(inp: CreateInput): { manifest: Manifest; verified: boolean; bytes: number } {
    const label = inp.label;
    if (label.length > MAX_LABEL) throw new BackupError(400, `label longer than ${MAX_LABEL} characters`);
    const created = this.now(); const stamp = this.stamp(created);
    let id = ''; for (let i = 0; i < 16 && !id; i++) { const c = `b_${stamp}_${this.rand()}`; if (BACKUP_ID_RE.test(c) && !fs.existsSync(path.join(this.backupsDir, c))) id = c; }
    if (!id) throw new BackupError(409, 'could not allocate a new unique backup id (an existing backup is never overwritten); retry');
    const tmp = path.join(this.backupsDir, `.tmp-${crypto.randomBytes(6).toString('hex')}`);
    const files: ManifestFile[] = [];
    const final = path.join(this.backupsDir, id);
    try {
      fs.mkdirSync(tmp, { mode: 0o700 });
      for (const c of inp.captures) {
        if (!manifestPathOk(c.path) || c.path.startsWith('robot-files/')) throw new Error('invalid capture path ' + c.path);
        const buf = Buffer.from(JSON.stringify(c.data, null, 2)); writeNew(path.join(tmp, c.path), buf, 0o600);
        files.push({ path: c.path, bytes: buf.length, sha256: sha(buf), source: 'core-capture' });
      }
      const robotFiles = [...this.staged.values()];
      if (robotFiles.length) {
        fs.mkdirSync(path.join(tmp, 'robot-files'), { mode: 0o700 });
        for (const f of robotFiles) {
          writeNew(path.join(tmp, 'robot-files', f.name), f.data, 0o600);
          files.push({ path: 'robot-files/' + f.name, bytes: f.data.length, sha256: f.sha256, source: 'robot-file', kind: f.kind, ...(f.mtime ? { mtime: f.mtime } : {}) });
        }
      }
      const missing = [...inp.missing];
      const manifest: Manifest = { format: 1, id, createdAt: created.toISOString(), label, tool: { name: 'UR GO', version: inp.toolVersion }, robot: inp.robot, files, missing };
      writeNew(path.join(tmp, 'manifest.json'), JSON.stringify(manifest, null, 2), 0o600);
      fsyncDir(tmp);
      if (fs.existsSync(final)) throw new BackupError(409, 'backup id already exists; nothing was overwritten');
      fs.renameSync(tmp, final); fsyncDir(this.backupsDir);
      // Immutable from now on: files read-only, directories read+execute only.
      for (const f of files) fs.chmodSync(path.join(final, f.path), 0o444);
      fs.chmodSync(path.join(final, 'manifest.json'), 0o444);
      if (robotFiles.length) fs.chmodSync(path.join(final, 'robot-files'), 0o555);
      fs.chmodSync(final, 0o555);
      const v = this.verify(id);
      this.staged.clear();
      return { manifest, verified: v.ok, bytes: files.reduce((a, f) => a + f.bytes, 0) };
    } catch (e) {
      if (fs.existsSync(tmp)) { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* ignore */ } }
      throw e;
    }
  }

  manifest(id: string): Manifest {
    const d = this.dirOf(id); let m: Manifest;
    try { m = JSON.parse(readRegular(path.join(d, 'manifest.json')).toString('utf8')); } catch { throw new BackupError(500, 'manifest unreadable'); }
    if (!m || m.id !== id || !Array.isArray(m.files)) throw new BackupError(500, 'manifest invalid');
    return m;
  }

  list(): BackupSummary[] {
    const out: BackupSummary[] = [];
    for (const id of fs.readdirSync(this.backupsDir)) {
      if (!BACKUP_ID_RE.test(id)) continue;
      try { const m = this.manifest(id); out.push({ id, createdAt: m.createdAt, label: m.label, fileCount: m.files.length, bytes: m.files.reduce((a, f) => a + (Number(f.bytes) || 0), 0), robotModel: m.robot?.model ?? null, software: m.robot?.software ?? null }); } catch { /* skip unreadable */ }
    }
    return out.sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : a.id < b.id ? 1 : -1));
  }

  /** Re-reads every file listed in the manifest (no symlinks followed) and compares size + sha256. */
  verify(id: string): VerifyResult {
    const d = this.dirOf(id);
    let m: Manifest;
    try { m = this.manifest(id); } catch { return { ok: false, checked: 0, problems: [{ path: 'manifest.json', problem: fs.existsSync(path.join(d, 'manifest.json')) ? 'modified' : 'missing' }] }; }
    const problems: VerifyResult['problems'] = []; let checked = 0;
    for (const f of m.files) {
      checked++;
      if (!manifestPathOk(f.path)) { problems.push({ path: String(f.path).slice(0, 200), problem: 'modified' }); continue; }
      if (f.path.startsWith('robot-files/') && !isRealDir(path.join(d, 'robot-files'))) { problems.push({ path: f.path, problem: 'missing' }); continue; }
      let b: Buffer;
      try { b = readRegular(path.join(d, f.path)); } catch (e) { problems.push({ path: f.path, problem: (e as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : 'modified' }); continue; }
      if (b.length !== f.bytes || sha(b) !== f.sha256) problems.push({ path: f.path, problem: 'modified' });
    }
    return { ok: problems.length === 0, checked, problems };
  }

  /** gzip'd ustar of the backup directory, streamed. Only regular files and directories are included (symlinks are skipped). */
  tarGz(id: string): Readable {
    const d = this.dirOf(id);
    return Readable.from(tarEntries(d, id)).pipe(zlib.createGzip());
  }

  // ---------------- work copies ----------------
  /** Reads one robot file of a backup (no symlinks) and checks it against the manifest sha256. Never modifies anything. */
  readVerified(id: string, file: unknown): { data: Buffer; entry: ManifestFile } {
    const d = this.dirOf(id);
    if (typeof file !== 'string' || !file.startsWith('robot-files/') || fileNameProblem(file.slice(12)) !== null) throw new BackupError(400, 'file must be "robot-files/<name>" with a valid name');
    const m = this.manifest(id); const entry = m.files.find((f) => f.path === file);
    if (!entry) throw new BackupError(404, "file is not listed in this backup's manifest");
    if (!isRealDir(path.join(d, 'robot-files'))) throw new BackupError(409, 'backup is damaged (robot-files is not a directory); run verify');
    let data: Buffer;
    try { data = readRegular(path.join(d, file)); } catch { throw new BackupError(409, 'file is missing or not a regular file in the backup; run verify'); }
    if (sha(data) !== entry.sha256) throw new BackupError(409, 'file does not match the sha256 in the manifest; run verify (nothing was copied)');
    return { data, entry };
  }

  workCopy(id: string, fileIn: unknown): { item: WorkItem; path: string; note: string; text: string | null } {
    const { data, entry } = this.readVerified(id, fileIn); const file = entry.path;
    const orig = file.slice(12); const ext = path.extname(orig); const base = orig.slice(0, orig.length - ext.length);
    const name = `${base}_urgo-copy${ext}`;
    let workId = ''; let dir = '';
    for (let i = 0; i < 8 && !workId; i++) { const w = 'w_' + crypto.randomBytes(4).toString('hex'); const p = path.join(this.workDir, w); try { fs.mkdirSync(p, { mode: 0o755 }); workId = w; dir = p; } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e; } }
    if (!workId) throw new BackupError(500, 'could not allocate a work id');
    const lower = ext.toLowerCase(); const editable = EDITABLE_EXT.has(lower);
    const note = editable ? 'Working copy created and imported for analysis. Create a change proposal; once approved, it is exported as a NEW file. The backup is never modified and nothing is sent to the robot.'
      : UNEDITABLE_FORMAT_EXT.has(lower) ? 'UR GO cannot modify this format yet; a change plan can be exported as text'
      : 'UR GO does not edit this file type; the copy is for reference only.';
    const target = path.join(dir, name);
    writeNew(target, data, 0o644);
    const item: WorkItem = { workId, name, fromBackup: id, sourcePath: file, sourceSha256: entry.sha256, createdAt: this.now().toISOString(), editable };
    writeNew(path.join(dir, 'work.json'), JSON.stringify(item, null, 2), 0o644);
    return { item, path: target, note, text: editable ? data.toString('utf8') : null };
  }

  /** Marks a work copy as not editable (e.g. the text was too large to import). */
  markNotEditable(workId: string) {
    if (!WORK_ID_RE.test(workId)) return; const p = path.join(this.workDir, workId, 'work.json');
    try { const j = JSON.parse(readRegular(p).toString('utf8')) as WorkItem; j.editable = false; fs.writeFileSync(p + '.tmp', JSON.stringify(j, null, 2)); fs.renameSync(p + '.tmp', p); } catch { /* ignore */ }
  }

  workItems(): WorkItem[] {
    const out: WorkItem[] = [];
    for (const w of fs.readdirSync(this.workDir)) {
      if (!WORK_ID_RE.test(w) || !isRealDir(path.join(this.workDir, w))) continue;
      try { const j = JSON.parse(readRegular(path.join(this.workDir, w, 'work.json')).toString('utf8')) as WorkItem; if (j.workId === w) out.push(j); } catch { /* skip */ }
    }
    return out.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  }
}

// ---------------- minimal ustar writer (POSIX.1-1988 + pax "path" records for long names) ----------------
function octal(b: Buffer, v: number, off: number, len: number) { b.write(v.toString(8).padStart(len - 1, '0') + '\0', off, len, 'ascii'); }
function rawHeader(name: string, prefix: string, size: number, mode: number, mtime: number, type: string): Buffer {
  const b = Buffer.alloc(512);
  b.write(name, 0, 100, 'utf8'); octal(b, mode, 100, 8); octal(b, 0, 108, 8); octal(b, 0, 116, 8); octal(b, size, 124, 12); octal(b, Math.floor(mtime), 136, 12);
  b.fill(0x20, 148, 156); b.write(type, 156, 1, 'ascii'); b.write('ustar\0', 257, 6, 'ascii'); b.write('00', 263, 2, 'ascii');
  b.write('urgo', 265, 32, 'ascii'); b.write('urgo', 297, 32, 'ascii'); b.write(prefix, 345, 155, 'utf8');
  let sum = 0; for (const x of b) sum += x; b.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8, 'ascii');
  return b;
}
const pad512 = (n: number) => Buffer.alloc((512 - (n % 512)) % 512);
/** Header block(s) for one entry; emits a pax extended header when the path does not fit ustar's name/prefix split. */
export function tarHeader(p: string, size: number, mode: number, mtime: number, type: '0' | '5'): Buffer[] {
  if (Buffer.byteLength(p) <= 100) return [rawHeader(p, '', size, mode, mtime, type)];
  for (let i = p.indexOf('/'); i >= 0; i = p.indexOf('/', i + 1)) {
    const pre = p.slice(0, i), nm = p.slice(i + 1);
    if (Buffer.byteLength(pre) <= 155 && Buffer.byteLength(nm) <= 100 && nm.length > 0) return [rawHeader(nm, pre, size, mode, mtime, type)];
  }
  const body = ` path=${p}\n`; let len = Buffer.byteLength(body) + 1; while (String(len).length + Buffer.byteLength(body) !== len) len = String(len).length + Buffer.byteLength(body);
  const rec = Buffer.from(`${len}${body}`);
  return [rawHeader('PaxHeaders/' + path.posix.basename(p).slice(0, 80), '', rec.length, 0o644, mtime, 'x'), rec, pad512(rec.length), rawHeader(p.slice(0, 100), '', size, mode, mtime, type)];
}
function* tarEntries(dir: string, root: string): Generator<Buffer> {
  function* walk(abs: string, rel: string): Generator<Buffer> {
    const st = fs.lstatSync(abs);
    if (st.isDirectory()) {
      yield* tarHeader(rel + '/', 0, 0o755, st.mtimeMs / 1000, '5');
      for (const n of fs.readdirSync(abs).sort()) yield* walk(path.join(abs, n), rel + '/' + n);
    } else if (st.isFile()) {
      const data = readRegular(abs);
      yield* tarHeader(rel, data.length, 0o444, st.mtimeMs / 1000, '0'); yield data; yield pad512(data.length);
    } // symlinks, sockets, devices: never included
  }
  yield* walk(dir, root);
  yield Buffer.alloc(1024);
}
