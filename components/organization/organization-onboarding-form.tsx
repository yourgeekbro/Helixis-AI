"use client";

import Link from "next/link";
import { useRef, useState, type FormEvent } from "react";
import type { OrganizationOnboardingStatus } from "../../lib/server/auth/organization-onboarding";

const states: Record<OrganizationOnboardingStatus["status"], string> = {
  PENDING_REVIEW: "Pending independent platform review. Organization administration and product access remain unavailable.",
  ACTIVE: "The organization is active. Your access is checked again when you open the dashboard.",
  SUSPENDED: "The organization is suspended. Contact the platform administrator.",
  CLOSED: "The organization is closed and access is unavailable.",
};

function parseRecord(value: unknown): OrganizationOnboardingStatus | null {
  if (!value || typeof value !== "object") return null;
  const r = value as Record<string, unknown>;
  if (typeof r.tenantId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(r.tenantId) ||
      typeof r.name !== "string" || typeof r.type !== "string" ||
      !["HOSPITAL", "HEALTHCARE_NETWORK", "DEVELOPER", "PARTNER"].includes(r.type) ||
      typeof r.status !== "string" || !Object.hasOwn(states, r.status)) return null;
  return { tenantId: r.tenantId, name: r.name, type: r.type, status: r.status } as OrganizationOnboardingStatus;
}

export function OrganizationOnboardingForm({ canSubmit }: { canSubmit: boolean }) {
  const inFlight = useRef(false);
  const [busy, setBusy] = useState(false);
  const [record, setRecord] = useState<OrganizationOnboardingStatus | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState("");

  async function requestOrganization(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current || !canSubmit || submitted) return;
    const data = new FormData(event.currentTarget);
    inFlight.current = true;
    setBusy(true);
    setError("");
    setRecord(null);
    try {
      const response = await fetch("/api/organizations", {
        method: "POST", headers: { "Content-Type": "application/json" }, credentials: "same-origin",
        cache: "no-store", body: JSON.stringify({ name: String(data.get("name") ?? ""), type: String(data.get("type") ?? "") }),
      });
      const result = await response.json();
      const created = parseRecord(result.organization);
      if ((response.status===201||response.status===200) && created) {
        setRecord(created);
        setSubmitted(true);
      } else if(response.status===429) {
        setError("Too many requests. Try again after the indicated waiting period.");
      } else if(response.status===409) {
        setError("An existing request cannot be replayed for this identity. Contact the platform administrator.");
      } else if (response.status === 400) {
        setError("Enter a valid organization name and type.");
      } else if (response.status === 403) {
        setError("A verified personal identity is required to submit a request.");
      } else {
        setError("Submission could not be confirmed. Contact the platform administrator before submitting again.");
      }
    } catch {
      setError("Submission could not be confirmed. Contact the platform administrator before submitting again.");
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  async function checkStatus(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current) return;
    const tenantId = String(new FormData(event.currentTarget).get("tenantId") ?? "").trim();
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(tenantId)) {
      setError("Enter a valid organization identifier.");
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setError("");
    setRecord(null);
    try {
      const response = await fetch("/api/organizations/" + encodeURIComponent(tenantId) + "/onboarding-status", {
        credentials: "same-origin", cache: "no-store",
      });
      const result = await response.json();
      const status = parseRecord(result.organization);
      if (response.ok && status?.tenantId === tenantId) setRecord(status);
      else setError(response.status === 404 ? "No owner-visible organization was found for this identifier." : "Organization status is unavailable. Sign in again or try later.");
    } catch {
      setError("Organization status is unavailable.");
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return <>
    {canSubmit && !submitted && <form method="post" className="auth-fields onboarding-fields" onSubmit={requestOrganization}>
      <label>Organization name<input name="name" required maxLength={160} disabled={busy} /></label>
      <label>Organization type<select name="type" required defaultValue="" disabled={busy}>
        <option value="" disabled>Choose organization type</option>
        <option value="HOSPITAL">Hospital</option><option value="HEALTHCARE_NETWORK">Healthcare network</option>
        <option value="DEVELOPER">Developer</option><option value="PARTNER">Partner</option>
      </select></label>
      <button className="portal-button" type="submit" disabled={busy}>Submit for review</button>
    </form>}
    {record && <div className="auth-blocked" role="status">
      <strong>{record.name}</strong><span>{states[record.status]}</span>
      <span>Organization identifier: <code>{record.tenantId}</code></span>
      <span>Keep this identifier to check your request again. Repeating the same beta request returns its existing status rather than creating a duplicate.</span>
      {record.status === "ACTIVE" && <Link className="portal-button" href={"/dashboard?tenantId=" + encodeURIComponent(record.tenantId)}>Open organization</Link>}
    </div>}
    <form method="post" className="auth-fields onboarding-fields" onSubmit={checkStatus}>
      <h2>Check an existing request</h2>
      <label>Organization identifier<input name="tenantId" required maxLength={128} defaultValue={record?.tenantId ?? ""} disabled={busy} /></label>
      <button className="portal-button portal-button-outline" type="submit" disabled={busy}>Check status</button>
    </form>
    {error && <p className="auth-blocked" role="alert">{error}</p>}
  </>;
}
