package com.urgo.ui;

import javax.swing.*;
import java.awt.*;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.List;

/**
 * One analysis page (Status, Live, Program, ...): title, "last updated" time and an inline Refresh button above a
 * scrollable stack of cards built from {@link ReportModel}. Text that has no recognisable structure falls back to a
 * monospace block so nothing the Core reports is ever hidden.
 */
final class ReportPanel extends JPanel {
    private static final Font KEY_FONT = Theme.BASE.deriveFont(16f);
    private static final Font VALUE_FONT = Theme.BASE.deriveFont(17f);
    private static final Font SECTION_FONT = Theme.BASE.deriveFont(Font.BOLD, 19f);

    private final Widgets.Column body = new Widgets.Column();
    private final JScrollPane scroll = Widgets.scroll(body);
    private final JLabel updated = Theme.label("Not loaded yet", Theme.SMALL, Theme.MUTED);
    private final JButton refresh = Theme.secondary("Refresh");
    private String text = "";
    private long updatedAt;

    ReportPanel(String title, String subtitle, final Runnable onRefresh) {
        super(new BorderLayout(0, 12));
        setOpaque(false);
        JPanel head = new JPanel(new BorderLayout(12, 0));
        head.setOpaque(false);
        JPanel titles = new JPanel(new GridLayout(0, 1, 0, 2));
        titles.setOpaque(false);
        titles.add(Theme.label(title, Theme.TITLE, Theme.TEXT));
        if (subtitle != null) titles.add(Theme.label(subtitle, Theme.SMALL, Theme.MUTED));
        head.add(titles, BorderLayout.CENTER);
        JPanel right = new JPanel(new FlowLayout(FlowLayout.RIGHT, 10, 0));
        right.setOpaque(false);
        refresh.setPreferredSize(new Dimension(130, 46));
        refresh.addActionListener(new java.awt.event.ActionListener() { public void actionPerformed(java.awt.event.ActionEvent e) { if (onRefresh != null) onRefresh.run(); } });
        right.add(updated); right.add(refresh);
        JPanel rightBox = new JPanel(new BorderLayout()); rightBox.setOpaque(false); rightBox.add(right, BorderLayout.CENTER);
        head.add(rightBox, BorderLayout.EAST);
        add(head, BorderLayout.NORTH);
        body.setBorder(BorderFactory.createEmptyBorder(0, 0, 8, 4));
        add(scroll, BorderLayout.CENTER);
        empty("Loading…");
    }

    JButton refreshButton() { return refresh; }
    String text() { return text; }
    String updatedText() { return updated.getText(); }

    /** Called when a refresh starts: keeps the current content, shows that an update is running. */
    void showLoading() {
        updated.setText("Updating…");
        refresh.setEnabled(false);
    }

    void showText(String t) {
        text = t == null ? "" : t;
        updatedAt = System.currentTimeMillis();
        updated.setText("Updated " + new SimpleDateFormat("HH:mm:ss").format(new Date(updatedAt)));
        refresh.setEnabled(true);
        render(ReportModel.parse(text));
    }

    void showError(String message) {
        refresh.setEnabled(true);
        updated.setText(updatedAt == 0 ? "Not loaded" : "Update failed - showing " + new SimpleDateFormat("HH:mm:ss").format(new Date(updatedAt)));
        body.removeAll();
        body.add(stretch(Widgets.banner("Could not load this view: " + message, true)));
        if (!text.isEmpty()) { body.add(Box.createVerticalStrut(12)); addSections(ReportModel.parse(text)); }
        done();
    }

    // ---------------- rendering ----------------
    private void render(List<ReportModel.Section> sections) {
        body.removeAll();
        if (ReportModel.structured(sections)) addSections(sections);
        else if (text.trim().split("\n").length >= 3) {
            JTextArea a = new JTextArea(text);
            a.setEditable(false); a.setLineWrap(true); a.setWrapStyleWord(true); a.setOpaque(false); a.setFont(Theme.MONO); a.setForeground(Theme.TEXT);
            Theme.Card c = new Theme.Card(new BorderLayout());
            c.add(a, BorderLayout.CENTER);
            body.add(stretch(c));
        } else { empty(text.trim().isEmpty() ? "Nothing to show." : text.trim()); return; }
        done();
    }

