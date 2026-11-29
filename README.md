# MAKUops

Uptime Kuma風の管理ダッシュボードと公開ステータスページを備えた運用管理アプリケーションです。

## 現在の実装

- Discord OAuth2ログイン
- `ADMIN_DISCORD_IDS` によるDiscordユーザーID許可リスト
- 管理ダッシュボードの初期UI
- 認証不要の公開ステータスページ
- Railway / Uptime Kuma / GitHub連携用の画面領域

監視サービスや外部APIはまだ接続されていません。未接続の項目は実データとして表示しない設計です。

## ローカル起動

Node.js 20.9以降を用意し、依存関係をインストールします。

```bash
npm install
cp .env.example .env.local
npm run dev
```

## 環境変数

| 変数 | 説明 |
| --- | --- |
| `NEXTAUTH_URL` | アプリケーションのURL |
| `NEXTAUTH_SECRET` | セッション署名用のランダムな秘密鍵 |
| `DISCORD_CLIENT_ID` | Discord Developer PortalのClient ID |
| `DISCORD_CLIENT_SECRET` | Discord Developer PortalのClient Secret |
| `ADMIN_DISCORD_IDS` | 管理者に許可するDiscordユーザーID。複数指定はカンマ区切り |

Discord Developer PortalのOAuth2 Redirect URLには、次を登録してください。

```
https://YOUR_DOMAIN/api/auth/callback/discord
```

ローカル開発時は `http://localhost:3000/api/auth/callback/discord` です。

## Railway

GitHubリポジトリをRailwayに接続し、上記の環境変数を設定してデプロイします。Node.jsアプリとして検出され、`npm run build` / `npm run start` で起動します。

## セキュリティ

- 管理者IDが未設定の場合、Discordログインを許可しません。
- OAuth Client SecretとNextAuth Secretは環境変数で管理します。
- 公開ステータスページには認証情報や管理操作を表示しません。
- Railway操作・監視連携・AI解析は、個別の権限確認と監査ログを実装してから有効化します。