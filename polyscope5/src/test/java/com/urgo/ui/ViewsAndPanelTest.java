package com.urgo.ui;

import static org.junit.Assert.*;

import com.urgo.client.MiniJson;
import com.urgo.client.UrGoClient;
import org.junit.Test;

public class ViewsAndPanelTest {
    private static final String CTX = "{\"dataOrigin\":\"simulated\",\"connection\":{\"host\":\"10.0.0.2\",\"rtde\":{\"state\":\"connected\"},\"dashboard\":{\"state\":\"connected\"}},"
        + "\"robot\":{\"robotModel\":{\"label\":\"Robot model\",\"value\":\"UR5e\",\"provenance\":\"verified_robot\"},\"serial\":{\"label\":\"Serial number\",\"value\":null,\"provenance\":\"unavailable\",\"note\":\"Command not supported\"}},"
        + "\"application\":{},\"program\":{\"levelLabel\":\"Program name only\",\"caveat\":\"Only the name is known\"},\"missing\":[\"Installation information\"]}";

    @Test public void statusViewShowsFactsProvenanceUnavailableAndSimulatedBanner() {
        String t = Views.status(MiniJson.parse(CTX));
        assertTrue(t.startsWith("*** SIMULATED DATA"));
        assertTrue(t, t.contains("Robot model: UR5e  [verified_robot]"));
        assertTrue(t, t.contains("Serial number: unavailable  (Command not supported)"));
        assertTrue(t.contains("Program name only")); assertTrue(t.contains("- Installation information"));
    }
    @Test public void headerShowsAiRobotAndOrigin() {
        String h = Views.header(MiniJson.parse("{\"ai\":{\"reachable\":true,\"model\":\"qwen3:8b\"},\"robot\":{\"model\":\"UR5e\",\"robotMode\":\"RUNNING\",\"safetyMode\":\"NORMAL\",\"dataOrigin\":\"simulated\",\"connection\":{\"rtde\":{\"state\":\"connected\"}}},\"program\":{\"label\":\"Full program available\"}}"));
        assertTrue(h, h.contains("AI: qwen3:8b") && h.contains("Robot: UR5e") && h.contains("RUNNING / NORMAL") && h.contains("SIMULATED DATA") && h.contains("READ-ONLY"));
        String off = Views.header(MiniJson.parse("{\"ai\":{\"reachable\":false},\"robot\":{\"connection\":{\"rtde\":{\"state\":\"error\"}}},\"program\":{\"label\":\"Program unavailable\"}}"));
        assertTrue(off, off.contains("AI: OFFLINE") && off.contains("Robot: error"));
    }
    @Test public void programViewShowsAllSixRecommendationFieldsAndCompletenessWarning() {
        String t = Views.program(MiniJson.parse("{\"contextLabel\":\"Partial program available\",\"completenessWarning\":\"PARTIAL only\",\"summary\":{\"motionStatements\":3},\"recommendations\":[{\"severity\":\"suggestion\",\"title\":\"T\",\"currentCondition\":\"c\",\"proposedImprovement\":\"p\",\"technicalExplanation\":\"e\",\"expectedBenefit\":\"b\",\"risks\":\"r\",\"requiredValidation\":\"v\"}],\"advisoryNotice\":\"Advisory\"}"));
        for (String k : new String[]{"WARNING: PARTIAL only", "Current:", "Proposal:", "Why:", "Benefit:", "Risks:", "Validate:", "Advisory", "motionStatements=3"}) assertTrue(k + " in\n" + t, t.contains(k));
    }
    @Test public void installationAndProtectiveStopViews() {
        String i = Views.installation(MiniJson.parse("{\"disclaimer\":\"D\",\"findings\":[{\"severity\":\"verify\",\"title\":\"X\",\"detail\":\"should be verified\",\"requiresPhysicalVerification\":true}],\"missingInputs\":[\"Mounting\"]}"));
        assertTrue(i.contains("physical verification required") && i.contains("- Mounting"));
        assertEquals("REPORT", Views.protectiveStop(MiniJson.parse("{\"text\":\"REPORT\"}")));
        assertEquals("No protective stop recorded.", Views.protectiveStop(MiniJson.parse("{\"report\":null,\"message\":\"No protective stop recorded.\"}")));
    }
    @Test public void panelConstructsHeadlessWithoutTouchingTheNetwork() {
        UrGoPanel p = new UrGoPanel(new UrGoClient("http://127.0.0.1:9", ""), (source, title, initial, cb) -> cb.onText("x"));
        assertNotNull(p); p.stopPolling();
    }

