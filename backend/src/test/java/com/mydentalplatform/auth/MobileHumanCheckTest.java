package com.mydentalplatform.auth;

import java.io.IOException;
import java.net.http.*;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

@ExtendWith(OutputCaptureExtension.class)
class MobileHumanCheckTest {
    private static final String OK = """
        {"success":true,"hostname":"mobile-check.mydentalplatform.com","action":"patient_mobile"}
        """;

    @Test @SuppressWarnings("unchecked")
    void onlyStrictSuccessReachesOneUseStoreAndOnlyCategoriesAreLogged(CapturedOutput output) throws Exception {
        var http = mock(HttpClient.class);
        HttpResponse<byte[]> response = mock(HttpResponse.class);
        when(response.statusCode()).thenReturn(200);
        when(response.body()).thenReturn(
            "opaque-fixture".getBytes(StandardCharsets.UTF_8),
            "{\"success\":false,\"error-codes\":[\"opaque-fixture\"]}".getBytes(StandardCharsets.UTF_8),
            "{\"success\":false,\"error-codes\":[\"invalid-input-secret\"]}".getBytes(StandardCharsets.UTF_8),
            "{\"success\":false,\"error-codes\":[\"timeout-or-duplicate\"]}".getBytes(StandardCharsets.UTF_8),
            OK.replace("mobile-check","opaque-fixture").getBytes(StandardCharsets.UTF_8),
            OK.replace("patient_mobile","opaque-fixture").getBytes(StandardCharsets.UTF_8),
            OK.getBytes(StandardCharsets.UTF_8));
        when(http.send(any(HttpRequest.class), any(HttpResponse.BodyHandler.class)))
            .thenThrow(new HttpTimeoutException("opaque-fixture"),new IOException("opaque-fixture"))
            .thenReturn(response);
        var check = new MobileHumanCheck("opaque-fixture-secret", http);
        var consumed = new AtomicInteger();
        for (int i=0; i<8; i++)
            assertFalse(check.verifyOnce("opaque-fixture-input", () -> consumed.incrementAndGet()==1));
        assertEquals(0, consumed.get());
        assertTrue(check.verifyOnce("opaque-fixture-input", () -> consumed.incrementAndGet()==1));
        assertFalse(check.verifyOnce("opaque-fixture-input", () -> consumed.incrementAndGet()==1));
        assertFalse(check.verifyOnce("opaque-fixture-input", () -> { throw new IllegalStateException("opaque-fixture"); }));
        when(response.statusCode()).thenReturn(503);
        assertFalse(check.verifyOnce("opaque-fixture-input", () -> true));
        assertFalse(check.verifyOnce("", () -> true));
        for (String category : new String[]{"timeout","network","parse","provider-rejected","invalid-input-secret",
            "timeout-or-duplicate","context hostnameMismatch=true actionMismatch=false",
            "context hostnameMismatch=false actionMismatch=true","already-consumed","redemption-store","http","input"})
            assertTrue(output.getAll().contains("category="+category), category);
        assertFalse(output.getAll().contains("opaque-fixture"));
        assertFalse(output.getAll().contains("patient_mobile"));
    }
}
