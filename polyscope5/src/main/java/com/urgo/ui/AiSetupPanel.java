package com.urgo.ui;

import com.urgo.client.MiniJson;
import com.urgo.client.UrGoClient;

import javax.swing.*;
import java.awt.*;
import java.awt.event.ActionEvent;
import java.awt.event.ActionListener;
import java.util.List;
import java.util.concurrent.Callable;

/**
 * "Local AI" tab: asks the UR GO Core to download a Qwen model into the user's Ollama server.
 * The URCap never runs a model on the robot controller; this only drives the Core's allowlisted, explicit
 * one-model-at-a-time download (POST ai/pull) and shows its progress. Touch-sized buttons (pendant).
 */
public class AiSetupPanel extends JPanel {
    private static final Font BASE = new Font(Font.SANS_SERIF, Font.PLAIN, 18);

    private final UrGoClient client;
    private final JTextArea info = new JTextArea();
    private final JPanel models = new JPanel(new GridLayout(0, 1, 0, 10));
    private final java.util.List<JButton> downloadButtons = new java.util.ArrayList<JButton>();
    private final Theme.ProgressBar bar = new Theme.ProgressBar();
    private final JButton cancel = Theme.secondary("Cancel download");
    private javax.swing.Timer poll;

    public AiSetupPanel(UrGoClient client) {
        super(new BorderLayout(0, 12)); setOpaque(false);
        this.client = client;
        info.setEditable(false); info.setLineWrap(true); info.setWrapStyleWord(true); info.setFont(BASE); info.setOpaque(false); info.setForeground(Theme.MUTED);
        info.setText("Local AI runs on an Ollama server on your network (not on the robot controller). Choose a model to download into it.\n"
                + "The Ollama server must already be installed and reachable, and it needs internet access for the download.");
        JPanel top = new JPanel(new BorderLayout(6, 6));
        top.add(info, BorderLayout.NORTH);
        JPanel mw = new JPanel(new BorderLayout()); mw.setOpaque(false); mw.add(models, BorderLayout.NORTH);
        JScrollPane msp = new JScrollPane(mw); msp.setBorder(BorderFactory.createEmptyBorder()); msp.setOpaque(false); msp.getViewport().setOpaque(false);
        top.add(msp, BorderLayout.CENTER);
        top.setOpaque(false); models.setOpaque(false);
        JPanel south = new JPanel(new BorderLayout(10, 0)); south.setOpaque(false);
        bar.setPreferredSize(new Dimension(200, 36));
        cancel.setPreferredSize(new Dimension(220, 52)); cancel.setEnabled(false);
        cancel.addActionListener(new ActionListener() { public void actionPerformed(ActionEvent e) { run(new Callable<Object>() { public Object call() throws Exception { return client.post("ai/pull/cancel", null); } }); } });
        south.add(bar, BorderLayout.CENTER); south.add(cancel, BorderLayout.EAST);
        JPanel content = new JPanel(new BorderLayout(0, 12)); content.setOpaque(false);
        content.add(top, BorderLayout.CENTER);
        add(Theme.page("Local AI", "Download a Qwen model into your Ollama server", content, south), BorderLayout.CENTER);
    }

    /** Called when the tab is shown: loads the catalog and starts following an in-progress download. */
    public void onShow() {
        run(new Callable<Object>() { public Object call() throws Exception { return client.get("ai/catalog"); } });
    }

    public void stop() { if (poll != null) { poll.stop(); poll = null; } }

    private void run(final Callable<Object> job) {
        new Thread(new Runnable() {
            public void run() {
                Object r = null; String err = null;
                try { r = job.call(); } catch (Exception e) { err = e.getMessage() == null ? e.toString() : e.getMessage(); }
                final Object fr = r; final String ferr = err;
                SwingUtilities.invokeLater(new Runnable() { public void run() { if (ferr != null) showError(ferr); else show(fr); } });
            }
        }, "urgo-ai-setup").start();
    }

    /** The custom progress bar (value 0..100 and its caption); exposed for tests and the host panel. */
    Theme.ProgressBar progressBar() { return bar; }

    private void showError(String m) { bar.setValue(0); bar.setText("Core unreachable or request failed"); info.setText("[!] " + m); }

