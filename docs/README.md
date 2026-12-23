# 文書の地図

この文書が、事実の種類ごとの SSOT の一覧である。

- 人もエージェントも、事実をどこに書くかは、この一覧で決める
- 人が afk-factory の文書を読むときは、ここから始める
- エージェントが作業を始めるときの入口は [CLAUDE.md](../CLAUDE.md) である

事実は、種類ごとに SSOT を1つだけ決めて、そこに書く。
文書の書き方の決まりは、[CLAUDE.md](../CLAUDE.md) の「文書」と、[docs/development/writing.md](./development/writing.md) にある。

## SSOT の一覧

- コードの振る舞いと値: コードとテスト
  - 文書に写さない
- 用語の意味と、似た言葉との使い分け: [docs/glossary.md](./glossary.md)
- 1か所のコードにだけ関わる理由: そのコードの横のコメント
- 概要と文書の入口: [README.md](../README.md)
- 使い方（利用者がする手順）: [docs/guide/](./guide/) と [docs/reference/](./reference/)
  - `docs/guide/` に置くのは、アプリの「ドキュメント」に出す、短いページだけである
  - `docs/reference/` には、細かい条件と例外と、短いページがまだない使い方を置く
  - アプリの「ドキュメント」に出す、短いページは次の4つである
    - 何をするツールか、頼めること、利用者が決めること: [docs/guide/overview.md](./guide/overview.md)
    - 状態の意味と、利用者がすること: [docs/guide/work-items.md](./guide/work-items.md)
    - CLI と補完を入れる手順と、よく使うコマンド: [docs/guide/cli.md](./guide/cli.md)
    - MCP の登録と消し方の手順と、つながったかの確かめ方: [docs/guide/mcp.md](./guide/mcp.md)
    - 決め方と書き方は、[docs/ui/docs.md](./ui/docs.md) にある
    - 状態の移り変わりの決まりは、[docs/factory/pipeline.md](./factory/pipeline.md) にある
  - 必要なもの、インストール、ログイン: [docs/reference/setup.md](./reference/setup.md)
  - 起動、ポート、サービスとして動かす手順、スリープの防止: [docs/reference/running.md](./reference/running.md)
  - データの置き場所、保存するもの、バックアップと復元、置き場所の移し方、増え方: [docs/reference/data.md](./reference/data.md)
  - `.afk-factory/config.json`、ツールの版、拡張の置き方: [docs/reference/repositories.md](./reference/repositories.md)
    - 拡張リポジトリの作り方と、そのひな形（`templates/product-extension/`）の使い方も、同じ文書にある
    - ひな形の `README.md` は、写した先を開く人への要約で、置くものの SSOT ではない
  - ラベルを付けた GitHub の Issue から、作業項目を足す設定と、ラベルの決め方、足す条件: [docs/reference/issues.md](./reference/issues.md)
  - ラベルを付けた PR をレビューする設定と、結果の読み方: [docs/reference/pull-request-reviews.md](./reference/pull-request-reviews.md)
  - 自動進行の入れ方と、設定の変え方: [docs/reference/auto-run.md](./reference/auto-run.md)
    - 入れ方と変え方は、画面と API の操作である
    - 自動進行は CLI でも入切でき、止めることだけは MCP の入口からもできる
  - 通知の入れ方と、アプリとしてのインストール: [docs/reference/notifications.md](./reference/notifications.md)
  - ほかのリポジトリの Claude から使う MCP の入口（登録の条件、ツール、渡していない操作）: [docs/reference/mcp.md](./reference/mcp.md)
  - 端末から操作する CLI（`afkctl`）のリンクの置き方、コマンド、出力、終了コード: [docs/reference/cli.md](./reference/cli.md)
  - 確認待ちの PR を、同じ PR のまま直してもらう修正依頼の出し方と、結果: [docs/reference/change-requests.md](./reference/change-requests.md)
  - PR を作らずに調べてもらう調査の足し方と、報告の読み方、完了にする手順: [docs/reference/investigation.md](./reference/investigation.md)
  - マージされた自分の PR を、調査として見直す監査（危険度が高い PR は1日の数を限らず、ほかは1日に1件）: [docs/reference/audit.md](./reference/audit.md)
    - 入れ方、選び方、結果の読み方、改善案の読み方、限界がある
    - 新しいモデルが動いたときに足す、指示の見直しの項目も、同じ文書にある
  - 利用者に及ぶ危険と注意、HTTP の API の位置づけ（画面が使う内部の入口で、自動化には使わない）: [docs/reference/safety.md](./reference/safety.md)
    - 設定の履歴に残るものと、読むときの限界も、同じ文書にある
  - 新しい版に上げる手順と、古い版に戻すときの注意: [docs/reference/upgrading.md](./reference/upgrading.md)
  - 期間ごとの数字の出し方と、数字の意味: [docs/reference/metrics.md](./reference/metrics.md)
  - 繰り返している失敗の報告の出し方と、数え方: [docs/reference/repeated-failures.md](./reference/repeated-failures.md)
