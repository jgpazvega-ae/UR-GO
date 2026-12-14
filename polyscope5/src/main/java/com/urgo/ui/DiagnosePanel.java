package com.urgo.ui;

import com.urgo.client.MiniJson;
import com.urgo.client.ProgramFileReader;
import com.urgo.client.UrGoClient;
import com.urgo.client.WriteAgent;
import com.urgo.client.WriteGate;

import javax.swing.*;
import java.awt.*;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * "Diagnose" page: one big button runs a visible three-step check (robot data via the Core, program files read from the
 * controller disk and copied to the Core, summary), then "Back up now" stores an immutable backup on the Core.
 * Read-only toward the robot: this page never writes, moves or deletes anything on the controller. All network and disk
 * I/O runs on worker threads; the Swing components are only touched on the EDT.
 */
final class DiagnosePanel extends JPanel {
    static final String READ_ONLY_NOTE = "Read-only: originals on the robot are never modified. Changes are made on copies.";
    static final String WORK_COPY_HINT = "To change a program, create a work copy in the UR GO web UI (Backups > Work copy); the new file is transferred to the robot manually.";
    private static final long STAGE_FRESH_MS = 10 * 60 * 1000L;   // the Core drops staged files after 15 minutes
    private static final Font SECTION = Theme.BASE.deriveFont(Font.BOLD, 19f);
    private static final Font VALUE = Theme.BASE.deriveFont(17f);

    enum State { PENDING, RUNNING, OK, WARN, BAD }

    private final UrGoClient client;
    private final TextEntry textEntry;
    private final ProgramFileReader reader;

    private final JButton diagnoseBtn = Theme.primary("Diagnose robot");
    private final JButton backupBtn = Theme.primary("Back up now");
    private final JButton labelBtn = Theme.secondary("Label: none");
    private final JButton refreshBtn = Theme.secondary("Refresh");
    private final StepRow[] steps = {
        new StepRow("1  Read robot data"), new StepRow("2  Read program files on controller"), new StepRow("3  Summary")
    };
    private final JPanel summaryBody = column();
    private final Theme.Card summaryCard = new Theme.Card(new BorderLayout());
    private final JPanel backupBody = column();
    private final JPanel listBody = column();
    private final JLabel listInfo = Theme.label(" ", Theme.SMALL, Theme.MUTED);
    private final Widgets.Column body = new Widgets.Column();

    private volatile boolean busy;
    private volatile long stagedAt;
    private volatile String lastLocalMissing = "";
    private String label = "";

    // --- Corrections (guarded "save NEW files on this controller")
    static final String GATE_TITLE = "Allow UR GO to save NEW files on this controller";
    static final String GATE_DIALOG = "UR GO will be allowed to create NEW program and installation files on this controller when you have approved them in the UR GO web UI.\n\n"
        + "Hard limits that cannot be changed:\n"
        + " - Only NEW files are created. An existing file is never overwritten, renamed, moved or deleted.\n"
        + " - The safety configuration is never modified.\n"
        + " - No commands are sent to the robot (no play, stop, load, power or unlock). You load the new file yourself.\n"
        + " - Nothing is written unless the Core write mode is on, the robot is live, not stopped, safety NORMAL and no program is running.\n"
        + " - Every change is audited. AI-generated files are not validated on a robot: review and test in simulation first.\n\n"
        + "Allow saving new files on this controller?";
    static final String AI_LABEL = "AI-generated, not validated on a robot: review and test in simulation before running.";

    /** Asks the person at the pendant; the default shows a modal dialog. Replaceable for tests. */
    interface Confirm { boolean ask(Component parent, String title, String message); }
    private Confirm confirm = new Confirm() {
        public boolean ask(Component parent, String title, String message) {
            return JOptionPane.showConfirmDialog(parent, message, title, JOptionPane.YES_NO_OPTION, JOptionPane.WARNING_MESSAGE) == JOptionPane.YES_OPTION;
        }
    };
    private final WriteGate gate;
    private final WriteAgent agent;
    private final JButton gateBtn = Theme.secondary("");
    private final JPanel writeBody = column();
    private final JPanel writeLog = column();
    private volatile boolean writeLoading;

    DiagnosePanel(UrGoClient client, TextEntry textEntry, ProgramFileReader reader) { this(client, textEntry, reader, WriteGate.inMemory(), null); }

