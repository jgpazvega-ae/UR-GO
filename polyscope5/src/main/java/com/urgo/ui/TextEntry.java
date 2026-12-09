package com.urgo.ui;

/**
 * Text input abstraction. On the Teach Pendant, Swing text fields do not open the on-screen keyboard by themselves: the
 * URCap integration supplies an implementation backed by the URCap API keyboard input. The dev launcher uses a dialog.
 */
public interface TextEntry {
    interface Callback { void onText(String text); }
    void request(String title, String initial, Callback cb);
}
