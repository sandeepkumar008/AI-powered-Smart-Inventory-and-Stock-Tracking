# Smart Inventory REST API Reference

Base URL: `/api`

All organization-scoped endpoints require:
- `Authorization: Bearer <accessToken>`
- `X-Organization-Id: <organizationId>`

Response envelope:
- Success: `{ "ok": true, "data": ... }`
- Error: `{ "ok": false, "error": { "code": "...", "message": "...", "details": ... } }`

---

## Health
- `GET /api/health` — Database connection status, replica-set transaction support, and AI provider status.

## Authentication (`/api/auth`)
- `POST /api/auth/signup` — Create user account (and optionally initial organization). Sets `httpOnly` `si_refresh` cookie.
- `POST /api/auth/signin` — Authenticate with email + password (+ optional 6-digit `mfaCode`).
- `POST /api/auth/refresh` — Rotate refresh token (reuse detection revokes token family) and return fresh access token.
- `POST /api/auth/signout` — Revoke refresh token and clear cookie.
- `POST /api/auth/forgot-password` — Generate password reset token and send via configured `EmailProvider`.
- `POST /api/auth/reset-password` — Reset password using valid reset token; revokes active sessions.
- `GET /api/auth/me` — Return authenticated user and active organization memberships.
- `PATCH /api/auth/me` — Update profile details or change password.
- `POST /api/auth/mfa/setup` — Generate RFC 6238 TOTP secret & `otpauth://` URI.
- `POST /api/auth/mfa/enable` — Verify 6-digit code and enable MFA.
- `POST /api/auth/mfa/disable` — Disable MFA after verifying password.

## Organizations & Team (`/api/orgs`)
- `GET /api/orgs` — List user's active organizations and roles.
- `POST /api/orgs` — Create organization + owner membership + initial warehouse location.
- `GET /api/orgs/current` — Get current organization settings, plan, and seat usage (`org:read`).
- `PATCH /api/orgs/current` — Update settings, billing plan, or negative stock policy (`org:update`).
- `GET /api/orgs/members` — List members and pending invitations (`users:read`).
- `POST /api/orgs/invites` — Invite member and assign role (`users:invite`).
- `POST /api/orgs/invites/accept` — Accept invitation token.
- `PATCH /api/orgs/members/:membershipId` — Update member role or suspend/activate (`users:manage`).
- `DELETE /api/orgs/members/:membershipId` — Remove member (`users:manage`).
- `GET /api/orgs/audit-logs` — Paginated immutable organization audit trail (`audit:read`).

## Dashboard (`/api/dashboard`)
- `GET /api/dashboard?days=30&locationId=&category=` — KPIs, daily revenue & movement chart series, category valuation, stock health breakdown, recent activity, and active alerts (`reports:read`).

## Products (`/api/products`)
- `GET /api/products` — Paginated, sortable, filterable product catalog (`search`, `category`, `supplierId`, `locationId`, `stockStatus`, `archived`).
- `GET /api/products/categories` — Distinct active categories.
- `GET /api/products/export` — Download product catalog CSV.
- `POST /api/products/import/preview` — Validate CSV rows and preview creates/updates/errors (`products:import`).
- `POST /api/products/import/confirm` — Commit validated CSV import (`products:import`).
- `GET /api/products/:id` — Product detail with variants and per-location balances.
- `POST /api/products` — Create product + variants (`products:write`).
- `PATCH /api/products/:id` — Edit product + variants (`products:write`).
- `POST /api/products/:id/archive` — Archive or restore product (`products:write`).

## Locations (`/api/locations`)
- `GET /api/locations` — List warehouses/stores with SKU, unit, and valuation rollups (`locations:read`).
- `POST /api/locations` — Create location (`locations:write`).
- `PATCH /api/locations/:id` — Update location (`locations:write`).
- `GET /api/locations/:id/report` — Location-level inventory balances and recent movements (`locations:read`).

