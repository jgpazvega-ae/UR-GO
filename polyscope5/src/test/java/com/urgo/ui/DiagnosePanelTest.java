package com.urgo.ui;

import static org.junit.Assert.*;

import com.sun.net.httpserver.HttpServer;
import com.urgo.client.ProgramFileReader;
import com.urgo.client.UrGoClient;
import java.io.*;
import java.net.InetSocketAddress;
import java.nio.file.*;
import java.util.*;
import javax.swing.SwingUtilities;
import org.junit.*;
import org.junit.rules.TemporaryFolder;

public class DiagnosePanelTest {
    @Rule public TemporaryFolder tmp = new TemporaryFolder();
    private HttpServer server;
    private final List<String> paths = Collections.synchronizedList(new ArrayList<String>());

    static final String DIAG = "{\"id\":\"d_1\",\"overall\":\"partial\",\"steps\":[{\"id\":\"robot\",\"status\":\"ok\"},{\"id\":\"files\",\"status\":\"unavailable\"}],"
        + "\"summary\":{\"robotModel\":\"UR5e\",\"software\":\"5.18\",\"serial\":null,\"robotMode\":\"RUNNING\",\"safetyMode\":\"NORMAL\",\"programName\":\"pick.urp\",\"programContext\":\"name\",\"controllerMessages\":3,\"protectiveStops\":1,\"dataOrigin\":\"simulated\"},"
        + "\"findings\":[{\"severity\":\"warning\",\"title\":\"Protective stop\",\"detail\":\"One recent stop\"}],\"missing\":[\"Installation file\"]}";

