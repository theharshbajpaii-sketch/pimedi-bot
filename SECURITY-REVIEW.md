# MediBot Security Review

Audit-only review of the current working tree. This document records findings and recommended fixes; application code was not changed as part of the review.

| # | Severity | File | Lines | Vulnerability | Confidence |
|---|----------|------|-------|---------------|------------|
| 1 | 🟠 HIGH | [public/js/admin.js](public/js/admin.js#L633), [src/services/validation.js](src/services/validation.js#L316) | 633; 316 | Stored XSS via onboarding `preferredMethods` rendered into `innerHTML` without validating or escaping array elements | 9/10 |
| 2 | 🟠 HIGH | [server.js](server.js#L380), [src/repositories/clinic-store.js](src/repositories/clinic-store.js#L390) | 380-396, 447; 390-431 | Onboarding submissions and private files are not scoped to the authorized clinic after clinic-level authorization | 9/10 |
| 3 | 🟠 HIGH | [src/db/pool.js](src/db/pool.js#L14), [src/config/env.js](src/config/env.js#L17) | 14; 17 | PostgreSQL TLS accepts certificates without validation when SSL is enabled | 8/10 |

## Findings

### 1. Stored cross-site scripting in onboarding review

**Evidence:** The public onboarding endpoint accepts submissions in `server.js`. `validateOnboardingSubmission` assigns `paymentSettings.preferredMethods` as an array without validating its elements (`src/services/validation.js:316`). The admin onboarding review interpolates those values directly into an HTML string assigned to `innerHTML` (`public/js/admin.js:633`).

**Impact:** A crafted onboarding submission can store markup that executes in an administrator's browser when the submission is reviewed. This can act with the reviewer's authenticated browser privileges.

**Recommended fix:** Validate each array element against an allowlist and render user-controlled values as text (or escape each value using the project's established escaping helper). Avoid interpolating untrusted values into HTML.

### 2. Cross-tenant access to onboarding submissions and files

**Evidence:** The onboarding list, detail, and file endpoints use `appointmentAdminAccess` (`server.js:380-396, 447`), which performs authentication, role, and clinic-access checks. The repository list query does not add a clinic predicate (`src/repositories/clinic-store.js:390-419`), and the detail query selects by submission ID or reference alone (`src/repositories/clinic-store.js:424-431`). The JSON store follows the same unscoped access pattern.

**Impact:** An authenticated clinic-level user who can reach these routes may be able to list or retrieve onboarding records and uploaded files belonging to other clinics, exposing business/contact details and submitted documents.

**Recommended fix:** Scope list, detail, and file retrieval to the clinic identity authorized for the request. Define and separately enforce any intended platform-admin cross-tenant access in both PostgreSQL and JSON modes.

### 3. PostgreSQL TLS certificate validation disabled

**Evidence:** The connection pool sets `rejectUnauthorized: false` when database SSL is enabled (`src/db/pool.js:14`); SSL is enabled by default in the environment configuration (`src/config/env.js:17`).

**Impact:** The client does not verify the PostgreSQL server certificate, weakening protection against interception or a misconfigured/untrusted database endpoint.

**Recommended fix:** Keep certificate verification enabled by default. If a deployment requires a nonstandard CA, configure and trust that CA explicitly rather than disabling verification.

## Scope and limitations

- This review identified these three high-severity findings; it is not a guarantee that no other vulnerabilities exist.
- No production credentials, secret values, or patient record values are included.
- Findings were based on source inspection. No exploit payloads were run against production.