    private void addSections(List<ReportModel.Section> sections) {
        boolean first = true;
        for (ReportModel.Section s : sections) {
            if (!first) body.add(Box.createVerticalStrut(12));
            first = false;
            body.add(stretch(s.isBanner() ? Widgets.banner(s.subtitle, "bad".equals(s.banner)) : card(s)));
        }
    }

    private void empty(String message) {
        body.removeAll();
        Theme.Card c = new Theme.Card(new BorderLayout());
        c.setBorder(BorderFactory.createEmptyBorder(28, 24, 28, 24));
        c.add(new Line(null, 0, message, VALUE_FONT, Theme.MUTED, null, null, false), BorderLayout.CENTER);
        body.add(stretch(c));
        done();
    }

    /** Re-lays out the new content, keeping the reader's scroll position across refreshes. */
    private void done() {
        final int keep = scroll.getVerticalScrollBar().getValue();
        body.revalidate(); body.repaint();
        SwingUtilities.invokeLater(new Runnable() { public void run() { scroll.validate(); scroll.getVerticalScrollBar().setValue(keep); } });
    }

    private static JComponent stretch(JComponent c) { c.setAlignmentX(Component.LEFT_ALIGNMENT); return c; }

    private JComponent card(ReportModel.Section s) {
        Theme.Card c = new Theme.Card(new BorderLayout());
        JPanel col = new JPanel();
        col.setOpaque(false);
        col.setLayout(new BoxLayout(col, BoxLayout.Y_AXIS));
        if (s.title != null) {
            col.add(stretch(new Line(null, 0, s.title, SECTION_FONT, Theme.TEXT, null, null, false)));
            if (s.subtitle != null) col.add(stretch(new Line(null, 0, s.subtitle, Theme.SMALL, Theme.MUTED, null, null, false)));
            col.add(Box.createVerticalStrut(6));
        }
        int keyW = keyWidth(s.entries, KEY_FONT, 110, 300);
        for (int i = 0; i < s.entries.size(); i++) {
            ReportModel.Entry e = s.entries.get(i);
            boolean divider = i < s.entries.size() - 1;
            col.add(stretch(entry(e, keyW, divider)));
        }
        c.add(col, BorderLayout.CENTER);
        return c;
    }

    private JComponent entry(ReportModel.Entry e, int keyW, boolean divider) {
        switch (e.kind) {
            case ROW: return row(e, keyW, divider);
            case BULLET: return new Line("•", 18, e.value, VALUE_FONT, Theme.TEXT, null, null, false);
            case ITEM: return item(e, divider);
            default: return new Line(null, 0, e.value, VALUE_FONT, Theme.TEXT, null, null, false);
        }
    }

    private static Line row(ReportModel.Entry e, int keyW, boolean divider) {
        boolean na = "unavailable".equalsIgnoreCase(e.value) || "?".equals(e.value);
        Font vf = na ? VALUE_FONT.deriveFont(Font.ITALIC) : VALUE_FONT;
        return new Line(e.key, keyW, e.value, vf, na ? Theme.MUTED : Theme.TEXT, e.tag, e.note, divider);
    }

    private JComponent item(ReportModel.Entry e, boolean divider) {
        final Color bar = e.tag == null ? Theme.ACCENT : Widgets.tagColor(e.tag);
        JPanel p = new JPanel() {
            @Override protected void paintComponent(Graphics g0) {
                Graphics2D g = Theme.aa(g0);
                g.setColor(Widgets.mix(Color.WHITE, bar, 0.7f)); g.fillRoundRect(0, 6, 4, getHeight() - 16, 4, 4);
                g.dispose();
            }
        };
        p.setOpaque(false);
        p.setLayout(new BoxLayout(p, BoxLayout.Y_AXIS));
        p.setBorder(BorderFactory.createEmptyBorder(4, 14, divider ? 10 : 2, 0));
        String title = e.key != null ? e.key + ".  " + e.value : e.value;
        p.add(stretch(new Line(null, 0, title, VALUE_FONT.deriveFont(Font.BOLD), Theme.TEXT, e.tag, null, false)));
        int keyW = keyWidth(e.children, Theme.SMALL.deriveFont(15f), 80, 160);
        for (ReportModel.Entry c : e.children) {
            if (c.kind == ReportModel.Kind.ROW) {
                Line l = new Line(c.key, keyW, c.value, Theme.BASE.deriveFont(16f), Theme.TEXT, c.tag, c.note, false);
                l.key.setFont(Theme.SMALL.deriveFont(15f));
                p.add(stretch(l));
            } else p.add(stretch(new Line(null, 0, c.value, Theme.BASE.deriveFont(16f), Theme.MUTED, null, null, false)));
        }
        return p;
    }

