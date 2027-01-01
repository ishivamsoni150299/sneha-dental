package com.mydentalplatform.auth;

import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import javax.crypto.KeyGenerator;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class MobileIdentityTest {
    @Test void dispatchLogsOnlyFixedCategoriesAndNeverRetries() {
        var logger=(ch.qos.logback.classic.Logger)org.slf4j.LoggerFactory.getLogger(MobileIdentity.class);
        var events=new ch.qos.logback.core.read.ListAppender<ch.qos.logback.classic.spi.ILoggingEvent>();
        events.start();
        logger.addAppender(events);
        try {
            var db=mock(JdbcTemplate.class);
            var tx=mock(TransactionTemplate.class);
            var store=mock(JdbcPhoneIdentityStore.class);
            var widget=mock(Msg91Widget.class);
            var mobile=new MobileIdentity(db,tx,store,widget,mock(ClinicLoginService.class),30);
            var op=request("login","+919000000000");
            mobile.dispatchQueued(op,"192.0.2.1",TimeUnit.SECONDS.toNanos(8));
            verifyNoInteractions(tx,store,widget);
            when(store.active()).thenReturn(true);
            when(db.queryForObject(anyString(),eq(Integer.class))).thenReturn(1);
            when(tx.execute(any())).thenReturn(MobileIdentity.Dispatch.INELIGIBLE, MobileIdentity.Dispatch.CAP,
                MobileIdentity.Dispatch.RESERVED).thenThrow(new IllegalStateException("sensitive DB error"));
            when(widget.send(anyString())).thenThrow(new IllegalStateException("sensitive provider error"));
            for(int i=0;i<4;i++)mobile.dispatch(op,new byte[32]);
            verify(widget,times(1)).send(anyString());
            assertEquals(List.of("QUEUE_EXPIRED","INELIGIBLE","CAP","PROVIDER_ERROR","RESERVATION_ERROR")
                .stream().map(c->"Mobile dispatch category="+c).toList(),
                events.list.stream().map(e->e.getFormattedMessage()).toList());
            for(var event:events.list) {
                assertNull(event.getThrowableProxy());
                assertEquals(1,event.getArgumentArray().length);
                assertInstanceOf(MobileIdentity.Dispatch.class,event.getArgumentArray()[0]);
            }
        } finally {
            logger.detachAppender(events);
            events.stop();
        }
    }
    private static MobileIdentity.Operation request(String purpose,String phone) {
        return new MobileIdentity.Operation(purpose,phone,UUID.randomUUID(),UUID.randomUUID(),null);
    }

    @Test void humanProofMustMatchBothSiteAndAction() {
        var verifier=new MobileHumanCheck("fixture");
        String ok="{\"success\":true,\"hostname\":\"mobile-check.mydentalplatform.com\",\"action\":\"patient_mobile\"}";
        assertTrue(verifier.accepted(ok.getBytes()));
        for (String bad:List.of(ok.replace("true","false"),ok.replace("mobile-check","other"),
             ok.replace("patient_mobile","other"),ok.replace("true","\"true\"")))
            assertFalse(verifier.accepted(bad.getBytes()));
    }

    @Test void durableBudgetsPurposeBindingAndRedemption() throws Exception {
        try (var pg=EmbeddedPostgres.builder().setPort(0).setServerConfig("search_path","dental,public").start();
             var pool=Executors.newFixedThreadPool(5)) {
            var ds=pg.getPostgresDatabase();
            var db=new JdbcTemplate(ds);
            db.execute("create role anon nologin; create role authenticated nologin");
            Flyway.configure().dataSource(ds).schemas("dental").load().migrate();
            var manager=new DataSourceTransactionManager(ds);
            var store=new JdbcPhoneIdentityStore(db,manager,KeyGenerator.getInstance("HmacSHA256").generateKey());
            var widget=mock(Msg91Widget.class);
            var sent=new AtomicInteger();
            when(widget.send(anyString())).thenAnswer(a->"test"+sent.incrementAndGet());
            when(widget.prove(anyString(),anyString(),anyString())).thenAnswer(a->{
                if (!"123456".equals(a.getArgument(1))) throw Msg91Widget.unavailable();
                return "fixture."+a.getArgument(0);
            });
            var auth=mock(ClinicLoginService.class);
            var mobile=new MobileIdentity(db,new TransactionTemplate(manager),store,widget,auth,5);
            byte[] source=store.key("source");
            var signup=request("signup","+919000000000");
            var login=request("login",signup.phone());
            db.update("insert into users(id,phone_e164,role) values (?,?, 'platform_admin')",UUID.randomUUID(),"+919000000001");
            db.update("insert into users(id,phone_e164,role) values (?,?, 'patient')",UUID.randomUUID(),"+919000000002");
            for (String number:List.of("+919000000001","+919000000002")) {
                mobile.dispatch(request("signup",number),source);
                mobile.dispatch(request("login",number),source);
            }
            mobile.dispatch(login,source);
            assertEquals(0,sent.get());
            mobile.dispatch(signup,source);
            mobile.dispatch(request("signup",signup.phone()),source);
            assertEquals(1,sent.get());
            assertEquals(0,db.queryForObject("select count(*) from patient_mobile",Integer.class));
            for (var bad:List.of(new MobileIdentity.Operation("login",signup.phone(),signup.id(),signup.client(),null),
                    new MobileIdentity.Operation("signup",signup.phone(),signup.id(),UUID.randomUUID(),null)))
                assertThrows(RuntimeException.class,()->mobile.verify(bad,"123456","Fixture"));
            verify(widget,never()).prove(anyString(),anyString(),anyString());
            var outcomes=new ArrayList<Future<Boolean>>();
            for(int i=0;i<4;i++) outcomes.add(pool.submit(()->{
                try { mobile.verify(signup,"123456","Fixture"); return true; }
                catch(Exception expected) { return false; }
            }));
            int winners=0;
            for(var outcome:outcomes) if(outcome.get()) winners++;
            assertEquals(1,winners);
            assertThrows(RuntimeException.class,()->mobile.verify(signup,"123456","Fixture"));
            verify(auth,times(1)).verifiedLogin(argThat(u->u.role()==UserRole.PATIENT && !u.phoneVerified()
                && u.email()==null && u.clinicId()==null),anyString());
            db.execute("update patient_sms_attempt set spent_at=spent_at-interval '61 seconds'");
            mobile.dispatch(request("signup",signup.phone()),source);
            assertEquals(1,sent.get());
            mobile.dispatch(login,source);
            for(int i=0;i<6;i++) assertThrows(RuntimeException.class,()->mobile.verify(login,"000000",null));
            verify(widget,times(5)).prove(anyString(),eq("000000"),anyString());
            var expired=request("signup","+919000000003");
            mobile.dispatch(expired,source);
            db.execute("update patient_mobile_challenge set issued_at=issued_at-interval '6 minutes'");
            assertThrows(RuntimeException.class,()->mobile.verify(expired,"123456","Fixture"));
            var jobs=new ArrayList<Future<?>>();
            for(int i=4;i<14;i++) {
                var op=request("signup","+9190000000"+String.format("%02d",i));
                jobs.add(pool.submit(()->mobile.dispatch(op,source)));
            }
            for (var job:jobs) job.get();
            assertEquals(5,sent.get());
            assertFalse(mobile.open());
            db.execute("update patient_sms_attempt set spent_at=spent_at-interval '30 days'");
            assertTrue(mobile.open());
            var pending=request("login",signup.phone());
            mobile.dispatch(pending,source);
            assertEquals(6,sent.get());
            mobile.invalidatePendingLogins(db.queryForObject("select user_id from patient_mobile",UUID.class));
            assertThrows(RuntimeException.class,()->mobile.verify(pending,"123456",null));
            verify(widget,times(1)).prove(anyString(),eq("123456"),anyString());
            db.execute("update patient_sms_attempt set spent_at=spent_at-interval '61 seconds'");
            var fresh=request("login",signup.phone());
            mobile.dispatch(fresh,source);
            mobile.verify(fresh,"123456",null);
            verify(auth,times(2)).verifiedLogin(any(),anyString());
            db.execute("update patient_sms_attempt set spent_at=spent_at-interval '61 seconds'");
            var inFlight=request("login",signup.phone());
            mobile.dispatch(inFlight,source);
            doAnswer(call->{
                mobile.invalidatePendingLogins(db.queryForObject("select user_id from patient_mobile",UUID.class));
                return "fixture.inflight";
            }).when(widget).prove(anyString(),eq("123456"),eq(signup.phone()));
            assertThrows(RuntimeException.class,()->mobile.verify(inFlight,"123456",null));
            verify(widget,times(3)).prove(anyString(),eq("123456"),anyString());
            verify(auth,times(2)).verifiedLogin(any(),anyString());
            db.execute("update phone_pilot_control set suspended=true");
            assertFalse(mobile.open());
        }
    }
}
