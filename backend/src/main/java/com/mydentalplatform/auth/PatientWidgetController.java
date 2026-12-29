package com.mydentalplatform.auth;

import jakarta.annotation.PreDestroy;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.util.Base64;
import java.util.UUID;
import java.util.concurrent.*;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.http.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.servlet.HandlerInterceptor;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

import static com.mydentalplatform.auth.Msg91Widget.unavailable;

@RestController
@Profile("production")
@ConditionalOnProperty(name="mdp.patient.otp.enabled", havingValue="true")
@RequestMapping("/api/auth")
final class PatientWidgetController implements WebMvcConfigurer {
    private static final String COOKIE="__Host-mdp-widget";
    private final UUID actor;
    private final String phone;
    private final JdbcPhoneIdentityStore store;
    private final AuthController auth;
    private final PatientEnrollment enrollment;
    private final Msg91PatientLogin login;
    private final ExecutorService worker;

    private static String required(String name) {
        String value=System.getenv(name);
        if (value==null || !value.matches("[!-~]{1,512}")) throw unavailable();
        return value;
    }

    @Autowired
    PatientWidgetController(JdbcTemplate db, PlatformTransactionManager manager, PasswordEncoder encoder,
                            ClinicLoginService sessions, AuthController auth) {
        this(db,manager,encoder,sessions,auth,configuration(),
            new ThreadPoolExecutor(2,2,0,TimeUnit.SECONDS,new ArrayBlockingQueue<>(12),
                Thread.ofPlatform().daemon().factory(),new ThreadPoolExecutor.DiscardPolicy()));
    }

    static final class Pilot {
        final UUID actor;
        final String phone;
        final SecretKeySpec key;
        final Msg91Widget widget;
        Pilot(UUID actor,String phone,SecretKeySpec key,Msg91Widget widget) {
            this.actor=actor;
            this.phone=phone;
            this.key=key;
            this.widget=widget;
        }
    }

    private static Pilot configuration() {
        try {
            if (!"two-approved".equals(required("MDP_OTP_SEND_APPROVAL"))) throw unavailable();
            byte[] bytes=Base64.getDecoder().decode(required("MDP_OTP_LOOKUP_KEY"));
            if (bytes.length!=32) throw unavailable();
            return new Pilot(UUID.fromString(required("MDP_OTP_PATIENT_ID")),
                IndianPhoneNumber.parse(required("MDP_OTP_MOBILE")).e164(),
                new SecretKeySpec(bytes,"HmacSHA256"),
                new Msg91Widget(required("MSG91_WIDGET_ID"),required("MSG91_AUTHKEY")));
        } catch (RuntimeException ignored) { throw unavailable(); }
    }

    PatientWidgetController(JdbcTemplate db, PlatformTransactionManager manager, PasswordEncoder encoder,
                            ClinicLoginService sessions, AuthController auth, Pilot pilot, ExecutorService worker) {
        this.actor=pilot.actor;
        this.phone=pilot.phone;
        this.auth=auth;
        this.worker=worker;
        store=new JdbcPhoneIdentityStore(db,manager,pilot.key);
        enrollment=new PatientEnrollment(db,new TransactionTemplate(manager),store,encoder,pilot.widget);
        login=new Msg91PatientLogin(pilot.widget,store,sessions,store::active,worker,actor,phone);
    }

    @PreDestroy void stop() { worker.shutdownNow(); }

    @Override public void addInterceptors(InterceptorRegistry registry) {
        registry.addInterceptor(new HandlerInterceptor() {
            @Override public boolean preHandle(HttpServletRequest req,HttpServletResponse res,Object handler) {
                try {
                    if (store.advertise() && store.bound(actor,phone)) res.setHeader("X-MDP-Phone-Login","patient-in-v1");
                } catch (RuntimeException ignored) { /* Email access is independent. */ }
                return true;
            }
        }).addPathPatterns("/api/auth/refresh");
    }

    record Input(String phone,UUID challengeId,String code,String password,Boolean consent) {
        @Override public String toString() { return "[redacted]"; }
    }

    private static void origin(String origin) {
        if (!"https://mydentalplatform.com".equals(origin)) throw unavailable();
    }

    private static String cookie(UUID id,int age) {
        return ResponseCookie.from(COOKIE,id.toString()).path("/").secure(true).httpOnly(true)
            .sameSite("Strict").maxAge(age).build().toString();
    }

    @PostMapping("/phone-login/start")
    ResponseEntity<?> start(@RequestHeader("Origin") String origin,@RequestBody Input body) {
        origin(origin);
        UUID client=UUID.randomUUID();
        return ResponseEntity.accepted().cacheControl(CacheControl.noStore())
            .header(HttpHeaders.SET_COOKIE,cookie(client,310)).body(login.request(client,body.phone(),null));
    }

    @PostMapping("/phone-login/retry")
    ResponseEntity<?> retry(@RequestHeader("Origin") String origin,@CookieValue(COOKIE) UUID client,@RequestBody Input body) {
        origin(origin);
        if (body.challengeId()==null) throw unavailable();
        login.request(client,body.phone(),body.challengeId());
        return ResponseEntity.accepted().cacheControl(CacheControl.noStore()).build();
    }

    @PostMapping("/phone-login/verify")
    ResponseEntity<?> verify(@RequestHeader("Origin") String origin,@CookieValue(COOKIE) UUID client,
                           @RequestBody Input body,HttpServletResponse response) {
        origin(origin);
        var result=login.verify(client,body.challengeId(),body.phone(),body.code(),"patient-widget");
        response.addHeader(HttpHeaders.SET_COOKIE,cookie(client,0));
        return auth.loginResponse(result);
    }

    @PostMapping({"/phone-enrollment/start","/phone-enrollment/verify"})
    ResponseEntity<?> enroll(@RequestHeader("Origin") String origin,@AuthenticationPrincipal Jwt jwt,
                             @RequestBody Input body,HttpServletRequest request) throws Exception {
        origin(origin);
        if (jwt==null || !"patient".equals(jwt.getClaimAsString("role")) || !actor.toString().equals(jwt.getSubject())
                || !Boolean.TRUE.equals(body.consent()) || !phone.equals(IndianPhoneNumber.parse(body.phone()).e164())) throw unavailable();
        UUID family=UUID.fromString(jwt.getClaimAsString("sid"));
        if (request.getRequestURI().endsWith("/start")) {
            if (body.password()==null || body.password().length()>128) throw unavailable();
            return ResponseEntity.accepted().cacheControl(CacheControl.noStore())
                .body(new Msg91PatientLogin.Accepted(enrollment.start(actor,family,phone,body.password()),300,60));
        }
        enrollment.complete(actor,family,phone,body.challengeId(),body.code());
        return ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build();
    }

    @ExceptionHandler(Exception.class)
    ResponseEntity<Void> failed() {
        return ResponseEntity.badRequest().cacheControl(CacheControl.noStore()).build();
    }
}
