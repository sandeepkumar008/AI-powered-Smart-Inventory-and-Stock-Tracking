# Smart Inventory

Production-minded, multi-tenant MERN + TypeScript application for inventory, multi-warehouse stock control, purchasing, sales, reporting, and explainable AI operations.

## Architecture

Monorepo managed via npm workspaces:
- `shared/` (`@smart-inventory/shared`): Shared TypeScript DTOs, RBAC permission matrix (`owner`, `admin`, `manager`, `staff`, `viewer`), and Zod validation schemas.
- `server/` (`@smart-inventory/server`): Express.js REST API, Mongoose models, MongoDB ACID transaction wrapper, immutable `StockMovement` and `AuditLog` ledgers, CSV import/export, pluggable `EmailProvider`, and server-side AI engines.
- `client/` (`@smart-inventory/client`): React 19, TypeScript, Vite, Tailwind CSS v4, Recharts visualizations, accessible native `<dialog>` modals, sortable semantic tables, and barcode scanner-ready inputs.

## Key Features

- **Multi-Tenant Security & RBAC**: Every business collection includes `organizationId` and compound indexes. API routes enforce `requireAuth`, `requireOrg`, and `requirePermission` in Express middleware. Refresh tokens rotate with reuse-detection family revocation. Optional RFC 6238 TOTP MFA is built in.
- **Product Catalog**: SKU, barcode, variants, supplier linkage, batch & expiry tracking toggles, tags, reorder point, safety stock, lead time, archive/restore, and CSV import (with row-by-row preview) & export.
- **Stock Control & Locations**: Receive, issue, adjust, reserve, release, inter-location transfers (`pending` -> `completed` / `cancelled`), and physical stock count reconciliations. Prevents negative stock unless explicitly allowed by org setting and user permission.
- **Purchasing & Sales**: Suppliers, PO lifecycle (`draft`, `submitted`, `partially_received`, `received`, `cancelled`), partial/full PO receiving, sales order fulfillment across channels, partial/full returns with restock option, and CSV sales history import.
- **Alerts & Reports**: Low-stock, out-of-stock, expiring/expired batch, unusual movement, PO, and transfer notifications. 7 filterable reports with CSV export (with CSV formula-injection escaping).
- **Explainable AI Layer**:
  - Works out of the box **without** any LLM API key (`AI_PROVIDER=none`) using transparent statistical/rule-based engines.
  - Optional server-side LLM enrichment (`openai`, `gemini`, `anthropic`) with prompt-injection sanitization, per-org daily quotas, and zero browser key exposure.
  - Demand forecasting (Weighted Moving Average + Day-of-Week seasonality + confidence interval + data sufficiency).
  - Reorder recommendations requiring explicit human confirmation (`accept` / `edit` / `reject`) that create **Draft POs** and log decisions.
  - Statistical Z-score & shrinkage anomaly detection, 90-day velocity insights, grounded NL Q&A, and Zod-validated NL search filter previews.

## Prerequisites

- **Node.js** 20+ (tested on Node v24.12.0) and **npm** 10+
- **MongoDB** 7+ or **Docker Desktop / Docker Compose**

## Local Setup & Run

1. Copy environment variables:
   ```bash
   cp .env.example .env
   ```
   *(On Windows PowerShell: `Copy-Item .env.example .env`)*

2. Install dependencies:
   ```bash
   npm install
   ```

3. Ensure MongoDB is running (default `mongodb://127.0.0.1:27017/smart_inventory`), then seed realistic multi-tenant demo data:
   ```bash
   npm run seed
   ```
   *(To wipe and re-seed from scratch: `npm run seed -- --reset`)*

4. Start both API (`http://localhost:4000`) and Web Client (`http://localhost:5173`):
   ```bash
   npm run dev
   ```

## Docker Compose Setup

```bash
docker compose up --build
```
Docker Compose automatically starts a single-node MongoDB replica set (`rs0`) for full multi-document ACID transactions, builds the API and Nginx-served React client, and exposes the web app on `http://localhost:5173` and API on `http://localhost:4000`.

To seed the Docker database once running:
```bash
docker compose exec server node server/dist/seed/runSeed.js
```

## Deploy on Vercel

The repository includes [vercel.json](vercel.json) and the serverless Express entrypoint [api/index.mjs](api/index.mjs), which serves the Vite React SPA from `client/dist` and routes all `/api/*` requests through Express with cached MongoDB connection reuse (`globalThis`) and safe credential-redacted error responses.

### 1. Prepare a Cloud MongoDB Database (MongoDB Atlas)

1. Create a MongoDB Atlas cluster (the free **M0** tier works) and create a database user with read/write permissions.
   - If your password contains special characters (`@`, `:`, `/`, `#`, `?`, `%`), URL-encode them before placing them in the URI.
