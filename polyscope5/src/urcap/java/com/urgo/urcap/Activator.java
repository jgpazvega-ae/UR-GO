package com.urgo.urcap;

import com.ur.urcap.api.contribution.installation.swing.SwingInstallationNodeService;
import org.osgi.framework.BundleActivator;
import org.osgi.framework.BundleContext;

/**
 * PolyScope 5 integration glue. Compiled ONLY with the official URCap SDK API on the classpath (-Purcap).
 * STATUS: compiles against URCap API 1.14.0 (SDK 1.18.0) and packages as .urcap; NOT yet installed or run on URSim/a controller.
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