- ファクトリーの振る舞い（状態、段階、上限、エージェントの起こし方）: [docs/factory/](./factory/)
  - 作業項目の状態と、実行の段階、失敗、入力待ち、やり直し: [docs/factory/pipeline.md](./factory/pipeline.md)
  - いつ着手し、どの上限で止まるか、スリープの防止、人の出番: [docs/factory/limits.md](./factory/limits.md)
  - 離席の状態、始め方と終え方、戻ったときの要約の中身: [docs/factory/away.md](./factory/away.md)
  - エージェントの起こし方、渡すものと渡さないもの、拡張、モデルの呼び出しの記録、安全の境界: [docs/factory/agent.md](./factory/agent.md)
- afk-factory の開発の決まり: [docs/development/](./development/)
  - 層の構成と依存の規則（層が置くもの、依存の向き、境界、強制する道具、規則の変え方）: [docs/development/dependency-rules.md](./development/dependency-rules.md)
    - ほかの事実は、書かずに、この一覧の行き先へ書く
  - 版を固定した依存の、固定する理由、見直す時期、確認方法: [docs/development/dependencies.md](./development/dependencies.md)
  - 画面、CLI、MCP の入口の揃え方と作り方: [docs/development/entries.md](./development/entries.md)
    - 内容は、どの操作をどの入口に出すか、分類表、検査、MCP とエージェント向けの入口の作りである
  - フロントエンドの作り方（loader の読み直し、1つだけを選ぶ組の部品、動きの道具の使い方）: [docs/development/frontend.md](./development/frontend.md)
  - DB の設計と運用: [docs/development/database.md](./development/database.md)
    - 内容は、テーブル、制約、DB に書き込む場所、DB の場所の決め方、マイグレーションの運用である
    - 保存先の例外をログに書くときの決まりも含む
  - テストの決まりと、検査が確かめること、別のサーバーで確かめる手順: [docs/development/testing.md](./development/testing.md)
  - 文書の書き方（基準、基準からの外れ、機械で確かめない決まり）: [docs/development/writing.md](./development/writing.md)
  - エージェントへの指示を足すときと直すときの決まり（理由、消してよい条件、長さ）: [docs/development/agent-instructions.md](./development/agent-instructions.md)
  - PR 前のレビューの指示文とモデルの比べ方（使い方、結果の読み方、問題の足し方）: [docs/development/review-bench.md](./development/review-bench.md)
  - 端末の出力の決まり（印、色、成功と失敗の行、助言）: [docs/development/cli-output.md](./development/cli-output.md)
  - 画面の見本（`bun preview`）の使い方、見本が持つものと、見せられないもの: [docs/development/preview.md](./development/preview.md)
  - 画面の確かめ（`bun run e2e`、Playwright）の使い方、書き方、Bun で動かすときの限界: [docs/development/e2e.md](./development/e2e.md)
  - リリースの作り方（版の名前、版を決める規則）と、動いているサーバーが自分の版を知る仕組み: [docs/development/release.md](./development/release.md)
- 画面の決まり: [docs/ui/](./ui/)
  - 2つ以上の画面やダイアログにまたがる決まり: [docs/ui/principles.md](./ui/principles.md)
  - サイドバーとコマンドパレット: [docs/ui/sidebar.md](./ui/sidebar.md)
  - 作業項目の一覧: [docs/ui/list.md](./ui/list.md)
  - 作業項目の詳細: [docs/ui/detail.md](./ui/detail.md)
  - プロダクトのページ: [docs/ui/products.md](./ui/products.md)
  - 設定の画面: [docs/ui/settings.md](./ui/settings.md)
  - 統計の画面: [docs/ui/stats.md](./ui/stats.md)
  - 改善案の画面: [docs/ui/proposals.md](./ui/proposals.md)
  - ドキュメントの画面と、その本文の書き方: [docs/ui/docs.md](./ui/docs.md)
  - 離席の幕と「おかえり」の画面: [docs/ui/away.md](./ui/away.md)
  - サインインの画面と、画面がサインインする流れ: [docs/ui/sign-in.md](./ui/sign-in.md)
- 見た目: `bun preview` で開いた画面
- 層の規則でないコードの書き方（実装の方針、コメント）と、エージェントへの作業の指示: [CLAUDE.md](../CLAUDE.md)
