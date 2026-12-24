package com.mydentalplatform.preview;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import org.junit.Test;

public class PreviewOriginTest {
    @Test public void acceptsOnlyTheConfiguredHttpsOrigin() {
        assertTrue(PreviewOrigin.matches("https", "mydentalplatform.com"));
        assertTrue(PreviewOrigin.matches("https", "mydentalplatform.com:443"));
        assertFalse(PreviewOrigin.matches("http", "mydentalplatform.com"));
        assertFalse(PreviewOrigin.matches("file", null));
        for (String authority : new String[] { "mydentalplatform.com:8443", "user@mydentalplatform.com",
            "mydentalplatform.com.example.test", "other.mydentalplatform.com", "mydentalplatform%2ecom" }) {
            assertFalse(PreviewOrigin.matches("https", authority));
        }
    }
}
