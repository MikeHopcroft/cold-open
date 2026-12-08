# Azure hosting and customer authentication

Status: planned. No Azure resources are deployed by this spike yet.

Explore hosting a browser UI and web API in Azure with very low administrator
overhead, Azure-provided HTTPS addresses, and approachable sign-in for people
who do not already have Microsoft accounts.

This is an experiment, not an adopted production architecture. Azure access
and organizational approval are prerequisites for deployment.

## Goals and boundaries

- Serve a small React UI and Node.js API over HTTPS.
- Compare managed Azure hosting choices on operational work as well as cost.
- Let a new user sign up and return without an administrator creating an
  account, sending an invitation, or teaching them Azure.
- Do not require a Microsoft, GitHub, or employer account.
- Do not purchase or manage a custom domain, DNS, or TLS certificates.
- Prefer managed identity services and hosted sign-in pages over implementing
  passwords, password recovery, email delivery, or an identity database.
- Keep this independent of live Foundry access: use a synthetic background
  job instead of a paid model call.
- Do not move Dolt or production story data into Azure in this spike.
  Persistent database hosting and backups need their own evaluation.

## Questions to answer

1. Which hosting arrangement needs the least recurring administrator work
   while supporting our UI, API, and expected agent interactions?
2. Can an ordinary user register, sign in, and recover access using only an
   existing email inbox? Is social sign-in meaningfully easier?
3. Can the complete flow use Azure/provider default hostnames, including
   OAuth registration, callbacks, cookies, and logout?
4. What still requires an administrator: tenant creation, consent, provider
   setup, secret rotation, deployments, runtime updates, monitoring, and abuse?
5. What are the idle-cost floor, usage costs, and cold-start tradeoffs?

## Hosting candidates

| Candidate | Why consider it | Costs and operational questions |
| --- | --- | --- |
| Static Web Apps + managed Functions API | Managed static hosting, default HTTPS domain, integrated deployment and API routing; no separate Functions resource for the managed API | Adapt Node handlers to Functions. Custom authentication requires Standard. The SWA API path has a documented 45-second request limit and no WebSockets; verify current limits and use asynchronous work where needed. |
| Container Apps serving UI + API together | Reuse a conventional Node server; one browser origin; managed ingress/TLS, revisions, and consumption scaling | Container image builds, registry, patching/rebuilds, scale rules, and cold starts remain our responsibility. Compare zero minimum replicas with one warm replica. Durable work cannot depend on a request replica remaining alive. |
| App Service serving UI + API together | Conventional Node deployment without requiring our own container image; one origin, managed TLS, deployment tooling, and built-in authentication | Price the selected plan's idle floor and availability features. Azure manages the platform, but dependency updates and supported Node versions still need attention. |
| Static UI + separately hosted Functions API | Independently scale event-driven API/workers; useful for queue-triggered work | Record the exact Functions plan and its limits/costs. Separate origins introduce CORS and token/cookie complexity unless a supported same-origin integration is used. It is not automatically equivalent to SWA's managed API. |

Use the platform-generated `azurestaticapps.net`, `azurecontainerapps.io`, or
`azurewebsites.net` hostname as applicable. Record actual allocated hostnames;
do not assume their full structure or stability after resource recreation.

Do not add Front Door, API Management, Kubernetes, VMs, or a custom domain
unless a measured requirement rules out the simpler candidates.

### Initial experiment order

Start by comparing App Service and SWA + managed Functions on paper and with
the smallest deployable sample. App Service is the conventional-server
baseline; SWA is the integrated-static-hosting baseline. Neither is the winner
until authentication and API requirements are demonstrated.

Deploy Container Apps as a third candidate only if its scale-to-zero behavior,
container portability, or connection support addresses a concrete shortcoming
of those baselines. Do not build four full applications merely to compare
their service descriptions.

For each deployed candidate, test static navigation, API routing, redeployment,
logs, restart/cold start, and rollback or documented recovery. Record which
capabilities require a paid tier.

## Authentication options

Use **OpenID Connect (OIDC)** for user sign-in; OAuth 2.0 supplies the underlying
authorization flows. OAuth alone is not a user identity protocol.

Customer authentication is separate from the developer's `az login`, Azure
RBAC, and the application's managed identity for Azure services.

| Option | User experience | Administrator/support tradeoff |
| --- | --- | --- |
| Microsoft Entra External ID in an external/customer tenant, email one-time passcode | Enter an existing email address, receive a code, and enter it; no preexisting Microsoft account or password required | Managed hosted sign-up/sign-in and email-code delivery. Requires an external tenant, app registration, user flow, billing linkage as applicable, and integration testing. Test delivery, resend, expiration, and switching between inbox and browser. A customer identity is still created. |
| Social sign-in through the customer identity service, initially Google if practical | A familiar "Continue with Google" option for users who already use it | Provider registration, consent configuration, possible verification, and credential lifecycle add work. Check whether provider rules permit the default domains and intended audience before promising this path. Retain an email-only path. |
| Managed third-party customer identity service with hosted email-code or magic-link sign-in | Potentially approachable passwordless onboarding and optional social accounts | Compare hosted-domain support, email sending/branding requirements, pricing, export/deletion, and setup/rotation burden. Magic links need their own forwarding, expiry, mail-scanner, and cross-device tests; they are not assumed equivalent to codes. |
| Email/password managed by an identity provider | Familiar but requires choosing and remembering another password | Provider handles password storage/reset, but user confusion, account recovery, and support remain. Compare only if passwordless usability or reliability is inadequate. |

