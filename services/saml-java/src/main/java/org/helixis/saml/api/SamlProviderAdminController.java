package org.helixis.saml.api;

import java.net.URI;
import java.time.Instant;
import java.util.List;
import java.util.Set;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

import org.helixis.saml.registry.SamlProviderAdminActor;
import org.helixis.saml.registry.SamlProviderAdministration;
import org.helixis.saml.registry.SamlProviderConfiguration;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.autoconfigure.condition.ConditionalOnBean;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/internal/v1/saml/admin")
@ConditionalOnProperty(prefix = "helixis.saml.admin-api", name = "enabled", havingValue = "true")
@ConditionalOnBean(SamlProviderAdministration.class)
public final class SamlProviderAdminController {

    private final SamlProviderAdministration administration;
    private final JdbcTemplate jdbc;
    private final TransactionTemplate transactions;

    public SamlProviderAdminController(
            SamlProviderAdministration administration,
            @Qualifier("samlAdminDataSource") javax.sql.DataSource dataSource,
            @Qualifier("samlAdminTransactionTemplate") TransactionTemplate transactions) {
        this.administration = administration;
        this.jdbc = new JdbcTemplate(dataSource);
        this.transactions = transactions;
    }

    @GetMapping("/providers")
    public ResponseEntity<List<ProviderView>> listProviders(@RequestParam String tenantId) {
        requireTenantId(tenantId);
        List<ProviderView> providers = transactions.execute(status -> {
            jdbc.queryForObject("SELECT set_config('helixis.tenant_id', ?, true)",
                    String.class, tenantId);
            return jdbc.query("""
                    SELECT tenant_id,provider_id,display_name,status,version,
                           idp_entity_id,idp_sso_url,idp_sso_binding,sp_entity_id,acs_url,
                           allow_assertion_signature,allow_response_signature,authn_requests_signed,
                           allowed_name_id_formats,max_authentication_age_seconds,updated_at
                    FROM public.helixis_saml_provider_registrations
                    WHERE tenant_id=? ORDER BY provider_id
                    """, (rs, row) -> new ProviderView(
                    rs.getString("tenant_id"), rs.getString("provider_id"),
                    rs.getString("display_name"), rs.getString("status"), rs.getLong("version"),
                    rs.getString("idp_entity_id"), URI.create(rs.getString("idp_sso_url")),
                    rs.getString("idp_sso_binding"), rs.getString("sp_entity_id"),
                    URI.create(rs.getString("acs_url")), rs.getBoolean("allow_assertion_signature"),
                    rs.getBoolean("allow_response_signature"), rs.getBoolean("authn_requests_signed"),
                    Set.copyOf(java.util.Arrays.asList((String[]) rs.getArray("allowed_name_id_formats").getArray())),
                    rs.getInt("max_authentication_age_seconds"), rs.getTimestamp("updated_at").toInstant()),
                    tenantId);
        });
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(providers);
    }

    @GetMapping("/providers/{providerId}/certificates")
    public ResponseEntity<List<CertificateView>> listCertificates(
            @RequestParam String tenantId, @PathVariable String providerId) {
        requireTenantId(tenantId);
        requireProviderId(providerId);
        List<CertificateView> certificates = transactions.execute(status -> {
            jdbc.queryForObject("SELECT set_config('helixis.tenant_id', ?, true)",
                    String.class, tenantId);
            return jdbc.query("""
                    SELECT certificate_id,sha256_fingerprint,not_before,not_after,status,created_at
                    FROM public.helixis_saml_provider_signing_certificates
                    WHERE tenant_id=? AND provider_id=?
                    ORDER BY created_at DESC,certificate_id
                    """, (rs, row) -> new CertificateView(
                    rs.getString("certificate_id"), rs.getString("sha256_fingerprint"),
                    rs.getTimestamp("not_before").toInstant(), rs.getTimestamp("not_after").toInstant(),
                    rs.getString("status"), rs.getTimestamp("created_at").toInstant()),
                    tenantId, providerId);
        });
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(certificates);
    }

