package com.mydentalplatform.auth;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.UUID;
import java.util.concurrent.Executor;
import java.util.function.Supplier;

import static com.mydentalplatform.auth.Msg91Widget.unavailable;

/** Patient pilot only. Provider dispatch is bounded and separate from the request thread. */
final class Msg91PatientLogin {
    private final Msg91Widget widget;
    private final JdbcPhoneIdentityStore store;
    private final ClinicLoginService sessions;
    record Accepted(UUID challengeId, int expiresInSeconds, int resendAfterSeconds) {}
    private final Supplier<Boolean> gates;
    private final Executor worker;
    private final UUID actor;
    private final String destination;

    Msg91PatientLogin(Msg91Widget widget, JdbcPhoneIdentityStore store, ClinicLoginService sessions,
                      Supplier<Boolean> gates, Executor worker, UUID actor, String destination) {
        this.widget=widget;
        this.store=store;
        this.sessions=sessions;
        this.gates=gates;
        this.worker=worker;
        this.actor=actor;
        this.destination=destination;
    }

    private void ready() {
        if (widget==null || worker==null || sessions==null || store==null) throw unavailable();
        if (!gates.get()) throw unavailable();
    }

    // Dispatch only after returning a neutral, locally generated handle. No client-supplied provider ID.
    Accepted request(UUID client, String input, UUID retry) {
        ready();
        if (client==null) throw unavailable();
        String phone=IndianPhoneNumber.parse(input).e164();
        UUID id=retry==null ? UUID.randomUUID() : retry;
        if (store.spend("starts",60,60)) {
            long queued=System.nanoTime();
            worker.execute(() -> {
                if (System.nanoTime()-queued < java.util.concurrent.TimeUnit.SECONDS.toNanos(10))
                    dispatch(client,phone,id,retry!=null);
            });
        }
        return new Accepted(id,300,60);
    }

    private void dispatch(UUID client,String phone,UUID id,boolean retry) {
        boolean owning=false;
        try {
            ready();
            if (!phone.equals(destination) || !store.bound(actor,phone)
                    || !store.spend("cool:"+phone,1,60) || !store.spend("number:"+phone,3,3600)) return;
            String request;
            if (retry) {
                var previous=store.beginRetry(phone,id,client);
                if (previous.isEmpty()) return;
                owning=true;
                store.authorizeSend();
                request=widget.retry(previous.get());
            } else {
                if (store.reserve(phone,id,client).isEmpty()) return;
                owning=true;
                store.authorizeSend();
                request=widget.send(phone);
            }
            ready();
            store.attachProvider(id,request);
        } catch (RuntimeException unavailable) {
            if (owning) store.invalidate(id);
        }
    }

    ClinicLoginService.LoginResult verify(UUID client, UUID id, String input, String code, String agent) {
        try {
            ready();
            if (client==null || id==null || code==null || !code.matches("[0-9]{6}")) throw unavailable();
            String phone=IndianPhoneNumber.parse(input).e164();
            if (!store.spend("checks",120,60) || !store.spend("client:"+client,10,900)) throw unavailable();
            UUID attempt=UUID.randomUUID();
            var binding=store.claim(phone,id,client,attempt).orElseThrow(Msg91Widget::unavailable);
            if (!actor.equals(binding.userId()) || !phone.equals(destination) || !store.spend("check:"+phone,10,900)) throw unavailable();
            String reqId=store.providerRequest(id,attempt).orElseThrow(Msg91Widget::unavailable);
            String token=widget.prove(reqId,code,phone);
            byte[] digest=MessageDigest.getInstance("SHA-256").digest(token.getBytes(StandardCharsets.US_ASCII));
            if (!store.burnProviderProof(digest)) throw unavailable();
            return store.redeem(phone,binding,id,attempt,user -> {
                ready();
                if (user.role()!=UserRole.PATIENT || user.clinicId()!=null) throw unavailable();
                return sessions.verifiedLogin(user,agent);
            });
        } catch (RuntimeException | NoSuchAlgorithmException ignored) { throw unavailable(); }
    }
}
