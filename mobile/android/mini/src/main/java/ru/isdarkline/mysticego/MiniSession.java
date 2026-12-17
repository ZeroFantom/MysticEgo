package ru.isdarkline.mysticego;

import java.util.HashSet;
import java.util.Set;

/** One gesture permits one transition to the desktop. No persistent grant or silent restart. */
final class MiniSession {
    private boolean foreground, requested, visible, ready;
    private int play;
    private final Set<String> used = new HashSet<>();

    int nextPose() { ready = false; return ++play; }
    boolean frame(int revision) {
        if (revision != play) return false;
        ready = true;
        return true;
    }
    boolean ready() { return ready; }
    boolean visible() { return visible; }
    void enter() { foreground = true; stop(); }
    void stop() { requested = visible = false; }
    boolean request(boolean granted) {
        return requested = foreground && ready && granted;
    }
    boolean leave(boolean unlocked, boolean granted) {
        foreground = false;
        visible = requested && ready && unlocked && granted;
        requested = false;
        return visible;
    }
    boolean requested() { return requested; }
    boolean accept(String code, long now) {
        MiniTransfer.parse(code, now);
        return foreground && used.size() < 256 && used.add(code);
    }
}
