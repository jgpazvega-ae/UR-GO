package com.urgo.ui;

import javax.swing.*;
import java.awt.*;

/**
 * Small hand-painted building blocks used by the chat bubbles and the structured report views (wrapping text, coloured
 * tags, tinted banners). Complements {@link Theme}; only standard Swing so it runs on the PolyScope 5 Java 8 JVM.
 */
final class Widgets {
    static final Color ACCENT_TINT = new Color(0xE4, 0xF3, 0xFB);
    static final Color WARN_TINT = new Color(0xFF, 0xF4, 0xD6);
    static final Color WARN_TEXT = new Color(0x7A, 0x55, 0x00);
    static final Color BAD_TINT = new Color(0xFB, 0xE9, 0xE9);
    static final Color OK_TINT = new Color(0xE3, 0xF4, 0xEA);

    private Widgets() { }

    static Color mix(Color a, Color b, float t) {
        return new Color(Math.round(a.getRed() + (b.getRed() - a.getRed()) * t), Math.round(a.getGreen() + (b.getGreen() - a.getGreen()) * t), Math.round(a.getBlue() + (b.getBlue() - a.getBlue()) * t));
    }

    /**
     * Read-only, transparent, word-wrapping text. With {@code fixedWidth > 0} its preferred size is that width and the
     * height the wrapped text needs; otherwise the height follows the width the layout gives it.
     */
    static class WrapText extends JTextArea {
        int fixedWidth;

        WrapText(String text, Font f, Color c) {
            super(text == null ? "" : text);
            setEditable(false); setFocusable(false);
            setLineWrap(true); setWrapStyleWord(true);
            setOpaque(false);
            setBorder(BorderFactory.createEmptyBorder());
            setMargin(new Insets(0, 0, 0, 0));
            setFont(f); setForeground(c);
            setHighlighter(null);
        }

        /** Height of the text wrapped at width {@code w}. */
        int heightFor(int w) {
            w = Math.max(20, w);
            if (getWidth() != w) setSize(w, Short.MAX_VALUE);
            return super.getPreferredSize().height;
        }

        /** Width of the longest line, i.e. the width that avoids wrapping. */
        int naturalWidth() {
            FontMetrics fm = getFontMetrics(getFont());
            int w = 0;
            for (String line : getText().split("\n", -1)) w = Math.max(w, fm.stringWidth(line));
            return w + 6;
        }

        @Override public Dimension getPreferredSize() {
            if (fixedWidth > 0) return new Dimension(fixedWidth, heightFor(fixedWidth));
            Dimension d = super.getPreferredSize();
            return new Dimension(Math.min(d.width, 200), d.height);
        }
    }

    /** Colour of a provenance / severity / basis tag. */
    static Color tagColor(String tag) {
        String t = tag == null ? "" : tag.toLowerCase();
        if (t.contains("verified") || t.equals("ok") || t.equals("measured")) return Theme.OK;
        if (t.contains("critical") || t.contains("error") || t.contains("high") || t.contains("danger") || t.contains("fail")) return Theme.BAD;
        if (t.contains("warn") || t.contains("verify") || t.contains("medium") || t.contains("infer") || t.contains("estimat") || t.contains("configuration") || t.contains("simulat")) return Theme.WARN;
        if (t.contains("unavailable") || t.contains("unknown") || t.contains("history")) return Theme.MUTED;
        return Theme.ACCENT;
    }

    /** Small rounded pill showing a tag such as {@code verified_robot} or {@code suggestion}. */
    static class Tag extends JComponent {
        private final String text;
        private final Color color;

        Tag(String text) { this(text, tagColor(text)); }
        Tag(String text, Color color) {
            this.text = text.replace('_', ' ');
            this.color = color;
            setFont(new Font(Font.SANS_SERIF, Font.BOLD, 12));
            setToolTipText(text);
        }

        @Override public Dimension getPreferredSize() { return new Dimension(getFontMetrics(getFont()).stringWidth(text) + 18, 22); }
        @Override public Dimension getMaximumSize() { return getPreferredSize(); }
        @Override public Dimension getMinimumSize() { return getPreferredSize(); }

        @Override protected void paintComponent(Graphics g0) {
            Graphics2D g = Theme.aa(g0);
            Dimension d = getPreferredSize();
            int y = Math.max(0, (getHeight() - d.height) / 2);
            g.setColor(mix(Color.WHITE, color, 0.14f)); g.fillRoundRect(0, y, d.width - 1, d.height - 1, d.height, d.height);
            g.setColor(mix(Color.WHITE, color, 0.45f)); g.drawRoundRect(0, y, d.width - 1, d.height - 1, d.height, d.height);
            g.setColor(color == Theme.WARN ? WARN_TEXT : mix(color, Color.BLACK, 0.15f)); g.setFont(getFont());
            FontMetrics fm = g.getFontMetrics();
            g.drawString(text, 9, y + (d.height - fm.getHeight()) / 2 + fm.getAscent());
            g.dispose();
        }
    }