    DiagnosePanel(UrGoClient client, TextEntry textEntry, ProgramFileReader reader, WriteGate gate, WriteAgent agent) {
        super(new BorderLayout(0, 12));
        this.client = client; this.textEntry = textEntry; this.reader = reader;
        this.gate = gate; this.agent = agent;
        setOpaque(false);
        JPanel head = new JPanel(new GridLayout(0, 1, 0, 2));
        head.setOpaque(false);
        head.add(Theme.label("Diagnose", Theme.TITLE, Theme.TEXT));
        head.add(Theme.label("Check the robot, copy its program files and keep a verified backup", Theme.SMALL, Theme.MUTED));
        add(head, BorderLayout.NORTH);

        // --- diagnose card
        Theme.Card diag = new Theme.Card(new BorderLayout(0, 12));
        diagnoseBtn.setFont(Theme.BASE.deriveFont(Font.BOLD, 22f));
        diagnoseBtn.setPreferredSize(new Dimension(340, 68));
        diagnoseBtn.addActionListener(new java.awt.event.ActionListener() { public void actionPerformed(java.awt.event.ActionEvent e) { diagnose(); } });
        JPanel bar = new JPanel(new FlowLayout(FlowLayout.LEFT, 0, 0)); bar.setOpaque(false); bar.add(diagnoseBtn);
        diag.add(bar, BorderLayout.NORTH);
        JPanel stepCol = column();
        for (StepRow s : steps) stepCol.add(left(s));
        diag.add(stepCol, BorderLayout.CENTER);
        body.add(left(diag));

        // --- summary card (hidden until a diagnostic exists)
        summaryCard.add(summaryBody, BorderLayout.CENTER);
        summaryCard.setVisible(false);
        body.add(Box.createVerticalStrut(12)); body.add(left(summaryCard));

        // --- backup card
        Theme.Card backup = new Theme.Card(new BorderLayout(0, 10));
        backupBtn.setFont(Theme.BASE.deriveFont(Font.BOLD, 20f));
        backupBtn.setPreferredSize(new Dimension(260, 60));
        backupBtn.addActionListener(new java.awt.event.ActionListener() { public void actionPerformed(java.awt.event.ActionEvent e) { backup(); } });
        labelBtn.setPreferredSize(new Dimension(300, 60));
        labelBtn.addActionListener(new java.awt.event.ActionListener() {
            public void actionPerformed(java.awt.event.ActionEvent e) {
                textEntry.request(labelBtn, "Backup label (optional, max 80 characters)", label, new TextEntry.Callback() {
                    public void onText(String t) { label = t == null ? "" : t.trim(); if (label.length() > 80) label = label.substring(0, 80); labelBtn.setText(label.isEmpty() ? "Label: none" : "Label: " + label); }
                });
            }
        });
        JPanel brow = new JPanel(new FlowLayout(FlowLayout.LEFT, 0, 0)); brow.setOpaque(false); brow.add(backupBtn); brow.add(Box.createHorizontalStrut(10)); brow.add(labelBtn);
        JPanel btop = column();
        btop.add(left(Theme.label("Backup", SECTION, Theme.TEXT)));
        btop.add(Box.createVerticalStrut(6));
        btop.add(left(brow));
        backup.add(btop, BorderLayout.NORTH);
        backupBody.add(left(line(null, "A backup copies the robot data and program files into an immutable archive on the UR GO box.", Theme.MUTED)));
        backup.add(backupBody, BorderLayout.CENTER);
        body.add(Box.createVerticalStrut(12)); body.add(left(backup));

        // --- previous backups
        Theme.Card list = new Theme.Card(new BorderLayout(0, 8));
        JPanel lhead = new JPanel(new BorderLayout(10, 0)); lhead.setOpaque(false);
        lhead.add(Theme.label("Previous backups", SECTION, Theme.TEXT), BorderLayout.WEST);
        refreshBtn.setPreferredSize(new Dimension(130, 46));
        refreshBtn.addActionListener(new java.awt.event.ActionListener() { public void actionPerformed(java.awt.event.ActionEvent e) { loadBackups(); } });
        JPanel rr = new JPanel(new FlowLayout(FlowLayout.RIGHT, 10, 0)); rr.setOpaque(false); rr.add(listInfo); rr.add(refreshBtn);
        lhead.add(rr, BorderLayout.EAST);
        list.add(lhead, BorderLayout.NORTH);
        list.add(listBody, BorderLayout.CENTER);
        body.add(Box.createVerticalStrut(12)); body.add(left(list));
        body.add(Box.createVerticalStrut(12)); body.add(left(correctionsCard()));
        body.setBorder(BorderFactory.createEmptyBorder(0, 0, 8, 4));
        add(Widgets.scroll(body), BorderLayout.CENTER);

        // --- permanent read-only note
        Widgets.Tinted note = new Widgets.Tinted(new BorderLayout(), Widgets.ACCENT_TINT, Widgets.mix(Color.WHITE, Theme.ACCENT, 0.5f));
        note.setBorder(BorderFactory.createEmptyBorder(10, 14, 10, 14));
        note.add(new Widgets.WrapText(READ_ONLY_NOTE, Theme.BASE.deriveFont(Font.BOLD, 16f), Theme.ACCENT_DK), BorderLayout.CENTER);
        add(note, BorderLayout.SOUTH);
    }

