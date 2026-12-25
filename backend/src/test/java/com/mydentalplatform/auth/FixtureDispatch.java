package com.mydentalplatform.auth;

import java.util.UUID;
import java.util.function.Consumer;
import java.util.function.Function;
import java.util.function.Supplier;
import org.springframework.jdbc.core.JdbcTemplate;

/** Contract exercise for an opaque, idempotent provider handoff. No network adapter. */
final class FixtureDispatch {
    enum Result { ACCEPTED, RETRY, FAILED, DROPPED }
    private final JdbcTemplate db;
    private final Supplier<PhoneLoginCapability> gate;
    private final Function<UUID,Result> provider;
    private final Consumer<Result> audit;

    FixtureDispatch(JdbcTemplate db, Supplier<PhoneLoginCapability> gate,
                    Function<UUID,Result> provider, Consumer<Result> audit) {
        this.db=db;
        this.gate=gate;
        this.provider=provider;
        this.audit=audit;
    }

    void enqueue(UUID job) {
        gate.get().requireEnabled();
        db.update("insert into fixture_dispatch(job) values (?) on conflict do nothing",job);
    }

    void run(UUID job) {
        var tries=db.query("""
            update fixture_dispatch set tries=tries+1,available_at=clock_timestamp()+interval '30 seconds'
             where job=? and outcome is null and available_at<=clock_timestamp() returning tries
            """,(rs,n)->rs.getInt(1),job);
        if (tries.isEmpty()) return;
        int attempt=tries.getFirst();
        Result result=Result.DROPPED;
        if (attempt<=3 && ready(job,attempt)) {
            try {
                result=provider.apply(job);
                if (result==null) result=Result.FAILED;
            } catch (RuntimeException failure) {
                // Never pass provider exceptions into audit logs.
                result=Result.FAILED;
            }
            if (!ready(job,attempt)) result=Result.DROPPED;
            if (result==Result.RETRY && attempt==3) result=Result.FAILED;
            if (result==Result.ACCEPTED && db.update("""
                update phone_login_binding b set delivered=true from users u,fixture_dispatch d
                 where b.challenge=? and d.job=b.challenge and d.tries=? and d.outcome is null
                   and u.id=b.user_id and u.enabled and u.role='patient' and not u.password_migration_required
                   and u.password_hash is not null and b.revoked_at is null and not b.delivered
                   and least(b.valid_until,d.deadline)>clock_timestamp()
                """,job,attempt)!=1) result=Result.DROPPED;
        }
        if (db.update("update fixture_dispatch set outcome=? where job=? and tries=? and outcome is null",
                result==Result.RETRY ? null : result.name(),job,attempt)==1) audit.accept(result);
    }

    private boolean ready(UUID job,int attempt) {
        return gate.get().advertisedVersion().isPresent() && Boolean.TRUE.equals(db.queryForObject("""
            select exists(select from fixture_dispatch d join phone_login_binding b on d.job=b.challenge
              join users u on u.id=b.user_id where d.job=? and d.tries=? and d.outcome is null
              and d.deadline>clock_timestamp() and b.valid_until>clock_timestamp() and not b.delivered
              and b.revoked_at is null and u.enabled and u.role='patient'
              and not u.password_migration_required and u.password_hash is not null)
            """,Boolean.class,job,attempt));
    }
}
