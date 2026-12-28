package ru.isdarkline.mysticego;

import org.junit.Test;
import static org.junit.Assert.*;

public class ContactLinkKeyTest {
    @Test public void keysAreScopedAndContainNoRawLookup(){
        String origin="https://example.invalid",uri="content://contacts/lookup/test/1",owner="testOwner";
        String key=ContactLinkKey.scoped(origin,uri,owner);
        assertTrue(key.startsWith(ContactLinkKey.prefix(origin,uri)));
        assertFalse(key.contains(uri));
        assertFalse(key.contains(owner));
        assertEquals(key,ContactLinkKey.scoped(origin,uri,owner));
        assertNotEquals(key,ContactLinkKey.scoped(origin,uri,"other"));
        assertNotEquals(key,ContactLinkKey.scoped(origin,uri+"2",owner));
        assertNotEquals(key,ContactLinkKey.scoped("https://else.invalid",uri,owner));
    }
}