    // ---------------- helpers ----------------
    private static JPanel column() { JPanel p = new JPanel(); p.setOpaque(false); p.setLayout(new BoxLayout(p, BoxLayout.Y_AXIS)); return p; }
    private static <T extends JComponent> T left(T c) { c.setAlignmentX(Component.LEFT_ALIGNMENT); return c; }
    private static ReportPanel.Line line(String key, String value, Color c) { return new ReportPanel.Line(key, key == null ? 0 : 170, value, VALUE, c, null, null, false); }
    private static ReportPanel.Line row(String key, String value) { return new ReportPanel.Line(key, 170, value, VALUE, Theme.TEXT, null, null, false); }

    private void refresh(JComponent c) { c.revalidate(); c.repaint(); body.revalidate(); body.repaint(); }

    private static void ui(Runnable r) { if (SwingUtilities.isEventDispatchThread()) r.run(); else SwingUtilities.invokeLater(r); }

    boolean isBusy() { return busy; }
    JButton diagnoseButton() { return diagnoseBtn; }
    JButton backupButton() { return backupBtn; }
    State stepState(int i) { return steps[i].state; }
    String stepDetail(int i) { return steps[i].detail; }

    /** Called when the page is shown. */
    void onShow() { loadBackups(); refreshWriteStatus(); }

    void setConfirm(Confirm c) { this.confirm = c; }
    JButton gateButton() { return gateBtn; }
    String writeText() { StringBuilder b = new StringBuilder(); texts(writeBody, b); texts(writeLog, b); return b.toString(); }

    // ---------------- corrections: local switch + Core write status + log ----------------
    private JComponent correctionsCard() {
        Theme.Card card = new Theme.Card(new BorderLayout(0, 10));
        JPanel top = column();
        top.add(left(Theme.label("Corrections", SECTION, Theme.TEXT)));
        top.add(Box.createVerticalStrut(4));
        top.add(left(line(null, "UR GO can save corrected programs as NEW files on this controller. Off by default. Existing files are never changed.", Theme.MUTED)));
        top.add(Box.createVerticalStrut(8));
        gateBtn.setFont(Theme.BASE.deriveFont(Font.BOLD, 19f));
        gateBtn.setPreferredSize(new Dimension(640, 60));
        gateBtn.addActionListener(new java.awt.event.ActionListener() { public void actionPerformed(java.awt.event.ActionEvent e) { toggleGate(); } });
        JPanel g = new JPanel(new FlowLayout(FlowLayout.LEFT, 0, 0)); g.setOpaque(false); g.add(gateBtn);
        top.add(left(g));
        card.add(top, BorderLayout.NORTH);
        JPanel mid = column();
        mid.add(writeBody);
        mid.add(Box.createVerticalStrut(8));
        mid.add(left(Theme.label("Files written", Theme.BASE.deriveFont(Font.BOLD), Theme.TEXT)));
        mid.add(writeLog);
        card.add(mid, BorderLayout.CENTER);
        showGate();
        showWriteStatus(null, null);
        showLog();
        if (agent != null) agent.addListener(new WriteAgent.Listener() { public void changed() { ui(new Runnable() { public void run() { showLog(); } }); } });
        gate.addListener(new WriteGate.Listener() { public void gateChanged(boolean on) { ui(new Runnable() { public void run() { showGate(); } }); } });
        return card;
    }

    private void showGate() {
        boolean on = gate.isEnabled();
        gateBtn.setText(on ? "Saving NEW files is ALLOWED - tap to turn off" : GATE_TITLE + ": OFF");
    }

    /** Turning ON needs the confirmation dialog stating the hard limits; turning OFF is immediate. */
    void toggleGate() {
        if (gate.isEnabled()) { gate.set(false); showGate(); refreshWriteStatus(); return; }
        if (!confirm.ask(this, GATE_TITLE, GATE_DIALOG)) return;
        gate.set(true); showGate(); refreshWriteStatus();
    }

