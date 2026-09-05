// services/auditLogService.ts
// Phase 3 — Audit log service (Prisma-backed).
// Every gate decision and Razorpay call must write an entry here.
// Query functions support the /audit dashboard page (Phase 6).

import { PrismaClient, AuditActor } from "@prisma/client";

const prisma = new PrismaClient();

// ── Write ───────────────────────────────────────────────────────────────────

interface WriteAuditEntryParams {
  actor: AuditActor;
  decision: string;
  reason: string;
  linkedOrderId?: string;
}

/**
 * Writes a single audit log entry.
 * Called by gate engine (via evaluateGateWithAudit), Razorpay service,
 * and admin approval/reject handlers.
 */
export async function writeAuditEntry(
  params: WriteAuditEntryParams
): Promise<void> {
  await prisma.auditLogEntry.create({
    data: {
      actor: params.actor,
      decision: params.decision,
      reason: params.reason,
      linkedOrderId: params.linkedOrderId ?? null,
    },
  });
}

// ── Read ────────────────────────────────────────────────────────────────────

interface AuditQueryParams {
  actor?: AuditActor;
  decision?: string;
  limit?: number;
  offset?: number;
}

/**
 * Queries audit log entries with optional filters.
 * Used by GET /api/admin/audit and the /audit dashboard page.
 */
export async function queryAuditEntries(params: AuditQueryParams = {}) {
  const where: Record<string, unknown> = {};

  if (params.actor) {
    where.actor = params.actor;
  }
  if (params.decision) {
    where.decision = params.decision;
  }

  return prisma.auditLogEntry.findMany({
    where,
    orderBy: { timestamp: "desc" },
    take: params.limit ?? 100,
    skip: params.offset ?? 0,
    include: {
      order: {
        select: {
          id: true,
          catalogItemId: true,
          amount: true,
          status: true,
        },
      },
    },
  });
}

/**
 * Counts total audit entries matching optional filters.
 * Used for pagination in the dashboard.
 */
export async function countAuditEntries(
  params: { actor?: AuditActor; decision?: string } = {}
) {
  const where: Record<string, unknown> = {};
  if (params.actor) where.actor = params.actor;
  if (params.decision) where.decision = params.decision;

  return prisma.auditLogEntry.count({ where });
}

/**
 * Returns the N most recent audit entries for the live activity feed.
 */
export async function getRecentActivity(count: number = 10) {
  return prisma.auditLogEntry.findMany({
    orderBy: { timestamp: "desc" },
    take: count,
    include: {
      order: {
        select: {
          id: true,
          catalogItemId: true,
          amount: true,
          status: true,
        },
      },
    },
  });
}

/**
 * Counts gate_engine rejections for a specific run, based on
 * consecutive rejection tracking. Returns the count of consecutive
 * rejections at the end of the audit log for a given pattern.
 *
 * NOTE: This is a simple heuristic — for a hackathon build it counts
 * the most recent consecutive "rejected" entries from gate_engine.
 */
export async function getConsecutiveRejectionCount(): Promise<number> {
  // Get the most recent gate_engine entries, newest first
  const recentEntries = await prisma.auditLogEntry.findMany({
    where: { actor: "gate_engine" },
    orderBy: { timestamp: "desc" },
    take: 50, // check last 50 gate decisions
    select: { decision: true },
  });

  let count = 0;
  for (const entry of recentEntries) {
    if (entry.decision === "rejected") {
      count++;
    } else {
      break; // stop at the first non-rejection
    }
  }

  return count;
}
