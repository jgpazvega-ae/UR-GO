package com.urgo.ui;

import com.urgo.client.MiniJson;

import java.util.List;
import java.util.Map;

/** Turns Core JSON into pendant-friendly plain text. Pure functions: unit-tested without a display. */
public final class Views {
    private Views() {}

    private static String valueOf(Object fact) {
        Object v = MiniJson.path(fact, "value");
        if (v == null) return "unavailable";
        if (v instanceof List || v instanceof Map) return MiniJson.stringify(v);
        return MiniJson.str(fact, "value", "unavailable");
    }

    private static void facts(StringBuilder b, String title, Map<String, Object> group) {
        b.append("== ").append(title).append(" ==\n");
        for (Map.Entry<String, Object> e : group.entrySet()) {
            Object f = e.getValue();
            String prov = MiniJson.str(f, "provenance", "?");
            b.append(" - ").append(MiniJson.str(f, "label", e.getKey())).append(": ").append(valueOf(f));
            if (MiniJson.path(f, "value") != null) b.append("  [").append(prov).append("]");
            else if (MiniJson.path(f, "note") != null) b.append("  (").append(MiniJson.str(f, "note", "")).append(")");
            b.append('\n');
        }
    }

    public static String banner(Object ctx) {
        return "simulated".equals(MiniJson.str(ctx, "dataOrigin", "")) ? "*** SIMULATED DATA - not a physical robot ***\n" : "";
    }

    public static String status(Object ctx) {
        StringBuilder b = new StringBuilder(banner(ctx));
        b.append("Connection: RTDE ").append(MiniJson.str(ctx, "connection.rtde.state", "?"))
         .append(" | Dashboard ").append(MiniJson.str(ctx, "connection.dashboard.state", "?"))
         .append(" | host ").append(MiniJson.str(ctx, "connection.host", "?")).append("\n\n");
        facts(b, "Robot", MiniJson.map(ctx, "robot"));
        facts(b, "Application", MiniJson.map(ctx, "application"));
        b.append("\n== Program context ==\n ").append(MiniJson.str(ctx, "program.levelLabel", "?")).append("\n ").append(MiniJson.str(ctx, "program.caveat", "")).append('\n');
        b.append("\n== Missing information ==\n");
        for (Object m : MiniJson.list(ctx, "missing")) b.append(" - ").append(m).append('\n');
        return b.toString();
    }

    public static String live(Object ctx) {
        StringBuilder b = new StringBuilder(banner(ctx));
        facts(b, "Motion", MiniJson.map(ctx, "motion"));
        return b.toString();
    }

    public static String program(Object rep) {
        StringBuilder b = new StringBuilder();
        b.append("Context: ").append(MiniJson.str(rep, "contextLabel", "?")).append('\n');
        String w = MiniJson.str(rep, "completenessWarning", null);
        if (w != null) b.append("WARNING: ").append(w).append('\n');
        b.append("\nSummary: ");
        for (Map.Entry<String, Object> e : MiniJson.map(rep, "summary").entrySet()) b.append(e.getKey()).append('=').append(MiniJson.str(e.getValue() == null ? null : MiniJson.map(rep, "summary"), e.getKey(), "?")).append("  ");
        b.append("\n\n");
        List<Object> recs = MiniJson.list(rep, "recommendations");
        if (recs.isEmpty()) b.append("No recommendations for the available program information.\n");
        int n = 1;
        for (Object r : recs) {
            b.append(n++).append(". [").append(MiniJson.str(r, "severity", "")).append("] ").append(MiniJson.str(r, "title", "")).append('\n');
            b.append("   Current:    ").append(MiniJson.str(r, "currentCondition", "")).append('\n');
            b.append("   Proposal:   ").append(MiniJson.str(r, "proposedImprovement", "")).append('\n');
            b.append("   Why:        ").append(MiniJson.str(r, "technicalExplanation", "")).append('\n');
            b.append("   Benefit:    ").append(MiniJson.str(r, "expectedBenefit", "")).append('\n');
            b.append("   Risks:      ").append(MiniJson.str(r, "risks", "")).append('\n');
            b.append("   Validate:   ").append(MiniJson.str(r, "requiredValidation", "")).append("\n\n");
        }
        b.append(MiniJson.str(rep, "advisoryNotice", "")).append('\n');
        return b.toString();
    }

    /** Static-analysis findings for the imported program (GET program/errors). Read-only; fixes are proposed and approved in the Core UI. */
    public static String errors(Object rep) {
        StringBuilder b = new StringBuilder(MiniJson.str(rep, "note", "")).append("\n\n");
        List<Object> fs = MiniJson.list(rep, "findings");
        if (fs.isEmpty()) b.append(Boolean.TRUE.equals(MiniJson.path(rep, "available")) ? "No findings.\n" : "");
        int n = 1;
        for (Object f : fs) {
            b.append(n++).append(". [").append(MiniJson.str(f, "severity", "")).append("] line ").append(MiniJson.str(f, "line", "?")).append(" - ").append(MiniJson.str(f, "message", "")).append('\n')
             .append("   Why:        ").append(MiniJson.str(f, "why", "")).append('\n')
             .append("   Suggestion: ").append(MiniJson.str(f, "suggestion", "")).append(Boolean.TRUE.equals(MiniJson.path(f, "autoFixable")) ? "  (mechanical fix available)" : "").append("\n\n");
        }
        b.append("UR GO never edits the program on the controller. Fix proposals need your approval in the UR GO web interface (Optimization), and you load the result yourself.\n");
        return b.toString();
    }

    public static String installation(Object rep) {
        StringBuilder b = new StringBuilder(MiniJson.str(rep, "disclaimer", "")).append("\n\n== Findings ==\n");
        for (Object f : MiniJson.list(rep, "findings")) {
            b.append(" - [").append(MiniJson.str(f, "severity", "")).append("] ").append(MiniJson.str(f, "title", "")).append('\n')
             .append("     ").append(MiniJson.str(f, "detail", "")).append('\n');
            if (Boolean.TRUE.equals(MiniJson.path(f, "requiresPhysicalVerification"))) b.append("     -> physical verification required\n");
        }
        b.append("\n== Missing inputs ==\n");
        for (Object m : MiniJson.list(rep, "missingInputs")) b.append(" - ").append(m).append('\n');
        return b.toString();
    }

    public static String protectiveStop(Object rep) {
        String text = MiniJson.str(rep, "text", null);
        return text != null ? text : MiniJson.str(rep, "message", "No protective stop recorded.");
    }

    /** Header chips: AI / robot / mode / program context / origin. */
    public static String header(Object st) {
        StringBuilder b = new StringBuilder();
        boolean aiUp = Boolean.TRUE.equals(MiniJson.path(st, "ai.reachable"));
        b.append("AI: ").append(aiUp ? MiniJson.str(st, "ai.model", "no model") : "OFFLINE");
        b.append("  |  Robot: ").append("connected".equals(MiniJson.str(st, "robot.connection.rtde.state", "")) ? MiniJson.str(st, "robot.model", "connected") : MiniJson.str(st, "robot.connection.rtde.state", "?"));
        String rm = MiniJson.str(st, "robot.robotMode", null);
        if (rm != null) b.append("  |  ").append(rm).append(" / ").append(MiniJson.str(st, "robot.safetyMode", "?"));
        b.append("  |  ").append(MiniJson.str(st, "program.label", "?"));
        if ("simulated".equals(MiniJson.str(st, "robot.dataOrigin", ""))) b.append("  |  SIMULATED DATA");
        b.append("  |  READ-ONLY");
        return b.toString();
    }
}
