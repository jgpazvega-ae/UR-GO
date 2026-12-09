package com.urgo.ui;

/**
 * Text input abstraction. On the Teach Pendant, Swing text fields do not open the on-screen keyboard by themselves: the
 * URCap integration supplies an implementation backed by the URCap API keyboard input. The dev launcher uses a dialog.
 */
public interface TextEntry {
    interface Callback { void onText(String text); }
    /**
     * @param source the Swing component that triggered the request. The URCap keyboard API can only be shown for a
     *               JTextField, JLabel or JButton, so the implementation needs to know which component asked.
     */
    void request(javax.swing.JComponent source, String title, String initial, Callback cb);
}
