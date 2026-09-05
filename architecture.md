---
title: "Spec Driven Development"
subtitle: "Building PhasonPay AI — Agent-Commerce Infrastructure for Razorpay Merchants"
author: "Razorpay AI Buildathon 2026 — Track 01: AI Growth & Agentic Commerce"
date: "August 2026"
---

# Table of Contents

1. Introduction
2. What We Are Going to Build
3. The Parameters of a Good Specification
4. Complete Specification
   - Project Overview & Tech Stack
   - Core Concept: The Gate/Trust Boundary
   - Merchant Service Features
   - Buyer Agent Features
   - Frontend Pages
   - Backend Architecture & Database Collections
   - API Endpoints
   - Folder Structure & Development Phases
   - UI, Security, and Final Outcome
5. Codex / AI Coding Agent Instructions
6. Where Each Specification Parameter Shows Up

---

# 1. Introduction

## What Spec Driven Development Means

Spec Driven Development (SDD) is an approach where the specification is written completely before any code is produced. Specification first, code second. Instead of prompting an AI coding agent with a rough idea and letting it guess the architecture, the spec becomes a fixed contract — every schema, every route, every folder, every rule is decided on paper first, and the agent builds *from* that contract rather than *inventing around* gaps in it.

## Why SDD Matters for PhasonPay AI

PhasonPay AI has exactly the property that makes SDD non-negotiable: **two independent services (`merchant-service` and `buyer-agent`) that must never share internal state, but must agree perfectly on a public contract.** If we let an AI coding agent build this from a loose prompt, the single most likely failure mode is that the "independence" boundary quietly erodes — the buyer agent ends up importing merchant internals, or the gate engine's rules get hard-coded instead of data-driven, and the entire credibility argument behind the project (that the buyer agent proves the system via the public API alone) collapses without anyone noticing until the demo.

A written spec is what prevents that. Every time the coding agent is unsure whether something belongs in `merchant-service`, `buyer-agent`, or `shared`, it checks the spec instead of guessing.

---

# 2. What We Are Going to Build

We are building **PhasonPay AI**, a full-stack agent-commerce infrastructure layer for Razorpay merchants. It lets a merchant expose a small product catalog in a machine-readable format, and lets an autonomous AI buyer agent — a completely separate piece of software — browse that catalog, reason about a shopping goal, and complete a real purchase through Razorpay's test-mode payment rails, with every money-moving decision passing through a bounded, rule-based gate engine before it executes.

The core proof point of the product is this: **the buyer agent has zero access to the merchant's internal code or database.** It only ever sees what any third-party AI shopping agent would see — the public catalog endpoint and a payment-challenge flow inspired by the x402 HTTP status-code pattern. Every decision the gate engine makes (approve, reject, flag) is written to an audit log the merchant can review in a dashboard.

The stack:

- **Merchant Service:** Next.js 14 (App Router, API routes), TypeScript, PostgreSQL via Prisma, Tailwind CSS for the audit dashboard.
- **Buyer Agent:** A fully standalone Node.js/TypeScript service with its own `package.json`, using a multi-provider AI Gateway (Gemini, Groq, OpenRouter, Together AI — free-tier, with automatic failover) to reason over catalog data.
- **Payments:** Razorpay Orders API and Payments API, test mode only.
- **Shared Contract:** A minimal `shared/` package holding only the public interface types both services agree on.

The end result should feel like a small, real piece of fintech infrastructure — not a chatbot demo — with a merchant dashboard a real operations team could plausibly trust.

---

# 3. The Parameters of a Good Specification

This document is held to the same bar any spec should meet before an AI coding agent builds from it:

