import { NextResponse } from "next/server";
import { requireAdminPermissionApi } from "@/lib/admin-auth";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";
import { isProjectStatus } from "@/lib/project-core";
import {
  loadAdminProjects,
  loadProjectHistory,
  updateProjectStatus,
} from "@/lib/projects";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function isValidIsoDate(value: string): boolean {
  if (!ISO_DATE.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

async function loadDetail(projectId: string) {
  const rows = await loadAdminProjects({ projectId, limit: 2 });
  const project = rows.find((row) => row.id === projectId) ?? null;
  if (!project) return null;
  const history = await loadProjectHistory(projectId);
  return { ...project, history };
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireAdminPermissionApi("orders:read");
  if (!auth.context) {
    return NextResponse.json(
      { error: auth.status === 401 ? "Unauthorized" : "Forbidden" },
      { status: auth.status },
    );
  }

  const ip = getClientIp(request);
  if (!checkRateLimit(`admin-projects:${ip}`, 60, 60_000)) {
    return NextResponse.json({ error: "Too many requests." }, { status: 429 });
  }

  const { id } = await params;
  if (!UUID.test(id)) {
    return NextResponse.json({ error: "Project not found." }, { status: 404 });
  }

  const project = await loadDetail(id);
  if (!project) {
    return NextResponse.json({ error: "Project not found." }, { status: 404 });
  }
  return NextResponse.json({ project });
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireAdminPermissionApi("orders:write");
  if (!auth.context) {
    return NextResponse.json(
      { error: auth.status === 401 ? "Unauthorized" : "Forbidden" },
      { status: auth.status },
    );
  }

  const ip = getClientIp(request);
  if (!checkRateLimit(`admin-projects:${ip}`, 60, 60_000)) {
    return NextResponse.json({ error: "Too many requests." }, { status: 429 });
  }

  const { id } = await params;
  if (!UUID.test(id)) {
    return NextResponse.json({ error: "Project not found." }, { status: 404 });
  }

  let body: {
    toStatus?: unknown;
    note?: unknown;
    startDate?: unknown;
    estimatedEndDate?: unknown;
    assignedManagerEmail?: unknown;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  if (!isProjectStatus(body.toStatus)) {
    return NextResponse.json({ error: "Choose a valid project status." }, { status: 400 });
  }

  const parseOptionalDate = (value: unknown, label: string) => {
    if (value === undefined || value === null || value === "") return { ok: true as const, value: null };
    if (typeof value !== "string" || !isValidIsoDate(value)) {
      return { ok: false as const, error: `${label} must use YYYY-MM-DD format.` };
    }
    return { ok: true as const, value };
  };

  const start = parseOptionalDate(body.startDate, "Start date");
  if (!start.ok) return NextResponse.json({ error: start.error }, { status: 400 });
  const estimate = parseOptionalDate(body.estimatedEndDate, "Estimated end date");
  if (!estimate.ok) return NextResponse.json({ error: estimate.error }, { status: 400 });

  if (start.value && estimate.value && start.value > estimate.value) {
    return NextResponse.json(
      { error: "Estimated end date cannot be before the start date." },
      { status: 400 },
    );
  }

  let managerEmail: string | null | undefined;
  if (body.assignedManagerEmail === undefined) {
    managerEmail = undefined;
  } else if (body.assignedManagerEmail === null || body.assignedManagerEmail === "") {
    managerEmail = null;
  } else if (
    typeof body.assignedManagerEmail === "string" &&
    EMAIL.test(body.assignedManagerEmail.trim()) &&
    body.assignedManagerEmail.trim().length <= 200
  ) {
    managerEmail = body.assignedManagerEmail.trim();
  } else {
    return NextResponse.json({ error: "Enter a valid manager email." }, { status: 400 });
  }

  const note =
    typeof body.note === "string" ? body.note.trim().slice(0, 2000) : undefined;
  if (body.note !== undefined && body.note !== null && typeof body.note !== "string") {
    return NextResponse.json({ error: "Invalid note." }, { status: 400 });
  }

  const existing = await loadAdminProjects({ projectId: id, limit: 2 });
  if (!existing.some((row) => row.id === id)) {
    return NextResponse.json({ error: "Project not found." }, { status: 404 });
  }

  try {
    await updateProjectStatus({
      projectId: id,
      toStatus: body.toStatus,
      note: note ?? null,
      startDate: start.value ?? undefined,
      estimatedEndDate: estimate.value ?? undefined,
      assignedManagerEmail: managerEmail === undefined ? undefined : managerEmail,
      actorEmail: auth.context.session.user.email ?? "",
    });
    const project = await loadDetail(id);
    return NextResponse.json({ success: true, project });
  } catch (error) {
    if (error instanceof Error && error.message === "Project not found.") {
      return NextResponse.json({ error: "Project not found." }, { status: 404 });
    }
    console.error("Project update failed:", error);
    return NextResponse.json({ error: "Could not update the project." }, { status: 500 });
  }
}
