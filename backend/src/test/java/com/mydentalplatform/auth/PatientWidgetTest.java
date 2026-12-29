package com.mydentalplatform.auth;

import com.sun.net.httpserver.HttpServer;
import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import jakarta.servlet.http.Cookie;
import java.net.*;
import java.time.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.*;
import javax.crypto.KeyGenerator;
import javax.crypto.spec.SecretKeySpec;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.oauth2.jose.jws.MacAlgorithm;
import org.springframework.security.oauth2.jwt.*;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import tools.jackson.databind.ObjectMapper;
import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

class PatientWidgetTest {
    private static final String ORIGIN="https://mydentalplatform.com";
    private static final String PHONE="+919000000000";
    private static final String LOGIN="/api/auth/phone-login/";

    @Test void approvedPatientOnly() throws Exception {
        try (var pg=EmbeddedPostgres.builder().setPort(0).setServerConfig("search_path","dental,public").start();
             var worker=Executors.newSingleThreadExecutor()) {
            var ds=pg.getPostgresDatabase();
            var db=new JdbcTemplate(ds);
            db.execute("create role anon nologin; create role authenticated nologin");
            Flyway.configure().dataSource(ds).schemas("dental").target("31").load().migrate();
            var actor=UUID.randomUUID();
            var encoder=new BCryptPasswordEncoder(4);
            db.update("insert into users(id,role,email,password_hash,phone_e164) values (?,'patient','test@example.test',?,?)",
                actor,encoder.encode("synthetic"),PHONE);
            Flyway.configure().dataSource(ds).schemas("dental").load().migrate();
            assertEquals(0,db.queryForObject("select count(*) from phone_login_binding",Integer.class));
            assertFalse(db.queryForObject("select has_table_privilege('anon','dental.phone_login_binding','SELECT')",Boolean.class));
            assertFalse(db.queryForObject("select has_table_privilege('authenticated','dental.phone_login_binding','INSERT')",Boolean.class));
            var key=KeyGenerator.getInstance("HmacSHA256").generateKey();
            var tokens=new TokenService(NimbusJwtEncoder.withSecretKey(key).algorithm(MacAlgorithm.HS256).build(),
                "fixture",Duration.ofMinutes(5),Duration.ofDays(1));
            var sessions=new ClinicLoginService(new AuthUserRepository(db),new RefreshTokenRepository(db),encoder,tokens);
            var decoder=NimbusJwtDecoder.withSecretKey(key).macAlgorithm(MacAlgorithm.HS256).build();
            var jwt=decoder.decode(sessions.login("test@example.test","synthetic","fixture").accessToken());
            var json=new ObjectMapper();
            var messages=new AtomicInteger();
            var mismatch=new AtomicBoolean();
            var provider=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
            provider.createContext("/api/v5/widget/",exchange -> {
                try (exchange) {
                    var b=json.readTree(exchange.getRequestBody());
                    String response=switch(exchange.getRequestURI().getPath().split("/")[4]) {
                        case "sendOtp" -> "919000000000".equals(b.path("identifier").asString()) ? "req"+messages.incrementAndGet() : "";
                        case "verifyOtp" -> ("req"+messages.get()).equals(b.path("reqId").asString()) && "123456".equals(b.path("otp").asString()) ? "mock.payload.sig"+messages.get() : "";
                        case "verifyAccessToken" -> ("mock.payload.sig"+messages.get()).equals(b.path("access-token").asString()) && !mismatch.get() ? "919000000000" : "919000000001";
                        default -> "";
                    };
                    var bytes=json.writeValueAsBytes(Map.of("type","success","message",response));
                    exchange.sendResponseHeaders(200,bytes.length);
                    exchange.getResponseBody().write(bytes);
                }
            });
            provider.start();
            try {
                var widget=new Msg91Widget("mock","fixture",URI.create("http://127.0.0.1:"+provider.getAddress().getPort()+"/api/v5/widget/"));
                var manager=new DataSourceTransactionManager(ds);
                var pilot=new PatientWidgetController.Pilot(actor,PHONE,new SecretKeySpec(key.getEncoded(),"HmacSHA256"),widget);
                var auth=new AuthController(sessions,null,null,true);
                var api=new PatientWidgetController(db,manager,encoder,sessions,auth,pilot,worker);
                var mvc=MockMvcBuilders.standaloneSetup(api,auth).build();
                var start=new MockHttpServletRequest("POST","/api/auth/phone-enrollment/start");
                var body=new PatientWidgetController.Input(PHONE,null,null,"synthetic",true);
                assertThrows(AuthException.class,()->api.enroll(ORIGIN,jwt,new PatientWidgetController.Input(PHONE,null,null,"bad",true),start));
                assertThrows(AuthException.class,()->api.enroll(ORIGIN,jwt,new PatientWidgetController.Input(PHONE,null,null,"synthetic",false),start));
                assertThrows(AuthException.class,()->api.enroll("https://example.test",jwt,body,start));
                assertEquals(0,messages.get());
                var accepted=(Msg91PatientLogin.Accepted)api.enroll(ORIGIN,jwt,body,start).getBody();
                var proof=new PatientWidgetController.Input(PHONE,accepted.challengeId(),"123456",null,true);
                var verify=new MockHttpServletRequest("POST","/api/auth/phone-enrollment/verify");
                mismatch.set(true);
                assertThrows(AuthException.class,()->api.enroll(ORIGIN,jwt,proof,verify));
                mismatch.set(false);
                assertEquals(204,api.enroll(ORIGIN,jwt,proof,verify).getStatusCode().value());
                assertThrows(RuntimeException.class,()->api.enroll(ORIGIN,jwt,proof,verify));
                assertEquals(1,messages.get());
                var unknown=api.start(ORIGIN,new PatientWidgetController.Input("9000000001",null,null,null,false));
                assertEquals(202,unknown.getStatusCode().value());
                worker.submit(()->{}).get();
                assertEquals(1,messages.get());
                db.execute("update phone_login_event set spent_at=spent_at-interval '61 seconds'");
                String script=System.getenv("MDP_WIDGET_BRIDGE");
                Process child=script==null ? null : new ProcessBuilder("node",script,System.getenv("MDP_APK_ASSETS"))
                    .redirectError(ProcessBuilder.Redirect.INHERIT).start();
                try {
                    byte[] request=json.writeValueAsBytes(Map.of("phone",PHONE));
                    if (child!=null) request=readRequest(child,json,"start");
                    var response=mvc.perform(post(LOGIN+"start").header("Origin",ORIGIN).contentType("application/json")
                        .content(request)).andReturn().getResponse();
                    assertEquals(202,response.getStatus());
                    worker.submit(()->{}).get();
                    assertEquals(2,messages.get());
                    var id=json.readTree(response.getContentAsByteArray()).path("challengeId").asString();
                    var payload=json.writeValueAsBytes(Map.of("challengeId",id,"phone",PHONE,"code","123456"));
                    if (child!=null) {
                        reply(child,json,response);
                        payload=readRequest(child,json,"verify");
                    }
                    var cookie=response.getCookie("__Host-mdp-widget");
                    assertTrue(cookie.isHttpOnly() && cookie.getSecure());
                    var wrong=new Cookie(cookie.getName(),UUID.randomUUID().toString());
                    int index=0;
                    for (Cookie current:List.of(wrong,cookie,cookie)) {
                        var result=mvc.perform(post(LOGIN+"verify").cookie(current).header("Origin",ORIGIN)
                            .contentType("application/json").content(payload)).andReturn().getResponse();
                        if (index++!=1) {
                            assertEquals(400,result.getStatus());
                        } else {
                            assertEquals(200,result.getStatus());
                            assertNotNull(result.getCookie("refresh_token"));
                            var user=decoder.decode(json.readTree(result.getContentAsByteArray()).path("accessToken").asString());
                            assertEquals(actor.toString(),user.getSubject());
                            assertEquals("patient",user.getClaimAsString("role"));
                            if (child!=null) reply(child,json,result);
                        }
                    }
                    if (child!=null) {
                        assertTrue(child.waitFor(25,TimeUnit.SECONDS));
                        assertEquals(0,child.exitValue());
                    }
                } finally { if (child!=null) child.destroyForcibly(); }
                assertEquals(2,db.queryForObject("select count(*) from refresh_tokens",Integer.class));
                assertThrows(AuthException.class,()->new JdbcPhoneIdentityStore(db,manager,pilot.key).authorizeSend());
                db.execute("update phone_pilot_control set suspended=true");
                assertThrows(AuthException.class,()->api.start(ORIGIN,body));
                assertNotNull(sessions.login("test@example.test","synthetic","fixture"));
            } finally {provider.stop(0);}
        }
    }

