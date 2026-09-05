// services/paymentChallengeService.ts
// Phase 4 — x402-style payment challenge creation and confirmation logic.
//
// Creates a PaymentChallengeRecord in the DB and returns a PaymentChallenge
// object (HTTP 402 shape) when a checkout is initiated.
// Confirms and marks the challenge when the buyer agent calls /confirm.

import { PrismaClient } from "@prisma/client";
import crypto from "crypto";
import type { PaymentChallenge } from "../../shared/types";

const prisma = new PrismaClient();

// ── Challenge TTL ──────────────────────────────────────────────────────────

/** Challenges expire after 15 minutes. */
const CHALLENGE_TTL_MS = 15 * 60 * 1000;

// ── Create Payment Challenge ───────────────────────────────────────────────

/**
 * Creates a PaymentChallengeRecord and returns the PaymentChallenge object
 * in the HTTP 402 shape defined in shared/types.ts.
 *
 * @param catalogItemId - The catalog item being purchased
 * @param amountPaise - Amount in paise
 * @param currency - Currency code (default "INR")
 * @returns The PaymentChallenge object for the HTTP 402 response
 */
export async function createPaymentChallenge(
  amountPaise: number,
  currency: string = "INR"
): Promise<PaymentChallenge> {
  const orderRef = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + CHALLENGE_TTL_MS);

  await prisma.paymentChallengeRecord.create({
    data: {
      orderRef,
      amount: amountPaise,
      currency,
      expiresAt,
    },
  });

  return {
    orderRef,
    amount: amountPaise,
    currency,
    confirmationEndpoint: "/api/checkout/confirm",
    expiresAt: expiresAt.toISOString(),
  };
}

// ── Confirm Payment Challenge ──────────────────────────────────────────────

/**
 * Validates a PaymentChallengeRecord:
 * - Must exist
 * - Must not be expired
 * - Must not already be confirmed
 *
 * If valid, marks it as confirmed and returns the record.
 *
 * @param orderRef - The order reference from the buyer agent
 * @returns The validated PaymentChallengeRecord (with amount, currency)
 * @throws Error if challenge is invalid, expired, or already confirmed
 */
export async function confirmPaymentChallenge(orderRef: string) {
  const record = await prisma.paymentChallengeRecord.findUnique({
    where: { orderRef },
  });

  if (!record) {
    throw new Error(`Payment challenge not found for orderRef: ${orderRef}`);
  }

  if (record.confirmed) {
    throw new Error(`Payment challenge already confirmed for orderRef: ${orderRef}`);
  }

  if (new Date() > record.expiresAt) {
    throw new Error(`Payment challenge expired for orderRef: ${orderRef}`);
  }

  const updated = await prisma.paymentChallengeRecord.update({
    where: { orderRef },
    data: { confirmed: true },
  });

  return updated;
}

// ── Get Settled Order Refs ─────────────────────────────────────────────────

/**
 * Returns a Set of orderRefs that have already been settled (COMPLETED orders).
 * Used by the gate engine for idempotency checks.
 */
export async function getSettledOrderRefs(): Promise<Set<string>> {
  const completedOrders = await prisma.order.findMany({
    where: { status: "COMPLETED" },
    select: { orderRef: true },
  });

  return new Set(
    completedOrders
      .map((o) => o.orderRef)
      .filter((ref): ref is string => ref !== null)
  );
}
