import { Pool } from "pg";

type AuditInput = {
  actorDiscordId: string;
  projectId: string;
  environmentId: string;
  serviceId: string;
  serviceName: string | null;
  action: string;
  targetId: string | null;
  summary: string;
  success: boolean;
};

type AuditRow = {
  id: string;
  actorDiscordId: string;
  projectId: string;
  environmentId: string;
  serviceId: string;
  serviceName: string | null;
  action: string;
  targetId: string | null;
  summary: string;
  success: boolean;
  createdAt: string;
};

const globalForPool = globalThis as typeof globalThis & {
  makuopsAuditPool?: Pool;
  makuopsAuditReady?: Promise<void>;
};

function getPool() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not configured");
  if (!globalForPool.makuopsAuditPool) {
    globalForPool.makuopsAuditPool = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: 5,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 5000,
    });
  }
  return globalForPool.makuopsAuditPool;
}

async function ensureAuditTable() {
  const pool = getPool();
  if (!globalForPool.makuopsAuditReady) {
    globalForPool.makuopsAuditReady = pool.query(`
      CREATE TABLE IF NOT EXISTS makuops_operation_history (
        id BIGSERIAL PRIMARY KEY,
        actor_discord_id TEXT NOT NULL,
        project_id TEXT NOT NULL,
        environment_id TEXT NOT NULL,
        service_id TEXT NOT NULL,
        service_name TEXT,
        action TEXT NOT NULL,
        target_id TEXT,
        summary TEXT NOT NULL,
        success BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS makuops_operation_history_created_at_idx
      ON makuops_operation_history (project_id, created_at DESC);
    `).then(() => undefined).catch((error) => {
      globalForPool.makuopsAuditReady = undefined;
      throw error;
    });
  }
  await globalForPool.makuopsAuditReady;
  return pool;
}

export async function recordOperation(input: AuditInput) {
  const pool = await ensureAuditTable();
  await pool.query(
    `INSERT INTO makuops_operation_history
      (actor_discord_id, project_id, environment_id, service_id, service_name, action, target_id, summary, success)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      input.actorDiscordId,
      input.projectId,
      input.environmentId,
      input.serviceId,
      input.serviceName,
      input.action,
      input.targetId,
      input.summary,
      input.success,
    ],
  );
}

export async function getOperationHistory(projectId: string): Promise<AuditRow[]> {
  const pool = await ensureAuditTable();
  const result = await pool.query<AuditRow>(
    `SELECT
       id::text AS "id",
       actor_discord_id AS "actorDiscordId",
       project_id AS "projectId",
       environment_id AS "environmentId",
       service_id AS "serviceId",
       service_name AS "serviceName",
       action,
       target_id AS "targetId",
       summary,
       success,
       created_at AS "createdAt"
     FROM makuops_operation_history
     WHERE project_id = $1
     ORDER BY created_at DESC
     LIMIT 100`,
    [projectId],
  );
  return result.rows;
}
