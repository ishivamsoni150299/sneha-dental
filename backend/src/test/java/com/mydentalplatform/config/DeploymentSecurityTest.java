package com.mydentalplatform.config;

import com.mydentalplatform.admin.PlatformAdminController;
import com.mydentalplatform.auth.UserRole;
import com.mydentalplatform.lead.LeadController;
import com.mydentalplatform.review.ReviewController;
import com.mydentalplatform.video.VideoConsultationController;
import com.mydentalplatform.video.VideoConsultationService;
import com.mydentalplatform.video.VideoRoomClient;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockServletContext;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.support.TestPropertySourceUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.support.AnnotationConfigWebApplicationContext;
import org.springframework.web.servlet.config.annotation.EnableWebMvc;
import tools.jackson.databind.ObjectMapper;

import static org.mockito.Mockito.mock;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.head;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class DeploymentSecurityTest {
    private AnnotationConfigWebApplicationContext context;
    private MockMvc mvc;

    @BeforeEach
    void setup() {
        context = new AnnotationConfigWebApplicationContext();
        context.setServletContext(new MockServletContext());
        TestPropertySourceUtils.addInlinedPropertiesToEnvironment(context,
            "platform.auth.secret=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
            "platform.auth.issuer=http://localhost:8080");
        context.register(TestConfig.class, SecurityConfig.class, SpaRoutingConfig.class,
            PlatformAdminController.class, LeadController.class, ReviewController.class, VideoConsultationController.class,
            com.mydentalplatform.agent.AgentController.class);
        context.refresh();
        org.mockito.Mockito.when(context.getBean(JdbcTemplate.class).queryForObject(org.mockito.ArgumentMatchers.contains("select exists"), org.mockito.ArgumentMatchers.eq(Boolean.class), org.mockito.ArgumentMatchers.any(Object[].class))).thenReturn(true);
        mvc = MockMvcBuilders.webAppContextSetup(context).apply(springSecurity()).build();
    }

    @AfterEach
    void close() { context.close(); }

    @org.junit.jupiter.api.Test
    void agentDraftEditsRequireALiveVerifiedSession() throws Exception {
        String path = "/api/agent/drafts/" + java.util.UUID.randomUUID();
        mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put(path)
            .contentType("application/json").content("{}"))
            .andExpect(status().isUnauthorized());
        org.mockito.Mockito.when(context.getBean(JdbcTemplate.class).queryForObject(org.mockito.ArgumentMatchers.contains("select exists"),
            org.mockito.ArgumentMatchers.eq(Boolean.class), org.mockito.ArgumentMatchers.any(Object[].class))).thenReturn(false);
        mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put(path)
            .with(jwt().jwt(token -> token.subject("7cdfacdd-1d6f-4e1d-b7d9-6c59c75428b0")
                .claim("sid", "7cdfacdd-1d6f-4e1d-b7d9-6c59c75428b1").claim("role", "incomplete-signup")))
            .contentType("application/json").content("{}"))
            .andExpect(status().isUnauthorized());
        org.mockito.Mockito.verifyNoInteractions(context.getBean(com.mydentalplatform.agent.AgentActions.class),
            context.getBean(com.mydentalplatform.agent.OpenAiAgentClient.class));
    }

    @org.junit.jupiter.api.Test
    void videoHostRequiresClinicRoleAndUsesJwtClinicScope() throws Exception {
        var appointment = java.util.UUID.randomUUID();
        var clinic = java.util.UUID.randomUUID();
        String route = "/api/clinics/current/appointments/" + appointment + "/video/join";
        mvc.perform(post(route)).andExpect(status().isUnauthorized());
        mvc.perform(post(route).with(jwt().jwt(token -> token.subject("7cdfacdd-1d6f-4e1d-b7d9-6c59c75428b0").claim("sid", "7cdfacdd-1d6f-4e1d-b7d9-6c59c75428b1").claim("role", "patient").claim("clinic_id", clinic.toString()))))
            .andExpect(status().isForbidden());
        mvc.perform(post(route).with(jwt().jwt(token -> token.subject("7cdfacdd-1d6f-4e1d-b7d9-6c59c75428b0").claim("sid", "7cdfacdd-1d6f-4e1d-b7d9-6c59c75428b1").claim("role", "clinic-admin").claim("clinic_id", clinic.toString()))))
            .andExpect(status().isOk()).andExpect(header().string("Cache-Control", "no-store"));
        org.mockito.Mockito.verify(context.getBean(VideoConsultationService.class)).join(org.mockito.Mockito.eq(appointment), org.mockito.Mockito.eq(clinic), org.mockito.Mockito.isNull(), org.mockito.Mockito.isNull(), org.mockito.Mockito.argThat(j -> clinic.toString().equals(j.getClaimAsString("clinic_id"))));
    }

    @org.junit.jupiter.api.Test
    void videoPatientCannotOmitAccessCredentials() throws Exception {
        mvc.perform(post("/api/public/appointments/" + java.util.UUID.randomUUID() + "/video/join")
            .contentType("application/json").content("{}"))
            .andExpect(status().isBadRequest());
        org.mockito.Mockito.verifyNoInteractions(context.getBean(VideoConsultationService.class));
    }

    @ParameterizedTest
    @ValueSource(strings = {"/mili", "/book", "/workspace", "/appointments", "/platform/login", "/coming-soon", "/admin/login", "/business/clinic/dashboard"})
    void browserDeepLinksLoadAngularWithoutAnAuthorizationHeader(String route) throws Exception {
        mvc.perform(get(route)).andExpect(status().isOk()).andExpect(forwardedUrl("/index.html"));
        mvc.perform(head(route)).andExpect(status().isOk()).andExpect(forwardedUrl("/index.html"));
    }

    @ParameterizedTest
    @ValueSource(strings = {"/api/admin/clinics", "/api/patient/account/session", "/api/providers/me", "/actuator/env"})
    void headRequestsCannotBypassApiAuthentication(String route) throws Exception {
        mvc.perform(head(route).accept("text/html")).andExpect(status().isUnauthorized());
    }

    @ParameterizedTest
    @ValueSource(strings = {"/api/admin/clinics", "/api/admin/leads", "/api/admin/reviews/moderation"})
    void platformRoleIssuedByLoginCanAccessAdminApis(String route) throws Exception {
        mvc.perform(get(route).with(jwt().jwt(token -> token.subject("7cdfacdd-1d6f-4e1d-b7d9-6c59c75428b0").claim("sid", "7cdfacdd-1d6f-4e1d-b7d9-6c59c75428b1").claim("role", UserRole.PLATFORM_ADMIN.claimValue()))))
            .andExpect(status().isOk());
    }

    @ParameterizedTest
    @ValueSource(strings = {"/api/admin/clinics", "/api/admin/leads", "/api/admin/reviews/moderation"})
    void clinicUsersCannotAccessPlatformAdminApis(String route) throws Exception {
        mvc.perform(get(route).with(jwt().jwt(token -> token.subject("7cdfacdd-1d6f-4e1d-b7d9-6c59c75428b0").claim("sid", "7cdfacdd-1d6f-4e1d-b7d9-6c59c75428b1").claim("role", UserRole.CLINIC_ADMIN.claimValue()))))
            .andExpect(status().isForbidden());
        mvc.perform(get(route)).andExpect(status().isUnauthorized());
    }

    @org.junit.jupiter.api.Test
    void renderGeneratedRawJwtSecretStartsSecurityConfiguration() {
        AnnotationConfigWebApplicationContext rawSecretContext = new AnnotationConfigWebApplicationContext();
        rawSecretContext.setServletContext(new MockServletContext());
        TestPropertySourceUtils.addInlinedPropertiesToEnvironment(rawSecretContext,
            "platform.auth.secret=render-generated-secret-with-more-than-32-characters",
            "platform.auth.issuer=https://example.onrender.com");
        rawSecretContext.register(TestConfig.class, SecurityConfig.class, SpaRoutingConfig.class);
        try {
            rawSecretContext.refresh();
        } finally {
            rawSecretContext.close();
        }
    }

    @Configuration
    @EnableWebSecurity
    @EnableWebMvc
    static class TestConfig {
        @Bean com.mydentalplatform.auth.TestPhoneOtp testPhoneOtp() {
            return new com.mydentalplatform.auth.TestPhoneOtp(false, "1970-01-01T00:00:00Z");
        }
        @Bean JdbcTemplate jdbcTemplate() { return mock(JdbcTemplate.class); }
        @Bean com.mydentalplatform.agent.AgentActions agentActions() { return mock(com.mydentalplatform.agent.AgentActions.class); }
        @Bean com.mydentalplatform.agent.OpenAiAgentClient openAiAgentClient() { return mock(com.mydentalplatform.agent.OpenAiAgentClient.class); }
        @Bean com.mydentalplatform.billing.BillingService billingService() { return mock(com.mydentalplatform.billing.BillingService.class); }
        @Bean ObjectMapper objectMapper() { return new ObjectMapper(); }
        @Bean VideoConsultationService videoConsultationService() { return mock(VideoConsultationService.class); }
        @Bean VideoRoomClient dailyVideoClient() { return mock(VideoRoomClient.class); }
    }
}
