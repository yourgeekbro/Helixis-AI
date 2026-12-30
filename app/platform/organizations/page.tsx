import Link from "next/link";
import { requireCurrentSession } from "../../../lib/server/auth/require-current-session";
import { PlatformOrganizationReviewConsole } from "../../../components/platform/organization-review-console";
export const dynamic="force-dynamic";
export default async function PlatformOrganizationsPage(){
 const session=await requireCurrentSession();
 return <><header className="portal-topbar"><Link className="portal-brand" href="/">helixis<span>.</span></Link><span>Signed in as {session.principal.displayName}</span></header><PlatformOrganizationReviewConsole /></>;
}
