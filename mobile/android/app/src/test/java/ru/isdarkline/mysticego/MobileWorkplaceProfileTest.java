package ru.isdarkline.mysticego;

import org.junit.Test;
import static org.junit.Assert.*;

public final class MobileWorkplaceProfileTest {
    @Test public void secretHasIndependentDiscoveryLocator() throws Exception {
        String key = "ab".repeat(32);
        assertTrue(MobileWorkplaceProfile.validKey(key));
        assertFalse(MobileWorkplaceProfile.validKey(key.toUpperCase(java.util.Locale.ROOT)));
        assertFalse(MobileWorkplaceProfile.validKey("short"));
        assertEquals("93F30972F3FA9D3B2355222A749503D2DAEAC851E2959115A8597D25337995F0", MobileWorkplaceProfile.locator(key));
    }

    @Test public void onlyNormalizedSeparateTlsOriginAccepted() {
        assertTrue(MobileWorkplaceProfile.trustedOrigin("https://local.example.org"));
        for (String origin : new String[] {null, MobileRoutes.ORIGIN, "http://local.example.org",
                "https://local.example.org:444", "https://a@local.example.org", "https://local.example.org/path",
                "https://192.168.1.1", "https://bad..example.org", "https://-bad.example.org", "https://local.example.org?q=1"})
            assertFalse(origin, MobileWorkplaceProfile.trustedOrigin(origin));
    }

    @Test public void fixedHostForAuthenticationAndStatus() {
        String origin = "https://local.example.org";
        assertTrue(MobileWorkplaceProfile.sameOrigin(origin, origin + "/mobile-workplace"));
        assertTrue(MobileWorkplaceProfile.sameOrigin(origin, origin + ":443/api/auth/browser/login"));
        assertFalse(MobileWorkplaceProfile.sameOrigin(origin, origin + ".other.org/login"));
        assertFalse(MobileWorkplaceProfile.sameOrigin(origin, "https://name@local.example.org/"));
        assertFalse(MobileWorkplaceProfile.sameOrigin(origin, MobileRoutes.HOME));
        assertFalse(MobileWorkplaceProfile.sameOrigin(origin, "javascript:void(0)"));
    }
}
