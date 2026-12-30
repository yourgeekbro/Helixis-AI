"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  buildOidcProviderCallbackUri,
  isValidOidcProviderSecretReference,
  parseMaxAuthenticationAgeSeconds,
  parseOidcProviderScopes,
} from "../../lib/domain/identity/oidc-provider-onboarding";

type ProviderStatus = "DISABLED" | "PENDING_APPROVAL" | "ENABLED";
type ClientAuthentication = "client_secret_basic" | "client_secret_post" | "none";
type SigningAlgorithm = "RS256" | "PS256" | "ES256" | "EdDSA";
type ProviderConfiguration = {
  issuerUrl: string;
  clientId: string;
  redirectUri: string;
  scopes: string[];
  allowedSigningAlgorithms: SigningAlgorithm[];
  maxAuthenticationAgeSeconds: number;
};
type Provider = {
  tenantId: string;
  providerId: string;
  displayName: string;
  status: ProviderStatus;
  version: number;
  configuration: ProviderConfiguration;
  clientAuthentication: ClientAuthentication;
  hasClientSecretReference: boolean;
  updatedAt: string;
};
type ProviderMetadataValidation = {
  providerId: string;
  providerVersion: number;
  checkedAt: string;
  ok: boolean;
  issues: string[];
  warnings: string[];
};
type ProviderEvent = {
  eventId: string;
  providerId: string;
  providerVersion: number;
  eventType: string;
  actorIssuer: string;
  actorSubject: string;
  occurredAt: string;
  rationale: string;
};
type ProviderPayload = {
  providerId: string;
  displayName: string;
  configuration: ProviderConfiguration;
  clientAuthentication: ClientAuthentication;
  clientSecretReference?: string;
};
type Draft = {
  providerId: string;
  displayName: string;
  issuerUrl: string;
  clientId: string;
  scopes: string;
  signingAlgorithm: SigningAlgorithm;
  maxAuthenticationAgeSeconds: string;
  clientAuthentication: ClientAuthentication;
  clientSecretReference: string;
};
const EMPTY_DRAFT: Draft = {
  providerId: "",
  displayName: "",
  issuerUrl: "",
  clientId: "",
  scopes: "openid, profile, email",
  signingAlgorithm: "RS256",
  maxAuthenticationAgeSeconds: "900",
  clientAuthentication: "client_secret_basic",
  clientSecretReference: "",
};
const STATUS_LABEL: Record<ProviderStatus, string> = {
  DISABLED: "Disabled",
  PENDING_APPROVAL: "Awaiting approval",
  ENABLED: "Enabled",
};

