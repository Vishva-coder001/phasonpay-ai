import { NextRequest, NextResponse } from "next/server";
import { PrismaClient } from "@prisma/client";
import { requireAdmin } from "../../../../lib/auth";

const prisma = new PrismaClient();

/**
 * GET /api/admin/gate-rules
 * Admin-protected. Returns all active gate rules.
 */
export async function GET(request: NextRequest) {
  const authError = requireAdmin(request);
  if (authError) return authError;

  try {
    const rules = await prisma.gateRule.findMany({
      orderBy: { createdAt: "asc" },
    });

    const settings = await prisma.merchantSettings.findFirst();

    return NextResponse.json({
      rules: rules.map((r) => ({
        id: r.id,
        type: r.type,
        threshold: r.threshold,
        actionOnFail: r.actionOnFail,
      })),
      settings: settings
        ? {
            id: settings.id,
            paymentMode: settings.paymentMode,
            maxSpendPerTxn: settings.maxSpendPerTxn,
            maxSpendPerRun: settings.maxSpendPerRun,
            maxTxnPerRun: settings.maxTxnPerRun,
            killSwitchActive: settings.killSwitchActive,
            consecutiveRejectionLimit: settings.consecutiveRejectionLimit,
          }
        : null,
    });
  } catch (error) {
    console.error("Failed to fetch gate rules:", error);
    return NextResponse.json(
      { error: "Failed to fetch gate rules" },
      { status: 500 }
    );
  }
}
