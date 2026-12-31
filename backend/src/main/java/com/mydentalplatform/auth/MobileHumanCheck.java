package com.mydentalplatform.auth;

import java.io.IOException;
import java.net.URI;
import java.net.http.*;
import java.time.Duration;
import java.util.Map;
import java.util.Set;
import java.util.function.BooleanSupplier;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import tools.jackson.databind.ObjectMapper;

final class MobileHumanCheck {
    private static final Logger LOG = LoggerFactory.getLogger(MobileHumanCheck.class);
    // Never interpolate arbitrary provider fields, exception text or request data.
    private static final Set<String> CODES = Set.of("missing-input-secret", "invalid-input-secret",
        "missing-input-response", "invalid-input-response", "bad-request", "timeout-or-duplicate", "internal-error");
    private final String secret;
    private final HttpClient http;
    private final ObjectMapper json=new ObjectMapper();

    MobileHumanCheck(String secret) {
        this(secret, HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(3))
            .followRedirects(HttpClient.Redirect.NEVER).build());
    }

    MobileHumanCheck(String secret, HttpClient http) {
        this.secret=secret;
        this.http=http;
    }

    boolean verifyOnce(String token, BooleanSupplier consume) {
        if (!valid(token)) return false;
        try {
            return consume.getAsBoolean() || reject("already-consumed");
        } catch (RuntimeException failed) {
            return reject("redemption-store");
        }
    }

    private boolean valid(String token) {
        if (token==null || token.isBlank() || token.length()>2048) return reject("input");
        try {
            var body=json.writeValueAsBytes(Map.of("secret",secret,"response",token));
            var request=HttpRequest.newBuilder(URI.create("https://challenges.cloudflare.com/turnstile/v0/siteverify"))
                .timeout(Duration.ofSeconds(5)).header("Content-Type","application/json")
                .POST(HttpRequest.BodyPublishers.ofByteArray(body)).build();
            var response=http.send(request,HttpResponse.BodyHandlers.ofByteArray());
            if (response.statusCode()!=200) return reject("http");
            return accepted(response.body());
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            return reject("interrupted");
        } catch (HttpTimeoutException failed) { return reject("timeout"); }
        catch (IOException failed) { return reject("network"); }
        catch (RuntimeException failed) { return reject("client"); }
    }

    boolean accepted(byte[] body) {
        try {
            var data=json.readTree(body);
            if (!data.path("success").isBoolean()) return reject("parse");
            if (!data.path("success").asBoolean(false)) {
                var codes=data.path("error-codes");
                if (codes.isArray()) for (var item : codes) {
                    String code=item.asString("");
                    if (CODES.contains(code)) return reject(code);
                }
                return reject("provider-rejected");
            }
            boolean host="mobile-check.mydentalplatform.com".equals(data.path("hostname").asString(""));
            boolean action="patient_mobile".equals(data.path("action").asString(""));
            if (host && action) return true;
            LOG.warn("Mobile proof rejected category=context hostnameMismatch={} actionMismatch={}", !host, !action);
            return false;
        } catch (RuntimeException malformed) { return reject("parse"); }
    }

    private static boolean reject(String category) {
        LOG.warn("Mobile proof rejected category={}", category);
        return false;
    }
}
