package com.urgo.ui;

import com.urgo.client.MiniJson;
import com.urgo.client.UrGoClient;

import java.awt.Color;

/**
 * Connection diagnosis for the Settings page: is the Core reachable, is the access token accepted, and what to do
 * next (pairing hint). {@link #of} is pure so it is unit-tested; {@link #check} does the two network calls.
 */
final class ConnectionStatus {
    final String core, token, hint;
    final Color coreColor, tokenColor;

    ConnectionStatus(String core, Color coreColor, String token, Color tokenColor, String hint) {
        this.core = core; this.coreColor = coreColor; this.token = token; this.tokenColor = tokenColor; this.hint = hint == null ? "" : hint;
    }

    /**
     * @param hello       result of GET /api/hello (unauthenticated), or null
     * @param helloError  error message of that call, or null
     * @param statusError error message of GET /api/status (authenticated), or null when it succeeded
     */
    static ConnectionStatus of(Object hello, String helloError, String statusError) {
        boolean coreAnswered = helloError == null || helloError.startsWith("UR GO Core");   // an HTTP error still means it is there
        if (!coreAnswered && (statusError == null || !statusError.startsWith("UR GO Core")))
            return new ConnectionStatus("Core unreachable", Theme.BAD, "Token: not checked", Theme.MUTED,
                "Check the Core URL, or use \"Find UR GO box on the network\".");
        String version = MiniJson.str(hello, "version", null);
        String core = "Core reachable" + (version == null ? "" : " (v" + version + ")");
        boolean authRequired = !Boolean.FALSE.equals(MiniJson.path(hello, "authRequired"));
        boolean pairing = Boolean.TRUE.equals(MiniJson.path(hello, "pairing"));
        boolean rejected = statusError != null && statusError.contains("401");
        if (statusError == null) {
            if (hello != null && !authRequired) return new ConnectionStatus(core, Theme.OK, "No token required", Theme.OK, pairing ? "Pairing is active on the box but not needed." : "");
            return new ConnectionStatus(core, Theme.OK, "Token OK", Theme.OK, "");
        }
        if (rejected) {
            String hint = pairing ? "A pairing code is shown on the box: tap \"Pair with box\" and enter it."
                : "Start pairing on the box (Summary > Pair), then tap \"Pair with box\".";
            return new ConnectionStatus(core, Theme.OK, "Token missing or rejected", Theme.BAD, hint);
        }
        return new ConnectionStatus(core, Theme.WARN, "Token: not checked", Theme.MUTED, statusError);
    }

    /** Runs the two calls. Blocking: call off the EDT. */
    static ConnectionStatus check(UrGoClient client) {
        Object hello = null; String helloErr = null, statusErr = null;
        try { hello = client.get("hello"); } catch (Exception e) { helloErr = msg(e); }
        try { client.status(); } catch (Exception e) { statusErr = msg(e); }
        return of(hello, helloErr, statusErr);
    }

    private static String msg(Exception e) { return e.getMessage() == null ? e.toString() : e.getMessage(); }
}
