"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, ArrowLeft, Bell, CheckCircle2, Clock3, RefreshCw, Server } from "lucide-react";

type Incident = {
  id: string;
  type: string;
  severity: string;
  summary: string;
  details: string;
  openedAt: string;
  resolvedAt: string | null;
  notificationStatus: string;
};

type DetailData = {
  uptimeRate: number | null;
  sampleCount: number;
  averageLatencyMs: number | null;
  maxLatencyMs: number | null;
  daily: { day: string; sampleCount: number; successCount: number; uptimeRate: number | null }[];
  incidents: Incident[];
  analysis: string[];
};

type CommandMetric = {
  name: string;
  firstSeenAt: string;
  lastSeenAt: string | null;
  invocations: number;
  successes: number;
  failures: number;
  successRate: number | null;
  averageDurationMs: number | null;
  maxDurationMs: number | null;
  p95DurationMs: number | null;
  errorTypes: Record<string, number>;
  status: "healthy" | "warning" | "unobserved";
};

type CommandDetails = {
  days: number;
  totalCommands: number;
  observedCommands: number;
  invocations: number;
  successes: number;
  failures: number;
  successRate: number | null;
  commands: CommandMetric[];
  daily: { day: string; invocations: number; successes: number; failures: number; successRate: number | null }[];
};

type MonitorData = {
  status: "online" | "offline" | "unknown";
  lastHeartbeatAt: string | null;
  latencyMs: number | null;
  guildCount: number | null;
  version: string | null;
  ageSeconds: number | null;
  notificationConfigured: boolean;
  incidents: Incident[];
  details: DetailData;
  commandDetails: CommandDetails;
};

