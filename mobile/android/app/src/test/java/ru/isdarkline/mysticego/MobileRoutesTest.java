package ru.isdarkline.mysticego;

import org.junit.Test;
import static org.junit.Assert.*;

public class MobileRoutesTest {
    @Test public void workspaceNavigationIsFixed() {
        assertEquals(MobileRoutes.HOME,MobileWorkspace.home("unknown"));
        assertEquals(MobileRoutes.ORIGIN+"/",MobileWorkspace.home("orchestra"));
        assertEquals("audit",MobileWorkspace.fromPage(MobileRoutes.HOME));
        assertEquals("orchestra",MobileWorkspace.fromPage(MobileRoutes.ORIGIN+"/profile"));
        assertEquals("audit",MobileWorkspace.fromPage("https://evil.invalid/"));
    }
    @Test public void supportedRoutes() {
        for (var entry : MobileRoutes.ROUTES.entrySet())
            assertEquals(MobileRoutes.ORIGIN + entry.getValue(), MobileRoutes.resolve("mysticego://open/" + entry.getKey()));
    }
    @Test public void fundingNavigationDoesNotCarryCredentials() {
        assertEquals(MobileRoutes.ORIGIN+"/audit-portal/creator-hub",MobileRoutes.resolve("mysticego://open/audit-creator"));
        assertEquals(MobileRoutes.ORIGIN+"/infrastructure/funding",MobileRoutes.resolve("mysticego://open/orchestra-funding"));
        assertEquals(MobileRoutes.HOME,MobileRoutes.resolve("mysticego://open/audit-creator?token=secret"));
        assertEquals(MobileRoutes.HOME,MobileRoutes.resolve("mysticego://open/orchestra-funding#secret"));
    }
    @Test public void securityNavigationDoesNotCarryCredentials() {
        assertEquals(MobileRoutes.ORIGIN+"/audit-portal/account-security",MobileRoutes.resolve("mysticego://open/audit-security"));
        assertEquals(MobileRoutes.ORIGIN+"/account-security",MobileRoutes.resolve("mysticego://open/orchestra-security"));
        assertEquals(MobileRoutes.HOME,MobileRoutes.resolve("mysticego://open/audit-security?token=secret"));
        assertEquals(MobileRoutes.HOME,MobileRoutes.resolve("mysticego://open/orchestra-security#challenge"));
    }
    @Test public void unknownOrUnsafeDeepLinksReturnHome() {
        for (String input : new String[]{null, "https://example.invalid", "mysticego://evil/assistant",
                "mysticego://open/../assistant", "mysticego://open/%61ssistant",
                "mysticego://open/assistant?token=private", "mysticego://open/assistant#secret",
                "mysticego://user@open/assistant", "mysticego://open:443/assistant", "mysticego://open/unknown"})
            assertEquals(MobileRoutes.HOME, MobileRoutes.resolve(input));
    }
    @Test public void releaseAndStandardDebugKeepCanonicalOrigin() {
        if (!BuildConfig.DEBUG || !BuildConfig.APPLICATION_ID.startsWith("ru.isdarkline.mysticego.debug.lab")) {
            assertEquals("https://orchestra.isdarkline.ru", MobileRoutes.ORIGIN);
        } else {
            assertFalse(MobileRoutes.trustedPage("https://orchestra.isdarkline.ru/profile"));
            assertTrue(BuildConfig.APPLICATION_ID.matches("ru[.]isdarkline[.]mysticego[.]debug[.]lab[a-f0-9]{32}"));
        }
    }
    @Test public void trustedOriginOnly() {
        assertTrue(MobileRoutes.trustedPage(MobileRoutes.HOME));
        assertTrue(MobileRoutes.trustedPage(MobileRoutes.ORIGIN + ":443/profile"));
        for (String url : new String[]{MobileRoutes.ORIGIN + ".evil.invalid/", MobileRoutes.ORIGIN + ":444/", "http://orchestra.isdarkline.ru", "https://orchestra.isdarkline.ru.example",
                "https://orchestra.isdarkline.ru@evil.invalid", "https://evil@orchestra.isdarkline.ru",
                "https://orchestra.isdarkline.ru:444", "file:///data", "javascript:alert(1)", "intent://open"})
            assertFalse(url, MobileRoutes.trustedPage(url));
    }
}