- **Clarity** — every requirement has one interpretation; no "etc." or "and so on."
- **Completeness** — product purpose, stack, schemas, routes, folder structure, and success criteria are all covered.
- **Consistency** — the same field and type names are used in `shared/`, `merchant-service/`, and `buyer-agent/`.
- **Concrete Technology Choices** — no "a database" or "an AI provider," only named, specific technologies.
- **Structured Sections** — organized so both a human reviewer and an AI coding agent can scan it quickly.
- **Phased Delivery** — the build is broken into checkpoints, each ending in something runnable.
- **Authoritative Tone** — "must" and "must not," not "could" or "maybe."

---

# 4. Complete Specification

## 4.1 Project Overview & Tech Stack

### Project Overview

Build a two-service system called **PhasonPay AI** for the Razorpay AI Buildathon, Track 01 (AI Growth & Agentic Commerce). The system must expose a small merchant catalog (8–10 SKUs) in a machine-readable format, allow an independently-built AI buyer agent to query that catalog and initiate purchases through a bounded gate engine, settle real payments through Razorpay in test mode using an x402-inspired challenge/response flow, and produce a complete, human-readable audit trail of every decision made — including at least one genuine (not scripted) gate rejection followed by a successful recovery.

### Tech Stack

| Layer | Technology |
|---|---|
| Language | TypeScript, throughout both services |
| Merchant service | Next.js 14 (App Router + API routes) |
| Buyer agent | Standalone Node.js/TypeScript service (separate `package.json`, separate deployment) |
| Database | PostgreSQL via Prisma ORM (merchant-service only — the buyer agent must not have direct database access) |
| AI layer | Multi-provider AI Gateway — Gemini, Groq, OpenRouter, Together AI, free-tier with automatic failover, used only inside `buyer-agent` |
| Payments | Razorpay Orders API + Payments API, test mode |
| Payment flow | Custom x402-inspired challenge/response layer in front of Razorpay order creation |
| Frontend | Next.js + Tailwind CSS (merchant audit dashboard only — the buyer agent has no UI) |
| Hosting | Vercel (merchant-service) and Render or Railway free tier (buyer-agent), or local execution for the recorded demo |

## 4.2 Core Concept: The Gate/Trust Boundary

This is the single most important architectural rule in the entire specification, and it must be treated as load-bearing, not stylistic:

- The **only** way `buyer-agent` may communicate with `merchant-service` is over HTTPS, using the types defined in `shared/`.
- `buyer-agent` **must not** import any file from `merchant-service/`, connect to its database, or read its environment variables.
- Every gate rule, spend cap, and SKU restriction lives **only** inside `merchant-service`. The buyer agent must have no prior knowledge of these rules — it discovers them only by having a request accepted or rejected.
- Every request that reaches the gate engine, and every decision the gate engine makes, must be written to the audit log **before** any Razorpay call is made.

## 4.2a Payment Mode: Autonomous vs. Manual Approval

A merchant must be able to choose between two payment modes, stored as `paymentMode` on a `MerchantSettings` record and changeable from the `/gate-rules` dashboard page:

- **`autonomous`** — the gate engine auto-approves or auto-rejects every request with no human involvement. This is the mode that proves genuine end-to-end agent-to-agent commerce, as the track requires.
- **`manual_approval`** — every request that the gate engine would otherwise auto-approve is instead written as an order with status `PENDING_APPROVAL` and held. Razorpay is **not** called until an admin explicitly approves it from the dashboard.

Both modes must remain fully supported side by side — this is a merchant-level configuration choice, not an either/or product decision. The recorded demo must show both modes in action: one run completing autonomously, one run pausing for manual approval.

In `manual_approval` mode, the admin's decision must be written to the audit log with `actor: "admin"`, exactly like any other actor's decision.

## 4.2b Malfunction Safeguards (apply in BOTH payment modes)

These are deterministic, non-AI checks that exist specifically to contain the risk of the buyer agent's AI reasoning malfunctioning — a hallucinated price, a runaway retry loop, a miscalculated budget, or a manipulated catalog listing. None of these may be implemented using an LLM call; they must be plain, testable logic.

