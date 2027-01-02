# P106 — Private staging infrastructure plan (not applied)

**Scope:** January 10, 2027 closed beta; synthetic cases and approved synthetic
identities only. No real patient information, institutional production access,
public backend or unreviewed clinical release. The owner has authenticated to
the intended Render workspace. Read-only dashboard observations on 2027-01-02:
Hobby workspace, no services, no Blueprint instances, no environment groups,
zero additional monthly build spend limit, Private Links unavailable on the
current plan, and workspace HIPAA controls disabled. No existing deployable
Helixis service was found. The workspace name and provider IDs belong in the
private change record, not in source control. No service, upgrade, network or
database has been created or changed. Actual DBA access remains unavailable.

## 1. Decide the network before buying infrastructure

The backend must be a Render **Private Service**. It has no public internet
endpoint and is reachable from services in the same workspace and region, subject
to environment isolation. See [private services](https://render.com/docs/private-services)
and [private networking](https://render.com/docs/private-network). A private
service is not an external user ingress solution. The clinical evaluator's
HTTPS access gateway must be independently approved and tested; it must not
directly expose the backend. Gateway placement, identity and revocation,
forwarded-header rules and permitted origin must be decided by infrastructure
and security reviewers.

| Existing DBA server location and path | Decision |
|---|---|
| Compatible AWS VPC with a same-region endpoint service | Evaluate Render Private Links. Pro workspace or higher, isolated staging environment, link limited to that environment, DBA-owned endpoint/NLB, explicitly allowed Render principal, verified endpoint acceptance and narrow firewall policy. |
| Outside AWS or incompatible endpoint service | Private Links are not a general-purpose VPN. Require a separately approved, institution-controlled private connectivity design that maintains verified TLS, exact database identity, private reachability and no publicly reachable database. Do not assume any tunnel, overlay or proxy is approved or supported. |
| Location, connectivity, certificate or budget unknown | **BLOCKED**. Keep disposable GitHub Actions only; no provisioning. |

Render's [Private Link documentation](https://render.com/docs/private-link)
requires an AWS VPC endpoint service in a supported matching region and
supports traffic initiated from Render, not inbound traffic to Render.
Select **Limit to Selected Environments**; the service and link must be in the
same region. Do not select "Allow All." Provider documentation notes private
DNS is unsupported and the endpoint hostname is provider-assigned. This is an
important TLS constraint: the PostgreSQL server certificate must validate
against the *actual hostname used by the application*, with the institution's
approved CA trust. DBA/network team must demonstrate an approved hostname and
certificate strategy for that exact endpoint. An example may be a
DBA-issued certificate whose SAN covers the final endpoint hostname; confirm
provider/institution support, DNS, certificate and renewal first. Do not
use an unverified alternate DNS mapping. Do not disable hostname verification,
use `sslmode=require`, set `rejectUnauthorized=false`, set
`NODE_TLS_REJECT_UNAUTHORIZED=0`, or use a public database port as a workaround.
A separate SNI strategy, if necessary, requires reviewed implementation and
end-to-end verification of *both* runtime PostgreSQL clients and the preflight;
it is not implemented/approved by this plan.

## 2. Proposed capacity and cost decision (indicative, not authorization)

Provider price references, checked 2027-01-02:
[workspace and compute pricing](https://render.com/pricing),
[compute ID mapping](https://render.com/docs/compute-plans-update),
[Private Link charges](https://render.com/docs/private-link).
The source-controlled example now illustrates one `1c-2g` private backend
(1 CPU, 2 GB RAM) rather than the 512 MB starter. This is an initial sizing
recommendation for the standalone Next.js runtime, **not** a measured capacity
requirement or approved purchase. Validate peak RSS, startup and latency under
the synthetic workflow; resize only with approval. A 512 MB starter can be
evaluated separately, not presumed adequate.

| Item | Indicative monthly USD |
|---|---:|
| Pro workspace (needed for isolated environments / applicable Private Link) | 25 |
| Private Link workspace add-on (if compatible AWS path chosen; up to 3 links) | 30 |
| Single backend `1c-2g` | 25 |
| Subtotal if all three are required | 80 |
| Optional gateway compute, if approved and separately sized (e.g., one 512 MB paid instance at current entry price) | 7+ |
| Example subtotal with that gateway | 87+ |

These are illustrations, not a full cost quote or ceiling. Additional
gateway/security services, external VPC endpoint and NLB costs, DBA host,
storage/backup, identity provider, bandwidth, builds, taxes and usage remain
unpriced. Hobby $0 workspace base does **not** make a private deployment free.
Scale-level HIPAA features are unnecessary for a strictly fabricated pilot
but no PHI may be used, even accidentally; this is not a claim that any plan
meets regulatory obligations. Production or real-data scope requires a separate
legal/security/compliance decision. Confirm actual pricing, budget ceiling,
regions, approvals and billing in private records before creating resources.
Keep the current build spend ceiling unless specifically approved to change it.

## 3. Provisioning sequence — gated, never automatic

| Step | Owner | Prerequisite and observable result |
|---|---|---|
| P106-A | Irtiza / infrastructure | Confirm workspace, proposed isolated project/environment (suggested labels `helixis-synthetic-beta`, `staging`), exact environment/region, plan and all-in spend ceiling; preserve private reference. |
| P106-B | DBA / networking | Provide dedicated PostgreSQL 16 server locality and private connectivity design, CA/hostname strategy and permitted gateway route. Confirm authority, access, backups and recovery windows; no public DB rule. |
| P106-C | Infrastructure / security | After cost and network authorization, create the isolated project/environment and any approved private link scoped to that environment. Verify actual endpoint status and network isolation. Never create a public Helixis backend. |
| P106-D | DBA | Execute P103/P104 exact candidate migration plan, backup/recovery procedure, prepare and verify. Privileged roles never reach the service. Derive DBA-reviewed expected web fingerprint as below. |
| P106-E | Infrastructure | After explicit authorization for billable service creation and any first build, create **one** private service with source-controlled exact build/start commands; auto-deploy off, no previews/pre-deploy, no public domain, provider-supplied PORT. Confirm service ID after creation. |
| P106-F | Infrastructure / identity | Verify exact candidate SHA and provider ID; set approved runtime secret/config keys and CA file using secret store, not Git/CI. Only deploy after independent target/ingress/IdP review. Run P105 configuration checker and runtime checks; observe denial for wrong endpoint and unapproved access. |
| P106-G | Independent reviewer | Perform inside/outside gateway probes, real test IdP and MFA verification, release and recovery checks; then conduct P107 synthetic end-to-end and P108 observed clinician usability. |

### Service settings handoff

Use [the example](../deploy/render-staging.example.yaml) as a manual, reviewed
reference, **not a directly importable Blueprint**. The region is intentionally
not specified while the DBA's actual region is unknown; do not accept an
implicit default. Select the approved region explicitly. Source is
`yourgeekbro/Helixis-AI` connected to `main`, with exact reviewed green commit,
one private native Node 24 LTS service named `helixis-beta-app`, no public
hostname or domain, and automatic deploys disabled. No preview generation or
pre-deploy hook. Do not enable broad Git access or repository permissions;
use a separately authorized scoped Git deployment credential if needed.
No root `render.yaml` or automated provisioner is provided.

Creation of a service can initiate a first build despite automatic deploys
being off. Approve that action and costs beforehand. The assigned service ID
is not available before creation: an initial attempt without
`HELIXIS_RENDER_EXPECTED_SERVICE_ID` intentionally fails the exact private
service build check. Do not use a placeholder equal to provider metadata or a
temporary command to run the app without safeguards. If the dashboard permits
saving without deploying, use that option; otherwise explicitly authorize any
resulting build/deployment. Configure the known, reviewed service ID and exact
approved SHA only after the service exists. Leave runtime credentials unset
until independent DBA, connectivity and ingress reviews are approved. Keep
the gateway closed. Never override Render's system variables. Any successful
release must run the exact P104/P105 build/start checks, with the DBA fingerprint
and reviewed TLS/role configuration. Service creation, failed builds and
configured compute can still incur costs; review and stop on unexpected spend.

## 4. DBA expected web fingerprint before the first application start

The DBA may not be able to reach the eventual private Render endpoint
from the external review workstation; forcing `staging:check-web -- plan`
from that workstation could require an unsafe network exception.
Instead after the P103 preparation and approved admission, the authorized DBA
can independently derive the **expected** web target from the *observed*
dedicated primary cluster and the approved future route. No web secret is
needed to derive it. On the DBA's private machine, inject these via the
approved secret/config store:

- `HELIXIS_STAGING_DBA_DATABASE_URL` and `HELIXIS_STAGING_DATABASE_CA_FILE`:
  existing restricted staging DBA command connection and trusted CA file.
- `HELIXIS_STAGING_CONFIRM_TARGET`: exact privately reviewed DBA plan target
  including cluster ID and database OID.
- `HELIXIS_STAGING_ADMISSION_ID`: current independently approved admission.
- `HELIXIS_STAGING_DBA_WEB_ROUTE_HOST`, `HELIXIS_STAGING_DBA_WEB_ROUTE_PORT`,
  `HELIXIS_STAGING_DBA_WEB_ROUTE_CA_FILE`: independently reviewed *runtime*
  hostname, port and exact CA file bytes. The web route hostname and port may
  differ from the DBA connection URL, but the PostgreSQL server's actual
  address/port, database/OID and approved CA must match the observed route.

```sh
npm run staging:database -- web-target-plan
```

This connects **only to the DBA-approved target** using verified TLS. In a
read-only transaction it checks exact target, all migrations, schema/role
profiles and the current admission under the shared admission lock. It
returns only `WEB_TARGET_PLAN_ONLY`, proposed fingerprint, and explicit
`NOT_VERIFIED` private connectivity / `NOT_AUTHORIZED` deployment.
The same P105 hash format is recomputed by the restricted web connection.
It projects the fixed web role onto the observed DBA target, not the DBA
role or password. Do not send private identifiers or URLs to Git, CI or chat.
Keep the proposed fingerprint in the private review record and inject
`HELIXIS_STAGING_WEB_TARGET_SHA256` after independent review. The DBA keys
including the new route fields must never appear in the web environment.
The hash is a comparison guard, not proof of server identity, private network,
admission or release approval. Startup still verifies TLS, role/profile and
observed target under the actual web credentials. If a distinct server
interface, endpoint, CA or database causes a mismatch, stop and investigate
with the DBA; do not generate a new digest from an arbitrary connection to
bypass failure. A reviewed restricted-host `staging:check-web -- plan`
remains available for independently comparing the actual live route.
No actual external DBA connection or Render endpoint was exercised in P106.

## 5. Current decision

**No-go for persistent deployment.** Provider workspace access verified, but
there is no service, approved region/plan/budget, actual DBA connectivity or
reviewed HTTPS gateway; real hosted validation and human approval remain
pending. Only disposable CI is authorized at this stage.
