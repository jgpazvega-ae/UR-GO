package com.urgo.ui;

import javax.swing.*;
import java.awt.*;
import java.awt.event.ActionEvent;
import java.awt.event.ActionListener;
import java.util.ArrayList;
import java.util.List;

/**
 * Minimal tab strip (toggle buttons + CardLayout). Used instead of JTabbedPane because PolyScope 5's look-and-feel
 * draws JTabbedPane headers misaligned (observed on PolyScope 5.26); plain buttons render the same everywhere and
 * give large touch targets for the pendant.
 */
public class TabView extends JPanel {
    public interface Listener { void selected(Component c); }

    private final JPanel bar = new JPanel(new GridLayout(1, 0, 4, 0));
    private final JPanel cards = new JPanel(new CardLayout());
    private final ButtonGroup group = new ButtonGroup();
    private final List<Component> comps = new ArrayList<Component>();
    private final List<JToggleButton> buttons = new ArrayList<JToggleButton>();
    private final Font font;
    private Listener listener;
    private int selected = -1;

    public TabView(Font font) {
        super(new BorderLayout(0, 6));
        this.font = font;
        add(bar, BorderLayout.NORTH);
        add(cards, BorderLayout.CENTER);
    }

    public void setListener(Listener l) { this.listener = l; }

    public void addTab(String title, Component c) {
        final int idx = comps.size();
        JToggleButton b = new JToggleButton(title);
        b.setFont(font);
        b.setPreferredSize(new Dimension(80, 52));
        b.addActionListener(new ActionListener() { public void actionPerformed(ActionEvent e) { select(idx); } });
        group.add(b); bar.add(b); buttons.add(b); comps.add(c); cards.add(c, String.valueOf(idx));
        if (selected < 0) select(0);
    }

    public void select(int idx) {
        selected = idx;
        buttons.get(idx).setSelected(true);
        ((CardLayout) cards.getLayout()).show(cards, String.valueOf(idx));
        if (listener != null) listener.selected(comps.get(idx));
    }

    public int getTabCount() { return comps.size(); }
    public Component getSelectedComponent() { return selected < 0 ? null : comps.get(selected); }
}
