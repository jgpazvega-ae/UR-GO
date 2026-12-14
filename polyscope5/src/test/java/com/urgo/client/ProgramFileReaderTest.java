package com.urgo.client;

import static org.junit.Assert.*;

import java.io.IOException;
import java.nio.file.*;
import java.nio.file.attribute.FileTime;
import java.util.*;
import org.junit.*;
import org.junit.rules.TemporaryFolder;

public class ProgramFileReaderTest {
    @Rule public TemporaryFolder tmp = new TemporaryFolder();

    private Path write(Path p, byte[] b, long mtime) throws IOException {
        Files.createDirectories(p.getParent());
        Files.write(p, b);
        Files.setLastModifiedTime(p, FileTime.fromMillis(mtime));
        return p;
    }

    private Map<Path, String> snapshot(Path root) throws IOException {
        final Map<Path, String> m = new TreeMap<Path, String>();
        Files.walkFileTree(root, new SimpleFileVisitor<Path>() {
            @Override public FileVisitResult visitFile(Path f, java.nio.file.attribute.BasicFileAttributes a) throws IOException {
                m.put(f, Arrays.toString(Files.readAllBytes(f)) + "@" + Files.getLastModifiedTime(f).toMillis());
                return FileVisitResult.CONTINUE;
            }
        });
        return m;
    }

    @Test public void readingNeverChangesBytesOrMtimeAndFiltersByExtension() throws Exception {
        Path root = tmp.newFolder("programs").toPath();
        long t = 1_600_000_000_000L;
        write(root.resolve("pick.urp"), "urp-data".getBytes("UTF-8"), t);
        write(root.resolve("sub/place.urpx"), new byte[]{1, 2, 3}, t + 1000);
        write(root.resolve("default.installation"), "inst".getBytes("UTF-8"), t + 2000);
        write(root.resolve("a.script"), "textmsg(\"x\")".getBytes("UTF-8"), t + 3000);
        write(root.resolve("b.urscript"), "x".getBytes("UTF-8"), t + 4000);
        write(root.resolve("notes.txt"), "ignored".getBytes("UTF-8"), t);
        write(root.resolve("photo.png"), new byte[]{9}, t);
        Map<Path, String> before = snapshot(root);

        ProgramFileReader.Result r = new ProgramFileReader(Arrays.asList(root, tmp.getRoot().toPath().resolve("missing"))).scan();
        Map<String, ProgramFileReader.Found> byName = new HashMap<String, ProgramFileReader.Found>();
        for (ProgramFileReader.Found f : r.files) byName.put(f.name, f);
        assertEquals(new HashSet<String>(Arrays.asList("pick.urp", "sub_place.urpx", "default.installation", "a.script", "b.urscript")), byName.keySet());
        assertEquals("program", byName.get("pick.urp").kind);
        assertEquals("program", byName.get("sub_place.urpx").kind);
        assertEquals("installation", byName.get("default.installation").kind);
        assertEquals("script", byName.get("a.script").kind);
        assertEquals(8, byName.get("pick.urp").size);
        assertEquals(java.time.Instant.ofEpochMilli(t).toString(), byName.get("pick.urp").mtime);
        for (ProgramFileReader.Found f : r.files) assertEquals(f.size, f.bytes().length);
        assertEquals("urp-data", new String(byName.get("pick.urp").bytes(), "UTF-8"));

        assertEquals("bytes and mtimes unchanged, nothing created or removed", before, snapshot(root));
        try (DirectoryStream<Path> ds = Files.newDirectoryStream(root)) { int n = 0; for (Path p : ds) n++; assertEquals("no file created", 7, n); }
    }

    @Test public void readOnlyFilesCanBeReadAndStayReadOnly() throws Exception {
        Path root = tmp.newFolder("ro").toPath();
        Path f = write(root.resolve("locked.urp"), "x".getBytes(), 1_500_000_000_000L);
        assertTrue(f.toFile().setReadOnly());
        Map<Path, String> before = snapshot(root);
        ProgramFileReader.Result r = new ProgramFileReader(Arrays.asList(root)).scan();
        assertEquals(1, r.files.size());
        assertEquals("x", new String(r.files.get(0).bytes()));
        assertEquals(before, snapshot(root));
        f.toFile().setWritable(true);
    }

