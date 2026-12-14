package com.urgo.ui;

import java.awt.*;
import java.awt.geom.*;

/** Hand-painted vector icons (Java2D shapes only, no glyphs or image files) for the navigation rail. */
final class Icons {
    private Icons() { }

    /** Paints the icon matching a nav label inside the square (x, y, size, size). Unknown labels get a dot-in-ring. */
    static void paint(Graphics2D g0, String label, int x, int y, int s, Color c) {
        Graphics2D g = (Graphics2D) g0.create();
        g.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON);
        g.setRenderingHint(RenderingHints.KEY_STROKE_CONTROL, RenderingHints.VALUE_STROKE_PURE);
        g.translate(x, y);
        g.scale(s / 24.0, s / 24.0);
        g.setColor(c);
        g.setStroke(new BasicStroke(2f, BasicStroke.CAP_ROUND, BasicStroke.JOIN_ROUND));
        String k = label == null ? "" : label.trim().toLowerCase();
        if (k.startsWith("chat")) chat(g);
        else if (k.startsWith("status")) status(g);
        else if (k.startsWith("diagn")) diagnose(g);
        else if (k.startsWith("live")) live(g);
        else if (k.startsWith("program")) program(g);
        else if (k.startsWith("install")) install(g);
        else if (k.startsWith("prot")) protStop(g);
        else if (k.startsWith("optim")) optimize(g);
        else if (k.equals("ai") || k.startsWith("ai ")) ai(g);
        else if (k.startsWith("setting")) settings(g);
        else fallback(g);
        g.dispose();
    }

    private static void chat(Graphics2D g) {
        Path2D p = new Path2D.Double();
        p.moveTo(6, 4); p.lineTo(18, 4); p.quadTo(21, 4, 21, 7); p.lineTo(21, 13);
        p.quadTo(21, 16, 18, 16); p.lineTo(11, 16); p.lineTo(6, 20.5); p.lineTo(6.5, 16);
        p.quadTo(3, 16, 3, 13); p.lineTo(3, 7); p.quadTo(3, 4, 6, 4);
        g.draw(p);
        g.fill(new Ellipse2D.Double(7, 9, 2.4, 2.4)); g.fill(new Ellipse2D.Double(10.8, 9, 2.4, 2.4)); g.fill(new Ellipse2D.Double(14.6, 9, 2.4, 2.4));
    }

    private static void status(Graphics2D g) {
        g.draw(new Arc2D.Double(3, 5, 18, 18, 0, 180, Arc2D.OPEN));
        g.draw(new Line2D.Double(3, 14, 3, 18)); g.draw(new Line2D.Double(21, 14, 21, 18));
        g.draw(new Line2D.Double(3, 18, 21, 18));
        g.draw(new Line2D.Double(12, 16, 16.5, 9.5));
        g.fill(new Ellipse2D.Double(10.3, 14.3, 3.4, 3.4));
    }

    private static void diagnose(Graphics2D g) {
        // stethoscope: two ear tubes joining into one tube that ends in a chest piece
        Path2D a = new Path2D.Double();
        a.moveTo(5, 3.5); a.lineTo(5, 9); a.quadTo(5, 14, 10, 14); a.quadTo(15, 14, 15, 9); a.lineTo(15, 3.5);
        g.draw(a);
        Path2D t = new Path2D.Double();
        t.moveTo(10, 14); t.lineTo(10, 16); t.quadTo(10, 20.5, 15, 20.5); t.quadTo(18.5, 20.5, 18.5, 17.5);
        g.draw(t);
        g.draw(new Ellipse2D.Double(15.8, 12.6, 5.4, 5.4));
        g.fill(new Ellipse2D.Double(3.7, 2.2, 2.6, 2.6)); g.fill(new Ellipse2D.Double(13.7, 2.2, 2.6, 2.6));
    }

    private static void live(Graphics2D g) {
        Path2D p = new Path2D.Double();
        p.moveTo(2, 12); p.lineTo(7, 12); p.lineTo(9.5, 5); p.lineTo(13, 19); p.lineTo(15.5, 12); p.lineTo(22, 12);
        g.draw(p);
    }

    private static void program(Graphics2D g) {
        Path2D p = new Path2D.Double();
        p.moveTo(8, 5); p.lineTo(19, 12); p.lineTo(8, 19); p.closePath();
        g.draw(p);
    }

    private static void install(Graphics2D g) {
        // robot arm: base, two links, joints
        g.draw(new RoundRectangle2D.Double(4, 19, 10, 2.5, 1, 1));
        g.draw(new Line2D.Double(9, 19, 9, 13));
        g.draw(new Line2D.Double(9, 13, 16, 7));
        g.draw(new Line2D.Double(16, 7, 20, 10));
        g.fill(new Ellipse2D.Double(7, 11, 4, 4));
        g.fill(new Ellipse2D.Double(14, 5, 4, 4));
    }

    private static void protStop(Graphics2D g) {
        Path2D p = new Path2D.Double();
        p.moveTo(12, 2.5); p.lineTo(20, 5.5); p.lineTo(20, 12); p.quadTo(20, 18.5, 12, 21.5);
        p.quadTo(4, 18.5, 4, 12); p.lineTo(4, 5.5); p.closePath();
        g.draw(p);
        g.fill(new RoundRectangle2D.Double(8.5, 8.5, 7, 7, 1.5, 1.5));
    }

    private static void optimize(Graphics2D g) {
        // sliders
        g.draw(new Line2D.Double(4, 7, 20, 7)); g.draw(new Line2D.Double(4, 12, 20, 12)); g.draw(new Line2D.Double(4, 17, 20, 17));
        g.fill(new Ellipse2D.Double(14, 4.8, 4.4, 4.4)); g.fill(new Ellipse2D.Double(6, 9.8, 4.4, 4.4)); g.fill(new Ellipse2D.Double(12, 14.8, 4.4, 4.4));
    }

    private static void ai(Graphics2D g) {
        // four-point sparkle plus small sparkle
        g.fill(sparkle(10.5, 13.5, 8));
        g.fill(sparkle(18, 6, 3.6));
    }

    private static Shape sparkle(double cx, double cy, double r) {
        Path2D p = new Path2D.Double();
        double k = r * 0.22;
        p.moveTo(cx, cy - r); p.quadTo(cx + k, cy - k, cx + r, cy); p.quadTo(cx + k, cy + k, cx, cy + r);
        p.quadTo(cx - k, cy + k, cx - r, cy); p.quadTo(cx - k, cy - k, cx, cy - r); p.closePath();
        return p;
    }

    private static void settings(Graphics2D g) {
        Path2D gear = new Path2D.Double(Path2D.WIND_EVEN_ODD);
        int teeth = 8; double ro = 10, ri = 7.6;
        for (int i = 0; i < teeth * 2; i++) {
            double a0 = Math.PI * 2 * i / (teeth * 2) - Math.PI / 16, a1 = a0 + Math.PI / (teeth);
            double r = (i % 2 == 0) ? ro : ri;
            double x0 = 12 + r * Math.cos(a0), y0 = 12 + r * Math.sin(a0), x1 = 12 + r * Math.cos(a1), y1 = 12 + r * Math.sin(a1);
            if (i == 0) gear.moveTo(x0, y0); else gear.lineTo(x0, y0);
            gear.lineTo(x1, y1);
        }
        gear.closePath();
        g.draw(gear);
        g.draw(new Ellipse2D.Double(8.8, 8.8, 6.4, 6.4));
    }

    private static void fallback(Graphics2D g) {
        g.draw(new Ellipse2D.Double(4, 4, 16, 16));
        g.fill(new Ellipse2D.Double(9.5, 9.5, 5, 5));
    }
}
