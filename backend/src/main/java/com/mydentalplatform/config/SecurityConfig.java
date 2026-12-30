package com.mydentalplatform.config;

import java.util.Base64;

import jakarta.servlet.DispatcherType;
import javax.crypto.SecretKey;
import javax.crypto.spec.SecretKeySpec;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpMethod;
import org.springframework.security.config.Customizer;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.crypto.argon2.Argon2PasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.oauth2.jose.jws.MacAlgorithm;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.oauth2.jwt.JwtEncoder;
import org.springframework.security.oauth2.jwt.JwtValidators;
import org.springframework.security.oauth2.jwt.NimbusJwtDecoder;
import org.springframework.security.oauth2.jwt.NimbusJwtEncoder;
import org.springframework.security.web.SecurityFilterChain;

@Configuration
public class SecurityConfig {
    private static final String[] PUBLIC_RESOURCES = {
        "/", "/index.html", "/**/*.js", "/**/*.css", "/assets/**", "/media/**", "/fonts/**",
        "/**/*.woff2", "/**/*.woff", "/**/*.ttf", "/**/*.svg", "/robots.txt", "/sitemap.xml",
        "/sitemap-pages.xml", "/sitemap-profiles/*.xml", "/favicon.ico", "/favicon*.png",
        "/favicon.svg", "/og-default.svg", "/manifest.webmanifest", "/icons/**"
    };

    @Bean
    PasswordEncoder passwordEncoder() {
        return new com.mydentalplatform.auth.CompatiblePasswordEncoder();
    }

    @Bean
    JwtEncoder jwtEncoder(@Value("${platform.auth.secret}") String encodedSecret) {
        return NimbusJwtEncoder.withSecretKey(secretKey(encodedSecret))
            .algorithm(MacAlgorithm.HS256)
            .build();
    }

    @Bean
    JwtDecoder jwtDecoder(
        @Value("${platform.auth.secret}") String encodedSecret,
        @Value("${platform.auth.issuer}") String issuer
    ) {
        NimbusJwtDecoder decoder = NimbusJwtDecoder.withSecretKey(secretKey(encodedSecret))
            .macAlgorithm(MacAlgorithm.HS256)
            .build();
        decoder.setJwtValidator(JwtValidators.createDefaultWithIssuer(issuer));
        return decoder;
    }

    @Bean
    SecurityFilterChain securityFilterChain(HttpSecurity http, org.springframework.jdbc.core.JdbcTemplate jdbc,
        com.mydentalplatform.auth.TestPhoneOtp testPhoneOtp) throws Exception {
        return http
            .csrf(csrf -> csrf.ignoringRequestMatchers("/api/**", "/webhooks/**"))
            .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
            .authorizeHttpRequests(authorize -> authorize
                .dispatcherTypeMatchers(DispatcherType.ERROR).permitAll()
                .requestMatchers("/api/health", "/actuator/health").permitAll()
                .requestMatchers(HttpMethod.GET, "/api/public/**", "/api/marketplace/**", "/api/v1/**", "/openapi.yaml").permitAll()
                .requestMatchers(HttpMethod.GET, "/api/auth/mobile/config").permitAll()
                .requestMatchers(HttpMethod.POST, "/api/auth/mobile/login/start","/api/auth/mobile/login/verify",
                    "/api/auth/mobile/signup/start","/api/auth/mobile/signup/verify","/api/auth/mobile/backup/redeem").permitAll()
                .requestMatchers(HttpMethod.POST, "/api/auth/phone-login/start", "/api/auth/phone-login/retry", "/api/auth/phone-login/verify").permitAll()
                .requestMatchers(HttpMethod.POST, "/api/public/contacts", "/api/public/dentist-requests").permitAll()
                .requestMatchers(HttpMethod.POST, "/api/public/video-tests/join").permitAll()
                .requestMatchers(HttpMethod.POST, "/api/public/booking-verification/request", "/api/public/booking-verification/verify").permitAll()
                // NOTE: permitAll at filter level, but lookup, cancel, update, review, and video
                // endpoints enforce patient JWT via PatientIdentity.requirePhone() at the controller.
                // Authenticated equivalents: /api/patient/account/**. Future: migrate to /api/v1/patient/.
                .requestMatchers("/api/public/appointments/**").permitAll()
                .requestMatchers(HttpMethod.POST, "/api/v1/appointments").permitAll()
                // NOTE: review and report POST endpoints enforce patient JWT via patientAccount().
                .requestMatchers(HttpMethod.POST, "/api/public/reviews/**").permitAll()
                .requestMatchers(HttpMethod.GET, PUBLIC_RESOURCES).permitAll()
                .requestMatchers(HttpMethod.HEAD, PUBLIC_RESOURCES).permitAll()
                .requestMatchers(HttpMethod.GET, SpaRoutingConfig.ROUTES).permitAll()
                .requestMatchers(HttpMethod.HEAD, SpaRoutingConfig.ROUTES).permitAll()
                .requestMatchers(
                    "/api/auth/otp/request", "/api/auth/otp/verify", "/api/auth/otp/exchange-link",
                    "/api/auth/login", "/api/auth/patient/signup",
                    "/api/auth/clinic/login", "/api/auth/clinic/signup",       // DEPRECATED: clinic/login unused by frontend
                    "/api/auth/professional/login", "/api/auth/professional/signup", // DEPRECATED: professional/login unused by frontend
                    "/api/auth/refresh", "/api/auth/logout", "/api/auth/password-reset/**").permitAll()
                .requestMatchers("/webhooks/**").permitAll()
                .requestMatchers(SpaRoutingConfig::isBrowserNavigation).permitAll()
                .requestMatchers(HttpMethod.GET, "/api/agent/status").permitAll()
                .anyRequest().authenticated())
            .oauth2ResourceServer(resourceServer -> resourceServer.jwt(Customizer.withDefaults()))
            .addFilterAfter(new VerifiedSessionFilter(jdbc, testPhoneOtp), org.springframework.security.oauth2.server.resource.web.authentication.BearerTokenAuthenticationFilter.class)
            .build();
    }

    private SecretKey secretKey(String encodedSecret) {
        byte[] key;
        try {
            key = Base64.getDecoder().decode(encodedSecret);
        } catch (IllegalArgumentException ignored) {
            key = encodedSecret.getBytes(java.nio.charset.StandardCharsets.UTF_8);
        }
        if (key.length < 32) {
            throw new IllegalArgumentException("JWT_SECRET must contain at least 32 bytes.");
        }
        return new SecretKeySpec(key, "HmacSHA256");
    }
}
