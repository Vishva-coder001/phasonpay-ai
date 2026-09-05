// shared/types.ts
// The single source of truth for all types that cross the merchant-service / buyer-agent boundary.
// buyer-agent must never import from merchant-service; both services use ONLY these types.

// ── Enums ──────────────────────────────────────────────────────────────────

export type OrderStatus = "PENDING" | "PENDING_APPROVAL" | "COMPLETED" | "REJECTED";

export type GateRuleType = "max_spend" | "sku_whitelist" | "single_txn_limit";

export type GateActionOnFail = "reject" | "flag_for_review";

export type AuditActor = "buyer_agent" | "gate_engine" | "razorpay" | "admin";

export type PaymentMode = "autonomous" | "manual_approval";

// ── Catalog ────────────────────────────────────────────────────────────────

export interface CatalogItem {
  id: string;
  name: string;
  priceInPaise: number;
  currency: string;       // e.g. "INR"
  category: string;
  attributes: Record<string, unknown>;
  stock: number;
}

// ── Gate Rules ─────────────────────────────────────────────────────────────

export interface GateRule {
  id: string;
  type: GateRuleType;
  /** For max_spend / single_txn_limit: a number (in paise). For sku_whitelist: string[] of allowed SKUs. */
  threshold: number | string[];
  actionOnFail: GateActionOnFail;
}

// ── Gate Decision ──────────────────────────────────────────────────────────

export interface GateDecision {
  approved: boolean;
  reason: string;
  flagged?: boolean;
}

// ── Checkout / Payment Challenge ───────────────────────────────────────────

export interface CheckoutInitiateRequest {
  catalogItemId: string;
  runId: string;
}

export interface PaymentChallenge {
  orderRef: string;
  amount: number;
  currency: string;
  confirmationEndpoint: string;
  expiresAt: string; // ISO 8601
}

export interface CheckoutConfirmRequest {
  orderRef: string;
}

export interface CheckoutResponse {
  success: boolean;
  order?: Order;
  challenge?: PaymentChallenge;
  error?: string;
}

// ── Order ──────────────────────────────────────────────────────────────────

export interface Order {
  id: string;
  catalogItemId: string;
  amount: number;
  status: OrderStatus;
  razorpayOrderId?: string;
  razorpayPaymentId?: string;
  createdAt: string; // ISO 8601
}

// ── Audit ──────────────────────────────────────────────────────────────────

export interface AuditLogEntry {
  id: string;
  timestamp: string; // ISO 8601
  actor: AuditActor;
  decision: string;
  reason: string;
  linkedOrderId?: string;
}

// ── Buyer Agent ────────────────────────────────────────────────────────────

export interface BuyerBrief {
  budget: number;        // in paise
  shoppingList: string[];
  preferences?: Record<string, unknown>;
}

export interface BuyerRunLog {
  id: string;
  runId: string;
  budgetStart: number;
  budgetRemaining: number;
  briefSnapshot: BuyerBrief;
  startedAt: string;     // ISO 8601
  endedAt?: string;      // ISO 8601
}

// ── Merchant Settings ──────────────────────────────────────────────────────

export interface MerchantSettings {
  id: string;
  paymentMode: PaymentMode;
  maxSpendPerTxn: number;   // in paise
  maxSpendPerRun: number;   // in paise
  maxTxnPerRun: number;
  killSwitchActive: boolean;
  consecutiveRejectionLimit: number;
}
