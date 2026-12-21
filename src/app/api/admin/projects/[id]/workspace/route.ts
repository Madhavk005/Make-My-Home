import { NextResponse } from "next/server";
import {
  adminApiGuard,
  adminJsonError,
  actorEmail,
  readJsonObject,
  requireUuidParam,
} from "@/lib/admin/api";
import {
  createExpense,
  createMilestone,
  createTask,
  createProjectUpdate,
  getProjectDetail,
  updateProjectAdmin,
} from "@/lib/admin/projects";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await adminApiGuard(request, "projects:read", { bucket: "admin-projects" });
  if (guard.response) return guard.response;
  try {
    const { id } = await params;
    const detail = await getProjectDetail(requireUuidParam(id, "Project"));
    if (!detail) return NextResponse.json({ error: "Project not found." }, { status: 404 });
    return NextResponse.json(detail);
  } catch (error) {
    return adminJsonError(error);
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await adminApiGuard(request, "projects:write", { bucket: "admin-projects" });
  if (guard.response) return guard.response;
  try {
    const { id } = await params;
    const projectId = requireUuidParam(id, "Project");
    const body = await readJsonObject(request);
    const actor = actorEmail(guard.context);
    if (body.action === "create_milestone") {
      return NextResponse.json(await createMilestone(projectId, body, actor), { status: 201 });
    }
    if (body.action === "create_task") {
      return NextResponse.json(await createTask(projectId, body, actor), { status: 201 });
    }
    if (body.action === "create_expense") {
      return NextResponse.json(await createExpense(projectId, body, actor), { status: 201 });
    }
    if (body.action === "create_update") {
      return NextResponse.json(await createProjectUpdate(projectId, body, actor), {
        status: 201,
      });
    }
    return NextResponse.json(await updateProjectAdmin(projectId, body, actor));
  } catch (error) {
    return adminJsonError(error);
  }
}
