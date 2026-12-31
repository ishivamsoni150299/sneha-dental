package com.mydentalplatform.auth;

import jakarta.annotation.PreDestroy;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.net.InetAddress;
import java.util.*;
import java.util.concurrent.*;
import javax.crypto.spec.SecretKeySpec;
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
@ConditionalOnProperty(name="mdp.mobile.enabled", havingValue="true")
@RequestMapping("/api/auth/mobile")
final class MobileAccessController implements WebMvcConfigurer {
    private static final String COOKIE="__Host-mdp-mobile";
    private final JdbcTemplate db;
    private final JdbcPhoneIdentityStore store;
    private final MobileIdentity identity;
    private final PasswordEncoder passwords;
    private final MobileHumanCheck human;
    private final String site;
    private final AuthController auth;
    private final TokenService tokens;
    private final ClinicLoginService sessions;
    private final TransactionTemplate tx;
    private final Semaphore checking=new Semaphore(6);
    private final ExecutorService worker=new ThreadPoolExecutor(2,2,0,TimeUnit.SECONDS,new ArrayBlockingQueue<>(8),
        Thread.ofPlatform().daemon().factory(),new ThreadPoolExecutor.DiscardPolicy());

    private static String required(String key) {
        String value=System.getenv(key);
        if (value==null || !value.matches("[!-~]{1,512}")) throw unavailable();
        return value;
    }

    MobileAccessController(JdbcTemplate db, PlatformTransactionManager manager, PasswordEncoder passwords,
                           ClinicLoginService sessions,AuthController auth,TokenService tokens,
                           org.springframework.beans.factory.ObjectProvider<PatientWidgetController> pilot) {
        this.db=db;
        this.passwords=passwords;
        this.auth=auth;
        this.tokens=tokens; this.sessions=sessions; this.tx=new TransactionTemplate(manager);
        if (pilot.getIfAvailable()!=null) throw unavailable();
        try {
            int cap=Integer.parseInt(required("MDP_MOBILE_LIMIT_30D"));
            if (cap<1 || cap>10000 || !("approve-"+cap).equals(required("MDP_MOBILE_SEND_APPROVAL"))) throw unavailable();
            var lookup=Base64.getDecoder().decode(required("MDP_OTP_LOOKUP_KEY"));
            if (lookup.length!=32) throw unavailable();
            store=new JdbcPhoneIdentityStore(db,manager,new SecretKeySpec(lookup,"HmacSHA256"));
            site=required("MDP_TURNSTILE_SITE_KEY");
            String secret=required("MDP_TURNSTILE_SECRET");
            if (!site.matches("[a-zA-Z0-9_-]{10,100}") || site.matches("[123]x0+.*") || secret.matches("[123]x0+.*"))
                throw unavailable();
            human=new MobileHumanCheck(secret);
            identity=new MobileIdentity(db,new TransactionTemplate(manager),store,
                new Msg91Widget(required("MSG91_WIDGET_ID"),required("MSG91_AUTHKEY")),sessions,cap);
        } catch (RuntimeException ignored) { throw unavailable(); }
    }

    @PreDestroy void stop() { worker.shutdownNow(); }

    @Override public void addInterceptors(InterceptorRegistry registry) {
        registry.addInterceptor(new HandlerInterceptor() {
            @Override public boolean preHandle(HttpServletRequest request,HttpServletResponse response,Object handler) {
                try {
                    response.setHeader("X-MDP-Mobile-Backup","patient-v1");
                    if (identity.open()) response.setHeader("X-MDP-Phone-Login","patient-in-v2");
                } catch (RuntimeException ignored) { /* Always preserve email. */ }
                return true;
            }
        }).addPathPatterns("/api/auth/refresh");
    }

    // Recovery is independent of the send budget.
    record Backup(String code,Boolean consent) {
        @Override public String toString(){return "[redacted]";}
    }