    private byte[] readRequest(Process child,ObjectMapper json,String op) throws Exception {
        String line=child.inputReader().readLine();
        assertNotNull(line);
        var request=json.readTree(line);
        assertEquals(LOGIN+op,request.path("path").asString());
        return json.writeValueAsBytes(request.path("body"));
    }

    private void reply(Process child,ObjectMapper json,org.springframework.mock.web.MockHttpServletResponse result) throws Exception {
        child.outputWriter().write(json.writeValueAsString(Map.of("status",result.getStatus(),
            "body",json.readTree(result.getContentAsByteArray())))+"\n");
        child.outputWriter().flush();
    }

    @Test void productionDefaultHasNoWidgetRoutes() throws Exception {
        try (var pg=EmbeddedPostgres.builder().setPort(0).start()) {
            var jdbc=new JdbcTemplate(pg.getPostgresDatabase());
            jdbc.execute("create role anon nologin; create role authenticated nologin");
            try (var context=org.springframework.boot.SpringApplication.run(com.mydentalplatform.PlatformApplication.class,
                "--server.address=127.0.0.1","--server.port=0","--spring.profiles.active=production",
                "--spring.datasource.url=jdbc:postgresql://127.0.0.1:"+pg.getPort()+"/postgres",
                "--spring.datasource.username=postgres","--spring.datasource.password=",
                "--platform.public-base-url=https://fixture.invalid","--platform.auth.issuer=https://fixture.invalid",
                "--platform.auth.secret="+Base64.getEncoder().encodeToString(KeyGenerator.getInstance("HmacSHA256").generateKey().getEncoded()));
                var http=java.net.http.HttpClient.newHttpClient()) {
                assertEquals(!Boolean.getBoolean("widget.synthetic.enabled"),
                    context.getBeansOfType(PatientWidgetController.class).isEmpty());
                String url="http://127.0.0.1:"+context.getEnvironment().getRequiredProperty("local.server.port");
                var refresh=http.send(java.net.http.HttpRequest.newBuilder(URI.create(url+"/api/auth/refresh"))
                    .POST(java.net.http.HttpRequest.BodyPublishers.noBody()).build(),java.net.http.HttpResponse.BodyHandlers.discarding());
                assertEquals(401,refresh.statusCode());
                assertTrue(refresh.headers().firstValue("X-MDP-Phone-Login").isEmpty());
            }
        }
    }
}