    @Test public void symlinksAreNotFollowed() throws Exception {
        Path outside = tmp.newFolder("outside").toPath();
        write(outside.resolve("secret.urp"), "s".getBytes(), 1_500_000_000_000L);
        Path root = tmp.newFolder("p").toPath();
        write(root.resolve("ok.urp"), "ok".getBytes(), 1_500_000_000_000L);
        try {
            Files.createSymbolicLink(root.resolve("linkdir"), outside);
            Files.createSymbolicLink(root.resolve("linkfile.urp"), outside.resolve("secret.urp"));
        } catch (UnsupportedOperationException | IOException e) { Assume.assumeNoException(e); }
        ProgramFileReader.Result r = new ProgramFileReader(Arrays.asList(root)).scan();
        assertEquals(1, r.files.size());
        assertEquals("ok.urp", r.files.get(0).name);
    }

    @Test public void depthIsLimitedToThree() throws Exception {
        Path root = tmp.newFolder("d").toPath();
        write(root.resolve("l0.urp"), "x".getBytes(), 1);
        write(root.resolve("a/l1.urp"), "x".getBytes(), 1);
        write(root.resolve("a/b/l2.urp"), "x".getBytes(), 1);
        write(root.resolve("a/b/c/l3.urp"), "x".getBytes(), 1);
        write(root.resolve("a/b/c/d/l4.urp"), "x".getBytes(), 1);
        Set<String> names = new HashSet<String>();
        for (ProgramFileReader.Found f : new ProgramFileReader(Arrays.asList(root)).scan().files) names.add(f.name);
        assertEquals(new HashSet<String>(Arrays.asList("l0.urp", "a_l1.urp", "a_b_l2.urp", "a_b_c_l3.urp")), names);
    }

    @Test public void capsOnCountAndSizeAreEnforcedAndReported() throws Exception {
        Path root = tmp.newFolder("caps").toPath();
        for (int i = 0; i < 205; i++) write(root.resolve(String.format("f%03d.urp", i)), new byte[]{1}, 1);
        ProgramFileReader.Result r = new ProgramFileReader(Arrays.asList(root)).scan();
        assertEquals(ProgramFileReader.MAX_FILES, r.files.size());
        assertEquals(5, r.skipped.size());

        Path big = tmp.newFolder("big").toPath();
        try (java.io.RandomAccessFile raf = new java.io.RandomAccessFile(big.resolve("huge.urp").toFile(), "rw")) { raf.setLength(ProgramFileReader.MAX_FILE_BYTES + 1); }
        write(big.resolve("small.urp"), new byte[]{1}, 1);
        r = new ProgramFileReader(Arrays.asList(big)).scan();
        assertEquals(1, r.files.size()); assertEquals("small.urp", r.files.get(0).name);
        assertTrue(r.skipped.get(0), r.skipped.get(0).startsWith("huge.urp"));

        Path tot = tmp.newFolder("tot").toPath();   // 6 x 19 MB sparse files: the 6th would pass 100 MB
        for (int i = 0; i < 6; i++) try (java.io.RandomAccessFile raf = new java.io.RandomAccessFile(tot.resolve("p" + i + ".urp").toFile(), "rw")) { raf.setLength(19L * 1024 * 1024); }
        r = new ProgramFileReader(Arrays.asList(tot)).scan();
        assertEquals(5, r.files.size()); assertEquals(1, r.skipped.size());
        assertTrue(r.totalBytes() <= ProgramFileReader.MAX_TOTAL_BYTES);
    }

    @Test public void sameBaseNameInTwoRootsKeepsBothUnderDistinctNamesAndOverlapIsDeduplicated() throws Exception {
        Path a = tmp.newFolder("a").toPath(), b = tmp.newFolder("b").toPath();
        write(a.resolve("job.urp"), "A".getBytes(), 1); write(b.resolve("job.urp"), "B".getBytes(), 1);
        ProgramFileReader.Result r = new ProgramFileReader(Arrays.asList(a, b, a)).scan();
        assertEquals(2, r.files.size());
        assertNotEquals(r.files.get(0).name, r.files.get(1).name);
    }

    @Test public void defaultRootsIncludeStandardDirsHomeAndSystemProperty() {
        List<Path> r = ProgramFileReader.defaultRoots("/x/one, /y/two", "/home/ur");
        assertEquals(Arrays.asList(Paths.get("/programs"), Paths.get("/ursim/programs"), Paths.get("/home/ur", "programs"), Paths.get("/x/one"), Paths.get("/y/two")), r);
    }
}
