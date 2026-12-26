import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { recordBotCommandMetrics, type BotCommandMetricInput } from "@/lib/audit";

export const dynamic = "force-dynamic";

function validToken(request: NextRequest) {
  const expected = process.env.MAKUMAKUBOT_HEARTBEAT_TOKEN ?? "";
  const supplied = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  if (!expected || !supplied) return false;
  const expectedBuffer = Buffer.from(expected);
  const suppliedBuffer = Buffer.from(supplied);
  return expectedBuffer.length === suppliedBuffer.length && timingSafeEqual(expectedBuffer, suppliedBuffer);
}

function isCount(value: unknown, max = 100000000) {
  return Number.isSafeInteger(value) && Number(value) >= 0 && Number(value) <= max;
}

export async function POST(request: NextRequest) {
  if (!validToken(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Invalid payload" }, { status: 400 });

  const data = body as Record<string, unknown>;
  // Makumabot registers 560+ commands (slash subcommands + text commands);
  // the old 500 cap rejected every batch with 400. Keep headroom for growth.
  if (!Array.isArray(data.registered_commands) || data.registered_commands.length > 2000 ||
      !Array.isArray(data.metrics) || data.metrics.length > 2000) {
    return NextResponse.json({ error: "Invalid payload" }, { status: 400 });
  }

  const registeredCommands = data.registered_commands.filter(
    (name): name is string => typeof name === "string" && name.length > 0 && name.length <= 100,
  );
  if (registeredCommands.length !== data.registered_commands.length) {
    return NextResponse.json({ error: "Invalid command registry" }, { status: 400 });
  }

  const metrics: BotCommandMetricInput[] = [];
  for (const raw of data.metrics) {
    if (!raw || typeof raw !== "object") return NextResponse.json({ error: "Invalid metric" }, { status: 400 });
    const item = raw as Record<string, unknown>;
    const buckets = item.duration_buckets;
    const rawErrorTypes = item.error_types;
    if (
      typeof item.name !== "string" || !item.name.length || item.name.length > 100 ||
      !isCount(item.invocations, 10000000) ||
      !isCount(item.successes, 10000000) ||
      !isCount(item.failures, 10000000) ||
      !isCount(item.total_duration_ms, 600000000000) ||
      !isCount(item.max_duration_ms, 600000) ||
      !Array.isArray(buckets) || buckets.length !== 10 || !buckets.every((value) => isCount(value, 10000000)) ||
      !rawErrorTypes || typeof rawErrorTypes !== "object" || Array.isArray(rawErrorTypes) ||
      Object.keys(rawErrorTypes as object).length > 20 ||
      !Object.entries(rawErrorTypes as Record<string, unknown>).every(([name, count]) =>
        /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(name) && isCount(count, 10000000)
      ) ||
      Number(item.successes) + Number(item.failures) !== Number(item.invocations) ||
      buckets.reduce((sum: number, value: number) => sum + value, 0) !== Number(item.invocations)
    ) {
      return NextResponse.json({ error: "Invalid metric" }, { status: 400 });
    }
    metrics.push({
      name: item.name,
      invocations: Number(item.invocations),
      successes: Number(item.successes),
      failures: Number(item.failures),
      totalDurationMs: Number(item.total_duration_ms),
      maxDurationMs: Number(item.max_duration_ms),
      durationBuckets: buckets.map(Number),
      errorTypes: Object.fromEntries(Object.entries(rawErrorTypes as Record<string, number>).map(([name, count]) => [name, Number(count)])),
    });
  }

  try {
    await recordBotCommandMetrics([...new Set(registeredCommands)], metrics);
    return NextResponse.json({ ok: true, registered: new Set(registeredCommands).size, recorded: metrics.length });
  } catch {
    return NextResponse.json({ error: "Command telemetry storage unavailable" }, { status: 503 });
  }
}