    /** Asks the Core for /api/write/status on a worker thread (the Core also learns the switch state from the agent's ping). */
    void refreshWriteStatus() {
        if (writeLoading) return;
        writeLoading = true;
        new Thread(new Runnable() {
            public void run() {
                Object st = null; String err = null;
                try { st = client.writeStatus(); } catch (IOException e) { err = e.getMessage(); } catch (RuntimeException e) { err = String.valueOf(e); }
                final Object fs = st; final String fe = err;
                ui(new Runnable() { public void run() { writeLoading = false; showWriteStatus(fs, fe); } });
            }
        }, "urgo-write-status").start();
    }

    void showWriteStatus(Object st, String err) {
        writeBody.removeAll();
        if (err != null) writeBody.add(left(line(null, "Core write status unavailable: " + err, Theme.BAD)));
        else if (st == null) writeBody.add(left(line(null, "Core write status: not loaded yet.", Theme.MUTED)));
        else {
            boolean en = Boolean.TRUE.equals(MiniJson.path(st, "enabled"));
            String by = MiniJson.str(st, "enabledBy", null), blocked = MiniJson.str(st, "blocked", null);
            writeBody.add(left(new ReportPanel.Line("Core write mode", 170, en ? "enabled" + (by == null ? "" : " by " + by) : "disabled", VALUE, Theme.TEXT, en ? "ok" : "info", null, false)));
            writeBody.add(left(new ReportPanel.Line("Delivery", 170, blocked == null ? (en && gate.isEnabled() ? "ready (waiting for approved files)" : "not blocked") : "blocked: " + blocked, VALUE, Theme.TEXT, blocked == null ? null : "warning", null, false)));
            List<Object> q = MiniJson.list(st, "queue");
            writeBody.add(left(row("Queue", q.isEmpty() ? "empty" : q.size() + (q.size() == 1 ? " file" : " files"))));
            for (int i = 0; i < q.size() && i < 5; i++) writeBody.add(left(new ReportPanel.Line("•", 18, MiniJson.str(q.get(i), "name", "?") + "  -  " + MiniJson.str(q.get(i), "status", "?"), VALUE, Theme.TEXT, null, null, false)));
        }
        writeBody.add(Box.createVerticalStrut(6));
        writeBody.add(left(Widgets.banner(AI_LABEL, false)));
        refresh(writeBody);
    }

    void showLog() {
        writeLog.removeAll();
        List<WriteAgent.Entry> l = agent == null ? new ArrayList<WriteAgent.Entry>() : agent.log();
        if (l.isEmpty()) writeLog.add(left(line(null, "No files written yet.", Theme.MUTED)));
        for (int i = l.size() - 1; i >= 0 && i >= l.size() - 8; i--) {
            WriteAgent.Entry e = l.get(i);
            String when = new java.text.SimpleDateFormat("yyyy-MM-dd HH:mm:ss").format(new java.util.Date(e.atMs));
            writeLog.add(left(new ReportPanel.Line(when, 170, e.ok ? "Saved NEW file " + e.path : "Not written: " + e.name + " - " + e.message, VALUE, Theme.TEXT, e.ok ? "ok" : "failed", null, false)));
        }
        refresh(writeLog);
    }

    /** One step row: status dot in the left inset, title + wrapped detail. */
    static final class StepRow extends JPanel {
        State state = State.PENDING;
        String detail = "";
        private final String title;
        private ReportPanel.Line line;
        StepRow(String title) {
            super(new BorderLayout());
            this.title = title;
            setOpaque(false);
            setBorder(BorderFactory.createEmptyBorder(2, 38, 2, 0));
            set(State.PENDING, "");
        }
        void set(State s, String d) {
            state = s; detail = d == null ? "" : d;
            if (line != null) remove(line);
            String shown = detail.isEmpty() ? (s == State.PENDING ? "waiting" : s == State.RUNNING ? "running..." : "") : detail;
            line = new ReportPanel.Line(title, 300, shown, VALUE, s == State.PENDING ? Theme.MUTED : Theme.TEXT, null, null, false);
            add(line, BorderLayout.CENTER);
            revalidate(); repaint();
        }
        @Override protected void paintComponent(Graphics g0) {
            Graphics2D g = Theme.aa(g0);
            Color c = state == State.OK ? Theme.OK : state == State.WARN ? Theme.WARN : state == State.BAD ? Theme.BAD : state == State.RUNNING ? Theme.ACCENT : new Color(0xC3, 0xCA, 0xD3);
            int cy = 12;
            if (state == State.PENDING) { g.setColor(c); g.setStroke(new BasicStroke(2f)); g.drawOval(6, cy - 8, 16, 16); }
            else {
                g.setColor(Widgets.mix(Color.WHITE, c, 0.25f)); g.fillOval(3, cy - 11, 22, 22);
                g.setColor(c); g.fillOval(7, cy - 7, 14, 14);
                if (state == State.OK) { g.setColor(Color.WHITE); g.setStroke(new BasicStroke(2.2f, BasicStroke.CAP_ROUND, BasicStroke.JOIN_ROUND)); g.drawPolyline(new int[]{10, 13, 18}, new int[]{cy, cy + 3, cy - 3}, 3); }
                else if (state == State.WARN || state == State.BAD) { g.setColor(Color.WHITE); g.fillRect(13, cy - 4, 2, 5); g.fillRect(13, cy + 3, 2, 2); }
            }
            g.dispose();
        }
    }

