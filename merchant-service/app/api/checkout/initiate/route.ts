import { NextRequest, NextResponse } from "next/server";
import { PrismaClient } from "@prisma/client";
import { buildGateInput, evaluateGateWithAudit } from "../../../../services/gateEngine";
import { writeAuditEntry } from "../../../../services/auditLogService";
import { createPaymentChallenge, getSettledOrderRefs } from "../../../../services/paymentChallengeService";
import { createRazorpayOrder, executeTokenizedPayment } from "../../../../services/razorpayService";
import type { CheckoutInitiateRequest } from "../../../../../shared/types";

const prisma = new PrismaClient();

/**
 * POST /api/checkout/initiate
 *
 * Public endpoint (called by buyer-agent, no auth).
 * Accepts a CheckoutInitiateRequest, runs the gate engine, and:
 *   - If approved: creates a Razorpay order (authorize-only) + PaymentChallenge (402)
 *   - If pendingApproval: creates an Order with PENDING_APPROVAL status (no Razorpay)
 *   - If rejected: returns the rejection reason (no Razorpay call)
 *
 * Every gate decision is written to the audit log before any Razorpay call.
 * consecutiveRejections and killSwitchTripped are persisted back to DB.
 *
 * Error compensation: if Razorpay fails after gate approval, the Order is
 * marked REJECTED and an audit entry records the failure.
 */
