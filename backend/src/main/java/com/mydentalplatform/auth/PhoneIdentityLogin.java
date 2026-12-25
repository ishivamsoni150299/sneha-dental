package com.mydentalplatform.auth;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.HashMap;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

/**
 * Isolated phone integration with a durable shared-store path. Deliberately not a Spring component or
 * HTTP endpoint. The map fallback is test-only. Replace synchronous dispatch before rollout.
 * There is no fallback to operator OTP, booking verification or users.phone_e164.
 */
final class PhoneIdentityLogin {
    interface Provider {
        // The provider must bind its result to this login transaction and destination.
        void sendLogin(UUID id, String e164);
        boolean approvedLogin(UUID id, String e164, String code);
    }

    // Backed only by independently enrolled identities, never a contact field.
    interface IdentityStore {
        Optional<Binding> lookup(String e164);
        // Must lock and recheck the binding's version, user and policy before returning.
        Optional<AuthUser> currentEligibleOwner(String e164, Binding expected);
    }

    // Shared stores also enforce cross-process budgets and redeem inside the session transaction.
    interface SharedStore extends IdentityStore {
        boolean spend(String key, int max, int seconds);
        Optional<Binding> reserve(String phone, UUID challenge, UUID client);
        void delivered(UUID challenge);
        Optional<Binding> claim(String phone, UUID challenge, UUID client, UUID attempt);
        void invalidate(UUID challenge);
        ClinicLoginService.LoginResult redeem(String phone, Binding binding, UUID challenge, UUID attempt,
            java.util.function.Function<AuthUser, ClinicLoginService.LoginResult> issue);
    }

    record Binding(UUID userId, UUID version) {}
    private record Challenge(String phone, Binding binding, UUID client, Instant expires, int attempts) {}
    private final Map<UUID, Challenge> pending = new HashMap<>();
    private final Map<String, java.util.ArrayDeque<Instant>> budgets = new HashMap<>();
    private final Optional<Provider> provider;
    private final IdentityStore identities;
    private final ClinicLoginService sessions;
    private final Clock clock;

    PhoneIdentityLogin(Optional<Provider> provider, IdentityStore identities, ClinicLoginService sessions, Clock clock) {
        this.provider = provider;
        this.identities = identities;
        this.sessions = sessions;
        this.clock = clock;
    }

    private boolean spend(String key, int max, int seconds, Instant now) {
        if (identities instanceof SharedStore shared) {
            try {
                return shared.spend(key, max, seconds);
            } catch (RuntimeException unavailable) {
                return false;
            }
        }
        var times = budgets.computeIfAbsent(key, ignored -> new java.util.ArrayDeque<>());
        while (!times.isEmpty() && !times.getFirst().isAfter(now.minusSeconds(seconds))) times.removeFirst();
        if (times.size() >= max) return false;
        times.addLast(now);
        return true;
    }

    // Client IDs must come from trusted server context. All valid numbers receive a handle.
    synchronized UUID start(String number, UUID client) {
        String phone = IndianPhoneNumber.parse(number).e164();
        UUID id = UUID.randomUUID();
        Instant now = clock.instant();
        pending.values().removeIf(c -> !now.isBefore(c.expires()));
        budgets.values().removeIf(q -> !q.getLast().isAfter(now.minusSeconds(3600)));
        if (client == null || provider.isEmpty() || !spend("send:" + client, 10, 3600, now)
            || !spend("cool:" + phone, 1, 60, now) || !spend("number:" + phone, 3, 3600, now)) return id;
        pending.values().removeIf(c -> c.phone().equals(phone));
        try {
            var enrolled = identities instanceof SharedStore shared
                ? shared.reserve(phone, id, client) : identities.lookup(phone);
            enrolled.ifPresent(binding -> {
                provider.get().sendLogin(id, phone);
                if (identities instanceof SharedStore shared) shared.delivered(id);
                else pending.put(id, new Challenge(phone, binding, client, now.plus(Duration.ofMinutes(5)), 0));
            });
        } catch (RuntimeException unavailable) {
            pending.remove(id);
        }
        return id;
    }

    // Shared challenges require the number again in the POST body. No raw phone is stored.
    ClinicLoginService.LoginResult finish(UUID id, UUID client, String number, String code, String agent) {
        if (!(identities instanceof SharedStore shared) || client == null || id == null || provider.isEmpty())
            throw denied();
        try {
            String phone = IndianPhoneNumber.parse(number).e164();
            UUID attempt = UUID.randomUUID();
            if (!shared.spend("verify:" + client, 20, 900)) throw denied();
            Binding binding = shared.claim(phone, id, client, attempt).orElseThrow(PhoneIdentityLogin::denied);
            if (!shared.spend("check:" + phone, 10, 900) || code == null || !code.matches("[0-9]{6}")) throw denied();
            boolean approved;
            try {
                approved = provider.get().approvedLogin(id, phone, code);
            } catch (RuntimeException outage) {
                shared.invalidate(id);
                throw denied();
            }
            if (!approved) throw denied();
            return shared.redeem(phone, binding, id, attempt, user -> issue(user, binding, agent));
        } catch (RuntimeException failure) {
            throw denied();
        }
    }

    synchronized ClinicLoginService.LoginResult finish(UUID id, UUID client, String code, String agent) {
        Instant now = clock.instant();
        if (client == null || !spend("verify:" + client, 20, 900, now)) throw denied();
        Challenge c = pending.get(id);
        if (c == null || !client.equals(c.client()) || !now.isBefore(c.expires()) ||
            c.attempts() >= 5 || !spend("check:" + c.phone(), 10, 900, now)) throw denied();
        pending.put(id, new Challenge(c.phone(), c.binding(), client, c.expires(), c.attempts() + 1));
        if (code == null || !code.matches("[0-9]{6}")) throw denied();
        boolean approved;
        try {
            approved = provider.orElseThrow().approvedLogin(id, c.phone(), code);
        } catch (RuntimeException unavailable) {
            pending.remove(id);
            throw denied();
        }
        if (!approved) throw denied();
        pending.remove(id);
        try {
            if (!clock.instant().isBefore(c.expires())) throw denied();
            return issue(identities.currentEligibleOwner(c.phone(), c.binding())
                .orElseThrow(PhoneIdentityLogin::denied), c.binding(), agent);
        } catch (RuntimeException unavailable) {
            throw denied();
        }
    }

    private ClinicLoginService.LoginResult issue(AuthUser user, Binding binding, String agent) {
        if (!binding.userId().equals(user.id()) || !user.enabled() || user.passwordMigrationRequired()
            || user.passwordHash() == null || user.role() != UserRole.PATIENT) throw denied();
        return sessions.verifiedLogin(user, agent);
    }

    private static AuthException denied() { return new AuthException("Cannot complete verification."); }
}