Do not use workforce B2B guest invitations as the default customer onboarding
experience. Do not require GitHub sign-in for a nontechnical audience. Do not
start a new Azure AD B2C deployment; evaluate current Entra External ID instead.

### Proposed baseline to prove

Use Entra External ID's hosted email one-time-passcode user flow first.
Use its provider-issued login hostname, such as a `ciamlogin.com` address,
without configuring a custom URL domain. Confirm actual issuer/discovery
settings from the created tenant rather than constructing them from memory.

Try platform-managed OIDC/session integration before application-managed
authentication. SWA's preconfigured Microsoft/GitHub providers do not by
themselves meet the email-only customer requirement; custom OIDC requires
Standard. App Service/Container Apps built-in authentication must also be
tested against the external tenant's actual issuer and claims, not assumed
to work because a Microsoft provider button exists.

If platform integration fails, document the failure and compare a supported,
maintained OIDC library using authorization code flow and PKCE where applicable.
Do not hand-roll token validation or OAuth. A server-directed session is the
preferred first experiment, not a decision to store browser bearer tokens.

Default app and identity-provider domains are acceptable for this spike.
Explicitly test whether unfamiliar domains or sender names make users distrust
the login page. If custom branding/domain ownership is required by a provider,
record that as incompatible with the current scope rather than silently adding
DNS or custom email infrastructure.

## Minimal demonstration

Use synthetic content and a small shared application contract:

- Public landing page with a clear "Sign in" action and plain-language help.
- Protected page and `GET /api/me` showing a minimal authenticated identity.
- A tiny per-user test resource demonstrating ownership checks. Use disposable
  fixtures; do not pretend instance-local memory is durable shared storage.
- `POST /api/jobs` accepting a synthetic task and returning a job ID promptly;
  polling for completion demonstrates an alternative to long-held requests.
  Successful acceptance must correspond to durably queued work, not an
  in-process timer. Use a managed queue and short-lived result storage if
  deploying this portion.
- Sign out, then verify protected API access is rejected.

Use stable provider subject identifiers with issuer/tenant context as
appropriate, not mutable email addresses, for ownership. Signing in does not
authorize access to another person's content. Do not auto-link accounts solely
because two providers report the same email address.

Test direct API calls as well as the UI: an anonymous client must not bypass
the UI gate, spoof identity headers, or reach an unprotected backend URL.
Check session expiry, cookie security, CSRF defenses for cookie-authenticated
writes, allowed redirect destinations, and logout behavior. Browser API calls
should receive usable authorization failures rather than unexpected HTML.

Keep tokens out of URLs, logs, screenshots, and committed files. Use managed
identity for application-to-Azure access where supported; record any remaining
client secret's owner, expiry, rotation procedure, and alerting. Platform
authentication does not eliminate application authorization or all maintenance.

## Usability and operations evidence

Ask a few willing testers who are not developers to complete sign-up, return
sign-in, and sign-out using synthetic data. Include a user with no Microsoft
account and an email-only user without the chosen social account.

Record task completion, elapsed time, assistance needed, confusing wording,
email arrival/resend behavior, mobile inbox switching, and expired-code
recovery. Do not record their email addresses or codes in the report. An
initial usability target is completion within two minutes without assistance;
report failures and sample size rather than generalizing from one success.

For each candidate record:

- Exact service tier, region, minimum replicas/instances, and deployed topology.
- Setup steps and administrator touchpoints, separated from recurring tasks.
- First request after idle versus warm latency, including login callback.
- Deployment/rollback effort, runtime/dependency patching, and secret rotation.
- Basic failure alerts, log access, retention, and troubleshooting steps.
- Cost estimate for idle, a small active cohort, and a larger cohort, stating
  traffic and monthly-active-user assumptions. Include identity, logs, storage,
  builds/registry, and network charges, not just compute free allowances.
- Quotas, spend alerts, sign-up abuse controls, and account deletion/recovery.
  Budget alerts are not hard spending caps.
- Minimal reproducible deployment configuration and explicit cleanup steps.

## Exit criteria and deliverable

Produce a short evidence-backed recommendation in this README:

1. Preferred UI/API host, identity service, sign-in method, and paid tiers.
2. Demonstrated default-domain login, protected API, ownership isolation,
   logout, and user recovery behavior.
3. Cold/warm measurements and any asynchronous-job or streaming limitations.
4. Recurring administrator checklist and realistic cost assumptions.
5. Remaining unknowns, rejected alternatives, and the trigger for revisiting
   the choice (for example, streaming or persistent Dolt hosting).

Do not describe a proposed provider combination as verified until deployed
and tested. No production rollout or custom-domain work is part of this spike.

## References

Starting points checked December 8, 2026; recheck tiers, limits, and pricing
before deployment:

- [Static Web Apps authentication](https://learn.microsoft.com/en-us/azure/static-web-apps/authentication-authorization)
- [SWA custom OIDC authentication and Standard requirement](https://learn.microsoft.com/en-us/azure/static-web-apps/authentication-custom)
- [SWA API integration and request limits](https://learn.microsoft.com/en-us/azure/static-web-apps/apis-overview)
- [Container Apps built-in authentication](https://learn.microsoft.com/en-us/azure/container-apps/authentication)
- [App Service and Functions authentication](https://learn.microsoft.com/en-us/azure/app-service/overview-authentication-authorization)
- [External ID customer sign-up/sign-in methods](https://learn.microsoft.com/en-us/entra/external-id/customers/how-to-user-flow-sign-up-sign-in-customers)
- [External ID pricing model](https://learn.microsoft.com/en-us/entra/external-id/external-identities-pricing)
