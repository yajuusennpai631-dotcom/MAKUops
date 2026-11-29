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
      CREATE TABLE IF NOT EXISTS makuops_monitor_incidents (
        id BIGSERIAL PRIMARY KEY,
        service_key TEXT NOT NULL,
        incident_type TEXT NOT NULL,
        severity TEXT NOT NULL DEFAULT 'warning',
        summary TEXT NOT NULL,
        details TEXT NOT NULL,
        opened_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        resolved_at TIMESTAMPTZ,
        notification_status TEXT NOT NULL DEFAULT 'not_configured'
      );
      CREATE UNIQUE INDEX IF NOT EXISTS makuops_monitor_incidents_open_idx
      ON makuops_monitor_incidents (service_key, incident_type)
      WHERE resolved_at IS NULL;
      CREATE INDEX IF NOT EXISTS makuops_monitor_incidents_history_idx
      ON makuops_monitor_incidents (service_key, opened_at DESC);
      ALTER TABLE makuops_monitor_incidents
      ADD COLUMN IF NOT EXISTS notification_status TEXT NOT NULL DEFAULT 'not_configured';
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

type IncidentType = "heartbeat_timeout" | "gateway_disconnected" | "high_latency";

const incidentText: Record<IncidentType, { title: string; summary: string; severity: string }> = {
  heartbeat_timeout: {
    title: "Heartbeat timeout",
    summary: "MAKUMAKUBOTminiから180秒以上Heartbeatを受信していません。",
    severity: "critical",
  },
  gateway_disconnected: {
    title: "Discord Gateway disconnected",
    summary: "BotからDiscord Gateway切断状態が報告されました。",
    severity: "critical",
  },
  high_latency: {
    title: "High latency",
    summary: "直近3回連続でPingが500msを超えています。",
    severity: "warning",
  },
};

async function sendIncidentNotification(incident: {
  id: string;
  title: string;
  summary: string;
  severity: string;
  openedAt: string;
  statusLabel?: string;
}) {
  const webhook = process.env.MAKUOPS_DISCORD_WEBHOOK_URL;
  if (!webhook) return "not_configured";
  try {
    const response = await fetch(webhook, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        embeds: [{
          title: `MAKUops · ${incident.title}`,
          description: incident.summary,
          color: incident.severity === "success" ? 0x28a879 : incident.severity === "critical" ? 0xdf625c : 0xe0a34c,
          fields: [
            { name: "Service", value: "MAKUMAKUBOTmini", inline: true },
            { name: "Status", value: incident.statusLabel ?? "障害検知", inline: true },
            { name: incident.statusLabel === "復旧" ? "復旧日時" : "発生日時", value: new Date(incident.openedAt).toLocaleString("ja-JP", { timeZone: "Asia/Tokyo" }) },
          ],
          footer: { text: `Incident #${incident.id}` },
        }],
      }),
      signal: AbortSignal.timeout(5000),
      cache: "no-store",
    });
    return response.ok ? "sent" : "failed";
  } catch {
    return "failed";
  }
}

async function openIncident(type: IncidentType, details: string) {
  const pool = await ensureMonitorTable();
  const definition = incidentText[type];
  const inserted = await pool.query<{
    id: string;
    openedAt: Date | string;
  }>(
    `INSERT INTO makuops_monitor_incidents
      (service_key, incident_type, severity, summary, details)
     VALUES ('makumakubotmini', $1, $2, $3, $4)
     ON CONFLICT (service_key, incident_type) WHERE resolved_at IS NULL DO NOTHING
     RETURNING id::text AS id, opened_at AS "openedAt"`,
    [type, definition.severity, definition.summary, details],
  );
  const row = inserted.rows[0];
  if (!row) return;
  const openedAt = new Date(row.openedAt).toISOString();
  const notificationStatus = await sendIncidentNotification({
    id: row.id,
    title: definition.title,
    summary: details || definition.summary,
    severity: definition.severity,
    openedAt,
  });
  await pool.query(
    "UPDATE makuops_monitor_incidents SET notification_status = $1 WHERE id = $2",
    [notificationStatus, row.id],
  );
}

