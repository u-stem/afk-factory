import type { AddWorkItemBody } from "@/client/features/work-items/api/work-items-api";

import type { FakeCi } from "./fake-gh";
import { STORE_ORIGINS } from "./origins";

/** 実行を流す見本のプロダクトの名前。 */
export const STORE_PRODUCT = "ストア";

/**
 * 見本の作業項目。
 *
 * `product` は、付ける見本のプロダクトの名前(`SEED_PRODUCTS` の `name`)。省くと未定にする。
 * `repository` は、選ぶリポジトリの `owner/name`。省くと選ばない(null)にする。
 */
export type SeedWorkItem = Omit<AddWorkItemBody, "productId" | "repository"> & {
  readonly product?: string;
  readonly repository?: string;
};

/**
 * 撮る前に API から登録する見本の作業項目。最初の項目を、詳細の画面で撮る。
 *
 * 「ストア」の項目(`STORE_WORK_ITEMS`)を流し始めた後に足す。一覧で、それらより下に並ぶ。
 *
 * 長いタイトルの折り返し、Markdown の説明(見出し、チェックリスト、表、コード、色分けした囲みコード、リンク)、説明のない項目が画像に出るようにしている。
 * 最初と最後の項目に「ブログ」を付け、間の項目は未定にする。
 * 行のプロダクト名と詳細の属性が写り、プロダクトのページで全体の順位が飛ぶ(1、3)のが写るようにするため。
 * 最初の項目では、「ブログ」の2つのリポジトリから1つを選ぶ。詳細の画面に、リポジトリの属性が写るようにするため。
 * 「afk-factory」には付けない。そのプロダクトのページで、作業項目が 0 件の表示を撮るため。
 */
export const SEED_WORK_ITEMS: readonly SeedWorkItem[] = [
  {
    title:
      "パスワードを忘れたときに、メールで届くリンクから新しいパスワードを決められるようにする",
    kind: "feature",
    product: "ブログ",
    repository: "acme/blog-web",
    description: [
      "ログイン画面に「パスワードを忘れた」のリンクを置く。",
      "届いたリンクは 30 分で無効にする。",
      "",
      "メールの送信には、既存の通知の仕組み(`notify()`)を使う。",
      "",
      "```ts",
      "// 再設定のリンクは、30 分で切れる",
      "const link = await issueResetLink(user.id);",
      "```",
      "",
      "```diff",
      "-const TTL_MINUTES = 60;",
      "+const TTL_MINUTES = 30;",
      "```",
      "",
      "## 完了の条件",
      "",
      "- [ ] ログイン画面から、再設定のメールを送れる",
      "- [ ] メールのリンクから、新しいパスワードを決められる",
      "- [ ] 30 分を過ぎたリンクでは、再設定できないことを伝える",
      "  - [ ] 期限切れの文言を決める",
      "",
      "## 確認すること",
      "",
      "- [ ] 登録していないメールアドレスでも、同じ画面を出す",
      "",
      "- [x] 再設定のメールが届くまでの時間を、画面に書く。長い文のときに折り返しても、本文の左がそろうこと",
      "",
      "参考: https://example.com/docs/password-reset",
    ].join("\n"),
  },
  {
    title: "一覧の登録日が、日付の変わり目で前の日になる",
    kind: "bug",
    description: [
      "日本時間の 0 時から 9 時に登録した項目で起きる。",
      "",
      "1. 0 時から 9 時の間に項目を登録する",
      "2. 一覧の登録日を見る",
      "",
      "| 登録した時刻 | 一覧の日付 |",
      "| ------------ | ---------- |",
      "| 12/2 0:30    | 12/1       |",
      "| 12/2 10:00   | 12/2       |",
    ].join("\n"),
  },
  {
    title: "依存パッケージを最新に揃える",
    kind: "chore",
    product: "ブログ",
    description: "",
  },
];