    @GetMapping("/providers/{providerId}/events")
    public ResponseEntity<List<EventView>> listEvents(
            @RequestParam String tenantId, @PathVariable String providerId) {
        requireTenantId(tenantId);
        requireProviderId(providerId);
        List<EventView> events = transactions.execute(status -> {
            jdbc.queryForObject("SELECT set_config('helixis.tenant_id', ?, true)",
                    String.class, tenantId);
            return jdbc.query("""
                    SELECT event_id,provider_id,provider_version,event_type,actor_issuer,
                           actor_subject,occurred_at,rationale
                    FROM public.helixis_saml_provider_registration_events
                    WHERE tenant_id=? AND provider_id=?
                    ORDER BY occurred_at DESC,event_id DESC LIMIT 200
                    """, (rs, row) -> new EventView(
                    rs.getObject("event_id", java.util.UUID.class).toString(),
                    rs.getString("provider_id"), rs.getLong("provider_version"),
                    rs.getString("event_type"), rs.getString("actor_issuer"),
                    rs.getString("actor_subject"), rs.getTimestamp("occurred_at").toInstant(),
                    rs.getString("rationale")), tenantId, providerId);
        });
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(events);
    }

    @PostMapping("/providers")
    public ResponseEntity<SamlProviderAdministration.ProviderAdminResult> register(
            @Valid @RequestBody AdminRequest<RegistrationRequest> request) {
        SamlProviderAdminActor actor = actor(request.actor());
        RegistrationRequest draft = request.payload();
        var result = administration.register(actor, draft.providerId(), draft.toDraft());
        return ResponseEntity.status(HttpStatus.CREATED)
                .cacheControl(CacheControl.noStore()).body(result);
    }

    @PostMapping("/providers/{providerId}/configuration")
    public ResponseEntity<SamlProviderAdministration.ProviderAdminResult> update(
            @PathVariable String providerId,
            @Valid @RequestBody AdminRequest<VersionedRegistrationRequest> request) {
        requireProviderId(providerId);
        var result = administration.updateConfiguration(
                actor(request.actor()), providerId, request.payload().expectedVersion(),
                request.payload().draft().toDraft());
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(result);
    }

    @PostMapping("/providers/{providerId}/enable-request")
    public ResponseEntity<SamlProviderAdministration.ProviderAdminResult> requestEnable(
            @PathVariable String providerId,
            @Valid @RequestBody AdminRequest<VersionRequest> request) {
        requireProviderId(providerId);
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(administration.requestEnable(actor(request.actor()), providerId,
                        request.payload().expectedVersion()));
    }

    @PostMapping("/providers/{providerId}/enable-approval")
    public ResponseEntity<SamlProviderAdministration.ProviderAdminResult> approveEnable(
            @PathVariable String providerId,
            @Valid @RequestBody AdminRequest<VersionRequest> request) {
        requireProviderId(providerId);
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(administration.approveEnable(actor(request.actor()), providerId,
                        request.payload().expectedVersion()));
    }

    @PostMapping("/providers/{providerId}/disable")
    public ResponseEntity<SamlProviderAdministration.ProviderAdminResult> disable(
            @PathVariable String providerId,
            @Valid @RequestBody AdminRequest<VersionRequest> request) {
        requireProviderId(providerId);
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(administration.disable(actor(request.actor()), providerId,
                        request.payload().expectedVersion()));
    }

    @PostMapping("/providers/{providerId}/certificates")
    public ResponseEntity<Void> addCertificate(
            @PathVariable String providerId,
            @Valid @RequestBody AdminRequest<CertificateRequest> request) {
        requireProviderId(providerId);
        administration.addSigningCertificate(actor(request.actor()), providerId,
                new SamlProviderAdministration.CertificateMaterial(
                        request.payload().certificateId(), request.payload().certificatePem(),
                        request.payload().expectedSha256Fingerprint()));
        return ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build();
    }

    @PostMapping("/providers/{providerId}/certificates/{certificateId}/retire")
    public ResponseEntity<Void> retireCertificate(
            @PathVariable String providerId, @PathVariable String certificateId,
            @Valid @RequestBody AdminRequest<EmptyRequest> request) {
        requireProviderId(providerId);
        administration.retireSigningCertificate(actor(request.actor()), providerId, certificateId);
        return ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build();
    }

    @PostMapping("/providers/{providerId}/certificates/{certificateId}/revoke")
    public ResponseEntity<Void> revokeCertificate(
            @PathVariable String providerId, @PathVariable String certificateId,
            @Valid @RequestBody AdminRequest<EmptyRequest> request) {
        requireProviderId(providerId);
        administration.revokeSigningCertificate(actor(request.actor()), providerId, certificateId);
        return ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build();
    }

