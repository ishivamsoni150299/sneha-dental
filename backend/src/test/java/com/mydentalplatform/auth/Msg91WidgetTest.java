package com.mydentalplatform.auth;

import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.net.URI;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class Msg91WidgetTest {
    record Example(int status,String body,String category) {}
    static Example error(String text,String category) {
        return new Example(200,"{\"type\":\"error\",\"message\":\""+text+"\"}",category);
    }

    @Test void sendUsesWidgetContractAndOnlyLogsFixedFailureCategories() throws Exception {
        var examples=List.of(
            new Example(200,"{\"type\":\"success\",\"message\":\"fixture123\"}",null),
            error("Invalid Widget Id","API_WIDGET"),error("Invalid Captcha Token.","API_CAPTCHA"),
            error("AuthenticationFailure","API_AUTH"),error("Invalid Email/Mobile","API_IDENTIFIER"),
            error("private 919000000000","API_ERROR"),new Example(403,"private","HTTP_403"),
            new Example(429,"private","HTTP_429"),new Example(503,"private","HTTP_5XX"),
            new Example(400,"private","HTTP_400"),new Example(200,"<private>","PARSE"),
            new Example(200,"{}","SHAPE"),new Example(200,"{\"type\":\"success\",\"message\":\"bad receipt\"}","INVALID_RECEIPT"),
            new Example(200,"x".repeat(16385),"OVERSIZE"),new Example(200,"","TIMEOUT"));
        var server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
        var calls=new AtomicInteger();
        var logger=(ch.qos.logback.classic.Logger)org.slf4j.LoggerFactory.getLogger(Msg91Widget.class);
        var events=new ch.qos.logback.core.read.ListAppender<ch.qos.logback.classic.spi.ILoggingEvent>();
        events.start();
        logger.addAppender(events);
        server.createContext("/api/v5/widget/sendOtp",x->{
            var json=new tools.jackson.databind.ObjectMapper().readTree(x.getRequestBody());
            if (!"POST".equals(x.getRequestMethod()) || !"fixture".equals(x.getRequestHeaders().getFirst("authkey"))
                || !"application/json".equals(x.getRequestHeaders().getFirst("Content-Type"))
                || json.size()!=2 || !"mock".equals(json.path("widgetId").asString())
                || !"919000000000".equals(json.path("identifier").asString())) {
                x.close();
                return;
            }
            var example=examples.get(calls.getAndIncrement());
            if ("TIMEOUT".equals(example.category())) return;
            try (x) {
                byte[] data=example.body().getBytes(java.nio.charset.StandardCharsets.UTF_8);
                x.sendResponseHeaders(example.status(),data.length);
                x.getResponseBody().write(data);
            }
        });
        server.start();
        try {
            var widget=new Msg91Widget("mock","fixture",URI.create("http://127.0.0.1:"+server.getAddress().getPort()+"/api/v5/widget/"));
            assertEquals("fixture123",widget.send("+919000000000"));
            assertTrue(events.list.isEmpty());
            for(int i=1;i<examples.size();i++) {
                var failure=assertThrows(AuthException.class,()->widget.send("+919000000000"));
                assertEquals("Cannot complete verification.",failure.getMessage());
                assertEquals(i,events.list.size());
                var event=events.list.get(i-1);
                assertEquals("Mobile widget send category="+examples.get(i).category(),event.getFormattedMessage());
                assertNull(event.getThrowableProxy());
                assertEquals(i+1,calls.get());
            }
        } finally {
            server.stop(0);
            logger.detachAppender(events);
            events.stop();
        }
    }
}