export async function POST(request: NextRequest) {
  // ── Parse and validate request body ─────────────────────────────────────

  let body: CheckoutInitiateRequest;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { success: false, error: "Invalid JSON in request body" },
      { status: 400 }
    );
  }

  if (!body || typeof body !== "object") {
    return NextResponse.json(
      { success: false, error: "Request body must be a JSON object" },
      { status: 400 }
    );
  }

  const { catalogItemId, runId } = body;

  if (typeof catalogItemId !== "string" || catalogItemId.trim().length === 0) {
    return NextResponse.json(
      { success: false, error: "catalogItemId is required and must be a non-empty string" },
      { status: 400 }
    );
  }

  if (typeof runId !== "string" || runId.trim().length === 0) {
    return NextResponse.json(
      { success: false, error: "runId is required and must be a non-empty string" },
      { status: 400 }
    );
  }

  try {
    // ── 1. Fetch all required data from DB ──────────────────────────────────

    const [catalogItem, merchantSettings, gateRules, buyerRunLog] =
      await Promise.all([
        prisma.catalogItem.findUnique({ where: { id: catalogItemId } }),
        prisma.merchantSettings.findFirst(),
        prisma.gateRule.findMany(),
        prisma.buyerRunLog.findUnique({ where: { runId } }),
      ]);

    if (!catalogItem) {
      return NextResponse.json(
        { success: false, error: `Catalog item not found: ${catalogItemId}` },
        { status: 404 }
      );
    }

    if (!merchantSettings) {
      return NextResponse.json(
        { success: false, error: "Merchant settings not configured" },
        { status: 500 }
      );
    }

    // Get or create BuyerRunLog for this run
    let run = buyerRunLog;
    if (!run) {
      run = await prisma.buyerRunLog.create({
        data: {
          runId,
          budgetStart: merchantSettings.maxSpendPerRun,
          budgetRemaining: merchantSettings.maxSpendPerRun,
          briefSnapshot: {},
        },
      });
    }

    // ── 2. Compute run stats and build GateInput ────────────────────────────

    const settledOrderRefs = await getSettledOrderRefs();
    const orderRef = `ref_${catalogItemId}_${Date.now()}`;

    // Query real run stats: count and sum of COMPLETED orders for this runId
    const runStats = await prisma.order.aggregate({
      where: {
        runId,
        status: "COMPLETED",
      },
      _count: { id: true },
      _sum: { amount: true },
    });

    const runTxnCount = runStats._count.id;
    const runTotalSpend = runStats._sum.amount ?? 0;

    const gateInput = buildGateInput(
      [catalogItem].map((item) => ({
        id: item.id,
        name: item.name,
        priceInPaise: item.priceInPaise,
        currency: item.currency,
        category: item.category,
        attributes: item.attributes as Record<string, unknown>,
        stock: item.stock,
      })),
      gateRules.map((rule) => ({
        id: rule.id,
        type: rule.type,
        threshold: rule.threshold as number | string[],
        actionOnFail: rule.actionOnFail,
      })),
      {
        id: merchantSettings.id,
        paymentMode: merchantSettings.paymentMode,
        maxSpendPerTxn: merchantSettings.maxSpendPerTxn,
        maxSpendPerRun: merchantSettings.maxSpendPerRun,
        maxTxnPerRun: merchantSettings.maxTxnPerRun,
        killSwitchActive: merchantSettings.killSwitchActive,
        consecutiveRejectionLimit: merchantSettings.consecutiveRejectionLimit,
      },
      {
        orderRef,
        amountInPaise: catalogItem.priceInPaise,
        catalogItemId,
        runTxnCount,
        runTotalSpend,
        consecutiveRejections: run.consecutiveRejections,
      },
      settledOrderRefs
    );

    const { decision, auditEntry } = evaluateGateWithAudit(gateInput);

    // ── 3. Write audit entry (before any Razorpay call) ─────────────────────

    // Create an Order record for all outcomes (for audit linking)
    const order = await prisma.order.create({
      data: {
        catalogItemId,
        runId,
        amount: catalogItem.priceInPaise,
        status:
          decision.approved
            ? "PENDING"
            : decision.pendingApproval
              ? "PENDING_APPROVAL"
              : "REJECTED",
      },
    });

    await writeAuditEntry({
      ...auditEntry,
      linkedOrderId: order.id,
    });

    // ── 4. Persist consecutiveRejections / killSwitchTripped ─────────────────

    const runUpdateData: Record<string, unknown> = {};

    if (decision.consecutiveRejections !== undefined) {
      runUpdateData.consecutiveRejections = decision.consecutiveRejections;
    }

    if (decision.killSwitchTripped) {
      await prisma.merchantSettings.update({
        where: { id: merchantSettings.id },
        data: { killSwitchActive: true },
      });

      await writeAuditEntry({
        actor: "gate_engine",
        decision: "kill_switch_tripped",
        reason: `Consecutive rejection limit (${merchantSettings.consecutiveRejectionLimit}) reached — kill switch activated`,
      });
    }

    if (Object.keys(runUpdateData).length > 0) {
      await prisma.buyerRunLog.update({
        where: { runId },
        data: runUpdateData,
      });
    }

    // ── 5. Handle gate decision ─────────────────────────────────────────────

    if (decision.approved) {
      // Create Razorpay order (authorize-only)
      let razorpayResult;
      try {
        razorpayResult = await createRazorpayOrder(
          catalogItem.priceInPaise,
          catalogItem.currency,
          orderRef
        );
      } catch (razorpayError) {
        // COMPENSATION: Razorpay failed — mark Order as REJECTED, write failure audit
        const errorMessage =
          razorpayError instanceof Error
            ? razorpayError.message
            : "Unknown Razorpay error";

        await prisma.order.update({
          where: { id: order.id },
          data: { status: "REJECTED" },
        });

        await writeAuditEntry({
          actor: "razorpay",
          decision: "order_creation_failed",
          reason: `Razorpay order creation failed: ${errorMessage}`,
          linkedOrderId: order.id,
        });

        return NextResponse.json(
          {
            success: false,
            error: `Payment gateway error: ${errorMessage}`,
          },
          { status: 502 }
        );
      }

      // Create PaymentChallenge
      let challenge;
      try {
        challenge = await createPaymentChallenge(
          catalogItem.priceInPaise,
          catalogItem.currency
        );
      } catch (challengeError) {
        // COMPENSATION: Challenge creation failed after Razorpay order was created.
        // The Razorpay order is authorized but not captured — it will auto-expire.
        // Mark Order as REJECTED and write failure audit.
        const errorMessage =
          challengeError instanceof Error
            ? challengeError.message
            : "Unknown challenge error";

        await prisma.order.update({
          where: { id: order.id },
          data: { status: "REJECTED" },
        });

        await writeAuditEntry({
          actor: "razorpay",
          decision: "challenge_creation_failed",
          reason: `Payment challenge creation failed after Razorpay order ${razorpayResult.orderId} was created: ${errorMessage}. Razorpay order will auto-expire.`,
          linkedOrderId: order.id,
        });

        return NextResponse.json(
          {
            success: false,
            error: `Failed to create payment challenge: ${errorMessage}`,
          },
          { status: 500 }
        );
      }

      // Charge saved payment token (simulates customer's vaulted card being used)
      let tokenPayment;
      try {
        tokenPayment = await executeTokenizedPayment(
          razorpayResult.orderId,
          catalogItem.priceInPaise
        );
      } catch (paymentError) {
        const errorMessage =
          paymentError instanceof Error
            ? paymentError.message
            : "Tokenized payment failed";

        await prisma.order.update({
          where: { id: order.id },
          data: { status: "REJECTED" },
        });

        await writeAuditEntry({
          actor: "razorpay",
          decision: "tokenized_payment_failed",
          reason: `Tokenized payment failed for Razorpay order ${razorpayResult.orderId}: ${errorMessage}`,
          linkedOrderId: order.id,
        });

        return NextResponse.json(
          {
            success: false,
            error: `Tokenized payment failed: ${errorMessage}`,
          },
          { status: 502 }
        );
      }

      // Update Order with orderRef, razorpayOrderId, and razorpayPaymentId
      await prisma.order.update({
        where: { id: order.id },
        data: {
          orderRef: challenge.orderRef,
          razorpayOrderId: razorpayResult.orderId,
          razorpayPaymentId: tokenPayment.paymentId,
        },
      });

      // Write razorpay audit entry
      await writeAuditEntry({
        actor: "razorpay",
        decision: "order_created",
        reason: `Razorpay order ${razorpayResult.orderId} created for ${razorpayResult.amount} ${razorpayResult.currency}, payment ${tokenPayment.paymentId} authorized via saved token`,
        linkedOrderId: order.id,
      });

      return NextResponse.json(
        {
          success: true,
          challenge,
        },
        { status: 402 }
      );
    }

    if (decision.pendingApproval) {
      // Update Order with orderRef for later reference
      await prisma.order.update({
        where: { id: order.id },
        data: { orderRef },
      });

      return NextResponse.json({
        success: true,
        order: {
          id: order.id,
          catalogItemId,
          amount: catalogItem.priceInPaise,
          status: "PENDING_APPROVAL",
          createdAt: order.createdAt.toISOString(),
        },
        error: decision.reason,
      });
    }

    // Rejected or flagged
    return NextResponse.json({
      success: false,
      error: decision.reason,
    });
  } catch (error) {
    console.error("Checkout initiate error:", error);
    return NextResponse.json(
      { success: false, error: "Internal server error" },
      { status: 500 }
    );
  }
}