async function readApi<T>(response: Response): Promise<T> {
  let body: unknown;
  try { body = await response.json(); } catch { body = null; }
  if (!response.ok) {
    const code = body && typeof body === "object" && "error" in body
      ? String((body as { error: unknown }).error) : "HTTP_" + response.status;
    throw new Error(code);
  }
  return body as T;
}
function errorText(code: string): string {
  const labels: Record<string, string> = {
    AUTHENTICATION_REQUIRED: "Your personal sign-in session has expired. Sign in again.",
    AUTHENTICATION_UNAVAILABLE: "Authentication could not be verified. Try again later.",
    ACTOR_MEMBERSHIP_INACTIVE: "Your organization membership is no longer active.",
    ORGANIZATION_INACTIVE: "This organization is not active, so provider administration is unavailable.",
    PERMISSION_DENIED: "Your organization role does not grant identity-provider administration.",
    RECENT_MFA_REQUIRED: "A fresh multi-factor authentication check is required before this action.",
    INPUT_INVALID: "The provider details are incomplete or do not meet the OIDC configuration rules.",
    NOT_FOUND: "The provider could not be found. Refresh the provider list.",
    VERSION_CONFLICT: "This provider changed in another session. Refresh before trying again.",
    SELF_APPROVAL_DENIED: "The person who requested enablement cannot approve it. A different authorized administrator must approve.",
    INVALID_TRANSITION: "That action is not available for the provider's current status.",
    NO_CHANGE: "No configuration changes were detected.",
    PROVIDER_VALIDATION_UNAVAILABLE: "The provider metadata check could not complete. Verify the stored provider configuration, server-side secret reference and outbound HTTPS access.",
    PROVIDER_ID_INVALID: "Use a lowercase provider ID with letters, numbers and hyphens.",
    SECRET_REFERENCE_REQUIRED: "Enter an environment-secret reference for confidential client authentication.",
    SECRET_REFERENCE_INVALID: "Use a reference such as env:HELIXIS_OIDC_PROVIDER_SECRET_HOSPITAL_ENTRA. Do not enter a secret value.",
    CALLBACK_URI_UNAVAILABLE: "The application callback URL could not be generated for this site.",
    SCOPES_INVALID: "Enter at least the openid scope and separate scopes with commas.",
    AUTHENTICATION_AGE_INVALID: "Maximum authentication age must be between 60 and 86400 seconds.",
    ISSUER_URL_INVALID: "Enter a valid HTTPS issuer URL supplied by the identity-provider administrator.",
    CLIENT_ID_REQUIRED: "Enter the client ID registered with the identity provider.",
  };
  return labels[code] ?? "The request could not be completed. Refresh the provider list and try again.";
}

function validationIssueText(code: string): string {
  const labels: Record<string, string> = {
    DISCOVERY_UNAVAILABLE: "The issuer discovery document could not be loaded. Check the issuer URL, DNS, TLS and outbound access.",
    ISSUER_MISMATCH: "The discovery document issuer does not exactly match the registered issuer URL.",
    AUTHORIZATION_ENDPOINT_INVALID: "The authorization endpoint is missing or is not a safe HTTPS URL.",
    TOKEN_ENDPOINT_INVALID: "The token endpoint is missing or is not a safe HTTPS URL.",
    JWKS_URI_INVALID: "The signing-key endpoint is missing or is not a safe HTTPS URL.",
    AUTHORIZATION_CODE_FLOW_UNSUPPORTED: "The provider does not advertise the Authorization Code response type.",
    AUTHORIZATION_CODE_GRANT_UNSUPPORTED: "The provider explicitly does not advertise the Authorization Code grant.",
    PKCE_S256_UNSUPPORTED: "The provider advertises PKCE methods but does not include S256.",
    ID_TOKEN_SIGNING_ALGORITHM_UNSUPPORTED: "The provider does not advertise an ID-token signing algorithm allowed by Helixis.",
    TOKEN_ENDPOINT_AUTH_METHOD_UNSUPPORTED: "The provider does not advertise the configured token-endpoint client-authentication method.",
  };
  return labels[code] ?? "The provider metadata check reported " + code + ".";
}

