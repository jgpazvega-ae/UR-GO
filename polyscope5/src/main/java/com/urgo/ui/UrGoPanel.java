package com.urgo.ui;

import com.urgo.client.MiniJson;
import com.urgo.client.UrGoClient;

import javax.swing.*;
import java.awt.*;
import java.io.IOException;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Callable;

/**
 * UR GO main panel (Swing, Java 8): chat first, always-visible AI/robot status bar, and the seven analysis sections.
 * Sized for the 12" pendant (touch targets >= 48 px, large fonts). All network I/O runs off the EDT.
 */
public class UrGoPanel extends JPanel {
    /** Notified when the user changes the Core URL so the host can persist it (e.g. in the URCap DataModel). */
    public interface UrlListener { void onUrlChanged(String url); }
    private UrlListener urlListener;
    public void setUrlListener(UrlListener l) { this.urlListener = l; }

    private static final Font BASE = new Font(Font.SANS_SERIF, Font.PLAIN, 18);
    private static final Font MONO = new Font(Font.MONOSPACED, Font.PLAIN, 16);
    private static final Color ACCENT = new Color(0, 163, 224);

    private final UrGoClient client;
    private final TextEntry textEntry;
    private final JLabel header = new JLabel("UR GO - connecting…");
    private AiSetupPanel aiSetup;
    private final JTextArea transcript = area(BASE);
    private final JLabel inputPreview = new JLabel(" ");
    private final JButton send = btn("Send");
    private final JButton stop = btn("Stop");
    private final Map<String, JTextArea> views = new LinkedHashMap<String, JTextArea>();
    private String pending = "";
    private volatile boolean busy;
    private javax.swing.Timer poll;

    public UrGoPanel(UrGoClient client, TextEntry textEntry) {
        this.client = client;
        this.textEntry = textEntry;
        setLayout(new BorderLayout(6, 6));
        setBorder(BorderFactory.createEmptyBorder(6, 6, 6, 6));

        JPanel top = new JPanel(new BorderLayout());
        JLabel brand = new JLabel("UR GO  ");
        brand.setFont(BASE.deriveFont(Font.BOLD, 22f));
        brand.setForeground(ACCENT);
        header.setFont(BASE.deriveFont(15f));
        top.add(brand, BorderLayout.WEST);
        top.add(header, BorderLayout.CENTER);
        add(top, BorderLayout.NORTH);

        final TabView tabs = new TabView(BASE);
        tabs.addTab("Chat", chatTab());
        addView(tabs, "Status", "context", new Fmt() { public String f(Object j) { return Views.status(j); } });
        addView(tabs, "Live", "context", new Fmt() { public String f(Object j) { return Views.live(j); } });
        addView(tabs, "Program", "program/analysis", new Fmt() { public String f(Object j) { return Views.program(j); } });
        addView(tabs, "Installation", "installation/review", new Fmt() { public String f(Object j) { return Views.installation(j); } });
        addView(tabs, "Prot. stop", "protective-stop/report", new Fmt() { public String f(Object j) { return Views.protectiveStop(j); } });
        addView(tabs, "Optimize", "program/analysis", new Fmt() { public String f(Object j) { return Views.program(j); } });
        final AiSetupPanel aiSetupPanel = new AiSetupPanel(client); this.aiSetup = aiSetupPanel;
        tabs.addTab("AI", aiSetupPanel);
        tabs.addTab("Settings", settingsTab());
        tabs.setListener(new TabView.Listener() { public void selected(Component c) { if (c == aiSetupPanel) aiSetupPanel.onShow(); else aiSetupPanel.stop(); refreshCurrent(c); } });
        add(tabs, BorderLayout.CENTER);
        append("UR GO: I am your local technical assistant. I am read-only: I do not control the robot or any safety function.\n\n");
    }

    private interface Fmt { String f(Object json); }

    private static JTextArea area(Font f) {
        JTextArea a = new JTextArea();
        a.setEditable(false);
        a.setLineWrap(true);
        a.setWrapStyleWord(true);
        a.setFont(f);
        return a;
    }

    private static JButton btn(String t) {
        JButton b = new JButton(t);
        b.setFont(BASE);
        b.setPreferredSize(new Dimension(Math.max(110, t.length() * 14), 52));
        return b;
    }

