# PhasonPay AI

Agent-Commerce Infrastructure for Razorpay Merchants — built for the **Razorpay AI Buildathon 2026**, Track 01: AI Growth & Agentic Commerce.

## What It Does

PhasonPay AI lets a merchant expose a product catalog in a machine-readable format, and lets an independently-built AI buyer agent browse that catalog, reason about a shopping goal, and complete a real Razorpay test-mode purchase — with every money-moving decision passing through a bounded, rule-based gate engine before it executes.

The core proof point: **the buyer agent has zero access to the merchant's internal code or database.** It only sees what any third-party AI agent would — a public catalog endpoint and a payment-challenge flow inspired by x402.

## Architecture

```
┌──────────────────────┐          Public API          ┌──────────────────────┐
│                      │  GET /api/catalog             │                      │
│   buyer-agent        │  POST /api/checkout/initiate  │   merchant-service   │
│   (standalone Node)  │  POST /api/checkout/confirm   │   (Next.js 14)      │
│                      │◄─────────────────────────────►│                      │
│  ┌────────────────┐  │                               │  ┌────────────────┐  │
│  │ AI Gateway     │  │                               │  │ Gate Engine    │  │
│  │ Gemini→Groq→OR │  │                               │  │ (pure func)    │  │
│  └────────────────┘  │                               │  └────────────────┘  │
│  ┌────────────────┐  │                               │  ┌────────────────┐  │
│  │ Budget Tracker  │  │                               │  │ Razorpay API   │  │
│  └────────────────┘  │                               │  │ (test mode)    │  │
└──────────────────────┘                               │  └────────────────┘  │
                                                       │  ┌────────────────┐  │
                                                       │  │ PostgreSQL     │  │
                                                       │  │ (Prisma ORM)   │  │
                                                       │  └────────────────┘  │
                                                       └──────────────────────┘
                                                               │
                                                       ┌───────▼──────────────┐
                                                       │  Merchant Dashboard  │
                                                       │  /dashboard /catalog  │
                                                       │  /gate-rules /audit   │
                                                       │  /orders              │
                                                       └──────────────────────┘
```

**Trust boundary:** `buyer-agent` only communicates with `merchant-service` over HTTPS using the types in `shared/types.ts`. Zero imports from `merchant-service` — independently verifiable.

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Language | TypeScript (both services) |
| Merchant service | Next.js 14 (App Router + API routes), Tailwind CSS |
| Buyer agent | Standalone Node.js/TypeScript (separate `package.json`) |
| Database | PostgreSQL via Prisma ORM (merchant-service only) |
| AI layer | Multi-provider AI Gateway: Gemini → Groq → OpenRouter → Together AI (free-tier, with automatic failover) |
| Payments | Razorpay Orders API + Payments API, test mode |

## Setup

### Prerequisites

- Node.js 18+ (for native `fetch`)
- PostgreSQL database (local or hosted)
- Razorpay test account (keys from the Razorpay dashboard)
- Google Chrome (for Puppeteer-based payment automation)
- AI provider API key(s): Gemini, Groq, or OpenRouter (any one is sufficient)

### 1. Clone and install

```bash
git clone <repo-url>
cd phasonpay-ai

# Install merchant-service dependencies
cd merchant-service && npm install

# Install buyer-agent dependencies
cd ../buyer-agent && npm install
```

### 2. Configure environment

**merchant-service/.env**
```env
DATABASE_URL="postgresql://user:password@localhost:5432/phasonpay?schema=public"
DATABASE_URL_UNPOOLED="postgresql://user:password@localhost:5432/phasonpay?schema=public"
RAZORPAY_KEY_ID="rzp_test_..."
RAZORPAY_KEY_SECRET="..."
ADMIN_API_KEY="your-admin-password"
CHROME_PATH="C:/Program Files/Google/Chrome/Application/chrome.exe"
```

**buyer-agent/.env**
```env
MERCHANT_API_URL="http://localhost:3000"
GEMINI_API_KEY="..."
GROQ_API_KEY="..."
OPENROUTER_API_KEY="..."
```

### 3. Set up the database

```bash
cd merchant-service
npx prisma generate
npx prisma db push
npm run db:seed
```

