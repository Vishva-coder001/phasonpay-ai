import { NextRequest, NextResponse } from "next/server";
import { validateSession } from "../services/adminAuthService";

/**
 * Extracts the session token from the Cookie header.
 * Looks for "session=<token>" in the cookie string.
 */
export function getSessionToken(request: NextRequest): string | null {
  const cookie = request.headers.get("cookie");
  if (!cookie) return null;

  const match = cookie.match(/session=([^;]+)/);
  return match ? match[1] : null;
}

/**
 * Validates the session from the request.
 * Returns a 401 NextResponse if invalid, or null if valid.
 * Use in admin API routes: `const err = requireAdmin(req); if (err) return err;`
 */
export function requireAdmin(request: NextRequest): NextResponse | null {
  const token = getSessionToken(request);
  if (!validateSession(token)) {
    return NextResponse.json(
      { error: "Unauthorized" },
      { status: 401 }
    );
  }
  return null;
}
