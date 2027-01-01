package org.helixis.saml.registry;

import java.net.URI;
import java.sql.Timestamp;
import java.util.List;
import java.util.Optional;

import javax.sql.DataSource;

import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * PostgreSQL implementation of the durable SAML protocol state store.
 * Each operation binds tenant RLS context on the transaction-bound connection.
 */
@Repository
public final class JdbcSamlProtocolStateStore implements SamlProtocolStateStore {

    private final JdbcTemplate jdbc;
    private final TransactionTemplate transactions;

    public JdbcSamlProtocolStateStore(
            @Qualifier("samlProtocolStateDataSource") DataSource dataSource,
            @Qualifier("samlProtocolStateTransactionTemplate") TransactionTemplate transactions) {
        this.jdbc = new JdbcTemplate(dataSource);
        this.transactions = transactions;
    }

    @Override
    public void createTransaction(SamlAuthenticationTransaction transaction) {
        transactions.executeWithoutResult(status -> {
            setTenant(transaction.tenantId());
            int inserted = jdbc.update("""
                    INSERT INTO public.helixis_saml_authentication_transactions (
                      state_digest,tenant_id,provider_id,provider_version,request_id,
                      sp_entity_id,acs_url,browser_correlation_digest,created_at,expires_at
                    )
                    SELECT ?,?,?,?,?,?,?,?,?,?
                    WHERE EXISTS (
                      SELECT 1 FROM public.helixis_saml_provider_registrations p
                      WHERE p.tenant_id=? AND p.provider_id=? AND p.version=? AND p.status='ENABLED'
                    )
                    """,
                    transaction.stateDigest(), transaction.tenantId(), transaction.providerId(),
                    transaction.providerVersion(), transaction.requestId(), transaction.spEntityId(),
                    transaction.acsUrl().toString(), transaction.browserCorrelationDigest(),
                    Timestamp.from(transaction.createdAt()), Timestamp.from(transaction.expiresAt()),
                    transaction.tenantId(), transaction.providerId(), transaction.providerVersion());
            if (inserted != 1) {
                throw new IllegalStateException("SAML provider is no longer enabled at the requested version");
            }
        });
    }

    @Override
    public Optional<SamlAuthenticationTransaction> findOutstandingTransaction(
            String tenantId,
            String providerId,
            long providerVersion,
            String stateDigest,
            String browserCorrelationDigest) {
        requireTenant(tenantId);
        requireProvider(providerId);
        SamlAuthenticationTransaction.requireDigest(stateDigest, "stateDigest");
        SamlAuthenticationTransaction.requireDigest(browserCorrelationDigest, "browserCorrelationDigest");
        if (providerVersion < 1) {
            throw new IllegalArgumentException("providerVersion must be positive");
        }
        return Optional.ofNullable(transactions.execute(status -> {
            setTenant(tenantId);
            List<SamlAuthenticationTransaction> matches = jdbc.query("""
                    SELECT state_digest,tenant_id,provider_id,provider_version,request_id,
                           sp_entity_id,acs_url,browser_correlation_digest,created_at,expires_at
                    FROM public.helixis_saml_authentication_transactions
                    WHERE state_digest=? AND tenant_id=? AND provider_id=?
                      AND provider_version=? AND browser_correlation_digest=?
                      AND expires_at > clock_timestamp()
                      AND EXISTS (
                        SELECT 1 FROM public.helixis_saml_provider_registrations p
                        WHERE p.tenant_id=? AND p.provider_id=? AND p.version=?
                          AND p.status='ENABLED'
                      )
                    """, (rs, rowNum) -> new SamlAuthenticationTransaction(
                            rs.getString("state_digest"),
                            rs.getString("tenant_id"),
                            rs.getString("provider_id"),
                            rs.getLong("provider_version"),
                            rs.getString("request_id"),
                            rs.getString("sp_entity_id"),
                            URI.create(rs.getString("acs_url")),
                            rs.getString("browser_correlation_digest"),
                            rs.getTimestamp("created_at").toInstant(),
                            rs.getTimestamp("expires_at").toInstant()),
                    stateDigest, tenantId, providerId, providerVersion, browserCorrelationDigest,
                    tenantId, providerId, providerVersion);
            return matches.isEmpty() ? null : matches.getFirst();
        }));
    }

