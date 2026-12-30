package com.mydentalplatform.appointment;

import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.ObjectMapper;
import java.time.*;
import java.util.UUID;
import java.util.concurrent.*;
import static org.junit.jupiter.api.Assertions.*;

class SlotLifecycleTest {
    @Test void unassignedSlotIsExclusiveAcrossHoldsAndVisits() throws Exception {
        try (var pg=EmbeddedPostgres.builder().setPort(0).setServerConfig("search_path","dental,public").start();
             var pool=Executors.newSingleThreadExecutor()) {
            var ds=pg.getPostgresDatabase();
            var db=new JdbcTemplate(ds);
            db.execute("create role anon nologin; create role authenticated nologin");
            Flyway.configure().dataSource(ds).schemas("dental").load().migrate();
            var tx=new TransactionTemplate(new DataSourceTransactionManager(ds));
            var service=new AppointmentService(db,new ObjectMapper());
            var clinic=UUID.randomUUID();
            var other=UUID.randomUUID();
            db.update("insert into clinics(id,name) values (?,'A'),(?,'B')",clinic,other);
            var date=LocalDate.now(ScheduleRules.INDIA).plusDays(3);
            var time=LocalTime.of(10,0);
            var hold=new AppointmentController.HoldSlotRequest(clinic,null,date,time);
            var booking=new AppointmentController.BookingRequest(clinic,null,"Fixture","9000000000",null,
                "Exam",date,time,null,null,"clinic_website",null,null,null,"in_person",null);
            var ready=new CountDownLatch(1);
            var finish=new CountDownLatch(1);
            var pending=pool.submit(()->tx.execute(status->{
                var reserved=service.holdSlot(hold);
                ready.countDown();
                try { assertTrue(finish.await(10,TimeUnit.SECONDS)); }
                catch(InterruptedException ex){throw new IllegalStateException(ex);}
                return reserved;
            }));
            assertTrue(ready.await(5,TimeUnit.SECONDS));
            CompletableFuture.delayedExecutor(400,TimeUnit.MILLISECONDS).execute(finish::countDown);
            assertEquals(409,assertThrows(ResponseStatusException.class,()->tx.execute(s->service.book(booking))).getStatusCode().value());
            var token=pending.get().holdToken();
            assertThrows(ResponseStatusException.class,()->tx.execute(s->service.holdSlot(hold)));
            tx.execute(s->service.holdSlot(new AppointmentController.HoldSlotRequest(other,null,date,time)));
            db.update("update appointment_slot_holds set expires_at=now()-interval '1 second' where hold_token=?",token);
            var expired=new AppointmentController.BookingRequest(clinic,null,"Fixture","9000000000",null,
                "Exam",date,time,null,null,"clinic_website",null,null,null,"in_person",token);
            assertThrows(ResponseStatusException.class,()->tx.execute(s->service.book(expired)));
            tx.execute(s->service.book(booking));
            assertThrows(ResponseStatusException.class,()->tx.execute(s->service.book(booking)));
            assertEquals(1,db.queryForObject("select count(*) from appointments",Integer.class));
            var id=db.queryForObject("select id from appointments",UUID.class);
            var later=time.plusHours(1);
            var reservation=tx.execute(s->service.holdSlot(new AppointmentController.HoldSlotRequest(clinic,null,date,later)));
            Runnable move=()->tx.executeWithoutResult(s->service.reschedule(clinic,id,new AppointmentController.RescheduleRequest(date,later,null)));
            assertThrows(ResponseStatusException.class,move::run);
            assertEquals(time,db.queryForObject("select appointment_time from appointment_slots",LocalTime.class));
            tx.executeWithoutResult(s->service.releaseHold(reservation.holdToken()));
            move.run();
            assertEquals(later,db.queryForObject("select appointment_time from appointment_slots",LocalTime.class));
        }
    }
}