async function resolveIncident(type: IncidentType) {
  const pool = await ensureMonitorTable();
  const resolved = await pool.query<{ id: string; openedAt: Date | string }>(
    `UPDATE makuops_monitor_incidents
     SET resolved_at = NOW()
     WHERE service_key = 'makumakubotmini'
       AND incident_type = $1
       AND resolved_at IS NULL
     RETURNING id::text AS id, opened_at AS "openedAt"`,
    [type],
  );
  for (const incident of resolved.rows) {
    await sendIncidentNotification({
      id: incident.id,
      title: `${incidentText[type].title} · Recovered`,
      summary: `${incidentText[type].summary} 正常なHeartbeatを受信し、復旧を確認しました。`,
      severity: "success",
      openedAt: new Date().toISOString(),
      statusLabel: "復旧",
    });
  }
}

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

  if (!input.connected) {
    await openIncident("gateway_disconnected", "Discord Gatewayへの接続が切断状態です。Bot側の接続状態を確認してください。");
  } else {
    await resolveIncident("gateway_disconnected");
  }

  if (input.latencyMs !== null && input.latencyMs > 500) {
    const recent = await pool.query<{ highCount: number }>(
      `SELECT COUNT(*)::int AS "highCount"
       FROM (
         SELECT latency_ms
         FROM makuops_service_heartbeats
         WHERE service_key = 'makumakubotmini' AND latency_ms IS NOT NULL
         ORDER BY received_at DESC
         LIMIT 3
       ) recent_samples
       WHERE latency_ms > 500`,
    );
    if (recent.rows[0]?.highCount === 3) {
      await openIncident("high_latency", `直近3回のPingが500msを超過しています。最新値: ${input.latencyMs}ms`);
    }
  }
  if (input.connected && (input.latencyMs === null || input.latencyMs <= 500)) {
    await resolveIncident("high_latency");
  }
  await resolveIncident("heartbeat_timeout");
}

