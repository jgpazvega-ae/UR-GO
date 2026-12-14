package com.urgo.ui;

import javax.swing.*;
import java.awt.*;
import java.awt.event.ActionEvent;
import java.awt.event.ActionListener;
import java.util.ArrayList;
import java.util.List;

/**
 * PolyScope X-style navigation: a dark vertical rail on the left and a CardLayout on the right. Not a JTabbedPane
 * because PolyScope 5's look-and-feel draws its headers misaligned (observed on 5.26); hand-painted toggle buttons
 * look the same everywhere and give large touch targets for the pendant.
 */
public class TabView extends JPanel {
    public interface Listener { void selected(Component c); }

    private final JPanel rail = new JPanel();
    private final JPanel cards = new JPanel(new CardLayout());
    private final ButtonGroup group = new ButtonGroup();
    private final List<Component> comps = new ArrayList<Component>();
    private final List<JToggleButton> buttons = new ArrayList<JToggleButton>();
    private Listener listener;
    private int selected = -1;

    public TabView(Font font) {
        super(new BorderLayout(14, 0));
        setOpaque(false);
        rail.setLayout(new BoxLayout(rail, BoxLayout.Y_AXIS));
        rail.setBackground(Theme.RAIL);
        rail.setBorder(BorderFactory.createEmptyBorder(10, 0, 10, 0));
        rail.setPreferredSize(new Dimension(176, 100));
        cards.setOpaque(false);
        add(rail, BorderLayout.WEST);
        add(cards, BorderLayout.CENTER);
    }

    public void setListener(Listener l) { this.listener = l; }

    public void addTab(String title, Component c) {
        final int idx = comps.size();
        JToggleButton b = new Theme.NavButton(title);
        b.setAlignmentX(Component.LEFT_ALIGNMENT);
        Dimension d = new Dimension(176, 54);
        b.setPreferredSize(d); b.setMinimumSize(d); b.setMaximumSize(d);
        b.addActionListener(new ActionListener() { public void actionPerformed(ActionEvent e) { select(idx); } });
        group.add(b); rail.add(b); buttons.add(b); comps.add(c); cards.add(c, String.valueOf(idx));
        if (selected < 0) select(0);
    }

    /** Pins a note at the bottom of the rail (e.g. the read-only reminder). */
    public void addRailFooter(JComponent c) {
        rail.add(Box.createVerticalGlue());
        c.setAlignmentX(Component.LEFT_ALIGNMENT);
        rail.add(c);
    }

    public void select(int idx) {
        selected = idx;
        buttons.get(idx).setSelected(true);
        ((CardLayout) cards.getLayout()).show(cards, String.valueOf(idx));
        if (listener != null) listener.selected(comps.get(idx));
    }

    @Override protected void paintComponent(Graphics g) { super.paintComponent(g); }

    public int getTabCount() { return comps.size(); }
    public Component getSelectedComponent() { return selected < 0 ? null : comps.get(selected); }
}
