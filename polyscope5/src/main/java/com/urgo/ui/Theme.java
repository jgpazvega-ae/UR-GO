package com.urgo.ui;

import javax.swing.*;
import java.awt.*;

/**
 * Visual language of the URCap, inspired by PolyScope X: light canvas, white rounded cards, dark navigation rail,
 * one accent colour, status chips and large rounded touch buttons. Everything is painted by hand (no L&amp;F
 * dependence) because PolyScope 5's look-and-feel renders stock Swing controls inconsistently.
 */
final class Theme {
    static final Color BG = new Color(0xF1, 0xF3, 0xF6);
    static final Color CARD = Color.WHITE;
    static final Color LINE = new Color(0xD9, 0xDE, 0xE5);
    static final Color TEXT = new Color(0x1C, 0x27, 0x33);
    static final Color MUTED = new Color(0x66, 0x73, 0x85);
    static final Color ACCENT = new Color(0x00, 0x9B, 0xDB);
    static final Color ACCENT_DK = new Color(0x00, 0x7C, 0xB0);
    static final Color RAIL = new Color(0x1F, 0x2A, 0x37);
    static final Color RAIL_SEL = new Color(0x2D, 0x3B, 0x4C);
    static final Color OK = new Color(0x1E, 0x9E, 0x5A);
    static final Color WARN = new Color(0xE0, 0x9B, 0x00);
    static final Color BAD = new Color(0xD6, 0x45, 0x45);

    static final Font BASE = new Font(Font.SANS_SERIF, Font.PLAIN, 18);
    static final Font SMALL = new Font(Font.SANS_SERIF, Font.PLAIN, 14);
    static final Font TITLE = new Font(Font.SANS_SERIF, Font.BOLD, 24);
    static final Font MONO = new Font(Font.MONOSPACED, Font.PLAIN, 16);

    private Theme() { }