async function ensureHeartbeatTimeout(latest: { receivedAt: Date | string } | undefined) {
  if (!latest) return;
  const ageSeconds = Math.max(0, Math.floor((Date.now() - new Date(latest.receivedAt).getTime()) / 1000));
  if (ageSeconds > 180) {
    await openIncident("heartbeat_timeout", `最終Heartbeatから${ageSeconds}秒経過しています。BotプロセスとMAKUops接続設定を確認してください。`);
  }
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
  await ensureHeartbeatTimeout(row);
  const incidentsResult = await pool.query(
    `SELECT id::text AS id, incident_type AS type, severity, summary, details,
            opened_at AS "openedAt", resolved_at AS "resolvedAt",
            notification_status AS "notificationStatus"
     FROM makuops_monitor_incidents
     WHERE service_key = 'makumakubotmini' AND resolved_at IS NULL
     ORDER BY opened_at DESC`,
  );
  const samples = sampleResult.rows[0];
  const totalSamples = Number(samples.total);
  const sampleSuccessRate24h = totalSamples
    ? Math.round((Number(samples.connected) / totalSamples) * 1000) / 10
    : null;
  const history = historyResult.rows.reverse().map((item: { connected: boolean; receivedAt: Date | string }) => ({
    connected: item.connected,
    receivedAt: new Date(item.receivedAt).toISOString(),
  }));
  const incidents = incidentsResult.rows.map((item: {
    id: string;
    type: IncidentType;
    severity: string;
    summary: string;
    details: string;
    openedAt: Date | string;
    resolvedAt: Date | string | null;
    notificationStatus: string;
  }) => ({
    ...item,
    openedAt: new Date(item.openedAt).toISOString(),
    resolvedAt: item.resolvedAt ? new Date(item.resolvedAt).toISOString() : null,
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
      incidents,
      notificationConfigured: Boolean(process.env.MAKUOPS_DISCORD_WEBHOOK_URL),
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
    incidents,
    notificationConfigured: Boolean(process.env.MAKUOPS_DISCORD_WEBHOOK_URL),
  };
}

export async function getBotMonitorDetails(days: 7 | 30) {
  const pool = await ensureMonitorTable();
  const [dailyResult, incidentResult, currentResult] = await Promise.all([
    pool.query(
      `WITH bounds AS (
         SELECT CURRENT_DATE - ($1::int - 1) AS start_day,
                LEAST(CURRENT_DATE + INTERVAL '1 day', NOW()) AS end_at
       ),
       days AS (
         SELECT generate_series(start_day, CURRENT_DATE, INTERVAL '1 day') AS day
         FROM bounds
       ),
       samples AS (
         SELECT h.received_at, h.connected,
                LEAD(h.received_at) OVER (ORDER BY h.received_at) AS next_at
         FROM makuops_service_heartbeats h
         CROSS JOIN bounds
         WHERE h.service_key = 'makumakubotmini'
           AND h.received_at >= bounds.start_day - INTERVAL '90 seconds'
           AND h.received_at < bounds.end_at
       ),
       sample_total AS (
         SELECT COUNT(*)::int AS total
         FROM makuops_service_heartbeats h
         CROSS JOIN bounds
         WHERE h.service_key = 'makumakubotmini'
           AND h.received_at >= bounds.start_day
           AND h.received_at < bounds.end_at
       )
       SELECT day::date::text AS day,
              COUNT(h.received_at) FILTER (
                WHERE h.received_at >= day AND h.received_at < day + INTERVAL '1 day'
              )::int AS total,
              COUNT(h.received_at) FILTER (
                WHERE h.connected AND h.received_at >= day AND h.received_at < day + INTERVAL '1 day'
              )::int AS successful,
              COALESCE(SUM(
                CASE WHEN h.connected THEN GREATEST(
                  0,
                  EXTRACT(EPOCH FROM (
                    LEAST(
                      COALESCE(h.next_at, h.received_at + INTERVAL '90 seconds'),
                      h.received_at + INTERVAL '90 seconds',
                      day + INTERVAL '1 day',
                      bounds.end_at
                    ) - GREATEST(h.received_at, day)
                  ))
                ) ELSE 0 END
              ), 0)::numeric AS "upSeconds",
              EXTRACT(EPOCH FROM (LEAST(day + INTERVAL '1 day', bounds.end_at) - day))::numeric AS "durationSeconds",
              CASE WHEN sample_total.total = 0 THEN NULL
                   ELSE ROUND(
                     COALESCE(SUM(
                       CASE WHEN h.connected THEN GREATEST(
                         0,
                         EXTRACT(EPOCH FROM (
                           LEAST(
                             COALESCE(h.next_at, h.received_at + INTERVAL '90 seconds'),
                             h.received_at + INTERVAL '90 seconds',
                             day + INTERVAL '1 day',
                             bounds.end_at
                           ) - GREATEST(h.received_at, day)
                         ))
                       ) ELSE 0 END
                     ), 0) * 100
                     / NULLIF(EXTRACT(EPOCH FROM (LEAST(day + INTERVAL '1 day', bounds.end_at) - day)), 0),
                     2
                   )
              END AS rate
       FROM days
       CROSS JOIN bounds
       CROSS JOIN sample_total
       LEFT JOIN samples h
         ON h.received_at < day + INTERVAL '1 day'
        AND COALESCE(h.next_at, h.received_at + INTERVAL '90 seconds') > day
       GROUP BY day, bounds.end_at, sample_total.total
       ORDER BY day`,
      [days],
    ),
    pool.query(
      `SELECT id::text AS id, incident_type AS type, severity, summary, details,
              opened_at AS "openedAt", resolved_at AS "resolvedAt",
              notification_status AS "notificationStatus"
       FROM makuops_monitor_incidents
       WHERE service_key = 'makumakubotmini'
         AND opened_at >= NOW() - ($1::int * INTERVAL '1 day')
       ORDER BY opened_at DESC
       LIMIT 100`,
      [days],
    ),
    pool.query(
      `SELECT COUNT(*) FILTER (WHERE connected)::int AS connected,
              COUNT(*)::int AS total,
              AVG(latency_ms) AS "averageLatency",
              MAX(latency_ms) AS "maxLatency"
       FROM makuops_service_heartbeats
       WHERE service_key = 'makumakubotmini'
         AND received_at >= NOW() - ($1::int * INTERVAL '1 day')`,
      [days],
    ),
  ]);
  const current = currentResult.rows[0];
  const total = Number(current.total);
  const daily = dailyResult.rows.map((item: {
    day: string;
    total: number;
    successful: number;
    upSeconds: string | number;
    durationSeconds: string | number;
    rate: string | null;
  }) => ({
    day: item.day,
    sampleCount: Number(item.total),
    successCount: Number(item.successful),
    upSeconds: Number(item.upSeconds),
    durationSeconds: Number(item.durationSeconds),
    uptimeRate: item.rate === null ? null : Number(item.rate),
  }));
  const measuredSeconds = daily.reduce((sum, item) => sum + item.durationSeconds, 0);
  const uptimeSeconds = daily.reduce((sum, item) => sum + item.upSeconds, 0);
  const successRate = total && measuredSeconds
    ? Math.round((uptimeSeconds / measuredSeconds) * 10000) / 100
    : null;
  const incidents = incidentResult.rows.map((item: {
    id: string;
    type: IncidentType;
    severity: string;
    summary: string;
    details: string;
    openedAt: Date | string;
    resolvedAt: Date | string | null;
    notificationStatus: string;
  }) => ({
    ...item,
    openedAt: new Date(item.openedAt).toISOString(),
    resolvedAt: item.resolvedAt ? new Date(item.resolvedAt).toISOString() : null,
  }));
  const openIncidents = incidents.filter((incident) => !incident.resolvedAt);
  const suggestions: Record<IncidentType, string> = {
    heartbeat_timeout: "BotのRailwayデプロイ状態、プロセスログ、MAKUOPS_HEARTBEAT_URLとMAKUOPS_HEARTBEAT_TOKENの設定を確認してください。",
    gateway_disconnected: "Discord Gatewayへの再接続状態、BotのDiscord接続ログ、Discord側の障害情報を確認してください。",
    high_latency: "RailwayのCPU・メモリ使用量、イベントループ負荷、外部API応答時間を確認してください。",
  };
  const analysis = openIncidents.length
    ? openIncidents.map((incident) => `${incident.details} 対応案: ${suggestions[incident.type as IncidentType]}`)
    : incidents.length
      ? [`過去${days}日間に${incidents.length}件の障害イベントが記録されています。現在、未解決の障害はありません。`]
      : [`過去${days}日間の障害イベントはありません。Heartbeatが未受信の場合、稼働率はまだ評価できません。`];
  return {
    days,
    uptimeRate: successRate,
    sampleCount: total,
    averageLatencyMs: current.averageLatency === null ? null : Math.round(Number(current.averageLatency)),
    maxLatencyMs: current.maxLatency === null ? null : Number(current.maxLatency),
    daily,
    incidents,
    analysis,
  };
}
