import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "../../../../lib/auth";
import { queryAuditEntries, countAuditEntries } from "../../../../services/auditLogService";

/**
 * GET /api/admin/audit
 * Admin-protected. Returns audit log entries with optional filters.
 * Query params: actor, decision, limit (default 100), offset (default 0)
 */
export async function GET(request: NextRequest) {
  const authError = requireAdmin(request);
  if (authError) return authError;

  const { searchParams } = new URL(request.url);
  const actor = searchParams.get("actor") as
    | "buyer_agent"
    | "gate_engine"
    | "razorpay"
    | "admin"
    | null;
  const decision = searchParams.get("decision");
  const limit = Math.min(parseInt(searchParams.get("limit") ?? "100", 10), 500);
  const offset = parseInt(searchParams.get("offset") ?? "0", 10);

  try {
    const [entries, total] = await Promise.all([
      queryAuditEntries({
        actor: actor ?? undefined,
        decision: decision ?? undefined,
        limit,
        offset,
      }),
      countAuditEntries({
        actor: actor ?? undefined,
        decision: decision ?? undefined,
      }),
    ]);

    return NextResponse.json({ entries, total, limit, offset });
  } catch (error) {
    console.error("Failed to fetch audit entries:", error);
    return NextResponse.json(
      { error: "Failed to fetch audit entries" },
      { status: 500 }
    );
  }
}
