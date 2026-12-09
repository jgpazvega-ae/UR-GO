package com.urgo.dev;

import com.urgo.client.UrGoClient;
import com.urgo.ui.TextEntry;
import com.urgo.ui.UrGoPanel;

import javax.swing.*;

/** Desktop launcher to try the PolyScope 5 panel against a Core (e.g. with the mock controller). NOT part of the URCap. */
public final class UrGoDevLauncher {
    public static void main(String[] args) {
        final String url = args.length > 0 ? args[0] : "http://127.0.0.1:8765";
        final String token = args.length > 1 ? args[1] : "";
        SwingUtilities.invokeLater(new Runnable() {
            public void run() {
                UrGoPanel panel = new UrGoPanel(new UrGoClient(url, token), new TextEntry() {
                    public void request(javax.swing.JComponent source, String title, String initial, Callback cb) {
                        String s = JOptionPane.showInputDialog(null, title, initial);
                        if (s != null) cb.onText(s);
                    }
                });
                JFrame f = new JFrame("UR GO - PolyScope 5 panel (dev launcher)");
                f.setDefaultCloseOperation(WindowConstants.EXIT_ON_CLOSE);
                f.setContentPane(panel);
                f.setSize(1280, 800);
                f.setVisible(true);
                panel.startPolling();
            }
        });
    }
}
