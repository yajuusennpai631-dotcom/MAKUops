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
  makuopsCommandMonitorReady?: Promise<void>;
};

function getPool() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not configured");
  if (!globalForPool.makuopsAuditPool) {
    globalForPool.makuopsAuditPool = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: 3,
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


export type BotCommandMetricInput = {
  name: string;
  invocations: number;
  successes: number;
  failures: number;
  totalDurationMs: number;
  maxDurationMs: number;
  durationBuckets: number[];
  errorTypes: Record<string, number>;
};

async function ensureCommandMonitorTables() {
  const pool = await ensureMonitorTable();
  if (!globalForPool.makuopsCommandMonitorReady) {
    globalForPool.makuopsCommandMonitorReady = pool.query(`
      CREATE TABLE IF NOT EXISTS makuops_command_registry (
        service_key TEXT NOT NULL,
        command_name TEXT NOT NULL,
        first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (service_key, command_name)
      );
      CREATE TABLE IF NOT EXISTS makuops_command_metrics (
        id BIGSERIAL PRIMARY KEY,
        service_key TEXT NOT NULL,
        command_name TEXT NOT NULL,
        bucket_at TIMESTAMPTZ NOT NULL,
        invocations INTEGER NOT NULL,
        successes INTEGER NOT NULL,
        failures INTEGER NOT NULL,
        total_duration_ms BIGINT NOT NULL,
        max_duration_ms INTEGER NOT NULL,
        duration_buckets INTEGER[] NOT NULL,
        error_types JSONB NOT NULL DEFAULT '{}'::jsonb,
        UNIQUE (service_key, command_name, bucket_at)
      );
      ALTER TABLE makuops_command_metrics
        ADD COLUMN IF NOT EXISTS error_types JSONB NOT NULL DEFAULT '{}'::jsonb;
      CREATE INDEX IF NOT EXISTS makuops_command_metrics_time_idx
        ON makuops_command_metrics (service_key, bucket_at DESC);
    `).then(() => undefined).catch((error) => {
      globalForPool.makuopsCommandMonitorReady = undefined;
      throw error;
    });
  }
  await globalForPool.makuopsCommandMonitorReady;
  return pool;
}

async function evaluateCommandIncident(name: string) {
  const pool = await ensureCommandMonitorTables();
  const incidentType = `command_failure:${name}`;
  const commandLabel = name.startsWith("!") ? name : `/${name}`;
  const recent = await pool.query<{ invocations: number; failures: number }>(
    `SELECT COALESCE(SUM(invocations), 0)::int AS invocations,
            COALESCE(SUM(failures), 0)::int AS failures
     FROM makuops_command_metrics
     WHERE service_key = 'makumakubotmini'
       AND command_name = $1
       AND bucket_at >= NOW() - INTERVAL '15 minutes'`,
    [name],
  );
  const invocations = Number(recent.rows[0]?.invocations ?? 0);
  const failures = Number(recent.rows[0]?.failures ?? 0);
  if (invocations >= 5 && failures >= 3) {
    const inserted = await pool.query<{ id: string; openedAt: Date | string }>(
      `INSERT INTO makuops_monitor_incidents
        (service_key, incident_type, severity, summary, details)
       VALUES ('makumakubotmini', $1, 'warning', $2, $3)
       ON CONFLICT (service_key, incident_type) WHERE resolved_at IS NULL DO NOTHING
       RETURNING id::text AS id, opened_at AS "openedAt"`,
      [incidentType, `コマンド ${commandLabel} で失敗が増加しています。`, `直近15分の実行 ${invocations}回中、失敗 ${failures}回です。コマンドのログと依存サービスを確認してください。`],
    );
    const row = inserted.rows[0];
    if (row) {
      const notificationStatus = await sendIncidentNotification({
        id: row.id,
        title: `Command failure · ${commandLabel}`,
        summary: `直近15分の実行 ${invocations}回中、失敗 ${failures}回です。`,
        severity: "warning",
        openedAt: new Date(row.openedAt).toISOString(),
      });
      await pool.query("UPDATE makuops_monitor_incidents SET notification_status = $1 WHERE id = $2", [notificationStatus, row.id]);
    }
    return;
  }

  const resolved = await pool.query<{ id: string }>(
    `UPDATE makuops_monitor_incidents
     SET resolved_at = NOW()
     WHERE service_key = 'makumakubotmini'
       AND incident_type = $1
       AND resolved_at IS NULL
     RETURNING id::text AS id`,
    [incidentType],
  );
  for (const row of resolved.rows) {
    await sendIncidentNotification({
      id: row.id,
      title: `Command recovered · ${commandLabel}`,
      summary: `直近15分の失敗条件を下回りました。コマンド ${commandLabel} の状態を復旧扱いにしました。`,
      severity: "success",
      openedAt: new Date().toISOString(),
      statusLabel: "復旧",
    });
  }
}

export async function recordBotCommandMetrics(
  registeredCommands: string[],
  metrics: BotCommandMetricInput[],
) {
  const pool = await ensureCommandMonitorTables();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    if (registeredCommands.length > 0) {
      // One bulk upsert instead of one query per command (560+/minute).
      await client.query(
        `INSERT INTO makuops_command_registry (service_key, command_name)
         SELECT 'makumakubotmini', unnest($1::text[])
         ON CONFLICT (service_key, command_name)
         DO UPDATE SET last_seen_at = NOW()`,
        [registeredCommands],
      );
    }
    for (const metric of metrics) {
      await client.query(
        `INSERT INTO makuops_command_metrics
          (service_key, command_name, bucket_at, invocations, successes, failures,
           total_duration_ms, max_duration_ms, duration_buckets, error_types)
         VALUES ('makumakubotmini', $1, date_trunc('minute', NOW()), $2, $3, $4, $5, $6, $7::integer[], $8::jsonb)
         ON CONFLICT (service_key, command_name, bucket_at)
         DO UPDATE SET
           invocations = makuops_command_metrics.invocations + EXCLUDED.invocations,
           successes = makuops_command_metrics.successes + EXCLUDED.successes,
           failures = makuops_command_metrics.failures + EXCLUDED.failures,
           total_duration_ms = makuops_command_metrics.total_duration_ms + EXCLUDED.total_duration_ms,
           max_duration_ms = GREATEST(makuops_command_metrics.max_duration_ms, EXCLUDED.max_duration_ms),
           duration_buckets = ARRAY(
             SELECT old_count + new_count
             FROM unnest(makuops_command_metrics.duration_buckets, EXCLUDED.duration_buckets)
               WITH ORDINALITY AS counts(old_count, new_count, position)
             ORDER BY position
           ),
           error_types = COALESCE((
             SELECT jsonb_object_agg(error_name, total_count)
             FROM (
               SELECT error_name, SUM(error_count)::int AS total_count
               FROM (
                 SELECT key AS error_name, value::int AS error_count
                 FROM jsonb_each_text(makuops_command_metrics.error_types)
                 UNION ALL
                 SELECT key AS error_name, value::int AS error_count
                 FROM jsonb_each_text(EXCLUDED.error_types)
               ) error_rows
               GROUP BY error_name
             ) error_totals
           ), '{}'::jsonb)`,
        [
          metric.name,
          metric.invocations,
          metric.successes,
          metric.failures,
          metric.totalDurationMs,
          metric.maxDurationMs,
          metric.durationBuckets,
          JSON.stringify(metric.errorTypes),
        ],
      );
    }
    await client.query(
      "DELETE FROM makuops_command_metrics WHERE service_key = 'makumakubotmini' AND bucket_at < NOW() - INTERVAL '90 days'",
    );
    await client.query("COMMIT");
    for (const metric of metrics) {
      try {
        await evaluateCommandIncident(metric.name);
      } catch (error) {
        console.error("MAKUops command incident evaluation failed", error);
      }
    }
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function getBotCommandMonitorDetails(days: 1 | 7 | 30) {
  const pool = await ensureCommandMonitorTables();
  const [registryResult, metricResult, dailyResult] = await Promise.all([
    pool.query(
      `SELECT command_name AS name, first_seen_at AS "firstSeenAt", last_seen_at AS "lastSeenAt"
       FROM makuops_command_registry
       WHERE service_key = 'makumakubotmini'
       ORDER BY command_name`,
    ),
    pool.query(
      `SELECT command_name AS name,
              SUM(invocations)::int AS invocations,
              SUM(successes)::int AS successes,
              SUM(failures)::int AS failures,
              SUM(total_duration_ms)::bigint AS "totalDurationMs",
              MAX(max_duration_ms)::int AS "maxDurationMs",
              SUM(duration_buckets[1])::int AS b1,
              SUM(duration_buckets[2])::int AS b2,
              SUM(duration_buckets[3])::int AS b3,
              SUM(duration_buckets[4])::int AS b4,
              SUM(duration_buckets[5])::int AS b5,
              SUM(duration_buckets[6])::int AS b6,
              SUM(duration_buckets[7])::int AS b7,
              SUM(duration_buckets[8])::int AS b8,
              SUM(duration_buckets[9])::int AS b9,
              SUM(duration_buckets[10])::int AS b10,
              array_agg(error_types) AS "errorTypes",
              MAX(bucket_at) AS "lastExecutedAt"
       FROM makuops_command_metrics
       WHERE service_key = 'makumakubotmini'
         AND bucket_at >= NOW() - ($1::int * INTERVAL '1 day')
       GROUP BY command_name
       ORDER BY command_name`,
      [days],
    ),
    pool.query(
      `SELECT bucket_at::date::text AS day,
              SUM(invocations)::int AS invocations,
              SUM(successes)::int AS successes,
              SUM(failures)::int AS failures,
              CASE WHEN SUM(invocations) = 0 THEN NULL
                   ELSE ROUND(SUM(successes)::numeric * 100 / SUM(invocations), 2)
              END AS "successRate"
       FROM makuops_command_metrics
       WHERE service_key = 'makumakubotmini'
         AND bucket_at >= NOW() - ($1::int * INTERVAL '1 day')
       GROUP BY bucket_at::date
       ORDER BY bucket_at::date`,
      [days],
    ),
  ]);
  const byName = new Map<string, Record<string, unknown>>(
    metricResult.rows.map((row: Record<string, unknown>) => [String(row.name), row] as const),
  );
  const commands = registryResult.rows.map((registered: { name: string; firstSeenAt: Date | string; lastSeenAt: Date | string }) => {
    const row = byName.get(registered.name) as Record<string, unknown> | undefined;
    const invocations = Number(row?.invocations ?? 0);
    const successes = Number(row?.successes ?? 0);
    const failures = Number(row?.failures ?? 0);
    const buckets = row ? Array.from({ length: 10 }, (_, i) => Number(row[`b${i + 1}`] ?? 0)) : [];
    const errorTypes: Record<string, number> = {};
    for (const item of (row?.errorTypes as Record<string, number>[] | undefined) ?? []) {
      for (const [errorName, count] of Object.entries(item ?? {})) {
        errorTypes[errorName] = (errorTypes[errorName] ?? 0) + Number(count);
      }
    }
    const p95Target = Math.ceil(invocations * 0.95);
    let cumulative = 0;
    let p95DurationMs: number | null = null;
    const bounds = [10, 25, 50, 100, 250, 500, 1000, 2500, 5000, null] as const;
    for (let i = 0; i < buckets.length; i++) {
      cumulative += buckets[i];
      if (cumulative >= p95Target && p95Target > 0) {
        p95DurationMs = bounds[i];
        break;
      }
    }
    return {
      name: registered.name,
      firstSeenAt: new Date(registered.firstSeenAt).toISOString(),
      lastSeenAt: row?.lastExecutedAt ? new Date(row.lastExecutedAt as Date | string).toISOString() : null,
      invocations,
      successes,
      failures,
      successRate: invocations ? Math.round((successes / invocations) * 10000) / 100 : null,
      averageDurationMs: invocations ? Math.round(Number(row?.totalDurationMs ?? 0) / invocations) : null,
      maxDurationMs: row ? Number(row.maxDurationMs) : null,
      p95DurationMs,
      errorTypes,
      status: !invocations ? "unobserved" : failures ? "warning" : "healthy",
    };
  });
  const totalInvocations = commands.reduce((sum, item) => sum + item.invocations, 0);
  const totalSuccesses = commands.reduce((sum, item) => sum + item.successes, 0);
  const totalFailures = commands.reduce((sum, item) => sum + item.failures, 0);
  return {
    days,
    totalCommands: commands.length,
    observedCommands: commands.filter((item) => item.invocations > 0).length,
    invocations: totalInvocations,
    successes: totalSuccesses,
    failures: totalFailures,
    successRate: totalInvocations ? Math.round((totalSuccesses / totalInvocations) * 10000) / 100 : null,
    commands,
    daily: dailyResult.rows.map((row: { day: string; invocations: number; successes: number; failures: number; successRate: string | null }) => ({
      day: row.day,
      invocations: Number(row.invocations),
      successes: Number(row.successes),
      failures: Number(row.failures),
      successRate: row.successRate === null ? null : Number(row.successRate),
    })),
  };
}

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
    ? openIncidents.map((incident) => `${incident.details} 対応案: ${suggestions[incident.type as IncidentType] ?? "該当コマンドのエラー分類、実行時間、直近のデプロイを確認してください。"}`)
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
