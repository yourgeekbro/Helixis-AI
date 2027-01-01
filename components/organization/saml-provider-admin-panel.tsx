"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";

type Status = "DISABLED" | "PENDING_APPROVAL" | "ENABLED";
type Provider = {
  tenantId: string;
  providerId: string;
  displayName: string;
  status: Status;
  version: number;
  idpEntityId: string;
  idpSsoUrl: string;
  idpSsoBinding: string;
  spEntityId: string;
  acsUrl: string;
  allowAssertionSignature: boolean;
  allowResponseSignature: boolean;
  authnRequestsSigned: boolean;
  allowedNameIdFormats: string[];
  maxAuthenticationAgeSeconds: number;
  updatedAt: string;
};
type Certificate = {
  certificateId: string;
  sha256Fingerprint: string;
  notBefore: string;
  notAfter: string;
  status: "TRUSTED" | "RETIRING" | "REVOKED";
  createdAt: string;
};
type Event = {
  eventId: string;
  providerId: string;
  providerVersion: number;
  eventType: string;
  actorIssuer: string;
  actorSubject: string;
  occurredAt: string;
  rationale: string;
};
type Draft = {
  providerId: string;
  displayName: string;
  idpEntityId: string;
  idpSsoUrl: string;
  spEntityId: string;
  acsUrl: string;
  allowAssertionSignature: boolean;
  allowResponseSignature: boolean;
  authnRequestsSigned: boolean;
  nameIdFormat: string;
  maxAuthenticationAgeSeconds: string;
};
const EMPTY: Draft = {
  providerId: "", displayName: "", idpEntityId: "", idpSsoUrl: "",
  spEntityId: "", acsUrl: "", allowAssertionSignature: true,
  allowResponseSignature: true, authnRequestsSigned: true,
  nameIdFormat: "urn:oasis:names:tc:SAML:1.1:nameid-format:unspecified",
  maxAuthenticationAgeSeconds: "300",
};

async function api<T>(response: Response): Promise<T> {
  let body: unknown;
  try { body = await response.json(); } catch { body = null; }
  if (!response.ok) {
    const code = body && typeof body === "object" && "error" in body
      ? String((body as { error: unknown }).error) : "REQUEST_FAILED";
    throw new Error(code);
  }
  return body as T;
}
function label(code: string): string {
  const labels: Record<string, string> = {
    AUTHENTICATION_REQUIRED: "Your Helixis session has expired. Sign in again.",
    RECENT_MFA_REQUIRED: "Complete a fresh MFA challenge before administering identity providers.",
    PERMISSION_DENIED: "Your active organization membership does not grant identity-provider administration.",
    SAML_ADMIN_SERVICE_UNAVAILABLE: "The private SAML administration service is unavailable or its mTLS credentials are not configured.",
    ADMIN_OPERATION_CONFLICT: "The provider changed or its current lifecycle state does not permit this action. Refresh and retry.",
    VERSION_CONFLICT: "This provider changed in another session. Refresh the inventory.",
    SELF_APPROVAL_DENIED: "The enablement requester cannot approve the same request.",
    INPUT_INVALID: "One or more fields are invalid. Check the provider details and certificate.",
    ORIGIN_INVALID: "The request origin could not be verified. Reload the page and retry.",
  };
  return labels[code] ?? "The administration request could not be completed. Refresh and retry.";
}
function dateLabel(value: string): string {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? new Date(parsed).toLocaleString() : "Not recorded";
}

