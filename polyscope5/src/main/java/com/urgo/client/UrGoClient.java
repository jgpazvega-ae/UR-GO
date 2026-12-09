package com.urgo.client;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.ConnectException;
import java.net.HttpURLConnection;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.net.URLEncoder;
import java.net.UnknownHostException;
import java.nio.charset.Charset;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * HTTP client for the UR GO Core service (see docs/architecture.md). Pure JDK 8: no external dependencies.
 * The Core performs all robot communication (read-only RTDE + Dashboard queries) and talks to Ollama/Qwen;
 * this client only displays what the Core returns. It cannot send commands to the robot.
 */
public class UrGoClient {
    private static final Charset UTF8 = Charset.forName("UTF-8");

    public interface ChatListener {
        /** Called for each NDJSON event: type = meta | thinking | token | sources | done | error. */
        void onEvent(Map<String, Object> event);
    }

    private volatile String baseUrl;
    private volatile String token;
    private volatile HttpURLConnection activeChat;
    private volatile String conversationId = "";

    public UrGoClient(String baseUrl, String token) {
        setBaseUrl(baseUrl);
        this.token = token == null ? "" : token;
    }

    public void setBaseUrl(String url) {
        String u = url == null ? "" : url.trim();
        while (u.endsWith("/")) u = u.substring(0, u.length() - 1);
        this.baseUrl = u;
    }
    public String getBaseUrl() { return baseUrl; }
    public void setToken(String t) { this.token = t == null ? "" : t; }
    public String getConversationId() { return conversationId; }

    private HttpURLConnection open(String method, String path, int readTimeoutMs) throws IOException {
        if (baseUrl.isEmpty()) throw new IOException("UR GO Core URL is not configured (Settings).");
        HttpURLConnection c = (HttpURLConnection) new URL(baseUrl + "/api/" + path).openConnection();
        c.setRequestMethod(method);
        c.setConnectTimeout(3000);
        c.setReadTimeout(readTimeoutMs);
        c.setRequestProperty("Accept", "application/json");
        if (!token.isEmpty()) c.setRequestProperty("Authorization", "Bearer " + token);
        return c;
    }

    private static String friendly(IOException e, String base) {
        if (e instanceof ConnectException) return "Cannot reach UR GO Core at " + base + " (connection refused). Is the Core running and is the URL/port correct?";
        if (e instanceof UnknownHostException) return "Unknown host in UR GO Core URL: " + base;
        if (e instanceof SocketTimeoutException) return "UR GO Core at " + base + " did not answer in time.";
        return e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage();
    }

    private static String readAll(InputStream in) throws IOException {
        if (in == null) return "";
        ByteArrayOutputStream bo = new ByteArrayOutputStream();
        byte[] buf = new byte[4096];
        int n;
        while ((n = in.read(buf)) > 0) bo.write(buf, 0, n);
        return new String(bo.toByteArray(), UTF8);
    }

    /** Sends a JSON request and returns the parsed JSON response. Throws IOException with a user-presentable message. */
    public Object request(String method, String path, Object body) throws IOException {
        HttpURLConnection c = null;
        try {
            c = open(method, path, 30000);
            if (body != null) {
                c.setDoOutput(true);
                c.setRequestProperty("Content-Type", "application/json");
                OutputStream o = c.getOutputStream();
                o.write(MiniJson.stringify(body).getBytes(UTF8));
                o.close();
            }
            int code = c.getResponseCode();
            String txt = readAll(code >= 400 ? c.getErrorStream() : c.getInputStream());
            if (code == 401) throw new IOException("UR GO Core rejected the access token (401). Check the token in Settings.");
            Object json = txt.isEmpty() ? null : MiniJson.parse(txt);
            if (code >= 400) {
                String msg = MiniJson.str(json, "error", null);
                if (msg == null) msg = String.valueOf(MiniJson.path(json, "errors"));
                throw new IOException("UR GO Core error " + code + ": " + msg);
            }
            return json;
        } catch (IOException e) {
            if (e.getMessage() != null && e.getMessage().startsWith("UR GO Core")) throw e;
            throw new IOException(friendly(e, baseUrl), e);
        } finally {
            if (c != null) c.disconnect();
        }
    }

    public Object get(String path) throws IOException { return request("GET", path, null); }
    public Object post(String path, Object body) throws IOException { return request("POST", path, body == null ? new LinkedHashMap<String, Object>() : body); }
    public Object put(String path, Object body) throws IOException { return request("PUT", path, body); }

    public Object status() throws IOException { return get("status"); }

    /** Streams one chat turn. Blocks until the stream ends; run it on a worker thread. */
    public void chat(String message, ChatListener listener) throws IOException {
        HttpURLConnection c = null;
        try {
            c = open("POST", "chat", 10 * 60 * 1000);
            activeChat = c;
            c.setDoOutput(true);
            c.setRequestProperty("Content-Type", "application/json");
            Map<String, Object> body = new LinkedHashMap<String, Object>();
            if (!conversationId.isEmpty()) body.put("conversationId", conversationId);
            body.put("message", message);
            OutputStream o = c.getOutputStream();
            o.write(MiniJson.stringify(body).getBytes(UTF8));
            o.close();
            int code = c.getResponseCode();
            if (code == 401) throw new IOException("UR GO Core rejected the access token (401). Check the token in Settings.");
            if (code >= 400) throw new IOException("UR GO Core error " + code + ": " + readAll(c.getErrorStream()));
            String cid = c.getHeaderField("x-conversation-id");
            if (cid != null) conversationId = cid;
            BufferedReader r = new BufferedReader(new InputStreamReader(c.getInputStream(), UTF8));
            String line;
            while ((line = r.readLine()) != null) {
                if (line.trim().isEmpty()) continue;
                @SuppressWarnings("unchecked")
                Map<String, Object> ev = (Map<String, Object>) MiniJson.parse(line);
                listener.onEvent(ev);
            }
        } catch (IOException e) {
            if (activeChat == null) return; // cancelled by the user
            if (e.getMessage() != null && e.getMessage().startsWith("UR GO Core")) throw e;
            throw new IOException(friendly(e, baseUrl), e);
        } finally {
            activeChat = null;
            if (c != null) c.disconnect();
        }
    }

    /** Aborts the running chat stream (the Core also cancels the Ollama request when the connection closes). */
    public void cancelChat() {
        HttpURLConnection c = activeChat;
        activeChat = null;
        if (c != null) c.disconnect();
    }

    public void clearConversation() throws IOException {
        if (!conversationId.isEmpty()) request("DELETE", "chat/history?conversationId=" + URLEncoder.encode(conversationId, "UTF-8"), null);
        conversationId = "";
    }
}
