# MAKUops

Uptime Kuma風の管理ダッシュボードと公開ステータスページを備えた運用管理アプリケーションです。

## 現在の実装

- Discord OAuth2ログイン
- `ADMIN_DISCORD_IDS` によるDiscordユーザーID許可リスト
- 管理ダッシュボード
- Railway Manager（プロジェクト・サービス・デプロイ履歴の取得、再起動、再デプロイ、ロールバック、停止・キャンセル、環境変数の追加・削除）
- 認証不要の公開ステータスページ
- Uptime Kuma / GitHub連携用の画面領域

Railway連携はWorkspace Tokenを使ってサーバー側から実行します。環境変数の値は管理画面に返さず、名前のみ表示します。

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
| `RAILWAY_API_TOKEN` | Railway Workspace Token。サーバー側のみで使用 |
| `RAILWAY_WORKSPACE_ID` | 管理対象WorkspaceのID |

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
- Railway APIトークンはサーバー側だけで使用し、ブラウザーへ返しません。
- Railway操作APIはDiscord管理者IDを毎回検証します。
- 操作前に確認ダイアログを表示します。サービス・プロジェクト削除は初期実装の対象外です。