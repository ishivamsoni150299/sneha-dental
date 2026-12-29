package com.mydentalplatform.auth;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.Map;
import tools.jackson.databind.ObjectMapper;

/** Server only. Default widget and its only retry channel must both be SMS. */
final class Msg91Widget {
    private static final URI ROOT = URI.create("https://api.msg91.com/api/v5/widget/");
    private final URI root;
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(4))
        .followRedirects(HttpClient.Redirect.NEVER).build();
    private final ObjectMapper mapper = new ObjectMapper();
    private final String widget, key;

    Msg91Widget(String widget, String key) { this(widget,key,ROOT); }

    // Loopback only for the local synthetic provider.
    Msg91Widget(String widget, String key, URI root) {
        if (!ROOT.equals(root) && !root.toString().matches("http://127[.]0[.]0[.]1:[0-9]+/api/v5/widget/"))
            throw new IllegalArgumentException("Invalid widget origin");
        if (widget == null || widget.isBlank() || key == null || key.isBlank()) throw unavailable();
        this.widget=widget;
        this.key=key;
        this.root=root;
    }

    String send(String phone) {
        return requestId(post("sendOtp", Map.of("widgetId",widget,"identifier",phone.substring(1))));
    }

    String retry(String id) {
        return requestId(post("retryOtp", Map.of("widgetId",widget,"reqId",id)));
    }

    String prove(String id, String code, String expected) {
        String token=post("verifyOtp", Map.of("widgetId",widget,"reqId",id,"otp",code));
        if (!token.matches("[A-Za-z0-9_-]+[.][A-Za-z0-9_-]+[.][A-Za-z0-9_-]+")) throw unavailable();
        String identity=post("verifyAccessToken", Map.of("access-token",token));
        if (!identity.equals(expected.substring(1)) && !identity.equals(expected)) throw unavailable();
        return token;
    }

    private static String requestId(String id) {
        if (!id.matches("[A-Za-z0-9_-]{1,160}")) throw unavailable();
        return id;
    }

    private String post(String operation, Map<String,String> payload) {
        try {
            var request=HttpRequest.newBuilder(root.resolve(operation)).timeout(Duration.ofSeconds(6))
                .header("authkey",key).header("Content-Type","application/json").header("Accept","application/json")
                .POST(HttpRequest.BodyPublishers.ofByteArray(mapper.writeValueAsBytes(payload))).build();
            var response=http.send(request,HttpResponse.BodyHandlers.ofByteArray());
            if (response.statusCode()!=200 || response.body().length>16384) throw unavailable();
            var json=mapper.readTree(response.body());
            if (!"success".equals(json.path("type").asString("")) || !json.path("message").isString()
                    || json.path("hasError").asBoolean(false) || "fail".equals(json.path("status").asString("")))
                throw unavailable();
            return json.path("message").asString();
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            throw unavailable();
        } catch (Exception ignored) { throw unavailable(); }
    }

    static AuthException unavailable() { return new AuthException("Cannot complete verification."); }
}
