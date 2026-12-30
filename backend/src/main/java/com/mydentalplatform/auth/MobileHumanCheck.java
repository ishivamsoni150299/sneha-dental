package com.mydentalplatform.auth;

import java.net.URI;
import java.net.http.*;
import java.time.Duration;
import java.util.Map;
import tools.jackson.databind.ObjectMapper;

final class MobileHumanCheck {
    private final String secret;
    private final HttpClient http=HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(3))
        .followRedirects(HttpClient.Redirect.NEVER).build();
    private final ObjectMapper json=new ObjectMapper();

    MobileHumanCheck(String secret) { this.secret=secret; }

    boolean valid(String token) {
        if (token==null || token.isBlank() || token.length()>2048) return false;
        try {
            var body=json.writeValueAsBytes(Map.of("secret",secret,"response",token));
            var request=HttpRequest.newBuilder(URI.create("https://challenges.cloudflare.com/turnstile/v0/siteverify"))
                .timeout(Duration.ofSeconds(5)).header("Content-Type","application/json")
                .POST(HttpRequest.BodyPublishers.ofByteArray(body)).build();
            var response=http.send(request,HttpResponse.BodyHandlers.ofByteArray());
            return response.statusCode()==200 && accepted(response.body());
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            return false;
        } catch (Exception failed) { return false; }
    }

    boolean accepted(byte[] body) {
        var data=json.readTree(body);
        return data.path("success").isBoolean() && data.path("success").asBoolean(false)
            && "mobile-check.mydentalplatform.com".equals(data.path("hostname").asString(""))
            && "patient_mobile".equals(data.path("action").asString(""));
    }
}