    // ---------------- chat ----------------
    private JComponent chatTab() {
        JPanel p = new JPanel(new BorderLayout(6, 6));
        p.add(new JScrollPane(transcript), BorderLayout.CENTER);
        JPanel south = new JPanel(new BorderLayout(6, 6));
        JPanel sugg = new JPanel(new GridLayout(0, 3, 6, 6));
        String[] qs = {"Analyze my robot.", "Explain the current program.", "Review the installation.", "Analyze the last protective stop.", "Find potential cycle-time improvements.", "Explain what is happening in real time."};
        for (final String q : qs) {
            JButton b = btn(q);
            b.setFont(BASE.deriveFont(14f));
            b.setPreferredSize(new Dimension(180, 44));
            b.addActionListener(new java.awt.event.ActionListener() { public void actionPerformed(java.awt.event.ActionEvent e) { ask(q); } });
            sugg.add(b);
        }
        south.add(sugg, BorderLayout.NORTH);
        JPanel row = new JPanel(new BorderLayout(6, 6));
        JButton type = btn("Type…");
        type.addActionListener(new java.awt.event.ActionListener() {
            public void actionPerformed(java.awt.event.ActionEvent e) {
                textEntry.request(type, "Ask UR GO", pending, new TextEntry.Callback() { public void onText(String t) { pending = t == null ? "" : t; inputPreview.setText(pending.isEmpty() ? " " : pending); } });
            }
        });
        inputPreview.setFont(BASE);
        inputPreview.setBorder(BorderFactory.createLineBorder(Color.GRAY));
        send.addActionListener(new java.awt.event.ActionListener() { public void actionPerformed(java.awt.event.ActionEvent e) { String m = pending.trim(); if (!m.isEmpty()) { pending = ""; inputPreview.setText(" "); ask(m); } } });
        stop.addActionListener(new java.awt.event.ActionListener() { public void actionPerformed(java.awt.event.ActionEvent e) { client.cancelChat(); } });
        stop.setEnabled(false);
        JButton clear = btn("Clear");
        clear.addActionListener(new java.awt.event.ActionListener() {
            public void actionPerformed(java.awt.event.ActionEvent e) {
                transcript.setText("");
                async(new Callable<Object>() { public Object call() throws Exception { client.clearConversation(); return null; } }, null);
            }
        });
        JPanel buttons = new JPanel(new FlowLayout(FlowLayout.RIGHT, 6, 0));
        buttons.add(send); buttons.add(stop); buttons.add(clear);
        row.add(type, BorderLayout.WEST);
        row.add(inputPreview, BorderLayout.CENTER);
        row.add(buttons, BorderLayout.EAST);
        south.add(row, BorderLayout.SOUTH);
        p.add(south, BorderLayout.SOUTH);
        return p;
    }

    private void append(String s) { transcript.append(s); transcript.setCaretPosition(transcript.getDocument().getLength()); }

    /** Sends a question and streams the answer into the transcript. */
    public void ask(final String question) {
        if (busy) return;
        busy = true;
        send.setEnabled(false);
        stop.setEnabled(true);
        append("You: " + question + "\n\nUR GO: ");
        new Thread(new Runnable() {
            public void run() {
                try {
                    client.chat(question, new UrGoClient.ChatListener() {
                        public void onEvent(final Map<String, Object> ev) {
                            final String type = MiniJson.str(ev, "type", "");
                            SwingUtilities.invokeLater(new Runnable() {
                                public void run() {
                                    if ("token".equals(type)) append(MiniJson.str(ev, "text", ""));
                                    else if ("error".equals(type)) append("\n[!] " + MiniJson.str(ev, "message", "error") + "\n");
                                    else if ("sources".equals(type)) { StringBuilder s = new StringBuilder("\n\nSources: "); for (Object c : MiniJson.list(ev, "citations")) s.append('[').append(MiniJson.str(c, "tag", "")).append("] ").append(MiniJson.str(c, "source", "")).append(" > ").append(MiniJson.str(c, "section", "")).append("  "); append(s.toString()); }
                                    else if ("done".equals(type)) { String f = MiniJson.str(ev, "footer", null); append("\n" + (f == null ? "" : "-- " + f + "\n") + "\n"); }
                                }
                            });
                        }
                    });
                } catch (final IOException e) {
                    SwingUtilities.invokeLater(new Runnable() { public void run() { append("\n[!] " + e.getMessage() + "\n\n"); } });
                } finally {
                    busy = false;
                    SwingUtilities.invokeLater(new Runnable() { public void run() { send.setEnabled(true); stop.setEnabled(false); } });
                }
            }
        }, "urgo-chat").start();
    }

