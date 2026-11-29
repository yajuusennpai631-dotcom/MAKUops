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
  makuopsMonitorReady?: Promise<void>;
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


async function ensureMonitorTable() {
  const pool = getPool();
  if (!globalForPool.makuopsMonitorReady) {
    globalForPool.makuopsMonitorReady = pool.query(`
      CREATE TABLE IF NOT EXISTS makuops_service_heartbeats (
        id BIGSERIAL PRIMARY KEY,
        service_key TEXT NOT NULL,
        connected BOOLEAN NOT NULL,
        latency_ms INTEGER,
        guild_count INTEGER NOT NULL,
        version TEXT NOT NULL,
        received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS makuops_service_heartbeats_latest_idx
      ON makuops_service_heartbeats (service_key, received_at DESC);
    `).then(() => undefined).catch((error) => {
      globalForPool.makuopsMonitorReady = undefined;
      throw error;
    });
  }
  await globalForPool.makuopsMonitorReady;
  return pool;
}

type BotHeartbeatInput = {
  connected: boolean;
  latencyMs: number | null;
  guildCount: number;
  version: string;
};

export async function recordBotHeartbeat(input: BotHeartbeatInput) {
  const pool = await ensureMonitorTable();
  await pool.query(
    `INSERT INTO makuops_service_heartbeats
      (service_key, connected, latency_ms, guild_count, version)
     VALUES ('makumakubotmini', $1, $2, $3, $4)`,
    [input.connected, input.latencyMs, input.guildCount, input.version],
  );
  await pool.query(
    `DELETE FROM makuops_service_heartbeats
     WHERE service_key = 'makumakubotmini' AND received_at < NOW() - INTERVAL '30 days'`,
  );
}

export async function getBotMonitorStatus() {
  const pool = await ensureMonitorTable();
  const [latestResult, sampleResult, historyResult] = await Promise.all([
    pool.query(
      `SELECT connected, latency_ms AS "latencyMs", guild_count AS "guildCount",
              version, received_at AS "receivedAt"
       FROM makuops_service_heartbeats
       WHERE service_key = 'makumakubotmini'
       ORDER BY received_at DESC
       LIMIT 1`,
    ),
    pool.query(
      `SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE connected)::int AS connected
       FROM makuops_service_heartbeats
       WHERE service_key = 'makumakubotmini'
         AND received_at >= NOW() - INTERVAL '24 hours'`,
    ),
    pool.query(
      `SELECT connected, received_at AS "receivedAt"
       FROM makuops_service_heartbeats
       WHERE service_key = 'makumakubotmini'
       ORDER BY received_at DESC
       LIMIT 24`,
    ),
  ]);
  const row = latestResult.rows[0];
  const samples = sampleResult.rows[0];
  const totalSamples = Number(samples.total);
  const sampleSuccessRate24h = totalSamples
    ? Math.round((Number(samples.connected) / totalSamples) * 1000) / 10
    : null;
  const history = historyResult.rows.reverse().map((item: { connected: boolean; receivedAt: Date | string }) => ({
    connected: item.connected,
    receivedAt: new Date(item.receivedAt).toISOString(),
  }));
  if (!row) {
    return {
      status: "unknown" as const,
      lastHeartbeatAt: null,
      latencyMs: null,
      guildCount: null,
      version: null,
      ageSeconds: null,
      sampleSuccessRate24h,
      sampleCount24h: totalSamples,
      history,
    };
  }
  const receivedAt = new Date(row.receivedAt);
  const ageSeconds = Math.max(0, Math.floor((Date.now() - receivedAt.getTime()) / 1000));
  const status = ageSeconds > 180 ? "offline" : row.connected ? "online" : "offline";
  return {
    status: status as "online" | "offline",
    lastHeartbeatAt: receivedAt.toISOString(),
    latencyMs: row.latencyMs === null ? null : Number(row.latencyMs),
    guildCount: Number(row.guildCount),
    version: row.version,
    ageSeconds,
    sampleSuccessRate24h,
    sampleCount24h: totalSamples,
    history,
  };
}