    // ---------------- diagnose ----------------
    private void setBusy(boolean b) { busy = b; diagnoseBtn.setEnabled(!b); backupBtn.setEnabled(!b); }

    /** Runs the three steps on a worker thread. No-op while another run is active. */
    void diagnose() {
        if (busy) return;
        setBusy(true);
        for (StepRow s : steps) s.set(State.PENDING, "");
        summaryCard.setVisible(false);
        steps[0].set(State.RUNNING, "Asking the UR GO Core (read-only)...");
        new Thread(new Runnable() { public void run() { runDiagnose(); } }, "urgo-diagnose").start();
    }

    private void step(final int i, final State s, final String d) { ui(new Runnable() { public void run() { steps[i].set(s, d); } }); }

    private void runDiagnose() {
        try {
            Object diag;
            try { diag = client.diagnosticRun(); }
            catch (IOException e) {
                step(0, State.BAD, e.getMessage());
                step(1, State.PENDING, "not started"); step(2, State.PENDING, "not started");
                return;
            }
            final Object d = diag;
            String overall = MiniJson.str(d, "overall", "?");
            int ok = 0, n = 0;
            for (Object s : MiniJson.list(d, "steps")) { n++; if ("ok".equals(MiniJson.str(s, "status", ""))) ok++; }
            step(0, "ok".equals(overall) ? State.OK : State.WARN, "Result: " + overall + (n > 0 ? "  (" + ok + " of " + n + " sources fully read)" : ""));

            step(1, State.RUNNING, "Reading files from the controller disk (read-only)...");
            Staged st = readAndUpload();
            step(1, st.state, st.text);
            lastLocalMissing = st.missing;

            final boolean hasMissing = !MiniJson.list(d, "missing").isEmpty() || !st.skipped.isEmpty();
            boolean warn = hasMissing;
            for (Object f : MiniJson.list(d, "findings")) if ("warning".equals(MiniJson.str(f, "severity", ""))) warn = true;
            final State fin = warn ? State.WARN : State.OK;
            final List<String> extra = st.skipped;
            ui(new Runnable() { public void run() { showSummary(d, extra); steps[2].set(fin, "See the summary below."); } });
        } catch (final RuntimeException e) {
            step(2, State.BAD, String.valueOf(e));
        } finally {
            ui(new Runnable() { public void run() { setBusy(false); } });
        }
    }

    /** Outcome of reading + uploading program files. */
    private static final class Staged { State state; String text; String missing = ""; List<String> skipped = new ArrayList<String>(); int staged; }

    /** Reads program files (read-only) and uploads copies to the Core. Never throws. */
    private Staged readAndUpload() {
        Staged s = new Staged();
        ProgramFileReader.Result r;
        try { r = reader.scan(); }
        catch (RuntimeException e) { s.state = State.WARN; s.text = "Could not read the controller disk: " + e.getMessage(); s.skipped.add("Program files on the controller (disk not readable)"); return s; }
        s.skipped.addAll(r.skipped);
        if (r.files.isEmpty()) {
            s.state = State.WARN;
            s.text = r.scannedDirs.isEmpty() ? "No program folder found on this controller (looked in /programs, /ursim/programs, ~/programs)." : "No program files found in " + join(r.scannedDirs) + ".";
            if (r.scannedDirs.isEmpty()) s.skipped.add("Program files on the controller (no program folder found)");
            s.missing = join(s.skipped);
            return s;
        }
        try {
            Map<String, Object> up = client.uploadFiles(r.files, "urcap");
            s.staged = (int) Double.parseDouble(MiniJson.str(up, "total", "0"));
            List<Object> rej = MiniJson.list(up, "rejected");
            StringBuilder t = new StringBuilder("Read " + r.files.size() + " file" + (r.files.size() == 1 ? "" : "s") + " (" + kb(r.totalBytes()) + "), copied to the Core.");
            if (!rej.isEmpty()) {
                t.append(" Rejected by the Core: ");
                for (int i = 0; i < rej.size() && i < 3; i++) { t.append(i > 0 ? ", " : "").append(MiniJson.str(rej.get(i), "name", "?")); s.skipped.add(MiniJson.str(rej.get(i), "name", "?") + ": " + MiniJson.str(rej.get(i), "reason", "rejected")); }
                if (rej.size() > 3) t.append(" +").append(rej.size() - 3);
            }
            if (!r.skipped.isEmpty()) t.append(" Skipped ").append(r.skipped.size()).append(" (size/count limits).");
            s.state = rej.isEmpty() && r.skipped.isEmpty() ? State.OK : State.WARN;
            s.text = t.toString();
            stagedAt = System.currentTimeMillis();
        } catch (IOException e) {
            s.state = State.BAD; s.text = "Upload to the Core failed: " + e.getMessage();
            s.skipped.add("Program files were found but could not be copied to the Core");
        }
        s.missing = join(s.skipped);
        return s;
    }