    private static void collect(java.awt.Component c, java.util.List<javax.swing.JButton> out) {
        if (c instanceof javax.swing.JButton) out.add((javax.swing.JButton) c);
        if (c instanceof java.awt.Container) for (java.awt.Component k : ((java.awt.Container) c).getComponents()) collect(k, out);
    }

    /** The URCap keyboard API only accepts JTextField, JLabel or JButton: every text request must name one of those as its source. */
    @Test public void textRequestsNameAComponentTheUrcapKeyboardAcceptsAndDeliverTheText() {
        final java.util.List<String> titles = new java.util.ArrayList<String>();
        final java.util.List<javax.swing.JComponent> sources = new java.util.ArrayList<javax.swing.JComponent>();
        UrGoPanel p = new UrGoPanel(new UrGoClient("http://127.0.0.1:9", ""), (source, title, initial, cb) -> { sources.add(source); titles.add(title); cb.onText("http://10.1.1.1:8765"); });
        java.util.List<javax.swing.JButton> buttons = new java.util.ArrayList<javax.swing.JButton>(); collect(p, buttons);
        int clicked = 0;
        for (javax.swing.JButton b : buttons) {
            String t = b.getText();
            if (t.startsWith("Type") || t.startsWith("Core URL") || t.startsWith("Access token")) { b.doClick(); clicked++; }
        }
        p.stopPolling();
        assertEquals("the type, URL and token buttons", 3, clicked);
        assertEquals(3, sources.size());
        for (javax.swing.JComponent c : sources) assertTrue("keyboard source must be JButton/JLabel/JTextField: " + c, c instanceof javax.swing.JButton || c instanceof javax.swing.JLabel || c instanceof javax.swing.JTextField);
        assertTrue(titles.contains("Ask UR GO"));
    }

    @Test public void aiSetupPanelShowsCatalogProgressAndDisablesButtonsWhileDownloading() {
        AiSetupPanel p = new AiSetupPanel(new UrGoClient("http://127.0.0.1:9", ""));
        p.show(com.urgo.client.MiniJson.parse("{\"models\":[{\"name\":\"qwen3:4b\",\"label\":\"Qwen3 4B\",\"approxDownloadGB\":2.5}],\"pull\":{\"state\":\"idle\",\"message\":\"No download in progress.\"}}"));
        java.util.List<javax.swing.JButton> bs = new java.util.ArrayList<javax.swing.JButton>(); collect(p, bs);
        int dl = 0; for (javax.swing.JButton b : bs) if (b.getText().startsWith("Download: Qwen3 4B")) { dl++; assertTrue(b.isEnabled()); }
        assertEquals(1, dl);
        p.show(com.urgo.client.MiniJson.parse("{\"state\":\"pulling\",\"model\":\"qwen3:4b\",\"message\":\"pulling abc\",\"percent\":42}"));
        for (javax.swing.JButton b : bs) if (b.getText().startsWith("Download:")) assertFalse(b.isEnabled());
        p.stop();
    }

    // ---------------- structured report rendering ----------------
    private static ReportModel.Section section(java.util.List<ReportModel.Section> ss, String title) {
        for (ReportModel.Section s : ss) if (title.equals(s.title)) return s;
        throw new AssertionError("no section " + title + " in " + ss);
    }
    private static ReportModel.Entry entry(ReportModel.Section s, String key) {
        for (ReportModel.Entry e : s.entries) if (key.equals(e.key) || key.equals(e.value)) return e;
        throw new AssertionError("no entry " + key + " in " + s);
    }

    @Test public void statusTextParsesIntoBannerSectionsRowsWithProvenanceAndBullets() {
        java.util.List<ReportModel.Section> ss = ReportModel.parse(Views.status(MiniJson.parse(CTX)));
        assertTrue(ReportModel.structured(ss));
        assertTrue(ss.get(0).isBanner());
        assertEquals("SIMULATED DATA - not a physical robot", ss.get(0).subtitle);
        ReportModel.Entry conn = entry(ss.get(1), "Connection");
        assertEquals(ReportModel.Kind.ROW, conn.kind);
        assertTrue(conn.value.startsWith("RTDE connected"));
        ReportModel.Section robot = section(ss, "Robot");
        ReportModel.Entry model = entry(robot, "Robot model");
        assertEquals("UR5e", model.value); assertEquals("verified_robot", model.tag); assertNull(model.note);
        ReportModel.Entry serial = entry(robot, "Serial number");
        assertEquals("unavailable", serial.value); assertEquals("Command not supported", serial.note); assertNull(serial.tag);
        assertEquals(ReportModel.Kind.TEXT, entry(section(ss, "Program context"), "Program name only").kind);
        assertEquals(ReportModel.Kind.BULLET, entry(section(ss, "Missing information"), "Installation information").kind);
    }