- **Hard-coded spend ceilings:** a maximum amount per single transaction and a maximum total spend per run, both set as merchant configuration values that the buyer agent never sees or influences. These apply even if the buyer agent's own internal budget tracking is wrong.
- **Transaction count limit per run:** caps the number of purchases a single buyer agent run may attempt, to stop a runaway repeated-purchase loop.
- **Idempotency protection:** every purchase request must carry a unique idempotency key (`orderRef`). The gate engine must reject any request reusing a key that has already been settled, before calling Razorpay.
- **Price and SKU sanity checks:** the gate engine must reject any request where the claimed price does not match the catalog's actual listed price for that SKU, or where the SKU does not exist in the current catalog. This must be a direct equality/lookup check, not an AI judgment call.
- **Circuit breaker / kill switch:** the admin dashboard must expose a single "Pause all agent payments" toggle that the gate engine checks before any approval, in either payment mode. The breaker must also auto-trip if a configurable number of rejections occur consecutively within a run, since repeated rejections signal something is malfunctioning rather than one bad request.
- **Reversibility:** where Razorpay's flow supports it, use an authorize-then-capture pattern so a flagged transaction can be voided before funds fully settle. Every completed order must remain refundable via a documented admin action.

These safeguards are mandatory infrastructure, not optional hardening — they must be built as part of Phase 3 (Gate Engine), not deferred to later polish.

## 4.3 Merchant Service Features

- **Catalog exposure:** a public, unauthenticated (read-only) endpoint returning the current catalog in the `CatalogItem` shape defined in `shared/`.
- **Payment challenge issuance:** when a buyer agent requests to purchase an item, the service must return a `PaymentChallenge` object (HTTP 402 status) rather than a normal success response, containing an order reference, amount, currency, and confirmation endpoint.
- **Gate engine:** before confirming any payment challenge, the service must evaluate the request against the active `GateRule` set (max spend per run, SKU whitelist, single-transaction limit) and either approve, reject, or flag it.
- **Razorpay settlement:** on gate approval, the service must create a real Razorpay test-mode order and complete payment capture, then mark the internal order as `COMPLETED`.
- **Audit logging:** every gate decision, every Razorpay call, and every outcome must be written as an `AuditLogEntry`, retrievable by the merchant dashboard in chronological order.
- **Admin access:** the merchant dashboard must be protected by a single shared admin credential (a static API key or password stored in an environment variable) — this is intentionally minimal, since PhasonPay AI does not implement multi-user accounts (see Non-Goals below).

## 4.4 Buyer Agent Features

- **Brief intake:** the buyer agent must accept a `BuyerBrief` (budget, shopping list, preferences) as its starting input for a demo run.
- **Catalog reasoning:** it must call the merchant's public catalog endpoint and use the AI Gateway to select the best-matching item(s) against the brief.
- **Purchase attempt:** it must call the merchant's payment-challenge endpoint and, on receiving a `PaymentChallenge`, confirm it through the public confirmation endpoint.
- **Budget tracking:** it must track its own remaining budget across a run, so that a second purchase attempt exceeding that budget is a genuine, unscripted request — not a hard-coded failure.
- **Recovery behavior:** on receiving a rejection from the gate engine, it must re-evaluate the catalog against its remaining budget and attempt a cheaper alternative, without any human intervention.
- **No merchant knowledge:** it must never read gate rule values, thresholds, or internal merchant state from any source other than the public API's responses.

## 4.5 Frontend Pages (Merchant Dashboard Only)

The buyer agent has no user interface — it is demonstrated via logs and its effect on the dashboard.