    // ---------------- report views ----------------
    private void addView(TabView tabs, final String title, final String path, final Fmt fmt) {
        JPanel p = new JPanel(new BorderLayout(6, 6));
        JTextArea a = area(MONO);
        views.put(title, a);
        p.add(new JScrollPane(a), BorderLayout.CENTER);
        JButton refresh = btn("Refresh");
        refresh.addActionListener(new java.awt.event.ActionListener() { public void actionPerformed(java.awt.event.ActionEvent e) { load(title, path, fmt); } });
        p.add(refresh, BorderLayout.SOUTH);
        p.putClientProperty("load", new Object[]{title, path, fmt});
        tabs.addTab(title, p);
    }

    private void refreshCurrent(Component c) {
        if (c instanceof JComponent) {
            Object[] l = (Object[]) ((JComponent) c).getClientProperty("load");
            if (l != null) load((String) l[0], (String) l[1], (Fmt) l[2]);
        }
    }

    private void load(final String title, final String path, final Fmt fmt) {
        final JTextArea a = views.get(title);
        a.setText("Loading…");
        async(new Callable<Object>() { public Object call() throws Exception { return fmt.f(client.get(path)); } }, new Sink() {
            public void ok(Object r) { a.setText(String.valueOf(r)); a.setCaretPosition(0); }
            public void fail(String m) { a.setText("[!] " + m); }
        });
    }

    // ---------------- settings ----------------
    private JComponent settingsTab() {
        JPanel p = new JPanel(new GridLayout(0, 1, 8, 8));
        final JLabel info = new JLabel(" ");
        info.setFont(BASE);
        final JButton url = btn("Core URL: " + client.getBaseUrl());
        url.setPreferredSize(new Dimension(600, 52));
        url.addActionListener(new java.awt.event.ActionListener() {
            public void actionPerformed(java.awt.event.ActionEvent e) {
                textEntry.request(url, "UR GO Core URL (e.g. http://192.168.0.50:8765)", client.getBaseUrl(), new TextEntry.Callback() { public void onText(String t) { if (t != null) { client.setBaseUrl(t); if (urlListener != null) urlListener.onUrlChanged(client.getBaseUrl()); url.setText("Core URL: " + client.getBaseUrl()); } } });
            }
        });
        JButton token = btn("Access token…");
        token.addActionListener(new java.awt.event.ActionListener() { public void actionPerformed(java.awt.event.ActionEvent e) { textEntry.request(token, "UR GO access token (leave empty if none)", "", new TextEntry.Callback() { public void onText(String t) { client.setToken(t); } }); } });
        JButton test = btn("Test AI connection");
        test.addActionListener(new java.awt.event.ActionListener() {
            public void actionPerformed(java.awt.event.ActionEvent e) {
                info.setText("Testing…");
                async(new Callable<Object>() { public Object call() throws Exception { return client.post("ai/test", null); } }, new Sink() {
                    public void ok(Object r) {
                        boolean ok = Boolean.TRUE.equals(MiniJson.path(r, "ok"));
                        info.setText(ok ? "OK - Ollama " + MiniJson.str(r, "health.version", "?") + ", model " + MiniJson.str(r, "selectedModel", "?") : "FAILED: " + MiniJson.str(r, "health.error", String.valueOf(MiniJson.list(r, "warnings"))));
                    }
                    public void fail(String m) { info.setText("FAILED: " + m); }
                });
            }
        });
        JButton find = btn("Find UR GO box on the network");
        find.addActionListener(new java.awt.event.ActionListener() { public void actionPerformed(java.awt.event.ActionEvent e) { info.setText("Searching…"); discoverNow(info, url); } });
        JButton pair = btn("Pair with box (6-digit code)…");
        pair.addActionListener(new java.awt.event.ActionListener() {
            public void actionPerformed(java.awt.event.ActionEvent e) {
                textEntry.request(pair, "Code shown on the UR GO box (Summary > Pair)", "", new TextEntry.Callback() {
                    public void onText(final String code) {
                        if (code == null) return;
                        async(new Callable<Object>() { public Object call() throws Exception { client.pair(code); return Boolean.TRUE; } }, new Sink() {
                            public void ok(Object r) { info.setText("Paired. Access token saved."); refreshHeader(); }
                            public void fail(String m) { info.setText("FAILED: " + m); }
                        });
                    }
                });
            }
        });
        JButton pickModel = btn("Select Qwen model…");
        pickModel.addActionListener(new java.awt.event.ActionListener() {
            public void actionPerformed(java.awt.event.ActionEvent e) {
                async(new Callable<Object>() { public Object call() throws Exception { return client.get("ai/status"); } }, new Sink() {
                    public void ok(Object r) {
                        List<Object> inst = MiniJson.list(r, "installed");
                        String[] names = new String[inst.size() + 1];
                        names[0] = "(auto: preferred Qwen models)";
                        for (int i = 0; i < inst.size(); i++) names[i + 1] = MiniJson.str(inst.get(i), "name", "?");
                        final Object sel = JOptionPane.showInputDialog(UrGoPanel.this, "Model installed on the Ollama server:", "Qwen model", JOptionPane.PLAIN_MESSAGE, null, names, names[0]);
                        if (sel == null) return;
                        final String model = names[0].equals(sel) ? "" : String.valueOf(sel);
                        async(new Callable<Object>() {
                            public Object call() throws Exception {
                                Map<String, Object> ai = new LinkedHashMap<String, Object>(); ai.put("model", model);
                                Map<String, Object> body = new LinkedHashMap<String, Object>(); body.put("ai", ai);
                                return client.put("config", body);
                            }
                        }, new Sink() { public void ok(Object r2) { info.setText("Model set to " + (model.isEmpty() ? "auto" : model)); } public void fail(String m) { info.setText("FAILED: " + m); } });
                    }
                    public void fail(String m) { info.setText("FAILED: " + m); }
                });
            }
        });
        p.add(find); p.add(pair); p.add(url); p.add(token); p.add(test); p.add(pickModel); p.add(info);
        JPanel wrap = new JPanel(new BorderLayout());
        wrap.add(p, BorderLayout.NORTH);
        return wrap;
    }