    @Test public void valueContainingBracketsKeepsOnlyTheTrailingProvenanceTag() {
        ReportModel.Entry e = ReportModel.parse("== Robot ==\n - Software: URSoftware 5.18 [UR GO MOCK - SIMULATED]  [verified_robot]\n").get(0).entries.get(0);
        assertEquals("Software", e.key); assertEquals("URSoftware 5.18 [UR GO MOCK - SIMULATED]", e.value); assertEquals("verified_robot", e.tag);
    }

    @Test public void programTextParsesWarningSummaryCountersAndRecommendationItems() {
        String t = Views.program(MiniJson.parse("{\"contextLabel\":\"Partial program available\",\"completenessWarning\":\"PARTIAL only\",\"summary\":{\"motionStatements\":3,\"loops\":1},\"recommendations\":[{\"severity\":\"suggestion\",\"title\":\"Blend moves\",\"currentCondition\":\"c\",\"proposedImprovement\":\"p\",\"technicalExplanation\":\"e\",\"expectedBenefit\":\"b\",\"risks\":\"r\",\"requiredValidation\":\"v\"}],\"advisoryNotice\":\"Advisory\"}"));
        java.util.List<ReportModel.Section> ss = ReportModel.parse(t);
        assertEquals("Partial program available", entry(ss.get(0), "Context").value);
        assertTrue(ss.get(1).isBanner()); assertEquals("PARTIAL only", ss.get(1).subtitle);
        ReportModel.Section sum = section(ss, "Summary");
        assertEquals("3", entry(sum, "motionStatements").value); assertEquals("1", entry(sum, "loops").value);
        ReportModel.Entry rec = null;
        for (ReportModel.Section s : ss) for (ReportModel.Entry e : s.entries) if (e.kind == ReportModel.Kind.ITEM) rec = e;
        assertNotNull(rec);
        assertEquals("1", rec.key); assertEquals("Blend moves", rec.value); assertEquals("suggestion", rec.tag);
        java.util.List<String> keys = new java.util.ArrayList<String>();
        for (ReportModel.Entry c : rec.children) { assertEquals(ReportModel.Kind.ROW, c.kind); keys.add(c.key); }
        assertEquals(java.util.Arrays.asList("Current", "Proposal", "Why", "Benefit", "Risks", "Validate"), keys);
        assertEquals("v", rec.children.get(5).value);
    }

    @Test public void installationFindingsBecomeTaggedItemsWithDetails() {
        java.util.List<ReportModel.Section> ss = ReportModel.parse(Views.installation(MiniJson.parse("{\"disclaimer\":\"D\",\"findings\":[{\"severity\":\"verify\",\"title\":\"X\",\"detail\":\"should be verified\",\"requiresPhysicalVerification\":true}],\"missingInputs\":[\"Mounting\"]}")));
        ReportModel.Entry f = section(ss, "Findings").entries.get(0);
        assertEquals(ReportModel.Kind.ITEM, f.kind); assertEquals("verify", f.tag); assertEquals("X", f.value);
        assertEquals("should be verified", f.children.get(0).value);
        assertEquals("physical verification required", f.children.get(1).value);
        assertEquals(ReportModel.Kind.BULLET, entry(section(ss, "Missing inputs"), "Mounting").kind);
    }