    private static final String ELIGIBLE="""
        from users u join patient_mobile m on u.id=m.user_id
        where u.enabled and u.role='patient' and u.clinic_id is null and u.email is null
          and u.password_hash is null and not u.password_migration_required
          and not u.phone_verified and u.phone_e164 is not null and m.registered and m.revoked_at is null
        """;

    @PostMapping("/backup/create")
    ResponseEntity<?> create(@AuthenticationPrincipal Jwt jwt,@RequestBody Backup input,HttpServletRequest request) throws Exception {
        source(request);
        var owner=actor("link",jwt);
        if (!Boolean.TRUE.equals(input.consent()) || !store.active() ||
            !store.spend("backup-create:"+owner.user(),4,3600)) throw unavailable();
        return tx.execute(status->{
            db.queryForObject("select u.id "+ELIGIBLE+" and u.id=? for update of u,m",UUID.class,owner.user());
            // Only the original, unrotated OTP session may issue once. Never trust a client user-agent.
            var issued=db.queryForObject("""
                select created_at from refresh_tokens r where user_id=? and family_id=?
                and user_agent='android-mobile' and revoked_at is null and least(expires_at,family_expires_at)>now()
                and created_at>now()-interval '3 minutes'
                and not exists(select 1 from refresh_tokens old where old.family_id=r.family_id and old.id<>r.id)
                for update
                """,java.sql.Timestamp.class,owner.user(),owner.family());
            var code=tokens.createRefreshToken(java.time.Instant.now()).value();
            if (db.update("""
                insert into account_recovery_codes(user_id,code_hash) values (?,?)
                on conflict(user_id) do update set code_hash=excluded.code_hash,created_at=now(),consumed_at=null
                where account_recovery_codes.created_at < ?
                """,owner.user(),tokens.hashRefreshToken("mobile-backup:"+code),issued)!=1) throw unavailable();
            return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(Map.of("code",code));
        });
    }

    @PostMapping("/backup/redeem")
    ResponseEntity<?> redeem(@RequestBody Backup input,HttpServletRequest request,@AuthenticationPrincipal Jwt jwt) throws Exception {
        var ip=source(request);
        if (jwt!=null || !Boolean.TRUE.equals(input.consent()) || input.code()==null ||
            !input.code().matches("[A-Za-z0-9_-]{64}") || !store.active() ||
            !store.spend("backup:"+ip,5,900) || !store.spend("backup-total",40,600)) throw unavailable();
        var result=tx.execute(status->{
            String hash=tokens.hashRefreshToken("mobile-backup:"+input.code());
            var user=db.queryForObject("select u.* "+ELIGIBLE+"""
                 and u.id in (select user_id from account_recovery_codes where code_hash=? and consumed_at is null)
                 for update of u,m
                """,AuthUserRepository::mapUser,hash);
            if (db.update("""
                update account_recovery_codes set consumed_at=now()
                where user_id=? and code_hash=? and consumed_at is null and created_at>now()-interval '180 days'
                """,user.id(),hash)!=1) throw unavailable();
            identity.invalidatePendingLogins(user.id());
            db.update("update refresh_tokens set revoked_at=now() where user_id=? and revoked_at is null",user.id());
            return sessions.verifiedLogin(user,"mobile-backup");
        });
        return auth.loginResponse(result);
    }
    @GetMapping("/config")
    ResponseEntity<?> config() {
        if (!identity.open()) throw unavailable();
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(Map.of("site",site,"version",2));
    }

    record Input(String phone,UUID challengeId,String code,String name,String password,String proof,Boolean consent) {
        @Override public String toString() { return "[redacted]"; }
    }

    private static String source(HttpServletRequest request) throws Exception {
        if (!"https://mydentalplatform.com".equals(request.getHeader("Origin"))) throw unavailable();
        // Only behind Render's appending proxy. Bucket IPv6 by /64.
        String chain=request.getHeader("X-Forwarded-For");
        String ip=chain==null ? request.getRemoteAddr() : chain.substring(chain.lastIndexOf(',')+1).trim();
        if (!ip.matches("[0-9a-fA-F:.]{2,45}") || (!ip.contains(":") && !ip.matches("[0-9.]+"))) throw unavailable();
        byte[] bytes=InetAddress.ofLiteral(ip).getAddress();
        return HexFormat.of().formatHex(bytes,0,Math.min(8,bytes.length));
    }

