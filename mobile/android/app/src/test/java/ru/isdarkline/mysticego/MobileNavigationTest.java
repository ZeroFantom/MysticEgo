package ru.isdarkline.mysticego;

import org.junit.Test;
import static org.junit.Assert.*;

public class MobileNavigationTest {
    @Test public void workspaceIsAnnouncedOnMoreAndItsFirstAction() {
        String mode=MobileWorkspace.fromPage(MobileRoutes.ORIGIN + "/assistant");
        assertEquals("Ещё, текущее пространство Orchestra",MobileNavigation.moreDescription(mode));
        assertEquals("Orchestra · Сменить пространство",MobileNavigation.workspaceAction(mode));
        assertEquals("Ещё, текущее пространство Audit",MobileNavigation.moreDescription(MobileWorkspace.AUDIT));
        assertEquals("Audit · Сменить пространство",MobileNavigation.workspaceAction("unknown"));
    }
    @Test public void fixedDestinationsFollowWorkspace() {
        String origin=MobileRoutes.ORIGIN;
        assertEquals(origin+"/audit-portal/assistant",MobileNavigation.assistant("audit"));
        assertEquals(origin+"/assistant",MobileNavigation.assistant("orchestra"));
        assertEquals(origin+"/audit-portal/profile",MobileNavigation.profile("unknown"));
        assertEquals(origin+"/profile",MobileNavigation.profile("orchestra"));
        assertEquals(origin+"/audit-portal/organizations",MobileNavigation.organizations("audit"));
        assertEquals(origin+"/nodes",MobileNavigation.organizations("orchestra"));
        assertEquals(MobileRoutes.HOME,MobileRoutes.resolve("mysticego://open/nodes"));
    }
    @Test public void highlightUsesOnlyTrustedPaths() {
        assertEquals(MobileNavigation.CHATS,MobileNavigation.selected(MobileRoutes.HOME+"collective?add=example"));
        assertEquals(MobileNavigation.ASSISTANT,MobileNavigation.selected(MobileRoutes.ORIGIN+"/assistant?tab=chat"));
        assertEquals(MobileNavigation.MORE,MobileNavigation.selected(MobileRoutes.ORIGIN+"/profile"));
        assertEquals(-1,MobileNavigation.selected("https://example.invalid/assistant"));
        assertEquals(-1,MobileNavigation.selected(MobileRoutes.ORIGIN+":8443/collective"));
    }
    @Test public void overflowReservesRoomForMore() {
        for(int width=48;width<=500;width++){
            int count=MobileNavigation.slots(width,48);
            assertTrue(count>=1 && count<=5 && width/count>=48);
            if(width>=240)assertEquals(5,count);
        }
        assertEquals(4,MobileNavigation.slots(239,48));
        assertEquals(3,MobileNavigation.slots(160,48));
    }
}
