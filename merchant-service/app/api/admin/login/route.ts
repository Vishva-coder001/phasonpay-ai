import { NextRequest, NextResponse } from "next/server";
import { loginAdmin } from "../../../../services/adminAuthService";

/**
 * POST /api/admin/login
 * Exchanges a shared admin credential for a session token.
 * Per spec section 4.3 — intentionally minimal, no multi-user auth.
 */
export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { credential } = body;

    if (!credential || typeof credential !== "string") {
      return NextResponse.json(
        { error: "Credential is required" },
        { status: 400 }
      );
    }

    const token = loginAdmin(credential);

    if (!token) {
      return NextResponse.json(
        { error: "Invalid credential" },
        { status: 401 }
      );
    }

    const response = NextResponse.json({ token });

    // Set session cookie — HttpOnly, SameSite=Lax, Path=/
    response.headers.set(
      "Set-Cookie",
      `session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=86400`
    );

    return response;
  } catch {
    return NextResponse.json(
      { error: "Invalid request body" },
      { status: 400 }
    );
  }
}
