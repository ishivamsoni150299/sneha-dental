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
        return post("sendOtp", Map.of("widgetId",widget,"identifier",phone.substring(1)));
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

    // Only fixed categories may reach logs. A reserved attempt can have an unknown delivery outcome.
    private enum Failure {
        REQUEST, CONNECT_TIMEOUT, TIMEOUT, TRANSPORT, INTERRUPTED, HTTP_400, HTTP_401, HTTP_403,
        HTTP_429, HTTP_5XX, HTTP_OTHER, OVERSIZE, PARSE, SHAPE, API_WIDGET, API_AUTH,
        API_CAPTCHA, API_IDENTIFIER, API_ERROR, INVALID_RECEIPT
    }

    private String post(String operation, Map<String,String> payload) {
        boolean send="sendOtp".equals(operation);
        Failure failure=Failure.REQUEST;
        try {
            var request=HttpRequest.newBuilder(root.resolve(operation)).timeout(Duration.ofSeconds(6))
                .header("authkey",key).header("Content-Type","application/json").header("Accept","application/json")
                .POST(HttpRequest.BodyPublishers.ofByteArray(mapper.writeValueAsBytes(payload))).build();
            failure=Failure.TRANSPORT;
            var response=http.send(request,HttpResponse.BodyHandlers.ofByteArray());
            int status=response.statusCode();
            if (status!=200) {
                failure=switch(status) {
                    case 400 -> Failure.HTTP_400;
                    case 401 -> Failure.HTTP_401;
                    case 403 -> Failure.HTTP_403;
                    case 429 -> Failure.HTTP_429;
                    default -> status>=500 && status<600 ? Failure.HTTP_5XX : Failure.HTTP_OTHER;
                };
                throw unavailable();
            }
            failure=Failure.OVERSIZE;
            if (response.body().length>16384) throw unavailable();
            failure=Failure.PARSE;
            var json=mapper.readTree(response.body());
            failure=Failure.SHAPE;
            String type=json.path("type").asString("");
            if ("error".equals(type) || json.path("hasError").asBoolean(false) || "fail".equals(json.path("status").asString(""))) {
                failure=switch(json.path("message").asString("")) {
                    case "Invalid Widget Id" -> Failure.API_WIDGET;
                    case "AuthenticationFailure" -> Failure.API_AUTH;
                    case "Invalid Captcha Token." -> Failure.API_CAPTCHA;
                    case "Invalid Email/Mobile" -> Failure.API_IDENTIFIER;
                    default -> Failure.API_ERROR;
                };
                throw unavailable();
            }
            if (!"success".equals(type) || !json.path("message").isString()) throw unavailable();
            String message=json.path("message").asString();
            failure=Failure.INVALID_RECEIPT;
            return send ? requestId(message) : message;
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            failure=Failure.INTERRUPTED;
        } catch (java.net.http.HttpConnectTimeoutException ignored) {
            failure=Failure.CONNECT_TIMEOUT;
        } catch (java.net.http.HttpTimeoutException ignored) {
            failure=Failure.TIMEOUT;
        } catch (Exception ignored) {
            // Preserve the current stage without exception details or provider data.
        }
        if (send) org.slf4j.LoggerFactory.getLogger(Msg91Widget.class).warn("Mobile widget send category={}",failure);
        throw unavailable();
    }

    static AuthException unavailable() { return new AuthException("Cannot complete verification."); }
}