## Stock Control (`/api/stock`)
- `GET /api/stock/balances` — Paginated balances by product, variant, location, and batch (`stock:read`).
- `GET /api/stock/movements` — Paginated immutable movement ledger (`stock:read`).
- `POST /api/stock/movements` — Post `receive`, `issue`, `adjust`, `reserve`, or `release` movement atomically (permission checked per movement type).
- `GET /api/stock/transfers` — List inter-location transfers (`stock:read`).
- `POST /api/stock/transfers` — Create pending transfer (`stock:transfer`).
- `POST /api/stock/transfers/:id/complete` — Atomically transfer stock out of source and into destination (`stock:transfer`).
- `POST /api/stock/transfers/:id/cancel` — Cancel pending transfer (`stock:transfer`).
- `GET /api/stock/counts` — List stock counts (`stock:read`).
- `POST /api/stock/counts` — Submit physical count and reconcile variances (`stock:count`).

## Suppliers & Purchasing (`/api/suppliers`, `/api/purchase-orders`)
- `GET /api/suppliers`, `POST /api/suppliers`, `PATCH /api/suppliers/:id`, `GET /api/suppliers/:id/history`
- `GET /api/purchase-orders` — Paginated purchase orders (`purchases:read`).
- `GET /api/purchase-orders/reorder-suggestions` — Deterministic lead-time & safety-stock reorder calculations (`purchases:read`).
- `POST /api/purchase-orders` — Create draft or submitted PO (`purchases:write`).
- `POST /api/purchase-orders/:id/submit` — Submit draft PO (`purchases:write`).
- `POST /api/purchase-orders/:id/cancel` — Cancel draft/submitted PO (`purchases:write`).
- `POST /api/purchase-orders/:id/receive` — Receive partial/full lines and create stock movements (`purchases:receive`).

## Sales & Returns (`/api/sales`)
- `GET /api/sales`, `GET /api/sales/:id` (`sales:read`)
- `POST /api/sales` — Create pending or fulfilled sale order (`sales:write`).
- `POST /api/sales/:id/fulfill` — Fulfill pending sale and deduct stock (`sales:write`).
- `POST /api/sales/:id/cancel` — Cancel sale and restock if fulfilled (`sales:write`).
- `POST /api/sales/:id/return` — Process partial/full return with optional restock (`sales:return`).
- `POST /api/sales/import/preview`, `POST /api/sales/import/confirm` (`sales:import`).

## Alerts & Reports (`/api/alerts`, `/api/reports`)
- `GET /api/alerts`, `POST /api/alerts/evaluate`, `PATCH /api/alerts/:id/read`, `POST /api/alerts/read-all`, `PATCH /api/alerts/:id/dismiss`
- `GET /api/reports/:type` (`valuation | low_stock | expiry | movements | sales | purchases | suppliers`)
- `GET /api/reports/:type/export` — CSV download (`reports:export`).

## AI Services (`/api/ai`)
- `GET /api/ai/status` — Configured LLM provider, model, and daily org quota (`ai:read`).
- `POST /api/ai/ask` — Grounded natural-language inventory Q&A with date range, filters, and data sufficiency (`ai:read`).
- `POST /api/ai/nl-search` — Plain-language query converted into Zod-validated filter object (`ai:read`).
- `POST /api/ai/forecast` — Statistical demand forecast (WMA + day-of-week seasonality + confidence band) with optional LLM explanation (`ai:read`).
- `GET /api/ai/recommendations`, `POST /api/ai/recommendations/refresh` (`ai:read`).
- `POST /api/ai/recommendations/:id/decide` — Accept, edit quantity, or reject recommendation; accept/edit creates a **Draft PO** (`ai:decide`).
- `GET /api/ai/anomalies` — Statistical Z-score & shrinkage anomaly detection (`ai:read`).
- `GET /api/ai/insights` — Fast-moving, slow-moving, dead stock, and seasonal classification (`ai:read`).

