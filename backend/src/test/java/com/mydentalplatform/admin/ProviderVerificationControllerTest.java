package com.mydentalplatform.admin;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.mockito.ArgumentMatchers.*;
import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import org.flywaydb.core.Flyway;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.server.ResponseStatusException;

class ProviderVerificationControllerTest {
    private final JdbcTemplate jdbc = mock(JdbcTemplate.class);
    private final ProviderVerificationController controller = new ProviderVerificationController(jdbc);
    private final UUID id = UUID.randomUUID();
    private final UUID reviewer = UUID.randomUUID();
    private Jwt jwt(String role) {
        return Jwt.withTokenValue("test").header("alg", "RS256").subject(reviewer.toString()).claim("role", role).build();
    }

    @Test void nonAdminsCannotReadOrDecide() {
        for (String role : new String[] {"dentist", "clinic-admin", "patient"}) {
            assertEquals(403, assertThrows(ResponseStatusException.class, () -> controller.pending(jwt(role))).getStatusCode().value());
            assertThrows(ResponseStatusException.class, () -> controller.verify(jwt(role), id));
            assertThrows(ResponseStatusException.class, () -> controller.reject(jwt(role), id, Map.of("reason", "Invalid")));
            assertThrows(ResponseStatusException.class, () -> controller.independent(jwt(role), ""));
            assertThrows(ResponseStatusException.class, () -> controller.removeIndependent(jwt(role), id, "v1"));
        }

        verifyNoInteractions(jdbc);
    }

    @Test void removesOnlyUnsharedIndependentProfileAndRetainsAudit() throws Exception {
            try (var postgres = EmbeddedPostgres.builder().setPort(0).setServerConfig("search_path", "dental,public").start()) {
                var source = postgres.getPostgresDatabase();
                var db = new JdbcTemplate(source);
                db.execute("create extension if not exists pgcrypto");
                db.execute("create role anon nologin");
                db.execute("create role authenticated nologin");
                Flyway.configure().dataSource(source).schemas("dental").defaultSchema("dental")
                    .locations("classpath:db/migration").load().migrate();
                var tx = new TransactionTemplate(new DataSourceTransactionManager(source));
                var api = new ProviderVerificationController(db);
                var admin = jwt("platform-admin");
                var user = UUID.randomUUID();
                var location = UUID.randomUUID();
                var other = UUID.randomUUID();
                db.update("INSERT INTO users(id, role, email) VALUES (?, 'platform_admin', 'admin@example.test'), (?, 'dentist', 'dentist@example.test')", reviewer, user);
                db.update("INSERT INTO providers(id, user_id, slug, full_name, verification_status) VALUES (?, ?, 'test-independent', 'Sample', 'verified'), (?, null, 'other', 'Other', 'draft')", id, user, other);
                db.update("INSERT INTO provider_marketplace_listings(provider_id, publication_status) VALUES (?, 'published')", id);
                db.update("INSERT INTO provider_verification_reviews(provider_id, reviewer_id, decision) VALUES (?, ?, 'verified')", id, reviewer);
                db.update("INSERT INTO practice_locations(id, owner_provider_id, name, address_line1, city) VALUES (?, ?, 'Practice', 'Street', 'City')", location, id);
                db.update("INSERT INTO provider_location_memberships(provider_id, location_id) VALUES (?, ?), (?, ?)", id, location, other, location);
                var version = api.independent(admin, "INDEPENDENT").getFirst().get("revision").toString();
                assertEquals(412, assertThrows(ResponseStatusException.class, () ->
                    tx.executeWithoutResult(s -> api.removeIndependent(admin, id, "stale"))).getStatusCode().value());
                assertEquals(409, assertThrows(ResponseStatusException.class, () ->
                    tx.executeWithoutResult(s -> api.removeIndependent(admin, id, version))).getStatusCode().value());
                db.update("DELETE FROM provider_location_memberships WHERE provider_id = ?", other);
                tx.executeWithoutResult(s -> api.removeIndependent(admin, id, version));
                assertTrue(api.independent(admin, "Sample").isEmpty());
                assertEquals(0, db.queryForObject("SELECT count(*) FROM provider_marketplace_listings WHERE provider_id = ?", Integer.class, id));
                assertEquals(0, db.queryForObject("SELECT count(*) FROM practice_locations WHERE id = ?", Integer.class, location));
                assertEquals(2, db.queryForObject("SELECT count(*) FROM provider_verification_reviews WHERE provider_id = ?", Integer.class, id));
                assertEquals(1, db.queryForObject("SELECT count(*) FROM users WHERE id = ?", Integer.class, user));
                assertEquals(404, assertThrows(ResponseStatusException.class, () ->
                    tx.executeWithoutResult(s -> api.removeIndependent(admin, id, version))).getStatusCode().value());
            }
    }

    @Test void staleApprovalDoesNotPublishOrRecordReview() {
        assertEquals(409, assertThrows(ResponseStatusException.class, () -> controller.verify(jwt("platform-admin"), id)).getStatusCode().value());
        verify(jdbc).update(anyString(), eq(id));
        verifyNoMoreInteractions(jdbc);
    }

    @Test void approvalPublishesAndRecordsReviewer() {
        when(jdbc.update(anyString(), eq(id))).thenReturn(1);
        controller.verify(jwt("platform-admin"), id);
        verify(jdbc).update(contains("INSERT INTO provider_marketplace_listings"), eq(id));
        verify(jdbc).update(contains("INSERT INTO provider_verification_reviews"), eq(id), eq(reviewer), eq("verified"), isNull());
    }

    @Test void rejectionRequiresReason() {
        assertThrows(ResponseStatusException.class, () -> controller.reject(jwt("platform-admin"), id, Map.of("reason", "  ")));
        assertThrows(ResponseStatusException.class, () -> controller.reject(jwt("platform-admin"), id, Map.of("reason", "x".repeat(1001))));
        verifyNoInteractions(jdbc);
    }

    @Test void rejectionUnlistsAndRecordsReason() {
        when(jdbc.update(anyString(), eq(id))).thenReturn(1);
        controller.reject(jwt("platform-admin"), id, Map.of("reason", " Incorrect registration "));
        verify(jdbc).update(contains("UPDATE provider_marketplace_listings"), eq(id));
        verify(jdbc).update(contains("INSERT INTO provider_verification_reviews"), eq(id), eq(reviewer), eq("rejected"), eq("Incorrect registration"));
    }
}
