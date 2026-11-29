import Link from "next/link";
import { Activity, ArrowLeft, CircleHelp, Server } from "lucide-react";

export const metadata = {
  title: "System Status | MAKUops",
  description: "MAKUops service status page",
};

export default function StatusPage() {
  return (
    <main className="status-shell">
      <header className="status-header"><Link href="/" className="brand-lockup"><div className="brand-mark"><Activity size={21} /></div><span>MAKU<span className="brand-light">ops</span></span></Link><span className="public-badge">PUBLIC STATUS</span></header>
      <section className="status-content">
        <div className="status-overview"><div className="status-symbol"><Server size={23} /></div><div><span className="eyebrow">SYSTEM STATUS</span><h1>サービスステータス</h1><p>MAKUMAKU services and infrastructure</p></div></div>
        <div className="status-empty"><div className="status-empty-icon"><CircleHelp size={25} /></div><h2>監視データがまだありません</h2><p>このステータスページには、管理者が監視対象を登録すると稼働状況が表示されます。</p></div>
        <div className="status-note"><span className="neutral-dot" /> 現在、公開できる監視情報はありません。</div>
        <Link href="/login" className="back-link"><ArrowLeft size={15} /> 管理画面へ</Link>
      </section>
      <footer className="status-footer">Powered by <strong>MAKUops</strong></footer>
    </main>
  );
}