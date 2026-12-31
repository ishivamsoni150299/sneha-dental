package com.mydentalplatform.appointment;

import com.mydentalplatform.auth.RefreshTokenRepository;
import com.mydentalplatform.clinic.ClinicQueryService;
import com.mydentalplatform.marketplace.MarketplaceApiService;
import com.zaxxer.hikari.HikariConfig;
import com.zaxxer.hikari.HikariDataSource;
import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import java.time.*;
import java.util.*;
import java.util.concurrent.*;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.ObjectMapper;
import static org.junit.jupiter.api.Assertions.*;

class PilotCapacityIT {
    @Test void isolatedThirtyClinics() throws Exception {
        try (var pg=EmbeddedPostgres.builder().setPort(0).setServerConfig("search_path","dental,public").start()) {
            var cfg=new HikariConfig();
            cfg.setDataSource(pg.getPostgresDatabase());
            cfg.setMaximumPoolSize(8);
            cfg.setMinimumIdle(1);
            cfg.setConnectionTimeout(1000);
            try (var ds=new HikariDataSource(cfg); var workers=Executors.newFixedThreadPool(16)) {
                var db=new JdbcTemplate(ds);
                db.execute("create role anon nologin;create role authenticated nologin");
                Flyway.configure().dataSource(ds).schemas("dental").load().migrate();
                var tx=new TransactionTemplate(new DataSourceTransactionManager(ds));
                var json=new ObjectMapper();
                var clinics=new ClinicQueryService(db,json);
                var api=new MarketplaceApiService(clinics,db,json);
                var visits=new AppointmentService(db,json);
                var auth=new RefreshTokenRepository(db);
                var ids=new UUID[30];var docs=new UUID[30];var users=new UUID[30];
                var date=LocalDate.now(ScheduleRules.INDIA).plusDays(3);
                var day=date.getDayOfWeek().name().substring(0,3).toLowerCase(Locale.ROOT);
                for(int i=0;i<30;i++){
                    ids[i]=UUID.randomUUID();docs[i]=UUID.randomUUID();users[i]=UUID.randomUUID();
                    db.update("insert into clinics(id,name,marketplace_status,marketplace_slug,public_config) values (?,'Fixture','verified',?,?::jsonb)",
                        ids[i],"pilot-"+i,json.writeValueAsString(Map.of("marketplaceProfile",Map.of("region","india","serviceIds",List.of("exam")),"marketplaceVerifiedDoctorIds",List.of(docs[i]))));
                    db.update("insert into doctors(id,clinic_id,name,schedule) values (?,?,'Dentist',?::jsonb)",docs[i],ids[i],
                        json.writeValueAsString(Map.of(day,Map.of("enabled",true,"start","09:00","end","17:00"))));
                    db.update("insert into providers(id,legacy_doctor_id,slug,full_name) values (?,?,?,'Dentist')",docs[i],docs[i],docs[i].toString());
                    db.update("insert into users(id,role,email) values (?,'patient',?)",users[i],"fixture"+i+"@example.test");
                    auth.create(users[i],"test-"+i,Instant.now().plusSeconds(600),"fixture");
                    db.update("""
                        insert into appointments(clinic_id,patient_id,booking_ref,patient_name,phone_e164,service,
                            appointment_date,appointment_time,status,source)
                        select ?,?,?||n,'Fixture','+919000000000','Exam',current_date-n,'10:00','confirmed','clinic_website'
                        from generate_series(1,100) n
                        """,ids[i],users[i],"X"+i+"-");
                }
                db.execute("analyze appointments");
                var samples=new ArrayList<Future<long[]>>();
                for(int n=0;n<480;n++){
                    int i=(n/4)%30, k=n%4;
                    samples.add(workers.submit(()->{
                        long t=System.nanoTime();
                        switch(k){
                            case 0 -> assertEquals(30,clinics.findMarketplace("india",null,"exam",null,null,50,0).size());
                            case 1 -> assertEquals(docs[i],api.availability("pilot-"+i,date,7).days().getFirst().slots().getFirst().doctorId());
                            case 2 -> assertEquals(users[i],tx.execute(s->auth.findActiveForUpdate("test-"+i,Instant.now()).orElseThrow().user().id()));
                            case 3 -> assertEquals(100,visits.accountVisits(users[i]).size());
                        }
                        return new long[]{k,System.nanoTime()-t};
                    }));
                }
                List<long[]> measured=new ArrayList<>();
                for(var f:samples)measured.add(f.get(30,TimeUnit.SECONDS));
                for(int k=0;k<4;k++){
                    int group=k;
                    long[] v=measured.stream().filter(s->s[0]==group).mapToLong(s->s[1]).sorted().toArray();
                    System.out.printf(Locale.ROOT,"PILOT group=%d n=%d p50=%.2f p95=%.2f ms%n",k,v.length,v[59]/1e6,v[113]/1e6);
                }
                var slot=new AppointmentController.HoldSlotRequest(ids[0],docs[0],date,LocalTime.NOON);
                var race=new ArrayList<Future<String>>();
                for(int n=0;n<16;n++)race.add(workers.submit(()->{
                    try{return tx.execute(s->visits.holdSlot(slot)).holdToken();}
                    catch(ResponseStatusException e){assertEquals(409,e.getStatusCode().value());return null;}
                }));
                List<String> held=new ArrayList<>();
                for(var f:race){var token=f.get();if(token!=null)held.add(token);}
                assertEquals(1,held.size());
                tx.executeWithoutResult(s->visits.releaseHold(held.getFirst()));
                assertNotNull(tx.execute(s->visits.holdSlot(slot)));
                var foreign=new AppointmentController.HoldSlotRequest(ids[1],docs[0],date,LocalTime.NOON);
                assertEquals(409,assertThrows(ResponseStatusException.class,()->tx.execute(s->visits.holdSlot(foreign))).getStatusCode().value());
                var blocked=new ArrayList<java.sql.Connection>();
                try{
                    for(int i=0;i<8;i++)blocked.add(ds.getConnection());
                    assertThrows(java.sql.SQLTransientConnectionException.class,ds::getConnection);
                }finally{for(var c:blocked)c.close();}
                assertEquals(30,clinics.findMarketplace("india",null,"exam",null,null,50,0).size());
            }
        }
    }
}