function dateLabel(value: string): string {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? new Date(parsed).toLocaleString() : "Not recorded";
}
function identityLabel(issuer: string, subject: string): string {
  let host = issuer;
  try { host = new URL(issuer).host; } catch { /* retain the issuer identifier */ }
  const shortSubject = subject.length > 30 ? subject.slice(0, 12) + "…" + subject.slice(-8) : subject;
  return shortSubject + " · " + host;
}
function payloadFromDraft(
  draft: Draft, redirectUri: string, allowExistingSecretReference = false,
): ProviderPayload {
  const scopes = parseOidcProviderScopes(draft.scopes);
  const maxAge = parseMaxAuthenticationAgeSeconds(draft.maxAuthenticationAgeSeconds);
  if (!redirectUri) throw new Error("CALLBACK_URI_UNAVAILABLE");
  if (!scopes.includes("openid") || scopes.length === 0 || scopes.length > 20 ||
      scopes.some((scope) => !scope || scope.length > 128 || /\\s/.test(scope))) {
    throw new Error("SCOPES_INVALID");
  }
  if (maxAge === null) throw new Error("AUTHENTICATION_AGE_INVALID");
  let issuer: URL;
  try { issuer = new URL(draft.issuerUrl.trim()); } catch { throw new Error("ISSUER_URL_INVALID"); }
  if (issuer.protocol !== "https:" || issuer.username || issuer.password || issuer.search || issuer.hash) {
    throw new Error("ISSUER_URL_INVALID");
  }
  if (!draft.clientId.trim()) throw new Error("CLIENT_ID_REQUIRED");
  const clientSecretReference = draft.clientSecretReference.trim();
  if (draft.clientAuthentication !== "none" && clientSecretReference &&
      !isValidOidcProviderSecretReference(clientSecretReference)) {
    throw new Error("SECRET_REFERENCE_INVALID");
  }
  if (draft.clientAuthentication !== "none" && !clientSecretReference && !allowExistingSecretReference) {
    throw new Error("SECRET_REFERENCE_REQUIRED");
  }
  return {
    providerId: draft.providerId.trim(),
    displayName: draft.displayName.trim(),
    configuration: {
      issuerUrl: draft.issuerUrl.trim(),
      clientId: draft.clientId.trim(),
      redirectUri,
      scopes,
      allowedSigningAlgorithms: [draft.signingAlgorithm],
      maxAuthenticationAgeSeconds: maxAge,
    },
    clientAuthentication: draft.clientAuthentication,
    ...(clientSecretReference ? { clientSecretReference } : {}),
  };
}

