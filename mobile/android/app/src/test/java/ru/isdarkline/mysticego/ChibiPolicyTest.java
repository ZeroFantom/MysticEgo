package ru.isdarkline.mysticego;

import org.junit.Test;
import static org.junit.Assert.*;

public class ChibiPolicyTest {
    @Test public void onlyLocalLinksAndBundledSkins() {
        for (String skin : new String[]{"mica", "ember", "traveller"}) {
            String link = "mysticego://chibi/" + skin;
            assertEquals(skin, ChibiPolicy.skin(link));
            assertNull(MobileLocalActions.resolve(link));
            assertEquals(MobileRoutes.HOME, MobileRoutes.resolve(link));
        }
        for (String invalid : new String[]{null, "mysticego://open/mica", "mysticego://chibi/other",
                "mysticego://chibi/mica?skin=ember", "mysticego://chibi/ember#x", "mysticego://chibi/%6Dica",
                "mysticego://chibi/https://example.test/other.webp"}) {
            assertNull(invalid, ChibiPolicy.skin(invalid));
        }
    }

    @Test public void onlyAuditPageOnConfiguredHost() {
        assertTrue(ChibiPolicy.auditPage(MobileRoutes.HOME + "assistant?tab=ar"));
        for (String invalid : new String[]{null, MobileRoutes.ORIGIN + "/assistant",
                MobileRoutes.ORIGIN + "/audit-portal-fake/assistant", "https://example.test/audit-portal/",
                MobileRoutes.ORIGIN + ".example.test/audit-portal/", "file:///audit-portal/",
                "http://" + BuildConfig.PANEL_HOST + "/audit-portal/"}) {
            assertFalse(invalid, ChibiPolicy.auditPage(invalid));
        }
    }

    @Test public void neverDragCloseButtonOffScreen() {
        assertEquals(0, ChibiPolicy.clamp(-90, 390 - 108));
        assertEquals(141, ChibiPolicy.clamp(141, 390 - 108));
        assertEquals(282, ChibiPolicy.clamp(800, 390 - 108));
        assertEquals(0, ChibiPolicy.clamp(100, 90 - 108));
    }
}
