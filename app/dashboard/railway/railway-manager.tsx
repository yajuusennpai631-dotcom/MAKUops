"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  RefreshCw,
  Server,
  Rocket,
  Trash2,
  Plus,
  Clock3,
  Square,
  Save,
  FileText,
  Settings,
  AlertTriangle,
} from "lucide-react";

type Project = { id: string; name: string };
type Resource = { id: string; name: string };
type Deployment = {
  id: string;
  status: string;
  createdAt: string;
  canRedeploy: boolean;
  canRollback: boolean;
};
type ProjectData = {
  id: string;
  name: string;
  services: Resource[];
  environments: Resource[];
};
type ServiceInstance = {
  id: string;
  serviceName: string;
  buildCommand: string | null;
  startCommand: string | null;
  rootDirectory: string | null;
  healthcheckPath: string | null;
  numReplicas: number | null;
  restartPolicyType: string | null;
  restartPolicyMaxRetries: number | null;
  latestDeployment: { id: string; status: string; createdAt: string } | null;
};
type Details = {
  instance: ServiceInstance | null;
  deployments: Deployment[];
  variableNames: string[];
};
type ServiceSettings = {
  buildCommand: string;
  startCommand: string;
  rootDirectory: string;
  healthcheckPath: string;
  numReplicas: number;
  restartPolicyType: "ALWAYS" | "ON_FAILURE" | "NEVER";
  restartPolicyMaxRetries: number;
};
type LogEntry = { timestamp: string; message: string; severity: string | null };
type AuditEntry = {
  id: string;
  actorDiscordId: string;
  serviceId: string;
  serviceName: string | null;
  action: string;
  targetId: string | null;
  summary: string;
  success: boolean;
  createdAt: string;
};

const emptySettings: ServiceSettings = {
  buildCommand: "",
  startCommand: "",
  rootDirectory: "",
  healthcheckPath: "",
  numReplicas: 1,
  restartPolicyType: "ON_FAILURE",
  restartPolicyMaxRetries: 10,
};

