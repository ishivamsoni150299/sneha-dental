package com.mydentalplatform.auth;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Optional;
import java.util.UUID;
import javax.crypto.KeyGenerator;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.security.oauth2.jose.jws.MacAlgorithm;
import org.springframework.security.oauth2.jwt.NimbusJwtDecoder;
import org.springframework.security.oauth2.jwt.NimbusJwtEncoder;

class PhoneIdentityLoginTest {
    private final PhoneIdentityLogin.Provider provider = mock(PhoneIdentityLogin.Provider.class);
    private final PhoneIdentityLogin.IdentityStore identities = mock(PhoneIdentityLogin.IdentityStore.class);
    private final RefreshTokenRepository refresh = mock(RefreshTokenRepository.class);
    private final Clock clock = mock(Clock.class);
    private final UUID client = UUID.randomUUID();
    private final PhoneIdentityLogin.Binding binding = new PhoneIdentityLogin.Binding(UUID.randomUUID(), UUID.randomUUID());
    private final String phone = "+919000000000";
    private Instant now = Instant.now();
    private PhoneIdentityLogin login;
    private ClinicLoginService sessions;
    private NimbusJwtDecoder decoder;

    @BeforeEach void prepare() throws Exception {
        var key = KeyGenerator.getInstance("HmacSHA256").generateKey();
        decoder = NimbusJwtDecoder.withSecretKey(key).macAlgorithm(MacAlgorithm.HS256).build();
        var tokens = new TokenService(NimbusJwtEncoder.withSecretKey(key).algorithm(MacAlgorithm.HS256).build(),
            "fixture", Duration.ofMinutes(5), Duration.ofDays(1));
        when(clock.instant()).thenAnswer(inv -> now);
        sessions = new ClinicLoginService(mock(AuthUserRepository.class), refresh, null, tokens, clock);
        login = new PhoneIdentityLogin(Optional.of(provider), identities, sessions, clock);
        when(identities.lookup(phone)).thenReturn(Optional.of(binding));
        when(identities.currentEligibleOwner(phone, binding)).thenReturn(Optional.of(user(UserRole.PATIENT)));
    }

    private AuthUser user(UserRole role) {
        return new AuthUser(binding.userId(), null, role, "example@example.test", null, "fixture", true, false, true, false);
    }

    private void denied(UUID id) {
        assertEquals("Cannot complete verification.", assertThrows(AuthException.class,
            () -> login.finish(id, client, "123456", "fixture")).getMessage());
    }

    @Test void usesServerIdentityAndExistingSessionFamilyOnce() {
        var id = login.start("9000000000", client);
        verify(provider).sendLogin(id, phone);
        when(provider.approvedLogin(id, phone, "123456")).thenReturn(true);
        assertThrows(AuthException.class, () -> login.finish(id, UUID.randomUUID(), "123456", "fixture"));
        var result = login.finish(id, client, "123456", "fixture");
        var jwt = decoder.decode(result.accessToken());
        assertEquals(binding.userId().toString(), jwt.getSubject());
        assertEquals("patient", jwt.getClaimAsString("role"));
        assertNull(jwt.getClaim("clinic_id"));
        var token = result.refreshToken();
        verify(refresh).create(binding.userId(), token.hash(), token.expiresAt(), "fixture",
            UUID.fromString(jwt.getClaimAsString("sid")), token.expiresAt());
        denied(id);
        verifyNoMoreInteractions(refresh);
    }

    @Test void unboundAndMissingProviderFailClosed() {
        denied(login.start("9000000001", client));
        login = new PhoneIdentityLogin(Optional.empty(), identities, sessions, clock);
        denied(login.start(phone, client));
        verifyNoInteractions(provider, refresh);
    }

    @Test void providerOutageConsumesAttemptAndNeverCreatesSession() {
        var id = login.start(phone, client);
        when(provider.approvedLogin(id, phone, "123456")).thenThrow(new IllegalStateException("private"));
        denied(id);
        denied(id);
        verify(provider).approvedLogin(id, phone, "123456");
        verifyNoInteractions(refresh);
    }

    @Test void noStaleBindingOrPrivilegedLogin() {
        when(provider.approvedLogin(any(), eq(phone), any())).thenReturn(true);
        var id = login.start(phone, client);
        when(identities.currentEligibleOwner(phone, binding)).thenReturn(Optional.empty());
        denied(id);
        now = now.plusSeconds(60);
        when(identities.currentEligibleOwner(phone, binding)).thenReturn(Optional.of(user(UserRole.PLATFORM_ADMIN)));
        denied(login.start(phone, client));
        verifyNoInteractions(refresh);
    }

    @Test void cooldownSupersessionAttemptAndSendLimits() {
        var first = login.start(phone, client);
        denied(login.start(phone, client));
        now = now.plusSeconds(60);
        var second = login.start(phone, client);
        denied(first);
        for (int i=0; i<6; i++) denied(second);
        verify(provider, times(5)).approvedLogin(second, phone, "123456");
        now = now.plusSeconds(60);
        var third = login.start(phone, client);
        now = now.plusSeconds(300);
        denied(third);
        denied(login.start(phone, client));
        verify(provider, times(3)).sendLogin(any(), eq(phone));
        verifyNoInteractions(refresh);
    }

    @Test void failedDeliveryLeavesNoUsableChallenge() {
        doThrow(new IllegalStateException("private")).when(provider).sendLogin(any(), any());
        denied(login.start(phone, client));
        verify(provider, never()).approvedLogin(any(), any(), any());
        verifyNoInteractions(refresh);
    }

    @Test void concurrentCompletionsOnlyIssueOneFamily() throws Exception {
        var id = login.start(phone, client);
        when(provider.approvedLogin(id, phone, "123456")).thenReturn(true);
        var ready = new java.util.concurrent.CyclicBarrier(2);
        try (var pool = java.util.concurrent.Executors.newFixedThreadPool(2)) {
            java.util.concurrent.Callable<Integer> finish = () -> {
                ready.await(5, java.util.concurrent.TimeUnit.SECONDS);
                try {
                    login.finish(id, client, "123456", "fixture");
                    return 1;
                } catch (AuthException denied) {
                    return 0;
                }
            };
            var first = pool.submit(finish);
            var second = pool.submit(finish);
            assertEquals(1, first.get() + second.get());
        }
        verify(refresh).create(eq(binding.userId()), any(), any(), eq("fixture"), any(), any());
    }
}