    /** Accepts either the catalog answer ({models, pull}) or a bare pull status. */
    void show(Object r) {
        Object pull = MiniJson.path(r, "pull") != null ? MiniJson.path(r, "pull") : r;
        List<Object> list = MiniJson.list(r, "models");
        if (!list.isEmpty() && models.getComponentCount() == 0) buildButtons(list);
        String state = MiniJson.str(pull, "state", "idle");
        boolean pulling = "pulling".equals(state);
        String pct = MiniJson.str(pull, "percent", "");
        int p = 0; try { p = (int) Double.parseDouble(pct); } catch (NumberFormatException ignored) { }
        bar.setValue("done".equals(state) ? 100 : p);
        bar.setText(pulling ? MiniJson.str(pull, "model", "") + " - " + MiniJson.str(pull, "message", "") + (pct.isEmpty() ? "" : " " + p + "%") : MiniJson.str(pull, "message", ""));
        if ("error".equals(state)) info.setText("[!] " + MiniJson.str(pull, "error", "Download failed."));
        else if ("done".equals(state)) info.setText(MiniJson.str(pull, "message", "Done.") + " Open the Chat tab; UR GO selects it automatically.");
        cancel.setEnabled(pulling);
        for (JButton b : downloadButtons) b.setEnabled(!pulling);
        if (pulling && poll == null) {
            poll = new javax.swing.Timer(1000, new ActionListener() { public void actionPerformed(ActionEvent e) { run(new Callable<Object>() { public Object call() throws Exception { return client.get("ai/pull"); } }); } });
            poll.start();
        } else if (!pulling) stop();
    }

    private void buildButtons(List<Object> list) {
        for (Object m : list) {
            final String name = MiniJson.str(m, "name", "");
            String shortLabel = MiniJson.str(m, "label", name);
            String gb = MiniJson.str(m, "approxDownloadGB", "?");
            String mem = MiniJson.str(m, "minMemoryGB", "");
            String note = MiniJson.str(m, "note", "");
            String hint = gb + " GB download" + (mem.isEmpty() ? "" : "  |  needs about " + mem + " GB memory") + (note.isEmpty() ? "" : "  |  " + note);
            JButton b = Theme.secondary("Download: " + shortLabel + "  -  " + gb + " GB");
            b.setFont(Theme.SMALL);
            b.setPreferredSize(new Dimension(300, 46));
            b.addActionListener(new ActionListener() {
                public void actionPerformed(ActionEvent e) {
                    run(new Callable<Object>() {
                        public Object call() throws Exception {
                            java.util.Map<String, Object> body = new java.util.LinkedHashMap<String, Object>(); body.put("model", name);
                            return client.post("ai/pull", body);
                        }
                    });
                }
            });
            downloadButtons.add(b);
            models.add(new ModelRow(shortLabel, hint, b));
        }
        revalidate();
    }

    /** One catalog entry as a card row: name + hint on the left, its Download button on the right. */
    private static final class ModelRow extends JPanel {
        ModelRow(String name, String hint, JButton button) {
            super(new BorderLayout(14, 0));
            setOpaque(false);
            setBorder(BorderFactory.createEmptyBorder(10, 16, 10, 12));
            JPanel text = new JPanel(new GridLayout(2, 1, 0, 2)); text.setOpaque(false);
            JLabel n = Theme.label(name, Theme.BASE.deriveFont(Font.BOLD), Theme.TEXT);
            JLabel h = Theme.label(hint, Theme.SMALL, Theme.MUTED);
            n.setMinimumSize(new Dimension(0, 0)); h.setMinimumSize(new Dimension(0, 0));
            text.add(n); text.add(h);
            text.setMinimumSize(new Dimension(0, 0));
            add(text, BorderLayout.CENTER);
            add(button, BorderLayout.EAST);
        }
        @Override protected void paintComponent(Graphics g0) {
            Graphics2D g = Theme.aa(g0);
            g.setColor(new Color(0xF7, 0xF9, 0xFB)); g.fillRoundRect(0, 0, getWidth() - 1, getHeight() - 1, 14, 14);
            g.setColor(Theme.LINE); g.drawRoundRect(0, 0, getWidth() - 1, getHeight() - 1, 14, 14);
            g.dispose();
        }
    }
}