/**
 * 撮る前に API から登録する見本のプロダクト。作った順にサイドバーへ並ぶ。
 *
 * 最初のプロダクトは、リポジトリも作業項目もない。`/products/:empty-id` と `/products/:empty-id/settings` で撮る。
 * 2つ目はリポジトリと作業項目がある。`/products/:id` と `/products/:id/settings` で撮る。サイドバーでは、こちらが選ばれた状態も写る。
 * リポジトリは、候補の一覧の API から ID を引き、登録の API に ID を渡して登録する。偽の gh は、置き場のあるリポジトリを候補に返す。
 * 「ブログ」は3つのリポジトリを持つ。
 * 3つ目の「ストア」は、一時フォルダの origin(`origins.ts`)を持ち、エージェントの実行を本当に流す。
 */
export const SEED_PRODUCTS: readonly {
  readonly name: string;
  readonly repositories: readonly string[];
}[] = [
  { name: "afk-factory", repositories: [] },
  {
    name: "ブログ",
    repositories: ["acme/blog-web", "acme/blog-api", "acme/blog-worker"],
  },
  {
    name: STORE_PRODUCT,
    repositories: STORE_ORIGINS.map((origin) => origin.fullName),
  },
];

/**
 * MCP の入口(`POST /mcp` の `add_work_item`)から、保留で足す見本の作業項目。
 *
 * 詳細の画面の「追加元」の行を撮る。保留で足すので、着手の順に流れない。
 * プロダクトは付けない。プロダクトのページの件数と順位に、手を触れないため。
 */
export const MCP_WORK_ITEM = {
  title: "Claude のセッションから積んだ、依存パッケージの更新の確認",
  kind: "chore",
  description: "更新できるパッケージを調べて、一覧にまとめる。",
} as const;

/**
 * 「ストア」の見本の作業項目。流し方(`flow.ts`)が、役ごとに決まった時に足して、状態を作る。
 *
 * - `review`、`merged`、`closed`: store-web で PR まで進める。後で、`merged` は完了に、`closed` は中止になる
 * - `failed`: store-api で、検証が通らずに失敗する
 * - `missingConfig`: store-docs に設定のファイルがなく、「.afk-factory/config.json がありません」の印が付く
 * - `setup`: store-site の初期設定。偽の claude が設定のファイルを足し、PR まで進んで確認待ちになる。普通の項目と同じ実行のタブを撮る
 * - `invalidConfig`: store-search の設定のファイルの形が正しくなく、着手できない印と、誤りの場所の並びが付く
 * - `noPush`: store-mobile の権限を外した後に、着手の前の確かめで「リポジトリに push できません」の印が付く
 * - `paused`、`canceled`: store-admin で、エージェントが動き出した後に、利用者が一時停止と中止にする
 * - `running`: store-admin で、エージェントが止められるまで動き続ける
 */
