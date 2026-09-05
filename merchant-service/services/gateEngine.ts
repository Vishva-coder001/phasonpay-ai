// services/gateEngine.ts
// Phase 3 — Pure, stateless gate engine.
// Takes a purchase request + current state, returns approve/reject/flag decision.
// Zero HTTP or database dependency — independently testable with plain objects.

import type {
  CatalogItem,
  GateDecision,
  GateRule,
  MerchantSettings,
} from "../../shared/types";

// ── Input Type (merchant-internal, NOT in shared/) ──────────────────────────

export interface GateInput {
  /** Current catalog items for price/SKU lookup */
  catalogItems: CatalogItem[];
  /** Active gate rules */
  gateRules: GateRule[];
  /** Merchant settings (payment mode, ceilings, kill switch, rejection limit) */
  settings: MerchantSettings;
  /** Idempotency key for this purchase request */
  orderRef: string;
  /** Set of orderRefs that have already been settled (for idempotency check) */
  settledOrderRefs: Set<string>;
  /** Amount in paise claimed by the buyer agent */
  amountInPaise: number;
  /** Catalog item ID being purchased */
  catalogItemId: string;
  /** Number of transactions already completed in this run */
  runTxnCount: number;
  /** Total paise spent across all transactions in this run */
  runTotalSpend: number;
  /** Current streak of consecutive gate_engine rejections in this run */
  consecutiveRejections: number;
}

// ── Extended Decision (includes state updates for the caller to persist) ─────

export interface GateResult extends GateDecision {
  /** Updated consecutive rejection count (caller should persist) */
  consecutiveRejections?: number;
  /** True if the kill switch was auto-tripped this evaluation */
  killSwitchTripped?: boolean;
  /** True if request should be held for manual approval (not a rejection) */
  pendingApproval?: boolean;
}

// ── Core Pure Function ──────────────────────────────────────────────────────

/**
 * Evaluates a purchase request against the active rule set and merchant settings.
 *
 * Check order (matching spec section 4.2b):
 *   1. Price/SKU sanity — reject if SKU missing or price doesn't match catalog
 *   2. Kill switch — reject everything if killSwitchActive
 *   3. Idempotency — reject if orderRef already settled
 *   4. maxSpendPerTxn — reject if single transaction exceeds ceiling
 *   5. maxSpendPerRun — reject if cumulative run spend would exceed ceiling
 *   6. maxTxnPerRun — reject if run transaction count at limit
 *   7. SKU whitelist — reject if item not in whitelist (when rule exists)
 *   8. Manual approval mode — hold if mode is manual_approval (not a rejection)
 *   9. Approved
 *
 * Returns a GateResult with the decision plus state updates for the caller
 * to persist (consecutiveRejections, killSwitchTripped).
 */
