import { AuthStatusPage } from "../../components/portal/auth-status-page";
import {
  loadOidcInfrastructureConfiguration,
  loadOidcRuntimeConfiguration,
} from "../../lib/server/auth/oidc-runtime-config";

export const dynamic = "force-dynamic";

interface SignInPageProps {
  searchParams: Promise<{ tenantId?: string; providerId?: string }>;
}
const validTenantId = (value: string) => /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value);
const validProviderId = (value: string) => /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/.test(value);

export default async function SignInPage({ searchParams }: SignInPageProps) {
  const params = await searchParams;
  let oidcStartHref: string | undefined;
  if (params.tenantId && params.providerId &&
      validTenantId(params.tenantId) && validProviderId(params.providerId)) {
    try {
      loadOidcInfrastructureConfiguration();
      oidcStartHref = "/api/auth/oidc/start/" +
        encodeURIComponent(params.tenantId) + "/" + encodeURIComponent(params.providerId);
    } catch {
      oidcStartHref = undefined;
    }
  } else {
    try {
      loadOidcRuntimeConfiguration();
      oidcStartHref = "/api/auth/oidc/start";
    } catch {
      oidcStartHref = undefined;
    }
  }
  return <AuthStatusPage mode="sign-in" oidcStartHref={oidcStartHref} />;
}
