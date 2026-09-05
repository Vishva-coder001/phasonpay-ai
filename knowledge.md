# knowledge.md

Guidance for Codebuff when working in this repository.

## Project Overview

PhasonPay AI — agent-commerce infrastructure for Razorpay merchants, built for the Razorpay AI Buildathon 2026, Track 01 (AI Growth & Agentic Commerce).

Two independent services:
1. **merchant-service** — catalog, gate/rules engine, Razorpay integration, admin dashboard.
2. **buyer-agent** — a standalone AI client that autonomously shops against merchant-service using only its public API.

Full spec: see `docs/architecture.md` before starting any phase of work.

## Tech Stack

- TypeScript throughout
- merchant-service: Next.js 14 (App Router + API routes), PostgreSQL via Prisma, Tailwind CSS
- buyer-agent: standalone Node.js/TypeScript service, own package.json
- AI layer (buyer-agent only): multi-provider gateway — Gemini, Groq, OpenRouter, Together AI, free-tier with failover
- Payments: Razorpay Orders API + Payments API, test mode only

## THE RULE THAT MUST NEVER BE BROKEN

`buyer-agent` must NEVER:
- import any file from `merchant-service/`
- connect to merchant-service's database
- read merchant-service's environment variables
- learn gate rule thresholds from anywhere except a live API rejection response

The ONLY communication path between the two services is HTTPS calls using types defined in `shared/types.ts`.

If a task seems to require crossing this boundary, STOP and flag it instead of adding the import.

## Payment Modes (both required, merchant-selectable)

- `autonomous` — gate engine auto-approves/rejects, zero human involvement.
- `manual_approval` — every approvable request is held as `PENDING_APPROVAL` until an admin explicitly approves it from the dashboard. Razorpay is never called until that approval happens.

Both modes must work. Do not build only one and call it done.

## Malfunction Safeguards (mandatory in Phase 3, both payment modes)

None of these may use an LLM call — they must be plain, deterministic, testable logic:
- Hard-coded max spend per transaction and per run (values the buyer agent never sees or sets)
- Max transaction count per run
- Idempotency check on `orderRef` before ever calling Razorpay
- Price/SKU match against the live catalog (exact lookup, not AI judgment)
- Kill switch ("pause all agent payments") checked before every approval, auto-trips on consecutive rejections
- Authorize-then-capture with Razorpay where possible, so flagged transactions are voidable

## Working Process

1. Read `docs/architecture.md` for the current phase's schemas and routes before writing code.
2. Build one phase at a time, in the order listed in the spec's Development Phases section.
3. Report the files created or changed at the end of each phase.
4. Keep `services/gateEngine.ts` a pure function — no HTTP or database dependency — so it stays independently testable.
5. Route every payment-approving action through the gate engine — never call the Razorpay service directly from an API route.
6. Never hard-code secrets — everything sensitive is an environment variable.
7. Write one AuditLogEntry for every gate decision and every Razorpay call, including rejections.