export function SamlProviderAdminPanel({ tenantId }: { tenantId: string }) {
  const base = useMemo(
    () => "/api/organizations/" + encodeURIComponent(tenantId) + "/saml-providers",
    [tenantId],
  );
  const [providers, setProviders] = useState<Provider[]>([]);
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [editingId, setEditingId] = useState("");
  const [showEditor, setShowEditor] = useState(false);
  const [rationale, setRationale] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [detailsId, setDetailsId] = useState("");
  const [certificates, setCertificates] = useState<Certificate[]>([]);
  const [events, setEvents] = useState<Event[]>([]);
  const [certificateId, setCertificateId] = useState("");
  const [certificatePem, setCertificatePem] = useState("");
  const [fingerprint, setFingerprint] = useState("");
  const detailsProvider = providers.find((provider) => provider.providerId === detailsId);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const result = await api<{ data: Provider[] }>(await fetch(base, { cache: "no-store" }));
      setProviders(Array.isArray(result.data) ? result.data : []);
    } catch (cause) {
      setError(label(cause instanceof Error ? cause.message : "LOAD_FAILED"));
    } finally { setLoading(false); }
  }, [base]);

  useEffect(() => { void load(); }, [load]);

  function beginEdit(provider: Provider) {
    setEditingId(provider.providerId);
    setShowEditor(true);
    setDraft({
      providerId: provider.providerId,
      displayName: provider.displayName,
      idpEntityId: provider.idpEntityId,
      idpSsoUrl: provider.idpSsoUrl,
      spEntityId: provider.spEntityId,
      acsUrl: provider.acsUrl,
      allowAssertionSignature: provider.allowAssertionSignature,
      allowResponseSignature: provider.allowResponseSignature,
      authnRequestsSigned: provider.authnRequestsSigned,
      nameIdFormat: provider.allowedNameIdFormats[0] ?? EMPTY.nameIdFormat,
      maxAuthenticationAgeSeconds: String(provider.maxAuthenticationAgeSeconds),
    });
    setNotice("");
    setError("");
  }

  function validateDraft(): Record<string, unknown> {
    const age = Number(draft.maxAuthenticationAgeSeconds);
    if (!draft.providerId.match(/^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/) ||
        !draft.displayName.trim() || !draft.idpEntityId.trim() ||
        !draft.spEntityId.trim() || !draft.allowAssertionSignature && !draft.allowResponseSignature ||
        !Number.isInteger(age) || age < 60 || age > 3600) throw new Error("INPUT_INVALID");
    for (const value of [draft.idpSsoUrl, draft.acsUrl]) {
      const parsed = new URL(value);
      if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.hash) {
        throw new Error("INPUT_INVALID");
      }
    }
    return {
      providerId: draft.providerId.trim(),
      displayName: draft.displayName.trim(),
      idpEntityId: draft.idpEntityId.trim(),
      idpSsoUrl: draft.idpSsoUrl.trim(),
      idpSsoBinding: "HTTP-Redirect",
      spEntityId: draft.spEntityId.trim(),
      assertionConsumerServiceUrl: draft.acsUrl.trim(),
      allowAssertionSignature: draft.allowAssertionSignature,
      allowResponseSignature: draft.allowResponseSignature,
      authnRequestsSigned: draft.authnRequestsSigned,
      allowedNameIdFormats: [draft.nameIdFormat],
      maxAuthenticationAgeSeconds: age,
    };
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(""); setNotice("");
    if (rationale.trim().length < 10) { setError("Provide an administrative rationale of at least 10 characters."); return; }
    setBusy(editingId || "register");
    try {
      const provider = validateDraft();
      const response = editingId
        ? await fetch(base + "/" + encodeURIComponent(editingId), {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              action: "update", expectedVersion: providers.find((item) => item.providerId === editingId)?.version,
              rationale: rationale.trim(), draft: provider,
            }),
          })
        : await fetch(base, {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ provider, rationale: rationale.trim() }),
          });
      await api(response);
      setNotice(editingId
        ? "Configuration updated. The provider is disabled and requires a new enablement request and separate approval."
        : "Provider registered disabled. Add its trusted IdP signing certificate before requesting enablement.");
      setDraft(EMPTY); setEditingId(""); setShowEditor(false); setRationale("");
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? label(cause.message) : label("SAVE_FAILED"));
    } finally { setBusy(""); }
  }

  async function action(provider: Provider, actionName: "request-enable" | "approve-enable" | "disable") {
    setError(""); setNotice("");
    if (rationale.trim().length < 10) { setError("Provide an administrative rationale of at least 10 characters."); return; }
    if (actionName === "disable" && !window.confirm("Disable this SAML identity provider?")) return;
    setBusy(provider.providerId);
    try {
      await api(await fetch(base + "/" + encodeURIComponent(provider.providerId), {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: actionName, expectedVersion: provider.version, rationale: rationale.trim() }),
      }));
      setNotice("Provider lifecycle action completed.");
      setRationale("");
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? label(cause.message) : label("ACTION_FAILED"));
    } finally { setBusy(""); }
  }

  async function loadDetails(provider: Provider) {
    setDetailsId(provider.providerId);
    setCertificates([]); setEvents([]); setError("");
    try {
      const result = await api<{ events: Event[]; certificates: Certificate[] }>(
        await fetch(base + "/" + encodeURIComponent(provider.providerId), { cache: "no-store" }),
      );
      setEvents(Array.isArray(result.events.data) ? result.events.data : []);
      setCertificates(Array.isArray(result.certificates.data) ? result.certificates.data : []);
    } catch (cause) {
      setError(cause instanceof Error ? label(cause.message) : label("DETAILS_FAILED"));
    }
  }

  async function addCertificate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!detailsId || rationale.trim().length < 10) { setError("Select a provider and provide a rationale of at least 10 characters."); return; }
    setBusy("certificate"); setError(""); setNotice("");
    try {
      await api(await fetch(base + "/" + encodeURIComponent(detailsId) + "/certificates", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          certificateId: certificateId.trim(), certificatePem: certificatePem.trim(),
          expectedSha256Fingerprint: fingerprint.trim().toLowerCase(), rationale: rationale.trim(),
        }),
      }));
      setCertificateId(""); setCertificatePem(""); setFingerprint(""); setRationale("");
      setNotice("Certificate added to the disabled provider's trusted certificate set.");
      const provider = providers.find((item) => item.providerId === detailsId);
      if (provider) await loadDetails(provider);
    } catch (cause) {
      setError(cause instanceof Error ? label(cause.message) : label("CERTIFICATE_FAILED"));
    } finally { setBusy(""); }
  }

  async function certificateAction(certificate: Certificate, actionName: "retire" | "revoke") {
    if (!detailsId || rationale.trim().length < 10) { setError("Provide an administrative rationale of at least 10 characters."); return; }
    if (!window.confirm(actionName === "revoke"
      ? "Revoke this certificate permanently? This cannot be undone."
      : "Mark this certificate as retiring?")) return;
    setBusy(certificate.certificateId); setError(""); setNotice("");
    try {
      await api(await fetch(base + "/" + encodeURIComponent(detailsId) + "/certificates/" +
        encodeURIComponent(certificate.certificateId), {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: actionName, confirmation: "CONFIRM", rationale: rationale.trim() }),
        }));
      setRationale("");
      const provider = providers.find((item) => item.providerId === detailsId);
      if (provider) await loadDetails(provider);
      setNotice("Certificate status updated.");
    } catch (cause) {
      setError(cause instanceof Error ? label(cause.message) : label("CERTIFICATE_FAILED"));
    } finally { setBusy(""); }
  }

  return <section className="org-panel org-list-panel">
    <div className="org-section-heading">
      <div><span className="org-section-kicker">SAML 2.0 FEDERATION</span>
        <h2>Institution identity providers</h2>
        <p>Manage tenant-owned SAML registrations, pinned IdP certificates and two-person enablement. SAML identity never grants organization or clinical access.</p>
      </div>
      <button className="org-secondary-button" type="button" onClick={() => void load()}>Refresh</button>
    </div>

    {error && <p role="alert" className="org-inline-error">{error}</p>}
    {notice && <p role="status" className="org-inline-success">{notice}</p>}

    <div className="org-panel-heading"><div><span className="org-section-kicker">PROVIDER REGISTRY</span>
      <h3>Registered providers <span className="org-count">{providers.length}</span></h3></div>
      <button className="org-primary-button" type="button" onClick={() => {
        setEditingId(""); setDraft(EMPTY); setError(""); setNotice("");
      }}>New SAML provider</button>
    </div>

    {loading ? <div className="org-empty-state">Loading provider registrations…</div> :
      providers.length ? <div className="org-event-list">{providers.map((provider) =>
        <article className="org-event-row" key={provider.providerId}>
          <div className="org-event-mark" />
          <div className="org-event-main">
            <strong>{provider.displayName}</strong>
            <small>{provider.providerId} · {provider.status} · version {provider.version}</small>
            <small>IdP: {provider.idpEntityId}</small>
            <small>SSO: {provider.idpSsoUrl}</small>
          </div>
          <div className="org-row-actions">
            <button type="button" onClick={() => beginEdit(provider)}>Edit</button>
            <button type="button" onClick={() => void loadDetails(provider)}>Certificates &amp; history</button>
            {provider.status === "DISABLED" && <button type="button" disabled={busy === provider.providerId} onClick={() => void action(provider, "request-enable")}>Request enable</button>}
            {provider.status === "PENDING_APPROVAL" && <button type="button" disabled={busy === provider.providerId} onClick={() => void action(provider, "approve-enable")}>Approve enable</button>}
            {provider.status !== "DISABLED" && <button type="button" className="org-danger-link" disabled={busy === provider.providerId} onClick={() => void action(provider, "disable")}>Disable</button>}
          </div>
        </article>)}</div> : <div className="org-empty-state">No SAML providers have been registered.</div>}

    {showEditor && <form className="org-facility-create-form" onSubmit={save}>
      <div className="org-panel-heading"><div><span className="org-section-kicker">{editingId ? "EDIT PROVIDER" : "REGISTER PROVIDER"}</span>
        <h3>{editingId ? "Provider configuration" : "New SAML registration"}</h3></div>
        <button type="button" className="org-secondary-button" onClick={() => { setDraft(EMPTY); setEditingId(""); setShowEditor(false); }}>Close</button>
      </div>
      <label className="org-field"><span>Provider ID</span><input required disabled={!!editingId} maxLength={64} value={draft.providerId} onChange={(e) => setDraft({ ...draft, providerId: e.target.value })} placeholder="hospital-idp" /></label>
      <label className="org-field"><span>Display name</span><input required maxLength={120} value={draft.displayName} onChange={(e) => setDraft({ ...draft, displayName: e.target.value })} /></label>
      <label className="org-field"><span>IdP entity ID</span><input required maxLength={512} value={draft.idpEntityId} onChange={(e) => setDraft({ ...draft, idpEntityId: e.target.value })} /></label>
      <label className="org-field"><span>IdP SSO URL (HTTPS)</span><input required type="url" value={draft.idpSsoUrl} onChange={(e) => setDraft({ ...draft, idpSsoUrl: e.target.value })} /></label>
      <label className="org-field"><span>SP entity ID</span><input required maxLength={2048} value={draft.spEntityId} onChange={(e) => setDraft({ ...draft, spEntityId: e.target.value })} /></label>
      <label className="org-field"><span>Assertion Consumer Service URL (HTTPS)</span><input required type="url" value={draft.acsUrl} onChange={(e) => setDraft({ ...draft, acsUrl: e.target.value })} /></label>
      <label className="org-field"><span>Maximum authentication age (seconds)</span><input required type="number" min={60} max={3600} value={draft.maxAuthenticationAgeSeconds} onChange={(e) => setDraft({ ...draft, maxAuthenticationAgeSeconds: e.target.value })} /></label>
      <label className="org-field"><span>Accepted NameID format</span><select value={draft.nameIdFormat} onChange={(e) => setDraft({ ...draft, nameIdFormat: e.target.value })}>
        <option value="urn:oasis:names:tc:SAML:1.1:nameid-format:unspecified">Unspecified</option>
        <option value="urn:oasis:names:tc:SAML:2.0:nameid-format:persistent">Persistent</option>
      </select></label>
      <div className="org-facility-options">
        <label className="org-check-option"><input type="checkbox" checked={draft.allowAssertionSignature} onChange={(e) => setDraft({ ...draft, allowAssertionSignature: e.target.checked })} /><span>Accept signed Assertion</span></label>
        <label className="org-check-option"><input type="checkbox" checked={draft.allowResponseSignature} onChange={(e) => setDraft({ ...draft, allowResponseSignature: e.target.checked })} /><span>Accept signed Response</span></label>
        <label className="org-check-option"><input type="checkbox" checked={draft.authnRequestsSigned} onChange={(e) => setDraft({ ...draft, authnRequestsSigned: e.target.checked })} /><span>Sign AuthnRequests (requires configured SP signing key)</span></label>
      </div>
      <label className="org-field"><span>Administrative rationale (minimum 10 characters)</span><textarea required minLength={10} maxLength={2000} value={rationale} onChange={(e) => setRationale(e.target.value)} /></label>
      <div className="org-invite-submit"><button className="org-primary-button" type="submit" disabled={!!busy}>{busy ? "Saving…" : editingId ? "Save configuration" : "Register disabled provider"}</button></div>
    </form>}

    {detailsId && <section className="org-panel org-list-panel">
      <div className="org-panel-heading"><div><span className="org-section-kicker">TRUST MATERIAL &amp; AUDIT</span><h3>{detailsId}</h3></div>
        <button type="button" className="org-secondary-button" onClick={() => setDetailsId("")}>Close details</button></div>
      <h4>Signing certificates</h4>
      {certificates.length ? certificates.map((certificate) => <article className="org-event-row" key={certificate.certificateId}>
        <div className="org-event-main"><strong>{certificate.certificateId} · {certificate.status}</strong>
          <small>SHA-256 {certificate.sha256Fingerprint}</small>
          <small>Valid {dateLabel(certificate.notBefore)} – {dateLabel(certificate.notAfter)}</small></div>
        <div className="org-row-actions">
          {certificate.status === "TRUSTED" && <button type="button" disabled={!!busy || detailsProvider?.status !== "DISABLED"} onClick={() => void certificateAction(certificate, "retire")}>Retire</button>}
          {certificate.status !== "REVOKED" && <button type="button" className="org-danger-link" disabled={!!busy || detailsProvider?.status !== "DISABLED"} onClick={() => void certificateAction(certificate, "revoke")}>Revoke</button>}
        </div>
      </article>) : <div className="org-empty-state">No trusted signing certificates registered.</div>}
      <form className="org-facility-create-form" onSubmit={addCertificate}>
        <h4>Add public IdP signing certificate</h4>
        <label className="org-field"><span>Certificate ID</span><input required maxLength={128} value={certificateId} onChange={(e) => setCertificateId(e.target.value)} /></label>
        <label className="org-field"><span>PEM X.509 certificate</span><textarea required rows={6} value={certificatePem} onChange={(e) => setCertificatePem(e.target.value)} placeholder="-----BEGIN CERTIFICATE-----" /></label>
        <label className="org-field"><span>Expected SHA-256 fingerprint (lowercase hex)</span><input required pattern="[a-f0-9]{64}" minLength={64} maxLength={64} value={fingerprint} onChange={(e) => setFingerprint(e.target.value.toLowerCase())} /></label>
        <label className="org-field"><span>Administrative rationale</span><textarea required minLength={10} maxLength={2000} value={rationale} onChange={(e) => setRationale(e.target.value)} /></label>
        <button className="org-primary-button" type="submit" disabled={!!busy || detailsProvider?.status !== "DISABLED"}>{busy === "certificate" ? "Adding…" : "Add trusted certificate"}</button>
        {detailsProvider?.status !== "DISABLED" && <small>Disable the provider before changing its signing-certificate set.</small>}
      </form>
      <h4>Provider lifecycle events</h4>
      {events.length ? <div className="org-event-list">{events.map((event) => <article className="org-event-row" key={event.eventId}>
        <div className="org-event-main"><strong>{event.eventType.replaceAll("_", " ")}</strong>
          <small>Version {event.providerVersion} · {event.actorIssuer} / {event.actorSubject}</small>
          <small>{event.rationale}</small><small>{dateLabel(event.occurredAt)}</small></div>
      </article>)}</div> : <div className="org-empty-state">No lifecycle events recorded.</div>}
    </section>}
  </section>;
}
