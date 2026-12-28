package ru.isdarkline.mysticego;

import java.util.HashSet;
import java.util.Set;

/** One gesture permits one transition to the desktop. No persistent grant or silent restart. */
final class MiniSession {
    private boolean foreground, requested, visible, ready, clockLive;
    private int play;
    private final Set<String> used = new HashSet<>();

    int nextPose() { clockLive = ready = false; return ++play; }
    boolean frame(int revision) {
        if (revision != play) return false;
        ready = true;
        clockLive = foreground || visible;
        return true;
    }
    boolean ready() { return ready; }
    // A ready WebView can be paused for minutes. Only extrapolate the last
    // phase if a frame was reported since the last hidden interval.
    boolean clockLive() { return clockLive; }
    boolean visible() { return visible; }
    void enter() { foreground = true; stop(); }
    void stop() {
        requested = visible = false;
        if (!foreground) clockLive = false;
    }
    boolean request(boolean granted) {
        return requested = foreground && ready && granted;
    }
    boolean leave(boolean unlocked, boolean granted) {
        foreground = false;
        visible = requested && ready && unlocked && granted;
        if (!visible) clockLive = false;
        requested = false;
        return visible;
    }
    boolean requested() { return requested; }
    boolean accept(String code, long now) {
        MiniTransfer.parse(code, now);
        return foreground && used.size() < 256 && used.add(code);
    }
}
