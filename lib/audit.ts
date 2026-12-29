// MAKUops storage: SQLite on the service volume (node:sqlite, no extra deps).
// Previously this used a dedicated Postgres service (~106MB resident).
// On first boot with an empty SQLite file, existing rows are imported once
// from DATABASE_URL (Postgres) if it is still configured, so history is kept.
// The Postgres service itself is left untouched as the pre-migration backup;
// deleting it is a separate, explicitly confirmed step.
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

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

const globalForDb = globalThis as typeof globalThis & {
  makuopsDb?: DatabaseSync;
  makuopsDbReady?: Promise<DatabaseSync>;
};

function sqlitePath() {
  if (process.env.MAKUOPS_SQLITE_PATH) return process.env.MAKUOPS_SQLITE_PATH;
  const mount = process.env.RAILWAY_VOLUME_MOUNT_PATH;
  if (mount) return join(mount, "makuops.sqlite");
  return null;
}

function openDb() {
  if (globalForDb.makuopsDb) return globalForDb.makuopsDb;
  const path = sqlitePath();
  if (!path) {
    throw new Error(
      "MAKUops SQLite path is not configured (attach a volume or set MAKUOPS_SQLITE_PATH)",
    );
  }
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS makuops_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS makuops_operation_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      actor_discord_id TEXT NOT NULL,
      project_id TEXT NOT NULL,
      environment_id TEXT NOT NULL,
      service_id TEXT NOT NULL,
      service_name TEXT,
      action TEXT NOT NULL,
      target_id TEXT,
      summary TEXT NOT NULL,
      success INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS makuops_operation_history_created_at_idx
      ON makuops_operation_history (project_id, created_at DESC);
    CREATE TABLE IF NOT EXISTS makuops_service_heartbeats (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      service_key TEXT NOT NULL,
      connected INTEGER NOT NULL,
      latency_ms INTEGER,
      guild_count INTEGER NOT NULL,
      version TEXT NOT NULL,
      received_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS makuops_service_heartbeats_latest_idx
      ON makuops_service_heartbeats (service_key, received_at DESC);
    CREATE TABLE IF NOT EXISTS makuops_monitor_incidents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      service_key TEXT NOT NULL,
      incident_type TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'warning',
      summary TEXT NOT NULL,
      details TEXT NOT NULL,
      opened_at TEXT NOT NULL,
      resolved_at TEXT,
      notification_status TEXT NOT NULL DEFAULT 'not_configured'
    );
    CREATE UNIQUE INDEX IF NOT EXISTS makuops_monitor_incidents_open_idx
      ON makuops_monitor_incidents (service_key, incident_type)
      WHERE resolved_at IS NULL;
    CREATE INDEX IF NOT EXISTS makuops_monitor_incidents_history_idx
      ON makuops_monitor_incidents (service_key, opened_at DESC);
    CREATE TABLE IF NOT EXISTS makuops_command_registry (
      service_key TEXT NOT NULL,
      command_name TEXT NOT NULL,
      first_seen_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      PRIMARY KEY (service_key, command_name)
    );
    CREATE TABLE IF NOT EXISTS makuops_command_metrics (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      service_key TEXT NOT NULL,
      command_name TEXT NOT NULL,
      bucket_at TEXT NOT NULL,
      invocations INTEGER NOT NULL,
      successes INTEGER NOT NULL,
      failures INTEGER NOT NULL,
      total_duration_ms INTEGER NOT NULL,
      max_duration_ms INTEGER NOT NULL,
      duration_buckets TEXT NOT NULL,
      error_types TEXT NOT NULL DEFAULT '{}',
      UNIQUE (service_key, command_name, bucket_at)
    );
    CREATE INDEX IF NOT EXISTS makuops_command_metrics_time_idx
      ON makuops_command_metrics (service_key, bucket_at DESC);
  `);
  globalForDb.makuopsDb = db;
  return db;
}

const iso = (value: Date | string) => new Date(value).toISOString();
const nowIso = () => new Date().toISOString();
const minutesAgoIso = (minutes: number) =>
  new Date(Date.now() - minutes * 60_000).toISOString();
const daysAgoIso = (days: number) =>
  new Date(Date.now() - days * 86_400_000).toISOString();

async function importFromPostgres(db: DatabaseSync) {
  const done = db
    .prepare("SELECT value FROM makuops_meta WHERE key = 'pg_imported_at'")
    .get() as { value: string } | undefined;
  if (done || !process.env.DATABASE_URL) return;
  const { Pool } = await import("pg");
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    max: 1,
    connectionTimeoutMillis: 5000,
  });
  try {
    const tables: Array<{
      name: string;
      columns: string[];
      convert?: (row: Record<string, unknown>) => unknown[];
    }> = [
      {
        name: "makuops_operation_history",
        columns: [
          "id", "actor_discord_id", "project_id", "environment_id", "service_id",
          "service_name", "action", "target_id", "summary", "success", "created_at",
        ],
      },
      {
        name: "makuops_service_heartbeats",
        columns: ["id", "service_key", "connected", "latency_ms", "guild_count", "version", "received_at"],
      },
      {
        name: "makuops_monitor_incidents",
        columns: [
          "id", "service_key", "incident_type", "severity", "summary", "details",
          "opened_at", "resolved_at", "notification_status",
        ],
      },
      {
        name: "makuops_command_registry",
        columns: ["service_key", "command_name", "first_seen_at", "last_seen_at"],
      },
      {
        name: "makuops_command_metrics",
        columns: [
          "id", "service_key", "command_name", "bucket_at", "invocations", "successes",
          "failures", "total_duration_ms", "max_duration_ms", "duration_buckets", "error_types",
        ],
      },
    ];
    for (const table of tables) {
      let rows: Array<Record<string, unknown>>;
      try {
        const result = await pool.query(
          `SELECT ${table.columns.join(", ")} FROM ${table.name}`,
        );
        rows = result.rows as Array<Record<string, unknown>>;
      } catch {
        continue; // table may not exist yet on a fresh Postgres
      }
      const stmt = db.prepare(
        `INSERT OR IGNORE INTO ${table.name} (${table.columns.join(", ")})
         VALUES (${table.columns.map(() => "?").join(", ")})`,
      );
      db.exec("BEGIN");
      try {
        for (const row of rows) {
          stmt.run(
            ...table.columns.map((column) => {
              const value = row[column];
              if (value === null || value === undefined) return null;
              if (typeof value === "boolean") return value ? 1 : 0;
              if (value instanceof Date) return value.toISOString();
              if (Array.isArray(value) || typeof value === "object")
                return JSON.stringify(value);
              return value as string | number;
            }),
          );
        }
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
      console.log(`MAKUops SQLite import: ${table.name} ${rows.length} rows`);
    }
    db.prepare(
      "INSERT OR REPLACE INTO makuops_meta (key, value) VALUES ('pg_imported_at', ?)",
    ).run(nowIso());
  } finally {
    await pool.end().catch(() => undefined);
  }
}

async function ensureDb() {
  if (!globalForDb.makuopsDbReady) {
    globalForDb.makuopsDbReady = (async () => {
      const db = openDb();
      try {
        await importFromPostgres(db);
      } catch (error) {
        // Keep monitoring alive on SQLite; import retries on next restart.
        console.error("MAKUops Postgres import failed; continuing on SQLite", error);
      }
      return db;
    })().catch((error) => {
      globalForDb.makuopsDbReady = undefined;
      throw error;
    });
  }
  return globalForDb.makuopsDbReady;
}

export async function recordOperation(input: AuditInput) {
  const db = await ensureDb();
  db.prepare(
    `INSERT INTO makuops_operation_history
      (actor_discord_id, project_id, environment_id, service_id, service_name, action, target_id, summary, success, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    input.actorDiscordId,
    input.projectId,
    input.environmentId,
    input.serviceId,
    input.serviceName,
    input.action,
    input.targetId,
    input.summary,
    input.success ? 1 : 0,
    nowIso(),
  );
}

