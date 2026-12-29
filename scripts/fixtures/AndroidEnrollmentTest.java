// Run only in a disposable checkout of production backend dcd569b.
package com.mydentalplatform.auth;

import com.mydentalplatform.PlatformApplication;
import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import java.net.*;
import java.net.http.*;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.atomic.AtomicInteger;
import javax.crypto.KeyGenerator;
import org.junit.jupiter.api.Test;
import org.springframework.boot.SpringApplication;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import static org.mockito.Mockito.*;
import static org.junit.jupiter.api.Assertions.*;

class AndroidEnrollmentTest {
    @Test void packagedJourney() throws Exception {
        var messages=new AtomicInteger();
        var proofs=new AtomicInteger();
        var dir=Path.of(System.getenv("LAB_BRIDGE"));
        try (var pg=EmbeddedPostgres.builder().setPort(0).start();
             var provider=mockConstruction(Msg91Widget.class,(widget,ctx)->{
                 when(widget.send("+919000000000")).thenAnswer(call->"request"+messages.incrementAndGet());
                 when(widget.prove(anyString(),anyString(),anyString())).thenAnswer(call->{
                     if (!"123456".equals(call.getArgument(1)) || !"+919000000000".equals(call.getArgument(2))
                         || !("request"+messages.get()).equals(call.getArgument(0))) throw new AuthException("Denied");
                     return "synthetic.proof."+proofs.incrementAndGet();
                 });
             })) {
            var jdbc=new JdbcTemplate(pg.getPostgresDatabase());
            jdbc.execute("create role anon nologin; create role authenticated nologin");
            try (var app=SpringApplication.run(PlatformApplication.class,
                "--server.address=127.0.0.1","--server.port=0","--spring.profiles.active=production",
                "--spring.datasource.url=jdbc:postgresql://127.0.0.1:"+pg.getPort()+"/postgres",
                "--spring.datasource.username=postgres","--spring.datasource.password=",
                "--platform.public-base-url=https://fixture.invalid","--platform.auth.issuer=https://fixture.invalid",
                "--platform.auth.secret="+Base64.getEncoder().encodeToString(KeyGenerator.getInstance("HmacSHA256").generateKey().getEncoded()))) {
                assertEquals(1,provider.constructed().size());
                var db=app.getBean(JdbcTemplate.class);
                db.update("insert into users(id,role,email,password_hash) values (?,'patient','lab@example.test',?)",
                    UUID.fromString(System.getenv("MDP_OTP_PATIENT_ID")), app.getBean(PasswordEncoder.class).encode("OnlyFixture123!"));
                var port=app.getEnvironment().getRequiredProperty("local.server.port");
                Files.writeString(dir.resolve("port"),port);
                for (int i=0;i<1800&&!Files.exists(dir.resolve("stop"));i++) {
                    if (Files.deleteIfExists(dir.resolve("advance"))) {
                        db.execute("update phone_login_event set spent_at=spent_at-interval '61 seconds'");
                        Files.writeString(dir.resolve("advanced"),"ok");
                    }
                    Thread.sleep(200);
                }
                assertEquals(2,messages.get());
                assertEquals(2,proofs.get());
                assertEquals(1,db.queryForObject("select count(*) from phone_login_binding",Integer.class));
            }
        }
    }
}
