import { AuthStatusPage } from "../../components/portal/auth-status-page";
import { loadOidcRuntimeConfiguration } from "../../lib/server/auth/oidc-runtime-config";

export const dynamic = "force-dynamic";

export default function SignInPage() {
  let configured = false;
  try { loadOidcRuntimeConfiguration(); configured = true; }
  catch { configured = false; }
  return <AuthStatusPage mode="sign-in" oidcConfigured={configured} />;
}
