// services/__tests__/gateEngine.test.ts
// Unit tests for the pure gate engine — run with: npx tsx services/__tests__/gateEngine.test.ts
// No test framework required — plain assertions with a minimal test harness.

import { evaluateGate, buildGateInput, evaluateGateWithAudit } from "../gateEngine";
import type { GateInput } from "../gateEngine";
import type { CatalogItem, GateRule, MerchantSettings } from "../../../shared/types";

// ── Test fixtures ───────────────────────────────────────────────────────────

const CATALOG_ITEMS: CatalogItem[] = [
  {
    id: "item-1",
    name: "USB-C Cable",
    priceInPaise: 299,
    currency: "INR",
    category: "Cables",
    attributes: {},
    stock: 100,
  },
  {
    id: "item-2",
    name: "65W Charger",
    priceInPaise: 1499,
    currency: "INR",
    category: "Chargers",
    attributes: {},
    stock: 50,
  },
];

const DEFAULT_SETTINGS: MerchantSettings = {
  id: "settings-1",
  paymentMode: "autonomous",
  maxSpendPerTxn: 500000, // ₹5,000
  maxSpendPerRun: 2000000, // ₹20,000
  maxTxnPerRun: 5,
  killSwitchActive: false,
  consecutiveRejectionLimit: 3,
};

function makeInput(overrides: Partial<GateInput> = {}): GateInput {
  return {
    catalogItems: CATALOG_ITEMS,
    gateRules: [],
    settings: { ...DEFAULT_SETTINGS },
    orderRef: "ref-001",
    settledOrderRefs: new Set(),
    amountInPaise: 299,
    catalogItemId: "item-1",
    runTxnCount: 0,
    runTotalSpend: 0,
    consecutiveRejections: 0,
    ...overrides,
  };
}

// ── Test harness ────────────────────────────────────────────────────────────

let passed = 0;
let failed = 0;

function assert(condition: boolean, message: string) {
  if (condition) {
    passed++;
    console.log(`  ✓ ${message}`);
  } else {
    failed++;
    console.error(`  ✗ FAIL: ${message}`);
  }
}

