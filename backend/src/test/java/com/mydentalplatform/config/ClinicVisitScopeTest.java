package com.mydentalplatform.config;

import com.mydentalplatform.appointment.AppointmentController;
import com.mydentalplatform.appointment.AppointmentService;
import com.mydentalplatform.auth.BookingMobileVerification;
import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockServletContext;
import org.springframework.test.context.support.TestPropertySourceUtils;
import org.springframework.test.web.servlet.request.RequestPostProcessor;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.support.AnnotationConfigWebApplicationContext;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.Mockito.mock;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class ClinicVisitScopeTest {
    private static final String PATH = "/api/clinics/current/appointments";

    private RequestPostProcessor login(UUID user, UUID family, UUID clinic) {
        return jwt().jwt(token -> token.subject(user.toString()).claim("sid", family.toString())
            .claim("email", "staff@example.test").claim("role", "clinic-admin").claim("clinic_id", clinic.toString()));
    }

    @Test void reassignmentAndRevocationTakeEffectOnTheNextRequest() throws Exception {
        try (var pg = EmbeddedPostgres.builder().setPort(0).setServerConfig("search_path","dental,public").start();
             var context = new AnnotationConfigWebApplicationContext()) {
            var ds = pg.getPostgresDatabase();
            var db = new JdbcTemplate(ds);
            db.execute("create role anon nologin; create role authenticated nologin");
            Flyway.configure().dataSource(ds).schemas("dental").load().migrate();
            var a = UUID.randomUUID();
            var b = UUID.randomUUID();
            var user = UUID.randomUUID();
            var family = UUID.randomUUID();
            var visit = UUID.randomUUID();
            db.update("insert into clinics(id,name) values (?, 'First'), (?, 'Second')", a,b);
            db.update("""
                insert into appointments(id,clinic_id,booking_ref,patient_name,phone_e164,service,
                    appointment_date,appointment_time,status,source)
                values (?,?,?,'Fixture','+919000000000','Exam',current_date+3,'10:00','pending','clinic_website')
                """, visit,a,"FIRST-01");
            db.update("""
                insert into users(id,role,clinic_id,email,password_hash,password_migration_required)
                values (?,'clinic_admin',?,'staff@example.test','fixture',false)
                """,user,a);
            db.update("""
                insert into refresh_tokens(id,user_id,token_hash,expires_at,family_id,family_expires_at)
                values (?,?,'fixture',now()+interval '1 hour',?,now()+interval '1 hour')
                """,UUID.randomUUID(),user,family);
            context.setServletContext(new MockServletContext());
            TestPropertySourceUtils.addInlinedPropertiesToEnvironment(context,
                "platform.auth.secret=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
                "platform.auth.issuer=http://localhost:8080");
            context.register(DeploymentSecurityTest.TestConfig.class, SecurityConfig.class,
                AppointmentController.class, AppointmentService.class);
            context.addBeanFactoryPostProcessor(factory -> {
                factory.registerSingleton("jdbcTemplate",db);
                factory.registerSingleton("verification",mock(BookingMobileVerification.class));
                factory.registerSingleton("notification",mock(com.mydentalplatform.notification.NotificationService.class));
            });
            context.refresh();
            var mvc = MockMvcBuilders.webAppContextSetup(context).apply(springSecurity()).build();
            mvc.perform(get(PATH).with(login(user,family,a))).andExpect(status().isOk())
                .andExpect(jsonPath("$[0].bookingRef").value("FIRST-01"));
            db.update("update users set clinic_id=? where id=?",b,user);
            mvc.perform(get(PATH).with(login(user,family,a))).andExpect(status().isUnauthorized());
            mvc.perform(patch(PATH + "/{id}/status",visit).with(login(user,family,a))
                .contentType("application/json").content("{\"status\":\"confirmed\"}"))
                .andExpect(status().isUnauthorized());
            assertEquals("pending",db.queryForObject("select status from appointments where id=?",String.class,visit));
            mvc.perform(get(PATH).with(login(user,family,b))).andExpect(status().isOk())
                .andExpect(jsonPath("$").isEmpty());
            db.update("update refresh_tokens set revoked_at=now() where family_id=?",family);
            mvc.perform(get(PATH).with(login(user,family,b))).andExpect(status().isUnauthorized());
        }
    }
}
