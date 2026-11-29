"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowLeft, RefreshCw, Server, Rocket, Trash2, Plus, Clock3, Square } from "lucide-react";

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
type Details = {
  instance: { id: string; serviceName: string; latestDeployment: { id: string; status: string; createdAt: string } | null } | null;
  deployments: Deployment[];
  variableNames: string[];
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
    } catch (err) {
      setError(err instanceof Error ? err.message : "サービス情報を取得できません");
    }
  }, [projectId, environmentId, serviceId]);

  useEffect(() => { void loadProjects(); }, [loadProjects]);
  useEffect(() => { if (projectId) void loadProject(projectId); }, [projectId, loadProject]);
  useEffect(() => { if (projectId && environmentId && serviceId) void loadDetails(); }, [projectId, environmentId, serviceId, loadDetails]);

  async function runAction(action: string, extra: Record<string, string> = {}) {
    if (!projectId || !environmentId || !serviceId) return;
    const labels: Record<string, string> = {
      restart: "サービスを再起動します。短時間の停止が発生する可能性があります。",
      redeploy: "選択したデプロイを再デプロイします。",
      stop: "実行中のデプロイを停止します。",
      cancel: "ビルド中または待機中のデプロイをキャンセルします。",
      rollback: "選択したデプロイへロールバックします。",
      "variable-upsert": "環境変数を保存します。値は画面に再表示されません。",
      "variable-delete": "選択した環境変数を削除します。",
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
      setNotice(result.message || "操作を受け付けました");
      setVariableValue("");
      await loadDetails();
    } catch (err) {
      setError(err instanceof Error ? err.message : "操作に失敗しました");
    } finally {
      setBusy(false);
    }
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
              <div className="railway-card-heading"><div><h2>デプロイ履歴</h2><p>直近15件。実行可能なデプロイのみ操作できます。</p></div><Clock3 size={18} /></div>
              {details.deployments.length ? <div className="railway-deploy-list">{details.deployments.map((deployment) => <div className="railway-deploy-row" key={deployment.id}><div><strong>{deployment.status}</strong><small>{new Date(deployment.createdAt).toLocaleString("ja-JP")}</small></div><code>{deployment.id.slice(0, 8)}</code><div className="railway-deploy-buttons">{deployment.canRedeploy && <button disabled={busy} onClick={() => void runAction("redeploy", { deploymentId: deployment.id })}>再デプロイ</button>}{deployment.canRollback && <button disabled={busy} onClick={() => void runAction("rollback", { deploymentId: deployment.id })}>ロールバック</button>}{deployment.status === "SUCCESS" && <button disabled={busy} onClick={() => void runAction("stop", { deploymentId: deployment.id })}><Square size={13} /> 停止</button>}{["BUILDING", "DEPLOYING", "QUEUED", "WAITING", "INITIALIZING"].includes(deployment.status) && <button disabled={busy} onClick={() => void runAction("cancel", { deploymentId: deployment.id })}>キャンセル</button>}</div></div>)}</div> : <p className="railway-muted">デプロイ履歴はありません。</p>}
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
          </>
        )}
      </div>
    </main>
  );
}
