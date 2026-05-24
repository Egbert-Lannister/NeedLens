import { NextResponse } from "next/server";
import { getAiClient } from "@/lib/ai/provider";

export async function GET() {
  const { provider, model, label } = getAiClient();
  return NextResponse.json({
    provider,
    model,
    label,
    configured: provider !== "mock",
  });
}
