// src/run.ts
// Phase 5 — Buyer agent orchestrator + minimal HTTP server.
//
// POST /run           — accepts { brief: BuyerBrief }, starts a run, returns { runId, status }
// GET  /run/:runId/status — returns current run status
//
// Orchestrator flow:
//   1. Fetch catalog from merchant-service public API
//   2. AI gateway picks best item against the brief
//   3. Check budget → if can't afford, ask AI to re-pick cheaper (up to 3 attempts)
//   4. POST /api/checkout/initiate → get PaymentChallenge
//   5. POST /api/checkout/confirm → completed order
//   6. On gate rejection or failure → re-evaluate remaining catalog, retry cheaper

import "dotenv/config";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { selectItem } from "./reasoning/aiGateway.js";
import { fetchCatalog, initiateCheckout, confirmCheckout } from "./client/merchantClient.js";
import { BudgetTracker } from "./budgetTracker.js";
import type { BuyerBrief, CatalogItem } from "shared/types";

// ── Configuration ──────────────────────────────────────────────────────────

const MERCHANT_SERVICE_URL = process.env.MERCHANT_SERVICE_URL || "http://localhost:3000";
const SERVER_PORT = parseInt(process.env.BUYER_AGENT_PORT || "3001", 10);

const MAX_PURCHASE_ATTEMPTS = 3;

// ── Run State ──────────────────────────────────────────────────────────────

export type RunStatus = "pending" | "running" | "completed" | "failed";

export interface RunState {
  runId: string;
  status: RunStatus;
  brief: BuyerBrief;
  startedAt: string;
  endedAt?: string;
  result?: RunResult;
  error?: string;
}

export interface PurchaseAttempt {
  catalogItemId: string;
  catalogItemName: string;
  amount: number;
  status: "initiated" | "confirmed" | "rejected" | "failed";
  orderRef?: string;
  razorpayOrderId?: string;
  razorpayPaymentId?: string;
  error?: string;
}

export interface RunResult {
  runId: string;
  budget: { initial: number; remaining: number; spent: number };
  attempts: PurchaseAttempt[];
  completedOrders: number;
  rejectedOrders: number;
  finalStatus: string;
}

const runs = new Map<string, RunState>();

// ── Core Orchestrator ──────────────────────────────────────────────────────

