import { NextResponse } from "next/server";
import { getCatalog } from "../../../services/catalogService";

/**
 * GET /api/catalog
 * Public, unauthenticated. Returns the full merchant catalog.
 * Per spec section 4.7 — this is the endpoint buyer-agent calls.
 */
export async function GET() {
  try {
    const catalog = await getCatalog();
    return NextResponse.json(catalog);
  } catch (error) {
    console.error("Failed to fetch catalog:", error);
    return NextResponse.json(
      { error: "Failed to fetch catalog" },
      { status: 500 }
    );
  }
}
