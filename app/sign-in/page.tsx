import { AuthStatusPage } from "../../components/portal/auth-status-page";
import {
  loadOidcInfrastructureConfiguration,
  loadOidcRuntimeConfiguration,
} from "../../lib/server/auth/oidc-runtime-config";

export const dynamic = "force-dynamic";

interface SignInPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}
const validTenantId = (value: string) => value.trim()===value && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value);
const validProviderId = (value: string) => value.trim()===value && /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/.test(value);

export default async function SignInPage({ searchParams }: SignInPageProps) {
  const params = await searchParams;
  const tenantId = typeof params.tenantId === "string" ? params.tenantId : undefined;
  const providerId = typeof params.providerId === "string" ? params.providerId : undefined;
  const providerSelectionRequested = params.tenantId !== undefined || params.providerId !== undefined;
  let oidcStartHref: string | undefined;

  if (providerSelectionRequested) {
    // Never silently switch an incomplete institution selector to a different global IdP.
    if (tenantId && providerId && validTenantId(tenantId) && validProviderId(providerId)) {
      try {
        loadOidcInfrastructureConfiguration();
        oidcStartHref = "/api/auth/oidc/start/" +
          encodeURIComponent(tenantId) + "/" + encodeURIComponent(providerId);
      } catch {
        oidcStartHref = undefined;
      }
    }
  } else {
    // Retain the original single-provider path only when no selector was supplied.
    try {
      loadOidcRuntimeConfiguration();
      oidcStartHref = "/api/auth/oidc/start";
    } catch {
      oidcStartHref = undefined;
    }
  }

  return <AuthStatusPage mode="sign-in" oidcStartHref={oidcStartHref} institutionSelectionRequested={providerSelectionRequested} />;
}
