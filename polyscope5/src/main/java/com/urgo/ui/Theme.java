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

    /** Rounded touch button: primary (accent fill) or secondary (white with outline). */
    static class PButton extends JButton {
        private final boolean primary;

        PButton(String text, boolean primary) {
            super(text);
            this.primary = primary;
            setContentAreaFilled(false); setBorderPainted(false); setFocusPainted(false); setOpaque(false);
            setFont(BASE);
            setCursor(Cursor.getPredefinedCursor(Cursor.HAND_CURSOR));
        }

        @Override public Dimension getPreferredSize() {
            if (isPreferredSizeSet()) return super.getPreferredSize();
            return new Dimension(Math.max(110, getFontMetrics(getFont()).stringWidth(getText()) + 40), 52);
        }

        @Override protected void paintComponent(Graphics g0) {
            Graphics2D g = aa(g0);
            int w = getWidth(), h = getHeight();
            boolean en = isEnabled(), press = getModel().isPressed();
            Color bg, fg;
            if (primary) { bg = !en ? new Color(0xB7, 0xD9, 0xEA) : press ? ACCENT_DK : ACCENT; fg = Color.WHITE; }
            else { bg = !en ? new Color(0xEE, 0xF0, 0xF3) : press ? new Color(0xDD, 0xE3, 0xEA) : Color.WHITE; fg = en ? TEXT : new Color(0xA0, 0xA8, 0xB3); }
            g.setColor(bg); g.fillRoundRect(0, 0, w - 1, h - 1, 16, 16);
            if (!primary) { g.setColor(LINE); g.drawRoundRect(0, 0, w - 1, h - 1, 16, 16); }
            g.setColor(fg); g.setFont(getFont());
            FontMetrics fm = g.getFontMetrics();
            g.drawString(getText(), Math.max(8, (w - fm.stringWidth(getText())) / 2), (h - fm.getHeight()) / 2 + fm.getAscent());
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

    /** Navigation entry of the dark left rail. */
    static class NavButton extends JToggleButton {
        NavButton(String t) {
            super(t);
            setContentAreaFilled(false); setBorderPainted(false); setFocusPainted(false); setOpaque(false);
            setFont(BASE);
            setCursor(Cursor.getPredefinedCursor(Cursor.HAND_CURSOR));
        }
        @Override protected void paintComponent(Graphics g0) {
            Graphics2D g = aa(g0);
            int w = getWidth(), h = getHeight();
            if (isSelected()) {
                g.setColor(RAIL_SEL); g.fillRoundRect(8, 2, w - 16, h - 4, 12, 12);
                g.setColor(ACCENT); g.fillRoundRect(8, 10, 5, h - 20, 5, 5);
            }
            g.setColor(isSelected() ? Color.WHITE : new Color(0xB9, 0xC4, 0xD0)); g.setFont(isSelected() ? getFont().deriveFont(Font.BOLD) : getFont());
            FontMetrics fm = g.getFontMetrics();
            g.drawString(getText(), 28, (h - fm.getHeight()) / 2 + fm.getAscent());
            g.dispose();
        }
    }
}
