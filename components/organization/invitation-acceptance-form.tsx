"use client";

import Link from "next/link";
import { useRef, useState, type FormEvent } from "react";

const failures: Record<string, string> = {
  SESSION_REQUIRED: "Your session has expired. Sign in again before accepting the invitation.",
  VERIFIED_EMAIL_REQUIRED: "Your identity provider must verify your email before you can accept an invitation.",
  RATE_LIMITED: "Too many attempts. Wait before retrying or contact your administrator.",
  EMAIL_MISMATCH: "This invitation does not match your signed-in account.",
  NOT_FOUND: "This invitation could not be accepted. Check the organization identifier and token.",
  EXPIRED: "This invitation has expired. Ask the administrator for a new invitation.",
  ALREADY_USED: "This invitation is no longer pending. Check your dashboard or contact the administrator.",
  ORGANIZATION_INACTIVE: "The organization is not active. Contact the administrator.",
  IDENTITY_MISMATCH: "The invitation cannot be accepted for this account. Contact the administrator.",
  REQUEST_INVALID: "Check the organization identifier and invitation token.",
};

export function InvitationAcceptanceForm() {
  const inFlight = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [acceptedTenant, setAcceptedTenant] = useState<string | null>(null);

  async function accept(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const tenantId = String(data.get("tenantId") ?? "").trim();
    const token = String(data.get("token") ?? "").trim();
    // Clear the password field immediately; never persist a bearer token.
    (form.elements.namedItem("token") as HTMLInputElement).value = "";
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(tenantId) || !/^[A-Za-z0-9_-]{43}$/.test(token)) {
      setError(failures.REQUEST_INVALID);
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/organizations/" + encodeURIComponent(tenantId) + "/invitations/accept", {
        method: "POST", headers: { "Content-Type": "application/json" },
        credentials: "same-origin", cache: "no-store", body: JSON.stringify({ token }),
      });
      const result = await response.json();
      if (response.status === 200 && result.membership?.tenantId === tenantId && result.membership?.status === "ACTIVE") {
        setAcceptedTenant(tenantId);
      } else {
        setError(typeof result.error === "string" && Object.hasOwn(failures, result.error)
          ? failures[result.error] : "Invitation acceptance could not be confirmed. Check your dashboard before trying again.");
      }
    } catch {
      setError("Invitation acceptance could not be confirmed. Check your dashboard before trying again.");
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  if (acceptedTenant) return <div className="auth-blocked" role="status">
    <strong>Invitation accepted</strong>
    <span>Membership was created. Access to facilities and products is checked separately.</span>
    <Link className="portal-button" href={"/dashboard?tenantId=" + encodeURIComponent(acceptedTenant)}>Open organization</Link>
  </div>;

  return <form method="post" className="auth-fields onboarding-fields" onSubmit={accept} autoComplete="off">
    <label>Organization identifier
      <input name="tenantId" required maxLength={128} pattern="[A-Za-z0-9][A-Za-z0-9._\\-]{0,127}" placeholder="Identifier supplied by administrator" disabled={busy} />
    </label>
    <label>One-time invitation token
      <input name="token" type="password" required minLength={43} maxLength={43} autoComplete="off" spellCheck={false} disabled={busy} />
    </label>
    {error && <p className="auth-blocked" role="alert">{error}</p>}
    <button className="portal-button" type="submit" disabled={busy}>{busy ? "Accepting…" : "Accept invitation"}</button>
  </form>;
}