### 4. Start the services

```bash
# Terminal 1: Merchant service (port 3000)
cd merchant-service && npm run dev

# Terminal 2: Buyer agent (port 3001)
cd buyer-agent && npx tsx src/run.ts
```

### 5. Access the dashboard

Open [http://localhost:3000/login](http://localhost:3000/login) and enter the `ADMIN_API_KEY` value you set.

## Demo Scenario

The demo shows a complete agent-commerce cycle: gate rejection → admin adjustment → recovery.

### Step 1: Gate Rejection

The merchant tightens the per-transaction limit (via `/gate-rules`) to something below the cheapest catalog item. The buyer agent runs and every item is rejected by the gate engine — visible in real-time on the `/audit` page.

```
Attempt 1: USB-C Cable (₹2.99) → REJECTED
  "Single transaction of 299 paise exceeds the per-transaction ceiling of 200 paise"
```

### Step 2: Admin Adjustment

The merchant restores the per-transaction limit to a normal value via the `/gate-rules` dashboard.

### Step 3: Recovery

The buyer agent runs again. The same item now passes the gate, completes a real Razorpay test-mode payment, and the order appears as COMPLETED on the `/orders` page.

```
Attempt 1: USB-C Cable (₹2.99) → COMPLETED ✅
  razorpay_payment_id: pay_...
  razorpay_order_id: order_...
```

### Manual Approval Mode

Switch to `manual_approval` mode on the `/gate-rules` page. Orders that pass the gate are held as `PENDING_APPROVAL` instead of auto-executing. The admin approves or rejects them from the pending-approval queue.

## Dashboard Pages

| Page | Description |
|------|-------------|
| `/dashboard` | Summary: total orders, gate rejections, catalog size, live recent-activity feed |
| `/catalog` | Read view of current catalog and stock levels |
| `/gate-rules` | Active rules, payment mode toggle, kill switch, pending-approval queue |
| `/audit` | Full audit log, filterable by actor and outcome, chronological |
| `/orders` | Completed/failed orders with linked audit entries, Sync Orders button |

## API Endpoints

### Public (buyer-agent calls these — no auth)

- `GET /api/catalog` — returns current catalog
- `POST /api/checkout/initiate` — submits `{ catalogItemId, runId }`, returns PaymentChallenge (HTTP 402) or rejection
- `POST /api/checkout/confirm` — submits `{ orderRef }`, triggers Razorpay settlement

### Admin (session-protected)

- `POST /api/admin/login` — login with admin credential
- `GET /api/admin/orders` — list all orders
- `GET /api/admin/audit` — full audit log with filters
- `GET /api/admin/gate-rules` — current rules and settings
- `PUT /api/admin/gate-rules/:id` — update a rule's threshold
- `PUT /api/admin/settings` — update payment mode, kill switch, etc.
- `POST /api/admin/orders/:id/approve` — approve a PENDING_APPROVAL order
- `POST /api/admin/orders/:id/reject` — reject a PENDING_APPROVAL order

### Internal

- `POST /api/webhooks/razorpay` — Razorpay payment status callback

## Project Structure

```
phasonpay-ai/
├── merchant-service/
│   ├── app/
│   │   ├── api/           # API routes (public, admin, webhook)
│   │   ├── components/    # Shared UI components (Nav)
│   │   ├── dashboard/     # /dashboard page
│   │   ├── catalog/       # /catalog page
│   │   ├── gate-rules/    # /gate-rules page
│   │   ├── audit/         # /audit page
│   │   ├── orders/        # /orders page
│   │   └── login/         # /login page
│   ├── services/          # Business logic (gate engine, Razorpay, etc.)
│   ├── lib/               # Auth helpers
│   ├── prisma/            # Schema, seed script
│   └── package.json
├── buyer-agent/
│   ├── src/
│   │   ├── reasoning/     # AI Gateway (multi-provider, failover)
│   │   ├── client/        # Public API client
│   │   ├── run.ts         # Orchestrator + HTTP server
│   │   └── budgetTracker.ts
│   └── package.json
├── shared/
│   └── types.ts           # Public contract types
└── docs/
    └── architecture.md    # Full specification
```

## License

MIT
