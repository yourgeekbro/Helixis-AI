import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { VerifiedWebSession } from "./session-security";
import { requireWebSession } from "./session-security";
import { getPostgresAuthRepository } from "./postgres-auth-runtime";

export const HELIXIS_SESSION_COOKIE = "__Host-helixis_session";

/** A personal session never substitutes for tenant, facility or product authorization. */
export async function requireCurrentSession(): Promise<VerifiedWebSession> {
  let session: VerifiedWebSession | null = null;
  try {
    const cookieStore = await cookies();
    const opaqueCookie = cookieStore.get(HELIXIS_SESSION_COOKIE)?.value;
    const repository = getPostgresAuthRepository();
    const result = await requireWebSession(opaqueCookie, repository);
    if (result.ok) session = result.session;
  } catch {
    session = null;
  }
  if (!session) redirect("/sign-in");
  return session;
}
