import { NextResponse } from "next/server";
import { z } from "zod";
import { memoryApiError, memoryUser, guardSchema } from "@/lib/research/memory/api";
import { moveProjectGroup, previewGroupMove, previewRevocation, revokeMaterial, savePreference, shareMaterial } from "@/lib/research/memory/groups";
import { previewMaterialPurge, previewProjectDeletion, purgeMaterial } from "@/lib/research/memory/deletion";
import { listProjectMemory, queryMemory, readMemoryVersion } from "@/lib/research/memory/query";
import { assertRevision, backfillProjectMemory, memoryMutation, ownedProject } from "@/lib/research/memory/store";

const id = z.string().min(1).max(200);
const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("preview_move"), projectId: id, groupId: id.nullable() }),
  guardSchema.extend({ action: z.literal("move"), projectId: id, groupId: id.nullable() }),
  z.object({ action: z.literal("preview_revoke"), documentId: id, groupId: id.optional() }),
  guardSchema.extend({ action: z.literal("revoke"), documentId: id, groupId: id.optional() }),
  guardSchema.extend({ action: z.literal("share"), documentId: id, groupId: id, allowPrivate: z.boolean() }),
  z.object({ action: z.literal("preview_purge"), documentId: id }),
  guardSchema.extend({ action: z.literal("purge"), documentId: id, confirmed: z.literal(true) }),
  z.object({ action: z.literal("preview_project_delete"), projectId: id }),
  guardSchema.extend({ action: z.literal("preference"), id: id.optional(), groupId: id,
    kind: z.enum(["research_preference", "trusted_source", "exclusion"]), text: z.string().min(1).max(4000), confirmed: z.literal(true), revoke: z.boolean().optional() }),
  z.object({ action: z.literal("search"), projectId: id, query: z.string().min(1).max(4000) }),
  guardSchema.extend({ action: z.literal("backfill"), projectId: id }),
]);
export async function GET(request: Request) {
  try {
    const userId = await memoryUser();
    const url = new URL(request.url);
    const projectId = id.parse(url.searchParams.get("projectId"));
    const versionId = url.searchParams.get("versionId");
    return NextResponse.json(versionId ? await readMemoryVersion(userId, projectId, id.parse(versionId)) : await listProjectMemory(userId, projectId));
  } catch (error) { return memoryApiError(error); }
}
export async function POST(request: Request) {
  try {
    const userId = await memoryUser();
    const body = schema.parse(await request.json());
    let result: unknown;
    switch (body.action) {
      case "preview_move": result = await previewGroupMove(userId, body.projectId, body.groupId); break;
      case "move": result = await moveProjectGroup(userId, body); break;
      case "preview_revoke": result = await previewRevocation(userId, body.documentId, body.groupId); break;
      case "revoke": result = await revokeMaterial(userId, body); break;
      case "share": result = await shareMaterial(userId, body); break;
      case "preview_purge": result = await previewMaterialPurge(userId, body.documentId); break;
      case "purge": result = await purgeMaterial(userId, body); break;
      case "preview_project_delete": result = await previewProjectDeletion(userId, body.projectId); break;
      case "preference": result = await savePreference(userId, body); break;
      case "search": result = { evidence: await queryMemory(userId, body.projectId, body.query) }; break;
      case "backfill": {
        // Backfill is resumable/idempotent per immutable evidence link. Mark intent transactionally,
        // then process batches without one long lock; retries continue missing links.
        await memoryMutation(userId, `backfill:${body.projectId}`, body, body, async tx => {
          await ownedProject(tx, userId, body.projectId);
          assertRevision(0, body.expectedRevision); // Backfill jobs are append-only; each explicit job starts at revision 0.
          return { projectId: body.projectId, accepted: true };
        });
        result = await backfillProjectMemory(userId, body.projectId); break;
      }
    }
    return NextResponse.json(result);
  } catch (error) { return memoryApiError(error); }
}
