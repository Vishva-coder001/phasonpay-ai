import { NextRequest, NextResponse } from "next/server";
import { PrismaClient } from "@prisma/client";
import { validateWebhookSignature } from "../../../../services/razorpayService";
import { writeAuditEntry } from "../../../../services/auditLogService";

const prisma = new PrismaClient();

/**
 * POST /api/webhooks/razorpay
 *
 * Receives Razorpay's payment status callback.
 * Verifies the webhook signature, finds the matching Order by razorpayOrderId,
 * and updates the Order status accordingly.
 *
 * This is an internal endpoint — Razorpay calls it directly.
 *
 * Idempotent: updating an Order to the same status it already has is a no-op.
 * Razorpay retries on non-2xx, so returning 200 even for "already processed"
 * prevents unnecessary retries.
 */
export async function POST(request: NextRequest) {
  // ── 1. Read raw body and signature ───────────────────────────────────────

  let rawBody: string;
  try {
    rawBody = await request.text();
  } catch {
    return NextResponse.json(
      { error: "Failed to read request body" },
      { status: 400 }
    );
  }

  const signature = request.headers.get("x-razorpay-signature") ?? "";

  if (!signature) {
    return NextResponse.json(
      { error: "Missing x-razorpay-signature header" },
      { status: 400 }
    );
  }

  // ── 2. Verify webhook signature ─────────────────────────────────────────

  let isValid: boolean;
  try {
    isValid = validateWebhookSignature(rawBody, signature);
  } catch (err) {
    console.error("Webhook signature verification error:", err);
    return NextResponse.json(
      { error: "Signature verification failed" },
      { status: 400 }
    );
  }

  if (!isValid) {
    console.warn("Invalid Razorpay webhook signature");
    return NextResponse.json(
      { error: "Invalid signature" },
      { status: 401 }
    );
  }

  // ── 3. Parse the webhook payload ────────────────────────────────────────

  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    console.warn("Failed to parse webhook payload as JSON");
    return NextResponse.json(
      { error: "Invalid JSON payload" },
      { status: 400 }
    );
  }

  // Validate expected Razorpay webhook structure
  if (typeof payload.event !== "string") {
    // Not an event we care about — acknowledge silently
    return NextResponse.json({ received: true });
  }

  const event = payload.event;

  // Razorpay sends events like: payment.authorized, payment.captured,
  // payment.failed, order.paid, etc.
  const paymentPayload = payload.payload as Record<string, unknown> | undefined;
  const paymentWrapper = paymentPayload?.payment as
    | Record<string, unknown>
    | undefined;
  const paymentEntity = paymentWrapper?.entity as
    | Record<string, unknown>
    | undefined;

  if (!paymentEntity || typeof paymentEntity !== "object") {
    // Not a payment event — acknowledge silently
    return NextResponse.json({ received: true });
  }

  const razorpayOrderId =
    typeof paymentEntity.order_id === "string"
      ? paymentEntity.order_id
      : undefined;
  const razorpayPaymentId =
    typeof paymentEntity.id === "string" ? paymentEntity.id : undefined;
  const paymentStatus =
    typeof paymentEntity.status === "string"
      ? paymentEntity.status
      : undefined;

  if (!razorpayOrderId) {
    return NextResponse.json({ received: true });
  }

  if (!paymentStatus) {
    console.warn(
      `Webhook payment entity missing status for order ${razorpayOrderId}`
    );
    return NextResponse.json({ received: true });
  }

  // ── 4. Find and update the matching Order ────────────────────────────────

  const order = await prisma.order.findFirst({
    where: { razorpayOrderId },
  });

  if (!order) {
    console.warn(`No order found for Razorpay order ID: ${razorpayOrderId}`);
    // Return 200 — we can't do anything with this, and Razorpay shouldn't retry
    return NextResponse.json({ received: true });
  }

  // Map Razorpay payment status to our order status
  let newStatus: "COMPLETED" | "REJECTED" | "PENDING" | "PENDING_APPROVAL";
  let decision: string;
  let reason: string;

  switch (paymentStatus) {
    case "captured":
      newStatus = "COMPLETED";
      decision = "payment_captured";
      reason = `Razorpay payment ${razorpayPaymentId} captured via webhook`;
      break;
    case "authorized":
      // Payment authorized but not yet captured — keep as PENDING
      newStatus = "PENDING";
      decision = "payment_authorized";
      reason = `Razorpay payment ${razorpayPaymentId} authorized via webhook (awaiting capture)`;
      break;
    case "failed":
      newStatus = "REJECTED";
      decision = "payment_failed";
      reason = `Razorpay payment ${razorpayPaymentId} failed via webhook`;
      break;
    default:
      // For any other status (created, etc.), just log and keep current status
      newStatus = order.status;
      decision = "webhook_received";
      reason = `Razorpay event "${event}" received — payment status: ${paymentStatus}`;
      break;
  }

  // Idempotent update: only write if status actually changes
  if (newStatus !== order.status || razorpayPaymentId !== order.razorpayPaymentId) {
    await prisma.order.update({
      where: { id: order.id },
      data: {
        status: newStatus,
        razorpayPaymentId: razorpayPaymentId ?? order.razorpayPaymentId,
      },
    });
  }

  // ── 5. Write audit entry ────────────────────────────────────────────────

  await writeAuditEntry({
    actor: "razorpay",
    decision,
    reason,
    linkedOrderId: order.id,
  }).catch((err) => {
    // Audit write failure is non-critical — order state is correct
    console.error("Failed to write webhook audit entry:", err);
  });

  return NextResponse.json({ received: true });
}
