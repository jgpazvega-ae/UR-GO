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
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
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

    // ---------------- LAN discovery and pairing (no typing of URL / token on the pendant) ----------------
    public static final int DISCOVERY_PORT = 8766;

    /** Broadcast addresses of the local IPv4 interfaces, plus the limited broadcast. */
    public static List<String> broadcastTargets() {
        List<String> t = new ArrayList<String>();
        t.add("255.255.255.255");
        try {
            for (java.util.Enumeration<java.net.NetworkInterface> e = java.net.NetworkInterface.getNetworkInterfaces(); e != null && e.hasMoreElements(); ) {
                java.net.NetworkInterface ni = e.nextElement();
                if (!ni.isUp() || ni.isLoopback()) continue;
                for (java.net.InterfaceAddress ia : ni.getInterfaceAddresses()) {
                    if (ia.getBroadcast() != null && !t.contains(ia.getBroadcast().getHostAddress())) t.add(ia.getBroadcast().getHostAddress());
                }
            }
        } catch (java.net.SocketException ignored) { }
        return t;
    }

    /** Asks the LAN for a UR GO Core. Returns its base URL (http://ip:port) or null. The reply carries no secrets. */
    public static String discover(int timeoutMs, int port, List<String> targets) throws IOException {
        java.net.DatagramSocket s = new java.net.DatagramSocket();
        try {
            s.setBroadcast(true);
            s.setSoTimeout(timeoutMs);
            byte[] q = "URGO-DISCOVER?1".getBytes(UTF8);
            for (String t : targets) {
                try { s.send(new java.net.DatagramPacket(q, q.length, java.net.InetAddress.getByName(t), port)); } catch (IOException ignored) { }
            }
            long end = System.currentTimeMillis() + timeoutMs;
            byte[] buf = new byte[512];
            while (System.currentTimeMillis() < end) {
                java.net.DatagramPacket p = new java.net.DatagramPacket(buf, buf.length);
                try { s.receive(p); } catch (java.net.SocketTimeoutException e) { return null; }
                Object j;
                try { j = MiniJson.parse(new String(p.getData(), 0, p.getLength(), UTF8)); } catch (RuntimeException e) { continue; }
                if (!"UR GO".equals(MiniJson.str(j, "product", ""))) continue;
                int hp; try { hp = (int) Double.parseDouble(MiniJson.str(j, "port", "8765")); } catch (NumberFormatException e) { continue; }
                if (hp < 1 || hp > 65535) continue;
                return "http://" + p.getAddress().getHostAddress() + ":" + hp;
            }
            return null;
        } finally { s.close(); }
    }

    /** Exchanges the 6-digit code shown on the UR GO box for the access token and stores it. */
    public void pair(String code) throws IOException {
        String c = code == null ? "" : code.trim();
        if (!c.matches("\\d{6}")) throw new IOException("The pairing code has 6 digits.");
        Map<String, Object> body = new LinkedHashMap<String, Object>();
        body.put("code", c);
        Object r;
        String saved = token;
        token = "";
        try { r = post("pair", body); } finally { token = saved; }
        setToken(MiniJson.str(r, "token", ""));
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

    // ---------------- diagnose + backup (Core side; the URCap only reads files and uploads copies) ----------------
    public static final int UPLOAD_CHUNK_BASE64 = 8 * 1024 * 1024;
    private static final java.util.regex.Pattern BACKUP_ID = java.util.regex.Pattern.compile("^b_\\d{8}-\\d{6}_[0-9a-f]{4}$");

    /** POST /api/diagnostic/run: the Core reads everything read-only and returns the diagnostic object. */
    public Object diagnosticRun() throws IOException { return post("diagnostic/run", null); }

    /**
     * Uploads copies of program files to POST /api/backup/files in requests of at most {@link #UPLOAD_CHUNK_BASE64}
     * bytes of base64 (a single file larger than that is sent alone). Returns {staged,total,bytes,rejected:[...]}.
     * Files are read lazily and one chunk at a time, read-only.
     */
    public Map<String, Object> uploadFiles(List<ProgramFileReader.Found> files, String source) throws IOException {
        Map<String, Object> out = new LinkedHashMap<String, Object>();
        List<Object> rejected = new ArrayList<Object>();
        long staged = 0, total = 0, bytes = 0;
        List<Object> chunk = new ArrayList<Object>();
        long chunkSize = 0;
        for (int i = 0; i <= files.size(); i++) {
            Map<String, Object> item = null; long size = 0;
            if (i < files.size()) {
                ProgramFileReader.Found f = files.get(i);
                byte[] data = f.bytes();
                String b64 = java.util.Base64.getEncoder().encodeToString(data);
                size = b64.length();
                item = new LinkedHashMap<String, Object>();
                item.put("name", f.name); item.put("kind", f.kind);
                item.put("contentBase64", b64);
                if (f.mtime != null) item.put("mtime", f.mtime);
            }
            if (!chunk.isEmpty() && (item == null || chunkSize + size > UPLOAD_CHUNK_BASE64)) {
                Object r = postFiles(chunk, source);
                staged += num(r, "staged"); total = (long) num(r, "total"); bytes = (long) num(r, "bytes");
                rejected.addAll(MiniJson.list(r, "rejected"));
                chunk = new ArrayList<Object>(); chunkSize = 0;
            }
            if (item != null) { chunk.add(item); chunkSize += size; }
        }
        out.put("staged", staged); out.put("total", total); out.put("bytes", bytes); out.put("rejected", rejected);
        return out;
    }

    private Object postFiles(List<Object> chunk, String source) throws IOException {
        Map<String, Object> body = new LinkedHashMap<String, Object>();
        body.put("files", chunk);
        body.put("source", source == null ? "urcap" : source);
        return post("backup/files", body);
    }

    private static double num(Object json, String key) {
        try { return Double.parseDouble(MiniJson.str(json, key, "0")); } catch (NumberFormatException e) { return 0; }
    }

    /** POST /api/backup/create. Returns the backup record (id, createdAt, label, fileCount, bytes, missing, verified...). */
    public Object createBackup(String label) throws IOException {
        Map<String, Object> body = new LinkedHashMap<String, Object>();
        if (label != null && !label.trim().isEmpty()) body.put("label", label.trim().length() > 80 ? label.trim().substring(0, 80) : label.trim());
        return post("backup/create", body);
    }

    /** GET /api/backups: newest first. */
    public List<Object> listBackups() throws IOException { return MiniJson.list(get("backups"), "backups"); }

    /** POST /api/backups/<id>/verify. Returns {ok, checked, problems}. */
    public Object verifyBackup(String id) throws IOException {
        if (id == null || !BACKUP_ID.matcher(id).matches()) throw new IOException("Invalid backup id: " + id);
        return post("backups/" + id + "/verify", null);
    }

    // ---------------- guarded "save NEW files" channel (contract 2); the URCap only ever creates new files ----------------
    /** GET /api/write/status: {enabled, blocked, urcapAgent, queue, history...}. */
    public Object writeStatus() throws IOException { return get("write/status"); }

    /** GET /api/write/pending?localEnabled=0|1: {items:[...], blocked}. The call itself reports the local switch to the Core. */
    public Object writePending(boolean localEnabled) throws IOException { return get("write/pending?localEnabled=" + (localEnabled ? "1" : "0")); }

    /** POST /api/write/result for a delivered item. */
    public Object writeResult(String id, boolean ok, String path, String sha256, String error) throws IOException {
        Map<String, Object> body = new LinkedHashMap<String, Object>();
        body.put("id", id);
        body.put("ok", ok);
        if (path != null) body.put("path", path);
        if (sha256 != null) body.put("sha256", sha256);
        if (error != null) body.put("error", error);
        return post("write/result", body);
    }
}
