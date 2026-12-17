package ru.isdarkline.mysticego;

/** Untrusted visual state only. The receiver separately checks consent and replay. */
final class MiniTransfer {
    final long issued;
    final String motion, mood, model;
    final int phaseMs, bpm;
    final boolean playing;
    final double x, y, scale;

    MiniTransfer(long issued, String motion, String mood, String model, int phaseMs,
                 int bpm, boolean playing, double x, double y, double scale) {
        check(issued >= 1_000_000_000_000L && issued <= 9_999_999_999_999L);
        check(motion != null && motion.matches("idle|wave|nod|sit|walk|dance"));
        check(mood != null && mood.matches("neutral|happy|sad|angry|surprised"));
        check(model != null && model.matches("scout|builtin|[0-9a-f]{16}"));
        check(phaseMs >= 0 && phaseMs <= 3_600_000 && bpm >= 60 && bpm <= 200);
        check(x >= 0 && x <= 1 && y >= 0 && y <= 1 && scale >= 0.65 && scale <= 1.7);
        this.issued = issued;
        this.motion = motion;
        this.mood = mood;
        this.model = model;
        this.phaseMs = phaseMs;
        this.bpm = bpm;
        this.playing = playing;
        this.x = x;
        this.y = y;
        this.scale = scale;
    }

    String encode() {
        return "ME1;" + issued + ";" + motion + ";" + mood + ";" + phaseMs + ";" + bpm
                + ";" + (playing ? 1 : 0) + ";" + Math.round(1000 * x) + ";" + Math.round(1000 * y)
                + ";" + Math.round(1000 * scale) + ";" + model;
    }

    static MiniTransfer parse(String code, long now) {
        check(code != null && code.length() <= 96);
        String[] parts = code.split(";", -1);
        check(parts.length == 11 && parts[0].equals("ME1") && parts[1].matches("[1-9][0-9]{12}"));
        long issued = Long.parseLong(parts[1]);
        check(now >= issued - 5_000 && now <= issued + 120_000);
        check(parts[6].equals("0") || parts[6].equals("1"));
        return new MiniTransfer(issued, parts[2], parts[3], parts[10], number(parts[4]),
                number(parts[5]), parts[6].equals("1"), number(parts[7]) / 1000.0,
                number(parts[8]) / 1000.0, number(parts[9]) / 1000.0);
    }

    int phaseAt(long now) {
        if (!playing || !motion.equals("dance") || now <= issued) return phaseMs;
        return (int) Math.min(Integer.MAX_VALUE, now - issued + phaseMs);
    }

    private static int number(String value) {
        check(value.matches("0|[1-9][0-9]{0,6}"));
        return Integer.parseInt(value);
    }

    private static void check(boolean valid) {
        if (!valid) throw new IllegalArgumentException("Invalid or expired mini transfer");
    }
}
