// Run only against disposable production backend with V33 and synthetic provider configuration.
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

class AndroidMobileTest {
    @Test void packagedJourney() throws Exception {
        var messages=new AtomicInteger();
        var proofs=new AtomicInteger();
        var dir=Path.of(System.getenv("LAB_BRIDGE"));
        try (var pg=EmbeddedPostgres.builder().setPort(0).start();
             var check=mockConstruction(MobileHumanCheck.class,(human,ctx)->when(human.valid(anyString())).thenAnswer(a->((String)a.getArgument(0)).startsWith("synthetic")) );
             var provider=mockConstruction(Msg91Widget.class,(widget,ctx)->{
                 when(widget.send(anyString())).thenAnswer(call->"request"+messages.incrementAndGet());
                 when(widget.prove(anyString(),anyString(),anyString())).thenAnswer(call->{
                     if (!"123456".equals(call.getArgument(1)) || !(messages.get()==3?"+919000000001":"+919000000000").equals(call.getArgument(2))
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
                    UUID.randomUUID(), app.getBean(PasswordEncoder.class).encode("OnlyFixture123!"));
                var port=app.getEnvironment().getRequiredProperty("local.server.port");
                Files.writeString(dir.resolve("port"),port);
                for (int i=0;i<1800&&!Files.exists(dir.resolve("stop"));i++) {
                    if (Files.deleteIfExists(dir.resolve("advance"))) {
                        db.execute("update patient_sms_attempt set spent_at=spent_at-interval '61 seconds'");
                        Files.writeString(dir.resolve("advanced"),"ok");
                    }
                    if (Files.deleteIfExists(dir.resolve("cap"))) {
                        db.execute("insert into patient_sms_attempt select gen_random_uuid(),phone_key,source_key,now() from patient_sms_attempt cross join generate_series(1,14)");
                        Files.writeString(dir.resolve("capped"),"ok");
                    }
                    if (Files.deleteIfExists(dir.resolve("resetFixture"))) {
                        db.execute("update patient_sms_attempt set spent_at=spent_at-interval '31 days'");
                        Files.writeString(dir.resolve("resetDone"),"ok");
                    }
                    Thread.sleep(200);
                }
                assertEquals(3,messages.get());
                assertEquals(3,proofs.get());
                assertEquals(2,db.queryForObject("select count(*) from patient_mobile",Integer.class));
            }
        }
    }
}
