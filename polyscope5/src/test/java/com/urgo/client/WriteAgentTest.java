package com.urgo.client;

import static org.junit.Assert.*;

import com.sun.net.httpserver.HttpServer;
import java.io.*;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.security.MessageDigest;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.*;
import org.junit.rules.TemporaryFolder;

public class WriteAgentTest {
    @Rule public TemporaryFolder tmp = new TemporaryFolder();
    private HttpServer server;
    private volatile String pendingJson = "{\"items\":[],\"blocked\":null}";
    private final List<String> pendingQueries = Collections.synchronizedList(new ArrayList<String>());
    private final List<String> results = Collections.synchronizedList(new ArrayList<String>());
    private final AtomicInteger resultStatus = new AtomicInteger(200);
    private Path dir;
    private WriteGate gate;
    private WriteAgent agent;
    private UrGoClient client;
    private final long[] now = {1000};

    @Before public void start() throws Exception {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/api/write/pending", ex -> { pendingQueries.add(ex.getRequestURI().getQuery()); reply(ex, 200, pendingJson); });
        server.createContext("/api/write/result", ex -> {
            ByteArrayOutputStream bo = new ByteArrayOutputStream(); byte[] b = new byte[4096]; int n; while ((n = ex.getRequestBody().read(b)) > 0) bo.write(b, 0, n);
            results.add(new String(bo.toByteArray(), StandardCharsets.UTF_8)); reply(ex, resultStatus.get(), "{\"ok\":true}");
        });
        server.start();
        dir = tmp.newFolder("programs").toPath();
        client = new UrGoClient("http://127.0.0.1:" + server.getAddress().getPort(), "");
        gate = WriteGate.inMemory();
        agent = new WriteAgent(client, gate, Arrays.asList(tmp.getRoot().toPath().resolve("missing"), dir), () -> now[0]);
    }
    @After public void stop() { server.stop(0); }

    private static void reply(com.sun.net.httpserver.HttpExchange ex, int code, String out) throws IOException {
        byte[] b = out.getBytes("UTF-8"); ex.sendResponseHeaders(code, b.length); ex.getResponseBody().write(b); ex.close();
    }
    static String sha(byte[] d) throws Exception { StringBuilder s = new StringBuilder(); for (byte x : MessageDigest.getInstance("SHA-256").digest(d)) s.append(String.format("%02x", x & 0xff)); return s.toString(); }
    private static String item(String id, String name, byte[] d, String sha) throws Exception {
        return "{\"id\":\"" + id + "\",\"kind\":\"program\",\"name\":\"" + name + "\",\"sha256\":\"" + sha + "\",\"bytes\":" + d.length + ",\"contentBase64\":\"" + Base64.getEncoder().encodeToString(d) + "\"}";
    }
    private void serve(String... items) { pendingJson = "{\"items\":[" + String.join(",", items) + "],\"blocked\":null}"; }
    private List<String> files() throws IOException { List<String> l = new ArrayList<>(); try (DirectoryStream<Path> s = Files.newDirectoryStream(dir)) { for (Path p : s) l.add(p.getFileName().toString()); } Collections.sort(l); return l; }
    private void tick() { now[0] += 60000; agent.tick(now[0]); }

    @Test public void gateDefaultsOffAndPersists() throws Exception {
        Path f = tmp.getRoot().toPath().resolve("data/write-gate.properties");
        WriteGate g = new WriteGate(new WriteGate.FileStore(f));
        assertFalse(g.isEnabled());
        assertTrue(g.set(true));
        assertTrue(new WriteGate(new WriteGate.FileStore(f)).isEnabled());
        g.set(false);
        assertFalse(new WriteGate(new WriteGate.FileStore(f)).isEnabled());
        Files.write(f, "writeEnabled=maybe\n".getBytes());
        assertFalse(new WriteGate(new WriteGate.FileStore(f)).isEnabled());
        Files.write(f, new byte[]{0, 1, 2, (byte) 0xff});
        assertFalse(new WriteGate(new WriteGate.FileStore(f)).isEnabled());
        assertFalse(WriteGate.inMemory().isEnabled());
    }

    @Test public void failedPersistDoesNotEnable() {
        WriteGate g = new WriteGate(new WriteGate.Store() { public boolean load() { return false; } public void save(boolean e) throws IOException { throw new IOException("disk"); } });
        assertFalse(g.set(true));
    }

    @Test public void offNeverWritesAndOnlyPingsSlowlyWithLocalEnabled0() throws Exception {
        byte[] d = "hello".getBytes();
        serve(item("q_1", "a_urgo-1.urp", d, sha(d)));
        for (int i = 0; i < 3; i++) tick();
        assertEquals(Collections.<String>emptyList(), files());
        assertTrue(results.isEmpty());
        assertEquals(3, pendingQueries.size());
        for (String q : pendingQueries) assertEquals("localEnabled=0", q);
        // slow: within 30 s no second ping
        int n = pendingQueries.size(); now[0] += 5000; agent.tick(now[0]); now[0] += 5000; agent.tick(now[0]);
        assertEquals(n, pendingQueries.size());
    }

