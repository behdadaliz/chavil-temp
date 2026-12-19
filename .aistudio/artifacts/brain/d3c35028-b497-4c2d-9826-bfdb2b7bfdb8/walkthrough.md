# Security Summary

A full-stack security hardening and threat audit pass was completed across the Chavil storefront and admin backend without modifying SEO or Google indexing routes (`/robots.txt`, `/sitemap.xml`, product canonical URLs, or JSON-LD).

## Vulnerabilities Identified & Resolved
- **Session Cookie Hijacking & Lack of Device Binding (`src/config/env.js`, `src/middlewares/auth.js`, `src/routes/api.js`, `src/security/deviceBinding.js`):**
  - Standardized the primary session cookie to `__Host-chavil_sid` in production (`chavil_sid` in local HTTP dev) with `HttpOnly`, `Secure` (production), `Path=/`, `SameSite=Lax`, and no `Domain` attribute.
  - Bound every authenticated session to a server-computed HMAC-SHA256 `deviceHash` combining stable browser/OS family, client hints, primary language, and a signed per-device key (`__Host-chavil_dev` / `X-Chavil-Device`), excluding volatile client IPs so mobile/4G switches stay seamless.
  - On any `deviceHash` mismatch, the session is immediately revoked in MongoDB (`User.activeSessions`), destroyed server-side, all auth cookies are cleared, and `401` (`SESSION_DEVICE_MISMATCH`) is returned.
  - Session IDs are rotated on login, MFA verification, and password changes (`PATCH /api/account/password`), invalidating all other active device sessions.
- **Single-Layer Admin Session Protection (`server.js`, `src/middlewares/auth.js`, `src/security/deviceBinding.js`):**
  - Added a dedicated rotating `SameSite=Strict; HttpOnly; Secure` admin elevation cookie (`__Host-chavil_adm` / `chavil_adm`) cryptographically bound to `sessionId + userId + deviceHash` with 30-minute expiry and 10-minute sliding rotation.
  - Enforced server-side verification of active session + device hash + rotating admin cookie + live DB role/status on both `/api/admin/*` and the hidden admin page route (`requireVerifiedAdminPage`).
- **CSRF Double-Submit Synchronization (`src/security/csrf.js`, `src/routes/api.js`, `src/client/ad1368115c7c3ae4.js`):**
  - Upgraded CSRF protection to validate `X-Chavil-CSRF` (with legacy header compatibility) against both the session-bound synchronizer token and the `SameSite=Strict` `__Host-chavil_csrf` cookie in constant time.
- **NoSQL Injection, Prototype Pollution, XSS & Exploit Probe Protection + 24-Hour Hybrid Ban (`src/security/banEngine.js`, `src/security/deviceBinding.js`, `src/client/securityGuard.js`, `src/models/index.js`, `server.js`):**
  - Added a recursive payload inspector before route handlers to detect and block MongoDB operator keys (`$ne`, `$gt`, `$where`, etc.), prototype pollution keys (`__proto__`, `constructor`, `prototype`), `<script>` XSS payloads, and `../` traversal sequences.
  - Added a MongoDB `SecurityBan` collection with an automatic 24-hour TTL index (`expiresAt`) plus in-memory fallback, blocking malicious devices/IPs across all pages and APIs with `HTTP 403` (`ACCESS_RESTRICTED`) while exempting verified active admin sessions and exposing admin unban routes (`/api/admin/security/bans`).
  - Added client-side dual `localStorage` enforcement (`device_ban` + `_cv_ui_cal_9x4f`) with automatic self-healing if one key is deleted, a clean RTL lock overlay, and `X-Chavil-Client-State: restricted` re-binding across VPN/IP switches.
