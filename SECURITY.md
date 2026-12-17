# Security configuration

## Production requirements

- Set `NODE_ENV=production` and use HTTPS end to end.
- Set `SESSION_SECRET` to a randomly generated value of at least 32 characters.
- Keep `SESSION_COOKIE_SAMESITE=lax` unless a reviewed cross-site frontend requires `none`. `none` requires HTTPS.
- Set `CORS_ORIGIN` to an explicit comma-separated list of trusted HTTP(S) origins. Wildcards are not accepted.
- Leave `TRUST_PROXY_HOPS=0` unless the application is behind a known reverse proxy. Set it to the exact number of trusted hops; an incorrect value can make IP-based abuse controls unreliable.
- Remove `SEED_ADMIN_PASSWORD` from the runtime environment after the initial administrator has been created. Existing administrator credentials are never synchronized during startup; use `npm run admin:reset` for an intentional rotation.
- Use a MongoDB deployment that supports transactions because payment and wallet integrity depends on them.
- Keep `ZARINPAL_CALLBACK_URL` on the canonical HTTPS origin.
- The bundled rate-limit store is process-local. A multi-instance deployment must configure a shared store at the platform layer (for example Redis or an equivalent gateway limit) so limits cannot be multiplied across instances.
- For a multi-instance deployment set `REDIS_URL` and `REQUIRE_SHARED_RATE_LIMIT=true`. Startup then fails closed if the shared limiter is not configured.
- Set a random `HEALTHCHECK_TOKEN` to enable the authenticated `/ready` endpoint. The public `/health` endpoint intentionally exposes only liveness.
- Generate a dedicated 32-byte base64 `MFA_ENCRYPTION_KEY`; do not reuse `SESSION_SECRET`. MFA enrollment is unavailable until this key is configured.

## Sessions and authorization

Sessions are server-side and revocable. Login and registration rotate the session identifier, and every protected request verifies that the session is still present in the user's active-session list. Password reset, account blocking, and logout-all invalidate existing sessions.

Production session cookies use the `__Host-` prefix, `Secure`, `HttpOnly`, a root path, and no Domain attribute. Deploying this change intentionally invalidates legacy production cookies and users may need to sign in again.

TOTP MFA can be enabled from `/security`. Secrets are encrypted with AES-256-GCM, recovery codes are stored as keyed hashes, successful TOTP time steps cannot be replayed, and enabling/disabling MFA revokes other sessions. Store the MFA encryption key in the platform secret manager and back it up securely; losing it locks MFA-enabled accounts out. Enroll every administrator first, verify recovery codes, and then set `ENFORCE_ADMIN_MFA=true` to deny privileged routes to administrators without a verified second factor.

The `product_manager` role is limited to catalog and operational resources. User roles, payments, wallets, analytics, discount policy, secrets, and audit logs require the `admin` role. Sensitive hashes and raw session identifiers are never serialized by API responses.

## Uploads

Uploads use server-generated filenames, strict MIME/extension allowlists, size and part limits, and file-signature validation. Product uploads accept JPEG, PNG, WebP, and GIF. Support attachments additionally accept PDF and plain text. HTML, SVG, scripts, archives, and executable formats are rejected.

Product images remain public. New support attachments are stored outside the web root and downloaded only through an authorization-checked API by the owning user, a server-side guest-ticket session, or authorized support staff. New guest bearer tokens are not exposed to browser JavaScript; the legacy header is accepted only for migration compatibility. Downloads are forced as attachments with `nosniff`, a sandbox CSP, and no-store caching. Production should additionally scan the private directory with antivirus/CDR or replace it with private object storage using equivalent authorization.

## Browser and realtime boundaries

State-changing browser requests require a synchronizer CSRF token. CORS and Socket.IO origins use the same explicit allowlist. CSP permits scripts from the application origin plus per-response nonces; inline event handlers are not allowed. Socket.IO accepts no application messages from clients and broadcasts only events that the realtime service classifies as public.

## Payment operations

Wallet funds used in mixed payments are reserved transactionally. A cancelled or failed gateway flow releases the reservation exactly once. Wallet-only orders, inventory changes, coupon accounting, and cart cleanup complete in one MongoDB transaction.

Checkout, wallet deposits, and administrator balance adjustments require idempotency keys. Administrator adjustments validate amount bounds and complete the balance update plus ledger entry atomically. Configure `MAX_ADMIN_WALLET_ADJUSTMENT` to a reviewed business limit.

If a gateway reports success but the local transaction fails, do not retry by manually editing balances. Reconcile the payment, wallet transaction, order, and gateway reference together using the audit and payment logs.

## Verification

Run before deployment:

```bash
npm ci
npm test
npm run check
npm audit
```

The repository also includes pinned GitHub Actions for tests, syntax checks, production dependency audit, CycloneDX SBOM generation, dependency review, and CodeQL. In private repositories without GitHub Code Security, CodeQL still runs and uploads SARIF as a workflow artifact while dependency review is skipped. After enabling Dependency Graph and GitHub Code Security, add the repository Actions variable `ENABLE_GHAS=true` to publish CodeQL alerts and enforce dependency review. Configure branch protection so the available checks and a CODEOWNER review are required before merging into `voice-chat`.

Also verify login/session revocation, product-manager denials, upload rejection, wallet-only checkout, mixed-payment cancellation, CORS, WebSocket origin rejection, and the production CSP in an environment backed by a transactional MongoDB deployment.

## Secret handling

Never commit `.env`, payment credentials, database credentials, session secrets, reset tokens, ticket bearer tokens, or production logs. If a credential is discovered in Git history, remove its tracked source, rotate it through the provider, and treat history cleanup as a separate coordinated operation.