    @Test public void protectiveStopTextParsesCapsHeadersCausesAndConfidence() {
        String t = "PROTECTIVE STOP DETECTED  [SIMULATED DATA]\nEvent e1 at 2026-01-01T00:00:00Z\n\nCONFIRMED FACTS (recorded):\n - Program loaded on the controller (Dashboard): demo.urp.\n\n"
            + "POTENTIAL CAUSES (supported by data, not proven):\n 1. Unexpected external force  [measured]\n      evidence: TCP force rose to 48 N.\n\nCONFIDENCE: MEDIUM - one signal\n\nHISTORY:\n - No earlier protective stop recorded: no historical comparison possible.\n";
        java.util.List<ReportModel.Section> ss = ReportModel.parse(t);
        assertTrue(ss.get(0).isBanner()); assertEquals("Protective stop detected  [SIMULATED DATA]", ss.get(0).subtitle);
        ReportModel.Section facts = section(ss, "Confirmed facts");
        assertEquals("recorded", facts.subtitle);
        assertEquals("demo.urp.", entry(facts, "Program loaded on the controller (Dashboard)").value);
        ReportModel.Entry cause = section(ss, "Potential causes").entries.get(0);
        assertEquals(ReportModel.Kind.ITEM, cause.kind); assertEquals("Unexpected external force", cause.value); assertEquals("measured", cause.tag);
        assertEquals("evidence", cause.children.get(0).key);
        boolean conf = false;
        for (ReportModel.Section s : ss) if (s.title == null && !s.isBanner() && !s.entries.isEmpty() && "CONFIDENCE".equals(s.entries.get(0).key)) conf = s.entries.size() == 1;
        assertTrue("CONFIDENCE stands alone", conf);
        assertEquals(ReportModel.Kind.BULLET, section(ss, "History").entries.get(0).kind);
    }

    @Test public void unstructuredTextIsNotTreatedAsStructured() {
        assertFalse(ReportModel.structured(ReportModel.parse("No protective stop recorded.")));
        assertFalse(ReportModel.structured(ReportModel.parse("line one\nline two\nline three")));
        assertTrue(ReportModel.parse("").isEmpty());
    }

    @Test public void reportPanelShowsTimestampCardsAndMonospaceFallback() {
        ReportPanel p = new ReportPanel("Status", "sub", null);
        p.showText(Views.status(MiniJson.parse(CTX)));
        assertTrue(p.updatedText(), p.updatedText().startsWith("Updated "));
        java.util.List<java.awt.Component> all = new java.util.ArrayList<java.awt.Component>(); all(p, all);
        int cards = 0, mono = 0;
        for (java.awt.Component c : all) { if (c instanceof Theme.Card) cards++; if (c instanceof javax.swing.JTextArea && ((javax.swing.JTextArea) c).getFont().getFamily().equals(Theme.MONO.getFamily())) mono++; }
        assertTrue("cards: " + cards, cards >= 4);
        assertEquals(0, mono);
        p.showText("free text a\nfree text b\nfree text c");
        all.clear(); all(p, all); mono = 0;
        for (java.awt.Component c : all) if (c instanceof javax.swing.JTextArea && ((javax.swing.JTextArea) c).getFont().equals(Theme.MONO)) mono++;
        assertEquals(1, mono);
        p.showError("boom");
        assertTrue(p.updatedText().startsWith("Update failed"));
    }

    private static void all(java.awt.Component c, java.util.List<java.awt.Component> out) {
        out.add(c);
        if (c instanceof java.awt.Container) for (java.awt.Component k : ((java.awt.Container) c).getComponents()) all(k, out);
    }

    // ---------------- settings connection line ----------------
    @Test public void connectionStatusExplainsReachabilityTokenAndPairing() {
        ConnectionStatus down = ConnectionStatus.of(null, "Cannot reach UR GO at http://x (refused)", "Cannot reach UR GO at http://x (refused)");
        assertEquals("Core unreachable", down.core); assertEquals(Theme.BAD, down.coreColor);
        ConnectionStatus open = ConnectionStatus.of(MiniJson.parse("{\"version\":\"0.1.0\",\"authRequired\":false,\"pairing\":false}"), null, null);
        assertEquals("Core reachable (v0.1.0)", open.core); assertEquals("No token required", open.token);
        ConnectionStatus ok = ConnectionStatus.of(MiniJson.parse("{\"authRequired\":true}"), null, null);
        assertEquals("Token OK", ok.token); assertEquals("", ok.hint);
        ConnectionStatus bad = ConnectionStatus.of(MiniJson.parse("{\"authRequired\":true,\"pairing\":true}"), null, "UR GO Core rejected the access token (401). Check the token in Settings.");
        assertEquals(Theme.BAD, bad.tokenColor); assertTrue(bad.hint, bad.hint.contains("Pair with box"));
        ConnectionStatus noPair = ConnectionStatus.of(MiniJson.parse("{\"authRequired\":true,\"pairing\":false}"), null, "UR GO Core rejected the access token (401).");
        assertTrue(noPair.hint, noPair.hint.startsWith("Start pairing on the box"));
        ConnectionStatus oldCore = ConnectionStatus.of(null, "UR GO Core error 404: not found", null);
        assertEquals("Core reachable", oldCore.core); assertEquals("Token OK", oldCore.token);
    }