    static Graphics2D aa(Graphics g) {
        Graphics2D g2 = (Graphics2D) g.create();
        g2.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON);
        g2.setRenderingHint(RenderingHints.KEY_TEXT_ANTIALIASING, RenderingHints.VALUE_TEXT_ANTIALIAS_ON);
        return g2;
    }

    static Color mix(Color a, Color b, float t) {
        t = Math.max(0f, Math.min(1f, t));
        return new Color(Math.round(a.getRed() + (b.getRed() - a.getRed()) * t), Math.round(a.getGreen() + (b.getGreen() - a.getGreen()) * t),
                Math.round(a.getBlue() + (b.getBlue() - a.getBlue()) * t), Math.round(a.getAlpha() + (b.getAlpha() - a.getAlpha()) * t));
    }

    /** Subtle focus ring drawn just inside the component bounds. */
    static void focusRing(Graphics2D g, int w, int h, int arc) {
        g.setColor(new Color(ACCENT.getRed(), ACCENT.getGreen(), ACCENT.getBlue(), 150));
        g.setStroke(new BasicStroke(2f));
        g.drawRoundRect(2, 2, w - 5, h - 5, arc, arc);
        g.setStroke(new BasicStroke(1f));
    }

    /** Animates a 0..1 hover value toward the button's rollover state (eased, ~120 ms); stops itself when settled. */
    static class Hover {
        private final AbstractButton b;
        private float t;
        private final javax.swing.Timer timer;
        Hover(AbstractButton button) {
            this.b = button;
            timer = new javax.swing.Timer(16, new java.awt.event.ActionListener() {
                public void actionPerformed(java.awt.event.ActionEvent e) { step(); }
            });
            b.getModel().addChangeListener(new javax.swing.event.ChangeListener() {
                public void stateChanged(javax.swing.event.ChangeEvent e) { if (!timer.isRunning()) timer.start(); b.repaint(); }
            });
            b.addFocusListener(new java.awt.event.FocusAdapter() {
                public void focusGained(java.awt.event.FocusEvent e) { b.repaint(); }
                public void focusLost(java.awt.event.FocusEvent e) { b.repaint(); }
            });
        }
        private void step() {
            float target = b.isEnabled() && b.getModel().isRollover() ? 1f : 0f;
            t += (target - t) * 0.35f;
            if (Math.abs(target - t) < 0.02f) { t = target; timer.stop(); }
            b.repaint();
        }
        float value() { return t; }
    }

    /** Rounded touch button: primary (accent fill) or secondary (white with outline). */
    static class PButton extends JButton {
        private final boolean primary;
        private final Hover hover;

        PButton(String text, boolean primary) {
            super(text);
            this.primary = primary;
            setContentAreaFilled(false); setBorderPainted(false); setFocusPainted(false); setOpaque(false);
            setRolloverEnabled(true);
            setFont(BASE);
            setCursor(Cursor.getPredefinedCursor(Cursor.HAND_CURSOR));
            hover = new Hover(this);
        }

        @Override public Dimension getPreferredSize() {
            if (isPreferredSizeSet()) return super.getPreferredSize();
            return new Dimension(Math.max(110, getFontMetrics(getFont()).stringWidth(getText()) + 40), 52);
        }

        @Override protected void paintComponent(Graphics g0) {
            Graphics2D g = aa(g0);
            int w = getWidth(), h = getHeight();
            boolean en = isEnabled(), press = en && getModel().isPressed();
            float ht = hover.value();
            Color bg, fg;
            if (primary) {
                bg = !en ? new Color(0xB7, 0xD9, 0xEA) : press ? ACCENT_DK.darker() : mix(ACCENT, ACCENT_DK, ht);
                fg = Color.WHITE;
            } else {
                bg = !en ? new Color(0xEE, 0xF0, 0xF3) : press ? new Color(0xD3, 0xDB, 0xE4) : mix(Color.WHITE, new Color(0xEA, 0xF4, 0xFA), ht);
                fg = en ? TEXT : new Color(0xA0, 0xA8, 0xB3);
            }
            g.setColor(bg); g.fillRoundRect(0, 0, w - 1, h - 1, 16, 16);
            if (!primary) { g.setColor(en ? mix(LINE, ACCENT, ht) : LINE); g.drawRoundRect(0, 0, w - 1, h - 1, 16, 16); }
            g.setColor(fg); g.setFont(getFont());
            FontMetrics fm = g.getFontMetrics();
            String t = getText();
            while (t.length() > 4 && fm.stringWidth(t) > w - 16) t = t.substring(0, t.length() - 4) + "...";
            g.drawString(t, Math.max(8, (w - fm.stringWidth(t)) / 2), (h - fm.getHeight()) / 2 + fm.getAscent());
            if (isFocusOwner()) focusRing(g, w, h, 14);
            g.dispose();
        }
    }

    static PButton primary(String t) { return new PButton(t, true); }
    static PButton secondary(String t) { return new PButton(t, false); }

    /** White rounded panel with a thin outline. */
    static class Card extends JPanel {
        Card(LayoutManager lm) {
            super(lm);
            setOpaque(false);
            setBorder(BorderFactory.createEmptyBorder(16, 18, 16, 18));
        }
        @Override protected void paintComponent(Graphics g0) {
            Graphics2D g = aa(g0);
            g.setColor(CARD); g.fillRoundRect(0, 0, getWidth() - 1, getHeight() - 1, 18, 18);
            g.setColor(LINE); g.drawRoundRect(0, 0, getWidth() - 1, getHeight() - 1, 18, 18);
            g.dispose();
        }
    }

    static JLabel label(String t, Font f, Color c) { JLabel l = new JLabel(t); l.setFont(f); l.setForeground(c); return l; }

    /** Page scaffold: title + optional subtitle above, content card in the middle, actions below. */
    static JPanel page(String title, String subtitle, JComponent content, JComponent actions) {
        JPanel p = new JPanel(new BorderLayout(0, 12));
        p.setOpaque(false);
        JPanel head = new JPanel(new GridLayout(0, 1, 0, 2));
        head.setOpaque(false);
        head.add(label(title, TITLE, TEXT));
        if (subtitle != null) head.add(label(subtitle, SMALL, MUTED));
        p.add(head, BorderLayout.NORTH);
        Card c = new Card(new BorderLayout());
        c.add(content, BorderLayout.CENTER);
        p.add(c, BorderLayout.CENTER);
        if (actions != null) p.add(actions, BorderLayout.SOUTH);
        return p;
    }

    /** Pill with a status dot, used in the top bar. */
    static class Chip extends JComponent {
        private String text = "";
        private Color dot = MUTED;
        Chip(String text, Color dot) { this.text = text; this.dot = dot; setFont(SMALL); }
        void set(String text, Color dot) { this.text = text; this.dot = dot; revalidate(); repaint(); }
        String text() { return text; }
        @Override public Dimension getPreferredSize() { return new Dimension(getFontMetrics(getFont()).stringWidth(text) + 44, 34); }
        @Override protected void paintComponent(Graphics g0) {
            Graphics2D g = aa(g0);
            int w = getWidth(), h = getHeight();
            g.setColor(new Color(0xF1, 0xF3, 0xF6)); g.fillRoundRect(0, 0, w - 1, h - 1, h, h);
            g.setColor(LINE); g.drawRoundRect(0, 0, w - 1, h - 1, h, h);
            g.setColor(dot); g.fillOval(12, h / 2 - 5, 10, 10);
            g.setColor(TEXT); g.setFont(getFont());
            FontMetrics fm = g.getFontMetrics();
            g.drawString(text, 30, (h - fm.getHeight()) / 2 + fm.getAscent());
            g.dispose();
        }
    }

    /** Navigation entry of the dark left rail: vector icon + label, eased hover, accent marker when selected. */
    static class NavButton extends JToggleButton {
        private final Hover hover;
        NavButton(String t) {
            super(t);
            setContentAreaFilled(false); setBorderPainted(false); setFocusPainted(false); setOpaque(false);
            setRolloverEnabled(true);
            setFont(BASE);
            setCursor(Cursor.getPredefinedCursor(Cursor.HAND_CURSOR));
            hover = new Hover(this);
        }
        @Override protected void paintComponent(Graphics g0) {
            Graphics2D g = aa(g0);
            int w = getWidth(), h = getHeight();
            float ht = hover.value();
            boolean sel = isSelected();
            if (sel) {
                g.setColor(RAIL_SEL); g.fillRoundRect(8, 2, w - 16, h - 4, 12, 12);
                g.setColor(ACCENT); g.fillRoundRect(8, 12, 4, h - 24, 4, 4);
            } else if (ht > 0f) {
                g.setColor(mix(new Color(0x2D, 0x3B, 0x4C, 0), new Color(0x2D, 0x3B, 0x4C, 150), ht)); g.fillRoundRect(8, 2, w - 16, h - 4, 12, 12);
            }
            if (getModel().isPressed()) { g.setColor(new Color(255, 255, 255, 18)); g.fillRoundRect(8, 2, w - 16, h - 4, 12, 12); }
            Color fg = sel ? Color.WHITE : mix(new Color(0xB9, 0xC4, 0xD0), Color.WHITE, ht);
            Icons.paint(g, getText(), 22, (h - 24) / 2, 24, sel ? ACCENT : fg);
            g.setColor(fg); g.setFont(sel ? getFont().deriveFont(Font.BOLD) : getFont());
            FontMetrics fm = g.getFontMetrics();
            g.drawString(getText(), 56, (h - fm.getHeight()) / 2 + fm.getAscent());
            if (isFocusOwner()) focusRing(g, w, h, 14);
            g.dispose();
        }
    }

    /** Hand-painted progress bar: rounded track, accent fill, percent text. Value 0..100 (or -1 text-only). */
    static class ProgressBar extends JComponent {
        private int value;
        private String text = "";
        ProgressBar() { setFont(SMALL); setOpaque(false); }
        void setValue(int v) { value = Math.max(0, Math.min(100, v)); repaint(); }
        int getValue() { return value; }
        void setText(String t) { text = t == null ? "" : t; repaint(); }
        String getText() { return text; }
        @Override public Dimension getPreferredSize() { return new Dimension(200, 36); }
        @Override protected void paintComponent(Graphics g0) {
            Graphics2D g = aa(g0);
            int w = getWidth(), h = getHeight(), arc = h;
            g.setColor(new Color(0xE3, 0xE8, 0xEE)); g.fillRoundRect(0, 0, w - 1, h - 1, arc, arc);
            int fw = (int) Math.round((w - 1) * value / 100.0);
            if (fw > 0) {
                Shape old = g.getClip();
                g.clip(new java.awt.geom.RoundRectangle2D.Double(0, 0, w - 1, h - 1, arc, arc));
                g.setPaint(new GradientPaint(0, 0, mix(ACCENT, Color.WHITE, 0.15f), 0, h, ACCENT_DK));
                g.fillRoundRect(0, 0, Math.max(fw, h), h - 1, arc, arc);
                g.setClip(old);
            }
            g.setColor(LINE); g.drawRoundRect(0, 0, w - 1, h - 1, arc, arc);
            String s = text.isEmpty() ? value + "%" : text;
            g.setFont(getFont());
            FontMetrics fm = g.getFontMetrics();
            while (s.length() > 4 && fm.stringWidth(s) > w - 24) s = s.substring(0, s.length() - 4) + "...";
            int tx = (w - fm.stringWidth(s)) / 2, ty = (h - fm.getHeight()) / 2 + fm.getAscent();
            g.setColor(TEXT); g.drawString(s, tx, ty);
            if (fw > 0) { // light text over the filled part
                g.clipRect(0, 0, fw, h); g.setColor(Color.WHITE); g.drawString(s, tx, ty);
            }
            g.dispose();
        }
    }
}