export default function RailwayManager() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [project, setProject] = useState<ProjectData | null>(null);
  const [details, setDetails] = useState<Details | null>(null);
  const [projectId, setProjectId] = useState("");
  const [environmentId, setEnvironmentId] = useState("");
  const [serviceId, setServiceId] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [variableName, setVariableName] = useState("");
  const [variableValue, setVariableValue] = useState("");
  const [serviceName, setServiceName] = useState("");
  const [deleteConfirmation, setDeleteConfirmation] = useState("");
  const [settings, setSettings] = useState<ServiceSettings>(emptySettings);
  const [logDeploymentId, setLogDeploymentId] = useState("");
  const [logKind, setLogKind] = useState<"build" | "deploy">("deploy");
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [logsLoading, setLogsLoading] = useState(false);
  const [logsError, setLogsError] = useState("");
  const [history, setHistory] = useState<AuditEntry[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState("");

  const selectedService = useMemo(
    () => project?.services.find((service) => service.id === serviceId),
    [project, serviceId],
  );

  const loadProjects = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/railway", { cache: "no-store" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Railway接続に失敗しました");
      setProjects(result.projects ?? []);
      if (!projectId && result.projects?.[0]) setProjectId(result.projects[0].id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Railway接続に失敗しました");
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  const loadProject = useCallback(async (id: string) => {
    if (!id) return;
    setError("");
    setDetails(null);
    setProject(null);
    setEnvironmentId("");
    setServiceId("");
    setLogs([]);
    try {
      const response = await fetch(`/api/railway?projectId=${encodeURIComponent(id)}`, { cache: "no-store" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "プロジェクトを取得できません");
      setProject(result.project);
      setEnvironmentId(result.project.environments?.[0]?.id ?? "");
      setServiceId(result.project.services?.[0]?.id ?? "");
    } catch (err) {
      setError(err instanceof Error ? err.message : "プロジェクトを取得できません");
    }
  }, []);

  const loadDetails = useCallback(async () => {
    if (!projectId || !environmentId || !serviceId) {
      setDetails(null);
      setLogs([]);
      return;
    }
    setError("");
    try {
      const params = new URLSearchParams({ projectId, environmentId, serviceId });
      const response = await fetch(`/api/railway?${params.toString()}`, { cache: "no-store" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "サービス情報を取得できません");
      setProject(result.project);
      setDetails(result.details);
      const instance = result.details.instance as ServiceInstance | null;
      setServiceName(instance?.serviceName ?? "");
      setSettings({
        buildCommand: instance?.buildCommand ?? "",
        startCommand: instance?.startCommand ?? "",
        rootDirectory: instance?.rootDirectory ?? "",
        healthcheckPath: instance?.healthcheckPath ?? "",
        numReplicas: instance?.numReplicas ?? 1,
        restartPolicyType: (instance?.restartPolicyType as ServiceSettings["restartPolicyType"]) ?? "ON_FAILURE",
        restartPolicyMaxRetries: instance?.restartPolicyMaxRetries ?? 10,
      });
      setLogDeploymentId(
        instance?.latestDeployment?.id ?? result.details.deployments?.[0]?.id ?? "",
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "サービス情報を取得できません");
    }
  }, [projectId, environmentId, serviceId]);

  const loadLogs = useCallback(async () => {
    if (!projectId || !environmentId || !serviceId || !logDeploymentId) {
      setLogs([]);
      return;
    }
    setLogsLoading(true);
    setLogsError("");
    try {
      const params = new URLSearchParams({
        projectId,
        environmentId,
        serviceId,
        deploymentId: logDeploymentId,
        kind: logKind,
      });
      const response = await fetch(`/api/railway/logs?${params.toString()}`, { cache: "no-store" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "ログを取得できません");
      setLogs(result.logs ?? []);
    } catch (err) {
      setLogsError(err instanceof Error ? err.message : "ログを取得できません");
      setLogs([]);
    } finally {
      setLogsLoading(false);
    }
  }, [projectId, environmentId, serviceId, logDeploymentId, logKind]);

  const loadHistory = useCallback(async () => {
    if (!projectId) {
      setHistory([]);
      return;
    }
    setHistoryLoading(true);
    setHistoryError("");
    try {
      const response = await fetch(`/api/railway/history?projectId=${encodeURIComponent(projectId)}`, { cache: "no-store" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "操作履歴を取得できません");
      setHistory(result.history ?? []);
    } catch (err) {
      setHistoryError(err instanceof Error ? err.message : "操作履歴を取得できません");
      setHistory([]);
    } finally {
      setHistoryLoading(false);
    }
  }, [projectId]);

  useEffect(() => { void loadProjects(); }, [loadProjects]);
  useEffect(() => { if (projectId) void loadProject(projectId); }, [projectId, loadProject]);
  useEffect(() => { if (projectId && environmentId && serviceId) void loadDetails(); }, [projectId, environmentId, serviceId, loadDetails]);
  useEffect(() => { void loadLogs(); }, [loadLogs]);
  useEffect(() => { void loadHistory(); }, [loadHistory]);

  async function runAction(action: string, extra: Record<string, unknown> = {}) {
    if (!projectId || !environmentId || !serviceId) return;
    const labels: Record<string, string> = {
      restart: "サービスを再起動します。短時間の停止が発生する可能性があります。",
      redeploy: "選択したデプロイを再デプロイします。",
      stop: "実行中のデプロイを停止します。",
      cancel: "ビルド中または待機中のデプロイをキャンセルします。",
      rollback: "選択したデプロイへロールバックします。",
      "variable-upsert": "環境変数を保存します。値は画面に再表示されません。",
      "variable-delete": "選択した環境変数を削除します。",
      "service-settings": "選択した環境のサービス設定を更新します。一部の設定は次回デプロイから反映されます。",
      "service-rename": "サービス名をプロジェクト内の全環境で変更します。",
    };
    if (!window.confirm(labels[action] ?? "この操作を実行しますか？")) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/railway/action", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, projectId, environmentId, serviceId, ...extra }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "操作に失敗しました");
      setNotice([result.message || "操作を受け付けました", result.auditWarning].filter(Boolean).join(" "));
      setVariableValue("");
      if (action === "service-rename") {
        await loadProject(projectId);
      } else {
        await loadDetails();
      }
      await loadHistory();
    } catch (err) {
      setError(err instanceof Error ? err.message : "操作に失敗しました");
    } finally {
      setBusy(false);
    }
  }

  async function deleteSelectedService() {
    if (!selectedService || deleteConfirmation !== selectedService.name) return;
    if (!window.confirm(`「${selectedService.name}」をプロジェクト内の全環境から削除します。この操作は取り消せません。続行しますか？`)) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/railway/action", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "service-delete",
          projectId,
          environmentId,
          serviceId,
          confirmName: deleteConfirmation,
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "サービス削除に失敗しました");
      setNotice([result.message || "サービスを削除しました", result.auditWarning].filter(Boolean).join(" "));
      setDeleteConfirmation("");
      setServiceId("");
      setDetails(null);
      await loadProject(projectId);
      await loadHistory();
    } catch (err) {
      setError(err instanceof Error ? err.message : "サービス削除に失敗しました");
    } finally {
      setBusy(false);
    }
  }

  function updateSetting<K extends keyof ServiceSettings>(key: K, value: ServiceSettings[K]) {
    setSettings((current) => ({ ...current, [key]: value }));
  }

  return (
    <main className="railway-page">
      <header className="railway-top">
        <Link href="/dashboard" className="railway-back"><ArrowLeft size={16} /> Overview</Link>
        <button className="railway-refresh" onClick={() => void loadDetails()} disabled={loading || busy}><RefreshCw size={15} /> 更新</button>
      </header>
      <div className="railway-content">
        <div className="railway-title">
          <div><span className="eyebrow">INFRASTRUCTURE CONTROL</span><h1>Railway Manager</h1><p>プロジェクト、サービス、デプロイを管理します。</p></div>
          <span className="railway-connected"><i /> API連携</span>
        </div>

        {error && <div className="railway-alert error">{error}</div>}
        {notice && <div className="railway-alert success">{notice}</div>}

        <section className="railway-card">
          <div className="railway-card-heading"><div><h2>リソース選択</h2><p>Workspace内のプロジェクトを選択してください。</p></div><Server size={18} /></div>
          <div className="railway-select-grid">
            <label>プロジェクト<select value={projectId} onChange={(event) => setProjectId(event.target.value)}><option value="">選択してください</option>{projects.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
            <label>環境<select value={environmentId} onChange={(event) => setEnvironmentId(event.target.value)}><option value="">選択してください</option>{project?.environments.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
            <label>サービス<select value={serviceId} onChange={(event) => setServiceId(event.target.value)}><option value="">選択してください</option>{project?.services.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
          </div>
          {loading && <p className="railway-muted">接続中...</p>}
          {project && <p className="railway-muted">{project.name} · {project.services.length} services · {project.environments.length} environments</p>}
        </section>

        {details && selectedService && (
          <>
            <section className="railway-card">
              <div className="railway-card-heading"><div><h2>{selectedService.name}</h2><p>選択中のサービス状態</p></div><span className="railway-status">{details.instance?.latestDeployment?.status ?? "未デプロイ"}</span></div>
              <div className="railway-deploy-summary">
                <div><span>最新デプロイ</span><strong>{details.instance?.latestDeployment?.status ?? "—"}</strong></div>
                <div><span>作成日時</span><strong>{details.instance?.latestDeployment ? new Date(details.instance.latestDeployment.createdAt).toLocaleString("ja-JP") : "—"}</strong></div>
              </div>
              <div className="railway-actions">
                <button onClick={() => void runAction("restart")} disabled={busy || !details.instance?.latestDeployment}><RefreshCw size={15} /> 再起動</button>
                <button onClick={() => void runAction("redeploy")} disabled={busy || !details.instance?.latestDeployment}><Rocket size={15} /> 再デプロイ</button>
              </div>
            </section>

            <section className="railway-card">
              <div className="railway-card-heading"><div><h2>サービス設定</h2><p>ビルド・起動・ヘルスチェック・再起動ポリシー</p></div><Settings size={18} /></div>
              <div className="railway-settings-grid">
                <label>サービス名（全環境共通）<input value={serviceName} maxLength={32} onChange={(event) => setServiceName(event.target.value)} /></label>
                <label>Build Command<input value={settings.buildCommand} onChange={(event) => updateSetting("buildCommand", event.target.value)} placeholder="空欄で既定値" /></label>
                <label>Start Command<input value={settings.startCommand} onChange={(event) => updateSetting("startCommand", event.target.value)} placeholder="空欄で既定値" /></label>
                <label>Root Directory<input value={settings.rootDirectory} onChange={(event) => updateSetting("rootDirectory", event.target.value)} placeholder="/" /></label>
                <label>Healthcheck Path<input value={settings.healthcheckPath} onChange={(event) => updateSetting("healthcheckPath", event.target.value)} placeholder="/health" /></label>
                <label>Replicas<input type="number" min={1} max={200} value={settings.numReplicas} onChange={(event) => updateSetting("numReplicas", Number(event.target.value))} /></label>
                <label>Restart Policy<select value={settings.restartPolicyType} onChange={(event) => updateSetting("restartPolicyType", event.target.value as ServiceSettings["restartPolicyType"])}><option value="ALWAYS">Always</option><option value="ON_FAILURE">On Failure</option><option value="NEVER">Never</option></select></label>
                <label>Max Restart Retries<input type="number" min={0} value={settings.restartPolicyMaxRetries} onChange={(event) => updateSetting("restartPolicyMaxRetries", Number(event.target.value))} /></label>
              </div>
              <div className="railway-actions railway-settings-actions">
                <button disabled={busy || !serviceName.trim() || serviceName === selectedService.name} onClick={() => void runAction("service-rename", { name: serviceName })}>サービス名を変更</button>
                <button className="primary" disabled={busy || settings.numReplicas < 1 || settings.numReplicas > 200 || settings.restartPolicyMaxRetries < 0} onClick={() => void runAction("service-settings", { settings })}><Save size={15} /> 設定を保存</button>
              </div>
            </section>

            <section className="railway-card">
              <div className="railway-card-heading"><div><h2>デプロイ履歴</h2><p>直近15件。実行可能なデプロイのみ操作できます。</p></div><Clock3 size={18} /></div>
              {details.deployments.length ? <div className="railway-deploy-list">{details.deployments.map((deployment) => <div className="railway-deploy-row" key={deployment.id}><div><strong>{deployment.status}</strong><small>{new Date(deployment.createdAt).toLocaleString("ja-JP")}</small></div><code>{deployment.id.slice(0, 8)}</code><div className="railway-deploy-buttons">{deployment.canRedeploy && <button disabled={busy} onClick={() => void runAction("redeploy", { deploymentId: deployment.id })}>再デプロイ</button>}{deployment.canRollback && <button disabled={busy} onClick={() => void runAction("rollback", { deploymentId: deployment.id })}>ロールバック</button>}{deployment.status === "SUCCESS" && <button disabled={busy} onClick={() => void runAction("stop", { deploymentId: deployment.id })}><Square size={13} /> 停止</button>}{["BUILDING", "DEPLOYING", "QUEUED", "WAITING", "INITIALIZING"].includes(deployment.status) && <button disabled={busy} onClick={() => void runAction("cancel", { deploymentId: deployment.id })}>キャンセル</button>}</div></div>)}</div> : <p className="railway-muted">デプロイ履歴はありません。</p>}
            </section>

            <section className="railway-card">
              <div className="railway-card-heading"><div><h2>ログ</h2><p>選択したデプロイのビルド・実行ログ（最大150件）</p></div><FileText size={18} /></div>
              <div className="railway-log-controls">
                <label>デプロイ<select value={logDeploymentId} onChange={(event) => setLogDeploymentId(event.target.value)}>{details.deployments.map((deployment) => <option key={deployment.id} value={deployment.id}>{deployment.status} · {new Date(deployment.createdAt).toLocaleString("ja-JP")}</option>)}</select></label>
                <div className="railway-log-tabs"><button className={logKind === "deploy" ? "active" : ""} onClick={() => setLogKind("deploy")}>Runtime</button><button className={logKind === "build" ? "active" : ""} onClick={() => setLogKind("build")}>Build</button></div>
                <button className="railway-refresh" onClick={() => void loadLogs()} disabled={logsLoading}><RefreshCw size={14} /> 更新</button>
              </div>
              {logsError && <div className="railway-alert error">{logsError}</div>}
              <div className="railway-log-view">{logsLoading ? <p>ログを取得中...</p> : logs.length ? logs.map((entry, index) => <div className="railway-log-line" key={`${entry.timestamp}-${index}`}><time>{new Date(entry.timestamp).toLocaleTimeString("ja-JP")}</time><span className={entry.severity === "error" ? "error" : ""}>{entry.severity ?? "info"}</span><code>{entry.message}</code></div>) : <p>表示できるログがありません。</p>}</div>
            </section>

            <section className="railway-card">
              <div className="railway-card-heading"><div><h2>環境変数</h2><p>値は表示せず、名前だけを表示します。</p></div></div>
              <div className="railway-variable-list">{details.variableNames.map((name) => <div className="railway-variable-row" key={name}><code>{name}</code><button disabled={busy} onClick={() => void runAction("variable-delete", { name })}><Trash2 size={14} /> 削除</button></div>)}</div>
              <div className="railway-variable-form">
                <input value={variableName} onChange={(event) => setVariableName(event.target.value.toUpperCase())} placeholder="VARIABLE_NAME" maxLength={128} />
                <input value={variableValue} onChange={(event) => setVariableValue(event.target.value)} placeholder="値（保存後は再表示されません）" maxLength={8192} />
                <button disabled={busy || !variableName || !variableValue} onClick={() => void runAction("variable-upsert", { name: variableName, value: variableValue })}><Plus size={15} /> 保存</button>
              </div>
            </section>

            <section className="railway-card">
              <div className="railway-card-heading"><div><h2>操作履歴</h2><p>このプロジェクトの直近100件。実行者・対象・結果を記録します。</p></div><Clock3 size={18} /></div>
              {historyError && <div className="railway-alert error">{historyError}</div>}
              <div className="railway-history-list">
                {historyLoading ? <p className="railway-muted">履歴を取得中...</p> : history.length ? history.map((entry) => (
                  <div className="railway-history-row" key={entry.id}>
                    <div className="railway-history-status"><span className={entry.success ? "success" : "failed"}>{entry.success ? "成功" : "失敗"}</span></div>
                    <div className="railway-history-main"><strong>{entry.summary}</strong><small>{entry.serviceName ?? entry.serviceId} · {entry.action} · Discord ID {entry.actorDiscordId}</small></div>
                    <time>{new Date(entry.createdAt).toLocaleString("ja-JP")}</time>
                  </div>
                )) : <p className="railway-muted">操作履歴はまだありません。</p>}
              </div>
              <div className="railway-actions"><button onClick={() => void loadHistory()} disabled={historyLoading}><RefreshCw size={14} /> 履歴を更新</button></div>
            </section>

            <section className="railway-card railway-danger-card">
              <div className="railway-card-heading"><div><h2>Danger Zone</h2><p>サービスと全デプロイをプロジェクトから削除します。関連するボリュームは削除されず、切り離されます。</p></div><AlertTriangle size={18} /></div>
              <label className="railway-delete-label">確認のため「{selectedService.name}」と入力してください<input value={deleteConfirmation} onChange={(event) => setDeleteConfirmation(event.target.value)} placeholder={selectedService.name} /></label>
              <button className="railway-delete-button" disabled={busy || deleteConfirmation !== selectedService.name} onClick={() => void deleteSelectedService()}><Trash2 size={14} /> サービスを完全に削除</button>
            </section>
          </>
        )}
      </div>
    </main>
  );
}
