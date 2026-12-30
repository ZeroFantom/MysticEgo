package ru.isdarkline.mysticego;

/** Local WebView links only. They are never public Android intent routes. */
final class ChibiPolicy {
    private ChibiPolicy() {}

    static String skin(String link) {
        if ("mysticego://chibi/mica".equals(link)) return "mica";
        if ("mysticego://chibi/ember".equals(link)) return "ember";
        if ("mysticego://chibi/traveller".equals(link)) return "traveller";
        return null;
    }

    static boolean auditPage(String page) {
        return MobileRoutes.trustedPage(page) && page.startsWith(MobileRoutes.HOME);
    }

    static int clamp(int desired, int maximum) {
        return Math.max(0, Math.min(desired, maximum));
    }
}
