# mydentalplatform

Multi-tenant dental marketplace and clinic operations platform. Angular 20 and Spring Boot are packaged into one Docker image; PostgreSQL is the only database.

## Architecture

The marketplace-first product boundaries, user flows, domain ownership, and scaling sequence are documented in [Product architecture](docs/PRODUCT_ARCHITECTURE.md).

```text
Browser -> Render Docker service -> Spring Boot -> Supabase PostgreSQL
                              |-> Angular static application
                              |-> Razorpay (optional billing)
                              |-> Resend (optional password email)
```

Core features use the Spring API and PostgreSQL. Patients sign in to manage appointments linked to their account. Legacy guest bookings use the existing lookup flow. Optional AI and outbound-call routes are unavailable; AI voice is excluded from paid-plan entitlements and patient launchers.

The full marketplace release requirements and remaining live checks are maintained in [Launch readiness](docs/LAUNCH_READINESS.md).

## Project map

| Working on | Start here |
| --- | --- |
| Patient, dentist and clinic screens | [App routes](src/app/app.routes.ts), [business routes](src/app/features/business/business.routes.ts) and [feature folders](src/app/features/) |
| Shared UI | [Design system](docs/DESIGN_SYSTEM.md), [styles](src/design-system.css) and [shared components](src/app/shared/) |
| API and business rules | [Spring domain packages](backend/src/main/java/com/mydentalplatform/) and [backend tests](backend/src/test/java/) |
| Database changes | [Flyway migrations](backend/src/main/resources/db/migration/) (add a numbered migration rather than editing an applied one) |
| Builds and checks | [npm commands](package.json), [verification sequence](scripts/verify.mjs) and [CI](.github/workflows/ci.yml) |

Keep local QA logs, screenshots and generated reports under `artifacts/`. Git ignores common output formats there, not new scripts or written audits. Put reusable checks in [scripts](scripts/). Docker excludes `artifacts/` and `tmp/` from the build context.

## Local Development

Prerequisites: Node 22, Java 25 or newer, and PostgreSQL. Automated database tests use disposable PostgreSQL 18.3 and do not need deployment credentials.

For the simplest local setup, run `docker compose up --build` and open `http://localhost:8080`. This provisions the database and serves the Angular application through Spring. For frontend development, run `docker compose up -d db`, then use two terminals from the repository root. Compose credentials and HTTP settings are for local development only. Docker is not required to run the automated tests.

**Terminal 1: Angular**

```powershell
npm ci
npm start
```

**Terminal 2: Spring Boot** (use your local database password in place of `change-me`; the Compose default is `mydentalplatform`)

```powershell
$env:JAVA_HOME = 'C:\path\to\jdk-25'
$env:JDBC_DATABASE_URL = 'jdbc:postgresql://localhost:5432/mydentalplatform'
$env:DATABASE_USERNAME = 'mydentalplatform'
$env:DATABASE_PASSWORD = 'change-me'
backend\mvnw.cmd -f backend/pom.xml spring-boot:run
```

Angular runs at `http://localhost:4200`; its `/api` requests are proxied to Spring at `http://localhost:8080`. Spring reads process environment variables, not `.env` files. For the production-shaped application, build and run the Docker image instead.

## Validation

```powershell
$env:JAVA_HOME = 'C:\path\to\jdk-25'
npm run verify
```

This is also the CI gate: lint, browser unit tests, production build, compiled-asset checks, backend tests, and real HTTP/database journeys. Java version validation runs first. The first backend run downloads a local PostgreSQL binary. Chrome must be available for frontend tests.

After deployment, set only `PUBLIC_BASE_URL` and run `npm run release:check`. It performs read-only HTTP checks and does not read local secret files or certify a launch by itself.

## Free Deployment

Use these free tiers:

- Render free Docker web service for Angular and Spring Boot
- Supabase free project for PostgreSQL
- Resend free tier for password-reset email, if needed

Free Render services sleep while idle, so the first request after inactivity can take about a minute. Supabase and provider quotas remain subject to their current free-tier limits.

### 1. Create Supabase PostgreSQL

1. Create a Supabase project.
2. Open **Connect**, select the **Session pooler** (port 5432), and copy its host. Use session mode for the persistent Java service and Flyway migrations.
3. Build the JDBC URL in this form:

```text
jdbc:postgresql://POOLER_HOST:5432/postgres?sslmode=require
```

The production profile uses a private `dental` schema, outside Supabase's default Data API schemas. Provision a database login that owns that schema, and use `dental_app.PROJECT_REF` as its pooler username. Keep this schema out of the Data API exposed schemas. Angular connects only to Spring, never directly to Supabase.

Flyway applies every file in `backend/src/main/resources/db/migration` when Spring starts and stores its history in `dental`. Do not manually create application tables. The `pgcrypto` extension must already be installed by the database administrator (as it is in new Supabase projects). This setup is for a fresh database; do not point an existing deployment at a new schema without migrating its data.

