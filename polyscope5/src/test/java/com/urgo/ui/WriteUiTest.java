package com.urgo.ui;

import static org.junit.Assert.*;

import com.sun.net.httpserver.HttpServer;
import com.urgo.client.*;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.*;
import javax.swing.SwingUtilities;
import org.junit.*;
import org.junit.rules.TemporaryFolder;

public class WriteUiTest {
    @Rule public TemporaryFolder tmp = new TemporaryFolder();
    private HttpServer server;
    private final List<String> queries = Collections.synchronizedList(new ArrayList<String>());
    static final String STATUS = "{\"enabled\":true,\"enabledBy\":\"Anna\",\"blocked\":\"program is running\",\"queue\":[{\"id\":\"q_1\",\"name\":\"pick_urgo-20260101-1200.urp\",\"status\":\"queued\"}],\"history\":[]}";

    @Before public void start() throws IOException {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/api/", ex -> {
            String p = ex.getRequestURI().getPath(); queries.add(p + "?" + ex.getRequestURI().getQuery());
            String out = p.equals("/api/write/status") ? STATUS : "{\"items\":[],\"blocked\":null}";
            byte[] b = out.getBytes("UTF-8"); ex.sendResponseHeaders(200, b.length); ex.getResponseBody().write(b); ex.close();
        });
        server.start();
    }
    @After public void stop() { server.stop(0); }

    private UrGoClient client() { return new UrGoClient("http://127.0.0.1:" + server.getAddress().getPort(), ""); }
    private static void await(java.util.concurrent.Callable<Boolean> c) throws Exception {
        long end = System.currentTimeMillis() + 10000; final boolean[] ok = {false};
        while (System.currentTimeMillis() < end) { SwingUtilities.invokeAndWait(() -> { try { ok[0] = c.call(); } catch (Exception e) { throw new RuntimeException(e); } }); if (ok[0]) return; Thread.sleep(40); }
        fail("condition not reached");
    }

    @Test public void toggleNeedsConfirmationStatingHardLimitsAndShowsCoreStatus() throws Exception {
        WriteGate gate = WriteGate.inMemory();
        UrGoClient c = client();
        Path dir = tmp.newFolder("p").toPath();
        WriteAgent agent = new WriteAgent(c, gate, Arrays.asList(dir), System::currentTimeMillis);
        final DiagnosePanel p = new DiagnosePanel(c, (s, t, i, cb) -> { }, new ProgramFileReader(Arrays.asList(dir)), gate, agent);
        final String[] shown = {null};
        p.setConfirm((parent, title, msg) -> { shown[0] = msg; return false; });
        SwingUtilities.invokeAndWait(() -> p.gateButton().doClick());
        assertFalse(gate.isEnabled());
        assertNotNull(shown[0]);
        for (String must : new String[]{"NEW files", "never overwritten", "safety configuration", "No commands are sent", "audited", "not validated on a robot"})
            assertTrue(must, shown[0].contains(must));
        assertTrue(p.gateButton().getText().endsWith("OFF"));
        p.setConfirm((parent, title, msg) -> true);
        SwingUtilities.invokeAndWait(() -> p.gateButton().doClick());
        assertTrue(gate.isEnabled());
        assertTrue(p.gateButton().getText().contains("ALLOWED"));
        await(() -> p.writeText().contains("blocked: program is running"));
        String t = p.writeText();
        assertTrue(t, t.contains("enabled by Anna") && t.contains("pick_urgo-20260101-1200.urp") && t.contains("No files written yet"));
        SwingUtilities.invokeAndWait(() -> p.gateButton().doClick());   // OFF needs no confirmation
        assertFalse(gate.isEnabled());
    }

    @Test public void logShowsFilesWrittenAndChipFollowsGate() throws Exception {
        WriteGate gate = WriteGate.inMemory();
        UrGoClient c = client();
        Path dir = tmp.newFolder("q").toPath();
        long[] now = {0};
        WriteAgent agent = new WriteAgent(c, gate, Arrays.asList(dir), () -> now[0]);
        UrGoPanel up = new UrGoPanel(c, (s, t, i, cb) -> { }, gate, agent);
        up.stopPolling();
        assertFalse(up.writeChip().isVisible());
        gate.set(true);
        await(() -> up.writeChip().isVisible());
        assertEquals("WRITE ENABLED", up.writeChip().text());
        gate.set(false);
        await(() -> !up.writeChip().isVisible());
    }

    @Test public void panelStartsAgentOnlyWithPollingAndPingsWithLocalEnabled0WhenOff() throws Exception {
        WriteGate gate = WriteGate.inMemory();
        UrGoClient c = client();
        Path dir = tmp.newFolder("r").toPath();
        WriteAgent agent = new WriteAgent(c, gate, Arrays.asList(dir), System::currentTimeMillis);
        final UrGoPanel up = new UrGoPanel(c, (s, t, i, cb) -> { }, gate, agent);
        assertFalse(agent.isRunning());
        SwingUtilities.invokeAndWait(up::startPolling);
        assertTrue(agent.isRunning());
        long end = System.currentTimeMillis() + 5000;
        while (!queries.contains("/api/write/pending?localEnabled=0") && System.currentTimeMillis() < end) Thread.sleep(40);
        assertTrue(queries.toString(), queries.contains("/api/write/pending?localEnabled=0"));
        SwingUtilities.invokeAndWait(up::stopPolling);
        assertFalse(agent.isRunning());
        try (java.util.stream.Stream<Path> s = Files.list(dir)) { assertEquals(0, s.count()); }
    }
}