    @Override
    public Optional<SamlAuthenticationTransaction> consumeValidatedResponse(
            String tenantId,
            String providerId,
            long providerVersion,
            String stateDigest,
            String browserCorrelationDigest,
            String responseIdDigest,
            String assertionIdDigest) {
        requireTenant(tenantId);
        requireProvider(providerId);
        SamlAuthenticationTransaction.requireDigest(stateDigest, "stateDigest");
        SamlAuthenticationTransaction.requireDigest(browserCorrelationDigest, "browserCorrelationDigest");
        SamlAuthenticationTransaction.requireDigest(responseIdDigest, "responseIdDigest");
        SamlAuthenticationTransaction.requireDigest(assertionIdDigest, "assertionIdDigest");
        if (providerVersion < 1) {
            throw new IllegalArgumentException("providerVersion must be positive");
        }

        return Optional.ofNullable(transactions.execute(status -> {
            setTenant(tenantId);
            List<SamlAuthenticationTransaction> consumed = jdbc.query("""
                    DELETE FROM public.helixis_saml_authentication_transactions
                    WHERE state_digest=? AND tenant_id=? AND provider_id=?
                      AND provider_version=? AND browser_correlation_digest=?
                      AND expires_at > clock_timestamp()
                      AND EXISTS (
                        SELECT 1 FROM public.helixis_saml_provider_registrations p
                        WHERE p.tenant_id=? AND p.provider_id=? AND p.version=?
                          AND p.status='ENABLED'
                      )
                    RETURNING state_digest,tenant_id,provider_id,provider_version,request_id,
                              sp_entity_id,acs_url,browser_correlation_digest,created_at,expires_at
                    """, (rs, rowNum) -> new SamlAuthenticationTransaction(
                            rs.getString("state_digest"),
                            rs.getString("tenant_id"),
                            rs.getString("provider_id"),
                            rs.getLong("provider_version"),
                            rs.getString("request_id"),
                            rs.getString("sp_entity_id"),
                            URI.create(rs.getString("acs_url")),
                            rs.getString("browser_correlation_digest"),
                            rs.getTimestamp("created_at").toInstant(),
                            rs.getTimestamp("expires_at").toInstant()),
                    stateDigest, tenantId, providerId, providerVersion, browserCorrelationDigest,
                    tenantId, providerId, providerVersion);
            if (consumed.isEmpty()) {
                return null;
            }

            // The inserts and DELETE share this transaction. Any duplicate replay
            // identifier aborts the transaction and restores the deleted request.
            insertReplayIdentifier(tenantId, providerId, providerVersion, "RESPONSE", responseIdDigest);
            insertReplayIdentifier(tenantId, providerId, providerVersion, "ASSERTION", assertionIdDigest);
            return consumed.getFirst();
        }));
    }

    @Override
    public void createHandoff(SamlEncryptedIdentityHandoff handoff) {
        transactions.executeWithoutResult(status -> {
            setTenant(handoff.tenantId());
            int inserted = jdbc.update("""
                    INSERT INTO public.helixis_saml_identity_handoffs (
                      handoff_code_digest,tenant_id,provider_id,provider_version,authn_request_id,
                      sp_entity_id,acs_url,browser_correlation_digest,encryption_key_id,
                      wrapped_data_key,encryption_nonce,encryption_auth_tag,encrypted_identity,
                      created_at,expires_at
                    )
                    SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?
                    WHERE EXISTS (
                      SELECT 1 FROM public.helixis_saml_provider_registrations p
                      WHERE p.tenant_id=? AND p.provider_id=? AND p.version=? AND p.status='ENABLED'
                    )
                    """,
                    handoff.handoffCodeDigest(), handoff.tenantId(), handoff.providerId(),
                    handoff.providerVersion(), handoff.authnRequestId(), handoff.spEntityId(),
                    handoff.acsUrl().toString(), handoff.browserCorrelationDigest(),
                    handoff.encryptionKeyId(), handoff.wrappedDataKey(), handoff.encryptionNonce(),
                    handoff.authenticationTag(), handoff.encryptedIdentity(),
                    Timestamp.from(handoff.createdAt()), Timestamp.from(handoff.expiresAt()),
                    handoff.tenantId(), handoff.providerId(), handoff.providerVersion());
            if (inserted != 1) {
                throw new IllegalStateException("SAML provider is no longer enabled at the requested version");
            }
        });
    }

