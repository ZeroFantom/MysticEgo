package ru.isdarkline.mysticego;

/** Fixed internal destinations. No route or permission is added to the deep-link registry. */
final class MobileNavigation {
    static final int CHATS=0, ASSISTANT=1, PHONE=2, SAVED=3, MORE=4;
    private MobileNavigation() {}

    static String workspaceName(String workspace) {
        return MobileWorkspace.ORCHESTRA.equals(workspace) ? "Orchestra" : "Audit";
    }
    static String workspaceForPage(String url, String fallback) {
        return MobileRoutes.trustedPage(url) ? MobileWorkspace.fromPage(url) : MobileWorkspace.normalize(fallback);
    }
    static String chats(String workspace) {
        return MobileRoutes.resolve(MobileWorkspace.ORCHESTRA.equals(workspace)
            ? "mysticego://open/collective" : "mysticego://open/audit-collective");
    }
    // A selected web tab is already open. Loading its canonical URL would discard the draft.
    static String tabTarget(int tab, String visibleUrl, String fallback) {
        if (selected(visibleUrl) == tab) return null;
        String workspace = workspaceForPage(visibleUrl, fallback);
        return switch (tab) {
            case CHATS -> chats(workspace);
            case ASSISTANT -> assistant(workspace);
            default -> null;
        };
    }
    static String assistant(String workspace) {
        return MobileRoutes.resolve(MobileWorkspace.ORCHESTRA.equals(workspace)
            ? "mysticego://open/assistant" : "mysticego://open/audit-assistant");
    }
    static String profile(String workspace) {
        return MobileRoutes.resolve(MobileWorkspace.ORCHESTRA.equals(workspace)
            ? "mysticego://open/profile" : "mysticego://open/audit-profile");
    }
    static String organizations(String workspace) {
        // Orchestra exposes its organization graph on /nodes, not /organizations.
        return MobileWorkspace.ORCHESTRA.equals(workspace) ? MobileRoutes.ORIGIN + "/nodes"
            : MobileRoutes.resolve("mysticego://open/audit-organizations");
    }
    static int selected(String url) {
        if (!MobileRoutes.trustedPage(url)) return -1;
        return switch (java.net.URI.create(url).getPath()) {
            case "/collective", "/collective/", "/audit-portal/collective", "/audit-portal/collective/" -> CHATS;
            case "/assistant", "/assistant/", "/audit-portal/assistant", "/audit-portal/assistant/" -> ASSISTANT;
            default -> MORE;
        };
    }
    static String label(int available, String full, float fullWidth, String compact, float shortWidth) {
        // Full tooltip and accessibility description survive the icon-only fallback.
        if (fullWidth <= available) return full;
        return shortWidth <= available ? compact : "";
    }

    // Reserve the last slot for overflow even in a very narrow split window.
    static int slots(int contentWidth, int minimum) {
        return Math.max(1, Math.min(5, contentWidth / minimum));
    }
}
