package com.mydentalplatform.auth;

import java.util.UUID;
import java.util.function.Supplier;

/**
 * Unregistered transport boundary. The HTTP layer must supply a server-bound anonymous
 * client, never a request body client ID. A start must be enqueued independently of
 * account eligibility before this contract can be exposed.
 */
final class PhoneLoginContract {
    record Accepted(UUID challengeId, int expiresInSeconds, int resendAfterSeconds) {}
    private final Supplier<PhoneLoginCapability> gates;
    private final PhoneIdentityLogin login;

    PhoneLoginContract(Supplier<PhoneLoginCapability> gates, PhoneIdentityLogin login) {
        this.gates = gates;
        this.login = login;
    }

    Accepted start(UUID client, String phone) {
        gates.get().requireEnabled();
        if (client == null) throw new AuthException("Cannot complete verification.");
        return new Accepted(login.start(phone, client), 300, 60);
    }

    ClinicLoginService.LoginResult verify(UUID client, UUID challengeId, String phone, String code, String userAgent) {
        gates.get().requireEnabled();
        return login.finish(challengeId, client, phone, code, userAgent);
    }
}
