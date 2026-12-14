package com.urgo.ui;

import javax.swing.*;
import java.awt.*;

/**
 * Chat transcript as message bubbles: the user's questions right-aligned in an accent-tinted bubble, UR GO's answers
 * left-aligned in a white outlined bubble (tokens stream into the last one), errors in a red-tinted bubble, sources and
 * footers as small muted text under the bubble. Auto-scrolls to the newest message while the user is at the bottom.
 */
final class ChatView extends Widgets.Column {
    enum Kind { USER, ASSISTANT, ERROR }

    private final JScrollPane scroll;

    ChatView() {
        setBorder(BorderFactory.createEmptyBorder(6, 4, 10, 4));
        scroll = Widgets.scroll(this);
    }

    JScrollPane scroller() { return scroll; }

    Bubble add(Kind kind, String text) {
        boolean stick = atBottom();
        Bubble b = new Bubble(kind, text);
        if (getComponentCount() > 0) add(Box.createVerticalStrut(12));
        b.setAlignmentX(Component.LEFT_ALIGNMENT);
        add(b);
        revalidate(); repaint();
        if (stick || kind == Kind.USER) scrollToEnd();
        return b;
    }

    void clear() {
        for (Component c : getComponents()) if (c instanceof Bubble) ((Bubble) c).stopThinking();
        removeAll(); revalidate(); repaint();
    }

    int bubbleCount() { int n = 0; for (Component c : getComponents()) if (c instanceof Bubble) n++; return n; }
    Bubble last() { Component[] cs = getComponents(); for (int i = cs.length - 1; i >= 0; i--) if (cs[i] instanceof Bubble) return (Bubble) cs[i]; return null; }

    void remove(Bubble b) {
        int i = getComponentZOrder(b);
        if (i < 0) return;
        b.stopThinking();
        remove(i);
        if (i > 0 && getComponent(i - 1) instanceof Box.Filler) remove(i - 1);
        revalidate(); repaint();
    }

    private boolean atBottom() {
        JScrollBar sb = scroll.getVerticalScrollBar();
        return sb.getValue() + sb.getVisibleAmount() >= sb.getMaximum() - 48;
    }

    void scrollToEnd() {
        SwingUtilities.invokeLater(new Runnable() {
            public void run() {
                scroll.validate();
                JScrollBar sb = scroll.getVerticalScrollBar();
                sb.setValue(sb.getMaximum());
            }
        });
    }

    /** Called after a streaming update: keeps following the answer unless the user scrolled up to read. */
    void grew(boolean wasAtBottom) { revalidate(); repaint(); if (wasAtBottom) scrollToEnd(); }
    boolean following() { return atBottom(); }

    /** One message: caption ("You" / "UR GO"), the bubble and an optional muted footnote. */
    final class Bubble extends JPanel {
        final Kind kind;
        private final JLabel caption;
        private final Widgets.WrapText body;
        private final Widgets.WrapText foot;
        private final StringBuilder text = new StringBuilder();
        private javax.swing.Timer thinking;
        private int dots;
        private final Rectangle bubble = new Rectangle();
        private static final int PAD_X = 16, PAD_Y = 11;

        Bubble(Kind kind, String initial) {
            this.kind = kind;
            setOpaque(false);
            setLayout(null);
            caption = Theme.label(kind == Kind.USER ? "You" : kind == Kind.ERROR ? "UR GO - error" : "UR GO", Theme.SMALL.deriveFont(Font.BOLD, 13f), kind == Kind.ERROR ? Theme.BAD : Theme.MUTED);
            body = new Widgets.WrapText("", Theme.BASE, kind == Kind.USER ? new Color(0x0B, 0x3D, 0x5C) : kind == Kind.ERROR ? Widgets.mix(Theme.BAD, Color.BLACK, 0.3f) : Theme.TEXT);
            foot = new Widgets.WrapText("", Theme.SMALL, Theme.MUTED);
            foot.setVisible(false);
            add(caption); add(body); add(foot);
            if (initial != null) append(initial);
        }

        String text() { return text.toString(); }
        String footText() { return foot.isVisible() ? foot.getText() : ""; }
        boolean isThinking() { return thinking != null; }

        void append(String s) {
            if (s == null || s.isEmpty()) return;
            boolean follow = following();
            stopThinking();
            text.append(s);
            body.setText(text.toString());
            ChatView.this.grew(follow);
        }

