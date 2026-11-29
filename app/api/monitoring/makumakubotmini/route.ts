import { NextRequest, NextResponse } from "next/server";
import { getToken } from "next-auth/jwt";
import { getBotCommandMonitorDetails, getBotMonitorDetails, getBotMonitorStatus } from "@/lib/audit";

export const dynamic = "force-dynamic";

async function isAdmin(request: NextRequest) {
  const token = await getToken({ req: request, secret: process.env.NEXTAUTH_SECRET });
  const discordId = token?.sub;
  const allowedIds = (process.env.ADMIN_DISCORD_IDS ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
  return typeof discordId === "string" && allowedIds.includes(discordId);
}

export async function GET(request: NextRequest) {
  if (!(await isAdmin(request))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const requestedUptimeDays = Number(request.nextUrl.searchParams.get("days") ?? "7");
  const uptimeDays = requestedUptimeDays === 30 ? 30 : 7;
  const requestedCommandDays = Number(request.nextUrl.searchParams.get("commandDays") ?? "1");
  const commandDays = requestedCommandDays === 7 || requestedCommandDays === 30 ? requestedCommandDays : 1;

  try {
    const [status, details, commandDetails] = await Promise.all([
      getBotMonitorStatus(),
      getBotMonitorDetails(uptimeDays),
      getBotCommandMonitorDetails(commandDays),
    ]);
    return NextResponse.json({ ...status, details, commandDetails });
  } catch {
    return NextResponse.json({ error: "監視データベースに接続できません" }, { status: 503 });
  }
}