export function evaluateGate(input: GateInput): GateResult {
  const { settings } = input;

  // ── Check 1: Price/SKU sanity ──────────────────────────────────────────────
  const catalogItem = input.catalogItems.find(
    (item) => item.id === input.catalogItemId
  );

  if (!catalogItem) {
    return reject(
      `SKU "${input.catalogItemId}" not found in catalog`,
      input.consecutiveRejections,
      settings
    );
  }

  if (input.amountInPaise !== catalogItem.priceInPaise) {
    return reject(
      `Price mismatch: requested ${input.amountInPaise} paise but catalog lists ${catalogItem.priceInPaise} paise for "${catalogItem.name}"`,
      input.consecutiveRejections,
      settings
    );
  }

  // ── Check 2: Kill switch ───────────────────────────────────────────────────
  if (settings.killSwitchActive) {
    return reject(
      "Kill switch is active — all agent payments are paused",
      input.consecutiveRejections,
      settings
    );
  }

  // ── Check 3: Idempotency ───────────────────────────────────────────────────
  if (input.settledOrderRefs.has(input.orderRef)) {
    return reject(
      `OrderRef "${input.orderRef}" has already been settled — duplicate request rejected`,
      input.consecutiveRejections,
      settings
    );
  }

  // ── Check 4: maxSpendPerTxn ────────────────────────────────────────────────
  if (input.amountInPaise > settings.maxSpendPerTxn) {
    return reject(
      `Single transaction of ${input.amountInPaise} paise exceeds the per-transaction ceiling of ${settings.maxSpendPerTxn} paise`,
      input.consecutiveRejections,
      settings
    );
  }

  // ── Check 5: maxSpendPerRun ────────────────────────────────────────────────
  const projectedTotal = input.runTotalSpend + input.amountInPaise;
  if (projectedTotal > settings.maxSpendPerRun) {
    return reject(
      `Cumulative run spend of ${projectedTotal} paise would exceed the per-run ceiling of ${settings.maxSpendPerRun} paise (already spent ${input.runTotalSpend} paise)`,
      input.consecutiveRejections,
      settings
    );
  }

  // ── Check 6: maxTxnPerRun ──────────────────────────────────────────────────
  if (input.runTxnCount >= settings.maxTxnPerRun) {
    return reject(
      `Run transaction count of ${input.runTxnCount} has reached the limit of ${settings.maxTxnPerRun} transactions per run`,
      input.consecutiveRejections,
      settings
    );
  }

  // ── Check 7: SKU whitelist ─────────────────────────────────────────────────
  const whitelistRule = input.gateRules.find((r) => r.type === "sku_whitelist");
  if (whitelistRule) {
    const allowedSKUs = whitelistRule.threshold as string[];
    if (!allowedSKUs.includes(input.catalogItemId)) {
      const action = whitelistRule.actionOnFail;
      if (action === "flag_for_review") {
        return {
          approved: false,
          flagged: true,
          reason: `SKU "${input.catalogItemId}" is not in the active whitelist — flagged for review`,
        };
      }
      return reject(
        `SKU "${input.catalogItemId}" is not in the active whitelist`,
        input.consecutiveRejections,
        settings
      );
    }
  }

  // ── Check 8: Manual approval mode ──────────────────────────────────────────
  if (settings.paymentMode === "manual_approval") {
    return {
      approved: false,
      pendingApproval: true,
      reason:
        "Request held for manual admin approval (payment mode: manual_approval)",
    };
  }

  // ── Check 9: Approved ──────────────────────────────────────────────────────
  return {
    approved: true,
    reason: "All gate checks passed — approved for payment",
  };
}

// ── Internal Helpers ────────────────────────────────────────────────────────

/**
 * Builds a rejection result, incrementing the consecutive rejection count
 * and auto-tripping the kill switch if the limit is reached.
 */
function reject(
  reason: string,
  currentConsecutiveRejections: number,
  settings: MerchantSettings
): GateResult {
  const newCount = currentConsecutiveRejections + 1;
  const killSwitchTripped =
    newCount >= settings.consecutiveRejectionLimit && !settings.killSwitchActive;

  return {
    approved: false,
    reason,
    consecutiveRejections: newCount,
    ...(killSwitchTripped ? { killSwitchTripped: true } : {}),
  };
}

// ── Convenience: build GateInput from individual values ──────────────────────

interface RunContext {
  orderRef: string;
  amountInPaise: number;
  catalogItemId: string;
  runTxnCount: number;
  runTotalSpend: number;
  consecutiveRejections: number;
}

/**
 * Assembles a GateInput from individual data sources.
 * The caller fetches these from Prisma/DB; this function just packs them.
 * Still pure — no I/O.
 */
export function buildGateInput(
  catalogItems: CatalogItem[],
  gateRules: GateRule[],
  settings: MerchantSettings,
  runContext: RunContext,
  settledOrderRefs: Set<string>
): GateInput {
  return {
    catalogItems,
    gateRules,
    settings,
    settledOrderRefs,
    orderRef: runContext.orderRef,
    amountInPaise: runContext.amountInPaise,
    catalogItemId: runContext.catalogItemId,
    runTxnCount: runContext.runTxnCount,
    runTotalSpend: runContext.runTotalSpend,
    consecutiveRejections: runContext.consecutiveRejections,
  };
}

// ── Convenience: evaluate + generate audit entry ────────────────────────────

/**
 * Runs evaluateGate and produces the audit log entry the caller should write.
 * Still no I/O — returns plain objects only.
 */
export function evaluateGateWithAudit(
  input: GateInput
): { decision: GateResult; auditEntry: AuditEntryData } {
  const decision = evaluateGate(input);

  const auditEntry: AuditEntryData = {
    actor: "gate_engine",
    decision: decision.approved
      ? "approved"
      : decision.pendingApproval
        ? "pending_approval"
        : decision.flagged
          ? "flagged"
          : "rejected",
    reason: decision.reason,
  };

  return { decision, auditEntry };
}

/** Shape of audit data the caller writes to the DB. */
export interface AuditEntryData {
  actor: "gate_engine";
  decision: string;
  reason: string;
}
