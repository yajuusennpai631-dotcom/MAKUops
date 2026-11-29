import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import Link from "next/link";
import {
  Activity, ArrowUpRight, Bell, Bot, Boxes, Cable, CircleHelp,
  Clock3, Code2, ExternalLink, Gauge, Github, LayoutDashboard,
  Radio, Server, Settings2, ShieldCheck, TriangleAlert,
} from "lucide-react";
import { authOptions } from "@/auth";
import SignOutButton from "./sign-out-button";
import MonitoringPanel from "./monitoring-panel";

const services = [
  { name: "MAKUMAKUBOTmini", detail: "Discord application", icon: Bot },
  { name: "AISOUSAKUBOT", detail: "Discord application", icon: Bot },
  { name: "MakuSearch", detail: "Search infrastructure", icon: Radio },
];

const navigation = [
  { label: "Overview", href: "/dashboard", icon: LayoutDashboard, active: true },
  { label: "Monitoring", href: "/dashboard#monitoring", icon: Gauge },
  { label: "Railway Manager", href: "/dashboard/railway", icon: Boxes },
  { label: "Code Analyzer", href: "/dashboard#analyzer", icon: Code2 },
  { label: "AI Operations", href: "/dashboard#ai-operations", icon: Activity },
];

export default async function DashboardPage() {
  const session = await getServerSession(authOptions);
  if (!session) redirect("/login");

  const displayName = session.user?.name ?? "Administrator";

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <Link href="/dashboard" className="brand-lockup sidebar-brand">
          <div className="brand-mark"><Activity size={21} strokeWidth={2.4} /></div>
          <span>MAKU<span className="brand-light">ops</span></span>
        </Link>
        <div className="workspace-label">WORKSPACE</div>
        <div className="workspace-switch"><div className="workspace-avatar">M</div><div><strong>MAKUMAKU</strong><small>Personal workspace</small></div><span className="chevron">⌄</span></div>
        <div className="nav-label">GENERAL</div>
        <nav className="side-nav">
          {navigation.map((item) => {
            const Icon = item.icon;
            return <Link key={item.label} href={item.href} className={item.active ? "nav-item active" : "nav-item"}><Icon size={17} /><span>{item.label}</span>{item.active && <i />}</Link>;
          })}
        </nav>
        <div className="nav-label secondary-label">SYSTEM</div>
        <nav className="side-nav">
          <Link href="/dashboard#notifications" className="nav-item"><Bell size={17} /><span>Notifications</span></Link>
          <Link href="/dashboard#events" className="nav-item"><Clock3 size={17} /><span>Event history</span></Link>
          <Link href="/dashboard#settings" className="nav-item"><Settings2 size={17} /><span>Settings</span></Link>
        </nav>
        <div className="sidebar-bottom">
          <div className="help-card"><CircleHelp size={17} /><div><strong>はじめに</strong><small>サービスを接続して監視を開始</small></div><ArrowUpRight size={14} /></div>
          <div className="profile-row">
            <div className="profile-avatar">{session.user?.image ? <img src={session.user.image} alt="" /> : displayName.slice(0, 1).toUpperCase()}</div>
            <div className="profile-info"><strong>{displayName}</strong><small>Administrator</small></div>
            <SignOutButton />
          </div>
        </div>
      </aside>

      <section className="main-panel">
        <header className="topbar">
          <div className="breadcrumb">Workspace <span>/</span> <strong>Overview</strong></div>
          <div className="topbar-actions"><span className="live-indicator"><i /> SYSTEM OVERVIEW</span><Link href="/status" target="_blank" className="public-link">公開ステータス <ExternalLink size={14} /></Link></div>
        </header>
        <div className="page-content">
          <div className="page-heading">
            <div><div className="eyebrow">SUNDAY, NOVEMBER 29, 2026</div><h1>Overview</h1><p>インフラとサービスの状態を確認できます。</p></div>
            <div className="heading-actions"><span className="updated-label"><Clock3 size={14} /> 接続設定待ち</span></div>
          </div>

          <div className="notice-banner"><div className="notice-icon"><TriangleAlert size={18} /></div><div><strong>外部連携のセットアップ</strong><p>Railwayの操作はRailway Managerから利用できます。Uptime Kuma・GitHubを接続すると、監視・コード解析の情報も表示されます。</p></div></div>

          <div className="metric-grid">
            <article className="metric-card"><div className="metric-top"><span>監視サービス</span><Server size={17} /></div><div className="metric-value">— <small>/ 0</small></div><div className="metric-foot"><span className="neutral-dot" /> 監視先が未登録です</div></article>
            <article className="metric-card"><div className="metric-top"><span>稼働率（24時間）</span><Activity size={17} /></div><div className="metric-value">—</div><div className="metric-foot">監視データ取得後に表示</div></article>
            <article className="metric-card"><div className="metric-top"><span>異常検知</span><TriangleAlert size={17} /></div><div className="metric-value">—</div><div className="metric-foot">イベント連携待ち</div></article>
            <article className="metric-card"><div className="metric-top"><span>Railwayプロジェクト</span><Boxes size={17} /></div><div className="metric-value">—</div><div className="metric-foot">Railway API未接続</div></article>
          </div>

          <div className="content-grid">
            <section className="panel-card service-panel" id="monitoring">
              <div className="panel-heading"><div><h2>サービス監視</h2><p>登録したサービスの稼働状況と応答時間</p></div><span className="small-tag">MONITORING</span></div>
              <div className="service-list">
                <MonitoringPanel />
                {services.filter((service) => service.name !== "MAKUMAKUBOTmini").map((service) => {
                  const Icon = service.icon;
                  return <div className="service-row" key={service.name}><div className="service-icon"><Icon size={18} /></div><div className="service-name"><strong>{service.name}</strong><small>{service.detail}</small></div><span className="status-unknown"><i /> 未接続</span><span className="response-time">— ms</span></div>;
                })}
              </div>
              <div className="panel-empty"><Cable size={20} /><span>Uptime Kumaまたは監視先を接続すると、稼働履歴がここに表示されます。</span></div>
            </section>

            <section className="panel-card activity-panel" id="events">
              <div className="panel-heading"><div><h2>最近のイベント</h2><p>システムの変更・障害・通知</p></div><Clock3 size={17} className="muted-icon" /></div>
              <div className="empty-state"><div className="empty-icon"><Clock3 size={21} /></div><strong>イベントはありません</strong><span>連携サービスからイベントを受信すると、ここに表示されます。</span></div>
            </section>
          </div>

          <div className="bottom-grid">
            <Link href="/dashboard/railway" className="panel-card integration-card" id="railway"><div className="integration-icon railway-icon"><Boxes size={19} /></div><div className="integration-copy"><h3>Railway Manager</h3><p>デプロイ・ログ・サービス状態を一元管理</p></div><span className="connection-pending">設定済み</span></Link>
            <section className="panel-card integration-card" id="analyzer"><div className="integration-icon github-icon"><Github size={19} /></div><div className="integration-copy"><h3>Code Analyzer</h3><p>GitHubリポジトリのコードを解析</p></div><span className="connection-pending">未接続</span></section>
            <section className="panel-card integration-card" id="ai-operations"><div className="integration-icon ai-icon"><ShieldCheck size={19} /></div><div className="integration-copy"><h3>AI Operations</h3><p>ログ要約・異常原因の分析を支援</p></div><span className="connection-pending">未接続</span></section>
          </div>
          <footer className="dashboard-footer"><span>MAKUops <b>v0.1.0</b></span><span>Monitoring and operations workspace</span><Link href="/status">Public status page <ArrowUpRight size={13} /></Link></footer>
        </div>
      </section>
    </main>
  );
}