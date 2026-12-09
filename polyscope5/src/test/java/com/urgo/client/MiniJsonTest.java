package com.urgo.client;

import static org.junit.Assert.*;

import java.util.*;
import org.junit.Test;

public class MiniJsonTest {
    @Test public void parsesNestedStructuresAndTypes() {
        Object j = MiniJson.parse("{\"a\":{\"b\":[1,2.5,\"x\",true,null]},\"s\":\"h\\u00e9llo\\n\\\"q\\\"\",\"n\":-3e2}");
        assertEquals("héllo\n\"q\"", MiniJson.str(j, "s", null));
        assertEquals(5, MiniJson.list(j, "a.b").size());
        assertEquals(2.5, (Double) MiniJson.list(j, "a.b").get(1), 0.0);
        assertNull(MiniJson.list(j, "a.b").get(4));
        assertEquals("-300", MiniJson.str(j, "n", null));
        assertEquals("dflt", MiniJson.str(j, "a.zzz.q", "dflt"));
    }
    @Test public void roundTrips() {
        Map<String, Object> m = new LinkedHashMap<String, Object>();
        m.put("msg", "line1\nline2 \"quoted\" \\ \u00f1");
        m.put("n", 3); m.put("f", 1.5); m.put("t", Boolean.TRUE); m.put("l", Arrays.<Object>asList("a", 2));
        String s = MiniJson.stringify(m);
        Object back = MiniJson.parse(s);
        assertEquals("line1\nline2 \"quoted\" \\ \u00f1", MiniJson.str(back, "msg", null));
        assertEquals("3", MiniJson.str(back, "n", null));
        assertEquals(s, MiniJson.stringify(back));
    }
    @Test public void emptyContainers() { assertTrue(MiniJson.map(MiniJson.parse("{}"), "x").isEmpty()); assertTrue(((List<?>) MiniJson.parse(" [ ] ")).isEmpty()); }
    @Test(expected = IllegalArgumentException.class) public void rejectsTrailingGarbage() { MiniJson.parse("{} x"); }
    @Test(expected = RuntimeException.class) public void rejectsTruncated() { MiniJson.parse("{\"a\":"); }
}
