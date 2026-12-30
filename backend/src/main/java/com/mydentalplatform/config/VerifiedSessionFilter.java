package com.mydentalplatform.config;

import java.io.IOException;
import java.util.UUID;
import jakarta.servlet.*;
import jakarta.servlet.http.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * Live authorization: disabled users, changed roles and revoked sessions stop immediately.
 *
 * <p>Every authenticated request performs a database query against {@code users} and
 * {@code refresh_tokens} to verify the session is still valid. This provides immediate
 * revocation semantics — a disabled user or revoked session is blocked within one request
 * cycle, with no stale JWT window.</p>
 *
 * <p><strong>Scaling plan:</strong> At high QPS (&gt;5 000), introduce a short-TTL (30–60 s)
 * Caffeine or Redis cache keyed by {@code (user_id, family_id)}. Cache-bust on password
 * change, role change, or explicit revocation via a {@code session_version} column on
 * {@code users}. See {@code backend/SESSION_CACHING_PLAN.md} for details.</p>
 */
public class VerifiedSessionFilter extends OncePerRequestFilter {
    private final JdbcTemplate jdbc;
    private final com.mydentalplatform.auth.TestPhoneOtp testPhoneOtp;
    public VerifiedSessionFilter(JdbcTemplate jdbc) {
        this(jdbc, new com.mydentalplatform.auth.TestPhoneOtp(false, "1970-01-01T00:00:00Z"));
    }
    public VerifiedSessionFilter(JdbcTemplate jdbc, com.mydentalplatform.auth.TestPhoneOtp testPhoneOtp) {
        this.jdbc = jdbc;
        this.testPhoneOtp = testPhoneOtp;
    }
    @Override protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
        throws ServletException, IOException {
        var authentication = SecurityContextHolder.getContext().getAuthentication();
        if (authentication instanceof JwtAuthenticationToken auth) {
            try {
                var jwt = auth.getToken();
                boolean mobileOnly = "patient".equals(jwt.getClaimAsString("role")) &&
                    jwt.getClaimAsString("email")==null && jwt.getClaimAsString("phone")!=null &&
                    Boolean.FALSE.equals(jwt.getClaim("phone_verified"));
                boolean valid = mobileOnly ? Boolean.TRUE.equals(jdbc.queryForObject("""
                    select exists(select 1 from users u join refresh_tokens rt on rt.user_id=u.id
                        join patient_mobile m on m.user_id=u.id
                        where u.id=? and u.enabled and u.role='patient' and u.clinic_id is null
                        and u.email is null and u.phone_e164=? and not u.phone_verified and u.password_hash is null
                        and not u.password_migration_required and m.registered and m.revoked_at is null
                        and rt.family_id=? and rt.revoked_at is null and least(rt.expires_at,rt.family_expires_at)>now())
                    """,Boolean.class,UUID.fromString(jwt.getSubject()),jwt.getClaimAsString("phone"),
                    UUID.fromString(jwt.getClaimAsString("sid")))) : Boolean.TRUE.equals(jdbc.queryForObject("""
                    select exists(select 1 from users u join refresh_tokens rt on rt.user_id = u.id
                    where u.id = ? and u.enabled
                      and (u.password_hash is not null and not u.password_migration_required or (? and u.role = 'patient' and u.phone_e164 = ?))
                      and replace(u.role::text, '_', '-') = ? and u.clinic_id is not distinct from ?::uuid
                      and rt.family_id = ? and rt.revoked_at is null and least(rt.expires_at, rt.family_expires_at) > now()
                      and ((u.role = 'patient' and u.phone_verified and u.phone_e164 = ?)
                        or (u.password_hash is not null and not u.password_migration_required and lower(u.email) = lower(?))))
                    """, Boolean.class, UUID.fromString(jwt.getSubject()),
                    testPhoneOtp.permits(jwt.getClaimAsString("phone"), jwt.getClaimAsString("role")),
                    com.mydentalplatform.auth.TestPhoneOtp.PHONE, jwt.getClaimAsString("role"),
                    jwt.getClaimAsString("clinic_id"), UUID.fromString(jwt.getClaimAsString("sid")),
                    jwt.getClaimAsString("phone"), jwt.getClaimAsString("email")));
                if (!valid) { response.sendError(401); return; }
            } catch (IllegalArgumentException | NullPointerException error) { response.sendError(401); return; }
        }
        chain.doFilter(request, response);
    }
}
