const RAILWAY_API_URL = "https://backboard.railway.com/graphql/v2";
const WORKSPACE_ID = process.env.RAILWAY_WORKSPACE_ID ?? "d72e603c-7a51-417e-984a-35edeb307cbf";

type GraphQLError = { message?: string; extensions?: { code?: string; traceId?: string } };

export async function railwayGraphql<T>(
  query: string,
  variables: Record<string, unknown> = {},
): Promise<T> {
  const token = process.env.RAILWAY_API_TOKEN;
  if (!token) throw new Error("RAILWAY_API_TOKEN is not configured");

  const response = await fetch(RAILWAY_API_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ query, variables }),
    cache: "no-store",
  });

  const payload = await response.json() as { data?: T; errors?: GraphQLError[] };
  if (!response.ok || payload.errors?.length || !payload.data) {
    const message = payload.errors?.map((error) => error.message).filter(Boolean).join("; ");
    throw new Error(message || `Railway API returned HTTP ${response.status}`);
  }

  return payload.data;
}

export async function getWorkspaceProjects() {
  const data = await railwayGraphql<{
    projects: { edges: { node: { id: string; name: string } }[] };
  }>(
    `query WorkspaceProjects($workspaceId: String!) {
      projects(workspaceId: $workspaceId) {
        edges { node { id name } }
      }
    }`,
    { workspaceId: WORKSPACE_ID },
  );
  return data.projects.edges.map(({ node }) => node);
}

export async function getProjectInventory(projectId: string) {
  const projects = await getWorkspaceProjects();
  if (!projects.some((project) => project.id === projectId)) {
    throw new Error("Project is not available in the configured workspace");
  }

  const data = await railwayGraphql<{
    project: {
      id: string;
      name: string;
      services: { edges: { node: { id: string; name: string } }[] };
      environments: { edges: { node: { id: string; name: string } }[] };
    } | null;
  }>(
    `query ProjectInventory($id: String!) {
      project(id: $id) {
        id
        name
        services { edges { node { id name } } }
        environments { edges { node { id name } } }
      }
    }`,
    { id: projectId },
  );

  if (!data.project) throw new Error("Project not found");
  return {
    id: data.project.id,
    name: data.project.name,
    services: data.project.services.edges.map(({ node }) => node),
    environments: data.project.environments.edges.map(({ node }) => node),
  };
}

export async function assertServiceEnvironment(
  projectId: string,
  environmentId: string,
  serviceId: string,
) {
  const project = await getProjectInventory(projectId);
  if (!project.environments.some((environment) => environment.id === environmentId)) {
    throw new Error("Environment does not belong to this project");
  }
  if (!project.services.some((service) => service.id === serviceId)) {
    throw new Error("Service does not belong to this project");
  }
  return project;
}

export async function getServiceDetails(
  projectId: string,
  environmentId: string,
  serviceId: string,
) {
  await assertServiceEnvironment(projectId, environmentId, serviceId);
  const data = await railwayGraphql<{
    serviceInstance: {
      id: string;
      serviceName: string;
      buildCommand: string | null;
      startCommand: string | null;
      rootDirectory: string | null;
      healthcheckPath: string | null;
      numReplicas: number | null;
      restartPolicyType: string | null;
      restartPolicyMaxRetries: number | null;
      latestDeployment: { id: string; status: string; createdAt: string } | null;
    } | null;
    deployments: {
      edges: {
        node: {
          id: string;
          status: string;
          createdAt: string;
          canRedeploy: boolean;
          canRollback: boolean;
        };
      }[];
    };
    variables: Record<string, string> | null;
  }>(
    `query ServiceDetails(
      $projectId: String!,
      $environmentId: String!,
      $serviceId: String!,
      $input: DeploymentListInput!
    ) {
      serviceInstance(serviceId: $serviceId, environmentId: $environmentId) {
        id
        serviceName
        buildCommand
        startCommand
        rootDirectory
        healthcheckPath
        numReplicas
        restartPolicyType
        restartPolicyMaxRetries
        latestDeployment { id status createdAt }
      }
      deployments(input: $input, first: 15) {
        edges {
          node { id status createdAt canRedeploy canRollback }
        }
      }
      variables(projectId: $projectId, environmentId: $environmentId, serviceId: $serviceId)
    }`,
    {
      projectId,
      environmentId,
      serviceId,
      input: { projectId, environmentId, serviceId },
    },
  );

  return {
    instance: data.serviceInstance,
    deployments: data.deployments.edges.map(({ node }) => node),
    variableNames: Object.keys(data.variables ?? {}).sort(),
  };
}

export async function getDeploymentLogs(
  deploymentId: string,
  kind: "build" | "deploy",
  limit = 100,
) {
  if (kind === "build") {
    const data = await railwayGraphql<{
      buildLogs: { timestamp: string; message: string; severity: string | null }[];
    }>(
      `query BuildLogs($deploymentId: String!, $limit: Int) {
        buildLogs(deploymentId: $deploymentId, limit: $limit) {
          timestamp message severity
        }
      }`,
      { deploymentId, limit },
    );
    return data.buildLogs;
  }

  const data = await railwayGraphql<{
    deploymentLogs: { timestamp: string; message: string; severity: string | null }[];
  }>(
    `query DeploymentLogs($deploymentId: String!, $limit: Int) {
      deploymentLogs(deploymentId: $deploymentId, limit: $limit) {
        timestamp message severity
      }
    }`,
    { deploymentId, limit },
  );
  return data.deploymentLogs;
}

export { WORKSPACE_ID };
