import { NextRequest, NextResponse } from "next/server";
import { PrismaClient } from "@prisma/client";
import { requireAdmin } from "../../../../lib/auth";
import { writeAuditEntry } from "../../../../services/auditLogService";

const prisma = new PrismaClient();

/**
 * PUT /api/admin/settings
 * Admin-protected. Updates MerchantSettings.
 * Body: partial MerchantSettings (paymentMode, killSwitchActive, maxSpendPerTxn, etc.)
 */
export async function PUT(request: NextRequest) {
  const authError = requireAdmin(request);
  if (authError) return authError;

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  try {
    const existing = await prisma.merchantSettings.findFirst();
    if (!existing) {
      return NextResponse.json(
        { error: "Merchant settings not found" },
        { status: 500 }
      );
    }

    // Build update data — only include fields that were provided
    const updateData: Record<string, unknown> = {};
    const changes: string[] = [];

    if (body.paymentMode !== undefined) {
      updateData.paymentMode = body.paymentMode;
      changes.push(`paymentMode: ${body.paymentMode}`);
    }
    if (body.killSwitchActive !== undefined) {
      updateData.killSwitchActive = body.killSwitchActive;
      changes.push(`killSwitchActive: ${body.killSwitchActive}`);
    }
    if (body.maxSpendPerTxn !== undefined) {
      updateData.maxSpendPerTxn = body.maxSpendPerTxn;
      changes.push(`maxSpendPerTxn: ${body.maxSpendPerTxn}`);
    }
    if (body.maxSpendPerRun !== undefined) {
      updateData.maxSpendPerRun = body.maxSpendPerRun;
      changes.push(`maxSpendPerRun: ${body.maxSpendPerRun}`);
    }
    if (body.maxTxnPerRun !== undefined) {
      updateData.maxTxnPerRun = body.maxTxnPerRun;
      changes.push(`maxTxnPerRun: ${body.maxTxnPerRun}`);
    }
    if (body.consecutiveRejectionLimit !== undefined) {
      updateData.consecutiveRejectionLimit = body.consecutiveRejectionLimit;
      changes.push(`consecutiveRejectionLimit: ${body.consecutiveRejectionLimit}`);
    }

    if (changes.length === 0) {
      return NextResponse.json(
        { error: "No valid fields to update" },
        { status: 400 }
      );
    }

    const updated = await prisma.merchantSettings.update({
      where: { id: existing.id },
      data: updateData,
    });

    await writeAuditEntry({
      actor: "admin",
      decision: "settings_updated",
      reason: `Merchant settings updated: ${changes.join(", ")}`,
    });

    return NextResponse.json({
      id: updated.id,
      paymentMode: updated.paymentMode,
      maxSpendPerTxn: updated.maxSpendPerTxn,
      maxSpendPerRun: updated.maxSpendPerRun,
      maxTxnPerRun: updated.maxTxnPerRun,
      killSwitchActive: updated.killSwitchActive,
      consecutiveRejectionLimit: updated.consecutiveRejectionLimit,
    });
  } catch (error) {
    console.error("Failed to update settings:", error);
    return NextResponse.json(
      { error: "Failed to update settings" },
      { status: 500 }
    );
  }
}
