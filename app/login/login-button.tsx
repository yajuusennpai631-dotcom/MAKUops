"use client";

import { signIn } from "next-auth/react";
import { MessageCircle } from "lucide-react";

export default function LoginButton() {
  return (
    <button className="discord-login" onClick={() => signIn("discord", { callbackUrl: "/dashboard" })}>
      <MessageCircle size={19} />
      Discordでログイン
    </button>
  );
}