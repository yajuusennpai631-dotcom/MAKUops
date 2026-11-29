import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import Link from "next/link";
import { Activity, ArrowLeft } from "lucide-react";
import { authOptions } from "@/auth";
import BotDetailPanel from "./detail-panel";

export default async function BotMonitoringPage() {
  const session = await getServerSession(authOptions);
  if (!session) redirect("/login");

  return (
    <main className="railway-page">
      <header className="railway-top">
        <Link href="/dashboard" className="railway-back"><ArrowLeft size={15} /> Dashboard</Link>
        <span className="railway-connected"><i /> MAKUops Monitoring</span>
      </header>
      <div className="railway-content">
        <div className="railway-title">
          <div>
            <div className="eyebrow">SERVICE MONITORING</div>
            <h1><Activity size={23} /> MAKUMAKUBOTmini</h1>
            <p>Heartbeat・Discord Gateway・Ping・障害イベント・稼働サンプルを確認します。</p>
          </div>
        </div>
        <BotDetailPanel />
      </div>
    </main>
  );
}