    private static String join(List<String> l) { StringBuilder b = new StringBuilder(); for (String x : l) b.append(b.length() == 0 ? "" : "; ").append(x); return b.toString(); }

    static String kb(long bytes) { return bytes < 1024 * 1024 ? Math.max(1, (bytes + 1023) / 1024) + " KB" : String.format(java.util.Locale.ROOT, "%.1f MB", bytes / 1048576.0); }

    // ---------------- summary ----------------
    void showSummary(Object d, List<String> localMissing) {
        summaryBody.removeAll();
        summaryBody.add(left(Theme.label("Summary", SECTION, Theme.TEXT)));
        summaryBody.add(Box.createVerticalStrut(6));
        if ("simulated".equals(MiniJson.str(d, "summary.dataOrigin", ""))) summaryBody.add(left(Widgets.banner("SIMULATED DATA - not a physical robot", false)));
        String model = MiniJson.str(d, "summary.robotModel", null), sw = MiniJson.str(d, "summary.software", null), serial = MiniJson.str(d, "summary.serial", null);
        summaryBody.add(left(row("Robot", (model == null ? "unavailable" : model) + (sw == null ? "" : "  -  " + sw))));
        if (serial != null) summaryBody.add(left(row("Serial", serial)));
        summaryBody.add(left(row("Mode", MiniJson.str(d, "summary.robotMode", "?") + " / " + MiniJson.str(d, "summary.safetyMode", "?"))));
        String prog = MiniJson.str(d, "summary.programName", null);
        summaryBody.add(left(row("Program", (prog == null ? "none loaded" : prog) + "  (" + MiniJson.str(d, "summary.programContext", "none") + ")")));
        summaryBody.add(left(row("Messages", MiniJson.str(d, "summary.controllerMessages", "0") + " controller messages, " + MiniJson.str(d, "summary.protectiveStops", "0") + " protective stops")));
        List<Object> findings = MiniJson.list(d, "findings");
        summaryBody.add(Box.createVerticalStrut(10));
        summaryBody.add(left(Theme.label("Findings", SECTION, Theme.TEXT)));
        if (findings.isEmpty()) summaryBody.add(left(line(null, "No findings.", Theme.MUTED)));
        for (Object f : findings) {
            String title = MiniJson.str(f, "title", "?"), detail = MiniJson.str(f, "detail", "");
            summaryBody.add(left(new ReportPanel.Line(null, 0, detail.isEmpty() ? title : title + " - " + detail, VALUE, Theme.TEXT, MiniJson.str(f, "severity", "info"), null, false)));
        }
        List<String> missing = new ArrayList<String>();
        for (Object m : MiniJson.list(d, "missing")) missing.add(String.valueOf(m));
        missing.addAll(localMissing);
        summaryBody.add(Box.createVerticalStrut(10));
        summaryBody.add(left(Theme.label("Could not be read", SECTION, Theme.TEXT)));
        if (missing.isEmpty()) summaryBody.add(left(line(null, "Nothing missing.", Theme.MUTED)));
        for (String m : missing) summaryBody.add(left(new ReportPanel.Line("•", 18, m, VALUE, Theme.TEXT, null, null, false)));
        summaryCard.setVisible(true);
        refresh(summaryBody);
    }

