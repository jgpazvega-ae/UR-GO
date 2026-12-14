package com.urgo.client;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.file.FileAlreadyExistsException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.nio.file.StandardOpenOption;
import java.nio.file.attribute.PosixFilePermission;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.EnumSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.regex.Pattern;

/**
 * Delivers files approved in the UR GO Core to the controller disk, under hard limits that are NOT configurable:
 * <ul>
 * <li>Only when the local {@link WriteGate} is ON. When it is OFF the agent does nothing except a slow ping
 *     ({@code localEnabled=0}) so the Core can show the state; any item received then is ignored.</li>
 * <li>CREATE_NEW only: an existing file is never overwritten, renamed, moved or deleted (a collision gets a
 *     {@code -2}, {@code -3} ... suffix). The file is written to a temp file in the same directory and published with a
 *     no-replace operation (hard link, else {@code Files.move} without REPLACE_EXISTING). The only things this class
 *     ever deletes are its own temp file and, when the read-back hash check fails, the new file it has just created.</li>
 * <li>The bytes must match the announced SHA-256 before writing and again after reading the new file back.</li>
 * <li>Name: a plain basename of allowed characters with extension .urp .urpx .installation .script .urscript.</li>
 * <li>It never sends robot commands; it only calls the three {@code /api/write/*} endpoints.</li>
 * </ul>
 * Time and directories are injectable for tests; {@link #tick(long)} performs one poll cycle (synchronized, so
 * concurrent callers can never write the same item twice).
 */
public final class WriteAgent {
    public static final long POLL_MS = 5000, PING_MS = 30000, LOOP_MS = 1000;
    public static final long MAX_BYTES = ProgramFileReader.MAX_FILE_BYTES;
    public static final int MAX_NAME = 150;
    private static final String[] EXT = {".urp", ".urpx", ".installation", ".script", ".urscript"};
    private static final Pattern SAFE_NAME = Pattern.compile("^[A-Za-z0-9][A-Za-z0-9._ -]*$");
    private static final String TMP_PREFIX = ".urgo-tmp-";

    public interface Clock { long nowMs(); }

    /** One entry of the "files written" log. */
    public static final class Entry {
        public final long atMs; public final String name, path, message; public final boolean ok;
        Entry(long atMs, String name, String path, boolean ok, String message) { this.atMs = atMs; this.name = name; this.path = path; this.ok = ok; this.message = message; }
    }

    public interface Listener { void changed(); }

    private final UrGoClient client;
    private final WriteGate gate;
    private final List<Path> dirs;
    private final Clock clock;
    private final List<Entry> log = new CopyOnWriteArrayList<Entry>();
    private final List<Listener> listeners = new CopyOnWriteArrayList<Listener>();
    private final Set<String> handled = new LinkedHashSet<String>();
    private final List<Object[]> unsent = new ArrayList<Object[]>();   // results the Core has not acknowledged yet
    private long lastPollMs = Long.MIN_VALUE;
    private boolean lastMode;
    private volatile String lastError = "";
    private volatile String lastBlocked = "";
    private volatile Thread thread;
    private volatile boolean running;

    public WriteAgent(UrGoClient client, WriteGate gate, List<Path> dirs, Clock clock) {
        this.client = client; this.gate = gate; this.dirs = new ArrayList<Path>(dirs); this.clock = clock;
    }

    /** Production directories: {@code urgo.programs.dir} first, then those {@link ProgramFileReader} searches. */
    public static WriteAgent withDefaults(UrGoClient client, WriteGate gate) {
        return new WriteAgent(client, gate, writeDirs(System.getProperty(ProgramFileReader.DIRS_PROPERTY), System.getProperty("user.home")),
            new Clock() { public long nowMs() { return System.currentTimeMillis(); } });
    }

    static List<Path> writeDirs(String property, String home) {
        List<Path> r = new ArrayList<Path>();
        if (property != null) for (String p : property.split(",")) if (!p.trim().isEmpty()) r.add(Paths.get(p.trim()));
        r.add(Paths.get("/programs"));
        r.add(Paths.get("/ursim/programs"));
        if (home != null && !home.isEmpty()) r.add(Paths.get(home, "programs"));
        return r;
    }

