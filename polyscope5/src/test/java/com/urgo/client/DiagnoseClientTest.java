package com.urgo.client;

import static org.junit.Assert.*;

import com.sun.net.httpserver.HttpServer;
import java.io.*;
import java.net.InetSocketAddress;
import java.nio.file.*;
import java.util.*;
import org.junit.*;
import org.junit.rules.TemporaryFolder;

public class DiagnoseClientTest {
    @Rule public TemporaryFolder tmp = new TemporaryFolder();
    private HttpServer server;
    private String base;
    private final List<String> paths = Collections.synchronizedList(new ArrayList<String>());
    private final List<String> bodies = Collections.synchronizedList(new ArrayList<String>());
    private final List<String> methods = Collections.synchronizedList(new ArrayList<String>());

    private static String readBody(com.sun.net.httpserver.HttpExchange ex) throws IOException {
        ByteArrayOutputStream bo = new ByteArrayOutputStream(); byte[] buf = new byte[8192]; int n;
        while ((n = ex.getRequestBody().read(buf)) > 0) bo.write(buf, 0, n);
        return bo.toString("UTF-8");
    }
    private void reply(com.sun.net.httpserver.HttpExchange ex, int code, String json) throws IOException {
        byte[] b = json.getBytes("UTF-8"); ex.getResponseHeaders().add("content-type", "application/json"); ex.sendResponseHeaders(code, b.length); ex.getResponseBody().write(b); ex.close();
    }

