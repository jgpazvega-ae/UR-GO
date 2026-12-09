package com.urgo.urcap;

import com.ur.urcap.api.contribution.installation.ContributionConfiguration;
import com.ur.urcap.api.contribution.installation.CreationContext;
import com.ur.urcap.api.contribution.installation.InstallationAPIProvider;
import com.ur.urcap.api.contribution.installation.swing.SwingInstallationNodeService;
import com.ur.urcap.api.contribution.installation.swing.SwingInstallationNodeView;
import com.ur.urcap.api.domain.data.DataModel;
import com.ur.urcap.api.contribution.ViewAPIProvider;

import java.util.Locale;

/** Registers the "UR GO" entry in the PolyScope 5 Installation tab. */
public class UrGoInstallationNodeService implements SwingInstallationNodeService<UrGoInstallationNodeContribution, UrGoInstallationNodeView> {
    @Override
    public void configureContribution(ContributionConfiguration configuration) {
        // No special configuration (not a default-visible node).
    }

    @Override
    public String getTitle(Locale locale) {
        return "UR GO";
    }

    @Override
    public UrGoInstallationNodeView createView(ViewAPIProvider apiProvider) {
        return new UrGoInstallationNodeView(apiProvider);
    }

    @Override
    public UrGoInstallationNodeContribution createInstallationNode(InstallationAPIProvider apiProvider, UrGoInstallationNodeView view, DataModel model, CreationContext context) {
        return new UrGoInstallationNodeContribution(view, model);
    }
}