    public void addListener(Listener l) { listeners.add(l); }
    public List<Entry> log() { return Collections.unmodifiableList(new ArrayList<Entry>(log)); }
    public String lastError() { return lastError; }
    public String lastBlocked() { return lastBlocked; }

    // ---------------- lifecycle ----------------
    public synchronized void start() {
        if (running) return;
        running = true;
        Thread t = new Thread(new Runnable() {
            public void run() {
                while (running) {
                    try { tick(clock.nowMs()); } catch (RuntimeException e) { lastError = String.valueOf(e); }
                    try { Thread.sleep(LOOP_MS); } catch (InterruptedException e) { return; }
                }
            }
        }, "urgo-write-agent");
        t.setDaemon(true);
        thread = t;
        t.start();
    }

    public synchronized void stop() {
        running = false;
        Thread t = thread; thread = null;
        if (t != null) t.interrupt();
    }

    public boolean isRunning() { return running; }

    // ---------------- one cycle ----------------
    /** One poll cycle at time {@code now}. ON: poll every 5 s (immediately after switching on); OFF: only a ping every 30 s. */
    public synchronized void tick(long now) {
        boolean on = gate.isEnabled();
        boolean modeChanged = on != lastMode || lastPollMs == Long.MIN_VALUE;
        long every = on ? POLL_MS : PING_MS;
        if (!modeChanged && now - lastPollMs < every) return;
        lastMode = on; lastPollMs = now;
        flushUnsent();
        Object r;
        try { r = client.writePending(on); lastError = ""; }
        catch (IOException e) { lastError = e.getMessage() == null ? "Core unreachable" : e.getMessage(); return; }
        String blocked = MiniJson.str(r, "blocked", null);
        lastBlocked = blocked == null ? "" : blocked;
        if (!on) return;                                   // OFF: nothing is ever written
        for (Object item : MiniJson.list(r, "items")) {
            if (!gate.isEnabled()) break;                  // switched off meanwhile: stop at once
            process(item, now);
        }
    }

    private void flushUnsent() {
        for (java.util.Iterator<Object[]> it = unsent.iterator(); it.hasNext(); ) {
            Object[] u = it.next();
            try { client.writeResult((String) u[0], (Boolean) u[1], (String) u[2], (String) u[3], (String) u[4]); it.remove(); }
            catch (IOException e) { return; }
        }
    }

    private void process(Object item, long now) {
        String id = MiniJson.str(item, "id", "");
        if (id.isEmpty() || !handled.add(id)) return;     // never handle an id twice
        while (handled.size() > 500) handled.remove(handled.iterator().next());
        String name = MiniJson.str(item, "name", "");
        String expected = MiniJson.str(item, "sha256", "");
        String path = null, sha = null, err = null;
        try {
            Written w = writeNew(name, expected, MiniJson.str(item, "contentBase64", ""));
            path = w.path.toString(); sha = w.sha256;
        } catch (IOException e) { err = e.getMessage() == null ? e.toString() : e.getMessage(); }
        catch (RuntimeException e) { err = String.valueOf(e); }
        boolean ok = err == null;
        log.add(new Entry(now, name, path, ok, ok ? "written" : err));
        while (log.size() > 50) log.remove(0);
        try { client.writeResult(id, ok, path, sha, err); }
        catch (IOException e) { unsent.add(new Object[]{id, ok, path, sha, err}); }
        for (Listener l : listeners) { try { l.changed(); } catch (RuntimeException ignored) { } }
    }

    // ---------------- the write itself ----------------
    static final class Written { final Path path; final String sha256; Written(Path p, String s) { path = p; sha256 = s; } }

    /** @return null when the name is acceptable, else the reason. */
    public static String nameProblem(String name) {
        if (name == null || name.isEmpty()) return "empty file name";
        if (name.length() > MAX_NAME) return "file name too long";
        if (name.indexOf('/') >= 0 || name.indexOf('\\') >= 0 || name.indexOf('\0') >= 0 || name.contains("..")) return "file name must not contain a path";
        if (!SAFE_NAME.matcher(name).matches() || name.endsWith(" ") || name.endsWith(".")) return "file name has characters that are not allowed";
        String low = name.toLowerCase(Locale.ROOT);
        for (String e : EXT) if (low.endsWith(e) && low.length() > e.length()) return null;
        return "file extension not allowed (only .urp .urpx .installation .script .urscript)";
    }