    @Before public void start() throws IOException {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/api/", ex -> {
            String p = ex.getRequestURI().getPath(); paths.add(p);
            ByteArrayOutputStream bo = new ByteArrayOutputStream(); byte[] buf = new byte[8192]; int n; while ((n = ex.getRequestBody().read(buf)) > 0) bo.write(buf, 0, n);
            String out = "{}";
            if (p.equals("/api/diagnostic/run")) out = DIAG;
            else if (p.equals("/api/backup/files")) out = "{\"staged\":1,\"total\":1,\"bytes\":5,\"rejected\":[]}";
            else if (p.equals("/api/backup/create")) out = "{\"id\":\"b_20260101-101010_abcd\",\"createdAt\":\"2026-01-01T10:10:10Z\",\"label\":\"L\",\"fileCount\":4,\"bytes\":2048,\"missing\":[\"x not readable\"],\"verified\":true}";
            else if (p.equals("/api/backups")) out = "{\"backups\":[{\"id\":\"b_20260101-101010_abcd\",\"createdAt\":\"2026-01-01T10:10:10Z\",\"label\":\"L\",\"fileCount\":4,\"bytes\":2048,\"robotModel\":\"UR5e\"}]}";
            else if (p.endsWith("/verify")) out = "{\"ok\":false,\"checked\":4,\"problems\":[{\"path\":\"robot-files/pick.urp\",\"problem\":\"modified\"}]}";
            byte[] b = out.getBytes("UTF-8"); ex.sendResponseHeaders(200, b.length); ex.getResponseBody().write(b); ex.close();
        });
        server.start();
    }
    @After public void stop() { server.stop(0); }

    private DiagnosePanel panel(Path programs) {
        return new DiagnosePanel(new UrGoClient("http://127.0.0.1:" + server.getAddress().getPort(), ""), (s, t, i, cb) -> cb.onText("Label x"), new ProgramFileReader(Arrays.asList(programs)));
    }
    private static void await(java.util.concurrent.Callable<Boolean> c) throws Exception {
        long end = System.currentTimeMillis() + 10000; final boolean[] ok = {false};
        while (System.currentTimeMillis() < end) {
            SwingUtilities.invokeAndWait(() -> { try { ok[0] = c.call(); } catch (Exception e) { throw new RuntimeException(e); } });
            if (ok[0]) return; Thread.sleep(40);
        }
        fail("condition not reached");
    }

    @Test public void diagnoseRunsThreeStepsUploadsFilesAndShowsSummaryWithMissing() throws Exception {
        Path dir = tmp.newFolder("programs").toPath();
        Files.write(dir.resolve("pick.urp"), "hello".getBytes());
        final DiagnosePanel p = panel(dir);
        SwingUtilities.invokeAndWait(p::diagnose);
        await(() -> !p.isBusy());
        SwingUtilities.invokeAndWait(() -> {
            assertEquals(DiagnosePanel.State.WARN, p.stepState(0));
            assertEquals(DiagnosePanel.State.OK, p.stepState(1));
            assertTrue(p.stepDetail(1), p.stepDetail(1).startsWith("Read 1 file"));
            assertEquals(DiagnosePanel.State.WARN, p.stepState(2));
            String t = p.summaryText();
            assertTrue(t, t.contains("UR5e") && t.contains("Protective stop") && t.contains("Installation file") && t.contains("SIMULATED DATA"));
        });
        assertEquals(Arrays.asList("/api/diagnostic/run", "/api/backup/files"), paths);
        assertEquals("pick.urp untouched", "hello", new String(Files.readAllBytes(dir.resolve("pick.urp"))));
    }

    @Test public void missingProgramFolderIsReportedNotFatalAndNoUploadHappens() throws Exception {
        final DiagnosePanel p = panel(tmp.getRoot().toPath().resolve("nope"));
        SwingUtilities.invokeAndWait(p::diagnose);
        await(() -> !p.isBusy());
        SwingUtilities.invokeAndWait(() -> { assertEquals(DiagnosePanel.State.WARN, p.stepState(1)); assertTrue(p.summaryText().contains("no program folder found")); });
        assertEquals(Arrays.asList("/api/diagnostic/run"), paths);
    }

    @Test public void unreachableCoreMarksStepOneFailedAndReEnablesTheButton() throws Exception {
        DiagnosePanel p = new DiagnosePanel(new UrGoClient("http://127.0.0.1:9", ""), (s, t, i, cb) -> { }, new ProgramFileReader(new ArrayList<Path>()));
        SwingUtilities.invokeAndWait(p::diagnose);
        await(() -> !p.isBusy());
        SwingUtilities.invokeAndWait(() -> { assertEquals(DiagnosePanel.State.BAD, p.stepState(0)); assertTrue(p.diagnoseButton().isEnabled()); });
    }

    @Test public void backupStagesFilesWhenNoneWereCopiedThenShowsIdCountVerifiedAndHint() throws Exception {
        Path dir = tmp.newFolder("p2").toPath();
        Files.write(dir.resolve("a.script"), "x".getBytes());
        final DiagnosePanel p = panel(dir);
        SwingUtilities.invokeAndWait(p::backup);
        await(() -> !p.isBusy() && p.backupText().contains("b_2026"));
        SwingUtilities.invokeAndWait(() -> {
            String t = p.backupText();
            assertTrue(t, t.contains("b_20260101-101010_abcd") && t.contains("4 (2 KB)") && t.contains("yes - every file") && t.contains("x not readable"));
            assertTrue(t, t.contains(DiagnosePanel.WORK_COPY_HINT));
        });
        assertEquals("/api/backup/files", paths.get(0)); assertEquals("/api/backup/create", paths.get(1));
        await(() -> p.backupRows().size() == 1);
    }

    @Test public void backupListHasAVerifyButtonPerRowAndShowsProblems() throws Exception {
        final DiagnosePanel p = panel(tmp.getRoot().toPath());
        SwingUtilities.invokeAndWait(p::loadBackups);
        await(() -> p.backupRows().size() == 1);
        final DiagnosePanel.BackupRow row = p.backupRows().get(0);
        SwingUtilities.invokeAndWait(() -> row.verify.doClick());
        await(() -> row.resultText().startsWith("Verified: NO"));
        assertTrue(row.resultText(), row.resultText().contains("robot-files/pick.urp modified"));
    }

    @Test public void noteIsPermanentAndTheLabelButtonUsesTheKeyboardAbstractionWithAButtonSource() throws Exception {
        final List<javax.swing.JComponent> src = new ArrayList<javax.swing.JComponent>();
        final DiagnosePanel p = new DiagnosePanel(new UrGoClient("http://127.0.0.1:9", ""), (s, t, i, cb) -> { src.add(s); cb.onText("My label"); }, new ProgramFileReader(new ArrayList<Path>()));
        List<javax.swing.JButton> bs = new ArrayList<javax.swing.JButton>(); collect(p, bs);
        for (javax.swing.JButton b : bs) if (b.getText().startsWith("Label")) b.doClick();
        assertEquals(1, src.size()); assertTrue(src.get(0) instanceof javax.swing.JButton);
        boolean found = false; List<java.awt.Component> all = new ArrayList<java.awt.Component>(); all(p, all);
        for (java.awt.Component c : all) if (c instanceof javax.swing.text.JTextComponent && ((javax.swing.text.JTextComponent) c).getText().equals(DiagnosePanel.READ_ONLY_NOTE)) found = true;
        assertTrue(found);
        boolean label = false; for (javax.swing.JButton b : bs) if (b.getText().equals("Label: My label")) label = true;
        assertTrue(label);
    }

    @Test public void diagnoseTabExistsAfterStatusInThePanel() {
        UrGoPanel up = new UrGoPanel(new UrGoClient("http://127.0.0.1:9", ""), (s, t, i, cb) -> { });
        up.stopPolling();
        List<java.awt.Component> all = new ArrayList<java.awt.Component>(); all(up, all);
        List<String> navs = new ArrayList<String>();
        for (java.awt.Component c : all) if (c instanceof javax.swing.JToggleButton) navs.add(((javax.swing.JToggleButton) c).getText());
        assertEquals("Status", navs.get(1)); assertEquals("Diagnose", navs.get(2));
    }

    private static void collect(java.awt.Component c, List<javax.swing.JButton> out) {
        if (c instanceof javax.swing.JButton) out.add((javax.swing.JButton) c);
        if (c instanceof java.awt.Container) for (java.awt.Component k : ((java.awt.Container) c).getComponents()) collect(k, out);
    }
    private static void all(java.awt.Component c, List<java.awt.Component> out) {
        out.add(c); if (c instanceof java.awt.Container) for (java.awt.Component k : ((java.awt.Container) c).getComponents()) all(k, out);
    }
}