    // ---------------- backup ----------------
    /** Creates a backup (staging the program files first when none were copied recently). */
    void backup() {
        if (busy) return;
        setBusy(true);
        backupBody.removeAll();
        backupBody.add(left(line(null, "Creating backup...", Theme.MUTED)));
        refresh(backupBody);
        final String lbl = label;
        new Thread(new Runnable() {
            public void run() {
                Object rec = null; String err = null; String note = "";
                try {
                    if (System.currentTimeMillis() - stagedAt > STAGE_FRESH_MS) {
                        Staged st = readAndUpload();
                        if (st.state == State.BAD) note = st.text;
                    }
                    rec = client.createBackup(lbl);
                    stagedAt = 0;
                } catch (IOException e) { err = e.getMessage(); }
                catch (RuntimeException e) { err = String.valueOf(e); }
                final Object r = rec; final String e = err, n = note;
                ui(new Runnable() { public void run() { if (e != null) showBackupError(e); else showBackup(r, n); setBusy(false); if (e == null) loadBackups(); } });
            }
        }, "urgo-backup").start();
    }

    void showBackupError(String msg) {
        backupBody.removeAll();
        backupBody.add(left(Widgets.banner("Backup failed: " + msg, true)));
        refresh(backupBody);
    }

    void showBackup(Object r, String note) {
        backupBody.removeAll();
        boolean verified = Boolean.TRUE.equals(MiniJson.path(r, "verified"));
        backupBody.add(left(new ReportPanel.Line("Backup id", 170, MiniJson.str(r, "id", "?"), VALUE.deriveFont(Font.BOLD), Theme.TEXT, null, null, true)));
        backupBody.add(left(row("Files", MiniJson.str(r, "fileCount", "0") + " (" + kb((long) Double.parseDouble(MiniJson.str(r, "bytes", "0"))) + ")")));
        String lb = MiniJson.str(r, "label", "");
        if (!lb.isEmpty()) backupBody.add(left(row("Label", lb)));
        backupBody.add(left(new ReportPanel.Line("Verified", 170, verified ? "yes - every file was re-read and its checksum matches" : "no - the stored copy could not be verified", VALUE, Theme.TEXT, verified ? "ok" : "failed", null, false)));
        List<Object> missing = MiniJson.list(r, "missing");
        if (!missing.isEmpty()) {
            backupBody.add(Box.createVerticalStrut(6));
            backupBody.add(left(Theme.label("Not included", Theme.BASE.deriveFont(Font.BOLD), Theme.TEXT)));
            for (Object m : missing) backupBody.add(left(new ReportPanel.Line("•", 18, String.valueOf(m), VALUE, Theme.TEXT, null, null, false)));
        }
        if (!note.isEmpty()) backupBody.add(left(line(null, note, Theme.MUTED)));
        backupBody.add(Box.createVerticalStrut(8));
        backupBody.add(left(Widgets.banner(WORK_COPY_HINT, false)));
        refresh(backupBody);
    }

    // ---------------- previous backups ----------------
    /** Loads the list of previous backups. */
    void loadBackups() {
        listInfo.setText("Loading...");
        new Thread(new Runnable() {
            public void run() {
                List<Object> l = null; String err = null;
                try { l = client.listBackups(); } catch (IOException e) { err = e.getMessage(); }
                final List<Object> fl = l; final String fe = err;
                ui(new Runnable() { public void run() { if (fe != null) showListError(fe); else showBackups(fl); } });
            }
        }, "urgo-backups").start();
    }

    void showListError(String msg) {
        listInfo.setText("Update failed");
        listBody.removeAll();
        listBody.add(left(line(null, "Could not load the backups: " + msg, Theme.BAD)));
        refresh(listBody);
    }

    void showBackups(List<Object> backups) {
        listInfo.setText(backups.size() + (backups.size() == 1 ? " backup" : " backups"));
        listBody.removeAll();
        if (backups.isEmpty()) listBody.add(left(line(null, "No backups yet. Tap Back up now.", Theme.MUTED)));
        for (int i = 0; i < backups.size(); i++) listBody.add(left(new BackupRow(backups.get(i), i < backups.size() - 1)));
        refresh(listBody);
    }

    /** One backup: description, Verify button on the right (placed in the right inset) and the verification result below. */
    final class BackupRow extends JPanel {
        final String id;
        final JButton verify = Theme.secondary("Verify");
        private final JPanel main = column();
        private final JLabel result = Theme.label(" ", Theme.SMALL, Theme.MUTED);
        private final boolean divider;
        private static final int SIDE = 140;