- `/login` — single admin credential entry (no signup, no multi-user flow).
- `/dashboard` — summary view: total orders, total gate rejections, current catalog size, and a live-updating recent-activity feed.
- `/catalog` — read view of the current catalog and stock levels (editable only via seed script for the hackathon build, not a full CMS).
- `/gate-rules` — view of the active gate rules (max spend, SKU whitelist, transaction limit), the payment mode toggle (autonomous / manual approval), the kill-switch control, and — when in manual approval mode — a pending-approval queue with approve/reject actions per order.
- `/audit` — the full audit log, filterable by actor (`buyer_agent`, `gate_engine`, `razorpay`) and by outcome (approved, rejected, flagged), in chronological order — this is the page the judges will spend the most time watching.
- `/orders` — list of completed and failed orders with linked audit entries. Must include a **"Sync Orders" button** that checks any `PENDING` orders against Razorpay's actual payment status via the Orders/Payments API and reconciles the local `Order` status if it's out of sync. This exists because a database failure between Razorpay capture and the local DB write can otherwise leave an order stuck as `PENDING` indefinitely if the webhook's retry window is exceeded (see Phase 4 known limitation).

## 4.6 Backend Architecture & Database Collections

### Backend Architecture (Merchant Service)

- **Routes / API handlers:** Next.js API routes only — no business logic lives here beyond request parsing and response shaping.
- **Services:** owns all business logic — catalog service, gate engine service, payment-challenge service, Razorpay integration service, audit log service.
- **Gate Engine module:** a pure, stateless function that takes a purchase request and the active rule set and returns an approve/reject/flag decision with a reason string — this module must be independently testable with no Razorpay or database dependency.
- **Prisma layer:** the only part of the codebase permitted to touch PostgreSQL directly.

### Database Tables (Prisma / PostgreSQL)

- **CatalogItem** — `id, name, priceInPaise, currency, category, attributes (JSON), stock`
- **GateRule** — `id, type (max_spend | sku_whitelist | single_txn_limit), threshold, actionOnFail`
- **Order** — `id, catalogItemId, amount, status (PENDING | PENDING_APPROVAL | COMPLETED | REJECTED), razorpayOrderId, razorpayPaymentId, createdAt`
- **PaymentChallengeRecord** — `id, orderRef, amount, currency, expiresAt, confirmed (boolean)`
- **AuditLogEntry** — `id, timestamp, actor (buyer_agent | gate_engine | razorpay | admin), decision, reason, linkedOrderId`
- **BuyerRunLog** — `id, runId, budgetStart, budgetRemaining, briefSnapshot (JSON), startedAt, endedAt`
- **MerchantSettings** — `id, paymentMode (autonomous | manual_approval), maxSpendPerTxn, maxSpendPerRun, maxTxnPerRun, killSwitchActive (boolean), consecutiveRejectionLimit`

## 4.7 API Endpoints

### Public (called by `buyer-agent` — no auth required, this is the whole point)

- `GET /api/catalog` — returns the current catalog in `CatalogItem[]` shape.
- `POST /api/checkout/initiate` — buyer agent submits `{ catalogItemId, runId }`; returns a `PaymentChallenge` (HTTP 402) or a rejection with reason.
- `POST /api/checkout/confirm` — buyer agent submits `{ orderRef }` to confirm a challenge; triggers gate re-check and, on approval, Razorpay settlement.

### Admin (protected by the single admin credential)

- `POST /api/admin/login` — exchanges the shared admin credential for a session token.
- `GET /api/admin/orders` — list of all orders.
- `GET /api/admin/audit` — full audit log, filterable via query params.
- `GET /api/admin/gate-rules` — current active rule set.
- `PUT /api/admin/gate-rules/:id` — update a rule's threshold (used for demo re-configuration, e.g. tightening the budget cap before a run).
- `PUT /api/admin/settings` — update `MerchantSettings`, including `paymentMode` and the kill-switch toggle.
- `POST /api/admin/orders/:id/approve` — approve a `PENDING_APPROVAL` order; triggers Razorpay settlement and writes an `actor: "admin"` audit entry.
- `POST /api/admin/orders/:id/reject` — reject a `PENDING_APPROVAL` order; writes an `actor: "admin"` audit entry, no Razorpay call made.