    private static MobileIdentity.Owner actor(String purpose,Jwt jwt) {
        if (!"link".equals(purpose)) return null;
        if (jwt==null || !"patient".equals(jwt.getClaimAsString("role")) || jwt.hasClaim("clinic_id")) throw unavailable();
        return new MobileIdentity.Owner(UUID.fromString(jwt.getSubject()),UUID.fromString(jwt.getClaimAsString("sid")));
    }

    private static String cookie(UUID client,int lifetime) {
        return ResponseCookie.from(COOKIE,client.toString()).path("/").secure(true).httpOnly(true)
            .sameSite("Strict").maxAge(lifetime).build().toString();
    }

    @PostMapping("/{purpose:signup|login|link}/start")
    ResponseEntity<?> start(@PathVariable String purpose,@RequestBody Input body,HttpServletRequest request,
                            @AuthenticationPrincipal Jwt jwt) throws Exception {
        String ip=source(request);
        String phone=IndianPhoneNumber.parse(body.phone()).e164();
        var owner=actor(purpose,jwt);
        if (!Boolean.TRUE.equals(body.consent()) || !identity.open() || !store.spend("global-start",60,60)
                || !store.spend("start:"+ip,12,600) || !checking.tryAcquire()) throw unavailable();
        try {
            if (!human.verifyOnce(body.proof(), () -> store.burnProviderProof(store.key("human:"+body.proof())))) throw unavailable();
            if (owner!=null) {
                if (body.password()==null || body.password().length()>128 || !store.spend("reauth:"+owner.user(),5,900))
                    throw unavailable();
                var hash=db.queryForObject("""
                    select password_hash from users where id=? and role='patient' and enabled and clinic_id is null
                     and password_hash is not null and not password_migration_required
                    """,String.class,owner.user());
                if (!passwords.matches(body.password(),hash)) throw unavailable();
            }
        } finally { checking.release(); }
        UUID client=UUID.randomUUID(), id=UUID.randomUUID();
        var op=new MobileIdentity.Operation(purpose,phone,id,client,owner);
        long queued=System.nanoTime();
        worker.execute(()->{
            if (System.nanoTime()-queued<TimeUnit.SECONDS.toNanos(8)) identity.dispatch(op,store.key("source:"+ip));
        });
        return ResponseEntity.accepted().cacheControl(CacheControl.noStore()).header(HttpHeaders.SET_COOKIE,cookie(client,310))
            .body(new Msg91PatientLogin.Accepted(id,300,60));
    }

    @PostMapping("/{purpose:signup|login|link}/verify")
    ResponseEntity<?> verify(@PathVariable String purpose,@RequestBody Input body,@CookieValue(COOKIE) UUID client,
                             HttpServletRequest request,HttpServletResponse response,@AuthenticationPrincipal Jwt jwt) throws Exception {
        String ip=source(request);
        if (body.challengeId()==null || !Boolean.TRUE.equals(body.consent()) || !store.spend("global-check",100,60)
                || !store.spend("verify:"+ip,20,600) || !checking.tryAcquire()) throw unavailable();
        try {
            var op=new MobileIdentity.Operation(purpose,IndianPhoneNumber.parse(body.phone()).e164(),
                body.challengeId(),client,actor(purpose,jwt));
            var result=identity.verify(op,body.code(),body.name());
            response.addHeader(HttpHeaders.SET_COOKIE,cookie(client,0));
            return result==null ? ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build() : auth.loginResponse(result);
        } finally { checking.release(); }
    }

    @ExceptionHandler(Exception.class)
    ResponseEntity<Void> failed() {
        return ResponseEntity.badRequest().cacheControl(CacheControl.noStore()).build();
    }
}
