package com.urgo.urcap;

import com.ur.urcap.api.contribution.ViewAPIProvider;
import com.ur.urcap.api.contribution.installation.swing.SwingInstallationNodeView;
import com.ur.urcap.api.domain.userinteraction.keyboard.KeyboardInputCallback;
import com.ur.urcap.api.domain.userinteraction.keyboard.KeyboardTextInput;
import com.urgo.client.UrGoClient;
import com.urgo.ui.TextEntry;
import com.urgo.ui.UrGoPanel;

import javax.swing.JButton;
import javax.swing.JComponent;
import javax.swing.JLabel;
import javax.swing.JPanel;
import javax.swing.JTextField;
import java.awt.BorderLayout;

/** Hosts the UR GO Swing panel and routes text input through the pendant's on-screen keyboard (URCap API). */
public class UrGoInstallationNodeView implements SwingInstallationNodeView<UrGoInstallationNodeContribution> {
    private final ViewAPIProvider api;
    private UrGoPanel panel;
    private UrGoClient client;

    public UrGoInstallationNodeView(ViewAPIProvider api) { this.api = api; }

    @Override
    public void buildUI(JPanel jPanel, UrGoInstallationNodeContribution contribution) {
        jPanel.setLayout(new BorderLayout());
        client = new UrGoClient(contribution.getCoreUrl(), "");
        panel = new UrGoPanel(client, new TextEntry() {
            @Override
            public void request(JComponent source, String title, String initial, final Callback cb) {
                KeyboardTextInput kb = api.getUserInterfaceAPI().getUserInteraction().getKeyboardInputFactory().createStringKeyboardInput();
                kb.setInitialValue(initial == null ? "" : initial);
                KeyboardInputCallback<String> callback = new KeyboardInputCallback<String>() {
                    @Override public void onOk(String value) { cb.onText(value); }
                };
                // The URCap keyboard API is only defined for these three component types.
                if (source instanceof JButton) kb.show((JButton) source, callback);
                else if (source instanceof JLabel) kb.show((JLabel) source, callback);
                else if (source instanceof JTextField) kb.show((JTextField) source, callback);
            }
        });
        panel.setUrlListener(new UrGoPanel.UrlListener() {
            @Override public void onUrlChanged(String u) { if (current != null) current.setCoreUrl(u); }
        });
        jPanel.add(panel, BorderLayout.CENTER);
    }

    void open(UrGoInstallationNodeContribution c) {
        current = c;
        if (client != null) client.setBaseUrl(c.getCoreUrl());
        if (panel != null) panel.startPolling();
    }

    private UrGoInstallationNodeContribution current;

    void close() { if (panel != null) panel.stopPolling(); }
}
