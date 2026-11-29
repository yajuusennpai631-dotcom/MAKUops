import { NextRequest, NextResponse } from "next/server";
import { getToken } from "next-auth/jwt";
import { getOperationHistory } from "@/lib/audit";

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

  const projectId = request.nextUrl.searchParams.get("projectId");
  if (!projectId) {
    return NextResponse.json({ error: "Project ID is required" }, { status: 400 });
  }

  try {
    const history = await getOperationHistory(projectId);
    return NextResponse.json({ history });
  } catch {
    return NextResponse.json({ error: "操作履歴データベースに接続できません" }, { status: 503 });
  }
}