    @ExceptionHandler(IllegalArgumentException.class)
    ResponseEntity<ErrorResponse> invalid(IllegalArgumentException exception) {
        return ResponseEntity.badRequest().cacheControl(CacheControl.noStore())
                .body(new ErrorResponse("INPUT_INVALID"));
    }

    @ExceptionHandler(IllegalStateException.class)
    ResponseEntity<ErrorResponse> conflict(IllegalStateException exception) {
        return ResponseEntity.status(HttpStatus.CONFLICT).cacheControl(CacheControl.noStore())
                .body(new ErrorResponse("ADMIN_OPERATION_CONFLICT"));
    }

    private static SamlProviderAdminActor actor(ActorRequest actor) {
        return new SamlProviderAdminActor(actor.tenantId(), actor.membershipId(),
                actor.issuer(), actor.subject(), actor.mfaAuthenticatedAt(),
                actor.mfaMethod(), actor.rationale());
    }

    private static void requireTenantId(String value) {
        if (value == null || !value.matches("[A-Za-z0-9][A-Za-z0-9._-]{0,127}")) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        }
    }

    private static void requireProviderId(String value) {
        if (value == null || !value.matches("[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?")) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        }
    }

    public record AdminRequest<T>(@NotNull @Valid ActorRequest actor, @NotNull @Valid T payload) { }
    public record ActorRequest(
            @NotBlank @Size(max = 128) String tenantId,
            @NotBlank @Size(max = 128) String membershipId,
            @NotBlank @Size(max = 512) String issuer,
            @NotBlank @Size(max = 512) String subject,
            @NotNull Instant mfaAuthenticatedAt,
            @NotNull SamlProviderAdminActor.MfaMethod mfaMethod,
            @NotBlank @Size(min = 10, max = 2000) String rationale) { }
    public record VersionRequest(@jakarta.validation.constraints.Positive long expectedVersion) { }
    public record VersionedRegistrationRequest(
            @jakarta.validation.constraints.Positive long expectedVersion,
            @NotNull RegistrationRequest draft) { }
    public record RegistrationRequest(
            @NotBlank @Pattern(regexp = "[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?") String providerId,
            @NotBlank @Size(max = 120) String displayName,
            @NotBlank @Size(max = 512) String idpEntityId,
            @NotNull URI idpSsoUrl,
            @NotNull SamlProviderConfiguration.Binding idpSsoBinding,
            @NotBlank @Size(max = 2048) String spEntityId,
            @NotNull URI assertionConsumerServiceUrl,
            boolean allowAssertionSignature,
            boolean allowResponseSignature,
            boolean authnRequestsSigned,
            @NotNull Set<String> allowedNameIdFormats,
            @jakarta.validation.constraints.Min(60) @jakarta.validation.constraints.Max(3600)
            int maxAuthenticationAgeSeconds) {
        SamlProviderAdministration.RegistrationDraft toDraft() {
            return new SamlProviderAdministration.RegistrationDraft(
                    displayName, idpEntityId, idpSsoUrl, idpSsoBinding, spEntityId,
                    assertionConsumerServiceUrl, allowAssertionSignature, allowResponseSignature,
                    authnRequestsSigned, allowedNameIdFormats, maxAuthenticationAgeSeconds);
        }
    }
    public record CertificateRequest(
            @NotBlank @Size(max = 128) String certificateId,
            @NotBlank @Size(min = 100, max = 32768) String certificatePem,
            @NotBlank @Pattern(regexp = "[a-f0-9]{64}") String expectedSha256Fingerprint) { }
    public record EmptyRequest(@NotBlank @Pattern(regexp = "CONFIRM") String confirmation) { }
    public record ProviderView(
            String tenantId, String providerId, String displayName, String status, long version,
            String idpEntityId, URI idpSsoUrl, String idpSsoBinding, String spEntityId, URI acsUrl,
            boolean allowAssertionSignature, boolean allowResponseSignature, boolean authnRequestsSigned,
            Set<String> allowedNameIdFormats, int maxAuthenticationAgeSeconds, Instant updatedAt) { }
    public record CertificateView(
            String certificateId, String sha256Fingerprint, Instant notBefore,
            Instant notAfter, String status, Instant createdAt) { }
    public record EventView(
            String eventId, String providerId, long providerVersion, String eventType,
            String actorIssuer, String actorSubject, Instant occurredAt, String rationale) { }
    public record ErrorResponse(String error) { }
}
