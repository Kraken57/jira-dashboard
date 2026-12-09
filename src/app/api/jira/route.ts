import { NextResponse } from "next/server";
// Static stub for the Forge build: data is fetched through @forge/bridge.
export const dynamic = "force-static";
export async function GET() {
  return NextResponse.json({ error: "Local API route is disabled in the Forge build" }, { status: 404 });
}
