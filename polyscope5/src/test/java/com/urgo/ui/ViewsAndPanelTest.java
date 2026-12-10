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
}
