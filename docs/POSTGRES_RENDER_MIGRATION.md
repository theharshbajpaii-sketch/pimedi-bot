# PostgreSQL and Render migration

This project can still run locally without `DATABASE_URL` using the existing
JSON files. That compatibility mode is intended only for local development and
the pre-migration demo. Production must use PostgreSQL.

## 1. Create a PostgreSQL database

Create a Render PostgreSQL instance and copy its **internal** connection string
to the web service's `DATABASE_URL` environment variable. Do not place the URL
in a committed file.

Set the following Render environment variables:

```text
DATABASE_URL=<Render PostgreSQL internal connection string>
DATABASE_SSL=true
DEFAULT_CLINIC_SLUG=your-dental-clinic
INITIAL_OWNER_EMAIL=owner@yourclinic.com
INITIAL_OWNER_PASSWORD=<strong temporary owner password>
APP_ORIGIN=https://pimedi-bot.onrender.com
NODE_ENV=production
```

`INITIAL_OWNER_PASSWORD` is only read by the legacy import command and is
stored as a bcrypt hash. The old JSON `adminPassword` is deliberately ignored.
Remove `INITIAL_OWNER_PASSWORD` from Render after the owner account has logged
in and been verified.

## 2. Apply schema migrations

From a Render Shell or a one-off job that has the same environment variables:

```bash
npm run db:migrate
```

This applies the PostgreSQL schema and creates the `schema_migrations` table.
It is safe to run repeatedly.

## 3. Import the existing demo tenant

Run once after migrations:

```bash
npm run db:bootstrap
```

This imports:

- `data/clinic.json` as the default demo clinic
- its doctor profile
- `data/appointments.json` appointments and patients

The command is idempotent for legacy appointment IDs. It does not delete or
alter either JSON source file and never imports the legacy plaintext admin
password.

## 4. Verify before switching traffic

Check these routes from the deployed service:

```text
GET  /api/clinic
POST /api/auth/login
GET  /api/auth/me
GET  /api/admin/clinic       (Bearer access token required)
GET  /api/admin/appointments (Bearer access token required)
```

The owner should sign in using `INITIAL_OWNER_EMAIL` and
`INITIAL_OWNER_PASSWORD` after the bootstrap. The browser receives a short
lived access token and an HttpOnly refresh cookie; the plaintext JSON password
is never used in PostgreSQL mode.

## 5. Render commands

Use this start command:

```bash
npm start
```

Do not run migrations automatically on every web-service start. Run the two
migration commands intentionally as a one-off deployment step so a failed
migration cannot cause a running service to perform unexpected schema changes.

## Local development without PostgreSQL

Without `DATABASE_URL`, the app starts in JSON compatibility mode and logs a
clear warning. The public landing page/chatbot and old demo data remain usable.
The JSON compatibility login is only available outside production. Its default
email is `owner@yourclinic.com`. The legacy plaintext password in
`data/clinic.json` is no longer accepted for login.

For local development, create an ignored `.env.local` file with a unique
`LEGACY_ADMIN_PASSWORD` and optional `LEGACY_ADMIN_EMAIL`. The development
server reads this file only when `NODE_ENV=development`. Production
authentication uses PostgreSQL and never reads this local file or JSON
fallback credentials.

This compatibility login uses server-side random, expiring sessions rather than
the old prefix token. It is not production-safe because the legacy source file
still contains a plaintext demo password.