- **Mass Assignment, Missing `ObjectId` Validation & DTO Hardening (`src/routes/api.js`, `src/middlewares/errorHandler.js`):**
  - Replaced unwhitelisted object spreading in `POST /api/tickets` with strict field allowlisting (`subject`, `message`, `category`).
  - Added `mongoose.isValidObjectId` checks across `/tickets/:id/replies`, `/wishlist/:product`, `/returns`, `/admin/orders/:id/invoice`, `/admin/discounts/:id`, and `/admin/:name/:id`.
  - Stripped internal fields (`adminNotes`, `risk`, `attribution`) from customer invoice/tracking responses, stripped `activeSessions.sessionId` / `deviceHash` from admin user update DTOs, and removed internal field path disclosure from `CastError` responses.
- **Email Injection / ReDoS & Dependency Remediation (`src/services/broadcast.js`, `package.json`, `src/middlewares/upload.js`):**
  - Added strict pre-`nodemailer` email validation rejecting CRLF, comments, semicolons, quotes, angle brackets, and multi-recipient commas.
  - Upgraded `nodemailer` to `10.6.7`, `mongoose` to `8.24.15`, and pinned `mongodb` to `6.22.0` (resolving all 12 `nodemailer` vulnerabilities and the `mongodb` timeout reply-leak issue).
  - Restricted storefront `imageUpload` strictly to JPEG, PNG, and WebP validated via magic bytes.
- **HTTP Security Headers & CORS (`server.js`):**
  - Enabled production HSTS (`max-age=31536000; includeSubDomains; preload`), `Referrer-Policy: strict-origin-when-cross-origin`, `X-Content-Type-Options: nosniff`, `Permissions-Policy`, `X-Frame-Options: DENY` on API/admin routes, CSP `form-action` allowlist, removed `X-Chavill-Version` fingerprinting, and updated CORS `allowedHeaders`.

## PoC Verification

| Check | Method | Expected | Observed Result |
| :--- | :--- | :--- | :--- |
| Device fingerprint binding & hijack rejection | Automated unit verification (`deviceBinding.js`) | Same device across IP change keeps identical hash; different browser/OS mismatches and rejects admin token | **PASS** — identical hash on IP change; mismatch detected and rejected |
| Rotating admin token tamper rejection | Automated unit verification (`signAdminToken` / `verifyAdminToken`) | Valid token passes; tampered signature or wrong `deviceHash` rejected | **PASS** — valid token accepted; tampered/mismatched tokens rejected |
| Strict pre-`nodemailer` email validation | Automated unit verification (`sanitizeStrictEmail`) | Rejects `\r\n`, `(comment)`, `;`, `>`, `"`, `,` | **PASS** — all malformed/smuggled addresses rejected |
| Deep NoSQLi / Prototype Pollution / XSS / Traversal detection | Automated unit verification + live HTTP/Browser test | Flags `$ne`/`$gt`/`__proto__`/`<script>`/`../`; normal Persian text passes | **PASS** — zero false positives on Persian inputs; attacks blocked |
| Security headers & SEO preservation | Live `curl -sI` against `http://localhost:3000` | Required headers set; `X-Powered-By` & `X-Chavill-Version` absent; `/robots.txt` & `/sitemap.xml` HTTP 200 | **PASS** — all headers verified; `/robots.txt` & `/sitemap.xml` returned `200` |
| Unauthorized admin & missing CSRF rejection | Live `curl` to `/chavill-control-9x7k` & `POST /api/auth/login` | HTTP `403` for both | **PASS** — both returned `403` |
| Normal storefront boot & non-sensitive client storage | Real Chromium Playwright inspection | Zero console errors; `localStorage` contains only non-sensitive metadata (`chavill.device.cal`, `chavill.ui.prefs`) and zero raw session tokens | **PASS** — 0 console errors, 0 warnings, `noRawSidInLocalStorage: true` |
| Live NoSQLi attack -> 24h hybrid ban & dual `localStorage` sync | Real Chromium Playwright PoC (`POST /api/auth/login` with `{"identity":{"$ne":""}}`) | HTTP `403` `ACCESS_RESTRICTED`, both `device_ban` & `_cv_ui_cal_9x4f` set, lock overlay rendered, self-heals on primary key delete, server still blocks with `403` after `localStorage.clear()` | **PASS** — all assertions verified end-to-end |
