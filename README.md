# 毎日三分全体学習

教科を1つずつ短時間（初期値3分）でざっと復習する学習タイマー（PWA）。
「教科1 → 休憩20秒 → 教科2 → … → 最後の教科」で終了します。

- Vite + React / 保存は LocalStorage
- Firebase(Firestore) を設定すると「共有コード」で端末間同期（ログイン不要）

## 開発

```bash
npm install
npm run dev
```

## 端末間共有を有効にする

1. Firebase コンソールでプロジェクトを作成し、Firestore Database を作成
2. Firestore の「ルール」に `firestore.rules` の内容を貼って公開
3. プロジェクト設定 → ウェブアプリを追加 → 表示される設定値を、GitHub リポジトリの Settings → Secrets and variables → Actions → Variables に
   `.env.example` の名前で登録し、Actions タブから再デプロイ（ローカルなら `.env` に記入）
