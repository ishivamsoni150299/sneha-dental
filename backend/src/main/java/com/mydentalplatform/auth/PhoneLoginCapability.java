package com.mydentalplatform.auth;

import java.util.Optional;

/** Only server-owned readiness checks may supply these values. No enabled bean or public route. */
record PhoneLoginCapability(boolean rolloutApproved, boolean verifiedProvider, boolean sharedStorage,
        boolean uniformDispatch, boolean abuseControls, boolean enrollmentAndRecovery, boolean sessionBinding) {
    static final String HEADER = "X-MDP-Phone-Login";
    static final String VERSION = "patient-in-v1";
    static final PhoneLoginCapability OFF = new PhoneLoginCapability(false,false,false,false,false,false,false);

    Optional<String> advertisedVersion() {
        return rolloutApproved && verifiedProvider && sharedStorage && uniformDispatch && abuseControls
            && enrollmentAndRecovery && sessionBinding ? Optional.of(VERSION) : Optional.empty();
    }

    void requireEnabled() {
        if (advertisedVersion().isEmpty()) throw new AuthException("Cannot complete verification.");
    }
}
