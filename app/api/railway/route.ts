import { NextRequest, NextResponse } from "next/server";
import { getToken } from "next-auth/jwt";
import {
  getProjectInventory,
  getServiceDetails,
  getWorkspaceProjects,
} from "@/lib/railway";

async function isAdmin(request: NextRequest) {
  const token = await getToken({ req: request, secret: process.env.NEXTAUTH_SECRET });
  const discordId = token?.sub;
  const allowedIds = (process.env.ADMIN_DISCORD_IDS ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
  return typeof discordId === "string" && allowedIds.includes(discordId);
}

export async function GET(request: NextRequest) {
  if (!(await isAdmin(request))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (!process.env.RAILWAY_API_TOKEN) {
    return NextResponse.json({ error: "Railway API token is not configured" }, { status: 503 });
  }

  try {
    const projectId = request.nextUrl.searchParams.get("projectId");
    const environmentId = request.nextUrl.searchParams.get("environmentId");
    const serviceId = request.nextUrl.searchParams.get("serviceId");

    if (!projectId) {
      const projects = await getWorkspaceProjects();
      return NextResponse.json({ projects });
    }

    const project = await getProjectInventory(projectId);
    if (!environmentId || !serviceId) {
      return NextResponse.json({ project });
    }

    const details = await getServiceDetails(projectId, environmentId, serviceId);
    return NextResponse.json({ project, details });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Railway API request failed";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
