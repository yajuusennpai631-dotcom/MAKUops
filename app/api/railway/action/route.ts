import { NextRequest, NextResponse } from "next/server";
import { getToken } from "next-auth/jwt";
import {
  assertServiceEnvironment,
  getServiceDetails,
  railwayGraphql,
} from "@/lib/railway";
import { recordOperation } from "@/lib/audit";

async function getAdminDiscordId(request: NextRequest): Promise<string | null> {
  const token = await getToken({ req: request, secret: process.env.NEXTAUTH_SECRET });
  const discordId = token?.sub;
  const allowedIds = (process.env.ADMIN_DISCORD_IDS ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
  return typeof discordId === "string" && allowedIds.includes(discordId) ? discordId : null;
}

type ServiceSettings = {
  buildCommand?: string;
  startCommand?: string;
  rootDirectory?: string;
  healthcheckPath?: string;
  numReplicas?: number;
  restartPolicyType?: "ALWAYS" | "ON_FAILURE" | "NEVER";
  restartPolicyMaxRetries?: number;
};

type ActionBody = {
  action?: string;
  projectId?: string;
  environmentId?: string;
  serviceId?: string;
  deploymentId?: string;
  name?: string;
  value?: string;
  settings?: ServiceSettings;
  confirmName?: string;
};

export async function POST(request: NextRequest) {
  const actorDiscordId = await getAdminDiscordId(request);
  if (!actorDiscordId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (!process.env.RAILWAY_API_TOKEN) {
    return NextResponse.json({ error: "Railway API token is not configured" }, { status: 503 });
  }

  try {
    const body = await request.json() as ActionBody;
    const { action, projectId, environmentId, serviceId, deploymentId, name, value, settings, confirmName } = body;

    if (!projectId || !environmentId || !serviceId || !action) {
      return NextResponse.json({ error: "Missing required resource information" }, { status: 400 });
    }

    const project = await assertServiceEnvironment(projectId, environmentId, serviceId);
    const selectedService = project.services.find((service) => service.id === serviceId);
    const auditedResponse = async (
      payload: Record<string, unknown>,
      summary: string,
      targetId: string | null = deploymentId ?? null,
      serviceName: string | null = selectedService?.name ?? null,
    ) => {
      let auditWarning: string | undefined;
      try {
        await recordOperation({
          actorDiscordId,
          projectId,
          environmentId,
          serviceId,
          serviceName,
          action: action ?? "unknown",
          targetId,
          summary,
          success: true,
        });
      } catch {
        auditWarning = "操作は完了しましたが、操作履歴の保存に失敗しました。";
      }
      return NextResponse.json({ ...payload, ...(auditWarning ? { auditWarning } : {}) });
    };

    if (action === "service-delete") {
      if (!selectedService || confirmName !== selectedService.name) {
        return NextResponse.json({ error: "Service name confirmation did not match" }, { status: 400 });
      }
      await railwayGraphql<{ serviceDelete: boolean }>(
        `mutation DeleteService($id: String!) { serviceDelete(id: $id) }`,
        { id: serviceId },
      );
      return auditedResponse({
        ok: true,
        message: `Service "${selectedService.name}" was deleted from the project. Any attached volumes are retained separately by Railway.`,
      }, "サービスを削除");
    }

    if (action === "service-rename") {
      if (!name || name.trim().length < 1 || name.trim().length > 32) {
        return NextResponse.json({ error: "Service name must be between 1 and 32 characters" }, { status: 400 });
      }
      const data = await railwayGraphql<{ serviceUpdate: { id: string; name: string } }>(
        `mutation RenameService($id: String!, $input: ServiceUpdateInput!) {
          serviceUpdate(id: $id, input: $input) { id name }
        }`,
        { id: serviceId, input: { name: name.trim() } },
      );
      return auditedResponse({ ok: true, message: `Service renamed to ${data.serviceUpdate.name}` }, "サービス名を変更", null, data.serviceUpdate.name);
    }

    if (action === "service-settings") {
      if (!settings || Object.keys(settings).length === 0) {
        return NextResponse.json({ error: "No service settings were provided" }, { status: 400 });
      }

      const allowed = new Set([
        "buildCommand",
        "startCommand",
        "rootDirectory",
        "healthcheckPath",
        "numReplicas",
        "restartPolicyType",
        "restartPolicyMaxRetries",
      ]);
      for (const [key, setting] of Object.entries(settings)) {
        if (!allowed.has(key)) {
          return NextResponse.json({ error: `Unsupported setting: ${key}` }, { status: 400 });
        }
        if (["buildCommand", "startCommand", "rootDirectory", "healthcheckPath"].includes(key)
          && typeof setting !== "string") {
          return NextResponse.json({ error: `Invalid value for ${key}` }, { status: 400 });
        }
      }
      if (settings.numReplicas !== undefined
        && (!Number.isInteger(settings.numReplicas) || settings.numReplicas < 1 || settings.numReplicas > 200)) {
        return NextResponse.json({ error: "Replicas must be an integer between 1 and 200" }, { status: 400 });
      }
      if (settings.restartPolicyType !== undefined
        && !["ALWAYS", "ON_FAILURE", "NEVER"].includes(settings.restartPolicyType)) {
        return NextResponse.json({ error: "Invalid restart policy" }, { status: 400 });
      }
      if (settings.restartPolicyMaxRetries !== undefined
        && (!Number.isInteger(settings.restartPolicyMaxRetries) || settings.restartPolicyMaxRetries < 0)) {
        return NextResponse.json({ error: "Restart retries must be a non-negative integer" }, { status: 400 });
      }

      await railwayGraphql(
        `mutation UpdateServiceInstance(
          $serviceId: String!,
          $environmentId: String!,
          $input: ServiceInstanceUpdateInput!
        ) {
          serviceInstanceUpdate(serviceId: $serviceId, environmentId: $environmentId, input: $input)
        }`,
        { serviceId, environmentId, input: settings },
      );
      return auditedResponse({ ok: true, message: "Service settings updated. Some changes apply on the next deployment." }, `サービス設定を更新（${Object.keys(settings).join(", ")}）`);
    }

    if (action === "restart") {
      const details = await getServiceDetails(projectId, environmentId, serviceId);
      if (!details.instance?.latestDeployment) {
        return NextResponse.json({ error: "No deployment exists for this service" }, { status: 409 });
      }
      await railwayGraphql(
        `mutation RestartDeployment($id: String!) { deploymentRestart(id: $id) }`,
        { id: details.instance.latestDeployment.id },
      );
      return auditedResponse({ ok: true, message: "Service restart requested" }, "サービスを再起動", details.instance.latestDeployment.id);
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
        return auditedResponse({ ok: true, deploymentId: data.deploymentRedeploy.id }, "デプロイを再実行", data.deploymentRedeploy.id);
      }
      const data = await railwayGraphql<{ serviceInstanceRedeploy: string }>(
        `mutation RedeployService($serviceId: String!, $environmentId: String!) {
          serviceInstanceRedeploy(serviceId: $serviceId, environmentId: $environmentId)
        }`,
        { serviceId, environmentId },
      );
      return auditedResponse({ ok: true, deploymentId: data.serviceInstanceRedeploy }, "最新デプロイを再実行", data.serviceInstanceRedeploy);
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
      return auditedResponse({ ok: true, message: action === "stop" ? "Deployment stop requested" : "Deployment cancellation requested" }, action === "stop" ? "デプロイを停止" : "デプロイをキャンセル", deploymentId);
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
      return auditedResponse({ ok: true, deploymentId: data.deploymentRollback.id }, "デプロイをロールバック", data.deploymentRollback.id);
    }

    if (action === "variable-upsert") {
      if (!name || !/^[A-Z_][A-Z0-9_]{0,127}$/.test(name) || typeof value !== "string" || value.length > 8192) {
        return NextResponse.json({ error: "Invalid variable name or value" }, { status: 400 });
      }
      await railwayGraphql(
        `mutation UpsertVariable($input: VariableUpsertInput!) { variableUpsert(input: $input) }`,
        { input: { projectId, environmentId, serviceId, name, value } },
      );
      return auditedResponse({ ok: true, message: "Variable saved" }, `環境変数 ${name} を保存`, null);
    }

    if (action === "variable-delete") {
      if (!name || !/^[A-Z_][A-Z0-9_]{0,127}$/.test(name)) {
        return NextResponse.json({ error: "Invalid variable name" }, { status: 400 });
      }
      await railwayGraphql(
        `mutation DeleteVariable($input: VariableDeleteInput!) { variableDelete(input: $input) }`,
        { input: { projectId, environmentId, serviceId, name } },
      );
      return auditedResponse({ ok: true, message: "Variable deleted" }, `環境変数 ${name} を削除`, null);
    }

    return NextResponse.json({ error: "Unsupported action" }, { status: 400 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Railway operation failed";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
