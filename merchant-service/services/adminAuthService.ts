import crypto from "crypto";

const ADMIN_API_KEY = process.env.ADMIN_API_KEY;

if (!ADMIN_API_KEY) {
  console.warn(
    "WARNING: ADMIN_API_KEY is not set. Admin login will fail."
  );
}

/**
 * In-memory session store. Tokens live until the server restarts.
 * Intentionally minimal for the hackathon — no multi-user, no DB-backed sessions.
 */
const activeSessions = new Set<string>();

/**
 * Validates a submitted credential against the ADMIN_API_KEY env var.
 * Returns a session token on success, null on failure.
 */
export function loginAdmin(credential: string): string | null {
  if (!ADMIN_API_KEY) return null;

  // Constant-time comparison to prevent timing attacks
  const submitted = Buffer.from(credential);
  const expected = Buffer.from(ADMIN_API_KEY);

  if (submitted.length !== expected.length) return null;
  if (!crypto.timingSafeEqual(submitted, expected)) return null;

  const token = crypto.randomUUID();
  activeSessions.add(token);
  return token;
}

/**
 * Checks if a session token is currently valid.
 */
export function validateSession(token: string | null): boolean {
  if (!token) return false;
  return activeSessions.has(token);
}

/**
 * Revokes a session token (for logout).
 */
export function revokeSession(token: string): void {
  activeSessions.delete(token);
}