export default function BotDetailPanel() {
  const [days, setDays] = useState<7 | 30>(7);
  const [commandDays, setCommandDays] = useState<1 | 7 | 30>(1);
  const [data, setData] = useState<MonitorData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const refresh = useCallback(async (range: 7 | 30 = days, commandRange: 1 | 7 | 30 = commandDays) => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch(`/api/monitoring/makumakubotmini?days=${range}&commandDays=${commandRange}`, { cache: "no-store" });
      if (!response.ok) throw new Error("監視データを取得できませんでした");
      setData(await response.json());
    } catch (e) {
      setError(e instanceof Error ? e.message : "監視データを取得できませんでした");
    } finally {
      setLoading(false);
    }
  }, [days, commandDays]);

  useEffect(() => {
    void refresh(days, commandDays);
    const interval = window.setInterval(() => void refresh(days, commandDays), 30000);
    return () => window.clearInterval(interval);
  }, [days, commandDays, refresh]);

  const details = data?.details;
  const statusLabel = data?.status === "online" ? "オンライン" : data?.status === "offline" ? "オフライン" : "未接続";
  const formatDate = (value: string) => new Date(value).toLocaleString("ja-JP");
  const formatDay = (value: string) => new Date(`${value}T00:00:00`).toLocaleDateString("ja-JP", { month: "numeric", day: "numeric" });

  return (
    <>
      {error && <div className="railway-alert error">{error}</div>}
      <section className="railway-card">
        <div className="railway-card-heading">
          <div><h2>現在の状態</h2><p>30秒ごとに自動更新</p></div>
          <button className="railway-refresh" onClick={() => void refresh()} disabled={loading}><RefreshCw size={14} /> 更新</button>
        </div>
        <div className="bot-detail-metrics">
          <article><span>ステータス</span><strong className={`bot-state bot-state-${data?.status ?? "unknown"}`}>{statusLabel}</strong></article>
          <article><span>最新Ping</span><strong>{data?.latencyMs == null ? "—" : `${data.latencyMs} ms`}</strong></article>
          <article><span>参加サーバー</span><strong>{data?.guildCount ?? "—"}</strong></article>
          <article><span>バージョン</span><strong>{data?.version ?? "—"}</strong></article>
          <article><span>最終Heartbeat</span><strong>{data?.ageSeconds == null ? "未受信" : data.ageSeconds < 60 ? `${data.ageSeconds}秒前` : `${Math.floor(data.ageSeconds / 60)}分前`}</strong></article>
        </div>
      </section>

      <section className="railway-card">
        <div className="railway-card-heading">
          <div><h2>稼働率・応答時間</h2><p>Heartbeatが受信できた時間から算出した推定値です。各Heartbeatは最大90秒間の稼働を示すものとして扱います。</p></div>
          <div className="bot-range-toggle">
            <button className={days === 7 ? "active" : ""} onClick={() => setDays(7)}>7日</button>
            <button className={days === 30 ? "active" : ""} onClick={() => setDays(30)}>30日</button>
          </div>
        </div>
        <div className="bot-detail-metrics compact">
          <article><span>推定稼働率</span><strong>{details?.uptimeRate == null ? "—" : `${details.uptimeRate}%`}</strong></article>
          <article><span>受信サンプル</span><strong>{details?.sampleCount ?? 0}</strong></article>
          <article><span>平均Ping</span><strong>{details?.averageLatencyMs == null ? "—" : `${details.averageLatencyMs} ms`}</strong></article>
          <article><span>最大Ping</span><strong>{details?.maxLatencyMs == null ? "—" : `${details.maxLatencyMs} ms`}</strong></article>
        </div>
        <div className="bot-chart" role="img" aria-label={`${days}日間の日別Heartbeatベースの推定稼働率`}>
          {(details?.daily ?? []).map((day) => (
            <div className="bot-chart-column" key={day.day}>
              <div className="bot-chart-track"><div className="bot-chart-bar" style={{ height: `${day.uptimeRate ?? 0}%` }} /></div>
              <strong>{day.uptimeRate == null ? "—" : `${day.uptimeRate}%`}</strong>
              <small>{formatDay(day.day)}</small>
            </div>
          ))}
        </div>
      </section>

      <section className="railway-card">
        <div className="railway-card-heading">
          <div><h2>コマンド稼働監視</h2><p>登録済みコマンドの実行結果を集計します。未実行のコマンドは「未観測」として扱います。</p></div>
          <div className="bot-range-toggle">
            <button className={commandDays === 1 ? "active" : ""} onClick={() => setCommandDays(1)}>24時間</button>
            <button className={commandDays === 7 ? "active" : ""} onClick={() => setCommandDays(7)}>7日</button>
            <button className={commandDays === 30 ? "active" : ""} onClick={() => setCommandDays(30)}>30日</button>
          </div>
        </div>
        <div className="bot-detail-metrics compact">
          <article><span>コマンド成功率</span><strong>{data?.commandDetails.successRate == null ? "—" : `${data.commandDetails.successRate}%`}</strong></article>
          <article><span>実行回数</span><strong>{data?.commandDetails.invocations ?? 0}</strong></article>
          <article><span>観測済みコマンド</span><strong>{data?.commandDetails.observedCommands ?? 0} / {data?.commandDetails.totalCommands ?? 0}</strong></article>
          <article><span>失敗回数</span><strong>{data?.commandDetails.failures ?? 0}</strong></article>
        </div>
        {(data?.commandDetails.daily ?? []).length > 0 && (
          <div className="bot-command-daily" aria-label="日別コマンド成功率">
            {data?.commandDetails.daily.map((day) => (
              <div className="bot-command-day" key={day.day}>
                <div className="bot-command-day-track"><div style={{ height: `${day.successRate ?? 0}%` }} /></div>
                <strong>{day.successRate == null ? "—" : `${day.successRate}%`}</strong>
                <small>{formatDay(day.day)}</small>
              </div>
            ))}
          </div>
        )}
        {(data?.commandDetails.commands ?? []).length === 0 ? (
          <div className="bot-empty"><Server size={19} /> コマンド情報を受信していません。Bot側にMAKUOPS_HEARTBEAT_URLとMAKUOPS_HEARTBEAT_TOKENを設定してください。</div>
        ) : (
          <div className="bot-command-table-wrap">
            <table className="bot-command-table">
              <thead><tr><th>コマンド</th><th>状態</th><th>成功率</th><th>実行数</th><th>平均 / P95</th><th>エラー分類</th><th>最終実行</th></tr></thead>
              <tbody>
                {data?.commandDetails.commands.map((command) => (
                  <tr key={command.name}>
                    <td><code>{command.name.startsWith("!") ? command.name : `/${command.name}`}</code></td>
                    <td><span className={`bot-command-state bot-command-state-${command.status}`}>{command.status === "healthy" ? "正常" : command.status === "warning" ? "要確認" : "未観測"}</span></td>
                    <td>{command.successRate == null ? "—" : `${command.successRate}%`}</td>
                    <td>{command.invocations}</td>
                    <td>{command.averageDurationMs == null ? "—" : `${command.averageDurationMs} / ${command.p95DurationMs == null ? ">5000" : command.p95DurationMs} ms`}</td>
                    <td>{Object.keys(command.errorTypes).length ? Object.entries(command.errorTypes).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([name, count]) => `${name} ×${count}`).join(", ") : "—"}</td>
                    <td>{command.lastSeenAt ? formatDate(command.lastSeenAt) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="bot-command-note">計測対象：スラッシュコマンド・サブコマンド・プレフィックスコマンド（!）。ボタンやモーダルなどのComponent操作は別途計測対象に追加します。エラー分類には権限不足・入力不備など正常に案内できた拒否も含みます。失敗数は未処理の例外等を集計します。コマンドの成功は処理が例外なく終了したことを示し、業務上の結果の正しさまでは保証しません。</div>
      </section>

      <section className="railway-card">
        <div className="railway-card-heading"><div><h2>障害検知・通知</h2><p>検知条件に一致したイベントを記録し、復旧時に自動解決します。</p></div><Bell size={17} /></div>
        <p className={data?.notificationConfigured ? "bot-notification-ready" : "bot-notification-pending"}>
          {data?.notificationConfigured ? "Discord Webhook設定済み" : "Discord通知未設定：MAKUOPS_DISCORD_WEBHOOK_URL が必要です"}
        </p>
        {(data?.incidents ?? []).length === 0 ? (
          <div className="bot-empty"><CheckCircle2 size={20} /> 現在、未解決の障害はありません。</div>
        ) : (
          <div className="bot-incident-list">
            {data?.incidents.map((incident) => (
              <article className="bot-incident" key={incident.id}>
                <div className="bot-incident-icon"><AlertTriangle size={17} /></div>
                <div><strong>{incident.summary}</strong><p>{incident.details}</p><small>発生: {formatDate(incident.openedAt)} · 通知: {incident.notificationStatus === "sent" ? "送信済み" : incident.notificationStatus === "failed" ? "送信失敗" : "未設定"}</small></div>
                <span className={`bot-severity bot-severity-${incident.severity}`}>{incident.severity}</span>
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="railway-card">
        <div className="railway-card-heading"><div><h2>障害履歴・分析</h2><p>直近{days}日間のインシデントと検知内容</p></div><Clock3 size={17} /></div>
        <div className="bot-analysis">
          {(details?.analysis ?? ["分析データを読み込んでいます。"]).map((item, index) => <p key={index}>{item}</p>)}
        </div>
        {(details?.incidents ?? []).length === 0 ? (
          <div className="bot-empty"><Server size={19} /> 対象期間の障害履歴はありません。</div>
        ) : (
          <div className="bot-incident-list">
            {details?.incidents.map((incident) => (
              <article className="bot-incident" key={incident.id}>
                <div className="bot-incident-icon"><AlertTriangle size={17} /></div>
                <div><strong>{incident.summary}</strong><p>{incident.details}</p><small>{formatDate(incident.openedAt)} · {incident.resolvedAt ? `復旧: ${formatDate(incident.resolvedAt)}` : "未解決"}</small></div>
                <span className={`bot-severity bot-severity-${incident.severity}`}>{incident.severity}</span>
              </article>
            ))}
          </div>
        )}
      </section>
      <Link href="/dashboard" className="railway-back"><ArrowLeft size={14} /> Overviewに戻る</Link>
    </>
  );
}
