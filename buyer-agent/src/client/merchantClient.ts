// src/client/merchantClient.ts
// Phase 5 — HTTPS client for the merchant-service public API.
// Trust boundary: imports ONLY shared/types.ts. Zero imports from merchant-service.
// Verifiable via: grep -r 'merchant-service' buyer-agent/src/

import type {
  CatalogItem,
  CheckoutInitiateRequest,
  CheckoutResponse,
} from "shared/types";

// ── Types (local to this client) ───────────────────────────────────────────

interface InitiateResult {
  success: boolean;
  challenge?: {
    orderRef: string;
    amount: number;
    currency: string;
    confirmationEndpoint: string;
    expiresAt: string;
  };
  order?: {
    id: string;
    catalogItemId: string;
    amount: number;
    status: string;
    createdAt: string;
  };
  error?: string;
}

// ── Catalog ────────────────────────────────────────────────────────────────

export async function fetchCatalog(baseUrl: string): Promise<CatalogItem[]> {
  const res = await fetch(`${baseUrl}/api/catalog`);

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Failed to fetch catalog: HTTP ${res.status} — ${body.slice(0, 200)}`);
  }

  const data = await res.json();

  if (!Array.isArray(data)) {
    throw new Error("Catalog response is not an array");
  }

  return data as CatalogItem[];
}

// ── Checkout Initiate ──────────────────────────────────────────────────────

export async function initiateCheckout(
  baseUrl: string,
  catalogItemId: string,
  runId: string
): Promise<InitiateResult> {
  const body: CheckoutInitiateRequest = { catalogItemId, runId };

  const res = await fetch(`${baseUrl}/api/checkout/initiate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  const data = await res.json();

  // HTTP 402 = PaymentChallenge (expected for approved requests)
  // HTTP 200 = PENDING_APPROVAL or other non-error state
  // HTTP 4xx = gate rejection or validation error
  return data as InitiateResult;
}

// ── Checkout Confirm ───────────────────────────────────────────────────────

export async function confirmCheckout(
  baseUrl: string,
  orderRef: string
): Promise<CheckoutResponse> {
  const res = await fetch(`${baseUrl}/api/checkout/confirm`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ orderRef }),
  });

  const data = await res.json();
  return data as CheckoutResponse;
}
