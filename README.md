# EKASAAR

**EKASAAR** is a full-stack, production-oriented **All-in-One PDF, Document, Image, AI, and File Productivity Platform** built as a Bun + TypeScript monorepo. It combines a Next.js 16 web application (`apps/web`), Redis + BullMQ background processing workers (`apps/workers`), Neon PostgreSQL via Prisma (`prisma/`), private object storage (Local / Cloudflare R2 / S3), AngkorGate IAM OIDC authentication, real neural AI background removal (`rembg` / ONNX or HTTP inference), and OCR / Document Intelligence (`tesseract.js` + PyMuPDF).

---

## Table of Contents

1. [Platform Capabilities](#1-platform-capabilities)
2. [Architecture & Monorepo Structure](#2-architecture--monorepo-structure)
3. [Prerequisites & Local Development (Bun)](#3-prerequisites--local-development-bun)
4. [Environment Variables Reference](#4-environment-variables-reference)
5. [AngkorGate IAM OIDC Setup](#5-angkorgate-iam-oidc-setup)
6. [Database, Storage, Queues, AI & OCR](#6-database-storage-queues-ai--ocr)
7. [Guest Mode Security, Quotas, Retention & Account Transfer](#7-guest-mode-security-quotas-retention--account-transfer)
8. [Production Deployment (Vercel + Docker Workers)](#8-production-deployment-vercel--docker-workers)
9. [Security Model](#9-security-model)
10. [Database Backup & Recovery](#10-database-backup--recovery)

---

## 1. Platform Capabilities

EKASAAR ships with **9 tool categories** and **43 registered tools** (defined in [`packages/shared/src/tools-registry.ts`](packages/shared/src/tools-registry.ts)) alongside a dynamic multi-format conversion matrix ([`packages/shared/src/conversions-registry.ts`](packages/shared/src/conversions-registry.ts)):

| Category | Slug | Capabilities |
| :--- | :--- | :--- |
| **Organize PDF** | `pdf-organize` | Merge, split, extract, reorder, rotate, crop, and number PDF pages |
| **Edit, Sign & Forms** | `pdf-edit` | Annotate PDFs, add watermarks, place electronic signatures, and build/flatten forms |
| **PDF Conversion** | `pdf-convert` | Convert PDFs to/from Word, Excel, PowerPoint, HTML, Text, and Images |
| **PDF Security** | `pdf-security` | Encrypt, unlock, redact, flatten, strip metadata, and verify PDFs |
| **Optimize & Analyze** | `pdf-optimize` | Compress, repair, compare PDFs, inspect metadata, and extract text/tables/images |
| **Universal Converter** | `convert` | Cross-convert Office, Document, Data (`CSV`, `TSV`, `JSON`, `XML`, `YAML`), Image, and Archive formats |
| **Image Toolkit** | `images` | Resize, crop, compress, convert, filter, watermark, and batch-process images via `sharp` |
| **AI Tools** | `ai` | Neural foreground segmentation, subject isolation, backdrop replacement, and batch ZIP export |
| **OCR & Intelligence** | `ocr` | Turn scanned PDFs and images into searchable PDFs, TXT, DOCX, or structured JSON entities |

---

## 2. Architecture & Monorepo Structure

```text
ekasaar/
├── apps/
│   ├── web/                      # @ekasaar/web — Next.js 16.5 (App Router, React 19, Tailwind v4)
│   │   ├── app/
│   │   │   ├── (marketing)/      # Public landing (/) and pricing (/pricing)
│   │   │   ├── (tools)/          # Tool catalog (/tools) and interactive tool runner (/tools/[slug])
│   │   │   ├── (auth)/           # /login, /auth/error, /access-denied
│   │   │   ├── callback/         # GET /callback — OIDC Authorization Code + PKCE callback
│   │   │   ├── logout/callback/  # GET /logout/callback — OIDC Post-Logout callback
│   │   │   ├── dashboard/        # Authenticated user workspace, files, folders, history, signatures
│   │   │   ├── admin/            # Admin dashboard (analytics, users, tools, guest & system settings)
│   │   │   └── api/              # REST + SSE API routes (auth, guest, files, folders, jobs, tools, pdf, images, ocr, background-removal, conversions, signatures, favorites, storage/signed, user, admin)
│   │   ├── lib/                  # Auth (AngkorGate OIDC + M2M), RBAC, guest sessions, rate limiting, audit logging
│   │   └── proxy.ts              # Next.js 16 request proxy (AngkorGate middleware + automatic HttpOnly token refresh)
│   └── workers/                  # @ekasaar/workers — Standalone BullMQ worker daemons + Python engines
│       ├── src/index.ts          # Document, Conversion, Image, OCR, and Cleanup BullMQ worker
│       ├── src/ai-worker.ts      # Dedicated AI Background Removal BullMQ worker
│       └── python/
│           ├── pdf_engine.py     # PyMuPDF / pdfplumber / pypdf rendering & searchable PDF builder
│           └── ai_bg_worker.py   # Neural background segmentation via rembg + onnxruntime
├── packages/
│   ├── config/                   # @ekasaar/config — Typed env loader (getAppConfig) & QUEUE_NAMES
│   ├── shared/                   # @ekasaar/shared — Tool categories, 43 tools registry, conversion matrix, shared types
│   ├── validation/               # @ekasaar/validation — Zod v4 schemas, filename/path sanitization, SSRF guard, MIME maps
│   ├── database/                 # @ekasaar/database — Prisma Client singleton & dynamic guest policy helpers
│   ├── storage/                  # @ekasaar/storage — StorageProvider (Local HMAC-signed, Cloudflare R2, S3 presigned)
│   └── processing/               # @ekasaar/processing — PDF, image, conversion, OCR, AI processors, BullMQ queue manager & local async fallback, job runner, cleanup
├── prisma/
│   ├── schema.prisma             # Neon PostgreSQL schema (18 models, pooled DATABASE_URL + DIRECT_URL)
│   ├── migrations/               # Versioned SQL migrations
│   └── seed.ts                   # Seeds tool categories, tools, conversions, and default system settings
├── docker/
│   ├── Dockerfile.web            # Production container for @ekasaar/web
│   ├── Dockerfile.worker         # Document/Conversion/OCR worker (Bun + Python + LibreOffice + Tesseract + QPDF + Ghostscript + Poppler + ImageMagick)
│   └── Dockerfile.ai-worker      # Dedicated AI worker (Bun + Python + rembg[cpu] + onnxruntime)
├── scripts/
│   └── cleanup-expired.ts        # CLI entrypoint for expired guest files, jobs, and sessions cleanup
├── tests/
│   ├── unit/                     # Vitest unit tests (security, validation)
│   ├── integration/              # Vitest integration tests (AngkorGate OIDC, guest/storage, processing engines)
│   └── e2e/                      # Playwright end-to-end tests
├── docker-compose.yml            # Local/self-hosted Redis, workers, AI worker, and AngkorGate IAM profiles
└── package.json                  # Bun workspace root scripts
```

### High-Level Request & Job Flow

```text
Browser ──► apps/web (Next.js 16 + proxy.ts)
              ├── AngkorGate IAM (OIDC Auth Code + PKCE S256 + JWKS + /oidc/me)
              ├── Neon PostgreSQL (Prisma: UserProfile, GuestSession, File, ProcessingJob, AuditLog)
              ├── Private Storage (Local ./.storage | Cloudflare R2 | S3)
              └── Queue Manager (packages/processing)
                    ├── Redis + BullMQ ──► apps/workers (document / conversion / image / ocr / cleanup)
                    │                  └──► apps/workers (ai-worker: python-rembg or http-inference)
                    └── Zero-Docker Local Fallback (in-process bounded async dispatcher)
```

---

## 3. Prerequisites & Local Development (Bun)

### Prerequisites

- **Bun** `1.4.0+` (workspace uses `packageManager: "bun@1.4.0"`)
- **PostgreSQL** (recommended: [Neon PostgreSQL](https://neon.tech) with pooled `DATABASE_URL` and direct `DIRECT_URL`)
- **Docker & Docker Compose** (optional for zero-Docker local dev; required for Redis + BullMQ workers, containerized AI worker, or local Docker AngkorGate IAM)
- **Python 3.10+** (optional locally if running PyMuPDF / `rembg` outside Docker; pre-installed inside `docker/Dockerfile.worker` and `docker/Dockerfile.ai-worker`)

### Quick Start

1. **Install workspace dependencies:**

   ```bash
   bun install
   ```

2. **Configure environment variables:**

   ```bash
   cp .env.example .env
   ```

   Update `.env` with your Neon `DATABASE_URL` / `DIRECT_URL`, AngkorGate OIDC credentials, and 64-character random hex secrets for `STORAGE_SIGNING_SECRET`, `GUEST_SESSION_SECRET`, and `WORKER_API_SECRET`.

   > Note: `@ekasaar/config` automatically loads the root `.env` across `apps/web`, `apps/workers`, scripts, and tests. You can also place Next.js-specific overrides in `apps/web/.env.local`.

3. **Generate Prisma Client, run migrations, and seed the database:**

   ```bash
   bunx prisma generate --schema=prisma/schema.prisma
   bunx prisma migrate dev --schema=prisma/schema.prisma
   bun run db:seed
   ```

   *(Equivalent root shortcuts: `bun run db:generate`, `bun run db:migrate`, `bun run db:push`, `bun run db:seed`.)*

4. **Start the web application:**

   ```bash
   bun run dev
   ```

   The app runs at [http://localhost:3000](http://localhost:3000).

   - **Zero-Docker mode:** If Redis is not running (or `REDIS_URL=""` / `QUEUE_MODE="local"`), jobs automatically execute via the in-process local async worker dispatcher.
   - **Full Redis + BullMQ mode:** Start Redis (`docker compose up -d redis`) and run the workers in separate terminals:

     ```bash
     bun run dev:workers
     bun run dev:ai-worker
     ```

### All Root Scripts

| Command | Description |
| :--- | :--- |
| `bun install` | Install all monorepo dependencies |
| `bun run dev` / `bun run dev:web` | Start Next.js development server (`apps/web`) on port `3000` |
| `bun run dev:workers` | Start BullMQ document/conversion/image/OCR/cleanup worker (`apps/workers/src/index.ts`) with `--watch` |
| `bun run dev:ai-worker` | Start dedicated BullMQ AI background removal worker (`apps/workers/src/ai-worker.ts`) with `--watch` |
| `bun run build` | Production Next.js build (`apps/web`) |
| `bun run start` | Start production Next.js server (`apps/web`) |
| `bun run lint` | Run ESLint across `apps/web` |
| `bun run typecheck` | Run `next typegen && tsc --noEmit` in `apps/web` and `tsc --noEmit` in `apps/workers` |
| `bun run format` | Format repository with Prettier |
| `bun run test` | Run Vitest unit & integration test suites (`vitest run`) |
| `bun run test:watch` | Run Vitest in watch mode |
| `bun run test:e2e` | Run Playwright end-to-end tests (`playwright test`) |
| `bun run db:generate` | Run `bunx prisma generate --schema=prisma/schema.prisma` |
| `bun run db:migrate` | Run `bunx prisma migrate dev --schema=prisma/schema.prisma` |
| `bun run db:push` | Push Prisma schema directly without creating a migration |
| `bun run db:seed` | Seed tool categories, tools, conversions, and system settings (`prisma/seed.ts`) |
| `bun run cleanup` | Run expired guest files, jobs, and sessions cleanup (`scripts/cleanup-expired.ts`) |

---

## 4. Environment Variables Reference

All variables are documented in [`.env.example`](.env.example) and parsed by [`packages/config/src/index.ts`](packages/config/src/index.ts). **Never place secrets in `NEXT_PUBLIC_*` variables.**

| Category | Variable | Default / Example | Scope |
| :--- | :--- | :--- | :--- |
| **Database** | `DATABASE_URL` | Neon pooled Postgres URI (`-pooler...`) | Server / Workers |
| | `DIRECT_URL` | Neon direct Postgres URI (for Prisma migrations) | Migrations / CLI |
| **AngkorGate (Public)** | `NEXT_PUBLIC_ANGKORGATE_URL` | `http://localhost:8080` | Browser + Server |
| | `NEXT_PUBLIC_ANGKORGATE_CONSOLE_URL` | `http://localhost:4000` | Browser + Server |
| | `NEXT_PUBLIC_ANGKORGATE_CLIENT_ID` | `ekasaar` | Browser + Server |
| **AngkorGate (Server)** | `ANGKORGATE_URL` | `http://localhost:8080` | Server-only |
| | `ANGKORGATE_ISSUER` | `http://localhost:8080/oidc` | Server-only |
| | `ANGKORGATE_CLIENT_ID` | `ekasaar` | Server-only |
| | `ANGKORGATE_CLIENT_SECRET` | Confidential Web client secret | Server-only |
| **Role Mapping** | `ANGKORGATE_SUPER_ADMIN_ROLES` | `SUPER_ADMIN` | Server-only |
| | `ANGKORGATE_ADMIN_ROLES` | `ADMIN,EKASAAR_ADMIN` | Server-only |
| | `ANGKORGATE_ADMIN_PERMISSIONS` | `ekasaar:admin` | Server-only |
| **M2M Worker (Opt.)** | `ANGKORGATE_WORKER_CLIENT_ID` | *(empty)* | Worker-only |
| | `ANGKORGATE_WORKER_CLIENT_SECRET` | *(empty)* | Worker-only |
| **Storage** | `STORAGE_PROVIDER` | `local` (`local` \| `r2` \| `s3`) | Server / Workers |
| | `STORAGE_LOCAL_DIR` | `./.storage` | Server / Workers |
| | `STORAGE_SIGNING_SECRET` | 64-char hex secret (local signed URLs) | Server / Workers |
| | `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`, `R2_PUBLIC_URL` | Cloudflare R2 credentials (`ekasaar-private`) | Server / Workers |
| | `S3_ENDPOINT`, `S3_REGION` | Custom S3 endpoint / `auto` | Server / Workers |
| **Queue & Workers** | `REDIS_URL` | `redis://127.0.0.1:6379` | Server / Workers |
| | `QUEUE_MODE` | `auto` (`auto` \| `bullmq` \| `local`) | Server / Workers |
| | `WORKER_CONCURRENCY` | `2` | Workers / Local |
| | `AI_WORKER_CONCURRENCY` | `1` | AI Worker |
| **Guest Mode** | `GUEST_SESSION_TTL` | `86400` (24 hours) | Server |
| | `GUEST_FILE_RETENTION` | `3600` (1 hour) | Server / Workers |
| | `GUEST_MAX_FILE_SIZE` | `26214400` (25 MB) | Server |
| | `GUEST_MAX_FILES_PER_JOB` | `10` | Server |
| | `GUEST_MAX_CONCURRENT_JOBS` | `2` | Server |
| | `GUEST_DAILY_JOB_QUOTA` | `25` | Server |
| | `GUEST_MAX_PDF_PAGES` | `200` | Server / Workers |
| | `GUEST_MAX_IMAGE_DIMENSION` | `8192` | Server / Workers |
| | `GUEST_SESSION_SECRET` | 64-char hex secret (guest & PKCE cookies) | Server |
| **AI Segmentation** | `AI_PROVIDER` / `BACKGROUND_REMOVAL_PROVIDER` | `python-rembg` (`python-rembg` \| `http-inference` \| `disabled`) | Workers |
| | `AI_MODEL_NAME` | `birefnet-general-lite` | AI Worker |
| | `AI_INFERENCE_URL`, `AI_API_KEY` | External HTTP segmentation endpoint & Bearer key | AI Worker |
| **OCR & Python** | `OCR_ENABLED` | `true` | Workers |
| | `OCR_LANGUAGES` | `eng` (comma-separated Tesseract codes) | Workers |
| | `PYTHON_EXECUTABLE` | `python` (`python3` in Docker) | Workers |
| **App & Worker API** | `NEXT_PUBLIC_APP_URL` | `http://localhost:3000` | Browser + Server |
| | `WORKER_API_URL` | `http://localhost:3000` | Workers |
| | `WORKER_API_SECRET` | 64-char hex secret | Server / Workers |

---

## 5. AngkorGate IAM OIDC Setup

EKASAAR delegates user authentication to **AngkorGate IAM** using the official `@angkorgate/sdk`, `@angkorgate/nextjs`, and `@angkorgate/react` packages.

### Booting AngkorGate Locally

**Option A — Docker Compose (recommended):**

```bash
docker compose --profile iam up -d
```

This runs `ghcr.io/whospiko/angkorgate:latest` with `start-dev --hostname=http://localhost:8080`, serving AngkorGate Core and Console at `http://localhost:8080` with persistent volume `ekasaar_angkorgate_data`.

**Option B — From Source:**

When running AngkorGate from source, Core runs on `http://localhost:8080` (`NEXT_PUBLIC_ANGKORGATE_URL` / `ANGKORGATE_URL`) and the Admin Console runs on `http://localhost:4000` (`NEXT_PUBLIC_ANGKORGATE_CONSOLE_URL`).

### OIDC Client Configuration

Create a **Confidential Web** client in AngkorGate with the following settings:

- **Client Preset:** Confidential Web
- **Client ID:** `ekasaar` (or match `ANGKORGATE_CLIENT_ID` / `NEXT_PUBLIC_ANGKORGATE_CLIENT_ID`)
- **Client Secret:** Store in `ANGKORGATE_CLIENT_SECRET` (server-only)
- **Authorization Code Grant:** **ON**
- **PKCE (`S256`):** **ON**
- **Direct Access Grants (ROPC):** **OFF**
- **Scopes:** `openid profile email roles permissions offline_access`
- **Redirect URI (exact):**
  - Local: `http://localhost:3000/callback`
  - Production: `https://<your-domain>/callback`
- **Post-Logout Redirect URI (exact):**
  - Local: `http://localhost:3000/logout/callback`
  - Production: `https://<your-domain>/logout/callback`

### Discovery, Verification & Session Lifecycle

Implemented in [`apps/web/lib/auth/angkorgate.ts`](apps/web/lib/auth/angkorgate.ts), [`apps/web/app/callback/route.ts`](apps/web/app/callback/route.ts), [`apps/web/app/logout/callback/route.ts`](apps/web/app/logout/callback/route.ts), and [`apps/web/proxy.ts`](apps/web/proxy.ts):

1. **OIDC Discovery:** Metadata is fetched and cached (5-minute TTL) from `{ANGKORGATE_URL}/oidc/.well-known/openid-configuration`.
2. **Login Initiation (`GET /api/auth/login`):** Generates PKCE `S256` verifier/challenge, `state`, and `nonce`, stores them in an HMAC-SHA256 signed `HttpOnly` cookie (`ekasaar_ag_pkce_tx`), and redirects to `authorization_endpoint`.
3. **Callback (`GET /callback`):** Verifies the signed PKCE cookie and `state` in constant time, performs a server-side `authorization_code` exchange with `client_secret` + `code_verifier`, validates `id_token` claims (`iss`, `aud`, `nonce`, `exp`) and RS256 JWKS signature, verifies `access_token`, and enriches claims from the discovered `userinfo_endpoint` (`/oidc/me`).
4. **HttpOnly Cookies & Refresh:** Access, refresh, and ID tokens are stored exclusively in `HttpOnly`, `SameSite=Lax` (`Secure` in HTTPS/production) cookies. `apps/web/proxy.ts` automatically refreshes expired access tokens server-side using `client_secret` and rotates cookies before protected routes execute.
5. **Logout (`POST /api/auth/logout` → `GET /logout/callback`):** Revokes refresh and access tokens (best-effort), redirects to `end_session_endpoint` with `id_token_hint` and `post_logout_redirect_uri`, and clears all OIDC cookies.

### Configurable Role Mapping

IdP roles and permissions are mapped into EKASAAR `ApplicationRole` (`USER`, `ADMIN`, `SUPER_ADMIN`) on `UserProfile` during login synchronization:

- `ANGKORGATE_SUPER_ADMIN_ROLES` (default: `SUPER_ADMIN`) → `SUPER_ADMIN`
- `ANGKORGATE_ADMIN_ROLES` (default: `ADMIN,EKASAAR_ADMIN`) → `ADMIN`
- `ANGKORGATE_ADMIN_PERMISSIONS` (default: `ekasaar:admin`) → `ADMIN`
- All other authenticated identities → `USER` (while preserving any elevated role explicitly granted inside EKASAAR's database).

### Optional M2M Worker Client

If background workers need to call protected AngkorGate APIs, configure a separate **Machine-to-Machine (Client Credentials)** client using `ANGKORGATE_WORKER_CLIENT_ID` and `ANGKORGATE_WORKER_CLIENT_SECRET`. [`apps/web/lib/auth/m2m.ts`](apps/web/lib/auth/m2m.ts) mints and caches short-lived M2M tokens without ever reusing browser/web client credentials.

---

## 6. Database, Storage, Queues, AI & OCR

### Neon PostgreSQL (Prisma)

[`prisma/schema.prisma`](prisma/schema.prisma) uses dual connection URLs optimized for Neon:

- `DATABASE_URL`: Pooled PgBouncer connection string (`-pooler...`) for serverless web and worker runtime queries.
- `DIRECT_URL`: Direct non-pooled connection string for `prisma migrate` and `pg_dump`.

Core models include `UserProfile`, `UserPreference`, `GuestSession`, `GuestUsage`, `Folder`, `File`, `Favorite`, `DocumentShare`, `ToolCategory`, `Tool`, `Conversion`, `ProcessingJob`, `ProcessingJobFile`, `ProcessingHistory`, `Signature`, `DocumentForm`, `UserActivity`, `SystemSetting`, and `AuditLog`.

### Private Storage: Local vs Cloudflare R2 / S3

Implemented in [`packages/storage/src/index.ts`](packages/storage/src/index.ts):

- **Scoped storage keys:** `guest/<sessionId>/<YYYY-MM-DD>/<uuid>-<safeName>`, `user/<userId>/...`, and `temp/...`.
- **`STORAGE_PROVIDER="local"` (Development):** Stores blobs under `STORAGE_LOCAL_DIR` (`./.storage`) with path-traversal enforcement (`assertPathInsideRoot`) and serves downloads/uploads via HMAC-SHA256 signed URLs (`/api/storage/signed`) signed with `STORAGE_SIGNING_SECRET`.
- **`STORAGE_PROVIDER="r2"` or `"s3"` (Production):** Uses `@aws-sdk/client-s3` and `@aws-sdk/s3-request-presigner` against a **private** Cloudflare R2 or S3-compatible bucket. Set `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME` (or `S3_ENDPOINT` + `S3_REGION`).

### Redis + BullMQ Workers & Zero-Docker Local Fallback

[`packages/processing/src/queue-manager.ts`](packages/processing/src/queue-manager.ts) routes jobs across **6 queues**:

- `document-jobs`
- `conversion-jobs`
- `image-jobs`
- `ocr-jobs`
- `ai-background-removal-jobs`
- `cleanup-jobs`

**Queue Modes (`QUEUE_MODE`):**

- `auto` *(default)*: Probes `REDIS_URL` via TCP (cached for 15s). Uses BullMQ when Redis is reachable; automatically falls back to the in-process **local async worker dispatcher** (bounded by `WORKER_CONCURRENCY`) when Redis is unavailable or `REDIS_URL` is omitted.
- `bullmq`: Forces BullMQ (recommended for production).
- `local`: Forces the zero-Docker local async dispatcher.

Standalone workers (`apps/workers/src/index.ts` and `apps/workers/src/ai-worker.ts`) publish live heartbeats to `SystemSetting` (`worker.heartbeat.*`) every 45 seconds and expose real-time job progress via Server-Sent Events (`/api/jobs/[id]/events`).

### Dedicated AI Background Removal Worker

Implemented in [`packages/processing/src/ai-processor.ts`](packages/processing/src/ai-processor.ts) and [`apps/workers/python/ai_bg_worker.py`](apps/workers/python/ai_bg_worker.py):

- Listens on `ai-background-removal-jobs` with concurrency `AI_WORKER_CONCURRENCY` (default `1`).
- **Provider modes (`BACKGROUND_REMOVAL_PROVIDER` / `AI_PROVIDER`):**
  - `python-rembg` *(default)*: Executes real neural segmentation via `rembg` + `onnxruntime` (default model `AI_MODEL_NAME="birefnet-general-lite"`; supports BiRefNet, RMBG, ISNet, and U2Net ONNX models). Never simulates segmentation if `rembg` is absent. Start with Docker via `docker compose --profile ai up -d` (persists model weights in volume `ekasaar_ai_models` at `/root/.u2net`) or install locally with `pip install "rembg[cpu]" onnxruntime pillow`.
  - `http-inference`: Dispatches PNG inputs to an external inference endpoint (`AI_INFERENCE_URL` + Bearer `AI_API_KEY`), protected by SSRF validation (`assertSafeExternalUrl`).
  - `disabled`: Disables AI segmentation cleanly.
- Post-segmentation compositing via `sharp` supports transparent PNG cutouts, solid color fills, blurred original backdrops, custom background images, alpha edge feathering, and batch ZIP archives.

### OCR & Document Intelligence

Implemented in [`packages/processing/src/ocr-processor.ts`](packages/processing/src/ocr-processor.ts) and [`apps/workers/python/pdf_engine.py`](apps/workers/python/pdf_engine.py):

- Controlled by `OCR_ENABLED` (`true`), `OCR_LANGUAGES` (comma-separated Tesseract language codes, default `eng`), and `PYTHON_EXECUTABLE`.
- Renders PDF pages at 150 DPI via PyMuPDF (`pdf_engine.py`), runs OCR recognition via `tesseract.js`, and outputs:
  - `searchable-pdf` *(default)*: Reconstructs a PDF with an embedded invisible selectable text layer via PyMuPDF.
  - `txt`: Plain UTF-8 text.
  - `docx`: Word document via `docx`.
  - `json`: Structured Document Intelligence payload containing per-page text/confidence and extracted emails, dates, monetary amounts, and word counts.

---

## 7. Guest Mode Security, Quotas, Retention & Account Transfer

EKASAAR allows unauthenticated users to run `PUBLIC_GUEST` tools safely without creating an account first:

- **Signed Guest Sessions:** [`apps/web/lib/guest/session.ts`](apps/web/lib/guest/session.ts) generates a 32-byte cryptographically random token, stores only its SHA-256 hash (`sessionTokenHash`) and hashed IP (`ipHash`) in `GuestSession`, and sets an HMAC-SHA256 signed `HttpOnly` cookie (`ekasaar_guest_sid`, signed with `GUEST_SESSION_SECRET`) with sliding TTL renewal (`GUEST_SESSION_TTL`, default 24 hours).
- **Configurable Quotas:** Defaults from `.env` can be overridden live in the Admin Dashboard (`/admin` → `/api/admin/guest-settings`, persisted in `SystemSetting`):
  - Max file size: `25 MB` (`GUEST_MAX_FILE_SIZE=26214400`)
  - Max files per job: `10` (`GUEST_MAX_FILES_PER_JOB=10`)
  - Max concurrent jobs: `2` (`GUEST_MAX_CONCURRENT_JOBS=2`)
  - Daily job quota: `25` (`GUEST_DAILY_JOB_QUOTA=25`, tracked per UTC day in `GuestUsage`)
  - Max PDF pages: `200` (`GUEST_MAX_PDF_PAGES=200`)
  - Max image dimension: `8192px` (`GUEST_MAX_IMAGE_DIMENSION=8192`)
  - Temporary storage cap: `250 MB` per guest session
- **1-Hour Retention & Cleanup:** Guest files and jobs expire after `GUEST_FILE_RETENTION` seconds (default `3600`s / 1 hour). [`packages/processing/src/cleanup.ts`](packages/processing/src/cleanup.ts) (`runExpiredResourcesCleanup`) deletes expired blobs from storage, soft-deletes `File` rows, marks expired jobs `EXPIRED`, and deactivates expired `GuestSession` rows. Cleanup runs automatically every 45 seconds in `apps/workers`, via the `cleanup-jobs` queue, or manually via `bun run cleanup`.
- **Explicit Post-Login Guest-to-Account Transfer:** When a guest signs in via AngkorGate, `/callback` checks for active untransferred guest files and appends `?guestTransfer=available` to the post-login redirect URL. **Files are never silently transferred.** The user explicitly chooses whether to import all or selected files via `POST /api/guest/transfer`, which physically moves objects from `guest/<sessionId>/...` to `user/<userProfileId>/...`, clears `isTemporary`/`expiresAt`, reassigns linked `ProcessingJob` and `ProcessingHistory` records, records `GuestSession.transferredToUserId`, and writes an immutable `guest.session.transferred` `AuditLog` entry.

---

## 8. Production Deployment (Vercel + Docker Workers)

The recommended production topology runs the Next.js web app on **Vercel** (or `docker/Dockerfile.web`) and the heavy processing daemons as **Docker containers** backed by Neon PostgreSQL, Cloudflare R2 (or S3), and Redis.

### 1. Web App on Vercel

1. Connect the repository in Vercel and configure:
   - **Install Command:** `bun install --frozen-lockfile`
   - **Build Command:** `bun run db:generate && bun run build`
   - **Output Directory:** `apps/web/.next`
2. Set all production environment variables in Vercel:
   - `DATABASE_URL` (Neon pooled) and `DIRECT_URL` (Neon direct)
   - `NEXT_PUBLIC_APP_URL` (`https://docs.yourdomain.com`)
   - `NEXT_PUBLIC_ANGKORGATE_URL`, `ANGKORGATE_URL`, `ANGKORGATE_ISSUER`, `ANGKORGATE_CLIENT_ID`, `ANGKORGATE_CLIENT_SECRET`
   - `STORAGE_PROVIDER="r2"` (or `"s3"`) with private bucket credentials — **do not use `STORAGE_PROVIDER="local"` on serverless deployments**
   - `QUEUE_MODE="bullmq"` and `REDIS_URL` pointing to your managed/private Redis instance
   - Strong, unique 64-character hex secrets for `STORAGE_SIGNING_SECRET`, `GUEST_SESSION_SECRET`, and `WORKER_API_SECRET`
3. Register `https://docs.yourdomain.com/callback` and `https://docs.yourdomain.com/logout/callback` in your AngkorGate Confidential Web client.

### 2. Docker Workers (Document + AI)

[`docker-compose.yml`](docker-compose.yml) defines hardened containers (`no-new-privileges:true`, non-root users `ekasaarworker` / `aiworker`, CPU and memory limits `2g` for `worker` and `4g` for `ai-worker`) organized by profiles:

```bash
# Start Redis + Document/Conversion/OCR Worker + AI Background Removal Worker
docker compose --profile workers up -d

# Start Redis + AI Background Removal Worker only
docker compose --profile ai up -d

# Start everything (Redis + Workers + AI Worker + AngkorGate IAM)
docker compose --profile full up -d
```

For standalone container builds:

```bash
docker build -f docker/Dockerfile.web -t ekasaar-web .
docker build -f docker/Dockerfile.worker -t ekasaar-worker .
docker build -f docker/Dockerfile.ai-worker -t ekasaar-ai-worker .
```

### 3. Production Database Migrations

Run migrations as a release step before promoting new builds (uses `DIRECT_URL`):

```bash
bunx prisma migrate deploy --schema=prisma/schema.prisma
```

---

## 9. Security Model

- **Secret Hygiene:** Client secrets (`ANGKORGATE_CLIENT_SECRET`, `ANGKORGATE_WORKER_CLIENT_SECRET`), storage keys, and HMAC signing secrets are server-only and never exposed via `NEXT_PUBLIC_*`.
- **OIDC Hardening:** Confidential Web flow with PKCE `S256`, HMAC-signed PKCE transaction cookies, constant-time `state` verification, `nonce` / `iss` / `aud` / `exp` validation, RS256 JWKS verification, `HttpOnly` + `SameSite=Lax` + `Secure` cookies, and fail-closed `503` handling when the IdP is unreachable.
- **Defense-in-Depth RBAC & Auditing:** Route-level enforcement in `apps/web/proxy.ts` is paired with server-side DB verification (`requireAuthenticatedUser`, admin role checks, and `UserProfile.isSuspended` enforcement). Security-sensitive actions (logins, guest transfers, admin changes) are recorded in `AuditLog` with hashed IP and actor metadata.
- **Storage & Processing Isolation:** Private object storage only; signed/presigned URLs with short expirations; SHA-256 checksums on uploaded files; strict filename sanitization (`sanitizeFilename`), path-traversal guards (`assertPathInsideRoot`), SSRF protection on outbound inference URLs (`assertSafeExternalUrl`), per-job isolated temp directories (`withIsolatedTempDir`), and container privilege dropping (`no-new-privileges:true`).
- **Abuse Controls:** Per-route rate limiting (`apps/web/lib/security/rate-limit.ts`), guest daily/concurrent/size/page/dimension quotas, and automatic 1-hour guest artifact expiration.

---

## 10. Database Backup & Recovery

1. **Neon Point-in-Time Restore (PITR) & Branching:**
   - Enable Neon's PITR history window appropriate for your RPO (e.g., 7–30 days).
   - Before major migrations or incident recovery, create an isolated Neon branch from the target timestamp to verify data integrity before promoting or restoring.
2. **Scheduled Logical Backups (`pg_dump`):**
   - Always run `pg_dump` against `DIRECT_URL` (bypassing the PgBouncer pooler):

     ```bash
     pg_dump "$DIRECT_URL" --format=custom --no-owner --no-privileges -f "ekasaar-$(date +%Y%m%d-%H%M%S).dump"
     ```

3. **Restore Procedure (`pg_restore`):**

   ```bash
   pg_restore --clean --if-exists --no-owner --no-privileges --dbname="$DIRECT_URL" ekasaar-YYYYMMDD-HHMMSS.dump
   ```

4. **Coordinating Object Storage with DB Backups:**
   - Enable bucket versioning and soft-delete / lifecycle retention rules on Cloudflare R2 or S3 so objects referenced by restored `File` records remain recoverable if a point-in-time database restore is performed.
   - After any restore, run `bun run cleanup` to reconcile expired temporary guest files and jobs.
