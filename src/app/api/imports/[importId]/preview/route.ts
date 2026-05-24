import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth-options";
import { prisma } from "@/lib/db";
import { parseJson } from "@/lib/utils";

type Params = { params: Promise<{ importId: string }> };

export async function GET(_req: Request, { params }: Params) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { importId } = await params;
  const record = await prisma.importedResponseFile.findFirst({
    where: { id: importId, project: { userId: session.user.id } },
  });
  if (!record) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const preview = parseJson<{
    headers?: string[];
    preview?: Record<string, unknown>[];
    all_rows?: Record<string, unknown>[];
  }>(record.preview ?? "{}", {});

  return NextResponse.json({
    import_id: record.id,
    file_name: record.fileName,
    row_count: record.rowCount,
    status: record.status,
    headers: preview.headers ?? [],
    preview_rows: preview.preview ?? [],
    total_rows: preview.all_rows?.length ?? record.rowCount,
  });
}
