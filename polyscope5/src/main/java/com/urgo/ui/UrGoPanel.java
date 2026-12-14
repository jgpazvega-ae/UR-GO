package com.urgo.ui;

import com.urgo.client.MiniJson;
import com.urgo.client.ProgramFileReader;
import com.urgo.client.UrGoClient;
import com.urgo.client.WriteAgent;
import com.urgo.client.WriteGate;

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

    private static final Font BASE = Theme.BASE;

    private final UrGoClient client;
    private final TextEntry textEntry;
    private final Theme.Chip chipCore = new Theme.Chip("Core: connecting…", Theme.MUTED);
    private final Theme.Chip chipAi = new Theme.Chip("AI: -", Theme.MUTED);
    private final Theme.Chip chipRobot = new Theme.Chip("Robot: -", Theme.MUTED);
    private final Theme.Chip chipSim = new Theme.Chip("SIMULATED DATA", Theme.WARN);
    private final JPanel chips = new JPanel(new FlowLayout(FlowLayout.RIGHT, 8, 0));
    private AiSetupPanel aiSetup;
    private final ChatView chat = new ChatView();
    private final JLabel inputPreview = new JLabel(" ");
    private final JButton send = Theme.primary("Send");
    private final JButton stop = Theme.secondary("Stop");
    private final Map<String, ReportPanel> views = new LinkedHashMap<String, ReportPanel>();
    private final Theme.Chip connCore = new Theme.Chip("Core: not checked", Theme.MUTED);
    private final Theme.Chip connToken = new Theme.Chip("Token: not checked", Theme.MUTED);
    private final JLabel connHint = Theme.label(" ", Theme.SMALL, Theme.MUTED);
    private JComponent settingsPage;
    private volatile boolean stopRequested;
    private String pending = "";
    private volatile boolean busy;
    private javax.swing.Timer poll;
    private final Theme.Chip chipWrite = new Theme.Chip("WRITE ENABLED", Theme.WARN);
    private final WriteGate gate;
    private final WriteAgent agent;
    private DiagnosePanel diagnosePage;
    private int pollCount;

    public UrGoPanel(UrGoClient client, TextEntry textEntry) { this(client, textEntry, WriteGate.withDefaults(), null); }

    /** @param agent null = the default agent (program folders of this controller) */
    public UrGoPanel(UrGoClient client, TextEntry textEntry, WriteGate gate, WriteAgent agent) {
        this.client = client;
        this.textEntry = textEntry;
        this.gate = gate;
        this.agent = agent != null ? agent : WriteAgent.withDefaults(client, gate);
        setLayout(new BorderLayout(0, 12));
        setBackground(Theme.BG);
        setBorder(BorderFactory.createEmptyBorder(12, 12, 12, 12));

        JPanel top = new Theme.Card(new BorderLayout(12, 0));
        top.setBorder(BorderFactory.createEmptyBorder(8, 16, 8, 16));
        JPanel brandBox = new JPanel(new GridLayout(0, 1, 0, 0));
        brandBox.setOpaque(false);
        brandBox.add(Theme.label("UR GO", Theme.TITLE, Theme.ACCENT));
        brandBox.add(Theme.label("Local AI copilot", Theme.SMALL, Theme.MUTED));
        top.add(brandBox, BorderLayout.WEST);
        chips.setOpaque(false);
        final Theme.Chip ro = new Theme.Chip("READ-ONLY", Theme.ACCENT);
        chipSim.setVisible(false);
        chipWrite.setVisible(gate.isEnabled()); ro.setVisible(!gate.isEnabled());
        chips.add(chipWrite); chips.add(chipCore); chips.add(chipAi); chips.add(chipRobot); chips.add(chipSim); chips.add(ro);
        gate.addListener(new WriteGate.Listener() { public void gateChanged(boolean on) { SwingUtilities.invokeLater(new Runnable() { public void run() { chipWrite.setVisible(gate.isEnabled()); ro.setVisible(!gate.isEnabled()); chips.revalidate(); chips.repaint(); } }); } });
        top.add(chips, BorderLayout.CENTER);
        add(top, BorderLayout.NORTH);

        final TabView tabs = new TabView(BASE);
        tabs.addTab("Chat", chatTab());
        addView(tabs, "Status", "context", new Fmt() { public String f(Object j) { return Views.status(j); } });
        final DiagnosePanel diagnose = new DiagnosePanel(client, textEntry, ProgramFileReader.withDefaults(), gate, this.agent);
        this.diagnosePage = diagnose;
        tabs.addTab("Diagnose", diagnose);
        addView(tabs, "Live", "context", new Fmt() { public String f(Object j) { return Views.live(j); } });
        addView(tabs, "Program", "program/analysis", new Fmt() { public String f(Object j) { return Views.program(j); } });
        addView(tabs, "Installation", "installation/review", new Fmt() { public String f(Object j) { return Views.installation(j); } });
        addView(tabs, "Prot. stop", "protective-stop/report", new Fmt() { public String f(Object j) { return Views.protectiveStop(j); } });
        addView(tabs, "Optimize", "program/analysis", new Fmt() { public String f(Object j) { return Views.program(j); } });
        final AiSetupPanel aiSetupPanel = new AiSetupPanel(client); this.aiSetup = aiSetupPanel;
        tabs.addTab("AI", aiSetupPanel);
        tabs.addTab("Settings", settingsTab());
        tabs.setListener(new TabView.Listener() { public void selected(Component c) { if (c == aiSetupPanel) aiSetupPanel.onShow(); else aiSetupPanel.stop(); if (c == settingsPage) checkConnection(); if (c == diagnose) diagnose.onShow(); refreshCurrent(c); } });
        JLabel note = Theme.label("  Read-only assistant", Theme.SMALL, new Color(0x8A, 0x98, 0xA8));
        note.setBorder(BorderFactory.createEmptyBorder(0, 14, 4, 0));
        tabs.addRailFooter(note);
        add(tabs, BorderLayout.CENTER);
        welcome();
    }

    private interface Fmt { String f(Object json); }

    private static JButton btn(String t) { return Theme.secondary(t); }

    // ---------------- chat ----------------
    private JComponent chatTab() {
        JPanel p = new JPanel(new BorderLayout(0, 10));
        p.setOpaque(false);
        Widgets.Tinted chatCard = new Widgets.Tinted(new BorderLayout(), new Color(0xF8, 0xF9, 0xFB), Theme.LINE);
        chatCard.arc = 18;
        chatCard.setBorder(BorderFactory.createEmptyBorder(8, 12, 8, 6));
        chatCard.add(chat.scroller(), BorderLayout.CENTER);
        p.add(chatCard, BorderLayout.CENTER);
        JPanel south = new JPanel(new BorderLayout(0, 10));
        south.setOpaque(false);
        JPanel sugg = new JPanel(new GridLayout(0, 3, 8, 8));
        sugg.setOpaque(false);
        String[] qs = {"Analyze my robot.", "Explain the current program.", "Review the installation.", "Analyze the last protective stop.", "Find potential cycle-time improvements.", "Explain what is happening in real time."};
        for (final String q : qs) {
            JButton b = Theme.secondary(q);
            b.setFont(Theme.SMALL);
            b.setPreferredSize(new Dimension(180, 44));
            b.addActionListener(new java.awt.event.ActionListener() { public void actionPerformed(java.awt.event.ActionEvent e) { ask(q); } });
            sugg.add(b);
        }
        south.add(sugg, BorderLayout.NORTH);
        Theme.Card row = new Theme.Card(new BorderLayout(8, 0));
        row.setBorder(BorderFactory.createEmptyBorder(8, 10, 8, 10));
        final JButton type = Theme.secondary("Type…");
        type.addActionListener(new java.awt.event.ActionListener() {
            public void actionPerformed(java.awt.event.ActionEvent e) {
                textEntry.request(type, "Ask UR GO", pending, new TextEntry.Callback() { public void onText(String t) { pending = t == null ? "" : t; showPending(); } });
            }
        });
        inputPreview.setFont(BASE);
        inputPreview.setBorder(BorderFactory.createEmptyBorder(0, 8, 0, 8));
        showPending();
        send.addActionListener(new java.awt.event.ActionListener() { public void actionPerformed(java.awt.event.ActionEvent e) { String m = pending.trim(); if (!m.isEmpty()) { pending = ""; showPending(); ask(m); } } });
        stop.addActionListener(new java.awt.event.ActionListener() { public void actionPerformed(java.awt.event.ActionEvent e) { stopRequested = true; client.cancelChat(); } });
        stop.setEnabled(false);
        JButton clear = Theme.secondary("Clear");
        clear.addActionListener(new java.awt.event.ActionListener() {
            public void actionPerformed(java.awt.event.ActionEvent e) {
                chat.clear();
                welcome();
                async(new Callable<Object>() { public Object call() throws Exception { client.clearConversation(); return null; } }, null);
            }
        });
        JPanel buttons = new JPanel(new FlowLayout(FlowLayout.RIGHT, 6, 0));
        buttons.setOpaque(false);
        buttons.add(send); buttons.add(stop); buttons.add(clear);
        row.add(type, BorderLayout.WEST);
        row.add(inputPreview, BorderLayout.CENTER);
        row.add(buttons, BorderLayout.EAST);
        south.add(row, BorderLayout.SOUTH);
        p.add(south, BorderLayout.SOUTH);
        return p;
    }

    private void showPending() {
        boolean empty = pending.trim().isEmpty();
        inputPreview.setText(empty ? "Tap Type… or a suggestion to ask a question" : pending);
        inputPreview.setForeground(empty ? new Color(0xA0, 0xA8, 0xB3) : Theme.TEXT);
    }

    private void welcome() {
        chat.add(ChatView.Kind.ASSISTANT, "Hello, I am UR GO, your local technical assistant. I am read-only: I do not control the robot or any safety function. Ask a question or pick a suggestion below.");
    }

    /** Package-private for tests: the transcript component. */
    /** Test access. */
    Theme.Chip writeChip() { return chipWrite; }
    DiagnosePanel diagnosePage() { return diagnosePage; }

    ChatView chatView() { return chat; }

    private static String sources(Map<String, Object> ev) {
        StringBuilder s = new StringBuilder();
        for (Object c : MiniJson.list(ev, "citations")) {
            s.append(s.length() == 0 ? "Sources: " : "   ");
            s.append('[').append(MiniJson.str(c, "tag", "")).append("] ").append(MiniJson.str(c, "source", ""));
            String sec = MiniJson.str(c, "section", "");
            if (!sec.isEmpty()) s.append(" > ").append(sec);
        }
        return s.toString();
    }

    /** Sends a question and streams the answer into a new assistant bubble. */
    public void ask(final String question) {
        if (busy) return;
        busy = true;
        stopRequested = false;
        send.setEnabled(false);
        stop.setEnabled(true);
        chat.add(ChatView.Kind.USER, question);
        final ChatView.Bubble answer = chat.add(ChatView.Kind.ASSISTANT, null);
        answer.startThinking();
        final boolean[] failed = {false};
        new Thread(new Runnable() {
            public void run() {
                try {
                    client.chat(question, new UrGoClient.ChatListener() {
                        public void onEvent(final Map<String, Object> ev) {
                            final String type = MiniJson.str(ev, "type", "");
                            SwingUtilities.invokeLater(new Runnable() {
                                public void run() {
                                    if ("token".equals(type)) answer.append(MiniJson.str(ev, "text", ""));
                                    else if ("error".equals(type)) { failed[0] = true; error(answer, MiniJson.str(ev, "message", "error")); }
                                    else if ("sources".equals(type)) answer.addFoot(sources(ev));
                                    else if ("done".equals(type)) answer.addFoot(MiniJson.str(ev, "footer", null));
                                }
                            });
                        }
                    });
                } catch (final IOException e) {
                    SwingUtilities.invokeLater(new Runnable() { public void run() { failed[0] = true; error(answer, e.getMessage()); } });
                } finally {
                    busy = false;
                    SwingUtilities.invokeLater(new Runnable() {
                        public void run() {
                            answer.stopThinking();
                            if (stopRequested) { if (answer.text().isEmpty()) answer.append("Stopped."); answer.addFoot("Stopped by user."); }
                            else if (answer.text().isEmpty() && !failed[0]) answer.append("(no answer)");
                            send.setEnabled(true); stop.setEnabled(false);
                        }
                    });
                }
            }
        }, "urgo-chat").start();
    }

    /** Shows an error in a red bubble; an answer bubble that is still empty is replaced by it. */
    private void error(ChatView.Bubble answer, String message) {
        if (answer.text().isEmpty()) chat.remove(answer);
        chat.add(ChatView.Kind.ERROR, message == null ? "error" : message);
    }

    // ---------------- report views ----------------
    private void addView(TabView tabs, final String title, final String path, final Fmt fmt) {
        final ReportPanel p = new ReportPanel(title, SUBTITLES.get(title), new Runnable() { public void run() { load(title, path, fmt); } });
        views.put(title, p);
        p.putClientProperty("load", new Object[]{title, path, fmt});
        tabs.addTab(title, p);
    }

    private static final Map<String, String> SUBTITLES = new LinkedHashMap<String, String>();
    static {
        SUBTITLES.put("Status", "Verified facts about the connected robot and what is unavailable");
        SUBTITLES.put("Live", "Real-time state read from the controller");
        SUBTITLES.put("Program", "Advisory analysis of the current program");
        SUBTITLES.put("Installation", "Installation review - verify on site");
        SUBTITLES.put("Prot. stop", "Report on the last protective stop");
        SUBTITLES.put("Optimize", "Possible cycle-time improvements (advisory only)");
    }

    /** Package-private for tests and the headless renderer. */
    ReportPanel view(String title) { return views.get(title); }

    private void refreshCurrent(Component c) {
        if (c instanceof JComponent) {
            Object[] l = (Object[]) ((JComponent) c).getClientProperty("load");
            if (l != null) load((String) l[0], (String) l[1], (Fmt) l[2]);
        }
    }

    private void load(final String title, final String path, final Fmt fmt) {
        final ReportPanel p = views.get(title);
        p.showLoading();
        async(new Callable<Object>() { public Object call() throws Exception { return fmt.f(client.get(path)); } }, new Sink() {
            public void ok(Object r) { p.showText(String.valueOf(r)); }
            public void fail(String m) { p.showError(m); }
        });
    }

    // ---------------- settings ----------------
    private JComponent settingsTab() {
        final JLabel info = new JLabel(" ");
        info.setFont(BASE);
        final JButton url = btn("Core URL: " + client.getBaseUrl());
        url.addActionListener(new java.awt.event.ActionListener() {
            public void actionPerformed(java.awt.event.ActionEvent e) {
                textEntry.request(url, "UR GO Core URL (e.g. http://192.168.0.50:8765)", client.getBaseUrl(), new TextEntry.Callback() { public void onText(String t) { if (t != null) { client.setBaseUrl(t); if (urlListener != null) urlListener.onUrlChanged(client.getBaseUrl()); url.setText("Core URL: " + client.getBaseUrl()); checkConnection(); } } });
            }
        });
        JButton token = btn("Access token…");
        token.addActionListener(new java.awt.event.ActionListener() { public void actionPerformed(java.awt.event.ActionEvent e) { textEntry.request(token, "UR GO access token (leave empty if none)", "", new TextEntry.Callback() { public void onText(String t) { client.setToken(t); checkConnection(); } }); } });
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
                            public void ok(Object r) { info.setText("Paired. Access token saved."); refreshHeader(); checkConnection(); }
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
        JPanel conn = new JPanel(new GridLayout(0, 2, 10, 10)); conn.setOpaque(false);
        conn.add(find); conn.add(pair); conn.add(url); conn.add(token);
        JPanel ai = new JPanel(new GridLayout(0, 2, 10, 10)); ai.setOpaque(false);
        ai.add(test); ai.add(pickModel);
        JPanel body = new JPanel(); body.setOpaque(false); body.setLayout(new BoxLayout(body, BoxLayout.Y_AXIS));
        JLabel h1 = Theme.label("Connection", BASE.deriveFont(Font.BOLD), Theme.TEXT); h1.setAlignmentX(Component.LEFT_ALIGNMENT); body.add(h1); body.add(Box.createVerticalStrut(8));
        JComponent status = connectionLine(); status.setAlignmentX(Component.LEFT_ALIGNMENT); body.add(status); body.add(Box.createVerticalStrut(10));
        conn.setAlignmentX(Component.LEFT_ALIGNMENT); body.add(conn);
        body.add(Box.createVerticalStrut(18));
        JLabel h2 = Theme.label("Local AI", BASE.deriveFont(Font.BOLD), Theme.TEXT); h2.setAlignmentX(Component.LEFT_ALIGNMENT); body.add(h2); body.add(Box.createVerticalStrut(8)); ai.setAlignmentX(Component.LEFT_ALIGNMENT); body.add(ai);
        body.add(Box.createVerticalStrut(14));
        info.setForeground(Theme.MUTED);
        info.setAlignmentX(Component.LEFT_ALIGNMENT); body.add(info);
        JPanel wrap = new JPanel(new BorderLayout()); wrap.setOpaque(false);
        wrap.add(body, BorderLayout.NORTH);
        settingsPage = Theme.page("Settings", "Where the UR GO box is and how to reach it", wrap, null);
        return settingsPage;
    }

    /** "Core reachable · Token OK · hint" line with a re-check button; refreshed whenever the connection changes. */
    private JComponent connectionLine() {
        JPanel chipsRow = new JPanel(new FlowLayout(FlowLayout.LEFT, 0, 0)); chipsRow.setOpaque(false);
        JButton check = Theme.secondary("Check connection");
        check.setFont(Theme.SMALL);
        check.setPreferredSize(new Dimension(170, 34));
        check.addActionListener(new java.awt.event.ActionListener() { public void actionPerformed(java.awt.event.ActionEvent e) { checkConnection(); } });
        chipsRow.add(connCore); chipsRow.add(Box.createHorizontalStrut(8)); chipsRow.add(connToken); chipsRow.add(Box.createHorizontalStrut(8)); chipsRow.add(check);
        JPanel line = new JPanel(new BorderLayout(0, 6)); line.setOpaque(false);
        line.add(chipsRow, BorderLayout.NORTH);
        connHint.setBorder(BorderFactory.createEmptyBorder(0, 4, 0, 0));
        line.add(connHint, BorderLayout.CENTER);
        return line;
    }

    private void checkConnection() {
        connCore.set("Core: checking…", Theme.MUTED);
        async(new Callable<Object>() { public Object call() { return ConnectionStatus.check(client); } }, new Sink() {
            public void ok(Object r) { showConnection((ConnectionStatus) r); }
            public void fail(String m) { connCore.set("Core: check failed", Theme.BAD); connHint.setText(m); }
        });
    }

    void showConnection(ConnectionStatus st) {
        connCore.set(st.core, st.coreColor);
        connToken.set(st.token, st.tokenColor);
        connHint.setText(st.hint.isEmpty() ? " " : st.hint);
        connHint.setForeground(st.tokenColor == Theme.BAD ? Theme.BAD : Theme.MUTED);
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
                checkConnection();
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
        agent.start();   // does nothing but a slow ping while the local switch is OFF
        poll = new javax.swing.Timer(3000, new java.awt.event.ActionListener() {
            public void actionPerformed(java.awt.event.ActionEvent e) {
                refreshHeader();
                if (++pollCount % 4 == 0 && diagnosePage != null && diagnosePage.isShowing()) diagnosePage.refreshWriteStatus();
            }
        });
        poll.start();
    }

    public void stopPolling() { agent.stop(); if (aiSetup != null) aiSetup.stop(); if (poll != null) { poll.stop(); poll = null; } }

    private void refreshHeader() {
        async(new Callable<Object>() { public Object call() throws Exception { return client.status(); } }, new Sink() {
            public void ok(Object r) { showChips(r); }
            public void fail(String m) {
                chipCore.set("Core unreachable", Theme.BAD);
                chipAi.set("AI: -", Theme.MUTED); chipRobot.set("Robot: -", Theme.MUTED); chipSim.setVisible(false);
                chips.setToolTipText("UR GO Core unreachable - " + m);
                chips.revalidate(); chips.repaint();
                if (!autoDiscovered) { autoDiscovered = true; discoverNow(null, null); }   // once: the box may simply be at another address
            }
        });
    }

    private void showChips(Object st) {
        chipCore.set("Core online", Theme.OK);
        boolean aiUp = Boolean.TRUE.equals(MiniJson.path(st, "ai.reachable"));
        chipAi.set(aiUp ? "AI: " + MiniJson.str(st, "ai.model", "no model") : "AI offline", aiUp ? Theme.OK : Theme.BAD);
        String rtde = MiniJson.str(st, "robot.connection.rtde.state", "?");
        if ("connected".equals(rtde)) {
            String rm = MiniJson.str(st, "robot.robotMode", null);
            chipRobot.set("Robot: " + MiniJson.str(st, "robot.model", "connected") + (rm == null ? "" : "  " + rm + " / " + MiniJson.str(st, "robot.safetyMode", "?")), Theme.OK);
        } else chipRobot.set("Robot: " + rtde, Theme.WARN);
        chipSim.setVisible("simulated".equals(MiniJson.str(st, "robot.dataOrigin", "")));
        chips.setToolTipText(Views.header(st));
        chips.revalidate(); chips.repaint();
    }
}