    @Test public void onWritesExactBytesAndReportsResult() throws Exception {
        byte[] d = new byte[]{0, 1, 2, (byte) 0xff, 10, 13, 'x'};
        serve(item("q_1", "fix_urgo-20260101-1200.urp", d, sha(d)));
        gate.set(true); tick();
        assertEquals(Arrays.asList("fix_urgo-20260101-1200.urp"), files());
        assertArrayEquals(d, Files.readAllBytes(dir.resolve("fix_urgo-20260101-1200.urp")));
        assertEquals("localEnabled=1", pendingQueries.get(0));
        assertEquals(1, results.size());
        Object r = MiniJson.parse(results.get(0));
        assertEquals("q_1", MiniJson.str(r, "id", ""));
        assertEquals(Boolean.TRUE, MiniJson.path(r, "ok"));
        assertEquals(sha(d), MiniJson.str(r, "sha256", ""));
        assertEquals(dir.toRealPath().resolve("fix_urgo-20260101-1200.urp").toString(), MiniJson.str(r, "path", ""));
        assertEquals(1, agent.log().size()); assertTrue(agent.log().get(0).ok);
    }

    @Test public void hashMismatchIsRejectedAndReported() throws Exception {
        byte[] d = "abc".getBytes();
        serve(item("q_1", "a.urp", d, sha("other".getBytes())));
        gate.set(true); tick();
        assertEquals(Collections.<String>emptyList(), files());
        Object r = MiniJson.parse(results.get(0));
        assertEquals(Boolean.FALSE, MiniJson.path(r, "ok"));
        assertTrue(MiniJson.str(r, "error", "").contains("checksum"));
        assertFalse(agent.log().get(0).ok);
    }

    @Test public void traversalAndBadNamesAndExtensionsAreRejected() throws Exception {
        byte[] d = "abc".getBytes();
        String[] bad = {"../evil.urp", "sub/evil.urp", "..\\evil.urp", "/etc/passwd.urp", "a.exe", "a.sh", "a.urp.exe", ".urp", ".hidden.urp", "", "a..b.urp", "a\u0000.urp", "x.URP.txt", "a.urp "};
        List<String> items = new ArrayList<>(); int i = 0;
        for (String n : bad) items.add(item("q_" + (i++), n.replace("\u0000", "\\u0000").replace("\\", "\\\\").replace("\\\\u0000", "\\u0000"), d, sha(d)));
        serve(items.toArray(new String[0]));
        gate.set(true); tick();
        assertEquals(Collections.<String>emptyList(), files());
        assertFalse(Files.exists(tmp.getRoot().toPath().resolve("evil.urp")));
        assertEquals(bad.length, results.size());
        for (String r : results) assertEquals(Boolean.FALSE, MiniJson.path(MiniJson.parse(r), "ok"));
        assertNull(WriteAgent.nameProblem("ok_urgo-20260101-1200.UrScript"));
        assertNull(WriteAgent.nameProblem("my prog.installation"));
        assertNotNull(WriteAgent.nameProblem("a.exe"));
    }

    @Test public void existingFileIsNeverOverwrittenNewFileGetsSuffix() throws Exception {
        Path ex = dir.resolve("p.urp");
        Files.write(ex, "ORIGINAL".getBytes());
        Files.setLastModifiedTime(ex, java.nio.file.attribute.FileTime.fromMillis(1_000_000_000_000L));
        Files.write(dir.resolve("p-2.urp"), "SECOND".getBytes());
        byte[] d = "NEW".getBytes();
        serve(item("q_1", "p.urp", d, sha(d)));
        gate.set(true); tick();
        assertArrayEquals("ORIGINAL".getBytes(), Files.readAllBytes(ex));
        assertEquals(1_000_000_000_000L, Files.getLastModifiedTime(ex).toMillis());
        assertArrayEquals("SECOND".getBytes(), Files.readAllBytes(dir.resolve("p-2.urp")));
        assertArrayEquals(d, Files.readAllBytes(dir.resolve("p-3.urp")));
        assertEquals(Arrays.asList("p-2.urp", "p-3.urp", "p.urp"), files());
        assertTrue(MiniJson.str(MiniJson.parse(results.get(0)), "path", "").endsWith("p-3.urp"));
    }