        BackupRow(Object b, boolean divider) {
            super(null);
            this.divider = divider;
            id = MiniJson.str(b, "id", "");
            setOpaque(false);
            setBorder(BorderFactory.createEmptyBorder(8, 0, 8, SIDE));
            String lb = MiniJson.str(b, "label", "");
            String robot = MiniJson.str(b, "robotModel", null);
            main.add(left(new ReportPanel.Line(null, 0, id + (lb.isEmpty() ? "" : "  -  " + lb), VALUE.deriveFont(Font.BOLD), Theme.TEXT, null, null, false)));
            main.add(left(new ReportPanel.Line(null, 0, MiniJson.str(b, "createdAt", "?").replace('T', ' ') + "  |  " + MiniJson.str(b, "fileCount", "0") + " files, " + kb((long) Double.parseDouble(MiniJson.str(b, "bytes", "0"))) + (robot == null ? "" : "  |  " + robot), Theme.SMALL.deriveFont(15f), Theme.MUTED, null, null, false)));
            result.setBorder(BorderFactory.createEmptyBorder(2, 0, 0, 0));
            main.add(left(result));
            verify.setPreferredSize(new Dimension(SIDE - 14, 46));
            verify.addActionListener(new java.awt.event.ActionListener() { public void actionPerformed(java.awt.event.ActionEvent e) { verifyNow(); } });
            add(main); add(verify);
        }

        void verifyNow() {
            verify.setEnabled(false);
            result.setForeground(Theme.MUTED); result.setText("Verifying...");
            new Thread(new Runnable() {
                public void run() {
                    Object r = null; String err = null;
                    try { r = client.verifyBackup(id); } catch (IOException e) { err = e.getMessage(); }
                    final Object fr = r; final String fe = err;
                    ui(new Runnable() { public void run() { showVerify(fr, fe); } });
                }
            }, "urgo-verify").start();
        }

        void showVerify(Object r, String err) {
            verify.setEnabled(true);
            if (err != null) { result.setForeground(Theme.BAD); result.setText("Verify failed: " + err); return; }
            boolean ok = Boolean.TRUE.equals(MiniJson.path(r, "ok"));
            if (ok) { result.setForeground(Theme.OK); result.setText("Verified: yes (" + MiniJson.str(r, "checked", "0") + " files checked)"); }
            else {
                List<Object> pr = MiniJson.list(r, "problems");
                StringBuilder s = new StringBuilder("Verified: NO - " + pr.size() + " problem" + (pr.size() == 1 ? "" : "s") + ": ");
                for (int i = 0; i < pr.size() && i < 3; i++) s.append(i > 0 ? ", " : "").append(MiniJson.str(pr.get(i), "path", "?")).append(" ").append(MiniJson.str(pr.get(i), "problem", "?"));
                result.setForeground(Theme.BAD); result.setText(s.toString());
            }
        }

        String resultText() { return result.getText(); }

        @Override public Dimension getPreferredSize() {
            Insets in = getInsets();
            return new Dimension(Math.min(Widgets.widthFor(this, 700), 400), Math.max(main.getPreferredSize().height, 46) + in.top + in.bottom);
        }
        @Override public Dimension getMaximumSize() { return new Dimension(Integer.MAX_VALUE, getPreferredSize().height); }
        @Override public Dimension getMinimumSize() { return new Dimension(60, getPreferredSize().height); }
        @Override public void doLayout() {
            Insets in = getInsets();
            int w = getWidth() - in.left - in.right, h = getHeight() - in.top - in.bottom;
            main.setBounds(in.left, in.top, w, h);
            verify.setBounds(getWidth() - SIDE + 14, in.top + Math.max(0, (h - 46) / 2), SIDE - 14, 46);
        }
        @Override protected void paintComponent(Graphics g) {
            if (divider) { g.setColor(new Color(0xEB, 0xEE, 0xF2)); g.fillRect(0, getHeight() - 1, getWidth(), 1); }
        }
    }

    /** Test access. */
    List<BackupRow> backupRows() {
        List<BackupRow> out = new ArrayList<BackupRow>();
        for (Component c : listBody.getComponents()) if (c instanceof BackupRow) out.add((BackupRow) c);
        return out;
    }
    String backupText() { StringBuilder b = new StringBuilder(); texts(backupBody, b); return b.toString(); }
    String summaryText() { StringBuilder b = new StringBuilder(); texts(summaryBody, b); return b.toString(); }
    private static void texts(Component c, StringBuilder b) {
        if (c instanceof javax.swing.text.JTextComponent) b.append(((javax.swing.text.JTextComponent) c).getText()).append('\n');
        else if (c instanceof JLabel) b.append(((JLabel) c).getText()).append('\n');
        else if (c instanceof Widgets.Tag) b.append(((JComponent) c).getToolTipText()).append('\n');
        if (c instanceof Container) for (Component k : ((Container) c).getComponents()) texts(k, b);
    }
}
