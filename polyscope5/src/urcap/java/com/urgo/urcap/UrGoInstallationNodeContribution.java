package com.urgo.urcap;

import com.ur.urcap.api.contribution.InstallationNodeContribution;
import com.ur.urcap.api.domain.data.DataModel;
import com.ur.urcap.api.domain.script.ScriptWriter;

/**
 * Persists only the UR GO Core URL in the installation DataModel (the token is intentionally NOT stored in the
 * installation file; it is entered per session). UR GO emits NO URScript: generateScript() is deliberately empty,
 * so the URCap cannot influence robot motion or program execution.
 */
public class UrGoInstallationNodeContribution implements InstallationNodeContribution {
    static final String KEY_CORE_URL = "core_url";
    static final String DEFAULT_CORE_URL = "http://192.168.0.50:8765";

    private final UrGoInstallationNodeView view;
    private final DataModel model;

    public UrGoInstallationNodeContribution(UrGoInstallationNodeView view, DataModel model) {
        this.view = view;
        this.model = model;
    }

    String getCoreUrl() { return model.get(KEY_CORE_URL, DEFAULT_CORE_URL); }
    void setCoreUrl(String url) { model.set(KEY_CORE_URL, url); }

    @Override
    public void openView() { view.open(this); }

    @Override
    public void closeView() { view.close(); }

    @Override
    public void generateScript(ScriptWriter writer) {
        // Intentionally empty: UR GO is read-only and never generates or injects URScript.
    }
}