    // ---------------- discovery ----------------
    private volatile boolean autoDiscovered;

    /** Looks for a UR GO box on the LAN (UDP broadcast); on success the Core URL is replaced. */
    private void discoverNow(final JLabel info, final JButton urlButton) {
        async(new Callable<Object>() { public Object call() throws Exception { return UrGoClient.discover(2500, UrGoClient.DISCOVERY_PORT, UrGoClient.broadcastTargets()); } }, new Sink() {
            public void ok(Object r) {
                if (r == null) { if (info != null) info.setText("No UR GO box answered. Check the cable/network, or type the URL."); return; }
                client.setBaseUrl(String.valueOf(r));
                if (urlListener != null) urlListener.onUrlChanged(client.getBaseUrl());
                if (urlButton != null) urlButton.setText("Core URL: " + client.getBaseUrl());
                if (info != null) info.setText("Found UR GO at " + r + ". If it asks for a token, use Pair with box.");
                refreshHeader();
            }
            public void fail(String m) { if (info != null) info.setText("Search failed: " + m); }
        });
    }

    // ---------------- status polling / async ----------------
    private interface Sink { void ok(Object r); void fail(String message); }

    private void async(final Callable<Object> job, final Sink sink) {
        new Thread(new Runnable() {
            public void run() {
                Object r = null; String err = null;
                try { r = job.call(); } catch (Exception e) { err = e.getMessage() == null ? e.toString() : e.getMessage(); }
                final Object fr = r; final String ferr = err;
                if (sink == null) return;
                SwingUtilities.invokeLater(new Runnable() { public void run() { if (ferr != null) sink.fail(ferr); else sink.ok(fr); } });
            }
        }, "urgo-io").start();
    }

    /** Starts the periodic status refresh of the always-visible header. Call when the view is opened. */
    public void startPolling() {
        stopPolling();
        refreshHeader();
        poll = new javax.swing.Timer(3000, new java.awt.event.ActionListener() { public void actionPerformed(java.awt.event.ActionEvent e) { refreshHeader(); } });
        poll.start();
    }

    public void stopPolling() { if (aiSetup != null) aiSetup.stop(); if (poll != null) { poll.stop(); poll = null; } }

    private void refreshHeader() {
        async(new Callable<Object>() { public Object call() throws Exception { return client.status(); } }, new Sink() {
            public void ok(Object r) { header.setText(Views.header(r)); }
            public void fail(String m) {
                header.setText("UR GO Core unreachable - " + m);
                if (!autoDiscovered) { autoDiscovered = true; discoverNow(null, null); }   // once: the box may simply be at another address
            }
        });
    }
}