    @Test public void tempFileCleanedOnFailureAndNothingLeftBehind() throws Exception {
        byte[] d = "abc".getBytes();
        serve(item("q_1", "a.urp", d, sha("zzz".getBytes())), item("q_2", "b.urp", d, "nothex"), "{\"id\":\"q_3\",\"name\":\"c.urp\",\"sha256\":\"" + sha(d) + "\",\"contentBase64\":\"***not base64***\"}");
        gate.set(true); tick();
        assertEquals(Collections.<String>emptyList(), files());   // includes no .urgo-tmp files
        // fill all collision names so the publish fails after the temp file exists
        for (int i = 1; i <= 99; i++) Files.write(dir.resolve(i == 1 ? "full.urp" : "full-" + i + ".urp"), "x".getBytes());
        serve(item("q_9", "full.urp", d, sha(d)));
        tick();
        assertEquals(99, files().size());
        for (String f : files()) assertFalse(f, f.startsWith(".urgo-tmp"));
        assertEquals(Boolean.FALSE, MiniJson.path(MiniJson.parse(results.get(results.size() - 1)), "ok"));
    }

    @Test public void noProgramFolderFailsCleanly() throws Exception {
        agent = new WriteAgent(client, gate, Arrays.asList(tmp.getRoot().toPath().resolve("nope")), () -> now[0]);
        byte[] d = "abc".getBytes();
        serve(item("q_1", "a.urp", d, sha(d)));
        gate.set(true); tick();
        assertEquals(Boolean.FALSE, MiniJson.path(MiniJson.parse(results.get(0)), "ok"));
    }

    @Test public void firstExistingDirIsUsed() throws Exception {
        Path other = tmp.newFolder("other").toPath();
        agent = new WriteAgent(client, gate, Arrays.asList(tmp.getRoot().toPath().resolve("missing"), other, dir), () -> now[0]);
        byte[] d = "abc".getBytes();
        serve(item("q_1", "a.urp", d, sha(d)));
        gate.set(true); tick();
        assertTrue(Files.exists(other.resolve("a.urp"))); assertEquals(Collections.<String>emptyList(), files());
    }

    @Test public void switchedOffBeforeProcessingWritesNothing() throws Exception {
        byte[] d = "abc".getBytes();
        serve(item("q_1", "a.urp", d, sha(d)));
        gate.set(true);
        // gate goes OFF as the poll answer arrives
        server.removeContext("/api/write/pending");
        server.createContext("/api/write/pending", ex -> { gate.set(false); reply(ex, 200, pendingJson); });
        tick();
        assertEquals(Collections.<String>emptyList(), files());
        assertTrue(results.isEmpty());
    }

    @Test public void sameItemDeliveredTwiceIsWrittenOnce() throws Exception {
        byte[] d = "abc".getBytes();
        serve(item("q_1", "a.urp", d, sha(d)));
        gate.set(true); tick(); tick();
        assertEquals(Arrays.asList("a.urp"), files());
        assertEquals(1, results.size());
    }

    @Test public void concurrentPollingDoesNotDoubleWrite() throws Exception {
        byte[] d = "abc".getBytes();
        serve(item("q_1", "a.urp", d, sha(d)), item("q_2", "b.urp", d, sha(d)));
        gate.set(true);
        ExecutorService ex = Executors.newFixedThreadPool(8);
        CountDownLatch go = new CountDownLatch(1);
        List<Future<?>> fs = new ArrayList<>();
        for (int t = 0; t < 8; t++) { final int k = t; fs.add(ex.submit(() -> { go.await(); agent.tick(5_000_000L + k * 10_000L); return null; })); }
        go.countDown();
        for (Future<?> f : fs) f.get(20, TimeUnit.SECONDS);
        ex.shutdown();
        assertEquals(Arrays.asList("a.urp", "b.urp"), files());
        assertEquals(2, results.size());
    }

    @Test public void unsentResultIsRetried() throws Exception {
        byte[] d = "abc".getBytes();
        serve(item("q_1", "a.urp", d, sha(d)));
        resultStatus.set(500);
        gate.set(true); tick();
        assertEquals(Arrays.asList("a.urp"), files());
        resultStatus.set(200); serve(); tick();
        assertTrue(results.size() >= 2);
        assertEquals(Arrays.asList("a.urp"), files());
    }

    @Test public void coreUnreachableIsHandled() throws Exception {
        UrGoClient dead = new UrGoClient("http://127.0.0.1:9", "");
        WriteAgent a = new WriteAgent(dead, gate, Arrays.asList(dir), () -> now[0]);
        gate.set(true); a.tick(1); assertFalse(a.lastError().isEmpty());
    }

    @Test public void threadStartsAndStops() throws Exception {
        gate.set(true);
        byte[] d = "abc".getBytes();
        serve(item("q_1", "t.urp", d, sha(d)));
        WriteAgent a = new WriteAgent(client, gate, Arrays.asList(dir), System::currentTimeMillis);
        a.start();
        long end = System.currentTimeMillis() + 8000;
        while (!Files.exists(dir.resolve("t.urp")) && System.currentTimeMillis() < end) Thread.sleep(50);
        a.stop();
        assertTrue(Files.exists(dir.resolve("t.urp")));
        assertFalse(a.isRunning());
    }
}
