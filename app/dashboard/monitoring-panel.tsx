"use client";

import { useCallback, useEffect, useState } from "react";
import { Bot } from "lucide-react";

type MonitorStatus = {
  status: "online" | "offline" | "unknown";
  lastHeartbeatAt: string | null;
  latencyMs: number | null;
  guildCount: number | null;
  version: string | null;
  ageSeconds: number | null;
};

const statusLabels = {
  online: "オンライン",
  offline: "オフライン",
  unknown: "未接続",
};

export default function MonitoringPanel() {
  const [data, setData] = useState<MonitorStatus | null>(null);

  const refresh = useCallback(async () => {
    try {
      const response = await fetch("/api/monitoring/makumakubotmini", { cache: "no-store" });
      if (!response.ok) throw new Error("Monitoring API unavailable");
      setData(await response.json());
    } catch {
      setData({
        status: "unknown",
        lastHeartbeatAt: null,
        latencyMs: null,
        guildCount: null,
        version: null,
        ageSeconds: null,
      });
    }
  }, []);

  useEffect(() => {
    void refresh();
    const interval = window.setInterval(() => void refresh(), 30000);
    return () => window.clearInterval(interval);
  }, [refresh]);

  const status = data?.status ?? "unknown";
  const lastSeen = data?.lastHeartbeatAt
    ? new Date(data.lastHeartbeatAt).toLocaleString("ja-JP")
    : "まだ受信していません";
  const detail = data?.lastHeartbeatAt
    ? `Discord Gateway · ${data.guildCount ?? 0} サーバー · ${data.version || "version不明"} · 最終応答 ${lastSeen}`
    : "Discord Gateway · ハートビート待機中";

  return (
    <div className="service-row">
      <div className="service-icon"><Bot size={18} /></div>
      <div className="service-name"><strong>MAKUMAKUBOTmini</strong><small>{detail}</small></div>
      <span className={`status-unknown monitor-status monitor-${status}`}><i />{statusLabels[status]}</span>
      <span className="response-time">{data?.latencyMs == null ? "—" : data.latencyMs} ms</span>
    </div>
  );
}