2. Under **Security -> Network Access** in MongoDB Atlas, add IP access **`0.0.0.0/0`** (required because Vercel Serverless Functions use dynamic outbound IPs).
3. Copy your driver connection string (placeholder format only):
   ```text
   mongodb+srv://<db_user>:<db_password>@<cluster-host>/smart_inventory?retryWrites=true&w=majority
   ```
   *(Vercel Marketplace MongoDB Atlas integration can also provision and sync `MONGODB_URI` automatically.)*

### 2. Configure Vercel Environment Variables (Preview & Production)

Import the repository in Vercel leaving the **Root Directory** as `.` (repo root), then open **Vercel Dashboard -> Project -> Settings -> Environment Variables** and add these variables for **both Production and Preview**:

| Variable | Value / Placeholder | Notes |
|---|---|---|
| `MONGODB_URI` | `mongodb+srv://<db_user>:<db_password>@<cluster-host>/smart_inventory?retryWrites=true&w=majority` | Mark as **Sensitive**; never expose via `VITE_*` |
| `JWT_ACCESS_SECRET` | `<random-secret-min-32-chars>` | Mark as **Sensitive** (required in production) |
| `JWT_REFRESH_SECRET` | `<separate-random-secret-min-32-chars>` | Mark as **Sensitive** (required in production) |
| `COOKIE_SECURE` | `true` | Enables `Secure` refresh cookies over HTTPS |
| `CLIENT_URL` | `https://<your-vercel-domain>` | Production URL (Vercel deployment/branch origins are also allowed) |
| `AI_PROVIDER` | `none` | Or `openai` / `gemini` / `anthropic` with `AI_API_KEY` and `AI_MODEL` |
| `AUTO_SEED_DEMO` | `true` *(optional; defaults to `true` on Vercel)* | Auto-seeds demo orgs/accounts only if DB has 0 orgs and 0 users; set `false` to disable |

### 3. Deploy / Redeploy & Seed Verification

1. After adding or updating environment variables in Vercel Dashboard, trigger a **Redeploy** from the **Deployments** tab so serverless functions pick up the new values.
2. When connecting to an empty Atlas database with `AUTO_SEED_DEMO=true` (default on Vercel), the first request to `/api/health` or `/api/auth/signin` seeds the demo organizations and accounts automatically. You can also seed manually from your machine using placeholders:
   ```powershell
   # PowerShell
   $env:MONGODB_URI="mongodb+srv://<db_user>:<db_password>@<cluster-host>/smart_inventory?retryWrites=true&w=majority"; npm run seed
   ```
   ```bash
   # Bash / macOS / Linux
   MONGODB_URI="mongodb+srv://<db_user>:<db_password>@<cluster-host>/smart_inventory?retryWrites=true&w=majority" npm run seed
   ```

### Troubleshooting Vercel Database Errors

- `DATABASE_NOT_CONFIGURED` (`503`): `MONGODB_URI` is missing in the active Vercel environment (**Production** or **Preview**). Add it in Project Settings and redeploy.
- `INVALID_MONGODB_URI` (`503`): `MONGODB_URI` does not start with `mongodb://` / `mongodb+srv://` or still contains `<...>` placeholder tokens.
- `DATABASE_UNAVAILABLE` (`503`): MongoDB rejected the connection or timed out. Verify your database username/password, URL encoding, and that Atlas **Network Access** permits `0.0.0.0/0`.

## Demo Accounts

All seeded users share password: `Password123!`

| Organization | Role | Email | Capabilities |
|---|---|---|---|
| Acme Supply Co. | Owner | `owner@acme.demo` | Full access, org settings, billing plan, team management |
| Acme Supply Co. | Manager | `manager@acme.demo` | Products, stock, adjustments, purchasing, sales, reports, AI approvals |
| Acme Supply Co. | Staff | `staff@acme.demo` | Operational receive/issue/transfer/counts, PO receiving, sales |
| Acme Supply Co. | Viewer | `viewer@acme.demo` | Read-only dashboards, catalogs, reports, AI read |
| Beacon Retail Group | Owner | `beacon@beacon.demo` | Isolated second organization to verify multi-tenant boundary |

## Scripts & Tests

- `npm run dev` — Build shared package and run Express API + Vite React dev servers
- `npm run build` — Build `shared`, `server`, and `client` for production
- `npm run typecheck` — TypeScript check across all three workspaces
- `npm test` — Run Vitest integration & unit tests (authentication, RBAC, tenant isolation, stock concurrency/transactions, AI forecasting/reorder/prompt-injection guards)
- `npm run seed` — Seed demo data

See [docs/API.md](docs/API.md) for the complete REST endpoint reference.

