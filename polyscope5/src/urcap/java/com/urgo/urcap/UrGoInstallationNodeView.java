package com.urgo.urcap;

import com.ur.urcap.api.contribution.ViewAPIProvider;
import com.ur.urcap.api.contribution.installation.swing.SwingInstallationNodeView;
import com.ur.urcap.api.domain.userinteraction.keyboard.KeyboardInputCallback;
import com.ur.urcap.api.domain.userinteraction.keyboard.KeyboardTextInput;
import com.urgo.client.UrGoClient;
import com.urgo.ui.TextEntry;
import com.urgo.ui.UrGoPanel;

import javax.swing.JPanel;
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
            public void request(String title, String initial, final Callback cb) {
                KeyboardTextInput kb = api.getUserInterfaceAPI().getUserInteraction().getKeyboardInputFactory().createStringKeyboardInput();
                kb.setInitialValue(initial == null ? "" : initial);
                kb.show(jPanel, new KeyboardInputCallback<String>() {
                    @Override public void onOk(String value) { cb.onText(value); }
                    @Override public void onCancel() { }
                });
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