export function OidcProviderAdminPanel({ tenantId }: { tenantId: string }) {
  const basePath = useMemo(
    () => "/api/organizations/" + encodeURIComponent(tenantId) + "/identity-providers",
    [tenantId],
  );
  const [appOrigin, setAppOrigin] = useState("");
  const [providers, setProviders] = useState<Provider[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");
  const [busyId, setBusyId] = useState("");
  const [rationale, setRationale] = useState("");
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [editingProviderId, setEditingProviderId] = useState("");
  const [showRegistration, setShowRegistration] = useState(false);
  const [selectedHistoryId, setSelectedHistoryId] = useState("");
  const [history, setHistory] = useState<ProviderEvent[]>([]);
  const [historyError, setHistoryError] = useState("");
  const [historyLoading, setHistoryLoading] = useState(false);
  const [recentMfaRequired, setRecentMfaRequired] = useState(false);
  const [providerValidations, setProviderValidations] = useState<Record<string, ProviderMetadataValidation>>({});

  useEffect(() => {
    setAppOrigin(window.location.origin);
  }, []);

  const loadProviders = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      const response = await fetch(basePath, { cache: "no-store" });
      const body = await readApi<{ data: Provider[] }>(response);
      setProviders(Array.isArray(body.data) ? body.data : []);
    } catch (error) {
      setLoadError(errorText(error instanceof Error ? error.message : "LOAD_FAILED"));
    } finally {
      setLoading(false);
    }
  }, [basePath]);

  useEffect(() => { void loadProviders(); }, [loadProviders]);

  const callbackUri = useMemo(() => {
    const providerId = draft.providerId.trim();
    return appOrigin && providerId
      ? buildOidcProviderCallbackUri(appOrigin, tenantId, providerId) ?? ""
      : "";
  }, [appOrigin, tenantId, draft.providerId]);

  const currentEditor = providers.find((provider) => provider.providerId === editingProviderId);
  const enabledProviders = providers.filter((provider) => provider.status === "ENABLED");

  function resetEditor() {
    setEditingProviderId("");
    setDraft(EMPTY_DRAFT);
    setShowRegistration(false);
  }
  function beginEdit(provider: Provider) {
    setEditingProviderId(provider.providerId);
    setShowRegistration(true);
    setDraft({
      providerId: provider.providerId,
      displayName: provider.displayName,
      issuerUrl: provider.configuration.issuerUrl,
      clientId: provider.configuration.clientId,
      scopes: provider.configuration.scopes.join(", "),
      signingAlgorithm: provider.configuration.allowedSigningAlgorithms[0] ?? "RS256",
      maxAuthenticationAgeSeconds: String(provider.configuration.maxAuthenticationAgeSeconds),
      clientAuthentication: provider.clientAuthentication,
      // The secret reference is write-only. Blank means preserve the existing reference.
      clientSecretReference: "",
    });
    setActionError("");
    setNotice("");
    setSelectedHistoryId("");
    setHistory([]);
  }

  function handleMfaError(code: string) {
    if (code === "RECENT_MFA_REQUIRED") setRecentMfaRequired(true);
  }

  async function registerProvider(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setActionError("");
    setNotice("");
    if (rationale.trim().length < 10) {
      setActionError("Provide a short rationale of at least 10 characters before registering the provider.");
      return;
    }
    setBusyId("register");
    try {
      const provider = payloadFromDraft(draft, callbackUri);
      const response = await fetch(basePath, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider, rationale: rationale.trim() }),
      });
      await readApi<{ data: { provider: Provider } }>(response);
      setNotice("Provider registered in DISABLED state. It cannot be used for sign-in until a separate enablement request is approved.");
      resetEditor();
      setRationale("");
      setRecentMfaRequired(false);
      await loadProviders();
    } catch (error) {
      const code = error instanceof Error ? error.message : "REGISTER_FAILED";
      handleMfaError(code);
      setActionError(errorText(code));
    } finally {
      setBusyId("");
    }
  }

  async function updateProvider(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const provider = currentEditor;
    if (!provider) return;
    setActionError("");
    setNotice("");
    if (rationale.trim().length < 10) {
      setActionError("Provide a short rationale of at least 10 characters before saving the configuration.");
      return;
    }
    setBusyId(provider.providerId);
    try {
      const payload = payloadFromDraft(
        draft, callbackUri,
        provider.hasClientSecretReference && draft.clientAuthentication !== "none",
      );
      const response = await fetch(basePath + "/" + encodeURIComponent(provider.providerId), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update",
          expectedVersion: provider.version,
          rationale: rationale.trim(),
          provider: payload,
        }),
      });
      await readApi<{ data: { status: string; provider: Provider } }>(response);
      setNotice("Provider configuration updated. The provider is DISABLED and must complete the separate approval process again.");
      resetEditor();
      setRationale("");
      setRecentMfaRequired(false);
      await loadProviders();
    } catch (error) {
      const code = error instanceof Error ? error.message : "UPDATE_FAILED";
      handleMfaError(code);
      setActionError(errorText(code));
    } finally {
      setBusyId("");
    }
  }

  async function runProviderAction(provider: Provider, action: "request-enable" | "approve-enable" | "disable") {
    setActionError("");
    setNotice("");
    if (rationale.trim().length < 10) {
      setActionError("Provide a rationale of at least 10 characters before changing provider status.");
      return;
    }
    if (action === "disable" &&
        !window.confirm("Disable this identity provider now? New sign-in attempts using it will be rejected.")) return;
    setBusyId(provider.providerId);
    try {
      const response = await fetch(basePath + "/" + encodeURIComponent(provider.providerId), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          expectedVersion: provider.version,
          rationale: rationale.trim(),
        }),
      });
      await readApi<{ data: { status: string; provider: Provider } }>(response);
      const successText = action === "request-enable"
        ? "Enablement requested. A different authorized administrator must approve this exact provider version."
        : action === "approve-enable"
          ? "Provider enabled. Its approved configuration can now be used for organization sign-in."
          : "Provider disabled. New sign-in attempts using it will be rejected.";
      setNotice(successText);
      setRationale("");
      setRecentMfaRequired(false);
      await loadProviders();
    } catch (error) {
      const code = error instanceof Error ? error.message : "PROVIDER_ACTION_FAILED";
      handleMfaError(code);
      setActionError(errorText(code));
    } finally {
      setBusyId("");
    }
  }


  async function validateProvider(provider: Provider) {
    setActionError("");
    setNotice("");
    setBusyId("validate:" + provider.providerId);
    try {
      const response = await fetch(
        basePath + "/" + encodeURIComponent(provider.providerId) + "/validate",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ expectedVersion: provider.version }),
        },
      );
      const body = await readApi<{ data: ProviderMetadataValidation }>(response);
      setProviderValidations((current) => ({ ...current, [provider.providerId]: body.data }));
      setNotice(body.data.ok
        ? "OIDC discovery metadata checks passed for provider version " + body.data.providerVersion + ". Client credentials and a complete user sign-in were not tested."
        : "OIDC metadata validation found " + body.data.issues.length + " issue(s). The provider status was not changed.");
      setRecentMfaRequired(false);
    } catch (error) {
      const code = error instanceof Error ? error.message : "PROVIDER_VALIDATION_UNAVAILABLE";
      handleMfaError(code);
      setActionError(errorText(code));
    } finally {
      setBusyId("");
    }
  }

  async function loadHistory(providerId: string) {
    setSelectedHistoryId(providerId);
    setHistory([]);
    setHistoryError("");
    setHistoryLoading(true);
    try {
      const response = await fetch(basePath + "?historyFor=" + encodeURIComponent(providerId), { cache: "no-store" });
      const body = await readApi<{ data: ProviderEvent[] }>(response);
      setHistory(Array.isArray(body.data) ? body.data : []);
    } catch (error) {
      const code = error instanceof Error ? error.message : "HISTORY_FAILED";
      handleMfaError(code);
      setHistoryError(errorText(code));
    } finally {
      setHistoryLoading(false);
    }
  }

  const editorSubmit = editingProviderId ? updateProvider : registerProvider;

  return <div className="oidc-admin">
    <div className="org-section-heading">
      <div>
        <span className="org-section-kicker">IDENTITY FEDERATION</span>
        <h2>Organization identity providers</h2>
        <p>Configure the organization’s OIDC sign-in providers. Provider records are tenant-scoped; enabling one requires a second authorized administrator.</p>
      </div>
      <div className="oidc-admin-heading-actions">
        <button className="org-secondary-button" type="button" onClick={() => void loadProviders()} disabled={loading}>Refresh providers</button>
        <button className="org-primary-button" type="button" onClick={() => {
          setEditingProviderId("");
          setDraft(EMPTY_DRAFT);
          setShowRegistration((current) => !current);
          setActionError("");
          setNotice("");
        }}>{showRegistration && !editingProviderId ? "Close setup" : "Add provider"}</button>
      </div>
    </div>

    <div className="oidc-admin-explainer">
      <strong>Before you begin</strong>
      <span>Register the exact Helixis callback URL with your identity provider, configure its issuer and client ID, and add the matching secret reference to the server environment. Use Check OIDC metadata to inspect discovery compatibility before requesting enablement. This check does not exchange tokens or prove that the client credential works.</span>
    </div>

    {recentMfaRequired && <section className="oidc-mfa-notice" role="alert">
      <div>
        <strong>Fresh multi-factor authentication required</strong>
        <p>Provider changes, metadata checks and audit history require an MFA assertion from your identity provider within the last ten minutes. Open an enabled provider in a new tab, complete sign-in, then return here and refresh. The session must contain an MFA method accepted by the server.</p>
      </div>
      <div className="oidc-mfa-links">
        <Link href="/sign-in" target="_blank" rel="noopener noreferrer">Use the configured sign-in provider</Link>
        {enabledProviders.map((provider) => <Link
          key={provider.providerId}
          href={"/api/auth/oidc/start/" + encodeURIComponent(tenantId) + "/" + encodeURIComponent(provider.providerId)}
          target="_blank"
          rel="noopener noreferrer"
        >Sign in with {provider.displayName}</Link>)}
      </div>
    </section>}

    {loadError && <div className="org-alert org-alert-error" role="alert">{loadError}</div>}
    {actionError && <div className="org-alert org-alert-error" role="alert">{actionError}</div>}
    {notice && <div className="org-alert org-alert-success" role="status">{notice}</div>}

    {showRegistration && <section className="org-panel org-invite-panel oidc-provider-form-panel">
      <div className="org-panel-heading">
        <div>
          <span className="org-section-kicker">{editingProviderId ? "CONFIGURATION CHANGE" : "CONTROLLED ONBOARDING"}</span>
          <h3>{editingProviderId ? "Update provider configuration" : "Register an OIDC provider"}</h3>
        </div>
        <span className="org-step-label">{editingProviderId ? "Versioned update" : "Starts disabled"}</span>
      </div>
      <form className="oidc-provider-form" onSubmit={editorSubmit}>
        <label className="org-field">
          <span>Provider ID</span>
          <input
            value={draft.providerId}
            onChange={(event) => setDraft((current) => ({ ...current, providerId: event.target.value.toLowerCase() }))}
            required
            minLength={1}
            maxLength={64}
            pattern="[a-z0-9]([a-z0-9-]{0,62}[a-z0-9])?"
            disabled={!!editingProviderId}
            placeholder="hospital-entra"
            autoComplete="off"
          />
          <small>Lowercase letters, numbers and hyphens. This ID is permanent after registration.</small>
        </label>
        <label className="org-field">
          <span>Display name</span>
          <input value={draft.displayName} onChange={(event) => setDraft((current) => ({ ...current, displayName: event.target.value }))} required maxLength={120} placeholder="Hospital Entra ID" />
        </label>
        <label className="org-field">
          <span>OIDC issuer URL</span>
          <input type="url" value={draft.issuerUrl} onChange={(event) => setDraft((current) => ({ ...current, issuerUrl: event.target.value.trim() }))} required placeholder="https://login.example.org/tenant/v2.0" maxLength={2048} />
          <small>Use the exact HTTPS issuer value provided by the identity-provider administrator.</small>
        </label>
        <label className="org-field">
          <span>Client ID</span>
          <input value={draft.clientId} onChange={(event) => setDraft((current) => ({ ...current, clientId: event.target.value }))} required maxLength={512} placeholder="helixis-organization-login" autoComplete="off" />
        </label>
        <label className="org-field oidc-callback-field">
          <span>Helixis callback URI</span>
          <input value={callbackUri || (appOrigin ? "Enter a valid provider ID to generate the callback URI" : "Loading application origin…")} readOnly />
          <small>Register this exact URL as an allowed redirect URI in the identity provider.</small>
        </label>
        <label className="org-field">
          <span>OIDC scopes</span>
          <input value={draft.scopes} onChange={(event) => setDraft((current) => ({ ...current, scopes: event.target.value }))} required maxLength={256} />
          <small>Comma-separated. The openid scope is mandatory.</small>
        </label>
        <label className="org-field">
          <span>ID-token signing algorithm</span>
          <select value={draft.signingAlgorithm} onChange={(event) => setDraft((current) => ({ ...current, signingAlgorithm: event.target.value as SigningAlgorithm }))}>
            <option value="RS256">RS256</option>
            <option value="PS256">PS256</option>
            <option value="ES256">ES256</option>
            <option value="EdDSA">EdDSA</option>
          </select>
        </label>
        <label className="org-field">
          <span>Maximum authentication age (seconds)</span>
          <input type="number" min={60} max={86400} step={1} value={draft.maxAuthenticationAgeSeconds} onChange={(event) => setDraft((current) => ({ ...current, maxAuthenticationAgeSeconds: event.target.value }))} required />
          <small>OIDC auth_time must fall within this configured window.</small>
        </label>
        <label className="org-field">
          <span>Client authentication method</span>
          <select value={draft.clientAuthentication} onChange={(event) => setDraft((current) => ({ ...current, clientAuthentication: event.target.value as ClientAuthentication, clientSecretReference: event.target.value === "none" ? "" : current.clientSecretReference }))}>
            <option value="client_secret_basic">Client secret basic</option>
            <option value="client_secret_post">Client secret post</option>
            <option value="none">Public client (PKCE)</option>
          </select>
        </label>
        {draft.clientAuthentication !== "none" && <label className="org-field oidc-secret-field">
          <span>Environment-secret reference</span>
          <input
            value={draft.clientSecretReference}
            onChange={(event) => setDraft((current) => ({ ...current, clientSecretReference: event.target.value.trim() }))}
            maxLength={133}
            required={!editingProviderId || !currentEditor?.hasClientSecretReference}
            placeholder="env:HELIXIS_OIDC_PROVIDER_SECRET_HOSPITAL_ENTRA"
            autoComplete="off"
          />
          <small>{editingProviderId && currentEditor?.hasClientSecretReference
            ? "Leave blank to preserve the existing reference. Enter a new reference only when rotating it."
            : "The referenced value must be present in the Helixis server environment. Never paste the secret value here."}</small>
        </label>}
        <label className="org-field oidc-rationale-field">
          <span>Administrative rationale</span>
          <textarea value={rationale} onChange={(event) => setRationale(event.target.value)} rows={3} minLength={10} maxLength={2000} required placeholder="Explain why this provider is being registered or changed." />
        </label>
        <div className="org-invite-submit">
          <button type="submit" className="org-primary-button" disabled={!!busyId || !callbackUri || rationale.trim().length < 10}>
            {busyId === "register" ? "Registering…" : editingProviderId ? "Save configuration" : "Register disabled provider"}
          </button>
          <button type="button" className="org-secondary-button" onClick={resetEditor} disabled={!!busyId}>Cancel</button>
          <span>{editingProviderId ? "Saving increments the provider version and returns it to DISABLED." : "Registration does not activate sign-in."}</span>
        </div>
      </form>
    </section>}

    <section className="org-panel org-list-panel oidc-provider-list">
      <div className="org-panel-heading">
        <div><span className="org-section-kicker">TENANT-SCOPED REGISTRY</span><h3>Registered providers <span className="org-count">{providers.length}</span></h3></div>
      </div>
      {loading ? <div className="org-loading"><span className="org-spinner" /> Loading provider inventory…</div> :
        providers.length ? <div className="oidc-provider-rows">
          {providers.map((provider) => <article className="oidc-provider-row" key={provider.providerId}>
            <div className="oidc-provider-main">
              <div className="oidc-provider-title">
                <strong>{provider.displayName}</strong>
                <span className={"org-status-pill " + (provider.status === "ENABLED" ? "status-active" : provider.status === "PENDING_APPROVAL" ? "status-pending" : "status-revoked")}>{STATUS_LABEL[provider.status]}</span>
              </div>
              <small>{provider.providerId} · Version {provider.version} · Updated {dateLabel(provider.updatedAt)}</small>
              <small>Issuer: {provider.configuration.issuerUrl}</small>
              <small>Client ID: {provider.configuration.clientId}</small>
              <small>Redirect: {provider.configuration.redirectUri}</small>
              <div className="oidc-provider-meta">
                <span>{provider.clientAuthentication.replaceAll("_", " ")}</span>
                <span>{provider.hasClientSecretReference ? "Secret reference configured" : "No secret reference"}</span>
                <span>Scopes: {provider.configuration.scopes.join(", ")}</span>
                <span>Signing: {provider.configuration.allowedSigningAlgorithms.join(", ")}</span>
              </div>
            </div>
            <div className="oidc-provider-actions">
              <button type="button" className="org-secondary-button" onClick={() => beginEdit(provider)} disabled={!!busyId}>Edit</button>
              <button type="button" className="org-secondary-button" onClick={() => void validateProvider(provider)} disabled={!!busyId}>{busyId === "validate:" + provider.providerId ? "Checking…" : "Check OIDC metadata"}</button>
              {provider.status === "DISABLED" && <button type="button" className="org-primary-button" disabled={!!busyId} onClick={() => void runProviderAction(provider, "request-enable")}>Request enablement</button>}
              {provider.status === "PENDING_APPROVAL" && <button type="button" className="org-primary-button" disabled={!!busyId} onClick={() => void runProviderAction(provider, "approve-enable")}>Approve enablement</button>}
              {provider.status !== "DISABLED" && <button type="button" className="org-danger-link" disabled={!!busyId} onClick={() => void runProviderAction(provider, "disable")}>Disable provider</button>}
              <button type="button" className="org-secondary-button" disabled={historyLoading} onClick={() => void loadHistory(provider.providerId)}>Audit history</button>
            </div>
            <div className="oidc-provider-footnote">
              {provider.status === "PENDING_APPROVAL"
                ? "Approval must be completed by a different authorized identity, not the requester."
                : provider.status === "ENABLED"
                  ? "This provider can be used for organization sign-in. It does not grant membership or clinical access."
                  : "Disabled providers cannot be used for sign-in. Configuration changes require a new approval cycle."}
            </div>
            {providerValidations[provider.providerId] && <div className="oidc-provider-footnote" role="status">
              <strong>{providerValidations[provider.providerId].providerVersion === provider.version
                ? providerValidations[provider.providerId].ok ? "OIDC metadata compatible" : "OIDC metadata needs attention"
                : "Previous metadata check · v" + providerValidations[provider.providerId].providerVersion + " (current v" + provider.version + ")"}</strong>
              <small>Checked {dateLabel(providerValidations[provider.providerId].checkedAt)}. This is a discovery-only check; it does not test the client secret, token exchange or an end-user sign-in.</small>
              {providerValidations[provider.providerId].issues.map((issue) => <small key={issue}>Issue: {validationIssueText(issue)}</small>)}
              {providerValidations[provider.providerId].warnings.map((warning) => <small key={warning}>Review: {warning === "PKCE_S256_NOT_ADVERTISED"
                ? "The discovery document omits its PKCE S256 capability field. Helixis still sends S256; confirm this capability with the provider administrator."
                : warning}</small>)}
            </div>}
          </article>)}
        </div> : <div className="org-empty-state">No OIDC providers have been registered for this organization. Add one to begin the controlled onboarding process.</div>}
    </section>

    {selectedHistoryId && <section className="org-panel org-list-panel oidc-history-panel">
      <div className="org-panel-heading">
        <div><span className="org-section-kicker">APPEND-ONLY PROVIDER EVENTS</span><h3>Audit history · {selectedHistoryId}</h3></div>
        <button type="button" className="org-secondary-button" onClick={() => setSelectedHistoryId("")}>Close history</button>
      </div>
      {historyError && <div className="org-alert org-alert-error" role="alert">{historyError}</div>}
      {historyLoading ? <div className="org-loading"><span className="org-spinner" /> Loading provider history…</div> :
        history.length ? <div className="org-event-list">
          {history.map((event) => <article className="org-event-row" key={event.eventId}>
            <div className="org-event-mark" />
            <div className="org-event-main">
              <strong>{event.eventType.replaceAll("_", " ")} · v{event.providerVersion}</strong>
              <small>Actor: {identityLabel(event.actorIssuer, event.actorSubject)}</small>
              <small>{event.rationale}</small>
            </div>
            <time dateTime={event.occurredAt}>{dateLabel(event.occurredAt)}</time>
          </article>)}
        </div> : !historyError && <div className="org-empty-state">No provider administration events have been recorded.</div>}
    </section>}

    <p className="org-audit-note">The registry stores provider metadata and environment-secret references only. Client-secret values are never displayed or returned. Provider activation is an identity sign-in control only; it does not create organization membership, facility scope, roles or clinical permissions.</p>
  </div>;
}
