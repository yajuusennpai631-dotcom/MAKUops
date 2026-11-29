import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/auth";
import LoginButton from "./login-button";
import { Activity, ShieldCheck } from "lucide-react";

export default async function LoginPage() {
  const session = await getServerSession(authOptions);
  if (session) redirect("/dashboard");

  return (
    <main className="login-shell">
      <div className="login-glow" />
      <section className="login-card">
        <div className="brand-lockup">
          <div className="brand-mark"><Activity size={23} strokeWidth={2.4} /></div>
          <span>MAKU<span className="brand-light">ops</span></span>
        </div>
        <div className="login-copy">
          <span className="eyebrow">OPERATIONS CONSOLE</span>
          <h1>インフラの状態を、<br />ひとつの場所に。</h1>
          <p>サービス監視・デプロイ管理・コード解析をまとめる運用ダッシュボード。</p>
        </div>
        <LoginButton />
        <div className="login-security"><ShieldCheck size={15} /> 許可されたDiscordユーザーのみ利用できます</div>
      </section>
      <footer className="login-footer">MAKUops <span>·</span> Infrastructure overview</footer>
    </main>
  );
}