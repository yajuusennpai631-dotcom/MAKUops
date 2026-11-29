"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, Bot } from "lucide-react";

type MonitorStatus = {
  status: "online" | "offline" | "unknown";
  lastHeartbeatAt: string | null;
  latencyMs: number | null;
  guildCount: number | null;
  version: string | null;
  ageSeconds: number | null;
  sampleSuccessRate24h: number | null;
  sampleCount24h: number;
  history: { connected: boolean; receivedAt: string }[];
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
        sampleSuccessRate24h: null,
        sampleCount24h: 0,
        history: [],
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
  const ageLabel = data?.ageSeconds == null
    ? "未受信"
    : data.ageSeconds < 60
      ? `${data.ageSeconds}秒前`
      : `${Math.floor(data.ageSeconds / 60)}分前`;

  return (
    <div className="service-row">
      <div className="service-icon"><Bot size={18} /></div>
      <div className="service-name monitor-service-name">
        <strong>MAKUMAKUBOTmini</strong>
        <small>{detail}</small>
        <div className="monitor-details">
          <span>最終受信: {ageLabel}</span>
          <span>24時間サンプル正常率: {data?.sampleSuccessRate24h == null ? "—" : `${data.sampleSuccessRate24h}%`}</span>
          <span>受信件数: {data?.sampleCount24h ?? 0}</span>
        </div>
        <div className="monitor-history" aria-label="直近24回の接続履歴">
          {(data?.history ?? []).map((item, index) => (
            <span key={`${item.receivedAt}-${index}`} className={item.connected ? "monitor-history-ok" : "monitor-history-fail"} title={new Date(item.receivedAt).toLocaleString("ja-JP")} />
          ))}
        </div>
      </div>
      <span className={`status-unknown monitor-status monitor-${status}`}><i />{statusLabels[status]}</span>
      <span className="response-time">{data?.latencyMs == null ? "—" : data.latencyMs} ms</span>
      <Link href="/dashboard/monitoring/makumakubotmini" className="monitor-detail-link" aria-label="詳細監視を開く"><ArrowUpRight size={15} /></Link>
    </div>
  );
}
