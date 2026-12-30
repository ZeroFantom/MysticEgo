package ru.isdarkline.mysticego;

import org.junit.Test;
import static org.junit.Assert.*;

public class MobileNavigationTest {
    @Test public void activeAssistantKeepsDraftAndDoesNotNavigate() {
        for(String url:new String[]{
            MobileRoutes.HOME+"assistant",
            MobileRoutes.HOME+"assistant?tab=chat#search-draft=test",
            MobileRoutes.ORIGIN+"/assistant?tab=chat",
            MobileRoutes.ORIGIN+"/assistant/#search-draft=test"
        }){
            assertNull(MobileNavigation.tabTarget(MobileNavigation.ASSISTANT,url,MobileWorkspace.AUDIT));
        }
        assertNull(MobileNavigation.tabTarget(MobileNavigation.CHATS,MobileRoutes.HOME+"collective?add=test",MobileWorkspace.AUDIT));
    }
    @Test public void fundingAndBackChangeMoreAndTabActionsWithHistory() {
        String audit=MobileRoutes.HOME+"assistant?tab=chat";
        String funding=MobileRoutes.resolve("mysticego://open/orchestra-funding");
        String mode=MobileNavigation.workspaceForPage(audit,MobileWorkspace.AUDIT);
        assertEquals(MobileWorkspace.AUDIT,mode);
        assertEquals(MobileNavigation.MORE,MobileNavigation.selected(funding));
        assertEquals(MobileRoutes.ORIGIN+"/assistant",MobileNavigation.tabTarget(MobileNavigation.ASSISTANT,funding,mode));
        mode=MobileNavigation.workspaceForPage(funding,mode);
        assertEquals(MobileWorkspace.ORCHESTRA,mode);
        assertEquals("Orchestra",MobileNavigation.workspaceName(mode));
        assertEquals(MobileRoutes.ORIGIN+"/profile",MobileNavigation.profile(mode));
        assertEquals(MobileRoutes.ORIGIN+"/collective",MobileNavigation.tabTarget(MobileNavigation.CHATS,funding,mode));
        mode=MobileNavigation.workspaceForPage(audit,mode);
        assertEquals(MobileWorkspace.AUDIT,mode);
        assertEquals("Audit",MobileNavigation.workspaceName(mode));
        assertEquals(MobileRoutes.HOME+"organizations",MobileNavigation.organizations(mode));
        assertEquals(MobileRoutes.HOME+"collective",MobileNavigation.tabTarget(MobileNavigation.CHATS,audit,mode));
        assertNull(MobileNavigation.tabTarget(MobileNavigation.ASSISTANT,audit,mode));
    }
    @Test public void untrustedOrHiddenPageCannotSelectWorkspaceOrBlockRetry() {
        for(String url:new String[]{null,"about:blank","https://example.invalid/audit-portal/assistant",
                MobileRoutes.ORIGIN+":8443/audit-portal/assistant"}){
            assertEquals(MobileWorkspace.ORCHESTRA,MobileNavigation.workspaceForPage(url,MobileWorkspace.ORCHESTRA));
            assertEquals(MobileRoutes.ORIGIN+"/assistant",MobileNavigation.tabTarget(MobileNavigation.ASSISTANT,url,MobileWorkspace.ORCHESTRA));
        }
    }
    @Test public void workspacesHaveConsistentNames() {
        assertEquals("Orchestra",MobileNavigation.workspaceName(MobileWorkspace.fromPage(MobileRoutes.ORIGIN + "/assistant")));
        assertEquals("Audit",MobileNavigation.workspaceName(MobileWorkspace.AUDIT));
        assertEquals("Audit",MobileNavigation.workspaceName("unknown"));
    }
    @Test public void shortLabelsOnlyWhenTheFullTitleDoesNotFit() {
        assertEquals("Ассистент",MobileNavigation.label(92,"Ассистент",92,"ИИ",24));
        assertEquals("ИИ",MobileNavigation.label(91,"Ассистент",91.5f,"ИИ",24));
        assertEquals("ИИ",MobileNavigation.label(24,"Ассистент",92,"ИИ",24));
        assertEquals("",MobileNavigation.label(23,"Ассистент",92,"ИИ",24));
        assertEquals("聊天",MobileNavigation.label(48,"聊天",42,"聊天",42));
        assertEquals("",MobileNavigation.label(0,"전화",42,"전화",42));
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
