import { NextRequest, NextResponse } from "next/server";
import { getToken } from "next-auth/jwt";
import {
  assertServiceEnvironment,
  getServiceDetails,
  railwayGraphql,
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

type ActionBody = {
  action?: string;
  projectId?: string;
  environmentId?: string;
  serviceId?: string;
  deploymentId?: string;
  name?: string;
  value?: string;
};

export async function POST(request: NextRequest) {
  if (!(await isAdmin(request))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (!process.env.RAILWAY_API_TOKEN) {
    return NextResponse.json({ error: "Railway API token is not configured" }, { status: 503 });
  }

  try {
    const body = await request.json() as ActionBody;
    const { action, projectId, environmentId, serviceId, deploymentId, name, value } = body;

    if (!projectId || !environmentId || !serviceId || !action) {
      return NextResponse.json({ error: "Missing required resource information" }, { status: 400 });
    }

    await assertServiceEnvironment(projectId, environmentId, serviceId);

    if (action === "restart") {
      const details = await getServiceDetails(projectId, environmentId, serviceId);
      if (!details.instance?.latestDeployment) {
        return NextResponse.json({ error: "No deployment exists for this service" }, { status: 409 });
      }
      await railwayGraphql(
        `mutation RestartDeployment($id: String!) { deploymentRestart(id: $id) }`,
        { id: details.instance.latestDeployment.id },
      );
      return NextResponse.json({ ok: true, message: "Service restart requested" });
    }

    if (action === "redeploy") {
      if (deploymentId) {
        const details = await getServiceDetails(projectId, environmentId, serviceId);
        if (!details.deployments.some((deployment) => deployment.id === deploymentId && deployment.canRedeploy)) {
          return NextResponse.json({ error: "This deployment cannot be redeployed" }, { status: 409 });
        }
        const data = await railwayGraphql<{ deploymentRedeploy: { id: string } }>(
          `mutation RedeployDeployment($id: String!) { deploymentRedeploy(id: $id) { id } }`,
          { id: deploymentId },
        );
        return NextResponse.json({ ok: true, deploymentId: data.deploymentRedeploy.id });
      }
      const data = await railwayGraphql<{ serviceInstanceRedeploy: string }>(
        `mutation RedeployService($serviceId: String!, $environmentId: String!) {
          serviceInstanceRedeploy(serviceId: $serviceId, environmentId: $environmentId)
        }`,
        { serviceId, environmentId },
      );
      return NextResponse.json({ ok: true, deploymentId: data.serviceInstanceRedeploy });
    }

    if (action === "stop" || action === "cancel") {
      if (!deploymentId) {
        return NextResponse.json({ error: "Deployment ID is required" }, { status: 400 });
      }
      const details = await getServiceDetails(projectId, environmentId, serviceId);
      const deployment = details.deployments.find((item) => item.id === deploymentId);
      if (!deployment) {
        return NextResponse.json({ error: "Deployment does not belong to this service" }, { status: 404 });
      }
      if (action === "stop" && deployment.status !== "SUCCESS") {
        return NextResponse.json({ error: "Only a running deployment can be stopped" }, { status: 409 });
      }
      if (action === "cancel" && !["BUILDING", "DEPLOYING", "QUEUED", "WAITING", "INITIALIZING"].includes(deployment.status)) {
        return NextResponse.json({ error: "This deployment cannot be cancelled" }, { status: 409 });
      }
      const mutation = action === "stop" ? "deploymentStop" : "deploymentCancel";
      await railwayGraphql(
        `mutation DeploymentAction($id: String!) { ${mutation}(id: $id) }`,
        { id: deploymentId },
      );
      return NextResponse.json({ ok: true, message: action === "stop" ? "Deployment stop requested" : "Deployment cancellation requested" });
    }

    if (action === "rollback") {
      if (!deploymentId) {
        return NextResponse.json({ error: "Deployment ID is required" }, { status: 400 });
      }
      const details = await getServiceDetails(projectId, environmentId, serviceId);
      if (!details.deployments.some((deployment) => deployment.id === deploymentId && deployment.canRollback)) {
        return NextResponse.json({ error: "This deployment cannot be rolled back" }, { status: 409 });
      }
      const data = await railwayGraphql<{ deploymentRollback: { id: string } }>(
        `mutation RollbackDeployment($id: String!) {
          deploymentRollback(id: $id) { id }
        }`,
        { id: deploymentId },
      );
      return NextResponse.json({ ok: true, deploymentId: data.deploymentRollback.id });
    }

    if (action === "variable-upsert") {
      if (!name || !/^[A-Z_][A-Z0-9_]{0,127}$/.test(name) || typeof value !== "string" || value.length > 8192) {
        return NextResponse.json({ error: "Invalid variable name or value" }, { status: 400 });
      }
      await railwayGraphql(
        `mutation UpsertVariable($input: VariableUpsertInput!) { variableUpsert(input: $input) }`,
        { input: { projectId, environmentId, serviceId, name, value } },
      );
      return NextResponse.json({ ok: true, message: "Variable saved" });
    }

    if (action === "variable-delete") {
      if (!name || !/^[A-Z_][A-Z0-9_]{0,127}$/.test(name)) {
        return NextResponse.json({ error: "Invalid variable name" }, { status: 400 });
      }
      await railwayGraphql(
        `mutation DeleteVariable($input: VariableDeleteInput!) { variableDelete(input: $input) }`,
        { input: { projectId, environmentId, serviceId, name } },
      );
      return NextResponse.json({ ok: true, message: "Variable deleted" });
    }

    return NextResponse.json({ error: "Unsupported action" }, { status: 400 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Railway operation failed";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