    private static int keyWidth(List<ReportModel.Entry> entries, Font f, int min, int max) {
        FontMetrics fm = new JLabel().getFontMetrics(f);
        int w = 0;
        for (ReportModel.Entry e : entries) if (e.kind == ReportModel.Kind.ROW && e.key != null) w = Math.max(w, fm.stringWidth(e.key) + 8);
        return Math.max(min, Math.min(max, w));
    }

    /**
     * One wrapped line of a card: optional fixed-width key (label or bullet glyph), wrapping value, optional note under
     * the value and an optional tag pill on the right. Its height is computed from the width it will get.
     */
    static final class Line extends JPanel {
        final Widgets.WrapText key, value, note;
        final Widgets.Tag tag;
        final int keyW;
        private final boolean divider;
        private static final int GAP = 14;

        Line(String k, int keyW, String v, Font vf, Color vc, String tag, String note, boolean divider) {
            this.keyW = k == null ? 0 : keyW;
            this.divider = divider;
            setOpaque(false);
            setLayout(null);
            setBorder(BorderFactory.createEmptyBorder(divider || tag != null ? 7 : 3, 0, divider ? 8 : 3, 0));
            this.key = k == null ? null : new Widgets.WrapText(k, KEY_FONT, Theme.MUTED);
            this.value = new Widgets.WrapText(v, vf, vc);
            this.note = note == null ? null : new Widgets.WrapText(note, Theme.SMALL.deriveFont(Font.ITALIC), Theme.MUTED);
            this.tag = tag == null ? null : new Widgets.Tag(tag);
            if (key != null) add(key);
            add(value);
            if (this.note != null) add(this.note);
            if (this.tag != null) add(this.tag);
        }

        private int[] measure(int w) {
            Insets in = getInsets();
            int inner = Math.max(60, w - in.left - in.right);
            int x = key == null ? 0 : keyW + GAP;
            int tw = tag == null ? 0 : tag.getPreferredSize().width + GAP;
            int vw = Math.max(40, inner - x - tw);
            int vh = value.heightFor(vw);
            int nh = note == null ? 0 : note.heightFor(vw) + 2;
            int kh = key == null ? 0 : key.heightFor(keyW);
            int th = tag == null ? 0 : tag.getPreferredSize().height;
            return new int[]{inner, x, vw, vh, nh, Math.max(Math.max(kh, vh + nh), th) + in.top + in.bottom, kh};
        }

        @Override public Dimension getPreferredSize() {
            int w = Widgets.widthFor(this, 700);
            return new Dimension(Math.min(w, 400), measure(w)[5]);
        }
        @Override public Dimension getMaximumSize() { return new Dimension(Integer.MAX_VALUE, getPreferredSize().height); }
        @Override public Dimension getMinimumSize() { return new Dimension(60, getPreferredSize().height); }

        @Override public void doLayout() {
            int[] m = measure(getWidth());
            Insets in = getInsets();
            if (key != null) key.setBounds(in.left, in.top + 1, keyW, m[6]);
            value.setBounds(in.left + m[1], in.top, m[2], m[3]);
            if (note != null) note.setBounds(in.left + m[1], in.top + m[3] + 2, m[2], m[4] - 2);
            if (tag != null) { Dimension d = tag.getPreferredSize(); tag.setBounds(in.left + m[0] - d.width, in.top, d.width, d.height); }
        }

        @Override protected void paintComponent(Graphics g) {
            if (divider) { g.setColor(new Color(0xEB, 0xEE, 0xF2)); g.fillRect(0, getHeight() - 1, getWidth(), 1); }
        }
    }
}
