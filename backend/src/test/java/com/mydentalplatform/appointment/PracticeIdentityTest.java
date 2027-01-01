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

class PracticeIdentityTest {
    @Test void verifiedIdentityAcrossModesAndRosters() throws Exception {
        try (var pg=EmbeddedPostgres.builder().setPort(0).setServerConfig("search_path","dental,public").start();
             var pool=Executors.newFixedThreadPool(2)) {
            var ds=pg.getPostgresDatabase();
            var db=new JdbcTemplate(ds);
            db.execute("create role anon nologin; create role authenticated nologin");
            Flyway.configure().dataSource(ds).schemas("dental").load().migrate();
            var tx=new TransactionTemplate(new DataSourceTransactionManager(ds));
            var video=org.mockito.Mockito.mock(com.mydentalplatform.video.VideoRoomClient.class);
            org.mockito.Mockito.when(video.configured()).thenReturn(true);
            var service=new AppointmentService(db,new ObjectMapper(),null,video);
            var a=UUID.randomUUID();
            var b=UUID.randomUUID();
            var first=UUID.randomUUID();
            var second=UUID.randomUUID();
            var date=LocalDate.now(ScheduleRules.INDIA).plusDays(3);
            String day=date.getDayOfWeek().name().substring(0,3).toLowerCase(java.util.Locale.ROOT);
            String hours="{\""+day+"\":{\"enabled\":true,\"start\":\"09:00\",\"end\":\"17:00\"}}";
            for(var clinic:java.util.List.of(a,b)){
                var id=clinic.equals(a)?first:second;
                db.update("""
                    insert into clinics(id,name,marketplace_status,public_config)
                    values (?,'Practice','verified',jsonb_build_object('marketplaceVerifiedDoctorIds',jsonb_build_array(?::text),
                    'marketplaceProfile',jsonb_build_object('videoConsultationEnabled',true,'acceptingNewPatients',true)))
                    """,clinic,id);
                db.update("insert into doctors(id,clinic_id,name,schedule) values (?,?,'Same Name',?::jsonb)",id,clinic,hours);
                db.update("""
                    insert into providers(id,legacy_doctor_id,slug,full_name,verification_status,registration_number,registration_council)
                    values (?,?,?,'Same Name','verified','DEMO-42',?)
                    """,id,id,id.toString(),clinic.equals(a)?"Council A":"Council B");
                db.update("insert into practice_locations(id,clinic_id,name,address_line1,city) values (?,?,'Practice','Street','Test')",clinic,clinic);
                db.update("insert into provider_location_memberships(provider_id,location_id,status) values (?,?,'active')",first,clinic);
            }
            assertThrows(org.springframework.dao.DuplicateKeyException.class,()->db.update(
                "update providers set registration_council='council a' where id=?",second));
            var time=LocalTime.of(10,0);
            assertEquals(409,assertThrows(ResponseStatusException.class,()->tx.execute(s->
                service.holdSlot(new AppointmentController.HoldSlotRequest(b,first,date,time)))).getStatusCode().value());
            var start=new CyclicBarrier(2);
            var race=java.util.stream.Stream.of("video","in_person").map(mode->pool.submit(()->{
                start.await(5,TimeUnit.SECONDS);
                try {
                    tx.execute(s->service.book(visit(a,first,date,time,mode)));
                    return 200;
                } catch(ResponseStatusException conflict){return conflict.getStatusCode().value();}
            })).toList();
            assertEquals(java.util.Set.of(200,409),java.util.Set.of(race.get(0).get(15,TimeUnit.SECONDS),race.get(1).get(15,TimeUnit.SECONDS)));
            tx.execute(s->service.book(visit(b,second,date,time,"video")));
            tx.execute(s->service.book(visit(a,first,date,time.plusMinutes(30),"video")));
            assertEquals(3,db.queryForObject("select count(*) from appointment_slots",Integer.class));
            assertEquals(2,db.queryForObject("select count(*) from appointment_slots where appointment_time='10:00'",Integer.class));
        }
    }

    private AppointmentController.BookingRequest visit(UUID clinic,UUID doctor,LocalDate date,LocalTime time,String mode){
        return new AppointmentController.BookingRequest(clinic,null,"Fixture","9999999999",null,
            mode.equals("video")?"Video Consultation":"Checkup",date,time,doctor,null,"marketplace",
            OffsetDateTime.now().plusHours(2),"2026-09-07",java.util.Map.of(),mode);
    }
}
