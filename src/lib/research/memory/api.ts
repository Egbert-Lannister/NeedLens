import { getServerSession } from "next-auth";
import { NextResponse } from "next/server";
import { ZodError, z } from "zod";
import { authOptions } from "@/lib/auth-options";
import { MemoryError } from "./policy";

export const guardSchema = z.object({ expectedRevision: z.number().int().min(0), idempotencyKey: z.string().min(8).max(200) });
export async function memoryUser() {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) throw new MemoryError("Unauthorized", 401, "UNAUTHORIZED");
  return session.user.id;
}
export function memoryApiError(error: unknown) {
  if (error instanceof MemoryError) return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
  if (error instanceof ZodError) return NextResponse.json({ error: error.issues.map(i => `${i.path.join(".")}: ${i.message}`).join("; ") }, { status: 400 });
  console.error("Research memory operation failed", error instanceof Error ? error.message : "Unknown error");
  return NextResponse.json({ error: "Memory operation failed. Review local server logs; no permission fallback was applied." }, { status: 500 });
}
