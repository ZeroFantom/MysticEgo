package ru.isdarkline.mysticego;

import org.junit.Test;
import static org.junit.Assert.*;
import static ru.isdarkline.mysticego.AuditNoticePolicy.Action.*;

public class AuditNoticePolicyTest {
    private static final String ORIGIN = MobileRoutes.ORIGIN;
    private static final String PAGE = MobileRoutes.HOME + "collective";
    private static final String EVENT = "message:784f122b-333e-47ed-a118-4bd020ce8817";
    private final AuditNoticePolicy policy = new AuditNoticePolicy();

    private AuditNoticePolicy.Action send(String input) {
        return policy.accept(true, ORIGIN, MobileWorkspace.AUDIT, PAGE, input);
    }

    @Test public void acceptsOnlyExactMessageIdOrReset() {
        for (String input : new String[]{null, "", "RESET", "reset ", "reset:1", "message", "message:1-1-1-1-1",
                "message:00000000-0000-0000-0000-000000000000", EVENT + "\n", EVENT + "?body=text",
                "{\"sender\":\"someone\"}", "message:https://example.invalid", EVENT.substring(1)})
            assertEquals(IGNORE, send(input));
        assertEquals(MESSAGE, send(EVENT));
        assertEquals(IGNORE, send(EVENT.replace("4bd0", "4BD0")));
        assertEquals(MESSAGE, send(EVENT.replace("8817", "8800")));
        assertEquals(RESET, send("reset"));
        assertEquals(MESSAGE, send(EVENT));
    }

    @Test public void rejectsWrongSourceBeforeConsumingIdsOrResetting() {
        for (String input : new String[]{EVENT, "reset"}) {
            assertEquals(IGNORE, policy.accept(false, ORIGIN, "audit", PAGE, input));
            assertEquals(IGNORE, policy.accept(true, ORIGIN, "orchestra", PAGE, input));
            for (String source : new String[]{null, "*", "null", ORIGIN + ".invalid",
                    ORIGIN + ":444", ORIGIN.replace("https:", "http:"), PAGE})
                assertEquals(IGNORE, policy.accept(true, source, "audit", PAGE, input));
            for (String page : new String[]{null, ORIGIN + "/", ORIGIN + "/audit-portal-fake/", ORIGIN + "/audit-portal",
                    ORIGIN + ".invalid/audit-portal/", MobileRoutes.HOME + "../profile",
                    MobileRoutes.HOME + "%2e%2e/profile", ORIGIN + "/?next=/audit-portal/"})
                assertEquals(IGNORE, policy.accept(true, ORIGIN, "audit", page, input));
            assertEquals(input.equals(EVENT) ? MESSAGE : IGNORE, send(EVENT));
        }
    }

    @Test public void newWebViewResetsOnlyInMemoryHistory() {
        assertEquals(MESSAGE, policy.accept(true, ORIGIN + "/", "audit", MobileRoutes.HOME, EVENT));
        assertEquals(IGNORE, send(EVENT));
        policy.reset();
        assertEquals(MESSAGE, send(EVENT));
    }
}
