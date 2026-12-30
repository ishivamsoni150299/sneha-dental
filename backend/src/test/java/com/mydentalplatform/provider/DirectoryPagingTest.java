package com.mydentalplatform.provider;

import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import java.util.*;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import tools.jackson.databind.ObjectMapper;
import static org.junit.jupiter.api.Assertions.*;

class DirectoryPagingTest {
    @Test @SuppressWarnings("unchecked")
    void tiedPagesAndIndependentVideoPractice() throws Exception {
        try (var pg = EmbeddedPostgres.builder().setPort(0).setServerConfig("search_path","dental,public").start()) {
            var ds = pg.getPostgresDatabase();
            var db = new JdbcTemplate(ds);
            db.execute("create role anon nologin; create role authenticated nologin");
            Flyway.configure().dataSource(ds).schemas("dental").load().migrate();
            var json = new ObjectMapper();
            var profiles = new PublicProviderService(db,json);
            var controller = new ProviderController(db,json,profiles);
            for (int size : List.of(60,500)) {
                db.update("""
                    insert into providers(slug,full_name,verification_status)
                    select 'fixture-'||i,'Dr Same','verified' from generate_series(1,?) i on conflict do nothing
                    """,size);
                db.execute("""
                    insert into provider_marketplace_listings(provider_id,publication_status)
                    select id,'published' from providers where slug like 'fixture-%' on conflict do nothing;
                    insert into practice_locations(owner_provider_id,name,address_line1,city)
                    select p.id,'Practice','Street',city from providers p cross join (values ('Delhi'),('Noida')) v(city)
                    where slug like 'fixture-%' and not exists(select 1 from practice_locations l where l.owner_provider_id=p.id);
                    insert into provider_location_memberships(provider_id,location_id,status,consultation_fee)
                    select owner_provider_id,id,'active',case when city='Delhi' then 0 else 700 end
                    from practice_locations where owner_provider_id is not null on conflict do nothing;
                    analyze providers; analyze provider_location_memberships; analyze practice_locations;
                    """);
                Set<Object> ids = new HashSet<>();
                int eligible = 0;
                long start = System.nanoTime();
                for (int offset=0;offset<size*2;offset+=50) {
                    var page = controller.search("Same","","",50,offset);
                    assertEquals(size*2,page.get("totalCount"));
                    for(var row:(List<Map<String,Object>>)page.get("providers")){
                        ids.add(row.get("locationId"));
                        if (Boolean.TRUE.equals(row.get("eligibleForVideo"))) eligible++;
                    }
                }
                System.out.printf("TRACE rows=%d distinct=%d video=%d ms=%.1f%n",size*2,ids.size(),eligible,(System.nanoTime()-start)/1e6);
                if (size==500) {
                    assertEquals(size*2,ids.size());
                    assertEquals(size,eligible);
                }
            }
            var secondary=(List<Map<String,Object>>)controller.search("Same","Noida","",50,0).get("providers");
            assertTrue(secondary.stream().allMatch(row -> Boolean.FALSE.equals(row.get("eligibleForVideo"))
                && List.of().equals(row.get("consultationModes"))));
            db.update("update provider_location_memberships set accepting_new_patients=false where consultation_fee=0");
            var places=(List<Map<String,Object>>)profiles.profile("fixture-1").get("practiceLocations");
            assertEquals(700,places.getFirst().get("consultationFee"));
            assertEquals(2,places.size());
        }
    }
}
