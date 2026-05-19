import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth-options";
import { prisma } from "@/lib/db";
import Papa from "papaparse";
import * as XLSX from "xlsx";

export async function POST(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const form = await req.formData();
  const projectId = String(form.get("project_id") ?? "");
  const surveyId = form.get("survey_id") ? String(form.get("survey_id")) : null;
  const file = form.get("file") as File | null;

  if (!projectId || !file) {
    return NextResponse.json({ error: "project_id and file required" }, { status: 400 });
  }

  const project = await prisma.project.findFirst({
    where: { id: projectId, userId: session.user.id },
  });
  if (!project) {
    return NextResponse.json({ error: "Project not found" }, { status: 404 });
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  const name = file.name.toLowerCase();
  let rows: Record<string, string>[] = [];

  if (name.endsWith(".csv")) {
    const text = buffer.toString("utf-8");
    const parsed = Papa.parse<Record<string, string>>(text, { header: true, skipEmptyLines: true });
    rows = parsed.data;
  } else if (name.endsWith(".xlsx") || name.endsWith(".xls")) {
    const wb = XLSX.read(buffer, { type: "buffer" });
    const sheet = wb.Sheets[wb.SheetNames[0]];
    rows = XLSX.utils.sheet_to_json<Record<string, string>>(sheet);
  } else {
    return NextResponse.json({ error: "Only CSV and XLSX supported" }, { status: 400 });
  }

  const previewRows = rows.slice(0, 10);
  const importRecord = await prisma.importedResponseFile.create({
    data: {
      projectId,
      surveyId,
      fileName: file.name,
      fileType: name.endsWith(".csv") ? "csv" : "xlsx",
      rowCount: rows.length,
      preview: JSON.stringify({
        headers: Object.keys(rows[0] ?? {}),
        preview: previewRows,
        all_rows: rows.slice(0, 500),
      }),
      status: "preview",
    },
  });

  return NextResponse.json({
    import_id: importRecord.id,
    row_count: rows.length,
    preview: previewRows,
    headers: Object.keys(rows[0] ?? {}),
  });
}
