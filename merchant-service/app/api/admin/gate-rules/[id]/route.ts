import { NextRequest, NextResponse } from "next/server";
import { PrismaClient } from "@prisma/client";
import { requireAdmin } from "../../../../../lib/auth";
import { writeAuditEntry } from "../../../../../services/auditLogService";

const prisma = new PrismaClient();

/**
 * PUT /api/admin/gate-rules/:id
 * Admin-protected. Updates a gate rule's threshold.
 * Body: { threshold: number | string[] }
 */
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const authError = requireAdmin(request);
  if (authError) return authError;

  const { id } = await params;

  let body: { threshold?: number | string[] };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  if (body.threshold === undefined) {
    return NextResponse.json(
      { error: "threshold is required" },
      { status: 400 }
    );
  }

  try {
    const existing = await prisma.gateRule.findUnique({ where: { id } });
    if (!existing) {
      return NextResponse.json(
        { error: `Gate rule not found: ${id}` },
        { status: 404 }
      );
    }

    const updated = await prisma.gateRule.update({
      where: { id },
      data: { threshold: body.threshold },
    });

    await writeAuditEntry({
      actor: "admin",
      decision: "rule_updated",
      reason: `Gate rule "${existing.type}" (${id}) threshold updated from ${JSON.stringify(existing.threshold)} to ${JSON.stringify(body.threshold)}`,
    });

    return NextResponse.json({
      id: updated.id,
      type: updated.type,
      threshold: updated.threshold,
      actionOnFail: updated.actionOnFail,
    });
  } catch (error) {
    console.error("Failed to update gate rule:", error);
    return NextResponse.json(
      { error: "Failed to update gate rule" },
      { status: 500 }
    );
  }
}