export async function getOperationHistory(projectId: string): Promise<AuditRow[]> {
  const db = await ensureDb();
  const rows = db
    .prepare(
      `SELECT id, actor_discord_id, project_id, environment_id, service_id,
              service_name, action, target_id, summary, success, created_at
       FROM makuops_operation_history
       WHERE project_id = ?
       ORDER BY created_at DESC
       LIMIT 100`,
    )
    .all(projectId) as Array<Record<string, unknown>>;
  return rows.map((row) => ({
    id: String(row.id),
    actorDiscordId: String(row.actor_discord_id),
    projectId: String(row.project_id),
    environmentId: String(row.environment_id),
    serviceId: String(row.service_id),
    serviceName: (row.service_name as string | null) ?? null,
    action: String(row.action),
    targetId: (row.target_id as string | null) ?? null,
    summary: String(row.summary),
    success: Boolean(row.success),
    createdAt: iso(row.created_at as string),
  }));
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

async function evaluateCommandIncident(db: DatabaseSync, name: string) {
  const incidentType = `command_failure:${name}`;
  const commandLabel = name.startsWith("!") ? name : `/${name}`;
  const recent = db
    .prepare(
      `SELECT COALESCE(SUM(invocations), 0) AS invocations,
              COALESCE(SUM(failures), 0) AS failures
       FROM makuops_command_metrics
       WHERE service_key = 'makumakubotmini'
         AND command_name = ?
         AND bucket_at >= ?`,
    )
    .get(name, minutesAgoIso(15)) as { invocations: number; failures: number };
  const invocations = Number(recent.invocations ?? 0);
  const failures = Number(recent.failures ?? 0);
  if (invocations >= 5 && failures >= 3) {
    const openedAt = nowIso();
    const inserted = db
      .prepare(
        `INSERT OR IGNORE INTO makuops_monitor_incidents
          (service_key, incident_type, severity, summary, details, opened_at)
         VALUES ('makumakubotmini', ?, 'warning', ?, ?, ?)`,
      )
      .run(
        incidentType,
        `コマンド ${commandLabel} で失敗が増加しています。`,
        `直近15分の実行 ${invocations}回中、失敗 ${failures}回です。コマンドのログと依存サービスを確認してください。`,
        openedAt,
      );
    if (Number(inserted.changes) > 0) {
      const id = String(inserted.lastInsertRowid);
      const notificationStatus = await sendIncidentNotification({
        id,
        title: `Command failure · ${commandLabel}`,
        summary: `直近15分の実行 ${invocations}回中、失敗 ${failures}回です。`,
        severity: "warning",
        openedAt,
      });
      db.prepare(
        "UPDATE makuops_monitor_incidents SET notification_status = ? WHERE id = ?",
      ).run(notificationStatus, id);
    }
    return;
  }

  const resolved = db
    .prepare(
      `SELECT id FROM makuops_monitor_incidents
       WHERE service_key = 'makumakubotmini'
         AND incident_type = ?
         AND resolved_at IS NULL`,
    )
    .all(incidentType) as Array<{ id: number }>;
  if (resolved.length) {
    db.prepare(
      `UPDATE makuops_monitor_incidents SET resolved_at = ?
       WHERE service_key = 'makumakubotmini'
         AND incident_type = ?
         AND resolved_at IS NULL`,
    ).run(nowIso(), incidentType);
  }
  for (const row of resolved) {
    await sendIncidentNotification({
      id: String(row.id),
      title: `Command recovered · ${commandLabel}`,
      summary: `直近15分の失敗条件を下回りました。コマンド ${commandLabel} の状態を復旧扱いにしました。`,
      severity: "success",
      openedAt: nowIso(),
      statusLabel: "復旧",
    });
  }
}

export async function recordBotCommandMetrics(
  registeredCommands: string[],
  metrics: BotCommandMetricInput[],
) {
  const db = await ensureDb();
  const now = nowIso();
  const bucketAt = new Date(Math.floor(Date.now() / 60_000) * 60_000).toISOString();
  db.exec("BEGIN");
  try {
    const registryStmt = db.prepare(
      `INSERT INTO makuops_command_registry (service_key, command_name, first_seen_at, last_seen_at)
       VALUES ('makumakubotmini', ?, ?, ?)
       ON CONFLICT (service_key, command_name) DO UPDATE SET last_seen_at = excluded.last_seen_at`,
    );
    for (const name of registeredCommands) registryStmt.run(name, now, now);

    const selectStmt = db.prepare(
      `SELECT duration_buckets, error_types FROM makuops_command_metrics
       WHERE service_key = 'makumakubotmini' AND command_name = ? AND bucket_at = ?`,
    );
    const upsertStmt = db.prepare(
      `INSERT INTO makuops_command_metrics
        (service_key, command_name, bucket_at, invocations, successes, failures,
         total_duration_ms, max_duration_ms, duration_buckets, error_types)
       VALUES ('makumakubotmini', ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (service_key, command_name, bucket_at) DO UPDATE SET
         invocations = makuops_command_metrics.invocations + excluded.invocations,
         successes = makuops_command_metrics.successes + excluded.successes,
         failures = makuops_command_metrics.failures + excluded.failures,
         total_duration_ms = makuops_command_metrics.total_duration_ms + excluded.total_duration_ms,
         max_duration_ms = MAX(makuops_command_metrics.max_duration_ms, excluded.max_duration_ms),
         duration_buckets = excluded.duration_buckets,
         error_types = excluded.error_types`,
    );
    for (const metric of metrics) {
      const existing = selectStmt.get(metric.name, bucketAt) as
        | { duration_buckets: string; error_types: string }
        | undefined;
      const oldBuckets = existing
        ? (JSON.parse(existing.duration_buckets) as number[])
        : [];
      const buckets = metric.durationBuckets.map(
        (count, i) => Number(oldBuckets[i] ?? 0) + Number(count),
      );
      const errorTypes: Record<string, number> = existing
        ? { ...(JSON.parse(existing.error_types) as Record<string, number>) }
        : {};
      for (const [errorName, count] of Object.entries(metric.errorTypes)) {
        errorTypes[errorName] = (errorTypes[errorName] ?? 0) + Number(count);
      }
      upsertStmt.run(
        metric.name,
        bucketAt,
        metric.invocations,
        metric.successes,
        metric.failures,
        metric.totalDurationMs,
        metric.maxDurationMs,
        JSON.stringify(buckets),
        JSON.stringify(errorTypes),
      );
    }
    db.prepare(
      "DELETE FROM makuops_command_metrics WHERE service_key = 'makumakubotmini' AND bucket_at < ?",
    ).run(daysAgoIso(90));
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  for (const metric of metrics) {
    try {
      await evaluateCommandIncident(db, metric.name);
    } catch (error) {
      console.error("MAKUops command incident evaluation failed", error);
    }
  }
}

export async function getBotCommandMonitorDetails(days: 1 | 7 | 30) {
  const db = await ensureDb();
  const since = daysAgoIso(days);
  const registry = db
    .prepare(
      `SELECT command_name AS name, first_seen_at, last_seen_at
       FROM makuops_command_registry
       WHERE service_key = 'makumakubotmini'
       ORDER BY command_name`,
    )
    .all() as Array<{ name: string; first_seen_at: string; last_seen_at: string }>;
  const metricRows = db
    .prepare(
      `SELECT command_name AS name, bucket_at, invocations, successes, failures,
              total_duration_ms, max_duration_ms, duration_buckets, error_types
       FROM makuops_command_metrics
       WHERE service_key = 'makumakubotmini' AND bucket_at >= ?
       ORDER BY bucket_at`,
    )
    .all(since) as Array<Record<string, unknown>>;

  type Agg = {
    invocations: number;
    successes: number;
    failures: number;
    totalDurationMs: number;
    maxDurationMs: number;
    buckets: number[];
    errorTypes: Record<string, number>;
    lastExecutedAt: string | null;
  };
  const byName = new Map<string, Agg>();
  const dailyMap = new Map<
    string,
    { day: string; invocations: number; successes: number; failures: number }
  >();
  for (const row of metricRows) {
    const name = String(row.name);
    const agg =
      byName.get(name) ??
      ({
        invocations: 0,
        successes: 0,
        failures: 0,
        totalDurationMs: 0,
        maxDurationMs: 0,
        buckets: Array.from({ length: 10 }, () => 0),
        errorTypes: {},
        lastExecutedAt: null,
      } as Agg);
    agg.invocations += Number(row.invocations);
    agg.successes += Number(row.successes);
    agg.failures += Number(row.failures);
    agg.totalDurationMs += Number(row.total_duration_ms);
    agg.maxDurationMs = Math.max(agg.maxDurationMs, Number(row.max_duration_ms));
    const buckets = JSON.parse(String(row.duration_buckets)) as number[];
    buckets.forEach((count, i) => {
      if (i < 10) agg.buckets[i] += Number(count);
    });
    const errorTypes = JSON.parse(String(row.error_types)) as Record<string, number>;
    for (const [errorName, count] of Object.entries(errorTypes ?? {})) {
      agg.errorTypes[errorName] = (agg.errorTypes[errorName] ?? 0) + Number(count);
    }
    agg.lastExecutedAt = String(row.bucket_at);
    byName.set(name, agg);

    const day = String(row.bucket_at).slice(0, 10);
    const daily =
      dailyMap.get(day) ?? { day, invocations: 0, successes: 0, failures: 0 };
    daily.invocations += Number(row.invocations);
    daily.successes += Number(row.successes);
    daily.failures += Number(row.failures);
    dailyMap.set(day, daily);
  }

  const commands = registry.map((registered) => {
    const row = byName.get(registered.name);
    const invocations = row?.invocations ?? 0;
    const successes = row?.successes ?? 0;
    const failures = row?.failures ?? 0;
    const buckets = row?.buckets ?? [];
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
      firstSeenAt: iso(registered.first_seen_at),
      lastExecutedAt: row?.lastExecutedAt ? iso(row.lastExecutedAt) : null,
      invocations,
      successes,
      failures,
      successRate: invocations ? Math.round((successes / invocations) * 10000) / 100 : null,
      averageDurationMs: invocations ? Math.round((row?.totalDurationMs ?? 0) / invocations) : null,
      maxDurationMs: row ? row.maxDurationMs : null,
      p95DurationMs,
      errorTypes: row?.errorTypes ?? {},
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
    daily: [...dailyMap.values()]
      .sort((a, b) => a.day.localeCompare(b.day))
      .map((row) => ({
        ...row,
        successRate: row.invocations
          ? Math.round((row.successes * 10000) / row.invocations) / 100
          : null,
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

async function openIncident(db: DatabaseSync, type: IncidentType, details: string) {
  const definition = incidentText[type];
  const openedAt = nowIso();
  const inserted = db
    .prepare(
      `INSERT OR IGNORE INTO makuops_monitor_incidents
        (service_key, incident_type, severity, summary, details, opened_at)
       VALUES ('makumakubotmini', ?, ?, ?, ?, ?)`,
    )
    .run(type, definition.severity, definition.summary, details, openedAt);
  if (Number(inserted.changes) === 0) return;
  const id = String(inserted.lastInsertRowid);
  const notificationStatus = await sendIncidentNotification({
    id,
    title: definition.title,
    summary: details || definition.summary,
    severity: definition.severity,
    openedAt,
  });
  db.prepare(
    "UPDATE makuops_monitor_incidents SET notification_status = ? WHERE id = ?",
  ).run(notificationStatus, id);
}

async function resolveIncident(db: DatabaseSync, type: IncidentType) {
  const resolved = db
    .prepare(
      `SELECT id FROM makuops_monitor_incidents
       WHERE service_key = 'makumakubotmini'
         AND incident_type = ?
         AND resolved_at IS NULL`,
    )
    .all(type) as Array<{ id: number }>;
  if (!resolved.length) return;
  db.prepare(
    `UPDATE makuops_monitor_incidents SET resolved_at = ?
     WHERE service_key = 'makumakubotmini'
       AND incident_type = ?
       AND resolved_at IS NULL`,
  ).run(nowIso(), type);
  for (const incident of resolved) {
    await sendIncidentNotification({
      id: String(incident.id),
      title: `${incidentText[type].title} · Recovered`,
      summary: `${incidentText[type].summary} 正常なHeartbeatを受信し、復旧を確認しました。`,
      severity: "success",
      openedAt: nowIso(),
      statusLabel: "復旧",
    });
  }
}

export async function recordBotHeartbeat(input: BotHeartbeatInput) {
  const db = await ensureDb();
  db.prepare(
    `INSERT INTO makuops_service_heartbeats
      (service_key, connected, latency_ms, guild_count, version, received_at)
     VALUES ('makumakubotmini', ?, ?, ?, ?, ?)`,
  ).run(input.connected ? 1 : 0, input.latencyMs, input.guildCount, input.version, nowIso());
  db.prepare(
    "DELETE FROM makuops_service_heartbeats WHERE service_key = 'makumakubotmini' AND received_at < ?",
  ).run(daysAgoIso(30));

  if (!input.connected) {
    await openIncident(db, "gateway_disconnected", "Discord Gatewayへの接続が切断状態です。Bot側の接続状態を確認してください。");
  } else {
    await resolveIncident(db, "gateway_disconnected");
  }

  if (input.latencyMs !== null && input.latencyMs > 500) {
    const recent = db
      .prepare(
        `SELECT latency_ms FROM makuops_service_heartbeats
         WHERE service_key = 'makumakubotmini' AND latency_ms IS NOT NULL
         ORDER BY received_at DESC
         LIMIT 3`,
      )
      .all() as Array<{ latency_ms: number }>;
    if (recent.length === 3 && recent.every((row) => Number(row.latency_ms) > 500)) {
      await openIncident(db, "high_latency", `直近3回のPingが500msを超過しています。最新値: ${input.latencyMs}ms`);
    }
  }
  if (input.connected && (input.latencyMs === null || input.latencyMs <= 500)) {
    await resolveIncident(db, "high_latency");
  }
  await resolveIncident(db, "heartbeat_timeout");
}

async function ensureHeartbeatTimeout(
  db: DatabaseSync,
  latest: { receivedAt: string } | undefined,
) {
  if (!latest) return;
  const ageSeconds = Math.max(0, Math.floor((Date.now() - new Date(latest.receivedAt).getTime()) / 1000));
  if (ageSeconds > 180) {
    await openIncident(db, "heartbeat_timeout", `最終Heartbeatから${ageSeconds}秒経過しています。BotプロセスとMAKUops接続設定を確認してください。`);
  }
}

function mapIncident(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    type: String(row.incident_type),
    severity: String(row.severity),
    summary: String(row.summary),
    details: String(row.details),
    openedAt: iso(row.opened_at as string),
    resolvedAt: row.resolved_at ? iso(row.resolved_at as string) : null,
    notificationStatus: String(row.notification_status),
  };
}

export async function getBotMonitorStatus() {
  const db = await ensureDb();
  const row = db
    .prepare(
      `SELECT connected, latency_ms, guild_count, version, received_at
       FROM makuops_service_heartbeats
       WHERE service_key = 'makumakubotmini'
       ORDER BY received_at DESC
       LIMIT 1`,
    )
    .get() as Record<string, unknown> | undefined;
  await ensureHeartbeatTimeout(
    db,
    row ? { receivedAt: String(row.received_at) } : undefined,
  );
  const samples = db
    .prepare(
      `SELECT COUNT(*) AS total,
              COALESCE(SUM(connected), 0) AS connected
       FROM makuops_service_heartbeats
       WHERE service_key = 'makumakubotmini' AND received_at >= ?`,
    )
    .get(daysAgoIso(1)) as { total: number; connected: number };
  const historyRows = db
    .prepare(
      `SELECT connected, received_at FROM makuops_service_heartbeats
       WHERE service_key = 'makumakubotmini'
       ORDER BY received_at DESC
       LIMIT 24`,
    )
    .all() as Array<{ connected: number; received_at: string }>;
  const incidentRows = db
    .prepare(
      `SELECT * FROM makuops_monitor_incidents
       WHERE service_key = 'makumakubotmini' AND resolved_at IS NULL
       ORDER BY opened_at DESC`,
    )
    .all() as Array<Record<string, unknown>>;
  const totalSamples = Number(samples.total);
  const sampleSuccessRate24h = totalSamples
    ? Math.round((Number(samples.connected) / totalSamples) * 1000) / 10
    : null;
  const history = historyRows.reverse().map((item) => ({
    connected: Boolean(item.connected),
    receivedAt: iso(item.received_at),
  }));
  const incidents = incidentRows.map(mapIncident);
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
  const receivedAt = new Date(String(row.received_at));
  const ageSeconds = Math.max(0, Math.floor((Date.now() - receivedAt.getTime()) / 1000));
  const status = ageSeconds > 180 ? "offline" : row.connected ? "online" : "offline";
  return {
    status: status as "online" | "offline",
    lastHeartbeatAt: receivedAt.toISOString(),
    latencyMs: row.latency_ms === null ? null : Number(row.latency_ms),
    guildCount: Number(row.guild_count),
    version: String(row.version),
    ageSeconds,
    sampleSuccessRate24h,
    sampleCount24h: totalSamples,
    history,
    incidents,
    notificationConfigured: Boolean(process.env.MAKUOPS_DISCORD_WEBHOOK_URL),
  };
}

export async function getBotMonitorDetails(days: 7 | 30) {
  const db = await ensureDb();
  const startDay = new Date();
  startDay.setUTCHours(0, 0, 0, 0);
  startDay.setUTCDate(startDay.getUTCDate() - (days - 1));
  const endAt = new Date(Math.min(startDay.getTime() + days * 86_400_000, Date.now()));
  const rows = db
    .prepare(
      `SELECT connected, received_at, latency_ms FROM makuops_service_heartbeats
       WHERE service_key = 'makumakubotmini' AND received_at >= ? AND received_at < ?
       ORDER BY received_at`,
    )
    .all(
      new Date(startDay.getTime() - 90_000).toISOString(),
      endAt.toISOString(),
    ) as Array<{ connected: number; received_at: string; latency_ms: number | null }>;

  const daily = Array.from({ length: days }, (_, i) => {
    const dayStart = new Date(startDay.getTime() + i * 86_400_000);
    const dayEnd = new Date(Math.min(dayStart.getTime() + 86_400_000, endAt.getTime()));
    let total = 0;
    let successful = 0;
    let upSeconds = 0;
    rows.forEach((row, index) => {
      const received = new Date(row.received_at).getTime();
      if (received >= dayStart.getTime() && received < dayStart.getTime() + 86_400_000) {
        total += 1;
        if (row.connected) successful += 1;
      }
      if (!row.connected) return;
      const next = rows[index + 1]
        ? new Date(rows[index + 1].received_at).getTime()
        : received + 90_000;
      const coverEnd = Math.min(next, received + 90_000, dayEnd.getTime());
      const coverStart = Math.max(received, dayStart.getTime());
      if (coverEnd > coverStart) upSeconds += (coverEnd - coverStart) / 1000;
    });
    const durationSeconds = Math.max(0, (dayEnd.getTime() - dayStart.getTime()) / 1000);
    const hasSamples = rows.some((row) => {
      const received = new Date(row.received_at).getTime();
      return received >= startDay.getTime() && received < endAt.getTime();
    });
    return {
      day: dayStart.toISOString().slice(0, 10),
      sampleCount: total,
      successCount: successful,
      upSeconds,
      durationSeconds,
      uptimeRate:
        hasSamples && durationSeconds
          ? Math.round((upSeconds * 10000) / durationSeconds) / 100
          : null,
    };
  });

  const inRange = rows.filter((row) => {
    const received = new Date(row.received_at).getTime();
    return received >= startDay.getTime() && received < endAt.getTime();
  });
  const latencies = inRange
    .map((row) => row.latency_ms)
    .filter((value): value is number => value !== null)
    .map(Number);
  const total = inRange.length;
  const measuredSeconds = daily.reduce((sum, item) => sum + item.durationSeconds, 0);
  const uptimeSeconds = daily.reduce((sum, item) => sum + item.upSeconds, 0);
  const successRate = total && measuredSeconds
    ? Math.round((uptimeSeconds / measuredSeconds) * 10000) / 100
    : null;

  const incidentRows = db
    .prepare(
      `SELECT * FROM makuops_monitor_incidents
       WHERE service_key = 'makumakubotmini' AND opened_at >= ?
       ORDER BY opened_at DESC
       LIMIT 100`,
    )
    .all(daysAgoIso(days)) as Array<Record<string, unknown>>;
  const incidents = incidentRows.map(mapIncident);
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
    averageLatencyMs: latencies.length
      ? Math.round(latencies.reduce((sum, value) => sum + value, 0) / latencies.length)
      : null,
    maxLatencyMs: latencies.length ? Math.max(...latencies) : null,
    daily,
    incidents,
    analysis,
  };
}
