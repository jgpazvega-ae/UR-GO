package com.urgo.client;

import java.io.IOException;
import java.io.InputStream;
import java.nio.file.FileVisitOption;
import java.nio.file.FileVisitResult;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.nio.file.SimpleFileVisitor;
import java.nio.file.attribute.BasicFileAttributes;
import java.util.ArrayList;
import java.util.Collections;
import java.util.EnumSet;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/**
 * STRICTLY READ-ONLY discovery and reading of program files on the controller disk. It only lists directories, reads
 * file attributes and opens read-only input streams: it never opens a file for writing and never deletes, renames,
 * moves, creates or touches anything. Symbolic links are never followed (neither files nor directories), so the scan
 * cannot leave the directories it is pointed at.
 */
public final class ProgramFileReader {
    public static final int MAX_DEPTH = 3;
    public static final int MAX_FILES = 200;
    public static final long MAX_FILE_BYTES = 20L * 1024 * 1024;
    public static final long MAX_TOTAL_BYTES = 100L * 1024 * 1024;
    public static final String DIRS_PROPERTY = "urgo.programs.dir";

    /** A discovered file. {@link #bytes()} reads the content (read-only) when it is needed. */
    public static final class Found {
        public final Path path;
        public final String name;
        public final String kind;
        public final String mtime;
        public final long size;
        Found(Path path, String name, String kind, String mtime, long size) { this.path = path; this.name = name; this.kind = kind; this.mtime = mtime; this.size = size; }

        /** Reads the whole file with a read-only stream. */
        public byte[] bytes() throws IOException {
            InputStream in = Files.newInputStream(path, java.nio.file.StandardOpenOption.READ);
            try {
                java.io.ByteArrayOutputStream bo = new java.io.ByteArrayOutputStream((int) Math.min(size + 16, MAX_FILE_BYTES));
                byte[] buf = new byte[16384];
                int n;
                while ((n = in.read(buf)) > 0) bo.write(buf, 0, n);
                return bo.toByteArray();
            } finally { in.close(); }
        }
    }

    /** Outcome of a scan: the files that will be sent and a human-readable list of what was skipped and why. */
    public static final class Result {
        public final List<Found> files = new ArrayList<Found>();
        public final List<String> skipped = new ArrayList<String>();
        public final List<String> scannedDirs = new ArrayList<String>();
        public long totalBytes() { long t = 0; for (Found f : files) t += f.size; return t; }
    }

    private final List<Path> roots;

    public ProgramFileReader(List<Path> roots) { this.roots = new ArrayList<Path>(roots); }

    /** Default candidate directories plus the comma-separated system property {@code urgo.programs.dir}. */
    public static ProgramFileReader withDefaults() { return new ProgramFileReader(defaultRoots(System.getProperty(DIRS_PROPERTY), System.getProperty("user.home"))); }

    static List<Path> defaultRoots(String property, String home) {
        List<Path> r = new ArrayList<Path>();
        r.add(Paths.get("/programs"));
        r.add(Paths.get("/ursim/programs"));
        if (home != null && !home.isEmpty()) r.add(Paths.get(home, "programs"));
        if (property != null) for (String p : property.split(",")) if (!p.trim().isEmpty()) r.add(Paths.get(p.trim()));
        return r;
    }

    /** @return the kind for a file name, or null when the extension is not one we collect. */
    public static String kindOf(String fileName) {
        String n = fileName.toLowerCase(Locale.ROOT);
        if (n.endsWith(".urp") || n.endsWith(".urpx")) return "program";
        if (n.endsWith(".installation")) return "installation";
        if (n.endsWith(".script") || n.endsWith(".urscript")) return "script";
        return null;
    }

    /** Scans the candidate directories (missing ones are ignored). Deterministic order; honours all caps. */
    public Result scan() {
        Result res = new Result();
        final Set<Path> seen = new HashSet<Path>();
        final List<Found> candidates = new ArrayList<Found>();
        for (Path root : roots) {
            try {
                if (!Files.isDirectory(root)) continue;
                final Path real = root.toRealPath();
                if (!seen.add(real)) continue;
                res.scannedDirs.add(real.toString());
                Files.walkFileTree(real, EnumSet.noneOf(FileVisitOption.class), MAX_DEPTH + 1, new SimpleFileVisitor<Path>() {
                    @Override public FileVisitResult visitFile(Path file, BasicFileAttributes a) {
                        // attributes of a symlink describe the link itself (nothing is followed): regular files only
                        if (!a.isRegularFile() || a.isSymbolicLink()) return FileVisitResult.CONTINUE;
                        String kind = kindOf(file.getFileName().toString());
                        if (kind == null) return FileVisitResult.CONTINUE;
                        if (!seen.add(file.toAbsolutePath())) return FileVisitResult.CONTINUE;
                        String name = file.getFileName().toString();
                        Path rel = real.relativize(file);
                        if (rel.getNameCount() > 1) name = rel.toString().replace('/', '_').replace('\\', '_');
                        candidates.add(new Found(file, name, kind, java.time.Instant.ofEpochMilli(a.lastModifiedTime().toMillis()).toString(), a.size()));
                        return FileVisitResult.CONTINUE;
                    }
                    @Override public FileVisitResult visitFileFailed(Path file, IOException e) { return FileVisitResult.CONTINUE; }
                    @Override public FileVisitResult preVisitDirectory(Path dir, BasicFileAttributes a) {
                        return a.isSymbolicLink() ? FileVisitResult.SKIP_SUBTREE : FileVisitResult.CONTINUE;
                    }
                });
            } catch (IOException e) {
                res.skipped.add(root + ": " + e.getMessage());
            } catch (SecurityException e) {
                res.skipped.add(root + ": not readable");
            }
        }
        Collections.sort(candidates, new java.util.Comparator<Found>() { public int compare(Found a, Found b) { return a.path.toString().compareTo(b.path.toString()); } });
        Set<String> names = new HashSet<String>();
        long total = 0;
        for (Found f : candidates) {
            if (res.files.size() >= MAX_FILES) { res.skipped.add(f.name + ": more than " + MAX_FILES + " files"); continue; }
            if (f.size > MAX_FILE_BYTES) { res.skipped.add(f.name + ": larger than " + (MAX_FILE_BYTES >> 20) + " MB"); continue; }
            if (total + f.size > MAX_TOTAL_BYTES) { res.skipped.add(f.name + ": total limit of " + (MAX_TOTAL_BYTES >> 20) + " MB reached"); continue; }
            Found use = f;
            if (!names.add(f.name)) {   // same base name in another directory: keep both under a distinct name
                String n = f.name; int i = 2;
                while (!names.add(withSuffix(f.name, i))) i++;
                use = new Found(f.path, withSuffix(f.name, i), f.kind, f.mtime, f.size);
            }
            total += f.size;
            res.files.add(use);
        }
        return res;
    }

    private static String withSuffix(String name, int i) {
        int dot = name.lastIndexOf('.');
        return dot <= 0 ? name + "(" + i + ")" : name.substring(0, dot) + "(" + i + ")" + name.substring(dot);
    }
}
