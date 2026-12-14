package com.urgo.ui;

import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Parses the plain-text reports produced by {@link Views} (and the Core's protective-stop text) into sections, so the
 * pendant can show them as cards with aligned key/value rows, coloured tags and warning banners. Pure: no Swing.
 *
 * <p>Recognised: {@code == Title ==} and {@code ALL CAPS TITLE (optional note):} section headers; {@code ***...***},
 * {@code WARNING: ...} and all-caps headline banners; {@code - key: value  [provenance]} / {@code - key: unavailable
 * (note)} rows; {@code Key: value} rows; {@code Summary: a=1  b=2} counters; numbered or {@code - [severity] title}
 * items with their indented detail lines; plain bullets. Anything else is kept as a text line.</p>
 */
final class ReportModel {
    enum Kind { ROW, BULLET, TEXT, ITEM }

    static final class Entry {
        final Kind kind;
        String key, value, tag, note;
        final List<Entry> children = new ArrayList<Entry>();
        Entry(Kind kind) { this.kind = kind; }
        @Override public String toString() { return kind + "(" + key + "|" + value + "|" + tag + "|" + note + ")" + (children.isEmpty() ? "" : children.toString()); }
    }

    static final class Section {
        /** null for the untitled lead section. */
        final String title;
        String subtitle;
        /** non-null for a banner: "warn" or "bad"; banners carry their text in {@code subtitle}. */
        final String banner;
        final List<Entry> entries = new ArrayList<Entry>();
        Section(String title, String banner) { this.title = title; this.banner = banner; }
        boolean isBanner() { return banner != null; }
        @Override public String toString() { return (banner != null ? "BANNER[" + banner + "] " + subtitle : "SECTION " + title) + " " + entries; }
    }

    private static final Pattern EQ_HEADER = Pattern.compile("^==\\s*(.+?)\\s*==$");
    private static final Pattern CAPS_HEADER = Pattern.compile("^([A-Z][A-Z0-9 /&'-]*[A-Z])\\s*(?:\\((.*)\\))?:$");
    private static final Pattern STARS = Pattern.compile("^\\*{3}\\s*(.*?)\\s*\\*{3}$");
    private static final Pattern WARNING = Pattern.compile("^(?:WARNING|CAUTION):\\s*(.+)$");
    private static final Pattern CAPS_HEADLINE = Pattern.compile("^([A-Z][A-Z0-9 /&'-]{3,}[A-Z])(?:\\s+\\[([^\\]]+)\\])?$");
    private static final Pattern NUMBERED = Pattern.compile("^(\\d+)\\.\\s+(?:\\[([^\\]]+)\\]\\s+)?(.*?)(?:\\s{2,}\\[([^\\]]+)\\])?$");
    private static final Pattern BULLET = Pattern.compile("^[-*•]\\s+(.*)$");
    private static final Pattern SEVERITY_ITEM = Pattern.compile("^\\[([^\\]]+)\\]\\s+(.*)$");
    private static final Pattern KEY_VALUE = Pattern.compile("^([^:]{1,60}?):\\s+(.*)$");
    private static final Pattern PROVENANCE = Pattern.compile("^(.*?)\\s{2,}\\[([A-Za-z_][A-Za-z0-9_ -]*)\\]$");
    private static final Pattern NOTE = Pattern.compile("^(.*?)\\s{2,}\\((.*)\\)$");
    private static final Pattern COUNTER = Pattern.compile("([A-Za-z_][A-Za-z0-9_]*)=(\\S+)");

    private ReportModel() { }

    static List<Section> parse(String text) {
        List<Section> out = new ArrayList<Section>();
        if (text == null) return out;
        Section cur = null;
        Entry item = null;
        int itemIndent = -1;
        for (String raw : text.replace("\r", "").split("\n")) {
            String line = rtrim(raw);
            String t = line.trim();
            int indent = line.length() - line.replaceAll("^\\s+", "").length();
            if (t.isEmpty()) { item = null; continue; }

            // detail lines of an open item (indented deeper than the item itself)
            if (item != null && indent > itemIndent && !t.startsWith("- ") && !NUMBERED.matcher(t).matches()) {
                item.children.add(detail(t));
                continue;
            }
            item = null;

            Matcher m;
            if ((m = STARS.matcher(t)).matches()) { out.add(banner(m.group(1), "warn")); cur = null; continue; }
            if ((m = WARNING.matcher(t)).matches()) { out.add(banner(m.group(1), "warn")); cur = null; continue; }
            if ((m = EQ_HEADER.matcher(t)).matches()) { cur = new Section(m.group(1), null); out.add(cur); continue; }
            if (indent == 0 && (m = CAPS_HEADER.matcher(t)).matches()) {
                cur = new Section(sentence(m.group(1)), null);
                cur.subtitle = m.group(2);
                out.add(cur);
                continue;
            }
            if (indent == 0 && (m = CAPS_HEADLINE.matcher(t)).matches()) {
                Section b = banner(sentence(m.group(1)), "warn");
                if (m.group(2) != null) b.subtitle += "  [" + m.group(2) + "]";
                out.add(b); cur = null; continue;
            }
            if (cur == null) { cur = new Section(null, null); out.add(cur); }

            if ((m = NUMBERED.matcher(t)).matches()) {
                Entry e = new Entry(Kind.ITEM);
                e.key = m.group(1);
                e.value = m.group(3);
                e.tag = m.group(2) != null ? m.group(2) : m.group(4);
                cur.entries.add(e); item = e; itemIndent = indent;
                continue;
            }
            if ((m = BULLET.matcher(t)).matches()) {
                String body = m.group(1);
                Matcher s = SEVERITY_ITEM.matcher(body);
                if (s.matches()) {
                    Entry e = new Entry(Kind.ITEM);
                    e.tag = s.group(1); e.value = s.group(2);
                    cur.entries.add(e); item = e; itemIndent = indent;
                    continue;
                }
                Entry row = row(body, true);
                cur.entries.add(row != null ? row : text(Kind.BULLET, body));
                continue;
            }
            if (t.startsWith("Summary:") && COUNTER.matcher(t).find()) {
                Section s = new Section("Summary", null);
                out.add(s);
                Matcher c = COUNTER.matcher(t.substring("Summary:".length()));
                while (c.find()) { Entry e = new Entry(Kind.ROW); e.key = c.group(1); e.value = c.group(2); s.entries.add(e); }
                cur = new Section(null, null); out.add(cur);
                continue;
            }
            Entry row = indent == 0 ? row(t, false) : null;
            // a stand-alone "CONFIDENCE: HIGH - ..." line does not belong to the section above it
            if (row != null && row.key.length() > 3 && row.key.equals(row.key.toUpperCase()) && !cur.entries.isEmpty()) { cur = new Section(null, null); out.add(cur); }
            cur.entries.add(row != null ? row : text(Kind.TEXT, t));
        }
        // drop empty untitled sections created as placeholders
        for (int i = out.size() - 1; i >= 0; i--) if (!out.get(i).isBanner() && out.get(i).title == null && out.get(i).entries.isEmpty()) out.remove(i);
        return out;
    }

    /** True when parsing found real structure (headers, rows, items or banners), i.e. the cards view is worth it. */
    static boolean structured(List<Section> sections) {
        for (Section s : sections) {
            if (s.isBanner() || s.title != null) return true;
            for (Entry e : s.entries) if (e.kind == Kind.ROW || e.kind == Kind.ITEM) return true;
        }
        return false;
    }

    private static Section banner(String text, String level) { Section s = new Section(null, level); s.subtitle = text; return s; }

    private static Entry text(Kind k, String t) { Entry e = new Entry(k); e.value = t; return e; }

    private static Entry detail(String t) {
        if (t.startsWith("->")) return text(Kind.TEXT, t.substring(2).trim());
        Entry r = row(t, false);
        return r != null ? r : text(Kind.TEXT, t);
    }

    /** {@code key: value  [prov]} / {@code key: value  (note)}; null when the line is not a key/value pair. */
    private static Entry row(String body, boolean bullet) {
        Matcher kv = KEY_VALUE.matcher(body);
        if (!kv.matches()) return null;
        String key = kv.group(1).trim(), value = kv.group(2).trim(), tag = null, note = null;
        Matcher p = PROVENANCE.matcher(value);
        Matcher n = NOTE.matcher(value);
        if (p.matches()) { value = p.group(1).trim(); tag = p.group(2); }
        else if (n.matches()) { value = n.group(1).trim(); note = n.group(2).trim(); }
        // plain sentences that merely contain a colon stay text: keys are short labels
        if (tag == null && note == null && (key.length() > (bullet ? 48 : 32) || key.endsWith(".") || key.startsWith("No ") || value.startsWith("no "))) return null;
        Entry e = new Entry(Kind.ROW);
        e.key = key; e.value = value; e.tag = tag; e.note = note;
        return e;
    }

    private static String sentence(String caps) {
        String s = caps.trim().toLowerCase();
        return s.isEmpty() ? s : Character.toUpperCase(s.charAt(0)) + s.substring(1);
    }

    private static String rtrim(String s) {
        int e = s.length();
        while (e > 0 && Character.isWhitespace(s.charAt(e - 1))) e--;
        return s.substring(0, e);
    }
}
