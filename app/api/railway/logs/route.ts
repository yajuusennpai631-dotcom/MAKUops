import { NextRequest, NextResponse } from "next/server";
import { getToken } from "next-auth/jwt";
import { getDeploymentLogs, getServiceDetails } from "@/lib/railway";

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

  const params = request.nextUrl.searchParams;
  const projectId = params.get("projectId");
  const environmentId = params.get("environmentId");
  const serviceId = params.get("serviceId");
  const deploymentId = params.get("deploymentId");
  const kind = params.get("kind");

  if (!projectId || !environmentId || !serviceId || !deploymentId || (kind !== "build" && kind !== "deploy")) {
    return NextResponse.json({ error: "Invalid log request" }, { status: 400 });
  }

  try {
    const details = await getServiceDetails(projectId, environmentId, serviceId);
    if (!details.deployments.some((deployment) => deployment.id === deploymentId)) {
      return NextResponse.json({ error: "Deployment does not belong to this service" }, { status: 404 });
    }
    const logs = await getDeploymentLogs(deploymentId, kind, 150);
    return NextResponse.json({ logs });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Railway log request failed";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
