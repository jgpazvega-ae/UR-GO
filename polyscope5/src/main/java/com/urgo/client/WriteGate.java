package com.urgo.client;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.nio.file.StandardCopyOption;
import java.nio.file.StandardOpenOption;
import java.util.List;
import java.util.Properties;
import java.util.concurrent.CopyOnWriteArrayList;

/**
 * The LOCAL write consent: a switch that only the person at the pendant can turn on. It is independent of the Core's
 * write mode (both must be on). DEFAULT OFF: a missing, unreadable or malformed state file means OFF. The state is
 * persisted on the controller in a small properties file (never in the installation file, so loading an installation
 * from elsewhere cannot switch it on). Nothing in this class reaches the network.
 */
public final class WriteGate {
    public static final String DIR_PROPERTY = "urgo.data.dir";
    static final String FILE_NAME = "write-gate.properties";
    private static final String KEY = "writeEnabled";

    /** Persistence backend (a file in production, memory in tests). */
    public interface Store { boolean load(); void save(boolean enabled) throws IOException; }

    public interface Listener { void gateChanged(boolean enabled); }

    private final Store store;
    private volatile boolean enabled;
    private final List<Listener> listeners = new CopyOnWriteArrayList<Listener>();

    public WriteGate(Store store) {
        this.store = store;
        boolean v;
        try { v = store.load(); } catch (RuntimeException e) { v = false; }
        enabled = v;
    }

    /** Gate persisted under {@code urgo.data.dir} or {@code <user.home>/.urgo}. */
    public static WriteGate withDefaults() { return new WriteGate(new FileStore(defaultFile())); }

    /** Volatile gate (always starts OFF); used when no persistence is wanted. */
    public static WriteGate inMemory() {
        return new WriteGate(new Store() { public boolean load() { return false; } public void save(boolean e) { } });
    }

    static Path defaultFile() {
        String d = System.getProperty(DIR_PROPERTY);
        if (d == null || d.trim().isEmpty()) d = System.getProperty("user.home", ".") + "/.urgo";
        return Paths.get(d.trim(), FILE_NAME);
    }

    public boolean isEnabled() { return enabled; }

    public void addListener(Listener l) { listeners.add(l); }

    /**
     * Switches the gate. Persists first; when persisting fails the in-memory state still follows the request when it
     * turns the gate OFF (fail safe) but a failed switch-ON is not applied. Returns the resulting state.
     */
    public synchronized boolean set(boolean on) {
        if (on == enabled) return enabled;
        try { store.save(on); }
        catch (IOException e) { if (on) return enabled; }
        enabled = on;
        for (Listener l : listeners) { try { l.gateChanged(on); } catch (RuntimeException ignored) { } }
        return enabled;
    }

    /** Properties file store. The file is this class's own state file: it is replaced atomically on each change. */
    public static final class FileStore implements Store {
        private final Path file;
        public FileStore(Path file) { this.file = file; }
        public boolean load() {
            try {
                if (!Files.isRegularFile(file)) return false;
                Properties p = new Properties();
                InputStream in = Files.newInputStream(file, StandardOpenOption.READ);
                try { p.load(in); } finally { in.close(); }
                return "true".equals(p.getProperty(KEY));
            } catch (IOException e) { return false; }
            catch (RuntimeException e) { return false; }
        }
        public void save(boolean enabled) throws IOException {
            Files.createDirectories(file.getParent());
            Path tmp = file.resolveSibling(FILE_NAME + ".tmp");
            Properties p = new Properties();
            p.setProperty(KEY, String.valueOf(enabled));
            OutputStream o = Files.newOutputStream(tmp);
            try { p.store(o, "UR GO local write switch (default off)"); } finally { o.close(); }
            Files.move(tmp, file, StandardCopyOption.REPLACE_EXISTING);
        }
    }
}