async function runAgent(runId: string, brief: BuyerBrief): Promise<RunResult> {
  const budget = new BudgetTracker(brief.budget);
  const attempts: PurchaseAttempt[] = [];
  let catalog: CatalogItem[] = [];

  console.log(`\n${"=".repeat(60)}`);
  console.log(`[run:${runId}] Starting buyer agent run`);
  console.log(`  Budget: ₹${(brief.budget / 100).toFixed(2)} (${brief.budget} paise)`);
  console.log(`  Shopping list: ${brief.shoppingList.length > 0 ? brief.shoppingList.join(", ") : "(any)"}`);
  console.log(`${"=".repeat(60)}\n`);

  // ── Step 1: Fetch catalog ──────────────────────────────────────────────
  console.log(`[run:${runId}] Fetching catalog from ${MERCHANT_SERVICE_URL}...`);
  catalog = await fetchCatalog(MERCHANT_SERVICE_URL);
  console.log(`[run:${runId}] Catalog has ${catalog.length} items`);

  // Filter to items with stock > 0
  const availableCatalog = catalog.filter((item) => item.stock > 0);
  console.log(`[run:${runId}] ${availableCatalog.length} items in stock`);

  if (availableCatalog.length === 0) {
    throw new Error("No items available in catalog (all out of stock)");
  }

  // ── Step 2-6: Purchase loop (up to MAX_PURCHASE_ATTEMPTS) ─────────────
  let workingCatalog = [...availableCatalog];

  for (let attempt = 0; attempt < MAX_PURCHASE_ATTEMPTS; attempt++) {
    const attemptNum = attempt + 1;
    console.log(`\n[run:${runId}] ── Attempt ${attemptNum}/${MAX_PURCHASE_ATTEMPTS} ──`);

    // Show the AI the FULL working catalog — let it pick the best match.
    // Budget and gate checks happen AFTER selection, triggering retry if needed.
    if (workingCatalog.length === 0) {
      console.log(
        `[run:${runId}] No items left to try`
      );
      break;
    }

    // ── AI picks the best item from full catalog ────────────────────────
    // NOTE: We intentionally do NOT pass the real budget to the AI.
    // The AI picks purely based on the shopping brief. Budget and gate
    // checks happen AFTER selection — if too expensive, we retry cheaper.
    const adjustedBrief: BuyerBrief = {
      ...brief,
      budget: Number.MAX_SAFE_INTEGER,
    };

    let selection;
    try {
      selection = await selectItem(adjustedBrief, workingCatalog, {
        geminiApiKey: process.env.GEMINI_API_KEY,
        groqApiKey: process.env.GROQ_API_KEY,
        openrouterApiKey: process.env.OPENROUTER_API_KEY,
        togetherApiKey: process.env.TOGETHER_API_KEY,
      });
    } catch (err) {
      console.error(`[run:${runId}] AI gateway error:`, err);
      // Fall back to cheapest item in working catalog
      const cheapest = workingCatalog.reduce((a, b) =>
        a.priceInPaise < b.priceInPaise ? a : b
      );
      selection = { itemId: cheapest.id, reason: "AI failed — fallback to cheapest" };
    }

    const selectedItem = workingCatalog.find((item) => item.id === selection.itemId);
    if (!selectedItem) {
      console.error(`[run:${runId}] AI returned unknown itemId: ${selection.itemId}`);
      break;
    }

    console.log(
      `[run:${runId}] AI selected: "${selectedItem.name}" — ₹${(selectedItem.priceInPaise / 100).toFixed(2)}`
    );
    console.log(`[run:${runId}] Reason: ${selection.reason}`);

    // ── Budget check ───────────────────────────────────────────────────
    if (!budget.canAfford(selectedItem.priceInPaise)) {
      console.log(
        `[run:${runId}] Can't afford "${selectedItem.name}" — budget remaining: ₹${(budget.getRemaining() / 100).toFixed(2)}`
      );
      // Remove this item from working catalog and retry
      workingCatalog = workingCatalog.filter((i) => i.id !== selectedItem.id);
      continue;
    }

    const purchaseAttempt: PurchaseAttempt = {
      catalogItemId: selectedItem.id,
      catalogItemName: selectedItem.name,
      amount: selectedItem.priceInPaise,
      status: "initiated",
    };

    // ── Initiate checkout ──────────────────────────────────────────────
    console.log(`[run:${runId}] Initiating checkout for "${selectedItem.name}"...`);
    let initiateResult;
    try {
      initiateResult = await initiateCheckout(MERCHANT_SERVICE_URL, selectedItem.id, runId);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`[run:${runId}] Checkout initiate failed: ${msg}`);
      purchaseAttempt.status = "failed";
      purchaseAttempt.error = msg;
      attempts.push(purchaseAttempt);
      break;
    }

    // ── Handle initiate response ───────────────────────────────────────
    if (!initiateResult.success) {
      const errorMsg = initiateResult.error || "Unknown error";
      console.log(`[run:${runId}] Gate rejected: ${errorMsg}`);
      purchaseAttempt.status = "rejected";
      purchaseAttempt.error = errorMsg;
      attempts.push(purchaseAttempt);

      // Remove this item from working catalog and retry with a cheaper one
      workingCatalog = workingCatalog.filter((i) => i.id !== selectedItem.id);
      console.log(`[run:${runId}] Will try a different item...`);
      continue;
    }

    // PENDING_APPROVAL mode — order created but not yet paid
    if (initiateResult.order?.status === "PENDING_APPROVAL") {
      console.log(
        `[run:${runId}] Order PENDING_APPROVAL (manual mode) — waiting for admin`
      );
      purchaseAttempt.status = "initiated";
      purchaseAttempt.orderRef = initiateResult.order.id;
      attempts.push(purchaseAttempt);
      break;
    }

    // Got a PaymentChallenge — confirm it
    const challenge = initiateResult.challenge;
    if (!challenge?.orderRef) {
      console.log(`[run:${runId}] No challenge in response — unexpected`);
      purchaseAttempt.status = "failed";
      purchaseAttempt.error = "No challenge returned";
      attempts.push(purchaseAttempt);
      break;
    }

    purchaseAttempt.orderRef = challenge.orderRef;
    console.log(
      `[run:${runId}] PaymentChallenge received — orderRef: ${challenge.orderRef}, amount: ${challenge.amount} paise`
    );

    // ── Confirm checkout ───────────────────────────────────────────────
    console.log(`[run:${runId}] Confirming checkout...`);
    let confirmResult;
    try {
      confirmResult = await confirmCheckout(MERCHANT_SERVICE_URL, challenge.orderRef);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`[run:${runId}] Checkout confirm failed: ${msg}`);
      purchaseAttempt.status = "failed";
      purchaseAttempt.error = msg;
      attempts.push(purchaseAttempt);
      break;
    }

    if (confirmResult.success && confirmResult.order) {
      purchaseAttempt.status = "confirmed";
      purchaseAttempt.razorpayOrderId = confirmResult.order.razorpayOrderId;
      purchaseAttempt.razorpayPaymentId = confirmResult.order.razorpayPaymentId;

      // Deduct from budget
      budget.deduct(selectedItem.priceInPaise);

      console.log(`[run:${runId}] ✅ PURCHASE CONFIRMED`);
      console.log(`  Item: "${selectedItem.name}" — ₹${(selectedItem.priceInPaise / 100).toFixed(2)}`);
      console.log(`  razorpayOrderId:   ${confirmResult.order.razorpayOrderId}`);
      console.log(`  razorpayPaymentId: ${confirmResult.order.razorpayPaymentId}`);
      console.log(`  Budget remaining:  ₹${(budget.getRemaining() / 100).toFixed(2)}`);

      attempts.push(purchaseAttempt);
      break; // Success — exit loop
    } else {
      console.log(`[run:${runId}] Confirm returned failure: ${confirmResult.error}`);
      purchaseAttempt.status = "failed";
      purchaseAttempt.error = confirmResult.error || "Confirm failed";
      attempts.push(purchaseAttempt);
      break;
    }
  }

  // ── Build result ──────────────────────────────────────────────────────
  const completedOrders = attempts.filter((a) => a.status === "confirmed").length;
  const rejectedOrders = attempts.filter(
    (a) => a.status === "rejected" || a.status === "failed"
  ).length;

  const result: RunResult = {
    runId,
    budget: budget.snapshot(),
    attempts,
    completedOrders,
    rejectedOrders,
    finalStatus: completedOrders > 0 ? "completed" : "failed",
  };

  console.log(`\n${"=".repeat(60)}`);
  console.log(`[run:${runId}] Run complete`);
  console.log(`  Purchases completed: ${completedOrders}`);
  console.log(`  Rejections/failures: ${rejectedOrders}`);
  console.log(`  Budget: spent ₹${(result.budget.spent / 100).toFixed(2)}, remaining ₹${(result.budget.remaining / 100).toFixed(2)}`);
  console.log(`${"=".repeat(60)}\n`);

  return result;
}

