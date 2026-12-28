package com.mydentalplatform.auth;

import jakarta.servlet.http.HttpSession;
import java.util.UUID;
import org.springframework.context.annotation.Profile;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

/** Installed only by the standalone MVC harness. No production endpoint or security-chain change. */
@RestController
@Profile("isolated-widget-test")
@RequestMapping("/api/auth/phone-login")
final class LocalWidgetController {
    private final Msg91PatientLogin login;
    private final AuthController auth;

    LocalWidgetController(Msg91PatientLogin login, AuthController auth) {
        this.login=login;
        this.auth=auth;
    }

    record Input(String phone, UUID challengeId, String code) {
        @Override public String toString() { return "[patient verification]"; }
    }

    @PostMapping("/start")
    ResponseEntity<?> start(HttpSession session, @RequestBody Input input) {
        var client=(UUID)session.getAttribute("widget-client");
        if (client==null) {
            client=UUID.randomUUID();
            session.setAttribute("widget-client",client);
        }
        return ResponseEntity.accepted().cacheControl(CacheControl.noStore())
            .body(login.request(client,input.phone(),null));
    }

    @PostMapping("/retry")
    ResponseEntity<?> retry(HttpSession session, @RequestBody Input input) {
        if(input.challengeId()==null) throw Msg91Widget.unavailable();
        login.request((UUID)session.getAttribute("widget-client"),input.phone(),input.challengeId());
        return ResponseEntity.accepted().cacheControl(CacheControl.noStore()).build();
    }

    @PostMapping("/verify")
    ResponseEntity<?> verify(HttpSession session, @RequestBody Input input) {
        var result=login.verify((UUID)session.getAttribute("widget-client"),input.challengeId(),
            input.phone(),input.code(),"android-lab");
        session.invalidate();
        return auth.loginResponse(result);
    }

    @ExceptionHandler(RuntimeException.class)
    ResponseEntity<Void> failure() {
        return ResponseEntity.badRequest().cacheControl(CacheControl.noStore()).build();
    }
}
