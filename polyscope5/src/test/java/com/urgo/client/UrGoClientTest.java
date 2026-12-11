package com.urgo.client;

import static org.junit.Assert.*;

import com.sun.net.httpserver.HttpServer;
import java.io.*;
import java.net.InetSocketAddress;
import java.util.*;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.*;

public class UrGoClientTest {
    private HttpServer server;
    private String base;
    private final AtomicReference<String> lastAuth = new AtomicReference<String>();
    private final AtomicReference<String> lastBody = new AtomicReference<String>();

    @Before public void start() throws IOException {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/api/status", ex -> { lastAuth.set(ex.getRequestHeaders().getFirst("Authorization")); byte[] b = "{\"ai\":{\"reachable\":true,\"model\":\"qwen3:8b\"},\"robot\":{\"model\":\"UR5e\"}}".getBytes("UTF-8"); ex.getResponseHeaders().add("content-type", "application/json"); ex.sendResponseHeaders(200, b.length); ex.getResponseBody().write(b); ex.close(); });
        server.createContext("/api/denied", ex -> { byte[] b = "{\"error\":\"unauthorized\"}".getBytes(); ex.sendResponseHeaders(401, b.length); ex.getResponseBody().write(b); ex.close(); });
        server.createContext("/api/boom", ex -> { byte[] b = "{\"error\":\"bad thing\"}".getBytes(); ex.sendResponseHeaders(400, b.length); ex.getResponseBody().write(b); ex.close(); });
        server.createContext("/api/chat", ex -> {
            ByteArrayOutputStream bo = new ByteArrayOutputStream(); byte[] buf = new byte[512]; int n; while ((n = ex.getRequestBody().read(buf)) > 0) bo.write(buf, 0, n);
            lastBody.set(bo.toString("UTF-8"));
            ex.getResponseHeaders().add("x-conversation-id", "c-test");
            ex.sendResponseHeaders(200, 0);
            OutputStream o = ex.getResponseBody();
            for (String l : new String[]{"{\"type\":\"meta\",\"model\":\"qwen3:8b\"}", "{\"type\":\"token\",\"text\":\"Hola \"}", "{\"type\":\"token\",\"text\":\"mundo \\u00f1\"}", "{\"type\":\"done\",\"footer\":\"Data: SIMULATED\"}"}) { o.write((l + "\n").getBytes("UTF-8")); o.flush(); }
            ex.close();
        });
        server.start();
        base = "http://127.0.0.1:" + server.getAddress().getPort() + "/";
    }
    @After public void stop() { server.stop(0); }

    @Test public void statusSendsBearerTokenAndParses() throws Exception {
        UrGoClient c = new UrGoClient(base, "tok123");
        Object st = c.status();
        assertEquals("Bearer tok123", lastAuth.get());
        assertEquals("UR5e", MiniJson.str(st, "robot.model", null));
        assertEquals("http://127.0.0.1:" + server.getAddress().getPort(), c.getBaseUrl());
    }
    @Test public void noAuthHeaderWithoutToken() throws Exception { new UrGoClient(base, "").status(); assertNull(lastAuth.get()); }
    @Test public void mapsHttpErrorsToReadableMessages() {
        UrGoClient c = new UrGoClient(base, "");
        try { c.get("denied"); fail(); } catch (IOException e) { assertTrue(e.getMessage(), e.getMessage().contains("rejected the access token")); }
        try { c.get("boom"); fail(); } catch (IOException e) { assertTrue(e.getMessage(), e.getMessage().contains("bad thing")); }
    }
    @Test public void unreachableCoreGivesActionableMessage() {
        UrGoClient c = new UrGoClient("http://127.0.0.1:9", "");
        try { c.status(); fail(); } catch (IOException e) { assertTrue(e.getMessage(), e.getMessage().contains("Cannot reach UR GO Core")); }
        try { new UrGoClient("", "").status(); fail(); } catch (IOException e) { assertTrue(e.getMessage().contains("not configured")); }
    }
    @Test public void chatStreamsEventsInOrderAndKeepsConversationId() throws Exception {
        UrGoClient c = new UrGoClient(base, "");
        final List<String> types = new ArrayList<String>(); final StringBuilder text = new StringBuilder(); final String[] footer = new String[1];
        c.chat("Analiza mi robot", ev -> { types.add(MiniJson.str(ev, "type", "")); if ("token".equals(ev.get("type"))) text.append(ev.get("text")); if ("done".equals(ev.get("type"))) footer[0] = (String) ev.get("footer"); });
        assertEquals(Arrays.asList("meta", "token", "token", "done"), types);
        assertEquals("Hola mundo ñ", text.toString());
        assertEquals("Data: SIMULATED", footer[0]);
        assertEquals("c-test", c.getConversationId());
        assertTrue(lastBody.get().contains("Analiza mi robot"));
        c.chat("segunda", ev -> { });
        assertTrue("second turn reuses the conversation id", lastBody.get().contains("\"conversationId\":\"c-test\""));
    }

    @Test public void discoverFindsACoreByUdpAndIgnoresStrangers() throws Exception {
        final java.net.DatagramSocket srv = new java.net.DatagramSocket(0, java.net.InetAddress.getByName("127.0.0.1"));
        final int port = srv.getLocalPort();
        Thread t = new Thread(() -> { try {
            byte[] b = new byte[100]; java.net.DatagramPacket p = new java.net.DatagramPacket(b, b.length); srv.receive(p);
            assertEquals("URGO-DISCOVER?1", new String(p.getData(), 0, p.getLength(), "UTF-8"));
            byte[] junk = "{\"product\":\"Other\",\"port\":1}".getBytes("UTF-8"); srv.send(new java.net.DatagramPacket(junk, junk.length, p.getSocketAddress()));
            byte[] ok = "{\"product\":\"UR GO\",\"version\":\"0.1.0\",\"port\":8765,\"name\":\"box\"}".getBytes("UTF-8"); srv.send(new java.net.DatagramPacket(ok, ok.length, p.getSocketAddress()));
        } catch (Exception e) { throw new RuntimeException(e); } });
        t.start();
        try { assertEquals("http://127.0.0.1:8765", UrGoClient.discover(3000, port, Arrays.asList("127.0.0.1"))); } finally { srv.close(); }
        assertNull(UrGoClient.discover(300, 9, Arrays.asList("127.0.0.1")));
        assertTrue(UrGoClient.broadcastTargets().contains("255.255.255.255"));
    }

    @Test public void pairStoresTheTokenAndValidatesTheCode() throws Exception {
        server.createContext("/api/pair", ex -> {
            ByteArrayOutputStream bo = new ByteArrayOutputStream(); byte[] buf = new byte[256]; int n; while ((n = ex.getRequestBody().read(buf)) > 0) bo.write(buf, 0, n);
            lastAuth.set(ex.getRequestHeaders().getFirst("Authorization"));
            boolean good = bo.toString("UTF-8").contains("123456");
            byte[] b = (good ? "{\"token\":\"S3CRET\"}" : "{\"error\":\"wrong code (4 attempts left)\"}").getBytes("UTF-8");
            ex.sendResponseHeaders(good ? 200 : 403, b.length); ex.getResponseBody().write(b); ex.close(); });
        UrGoClient c = new UrGoClient(base, "old-token");
        try { c.pair("12"); fail(); } catch (IOException e) { assertTrue(e.getMessage().contains("6 digits")); }
        try { c.pair("999999"); fail(); } catch (IOException e) { assertTrue(e.getMessage(), e.getMessage().contains("wrong code")); }
        assertNull("the pairing request never carries a token", lastAuth.get());
        c.pair(" 123456 ");
        c.status(); assertEquals("Bearer S3CRET", lastAuth.get());
    }
}
