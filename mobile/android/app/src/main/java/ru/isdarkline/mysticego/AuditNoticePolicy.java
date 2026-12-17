package ru.isdarkline.mysticego;

import java.net.URI;
import java.util.LinkedHashSet;
import java.util.UUID;
import java.util.regex.Pattern;

/** Main-thread, memory-only state scoped to a single Audit WebView session. */
final class AuditNoticePolicy {
    enum Action { IGNORE, RESET, MESSAGE }
    private static final Pattern MESSAGE = Pattern.compile(
        "message:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}");
    private final LinkedHashSet<UUID> seen = new LinkedHashSet<>();

    Action accept(boolean mainFrame, String origin, String workspace, String page, String input) {
        if (!mainFrame || !MobileWorkspace.AUDIT.equals(workspace) ||
            !(MobileRoutes.ORIGIN.equals(origin) || (MobileRoutes.ORIGIN + "/").equals(origin)) ||
            !MobileRoutes.trustedPage(page)) return Action.IGNORE;
        String path = URI.create(page).getRawPath();
        if (!path.startsWith("/audit-portal/") || path.contains("%") ||
            !URI.create(page).normalize().getRawPath().equals(path)) return Action.IGNORE;

        if ("reset".equals(input)) {
            reset();
            return Action.RESET;
        }
        if (input == null || input.length() != 44 || !MESSAGE.matcher(input).matches()) return Action.IGNORE;
        UUID id = UUID.fromString(input.substring(8));
        if ((id.getMostSignificantBits() | id.getLeastSignificantBits()) == 0 || !seen.add(id))
            return Action.IGNORE;
        // Consume even a suppressed event so it cannot reappear when locking or focus changes.
        if (seen.size() > 256) seen.remove(seen.iterator().next());
        return Action.MESSAGE;
    }

    void reset() { seen.clear(); }
}