    @Before public void start() throws IOException {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/api/", ex -> {
            String p = ex.getRequestURI().getPath(); String body = readBody(ex);
            paths.add(p); bodies.add(body); methods.add(ex.getRequestMethod());
            if (p.equals("/api/diagnostic/run")) reply(ex, 200, "{\"id\":\"d_1\",\"overall\":\"partial\",\"steps\":[],\"summary\":{},\"findings\":[],\"missing\":[\"x\"]}");
            else if (p.equals("/api/backup/files")) {
                Object j = MiniJson.parse(body); int n = MiniJson.list(j, "files").size();
                int total = 0; for (String b : bodies) if (b.contains("contentBase64")) total += MiniJson.list(MiniJson.parse(b), "files").size();
                reply(ex, 200, "{\"staged\":" + n + ",\"total\":" + total + ",\"bytes\":123,\"rejected\":" + (body.contains("bad.urp") ? "[{\"name\":\"bad.urp\",\"reason\":\"nope\"}]" : "[]") + "}");
            }
            else if (p.equals("/api/backup/create")) reply(ex, 200, "{\"id\":\"b_20260101-101010_abcd\",\"fileCount\":2,\"bytes\":9,\"verified\":true,\"missing\":[]}");
            else if (p.equals("/api/backups")) reply(ex, 200, "{\"backups\":[{\"id\":\"b_20260101-101010_abcd\",\"fileCount\":2}]}");
            else if (p.endsWith("/verify")) reply(ex, 200, "{\"ok\":true,\"checked\":2,\"problems\":[]}");
            else reply(ex, 404, "{\"error\":\"nope\"}");
        });
        server.start();
        base = "http://127.0.0.1:" + server.getAddress().getPort();
    }
    @After public void stop() { server.stop(0); }

    @Test public void diagnosticCreateListVerifyUseTheContractEndpoints() throws Exception {
        UrGoClient c = new UrGoClient(base, "");
        assertEquals("partial", MiniJson.str(c.diagnosticRun(), "overall", null));
        assertEquals("POST", methods.get(0)); assertEquals("/api/diagnostic/run", paths.get(0)); assertEquals("{}", bodies.get(0));
        Object b = c.createBackup("  before change  ");
        assertEquals("b_20260101-101010_abcd", MiniJson.str(b, "id", null));
        assertEquals("{\"label\":\"before change\"}", bodies.get(1));
        c.createBackup("");
        assertEquals("{}", bodies.get(2));
        List<Object> l = c.listBackups();
        assertEquals(1, l.size()); assertEquals("GET", methods.get(3));
        assertEquals(Boolean.TRUE, MiniJson.path(c.verifyBackup("b_20260101-101010_abcd"), "ok"));
        assertEquals("/api/backups/b_20260101-101010_abcd/verify", paths.get(paths.size() - 1));
        try { c.verifyBackup("../etc"); fail(); } catch (IOException e) { assertTrue(e.getMessage().contains("Invalid backup id")); }
    }

    private List<ProgramFileReader.Found> files(Path dir, int n, int sizeEach) throws Exception {
        for (int i = 0; i < n; i++) { byte[] d = new byte[sizeEach]; Arrays.fill(d, (byte) ('a' + i % 20)); Files.write(dir.resolve("f" + i + ".urp"), d); }
        return new ProgramFileReader(Arrays.asList(dir)).scan().files;
    }

    @Test public void uploadSendsBase64WithNameKindMtimeSourceAndOnlyReadsTheFiles() throws Exception {
        Path dir = tmp.newFolder("up").toPath();
        Files.write(dir.resolve("pick.urp"), new byte[]{0, 1, 2, (byte) 255});
        Files.write(dir.resolve("bad.urp"), new byte[]{7});
        List<ProgramFileReader.Found> fs = new ProgramFileReader(Arrays.asList(dir)).scan().files;
        long mt = Files.getLastModifiedTime(dir.resolve("pick.urp")).toMillis();
        Map<String, Object> r = new UrGoClient(base, "").uploadFiles(fs, "urcap");
        assertEquals(1, paths.size());
        Object body = MiniJson.parse(bodies.get(0));
        assertEquals("urcap", MiniJson.str(body, "source", null));
        List<Object> sent = MiniJson.list(body, "files");
        assertEquals(2, sent.size());
        Object pick = "bad.urp".equals(MiniJson.str(sent.get(0), "name", "")) ? sent.get(1) : sent.get(0);
        assertEquals("pick.urp", MiniJson.str(pick, "name", null)); assertEquals("program", MiniJson.str(pick, "kind", null));
        assertArrayEquals(new byte[]{0, 1, 2, (byte) 255}, Base64.getDecoder().decode(MiniJson.str(pick, "contentBase64", "")));
        assertEquals(java.time.Instant.ofEpochMilli(mt).toString(), MiniJson.str(pick, "mtime", null));
        assertEquals(2.0, Double.parseDouble(MiniJson.str(r, "staged", "0")), 0);
        assertEquals(1, MiniJson.list(r, "rejected").size());
        assertEquals(4, Files.size(dir.resolve("pick.urp")));
    }

    @Test public void uploadSplitsIntoRequestsOfAtMost8MbBase64() throws Exception {
        Path dir = tmp.newFolder("chunks").toPath();
        List<ProgramFileReader.Found> fs = files(dir, 5, 3 * 1024 * 1024);   // 4 MB base64 each: two per request
        Map<String, Object> r = new UrGoClient(base, "").uploadFiles(fs, "urcap");
        assertEquals(3, paths.size());
        for (String b : bodies) {
            long sum = 0; for (Object f : MiniJson.list(MiniJson.parse(b), "files")) sum += MiniJson.str(f, "contentBase64", "").length();
            assertTrue("chunk " + sum, sum <= UrGoClient.UPLOAD_CHUNK_BASE64);
        }
        assertEquals(5.0, Double.parseDouble(MiniJson.str(r, "staged", "0")), 0);
        assertEquals(5.0, Double.parseDouble(MiniJson.str(r, "total", "0")), 0);
    }

    @Test public void uploadOfNoFilesSendsNothing() throws Exception {
        Map<String, Object> r = new UrGoClient(base, "").uploadFiles(new ArrayList<ProgramFileReader.Found>(), "urcap");
        assertTrue(paths.isEmpty()); assertEquals(0.0, Double.parseDouble(MiniJson.str(r, "staged", "x")), 0);
    }

    @Test public void coreErrorsAreSurfaced() throws Exception {
        try { new UrGoClient(base, "").get("nothing"); fail(); } catch (IOException e) { assertTrue(e.getMessage().contains("nope")); }
        try { new UrGoClient("http://127.0.0.1:9", "").diagnosticRun(); fail(); } catch (IOException e) { assertTrue(e.getMessage().contains("Cannot reach")); }
    }
}