    @Override
    public Optional<SamlEncryptedIdentityHandoff> consumeHandoff(
            String tenantId,
            String providerId,
            long providerVersion,
            String handoffCodeDigest,
            String browserCorrelationDigest) {
        requireTenant(tenantId);
        requireProvider(providerId);
        SamlAuthenticationTransaction.requireDigest(handoffCodeDigest, "handoffCodeDigest");
        SamlAuthenticationTransaction.requireDigest(browserCorrelationDigest, "browserCorrelationDigest");
        if (providerVersion < 1) {
            throw new IllegalArgumentException("providerVersion must be positive");
        }

        return Optional.ofNullable(transactions.execute(status -> {
            setTenant(tenantId);
            // Serialize concurrent consumes for this digest across all service instances.
            // Hash collisions only cause harmless extra lock contention.
            jdbc.query("SELECT pg_advisory_xact_lock(hashtextextended(?, 0))",
                    rs -> { while (rs.next()) { /* acquire transaction-scoped lock */ } return null; },
                    handoffCodeDigest);
            List<SamlEncryptedIdentityHandoff> matches = jdbc.query("""
                    SELECT handoff_code_digest,tenant_id,provider_id,provider_version,authn_request_id,
                           sp_entity_id,acs_url,browser_correlation_digest,encryption_key_id,
                           wrapped_data_key,encryption_nonce,encryption_auth_tag,encrypted_identity,
                           created_at,expires_at
                    FROM public.helixis_saml_identity_handoffs h
                    WHERE handoff_code_digest=? AND tenant_id=? AND provider_id=?
                      AND provider_version=? AND expires_at > clock_timestamp()
                      AND EXISTS (
                        SELECT 1 FROM public.helixis_saml_provider_registrations p
                        WHERE p.tenant_id=? AND p.provider_id=? AND p.version=?
                          AND p.status='ENABLED'
                      )
                    """, (rs, rowNum) -> new SamlEncryptedIdentityHandoff(
                            rs.getString("handoff_code_digest"),
                            rs.getString("tenant_id"),
                            rs.getString("provider_id"),
                            rs.getLong("provider_version"),
                            rs.getString("authn_request_id"),
                            rs.getString("sp_entity_id"),
                            URI.create(rs.getString("acs_url")),
                            rs.getString("browser_correlation_digest"),
                            rs.getString("encryption_key_id"),
                            rs.getBytes("wrapped_data_key"),
                            rs.getBytes("encryption_nonce"),
                            rs.getBytes("encryption_auth_tag"),
                            rs.getBytes("encrypted_identity"),
                            rs.getTimestamp("created_at").toInstant(),
                            rs.getTimestamp("expires_at").toInstant()),
                    handoffCodeDigest, tenantId, providerId, providerVersion,
                    tenantId, providerId, providerVersion);
            if (matches.isEmpty()) {
                return null;
            }

            SamlEncryptedIdentityHandoff stored = matches.getFirst();
            byte[] expected = browserCorrelationDigest.getBytes(java.nio.charset.StandardCharsets.US_ASCII);
            byte[] actual = stored.browserCorrelationDigest()
                    .getBytes(java.nio.charset.StandardCharsets.US_ASCII);
            if (!java.security.MessageDigest.isEqual(actual, expected)) {
                return null;
            }

            int deleted = jdbc.update("""
                    DELETE FROM public.helixis_saml_identity_handoffs
                    WHERE handoff_code_digest=? AND tenant_id=? AND provider_id=?
                      AND provider_version=? AND expires_at > clock_timestamp()
                      AND EXISTS (
                        SELECT 1 FROM public.helixis_saml_provider_registrations p
                        WHERE p.tenant_id=? AND p.provider_id=? AND p.version=?
                          AND p.status='ENABLED'
                      )
                    """,
                    handoffCodeDigest, tenantId, providerId, providerVersion,
                    tenantId, providerId, providerVersion);
            return deleted == 1 ? stored : null;
        }));
    }

    private void insertReplayIdentifier(
            String tenantId, String providerId, long version,
            String type, String digest) {
        int inserted = jdbc.update("""
                INSERT INTO public.helixis_saml_replay_identifiers (
                  tenant_id,provider_id,provider_version,identifier_type,
                  identifier_digest,created_at,expires_at
                ) VALUES (?,?,?,?,?,statement_timestamp(),statement_timestamp()+INTERVAL '48 hours')
                ON CONFLICT (identifier_type,identifier_digest) DO NOTHING
                """, tenantId, providerId, version, type, digest);
        if (inserted != 1) {
            throw new IllegalStateException("SAML replay identifier has already been consumed");
        }
    }

    private void setTenant(String tenantId) {
        jdbc.queryForObject("SELECT set_config('helixis.tenant_id', ?, true)",
                String.class, tenantId);
    }

    private static void requireTenant(String tenantId) {
        SamlAuthenticationTransaction.requireText(tenantId, "tenantId", 128);
    }

    private static void requireProvider(String providerId) {
        SamlAuthenticationTransaction.requireText(providerId, "providerId", 64);
        if (!providerId.matches("[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?")) {
            throw new IllegalArgumentException("providerId has an invalid format");
        }
    }
}
