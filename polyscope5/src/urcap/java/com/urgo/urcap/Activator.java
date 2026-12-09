package com.urgo.urcap;

import com.ur.urcap.api.contribution.installation.swing.SwingInstallationNodeService;
import org.osgi.framework.BundleActivator;
import org.osgi.framework.BundleContext;

/**
 * PolyScope 5 integration glue. Compiled ONLY with the official URCap SDK API on the classpath (-Purcap).
 * STATUS: written against the URCap API as documented in the SDK; NOT compiled or tested in the project's CI
 * environment because the SDK archive is distributed by Universal Robots behind a login (see DEVELOPMENT_STATUS.md).
 */
public class Activator implements BundleActivator {
    @Override
    public void start(final BundleContext context) {
        context.registerService(SwingInstallationNodeService.class, new UrGoInstallationNodeService(), null);
    }

    @Override
    public void stop(final BundleContext context) {
    }
}