### Internal (Razorpay-facing)

- `POST /api/webhooks/razorpay` — receives Razorpay's payment status callback and updates the corresponding `Order` record.

### Buyer Agent's Own Minimal Interface

- `POST /run` — accepts a `BuyerBrief` and starts a demo shopping run (used by the merchant dashboard's "Trigger Demo Run" button, or invoked directly for the recorded video).
- `GET /run/:runId/status` — returns the current status of an in-progress or completed run.

## 4.8 Folder Structure & Development Phases

### Repository Structure

```
phasonpay-ai/
├── merchant-service/
│   ├── app/
│   │   ├── api/
│   │   │   ├── catalog/route.ts
│   │   │   ├── checkout/
│   │   │   │   ├── initiate/route.ts
│   │   │   │   └── confirm/route.ts
│   │   │   ├── admin/
│   │   │   │   ├── login/route.ts
│   │   │   │   ├── orders/route.ts
│   │   │   │   ├── audit/route.ts
│   │   │   │   └── gate-rules/route.ts
│   │   │   └── webhooks/razorpay/route.ts
│   │   ├── dashboard/
│   │   ├── catalog/
│   │   ├── gate-rules/
│   │   ├── audit/
│   │   └── orders/
│   ├── services/
│   │   ├── catalogService.ts
│   │   ├── gateEngine.ts
│   │   ├── paymentChallengeService.ts
│   │   ├── razorpayService.ts
│   │   └── auditLogService.ts
│   ├── prisma/
│   │   └── schema.prisma
│   └── package.json
├── buyer-agent/
│   ├── src/
│   │   ├── run.ts
│   │   ├── reasoning/
│   │   │   └── aiGateway.ts
│   │   ├── client/
│   │   │   └── merchantClient.ts
│   │   └── budgetTracker.ts
│   └── package.json
├── shared/
│   └── types.ts
└── docs/
    └── architecture.md
```

### Development Phases

1. **Phase 1 — Foundations:** Razorpay test account, GitHub repo, folder scaffold, `shared/types.ts` written and agreed. Prisma schema defined and first migration run.
2. **Phase 2 — Merchant core:** catalog endpoint, admin login, dashboard shell (empty states are fine), seed script for 8–10 SKUs.
3. **Phase 3 — Gate engine:** gate rule evaluation logic, built and unit-tested independently of Razorpay and HTTP layers, seeded with a starting rule set.
4. **Phase 4 — Payment flow:** `initiate`/`confirm` endpoints, x402-style challenge object, real Razorpay test-mode order creation and capture, webhook handling.
5. **Phase 5 — Buyer agent:** standalone service scaffolded, AI Gateway wired in, catalog reasoning, purchase attempt logic, budget tracking, recovery-on-rejection logic.
6. **Phase 6 — Audit trail & dashboard polish:** `/audit` and `/orders` pages fully wired to real data, live-updating recent-activity feed, gate-rules page.
7. **Phase 7 — Demo run & recording:** run the full end-to-end scenario including the genuine budget-limit rejection and recovery, record the 5-minute pitch video, finalize the README.

## 4.8a Implementation Note: Tokenized Payment Automation

`executeTokenizedPayment` in `services/razorpayService.ts` uses headless Puppeteer automation against Razorpay's **hosted Checkout v2 UI** to simulate a pre-authorized saved-token charge (see section on payment abstraction). This is fragile by nature — it depends on Razorpay's current DOM structure — and required extensive debugging to get working. Key facts for anyone maintaining this code:

- The correct script is `https://checkout.razorpay.com/v1/checkout.js` — **not** `v1/razorpay.js`, which is an older/different script lacking the `.open()` method on the constructed instance.
- The flow requires, in order: click the Cards radio (`[data-value="card"]`), fill the phone/contact field (`input[name="contact"]`, via keyboard events — React-controlled, `nativeInputValueSetter` alone does not update internal state reliably for this field), click "Continue," fill card fields by `name` (`card.number`, `card.expiry`, `card.cvv`), click the card form's "Continue" button (`type="button"`, not the contact form's `type="submit"` button of the same text), then handle Razorpay's mock bank OTP screen — any random 4–10 digit number succeeds.
- `getBoundingClientRect()` can return `NaN` for coordinates inside Razorpay's iframe in headless Chrome — use `frame.evaluate(() => el.click())` rather than coordinate-based Puppeteer clicks.
- If this breaks again after a Razorpay UI update, re-diagnose with screenshots and full DOM/console logging before guessing at new selectors — this is what worked last time after several failed guesses.