export const STORE_WORK_ITEMS = {
  review: {
    title: "商品の一覧に、在庫の数を出す",
    kind: "feature",
    product: STORE_PRODUCT,
    repository: "acme/store-web",
    description: "在庫が 5 個以下のときは、数を強調して出す。",
  },
  merged: {
    title: "カートの合計が、送料を足す前の額になる",
    kind: "bug",
    product: STORE_PRODUCT,
    repository: "acme/store-web",
    description: "送料を足した額を、合計として出す。",
  },
  closed: {
    title: "商品の画像の読み込みを遅らせて、最初の表示を軽くする",
    kind: "chore",
    product: STORE_PRODUCT,
    repository: "acme/store-web",
    description: "",
  },
  failed: {
    title: "注文の API で、配送の希望日を受け取れるようにする",
    kind: "feature",
    product: STORE_PRODUCT,
    repository: "acme/store-api",
    description: "希望日は、注文の日の 3 日後から 14 日後までにする。",
  },
  missingConfig: {
    title: "API の説明に、注文の取り消しの手順を足す",
    kind: "chore",
    product: STORE_PRODUCT,
    repository: "acme/store-docs",
    description: "",
  },
  setup: {
    title: "acme/store-site の初期設定",
    kind: "setup",
    product: STORE_PRODUCT,
    repository: "acme/store-site",
    description: [
      "## 目的",
      "",
      "store-site で、作業項目を進められるようにする。",
      "",
      "## 変えないこと",
      "",
      "パッケージ管理は bun を使う。npm は使わない。",
    ].join("\n"),
  },
  invalidConfig: {
    title: "商品の検索に、絞り込みの条件を足す",
    kind: "feature",
    product: STORE_PRODUCT,
    repository: "acme/store-search",
    description: "",
  },
  noPush: {
    title: "スマホのアプリに、注文の履歴の画面を足す",
    kind: "feature",
    product: STORE_PRODUCT,
    repository: "acme/store-mobile",
    description: "",
  },
  paused: {
    title: "管理画面の売上のグラフに、前の年の線を足す",
    kind: "feature",
    product: STORE_PRODUCT,
    repository: "acme/store-admin",
    description: "前の年の線は、今の年の線より淡く出す。",
  },
  canceled: {
    title: "管理画面のログインに、二段階の認証を足す",
    kind: "chore",
    product: STORE_PRODUCT,
    repository: "acme/store-admin",
    description: "",
  },
  running: {
    title: "管理画面に、返品の受付の一覧を作る",
    kind: "feature",
    product: STORE_PRODUCT,
    repository: "acme/store-admin",
    description: "受け付けた日の新しい順に並べる。",
  },
} as const satisfies Record<string, SeedWorkItem>;

/** CI の設定を、偽の gh の置き場に書くリポジトリ。登録の直後の確かめで、判断の要る結果になる。 */
export const CI_EXPOSED_REPOSITORY = "acme/blog-api";

/**
 * `CI_EXPOSED_REPOSITORY` の CI の設定。偽の gh の置き場の `ci` に書く(`fake-gh.ts` の `FakeCi`)。
 *
 * 見つかったものに、リポジトリの secret、Environment の secret、`GITHUB_TOKEN` の権限の3つが並ぶようにする。
 * 書くのは secrets の名前だけで、値はない。
 * 既定のブランチの立場で動くワークフロー(`pull_request_target`)も1つ持たせる。
 */
export const CI_EXPOSED_SETTINGS = {
  secrets: ["NPM_TOKEN"],
  environments: [{ name: "preview", secrets: ["API_KEY"] }],
  tokenWrite: true,
  workflows: [
    {
      path: ".github/workflows/preview.yml",
      content: [
        "on:",
        "  pull_request_target:",
        "    types: [opened, synchronize]",
        "jobs:",
        "  preview:",
        "    runs-on: ubuntu-latest",
        "    steps:",
        "      - run: echo preview",
        "",
      ].join("\n"),
    },
  ],
} satisfies Partial<FakeCi>;

/**
 * CI の判断が要るリポジトリを選んだ、「ブログ」の作業項目。着手の前の確かめで、CI の印が付く。
 *
 * 一覧の行と、詳細の実行のタブの知らせの帯に、CI の印を撮るため。
 */
export const CI_EXPOSURE_WORK_ITEM: SeedWorkItem = {
  title: "記事の下書きを、公開の前に共有できるリンクを作る",
  kind: "feature",
  product: "ブログ",
  repository: CI_EXPOSED_REPOSITORY,
  description: "",
};

/**
 * ワークフローを書き換える、「ブログ」の作業項目。blog-worker で流し、push の前で、ワークフローの変更で一時停止になる。
 *
 * 実行のタブの「ワークフローの変更」の節と、一覧の一時停止の行を撮るため。
 */
export const CI_FILES_WORK_ITEM: SeedWorkItem = {
  title: "PR ごとに、プレビューの環境へ自動で配置する",
  kind: "chore",
  product: "ブログ",
  repository: "acme/blog-worker",
  description: "配置には、既存の `scripts/deploy.sh` を使う。",
};