    /** Rounded panel with a tinted fill and outline (banners, bubbles). */
    static class Tinted extends JPanel {
        Color fill, line;
        int arc = 16;

        Tinted(LayoutManager lm, Color fill, Color line) { super(lm); this.fill = fill; this.line = line; setOpaque(false); }

        @Override protected void paintComponent(Graphics g0) {
            Graphics2D g = Theme.aa(g0);
            g.setColor(fill); g.fillRoundRect(0, 0, getWidth() - 1, getHeight() - 1, arc, arc);
            if (line != null) { g.setColor(line); g.drawRoundRect(0, 0, getWidth() - 1, getHeight() - 1, arc, arc); }
            g.dispose();
        }
    }

    /** Amber (or red) banner with an exclamation badge. */
    static JComponent banner(String text, boolean bad) {
        Color base = bad ? Theme.BAD : Theme.WARN;
        Tinted p = new Tinted(new BorderLayout(10, 0), bad ? BAD_TINT : WARN_TINT, mix(Color.WHITE, base, 0.55f));
        p.setBorder(BorderFactory.createEmptyBorder(10, 12, 10, 14));
        final Color badge = base;
        JComponent icon = new JComponent() {
            @Override public Dimension getPreferredSize() { return new Dimension(24, 24); }
            @Override protected void paintComponent(Graphics g0) {
                Graphics2D g = Theme.aa(g0);
                g.setColor(badge); g.fillOval(0, 0, 22, 22);
                g.setColor(Color.WHITE); g.setFont(new Font(Font.SANS_SERIF, Font.BOLD, 15));
                FontMetrics fm = g.getFontMetrics();
                g.drawString("!", 11 - fm.stringWidth("!") / 2, 11 - fm.getHeight() / 2 + fm.getAscent());
                g.dispose();
            }
        };
        JPanel iconBox = new JPanel(new BorderLayout()); iconBox.setOpaque(false); iconBox.add(icon, BorderLayout.NORTH);
        p.add(iconBox, BorderLayout.WEST);
        p.add(new WrapText(text, Theme.BASE.deriveFont(Font.BOLD, 16f), bad ? mix(Theme.BAD, Color.BLACK, 0.25f) : WARN_TEXT), BorderLayout.CENTER);
        return p;
    }

    /**
     * Width that {@code c} will get: the width of the enclosing {@link Column} minus the insets of the containers in
     * between (all of which give their children the full inner width). Lets width-dependent text compute its height
     * before the first layout pass.
     */
    static int widthFor(Component c, int fallback) {
        int sub = 0;
        for (Container p = c.getParent(); p != null; p = p.getParent()) {
            Insets i = p.getInsets();
            if (p instanceof Column) { int w = p.getWidth(); return w > 0 ? w - sub - i.left - i.right : (c.getWidth() > 0 ? c.getWidth() : fallback); }
            sub += i.left + i.right;
        }
        return c.getWidth() > 0 ? c.getWidth() : fallback;
    }

    /** Vertical, transparent panel that always takes the viewport width (so wrapped text re-flows on resize). */
    static class Column extends JPanel implements Scrollable {
        private int laidOutWidth = -1;
        Column() { setOpaque(false); setLayout(new BoxLayout(this, BoxLayout.Y_AXIS)); }
        @Override public void doLayout() {
            super.doLayout();
            if (getWidth() != laidOutWidth) {   // heights of wrapped text depend on the width: lay out once more
                laidOutWidth = getWidth();
                SwingUtilities.invokeLater(new Runnable() { public void run() { invalidateTree(Column.this); revalidate(); repaint(); } });
            }
        }
        public Dimension getPreferredScrollableViewportSize() { return getPreferredSize(); }
        public int getScrollableUnitIncrement(Rectangle r, int o, int d) { return 24; }
        public int getScrollableBlockIncrement(Rectangle r, int o, int d) { return Math.max(24, r.height - 48); }
        public boolean getScrollableTracksViewportWidth() { return true; }
        public boolean getScrollableTracksViewportHeight() { return false; }
    }

    static void invalidateTree(Component c) {
        c.invalidate();
        if (c instanceof Container) for (Component k : ((Container) c).getComponents()) invalidateTree(k);
    }

    static JScrollPane scroll(JComponent view) {
        JScrollPane sp = new JScrollPane(view, ScrollPaneConstants.VERTICAL_SCROLLBAR_AS_NEEDED, ScrollPaneConstants.HORIZONTAL_SCROLLBAR_NEVER);
        sp.setBorder(BorderFactory.createEmptyBorder());
        sp.setOpaque(false); sp.getViewport().setOpaque(false);
        sp.getVerticalScrollBar().setUnitIncrement(24);
        return sp;
    }
}
