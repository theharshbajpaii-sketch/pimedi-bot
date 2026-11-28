# MediBot Security Review

Evidence-based review status for the current working tree. The original three findings below have been remediated and should not be reported as unresolved.

| # | Severity | File | Lines | Vulnerability | Confidence |
|---|----------|------|-------|---------------|------------|
| 1 | 🟠 HIGH | [public/js/admin.js](public/js/admin.js#L633), [src/services/validation.js](src/services/validation.js#L41), [src/services/validation.js](src/services/validation.js#L377) | 633; 41-46; 377 | **Resolved:** Stored XSS risk was closed by array element validation and HTML escaping before `innerHTML` rendering | 9/10 |
| 2 | 🟠 HIGH | [server.js](server.js#L433), [src/repositories/clinic-store.js](src/repositories/clinic-store.js#L388) | 433-506; 388-456 | **Resolved:** Onboarding list, detail, update, apply, and file access now carry clinic scope for clinic users; platform admins retain explicit cross-tenant scope | 9/10 |
| 3 | 🟠 HIGH | [src/db/pool.js](src/db/pool.js#L5), [src/config/env.js](src/config/env.js#L17) | 5-12; 17 | **Resolved:** PostgreSQL rejects untrusted TLS certificates and production startup rejects disabled TLS | 8/10 |

## Findings

### 1. Stored cross-site scripting in onboarding review — resolved

**Evidence:** `arrayOfText` validates every preferred-payment-method item as text (`src/services/validation.js:41-46`), and the admin review escapes the resulting values before joining/interpolating them (`public/js/admin.js:625-632`).

**Impact before remediation:** A crafted onboarding submission could execute markup in an administrator's browser.

**Verification:** `tests/security.test.js` verifies executable SVG/file references and object-shaped values are rejected, and SafeRender escaping remains covered.

### 2. Cross-tenant access to onboarding submissions and files — resolved

**Evidence:** Clinic-level users are required to match their auth clinic against the route/repository clinic scope (`src/middleware/auth.js:21-39`). Repository list/detail/update/file methods apply `clinicId` predicates in PostgreSQL and JSON modes (`src/repositories/clinic-store.js:388-456`, `src/repositories/json-store.js:112-170`).

**Impact before remediation:** A clinic user could retrieve records or files outside its tenant.

**Verification:** `tests/security.test.js` includes clinic middleware and JSON appointment tenant-isolation regressions. Onboarding JSON scoping also has a focused regression test.

### 3. PostgreSQL TLS certificate validation disabled — resolved

**Evidence:** `createSslConfig` sets `rejectUnauthorized: true` and rejects a disabled-TLS setting in production (`src/db/pool.js:5-12`). An optional CA may be supplied explicitly through `DATABASE_SSL_CA` (`src/config/env.js:17`).

**Impact before remediation:** The database client could accept an unverified certificate.

**Verification:** `tests/security.test.js` verifies production TLS cannot be disabled and certificate verification remains enabled.

## Scope and limitations

- This review identified these three high-severity findings; it is not a guarantee that no other vulnerabilities exist.
- No production credentials, secret values, or patient record values are included.
- Findings were based on source inspection. No exploit payloads were run against production.