// ── HTTP Server ────────────────────────────────────────────────────────────

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks).toString()));
    req.on("error", reject);
  });
}

function sendJson(res: ServerResponse, status: number, data: unknown): void {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(data));
}

function parseRoute(method: string | undefined, url: string | undefined): { route: string; param?: string } | null {
  if (!method || !url) return null;
  if (method !== "POST" && method !== "GET") return null;

  const path = url.split("?")[0];

  // POST /run
  if (method === "POST" && path === "/run") {
    return { route: "POST /run" };
  }

  // GET /run/:runId/status
  const statusMatch = path.match(/^\/run\/([^/]+)\/status$/);
  if (method === "GET" && statusMatch) {
    return { route: "GET /run/:runId/status", param: statusMatch[1] };
  }

  // GET /health
  if (method === "GET" && path === "/health") {
    return { route: "GET /health" };
  }

  return null;
}

async function handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const route = parseRoute(req.method, req.url);

  if (!route) {
    sendJson(res, 404, { error: "Not found" });
    return;
  }

  try {
    switch (route.route) {
      case "POST /run": {
        const body = await readBody(req);
        let brief: BuyerBrief;
        try {
          const parsed = JSON.parse(body);
          brief = parsed.brief || parsed;
        } catch {
          sendJson(res, 400, { error: "Invalid JSON" });
          return;
        }

        if (!brief || typeof brief.budget !== "number" || brief.budget <= 0) {
          sendJson(res, 400, {
            error: "brief.budget is required and must be a positive number (in paise)",
          });
          return;
        }

        if (!Array.isArray(brief.shoppingList)) {
          brief.shoppingList = [];
        }

        const runId = `run-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        const state: RunState = {
          runId,
          status: "running",
          brief,
          startedAt: new Date().toISOString(),
        };
        runs.set(runId, state);

        sendJson(res, 202, { runId, status: "running" });

        // Run async — don't await
        runAgent(runId, brief)
          .then((result) => {
            state.status = result.finalStatus as RunStatus;
            state.endedAt = new Date().toISOString();
            state.result = result;
            console.log(`[run:${runId}] Async run finished: ${state.status}`);
          })
          .catch((err) => {
            state.status = "failed";
            state.endedAt = new Date().toISOString();
            state.error = err instanceof Error ? err.message : String(err);
            console.error(`[run:${runId}] Async run failed:`, err);
          });
        break;
      }

      case "GET /run/:runId/status": {
        const runId = route.param!;
        const state = runs.get(runId);
        if (!state) {
          sendJson(res, 404, { error: `Run ${runId} not found` });
          return;
        }
        sendJson(res, 200, {
          runId: state.runId,
          status: state.status,
          startedAt: state.startedAt,
          endedAt: state.endedAt,
          result: state.result,
          error: state.error,
        });
        break;
      }

      case "GET /health": {
        sendJson(res, 200, { status: "ok", runs: runs.size });
        break;
      }
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[server] Error handling ${req.method} ${req.url}: ${msg}`);
    sendJson(res, 500, { error: "Internal server error" });
  }
}

// ── CLI entry point ────────────────────────────────────────────────────────

function main(): void {
  const server = createServer(handleRequest);

  server.listen(SERVER_PORT, "0.0.0.0", () => {
    console.log(`\n[buyer-agent] Server listening on http://localhost:${SERVER_PORT}`);
    console.log(`[buyer-agent] Merchant service: ${MERCHANT_SERVICE_URL}`);
    console.log(`[buyer-agent] POST /run — start a shopping run`);
    console.log(`[buyer-agent] GET  /run/:runId/status — check run status`);
    console.log(`[buyer-agent] GET  /health — health check\n`);
  });
}

// Only start the server when run directly (not when imported)
const isMainModule = process.argv[1]?.endsWith("run.ts") || process.argv[1]?.endsWith("run.js");
if (isMainModule) {
  main();
}

export { runAgent, runs };