    static String sha256Hex(byte[] b) {
        try {
            byte[] d = MessageDigest.getInstance("SHA-256").digest(b);
            StringBuilder s = new StringBuilder();
            for (byte x : d) s.append(String.format("%02x", x & 0xff));
            return s.toString();
        } catch (NoSuchAlgorithmException e) { throw new IllegalStateException(e); }
    }

    private Path targetDir() throws IOException {
        for (Path d : dirs) {
            try { if (Files.isDirectory(d)) return d.toRealPath(); } catch (IOException ignored) { } catch (SecurityException ignored) { }
        }
        throw new IOException("no program folder found on this controller");
    }

    private static String withSuffix(String name, int i) {
        int dot = name.lastIndexOf('.');
        return name.substring(0, dot) + "-" + i + name.substring(dot);
    }

    Written writeNew(String name, String expectedSha, String b64) throws IOException {
        String np = nameProblem(name);
        if (np != null) throw new IOException(np);
        byte[] data;
        try { data = java.util.Base64.getDecoder().decode(b64); }
        catch (IllegalArgumentException e) { throw new IOException("content is not valid base64"); }
        if (data.length == 0) throw new IOException("empty content");
        if (data.length > MAX_BYTES) throw new IOException("file larger than " + (MAX_BYTES >> 20) + " MB");
        String sha = sha256Hex(data);
        if (!sha.equalsIgnoreCase(expectedSha == null ? "" : expectedSha.trim())) throw new IOException("checksum mismatch: content does not match the announced SHA-256");
        Path dir = targetDir();
        Path tmp = null;
        Path created = null;
        try {
            tmp = Files.createTempFile(dir, TMP_PREFIX, ".part");
            OutputStream o = Files.newOutputStream(tmp, StandardOpenOption.WRITE, StandardOpenOption.TRUNCATE_EXISTING);
            try { o.write(data); o.flush(); } finally { o.close(); }
            try { Files.setPosixFilePermissions(tmp, EnumSet.of(PosixFilePermission.OWNER_READ, PosixFilePermission.OWNER_WRITE, PosixFilePermission.GROUP_READ, PosixFilePermission.OTHERS_READ)); }
            catch (UnsupportedOperationException ignored) { }
            if (!sha.equals(sha256Hex(readAll(tmp)))) throw new IOException("temp file verification failed");
            for (int i = 1; i <= 99 && created == null; i++) {
                Path target = dir.resolve(i == 1 ? name : withSuffix(name, i));
                if (Files.exists(target, LinkOption.NOFOLLOW_LINKS)) continue;
                created = publishNew(tmp, target);
            }
            if (created == null) throw new IOException("could not find a free file name");
            if (!sha.equals(sha256Hex(readAll(created)))) {
                Path bad = created; created = null;
                try { Files.deleteIfExists(bad); } catch (IOException ignored) { }   // our own, just created file
                throw new IOException("verification after writing failed; the new file was removed");
            }
            return new Written(created, sha);
        } finally {
            if (tmp != null) { try { Files.deleteIfExists(tmp); } catch (IOException ignored) { } }   // only our own temp file
        }
    }

    /** Atomic no-replace publish. @return target, or null if it appeared meanwhile (collision: try the next name). */
    private static Path publishNew(Path tmp, Path target) throws IOException {
        try {
            Files.createLink(target, tmp);                   // fails with FileAlreadyExistsException instead of replacing
            return target;
        } catch (FileAlreadyExistsException e) { return null;
        } catch (UnsupportedOperationException e) { /* fall through */
        } catch (IOException e) { /* no hard links on this file system: fall through */ }
        try {
            Files.move(tmp, target);                         // no REPLACE_EXISTING: throws if the target exists
            return target;
        } catch (FileAlreadyExistsException e) { return null; }
    }

    private static byte[] readAll(Path p) throws IOException {
        InputStream in = Files.newInputStream(p, StandardOpenOption.READ);
        try {
            java.io.ByteArrayOutputStream bo = new java.io.ByteArrayOutputStream();
            byte[] buf = new byte[16384]; int n;
            while ((n = in.read(buf)) > 0) bo.write(buf, 0, n);
            return bo.toByteArray();
        } finally { in.close(); }
    }
}
