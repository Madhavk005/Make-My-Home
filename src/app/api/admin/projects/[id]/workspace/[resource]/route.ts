import { NextResponse } from "next/server";
import {
  adminApiGuard,
  adminJsonError,
  actorEmail,
  readJsonObject,
  requireUuidParam,
} from "@/lib/admin/api";
import {
  assignProjectMember,
  removeProjectMember,
} from "@/lib/admin/employees";
import {
  deleteExpense,
  deleteMilestone,
  deleteProjectUpdate,
  deleteTask,
  updateMilestone,
  updateTask,
} from "@/lib/admin/projects";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string; resource: string }> };

const RESOURCES = ["milestones", "tasks", "expenses", "updates", "members"] as const;
type Resource = (typeof RESOURCES)[number];

export async function PATCH(request: Request, { params }: Params) {
  const guard = await adminApiGuard(request, "projects:write", { bucket: "admin-projects" });
  if (guard.response) return guard.response;
  try {
    const { id, resource } = await params;
    const projectId = requireUuidParam(id, "Project");
    const body = await readJsonObject(request);
    const itemId = typeof body.id === "string" ? requireUuidParam(body.id, "Record") : "";
    const actor = actorEmail(guard.context);

    if (resource === "milestones" && itemId) {
      return NextResponse.json(await updateMilestone(projectId, itemId, body, actor));
    }
    if (resource === "tasks" && itemId) {
      return NextResponse.json(await updateTask(projectId, itemId, body, actor));
    }
    if (resource === "members") {
      return NextResponse.json(
        await assignProjectMember({
          projectId,
          employeeId: body.employeeId,
          roleOnProject: body.roleOnProject,
          actorEmail: actor,
        }),
        { status: 201 },
      );
    }
    return NextResponse.json({ error: "Unsupported project resource." }, { status: 400 });
  } catch (error) {
    return adminJsonError(error);
  }
}

export async function DELETE(request: Request, { params }: Params) {
  const guard = await adminApiGuard(request, "projects:write", { bucket: "admin-projects" });
  if (guard.response) return guard.response;
  try {
    const { id, resource } = await params;
    const projectId = requireUuidParam(id, "Project");
    if (!RESOURCES.includes(resource as Resource)) {
      return NextResponse.json({ error: "Unsupported project resource." }, { status: 400 });
    }
    const url = new URL(request.url);
    const itemId = requireUuidParam(url.searchParams.get("itemId") ?? "", "Record");
    const actor = actorEmail(guard.context);
    if (resource === "milestones") return NextResponse.json(await deleteMilestone(projectId, itemId, actor));
    if (resource === "tasks") return NextResponse.json(await deleteTask(projectId, itemId, actor));
    if (resource === "expenses") return NextResponse.json(await deleteExpense(projectId, itemId, actor));
    if (resource === "updates") return NextResponse.json(await deleteProjectUpdate(projectId, itemId, actor));
    return NextResponse.json(await removeProjectMember(projectId, itemId, actor));
  } catch (error) {
    return adminJsonError(error);
  }
}
