package com.mydentalplatform.auth;

import java.util.Arrays;
import java.util.Optional;
import java.util.function.Function;
import org.springframework.core.env.Environment;

/** Explicit staging composition only. No auto-configuration, secret logging or provider probe. */
final class Msg91Staging {
    private Msg91Staging() {}

    static Optional<Msg91Widget> provider(Environment spring, PhoneLoginCapability checks) {
        return provider(spring, checks, System::getenv);
    }

    static Optional<Msg91Widget> provider(Environment spring, PhoneLoginCapability checks,
                                         Function<String,String> env) {
        if (!Arrays.equals(spring.getActiveProfiles(), new String[]{"otp-staging"})
                || checks.advertisedVersion().isEmpty()
                || !"true".equals(env.apply("MDP_PATIENT_OTP_ENABLED"))) return Optional.empty();
        String widget = env.apply("MSG91_WIDGET_ID");
        String key = env.apply("MSG91_AUTHKEY");
        if (!valid(widget) || !valid(key)) return Optional.empty();
        return Optional.of(new Msg91Widget(widget, key));
    }

    private static boolean valid(String value) {
        return value != null && value.matches("[!-~]{1,512}");
    }
}
