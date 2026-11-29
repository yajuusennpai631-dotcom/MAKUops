import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { recordBotHeartbeat } from "@/lib/audit";

export const dynamic = "force-dynamic";

function validToken(request: NextRequest) {
  const expected = process.env.MAKUMAKUBOT_HEARTBEAT_TOKEN ?? "";
  const supplied = request.headers.get("authorization")?.replace(/^Bearer\\s+/i, "") ?? "";
  if (!expected || !supplied) return false;
  const expectedBuffer = Buffer.from(expected);
  const suppliedBuffer = Buffer.from(supplied);
  return expectedBuffer.length === suppliedBuffer.length && timingSafeEqual(expectedBuffer, suppliedBuffer);
}

export async function POST(request: NextRequest) {
  if (!validToken(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "Invalid payload" }, { status: 400 });
  }

  const data = body as Record<string, unknown>;
  const connected = data.connected;
  const latencyMs = data.latency_ms;
  const guildCount = data.guild_count;
  const version = data.version;

  if (
    typeof connected !== "boolean" ||
    !(latencyMs === null || (Number.isInteger(latencyMs) && Number(latencyMs) >= 0 && Number(latencyMs) <= 60000)) ||
    !Number.isInteger(guildCount) ||
    Number(guildCount) < 0 ||
    Number(guildCount) > 1000000 ||
    typeof version !== "string" ||
    version.length > 64
  ) {
    return NextResponse.json({ error: "Invalid payload" }, { status: 400 });
  }

  try {
    await recordBotHeartbeat({
      connected,
      latencyMs: latencyMs === null ? null : Number(latencyMs),
      guildCount: Number(guildCount),
      version,
    });
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "Heartbeat storage unavailable" }, { status: 503 });
  }
}