### 2. Deploy the Render Blueprint

1. Push `main` to GitHub.
2. In Render, choose **New > Blueprint** and select this repository.
3. Render reads `render.yaml` and builds the root `Dockerfile`. The service uses the Free plan in Singapore.
4. Set these secret variables:

| Variable | Required | Value |
|---|---:|---|
| `JDBC_DATABASE_URL` | Yes | Supabase session-pooler JDBC URL |
| `DATABASE_USERNAME` | Yes | Supabase pooler username |
| `DATABASE_PASSWORD` | Yes | Supabase database password |
| `JWT_SECRET` | Automatic | Render Blueprint generates a base64-encoded 32-byte secret |
| `BOOTSTRAP_ADMIN_EMAIL` | First deploy | Initial platform administrator email |
| `BOOTSTRAP_ADMIN_PASSWORD` | First deploy | Random 12-72 character password |
| `PUBLIC_BASE_URL` | Custom domain only | Defaults to Render's HTTPS URL; override with the custom HTTPS origin, without a trailing slash |
| `RESEND_API_KEY` | For password reset | Resend API key |
| `EMAIL_FROM` | For password reset | Verified sender, for example `support@example.com` |
| `SENTRY_DSN` | Optional | Browser error reporting DSN |

Generate a JWT secret in PowerShell:

```powershell
[Convert]::ToBase64String([Security.Cryptography.RandomNumberGenerator]::GetBytes(48))
```

After the first successful login, remove `BOOTSTRAP_ADMIN_PASSWORD` and `BOOTSTRAP_ADMIN_EMAIL` from Render. The administrator remains in PostgreSQL, and later restarts will not reset the password.

Start with the generated `onrender.com` URL and verify `/platform/login`, `/appointments`, and `/api/health` before changing DNS. Optional Resend and Razorpay values can be added later. The JVM reserves half of container memory for its heap and uses the clinic timezone `Asia/Kolkata`; measure memory usage after deployment before increasing load.

### 3. Configure DNS

Add the Render service's generated hostname as a custom domain. For tenant subdomains, add `*.mydentalplatform.com` in Render and create a wildcard CNAME with your DNS provider:

```text
*.mydentalplatform.com  CNAME  YOUR-SERVICE.onrender.com
```

Configure the apex and `www` records using the exact values Render displays. Clinic hostnames are resolved from PostgreSQL; there is no per-clinic deployment API.

### 4. Optional Razorpay Billing

Set all three variables together:

- `RAZORPAY_KEY_ID`
- `RAZORPAY_KEY_SECRET`
- `RAZORPAY_WEBHOOK_SECRET`

Optional plan overrides are `RAZORPAY_PLAN_STARTER_MONTHLY` and `RAZORPAY_PLAN_PRO_MONTHLY`. Configure the Razorpay webhook URL as:

```text
https://YOUR_DOMAIN/webhooks/razorpay
```

Without Razorpay credentials, set `PUBLIC_RAZORPAY_ME_URL` for manual payment or leave billing unavailable.

### 5. Verify

Render health check: `/api/health`

```powershell
$env:PUBLIC_BASE_URL = 'https://YOUR_DOMAIN'
npm run release:check
```

To verify full Spring startup against a deliberately selected database, configure the production variables above, use JDK 25 or newer, and run:

```powershell
$env:DEPLOYMENT_DATABASE_SMOKE = 'true'
try {
    .\backend\mvnw.cmd -B -f backend/pom.xml '-Dtest=ProductionStartupTest' test
} finally {
    Remove-Item Env:DEPLOYMENT_DATABASE_SMOKE
}
```

This opt-in test applies pending Flyway migrations and runs configured startup actions, including administrator bootstrap when enabled. Use a fresh or backed-up database. It starts HTTP on a random local port, verifies database health, and shuts down; normal unit tests skip it.

For built-frontend checks, run `npm run build` (which creates `index.html` automatically), and set `SPRING_WEB_RESOURCES_STATIC_LOCATIONS` to the browser output directory's absolute `file:` URL with a trailing slash. To verify an existing administrator's login, refresh rotation, and logout, securely supply `DEPLOYMENT_ADMIN_EMAIL` and `DEPLOYMENT_ADMIN_PASSWORD`; the check creates and revokes test sessions. Remove these temporary variables after testing, and never commit or print their values.

## Security and Operations

- Keep Supabase, JWT, Resend, and Razorpay values in Render secrets only.
- Rotate the bootstrap password immediately and then remove its variables.
- Supabase is database-only; Spring owns login, authorization, refresh tokens, and password resets.
- Patient appointment changes require authenticated ownership. Guest bookings must be linked using a code sent to the booking email; a reference and phone number alone do not establish ownership.
- Back up production data before any cutover. Legacy production data must be imported and verified before the old datastore is deleted.
- The Docker image runs as a non-root user and exposes only port 8080.
