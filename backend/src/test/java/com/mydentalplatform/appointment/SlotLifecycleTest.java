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
            UUID doctor=UUID.randomUUID(), second=UUID.randomUUID();
            String day=date.getDayOfWeek().name().substring(0,3).toLowerCase(java.util.Locale.ROOT);
            String hours="{\""+day+"\":{\"enabled\":true,\"start\":\"09:00\",\"end\":\"17:00\"}}";
            for (var key:java.util.List.of(doctor,second)) {
                db.update("insert into doctors(id,clinic_id,name,schedule) values (?,?,'Dentist',?::jsonb)",key,clinic,hours);
                db.update("insert into providers(id,legacy_doctor_id,slug,full_name) values (?,?,?,'Dentist')",key,key,key.toString());
            }
            var slot=new AppointmentController.HoldSlotRequest(clinic,doctor,date,time);
            var foreign=pool.submit(()->assertThrows(ResponseStatusException.class,()->tx.execute(s->
                service.holdSlot(new AppointmentController.HoldSlotRequest(other,doctor,date,time)))));
            var held=tx.execute(s->service.holdSlot(slot));
            assertEquals(409,foreign.get().getStatusCode().value());
            tx.executeWithoutResult(s->service.releaseHold(held.holdToken()));
            tx.executeWithoutResult(s->service.reschedule(clinic,id,new AppointmentController.RescheduleRequest(date,time,doctor)));
            assertEquals(doctor,db.queryForObject("select provider_id from appointments where id=?",UUID.class,id));
            db.update("update doctors set schedule=?::jsonb where id=?",hours.replace("09:00","09:15"),doctor);
            var overlap=new AppointmentController.HoldSlotRequest(clinic,doctor,date,time.plusMinutes(15));
            assertThrows(ResponseStatusException.class,()->tx.execute(s->service.holdSlot(overlap)));
            tx.execute(s->service.holdSlot(new AppointmentController.HoldSlotRequest(clinic,doctor,date,time.plusMinutes(45))));
            tx.executeWithoutResult(s->service.reschedule(clinic,id,new AppointmentController.RescheduleRequest(date,time,second)));
            assertEquals(second,db.queryForObject("select provider_id from appointments where id=?",UUID.class,id));
            tx.execute(s->service.holdSlot(overlap));
            var patient=UUID.randomUUID();
            var another=UUID.randomUUID();
            db.update("insert into users(id,role,email) values (?,'patient','a@example.test'),(?,'patient','b@example.test')",patient,another);
            var check=org.mockito.Mockito.mock(com.mydentalplatform.auth.BookingMobileVerification.class);
            var api=new AppointmentController(service,check);
            var jwt=org.springframework.security.oauth2.jwt.Jwt.withTokenValue("fixture").header("alg","fixture")
                .subject(patient.toString()).claim("role","patient").build();
            var hour=time.plusHours(3);
            var token2=tx.execute(s->service.holdSlot(new AppointmentController.HoldSlotRequest(clinic,second,date,hour))).holdToken();
            var payload=new AppointmentController.BookingRequest(clinic,null,"Fixture","9000000000",null,
                "Exam",date,hour,second,null,"clinic_website",null,null,null,"in_person",token2);
            java.util.function.Supplier<String> send=()->tx.execute(s->api.book(jwt,payload,"fixture").get("bookingRef"));
            var parallel=pool.submit(send::get);
            var reference=send.get();
            assertEquals(reference,parallel.get());
            assertEquals(reference,send.get());
            assertThrows(ResponseStatusException.class,()->tx.execute(s->api.book(jwt,payload,"other-proof")));
            org.mockito.Mockito.verify(check).consume("9000000000","fixture");
            var altered=new AppointmentController.BookingRequest(clinic,null,"Fixture","9000000000",null,
                "Different",date,hour,second,null,"clinic_website",null,null,null,"in_person",token2);
            assertThrows(ResponseStatusException.class,()->tx.execute(s->api.book(jwt,altered,"fixture")));
            assertThrows(ResponseStatusException.class,()->tx.execute(s->service.submit(payload,another,"fixture",check)));
            assertEquals(1,db.queryForObject("select count(*) from appointments where patient_id=?",Integer.class,patient));
            UUID booked=db.queryForObject("select id from appointments where patient_id=?",UUID.class,patient);
            tx.executeWithoutResult(s->service.patientCancel(booked,"9000000000"));
            assertThrows(ResponseStatusException.class,send::get);
            tx.execute(s->service.holdSlot(new AppointmentController.HoldSlotRequest(clinic,second,date,hour)));
        }
    }
}