        /** Shows an animated, muted "thinking…" placeholder until the first token arrives. */
        void startThinking() {
            if (thinking != null) return;
            body.setFont(Theme.BASE.deriveFont(Font.ITALIC, 16f));
            body.setForeground(Theme.MUTED);
            body.setText("thinking…");
            thinking = new javax.swing.Timer(450, new java.awt.event.ActionListener() {
                public void actionPerformed(java.awt.event.ActionEvent e) {
                    dots = (dots + 1) % 4;
                    String d = dots == 0 ? "…" : dots == 1 ? "." : dots == 2 ? ".." : "...";
                    body.setText("thinking" + d);
                }
            });
            thinking.start();
        }

        void stopThinking() {
            if (thinking == null) return;
            thinking.stop(); thinking = null;
            body.setFont(Theme.BASE);
            body.setForeground(kind == Kind.USER ? new Color(0x0B, 0x3D, 0x5C) : Theme.TEXT);
            body.setText(text.toString());
        }

        /** Adds a line of small muted text below the bubble (sources, footer, "stopped"). */
        void addFoot(String s) {
            if (s == null || s.trim().isEmpty()) return;
            boolean follow = following();
            foot.setText(foot.getText().isEmpty() ? s.trim() : foot.getText() + "\n" + s.trim());
            foot.setVisible(true);
            ChatView.this.grew(follow);
        }

        private int[] measure(int w) {
            int maxBubble = Math.max(160, (int) (w * (kind == Kind.USER ? 0.72 : 0.86)));
            int innerMax = maxBubble - 2 * PAD_X;
            int natural = thinking != null ? body.getFontMetrics(body.getFont()).stringWidth("thinking...") + 6 : body.naturalWidth();
            int inner = Math.min(innerMax, Math.max(natural, 40));
            int bh = body.heightFor(inner) + 2 * PAD_Y;
            int bw = inner + 2 * PAD_X;
            int ch = caption.getPreferredSize().height;
            int fw = Math.min(w, Math.max(bw, maxBubble));
            int fh = foot.isVisible() ? foot.heightFor(fw - 8) + 6 : 0;
            return new int[]{bw, bh, ch, fw, fh, inner};
        }

        @Override public Dimension getPreferredSize() {
            int w = Widgets.widthFor(this, 700);
            int[] m = measure(w);
            return new Dimension(Math.min(w, 300), m[2] + 4 + m[1] + m[4]);
        }
        @Override public Dimension getMaximumSize() { return new Dimension(Integer.MAX_VALUE, getPreferredSize().height); }
        @Override public Dimension getMinimumSize() { return new Dimension(100, getPreferredSize().height); }

        @Override public void doLayout() {
            int w = getWidth();
            int[] m = measure(w);
            boolean right = kind == Kind.USER;
            int x = right ? w - m[0] : 0;
            Dimension cd = caption.getPreferredSize();
            caption.setBounds(right ? w - cd.width - 4 : x + 4, 0, cd.width, cd.height);
            bubble.setBounds(x, m[2] + 4, m[0], m[1]);
            body.setBounds(x + PAD_X, bubble.y + PAD_Y, m[5], m[1] - 2 * PAD_Y);
            if (foot.isVisible()) {
                int fx = right ? w - m[3] : 0;
                foot.setBounds(fx + 4, bubble.y + bubble.height + 6, m[3] - 8, m[4] - 6);
                foot.setAlignmentX(right ? 1f : 0f);
            }
        }

        @Override protected void paintComponent(Graphics g0) {
            Graphics2D g = Theme.aa(g0);
            Color fill, line;
            if (kind == Kind.USER) { fill = Widgets.ACCENT_TINT; line = Widgets.mix(Color.WHITE, Theme.ACCENT, 0.35f); }
            else if (kind == Kind.ERROR) { fill = Widgets.BAD_TINT; line = Widgets.mix(Color.WHITE, Theme.BAD, 0.45f); }
            else { fill = Color.WHITE; line = Theme.LINE; }
            g.setColor(fill); g.fillRoundRect(bubble.x, bubble.y, bubble.width - 1, bubble.height - 1, 20, 20);
            g.setColor(line); g.drawRoundRect(bubble.x, bubble.y, bubble.width - 1, bubble.height - 1, 20, 20);
            if (kind == Kind.ERROR) { g.setColor(Theme.BAD); g.fillRoundRect(bubble.x, bubble.y + 8, 4, bubble.height - 16, 4, 4); }
            g.dispose();
        }
    }
}
