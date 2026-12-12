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
    @Test public void errorsViewListsFindingsAndNeverClaimsToEditThePrograms() {
        String t = Views.errors(MiniJson.parse("{\"available\":true,\"note\":\"Static analysis\",\"findings\":[{\"severity\":\"error\",\"line\":5,\"message\":\"Infinite loop\",\"why\":\"hangs\",\"suggestion\":\"add sync()\",\"autoFixable\":true}]}"));
        assertTrue(t, t.contains("[error] line 5 - Infinite loop") && t.contains("Why:        hangs") && t.contains("(mechanical fix available)") && t.contains("never edits the program"));
        assertTrue(Views.errors(MiniJson.parse("{\"available\":true,\"note\":\"n\",\"findings\":[]}")).contains("No findings."));
    }
    @Test public void panelConstructsHeadlessWithoutTouchingTheNetwork() {
        UrGoPanel p = new UrGoPanel(new UrGoClient("http://127.0.0.1:9", ""), (title, initial, cb) -> cb.onText("x"));
        assertNotNull(p); p.stopPolling();
    }
}