    // ---------------- chat bubbles ----------------
    private static com.sun.net.httpserver.HttpServer chatServer(final String ndjson) throws Exception {
        com.sun.net.httpserver.HttpServer s = com.sun.net.httpserver.HttpServer.create(new java.net.InetSocketAddress("127.0.0.1", 0), 0);
        s.createContext("/api/chat", new com.sun.net.httpserver.HttpHandler() {
            public void handle(com.sun.net.httpserver.HttpExchange ex) throws java.io.IOException {
                byte[] b = ndjson.getBytes("UTF-8");
                ex.getResponseHeaders().add("Content-Type", "application/x-ndjson");
                ex.sendResponseHeaders(200, b.length);
                ex.getResponseBody().write(b); ex.close();
            }
        });
        s.start();
        return s;
    }

    private static void waitFor(final UrGoPanel p, final java.util.concurrent.Callable<Boolean> cond) throws Exception {
        long end = System.currentTimeMillis() + 10000;
        final boolean[] ok = {false};
        while (System.currentTimeMillis() < end) {
            javax.swing.SwingUtilities.invokeAndWait(new Runnable() { public void run() { try { ok[0] = cond.call(); } catch (Exception e) { throw new RuntimeException(e); } } });
            if (ok[0]) return;
            Thread.sleep(50);
        }
        fail("condition not reached");
    }

    @Test public void chatStreamsTokensIntoAnAssistantBubbleWithSourcesBelow() throws Exception {
        com.sun.net.httpserver.HttpServer s = chatServer("{\"type\":\"token\",\"text\":\"Hello \"}\n{\"type\":\"token\",\"text\":\"world\"}\n"
            + "{\"type\":\"sources\",\"citations\":[{\"tag\":\"1\",\"source\":\"UR5e manual\",\"section\":\"Payload\"}]}\n{\"type\":\"done\",\"footer\":\"Advisory only\"}\n");
        try {
            final UrGoPanel p = new UrGoPanel(new UrGoClient("http://127.0.0.1:" + s.getAddress().getPort(), ""), (source, title, initial, cb) -> cb.onText("x"));
            final ChatView chat = p.chatView();
            assertEquals("welcome bubble", 1, chat.bubbleCount());
            javax.swing.SwingUtilities.invokeAndWait(new Runnable() { public void run() { p.ask("hi"); assertTrue(chat.last().isThinking()); } });
            waitFor(p, () -> chat.last().footText().contains("Advisory only") && !chat.last().isThinking());
            javax.swing.SwingUtilities.invokeAndWait(new Runnable() { public void run() {
                assertEquals(3, chat.bubbleCount());
                ChatView.Bubble a = chat.last();
                assertEquals(ChatView.Kind.ASSISTANT, a.kind);
                assertEquals("Hello world", a.text());
                assertTrue(a.footText(), a.footText().contains("Sources: [1] UR5e manual > Payload"));
            } });
            p.stopPolling();
        } finally { s.stop(0); }
    }

    @Test public void chatErrorReplacesTheEmptyAnswerWithARedBubble() throws Exception {
        com.sun.net.httpserver.HttpServer s = chatServer("{\"type\":\"error\",\"message\":\"Ollama unreachable\"}\n");
        try {
            final UrGoPanel p = new UrGoPanel(new UrGoClient("http://127.0.0.1:" + s.getAddress().getPort(), ""), (source, title, initial, cb) -> cb.onText("x"));
            final ChatView chat = p.chatView();
            javax.swing.SwingUtilities.invokeAndWait(new Runnable() { public void run() { p.ask("hi"); } });
            waitFor(p, () -> chat.last().kind == ChatView.Kind.ERROR);
            Thread.sleep(200);
            javax.swing.SwingUtilities.invokeAndWait(new Runnable() { public void run() {
                assertEquals("welcome, question, error", 3, chat.bubbleCount());
                assertEquals("Ollama unreachable", chat.last().text());
            } });
            p.stopPolling();
        } finally { s.stop(0); }
    }
}