function assertEqual<T>(actual: T, expected: T, message: string) {
  if (actual === expected) {
    passed++;
    console.log(`  ✓ ${message}`);
  } else {
    failed++;
    console.error(`  ✗ FAIL: ${message} — expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

// ── Tests ───────────────────────────────────────────────────────────────────

console.log("\n=== Gate Engine Unit Tests ===\n");

// ── 1. Normal approval ──────────────────────────────────────────────────────
console.log("1. Normal approval");
{
  const result = evaluateGate(makeInput());
  assertEqual(result.approved, true, "request is approved");
  assertEqual(result.reason, "All gate checks passed — approved for payment", "reason confirms approval");
  assert(!result.pendingApproval, "no pending approval flag");
  assert(!result.flagged, "no flagged status");
  assert(!result.killSwitchTripped, "kill switch not tripped");
}

// ── 2. SKU not found ────────────────────────────────────────────────────────
console.log("\n2. SKU not found");
{
  const result = evaluateGate(makeInput({ catalogItemId: "nonexistent-item" }));
  assertEqual(result.approved, false, "request is rejected");
  assert(result.reason.includes("not found"), `reason mentions SKU not found: "${result.reason}"`);
  assert(result.reason.includes("nonexistent-item"), "reason includes the bad SKU ID");
}

// ── 3. Price mismatch ───────────────────────────────────────────────────────
console.log("\n3. Price mismatch");
{
  const result = evaluateGate(makeInput({ amountInPaise: 500 }));
  assertEqual(result.approved, false, "request is rejected");
  assert(result.reason.includes("Price mismatch"), `reason mentions price mismatch: "${result.reason}"`);
  assert(result.reason.includes("500"), "reason mentions the requested price");
  assert(result.reason.includes("299"), "reason mentions the catalog price");
}

// ── 4. Kill switch active ───────────────────────────────────────────────────
console.log("\n4. Kill switch active");
{
  const settings = { ...DEFAULT_SETTINGS, killSwitchActive: true };
  const result = evaluateGate(makeInput({ settings }));
  assertEqual(result.approved, false, "request is rejected");
  assert(result.reason.includes("Kill switch"), `reason mentions kill switch: "${result.reason}"`);
}

// ── 5. Idempotency — already settled ────────────────────────────────────────
console.log("\n5. Idempotency — already settled");
{
  const settledOrderRefs = new Set(["ref-001"]);
  const result = evaluateGate(makeInput({ settledOrderRefs }));
  assertEqual(result.approved, false, "request is rejected");
  assert(result.reason.includes("already been settled"), `reason mentions already settled: "${result.reason}"`);
  assert(result.reason.includes("ref-001"), "reason includes the orderRef");
}

// ── 6. maxSpendPerTxn exceeded ──────────────────────────────────────────────
console.log("\n6. maxSpendPerTxn exceeded");
{
  const settings = { ...DEFAULT_SETTINGS, maxSpendPerTxn: 100 }; // very low ceiling
  const result = evaluateGate(makeInput({ settings }));
  assertEqual(result.approved, false, "request is rejected");
  assert(result.reason.includes("per-transaction ceiling"), `reason mentions per-transaction ceiling: "${result.reason}"`);
}

// ── 7. maxSpendPerRun exceeded ──────────────────────────────────────────────
console.log("\n7. maxSpendPerRun exceeded");
{
  // Already spent 1999 paise, item costs 299, ceiling is 2000
  const result = evaluateGate(makeInput({
    runTotalSpend: 1999,
    amountInPaise: 299,
    settings: { ...DEFAULT_SETTINGS, maxSpendPerRun: 2000 },
  }));
  assertEqual(result.approved, false, "request is rejected");
  assert(result.reason.includes("per-run ceiling"), `reason mentions per-run ceiling: "${result.reason}"`);
  assert(result.reason.includes("2298"), "reason mentions projected total");
}

// ── 8. maxTxnPerRun exceeded ────────────────────────────────────────────────
console.log("\n8. maxTxnPerRun exceeded");
{
  const settings = { ...DEFAULT_SETTINGS, maxTxnPerRun: 3 };
  const result = evaluateGate(makeInput({ runTxnCount: 3, settings }));
  assertEqual(result.approved, false, "request is rejected");
  assert(result.reason.includes("transactions per run"), `reason mentions transaction limit: "${result.reason}"`);
}

// ── 9. SKU whitelist — allowed ──────────────────────────────────────────────
console.log("\n9. SKU whitelist — item allowed");
{
  const gateRules: GateRule[] = [
    {
      id: "rule-1",
      type: "sku_whitelist",
      threshold: ["item-1", "item-2"],
      actionOnFail: "reject",
    },
  ];
  const result = evaluateGate(makeInput({ gateRules }));
  assertEqual(result.approved, true, "request is approved");
}

// ── 10. SKU whitelist — rejected ────────────────────────────────────────────
console.log("\n10. SKU whitelist — item rejected");
{
  const gateRules: GateRule[] = [
    {
      id: "rule-1",
      type: "sku_whitelist",
      threshold: ["item-2"], // item-1 not in whitelist
      actionOnFail: "reject",
    },
  ];
  const result = evaluateGate(makeInput({ gateRules }));
  assertEqual(result.approved, false, "request is rejected");
  assert(result.reason.includes("whitelist"), `reason mentions whitelist: "${result.reason}"`);
}

// ── 11. SKU whitelist — flagged for review ──────────────────────────────────
console.log("\n11. SKU whitelist — flagged for review");
{
  const gateRules: GateRule[] = [
    {
      id: "rule-1",
      type: "sku_whitelist",
      threshold: ["item-2"],
      actionOnFail: "flag_for_review",
    },
  ];
  const result = evaluateGate(makeInput({ gateRules }));
  assertEqual(result.approved, false, "request is not approved");
  assertEqual(result.flagged, true, "request is flagged");
  assert(result.reason.includes("flagged for review"), `reason mentions flagged: "${result.reason}"`);
}

// ── 12. Manual approval mode ────────────────────────────────────────────────
console.log("\n12. Manual approval mode");
{
  const settings = { ...DEFAULT_SETTINGS, paymentMode: "manual_approval" as const };
  const result = evaluateGate(makeInput({ settings }));
  assertEqual(result.approved, false, "request is not auto-approved");
  assertEqual(result.pendingApproval, true, "request is pending approval");
  assert(result.reason.includes("manual"), `reason mentions manual approval: "${result.reason}"`);
}

// ── 13. Consecutive rejection — normal increment ───────────────────────────
console.log("\n13. Consecutive rejection — normal increment");
{
  const result = evaluateGate(makeInput({
    consecutiveRejections: 1,
    catalogItemId: "nonexistent",
  }));
  assertEqual(result.approved, false, "request is rejected");
  assertEqual(result.consecutiveRejections, 2, "consecutive count incremented to 2");
  assert(!result.killSwitchTripped, "kill switch not tripped yet");
}

// ── 14. Consecutive rejection — auto-trip kill switch ──────────────────────
console.log("\n14. Consecutive rejection — auto-trip kill switch");
{
  const settings = { ...DEFAULT_SETTINGS, consecutiveRejectionLimit: 3 };
  const result = evaluateGate(makeInput({
    settings,
    consecutiveRejections: 2, // already 2 rejections, this will be 3rd
    catalogItemId: "nonexistent",
  }));
  assertEqual(result.approved, false, "request is rejected");
  assertEqual(result.consecutiveRejections, 3, "consecutive count is 3");
  assertEqual(result.killSwitchTripped, true, "kill switch auto-tripped");
}

// ── 15. Consecutive rejection — no trip when kill switch already active ─────
console.log("\n15. No double-trip when kill switch already active");
{
  const settings = { ...DEFAULT_SETTINGS, killSwitchActive: true, consecutiveRejectionLimit: 3 };
  const result = evaluateGate(makeInput({
    settings,
    consecutiveRejections: 2,
    catalogItemId: "nonexistent",
  }));
  assertEqual(result.approved, false, "request is rejected");
  assertEqual(result.killSwitchTripped, undefined, "kill switch not re-tripped (already active)");
}

// ── 16. evaluateGateWithAudit wrapper ──────────────────────────────────────
console.log("\n16. evaluateGateWithAudit wrapper");
{
  const { decision, auditEntry } = evaluateGateWithAudit(makeInput());
  assertEqual(decision.approved, true, "decision is approved");
  assertEqual(auditEntry.actor, "gate_engine", "audit actor is gate_engine");
  assertEqual(auditEntry.decision, "approved", "audit decision is approved");
}

// ── 17. evaluateGateWithAudit — rejection entry ────────────────────────────
console.log("\n17. evaluateGateWithAudit — rejection entry");
{
  const { decision, auditEntry } = evaluateGateWithAudit(makeInput({
    catalogItemId: "nonexistent",
  }));
  assertEqual(decision.approved, false, "decision is rejected");
  assertEqual(auditEntry.decision, "rejected", "audit decision is rejected");
  assert(auditEntry.reason.includes("not found"), "audit reason matches rejection");
}

// ── 18. buildGateInput helper ──────────────────────────────────────────────
console.log("\n18. buildGateInput helper");
{
  const input = buildGateInput(
    CATALOG_ITEMS,
    [],
    DEFAULT_SETTINGS,
    {
      orderRef: "ref-100",
      amountInPaise: 299,
      catalogItemId: "item-1",
      runTxnCount: 2,
      runTotalSpend: 598,
      consecutiveRejections: 0,
    },
    new Set(["ref-000"])
  );
  assertEqual(input.orderRef, "ref-100", "orderRef set correctly");
  assertEqual(input.runTxnCount, 2, "runTxnCount set correctly");
  assertEqual(input.settledOrderRefs.has("ref-000"), true, "settledOrderRefs populated");
  assertEqual(input.settledOrderRefs.has("ref-100"), false, "new orderRef not in settled set");
}

// ── 19. Check order — price check before kill switch ───────────────────────
console.log("\n19. Check order — price mismatch is caught before kill switch");
{
  const settings = { ...DEFAULT_SETTINGS, killSwitchActive: true };
  const result = evaluateGate(makeInput({
    settings,
    amountInPaise: 500, // price mismatch
  }));
  // Price mismatch (check 1) runs before kill switch (check 2)
  assert(result.reason.includes("Price mismatch"), "price mismatch is caught first");
}

// ── Summary ─────────────────────────────────────────────────────────────────

console.log(`\n${"=".repeat(40)}`);
console.log(`Results: ${passed} passed, ${failed} failed`);
console.log(`${"=".repeat(40)}\n`);

if (failed > 0) {
  process.exit(1);
}