## 4.9 UI, Security, and Final Outcome

### UI Requirements

The dashboard must use a clean, light, operations-console aesthetic with Tailwind CSS — status badges on orders (`COMPLETED`/`REJECTED`/`PENDING`), color-coded actor tags on audit entries (buyer agent / gate engine / razorpay), and a recent-activity feed that updates without requiring a manual page refresh during a live demo run.

### Security Requirements

- All money amounts must be handled as integers (paise), never floating point.
- The Razorpay Key Secret must never be sent to the client or logged.
- The admin session token must be required on every `/api/admin/*` route.
- The gate engine must be the **only** code path permitted to approve a Razorpay order creation call — no route may call `razorpayService` directly without first passing through `gateEngine`.
- Every rejected or flagged request must still be written to the audit log — silent failures are not acceptable.

### Final Expected Outcome

The completed system must let a merchant expose a real catalog, let an independently-built buyer agent autonomously shop against it using only the public API, enforce hard spend and SKU limits through a gate engine before any money moves, settle real Razorpay test-mode payments, and produce a complete audit trail — including one real, unscripted rejection and recovery — all visible in a merchant dashboard, at zero infrastructure cost.

---

# 5. Codex / AI Coding Agent Instructions

The coding agent must:

- Build phase by phase, in the order listed in section 4.8, and report the files created or changed at the end of each phase.
- Never allow `buyer-agent` to import from `merchant-service` or connect to its database — if a task seems to require this, stop and flag it rather than adding the import.
- Keep the gate engine (`services/gateEngine.ts`) as a pure function with no HTTP or database dependency, so it can be unit-tested in isolation.
- Route every payment-approving action through the gate engine — never call `razorpayService` directly from an API route.
- Treat every secret (`RAZORPAY_KEY_SECRET`, admin credential, AI provider keys) as an environment variable, never hard-coded.
- Write one `AuditLogEntry` for every gate decision and every Razorpay call, including rejections.
- Use only the types defined in `shared/types.ts` for anything crossing the `merchant-service`/`buyer-agent` boundary.

---

# 6. Where Each Specification Parameter Shows Up

- **Clarity:** the Core Concept section states the trust boundary in absolute terms ("must not," "only") with no ambiguity about what crosses the service boundary.
- **Completeness:** every layer — schemas, routes, folders, phases, and security rules — is specified before any code is written.
- **Consistency:** `CatalogItem`, `PaymentChallenge`, `GateRule`, and `AuditLogEntry` are named identically in `shared/types.ts`, the Prisma schema, and the API endpoint descriptions.
- **Concrete Technology Choices:** Next.js 14 App Router, Prisma, Razorpay Orders/Payments API, and the named AI providers are locked in section 4.1, not described generically.
- **Structured Sections:** the document is organized so a coding agent can jump straight to "4.6 Backend Architecture" without re-reading the introduction.
- **Phased Delivery:** section 4.8 breaks the build into seven checkpoints, each ending in something runnable or testable.
- **Authoritative Tone:** the Core Concept and Security sections use "must" and "must not" throughout, specifically to prevent the trust-boundary violation that would undermine the entire project's credibility argument.