/**
 * 調査の見本。調査のタスクの報告の中身と、そのタスクの題と説明。
 *
 * 報告は、タスクの題で選ぶ(`investigationOutputFor`)。見本のタスク(`seed.ts`)は、ここの題と説明を使う。
 * 画面で報告をどう組むかを見せるための見本なので、中身は、実際の調査に近い、信じられる日本語にしてある。
 * - `cart`: 決まった形の報告。確信度は中。概要は2文、結論は2文、調査内容は3件(囲みコード、箇条書きと表、文の中のコード)、参照は 2〜3件ずつ、調べた範囲は3件、確かめていないことは2件、次の一手は2件
 * - `logging`: 決まった形で書けなかった報告。結論の欄にある平文だけを、本文として出す。小さな表を含む。確信度を持たない
 * - `search`: 決まった形の報告で、確信度は高。確かめていないことを持たない。項目のない節を出さない形になる
 * - `long`: 決まった形の報告で、確信度は低。調査内容が上限(8件)を超える10件ある。ファクトリーが8件に切り、「長いため一部を省いています。」が出る形になる。最初の調査内容に、横にあふれる広い表を含む。2つ目の調査内容に、短い日本語のセルが並ぶ、6列17行の広い表を含む(Chrome のタブが落ちた表と同じ広さ)
 * - `broken`: 調べたあとの最後の文も、報告の答えも、空である。報告が書けず、`no_result` で失敗する形になる
 */

/** 見本のタスクの題と説明。 */
export const INVESTIGATION_ITEMS = {
  cart: {
    title: "カートの合計が、注文の確定の後で変わる原因を調べる",
    description: [
      "## 知りたいこと",
      "",
      "カートの画面に出る合計と、注文を確定した後の合計が、ときどきずれる。",
      "どこで計算が分かれているのかを知りたい。",
      "",
      "## 背景",
      "",
      "割引つきの注文で見つかった。",
      "割引のない注文では、見たことがない。",
      "",
      "ずれた注文の例は、次のとおり。",
      "",
      "| 場面         | 合計の関数        | 合計(円) |",
      "| :----------- | :---------------- | -------: |",
      "| 画面の合計   | `cartTotal()`     |    4,500 |",
      "| 確定の合計   | `finalizeOrder()` |    5,050 |",
      "| 差           |                   |      550 |",
    ].join("\n"),
  },
  logging: {
    title: "ログの形式が、サービスごとに違う理由を調べる",
    description: [
      "## 知りたいこと",
      "",
      "api と worker で、ログの形式がそろっていない。",
      "そろっていない理由と、そろえるときの近道を知りたい。",
      "",
      "## 背景",
      "",
      "障害のときに、2つのログを横に並べて読むのに時間がかかった。",
    ].join("\n"),
  },
  long: {
    title: "管理画面の一覧が、重くなる箇所を洗い出す",
    description: [
      "## 知りたいこと",
      "",
      "管理画面の一覧が、件数が増えると重くなる。",
      "重くなっている箇所を、見つかる限り挙げてほしい。",
      "",
      "## 背景",
      "",
      "注文と商品が増えて、開くまでに数秒かかる画面がある。",
    ].join("\n"),
  },
  broken: {
    title: "ビルドの失敗が、ときどき再現しない理由を調べる",
    description: [
      "## 知りたいこと",
      "",
      "CI のビルドが、同じコミットで、通ったり落ちたりする。",
      "落ちる条件を知りたい。",
      "",
      "## 背景",
      "",
      "手元で流すと、いつも通る。",
    ].join("\n"),
  },
  search: {
    title: "商品の検索が、遅くなる原因を調べる",
    description: [
      "## 知りたいこと",
      "",
      "商品の名前で検索すると、1秒以上かかることがある。",
      "遅い理由を知りたい。",
      "",
      "## 背景",
      "",
      "商品が8万件を超えたころから、遅くなった。",
    ].join("\n"),
  },
} as const;

/** 調査報告の、見本の中身。形は `src/server/domain/investigation.ts` の `InvestigationReportDraft` と同じ。 */
type FixtureReport = {
  readonly overview: string;
  readonly conclusion: string;
  readonly confidence: "high" | "medium" | "low";
  readonly confidenceReason: string;
  readonly findings: readonly {
    readonly title: string;
    readonly body: string;
    readonly references: readonly string[];
  }[];
  readonly scope: readonly string[];
  readonly unverified: readonly string[];
  readonly nextSteps: readonly string[];
};

const CART_REPORT: FixtureReport = {
  overview:
    "カートの画面に出る合計と、注文を確定した後の合計が、ときどき食い違う原因を調べました。合計を求めるコードと、送料の判定を、画面側と確定側の両方で読みました。",
  conclusion:
    "合計がずれるのは、カートの画面と注文の確定が、別々の関数で送料を決めているためです。送料無料の判定に使う小計が、画面は割引の前、確定は割引の後なので、割引で5,000円を割る注文でだけ、送料の分だけずれます。",
  confidence: "medium",
  confidenceReason:
    "関係するコードとテストを読んで確かめたが、ずれる注文を動かして再現してはいない。",
  findings: [
    {
      title: "合計の計算が、2か所に分かれている",
      body: [
        "画面の合計は `cartTotal()` が、確定の後の合計は `finalizeOrder()` が、それぞれ別に求めています。",
        "",
        "```ts",
        "// src/cart/total.ts",
        "export function cartTotal(lines: CartLine[]): number {",
        "  const subtotal = sumLines(lines);",
        "  return subtotal - discountOf(lines) + shippingFee(subtotal);",
        "}",
        "```",
        "",
        "`finalizeOrder()` も同じ `shippingFee()` を呼びますが、渡す金額が違います。",
      ].join("\n"),
      references: [
        "src/cart/total.ts:42",
        "src/orders/finalize.ts:118",
        "src/shipping/fee.ts:9",
      ],
    },
    {
      title: "送料無料の判定に使う小計が、画面と確定で違う",
      body: [
        "- 画面側: 割引を引く前の小計で、判定する",
        "- 確定側: 割引を引いた後の小計で、判定する",
        "",
        "送料は、小計が5,000円以上で無料になります。5,200円の注文に700円の割引がつくと、判定に使う小計は次のようになります。",
        "",
        "| 場面 | 判定の関数 | 小計(円) |",
        "| :--- | :--- | ---: |",
        "| 画面の合計 | `cartTotal()` | 5,200 |",
        "| 確定の合計 | `finalizeOrder()` | 4,500 |",
        "| 送料無料の条件 | `FREE_SHIPPING_MIN` | 5,000 |",
        "",
        "割引で5,000円を割る注文では、確定の合計にだけ、送料(550円)が足されます。",
      ].join("\n"),
      references: [
        "src/cart/total.ts:47",
        "src/orders/finalize.ts:131",
        "src/shipping/fee.ts:14",
      ],
    },
    {
      title: "割引つきの注文を、2つの合計で比べるテストがない",
      body: "`total.test.ts` と `finalize.test.ts` は、割引のない注文だけを確かめています。同じ注文を、画面側と確定側の両方で計算して比べるテストは、見つかりませんでした。",
      references: [
        "src/cart/total.test.ts:15",
        "src/orders/finalize.test.ts:60",
      ],
    },
  ],
  scope: [
    "`src/cart/` と `src/orders/` を読んだ",
    "`src/shipping/fee.ts` と、その呼び出し元を読んだ",
    "`bun test src/cart` を動かした(割引のない注文だけで、通った)",
  ],
  unverified: [
    "本番の注文データで、実際に何件がずれているかは、確かめていません",
    "クーポンを併用した注文で、ほかのずれ方がないかは、確かめていません",
  ],
  nextSteps: [
    "送料の判定に渡す小計を、`shippingFee()` の呼び出しの前に1か所で決め、画面と確定で同じ値を渡す",
    "割引で5,000円を割る注文で、画面と確定の合計を比べるテストを足す",
  ],
};

const SEARCH_REPORT: FixtureReport = {
  overview:
    "商品の検索が遅くなった原因を調べました。検索の SQL と、その実行計画を確かめました。",
  conclusion:
    "商品名の部分一致が、インデックスを使えない形になっていることが原因です。検索のたびに、商品の全件を読んでいます。",
  confidence: "high",
  confidenceReason:
    "検索の SQL を読み、開発用のデータベースで `EXPLAIN` を動かして、全件の走査になることを確かめた。",
  findings: [
    {
      title: "部分一致が、前方に `%` を付けている",
      body: [
        "検索の SQL は、前方が固定されていない `LIKE` なので、`name` のインデックスが使われません。",
        "",
        "```sql",
        "SELECT id, name FROM products",
        "WHERE name LIKE '%' || :q || '%'",
        "ORDER BY updated_at DESC",
        "LIMIT 50;",
        "```",
      ].join("\n"),
      references: ["src/search/query.ts:27"],
    },
    {
      title: "商品の件数が増えて、全件を読む時間が目に見えるようになった",
      body: "商品は8万件あり、1回の検索で全件を読んでいます。件数が少ないころは、気づきにくい作りです。",
      references: ["src/search/query.ts:27", "db/schema.sql:112"],
    },
  ],
  scope: [
    "`src/search/` を読んだ",
    "開発用のデータベースで、検索の SQL に `EXPLAIN` を動かした",
  ],
  unverified: [],
  nextSteps: ["全文検索のインデックスを足すか、前方一致に絞る"],
};

// 調査内容が上限(8件)を超える報告。ファクトリーが8件に切り、省いたことの印を付ける。
const LONG_REPORT: FixtureReport = {
  overview:
    "管理画面の一覧が重くなる箇所を洗い出しました。注文、商品、返品の一覧と、その周りの読み込みを読み、重くなりうる箇所を広く挙げました。",
  conclusion:
    "管理画面の一覧が重いのは、問い合わせの回数と、1回で読む件数の、どちらも多いためです。大きいのは、注文一覧の問い合わせの重なりと、商品一覧の全件の読み込みです。",
  confidence: "low",
  confidenceReason:
    "管理画面の一部のコードを読んだだけで、動かして重さを測ってはいない。挙げた箇所の多くは推測を含む。",
  findings: [
    {
      title: "注文一覧が、行ごとに顧客を引いている",
      body: [
        "`listOrders()` が、注文の行ごとに `findCustomer()` を呼んでいます。50行の一覧で、問い合わせが51回になります。",
        "",
        "ほかの画面でも、同じ形の問い合わせの重なりがないかを、呼び出しの数で比べました。",
        "",
        "| 画面 | 問い合わせ | 1 画面での回数 | 1回の時間(ms) | 読む件数 | 呼び出し元 | 備考 |",
        "| :--- | :--- | ---: | ---: | ---: | :--- | :--- |",
        "| 注文一覧 | `findCustomer()` | 51 | 12 | 50 | `src/admin/components/orders/order-list-table/use-order-list-query-with-customer-lookup.ts` | 行ごとに1回ずつ呼ぶ。まとめて引けば2回で済む |",
        "| 商品一覧 | `findCategory()` | 51 | 8 | 50 | `src/admin/products/list.ts` | 同じカテゴリを、行ごとに何度も引いている |",
        "| 返品一覧 | `findOrder()` | 31 | 15 | 30 | `src/admin/returns/list.ts` | 注文の取得が、返品の行ごとに走る |",
        "",
        "いちばん重いのは、注文一覧です。",
      ].join("\n"),
      references: ["src/admin/orders/list.ts:31"],
    },
    {
      title: "商品一覧が、全件を読んでから絞っている",
      body: [
        "絞り込みを、問い合わせではなく、読んだ後のコードでしています。8万件を毎回読みます。",
        "",
        "商品一覧を開いた記録を、日時の順に並べました。",
        "",
        "| 日時 | タスク | PR | 区分 | 根拠 | ひとこと |",
        "| --- | --- | --- | --- | --- | --- |",
        "| 12-09 19:57 | #14 | shop #22 | (c)、(f) | 測った記録がない | 全件を読む範囲を尋ねた |",
        "| 12-09 19:58 | #14 | shop #22 | (d)、(f) | 同上 | 範囲を #15〜#17 まで広げた |",
        "| 12-10 08:08 | #15 | shop #345 | (c)、(f) | 測った記録がない | 画面を確かめたかを尋ねた |",
        "| 12-10 08:29 | #15 | shop #345 | (d)、(f) | 絞り込みの結果が「すでに空」と返した | 並び順の好み |",
        "| 12-14 15:55 | #21 | shop #347 | (e) | 記録 01a27330 の [6]、01a27349 の [3]、01a27353 の [1] は、どれも `slow` | 読み込みの遅れを3回出した |",
        "| 12-20 14:13 | #82 | #410 | (b) | 計測 01a291d0 の [0] `full_scan` | 注文一覧と同じ中身 |",
        "| 12-21 07:55 | #107 | #462 | (d) | 計測 01a2958e にない | 絞り込みの名前と置き場所 |",
        "| 12-21 07:55 | #107 | #462 | (d) | 同上 | 上の帯の並びの決まり |",
        "| 12-21 08:03 | #107 | #462 | (d) | 同上 | 上の2件をまとめ直した |",
        "| 12-21 09:35 | #108 | #466 | (b) | 01a295fd の [0]〜[3]。`timeout` | slow_query:4 |",
        "| 12-21 10:35 | #117 | #470 | (b) | 01a29621 の [0]〜[4]。`timeout` | slow_query:5 |",
        "| 12-21 13:24 | #135 | #489 | (b) | 01a296d2 の [0]〜[2]。`timeout` | slow_query:3 |",
        "| 12-21 13:24 | #124 | #486 | (b) | 再計測 01a296d1 の [0] `full_scan` | many_rows:1 |",
        "| 12-21 14:17 | #140 | #494 | (b) | 再計測 01a29706-6665 の [0] `full_scan` | many_rows:1 |",
        "| 12-21 14:32 | #142 | #495 | (b) | 再計測 01a29713 の [0] と [1] | many_rows:2 |",
        "| 12-21 14:37 | #145 | #498 | (b) | 再計測 01a29719 の [0] `full_scan` | many_rows:1 |",
        "| 12-21 16:21 | #158 | #506 | (a) | 01a2975d、01a2976c、01a29778 の3回に、絞り込みの条件の記録がない | カテゴリの絞り込み |",
      ].join("\n"),
      references: ["src/admin/products/list.ts:18"],
    },
    {
      title: "在庫の集計が、画面を開くたびに走る",
      body: "`stockSummary()` の結果を、どこにも保存していません。",
      references: ["src/admin/stock/summary.ts:44"],
    },
    {
      title: "返品の一覧に、並び順のインデックスがない",
      body: "`returns.requested_at` で並べていますが、この列のインデックスは見つかりませんでした。",
      references: ["db/schema.sql:204", "src/admin/returns/list.ts:22"],
    },
    {
      title: "画像のサムネイルを、元の大きさで読んでいる",
      body: "一覧の1行が、元の画像(最大 2 MB)をそのまま読んでいます。",
      references: ["src/admin/components/thumbnail.tsx:12"],
    },
    {
      title: "一覧の自動更新が、5秒ごとに全件を取り直す",
      body: "差分ではなく、毎回、全件を取り直しています。",
      references: ["src/admin/hooks/use-polling.ts:27"],
    },
    {
      title: "検索の入力のたびに、問い合わせを送っている",
      body: "入力を待つ処理(デバウンス)がなく、1文字ごとに送っています。",
      references: ["src/admin/components/search-box.tsx:35"],
    },
    {
      title: "CSV の書き出しが、画面と同じ問い合わせを使い回している",
      body: "書き出しは、画面の50件の絞り込みを外せず、全件を、画面と同じ重い問い合わせで読みます。",
      references: ["src/admin/orders/export.ts:9"],
    },
    {
      title: "権限の確認を、行ごとに呼んでいる",
      body: "`canEdit()` が、行ごとにデータベースを引いています。",
      references: ["src/admin/auth/can-edit.ts:15"],
    },
    {
      title: "ログの出力が、一覧の読み込みごとに、同期で書いている",
      body: "`appendFileSync` で、1回の読み込みに20行ほどを書いています。",
      references: ["src/admin/log.ts:8"],
    },
  ],
  scope: [
    "`src/admin/orders/` と `src/admin/products/` を読んだ",
    "`src/admin/returns/` は、一覧の関数だけを読んだ",
  ],
  unverified: [
    "本番のデータの件数と、各問い合わせにかかる実際の時間は、確かめていません",
    "ブラウザ側の描画が重いかどうかは、確かめていません",
  ],
  nextSteps: [
    "注文一覧の顧客を、1回の問い合わせでまとめて引く",
    "商品一覧の絞り込みを、問い合わせの条件に移す",
  ],
};

// 決まった形で書けなかった報告の、平文。エージェントの最後の文を、そのまま結論の欄に入れた形である。
const LOGGING_TEXT = [
  "ログの形式がそろっていない原因は、サービスごとに別のロガーを使っていることです。",
  "",
  "`api` は `pino` で JSON のログを出し、`worker` は `console.log` に文字列をつなげて出しています。",
  "",
  "- `src/api/logger.ts` が `pino` を作り、リクエストの ID を毎行に付けています",
  "- `src/worker/log.ts` は、時刻と文字列だけを出し、ジョブの ID は付けていません",
  "- 共通のロガーを決めた文書と設定は、見つかりませんでした",
  "",
  "2つのログの違いを並べると、次のとおりです。",
  "",
  "| 項目 | `api` | `worker` |",
  "| :--- | :--- | :--- |",
  "| 形式 | JSON | 文字列 |",
  "| 時刻 | ISO 8601 | ローカルの時刻 |",
  "| 追跡の ID | リクエストの ID を付ける | 付けない |",
  "",
  "形式をそろえるなら、`worker` にも `pino` を使うのが近道です。",
  "ただし、`worker` のログを読む運用の道具が、今の文字列の形に頼っているかは、確かめていません。",
  "",
  "次にやるなら、`src/worker/log.ts` を `pino` に替える小さな変更から始めるのがよいと思います。",
].join("\n");

/**
 * 調査の報告の見本。
 *
 * - `structured`: 決まった形の報告。返す項目は、本物の claude の `structured_output` と同じ
 * - `plain`: 決まった形の報告を返さず、平文だけを返す。ファクトリーは、その平文を結論の欄に入れた報告にする
 */
export type InvestigationOutput =
  | { readonly kind: "structured"; readonly report: FixtureReport }
  | { readonly kind: "plain"; readonly text: string };

/**
 * 監査のタスクの題の初め。サーバーの `mergedAuditText`(`src/server/domain/merged-audit.ts`)が付ける題と同じである。
 * 題の残り(リポジトリの名前と PR の番号)は、見本ごとに変わるので、初めだけで見分ける。
 */
const AUDIT_TITLE_PREFIX = "マージ済みの PR の監査: ";

/**
 * 監査の見本の報告。「指摘あり」で、重さ付きの指摘を3件持つ。重大な指摘があるので、確認待ちになる。直す所が「プロダクトのコード」の「中」の指摘は、見つかった不具合に並ぶ。
 * 指摘の本文の先頭の4行(防げた段、直す所、提案、観点)は、サーバーの `attributionInstructions`(`src/server/domain/audit-attribution.ts`)が頼む形と同じである。
 */
const AUDIT_REPORT: FixtureReport = {
  overview:
    "マージされた PR の差分を、元のタスクの頼みと照らして読みました。送料の判定と、その単体テストを中心に見ています。",
  conclusion:
    "指摘あり。頼まれていない変更が1件混ざり、テストの期待値が実装に合わせて書き換えられています。送料の判定には、境界の抜けもあります。",
  confidence: "medium",
  confidenceReason:
    "差分とテストを読んで確かめたが、変更を動かして再現してはいない。",
  findings: [
    {
      title:
        "【重大】送料の単体テストの期待値が、実装に合わせて書き換えられている",
      body: [
        "防げた段: レビュー",
        "直す所: ファクトリーの仕組み",
        "提案: 新規: 期待値を変えたテストを、レビューの必須の指摘にする",
        "観点: acceptance",
        "",
        "割引後の小計が5,000円を割る場合の期待値が、`0` から `500` に変わっています。",
        "",
        "元のタスクの頼みは、送料の計算を変えないことでした。期待値を変えたことで、挙動の変更がテストで見えなくなっています。",
        "",
        "直し方: 期待値を元に戻し、挙動を変えた理由を、PR の本文に書く。",
      ].join("\n"),
      references: ["src/shipping/fee.test.ts:31", "src/shipping/fee.ts:9"],
    },
    {
      title: "【軽微】頼まれていない整形の変更が混ざっている",
      body: [
        "防げた段: 実装",
        "直す所: 両方",
        "提案: 新規: 頼まれていない整形を、差分から外させる",
        "観点: なし",
        "",
        "カートの画面の部品で、関係のない import の並びが変わっています。",
        "",
        "直し方: 別の PR に分ける。",
      ].join("\n"),
      references: ["src/cart/summary.tsx:3"],
    },
    {
      title: "【中】割引後の小計が5,000円ちょうどのとき、送料がかかる",
      body: [
        "防げた段: 検証",
        "直す所: プロダクトのコード",
        "提案: なし",
        "観点: acceptance",
        "",
        "割引を使って小計が5,000円ちょうどになった人が、無料のはずの送料500円を請求されます。",
        "",
        "`shippingFee` の判定が `subtotal > 5000` になっていて、境界の値を含んでいません。テストは4,999円と5,001円だけを試しています。",
        "",
        "直し方: 判定を `subtotal >= 5000` にし、5,000円ちょうどのテストを足す。",
      ].join("\n"),
      references: ["src/shipping/fee.ts:9"],
    },
  ],
  scope: [
    "マージのコミットの差分を読んだ",
    "`src/shipping/` と `src/cart/` を読んだ",
  ],
  unverified: ["変更後の挙動を動かして確かめてはいない"],
  nextSteps: ["期待値を戻す PR を足す"],
};

/**
 * 「問題なし」の監査の見本のタスク。本物の足す回は、終わっていない監査があるうちは、次を足さないので、見本が、ふつうの調査のタスクの追加元を `audit` にして足す。
 * 題は、サーバーの `mergedAuditText` が付ける題と同じ形である。説明は、見本では読まれないので、短い。
 */
export const AUDIT_CLEAN_ITEM = {
  title: `${AUDIT_TITLE_PREFIX}acme/store-web#31`,
  description: [
    "## 知りたいこと",
    "",
    "ファクトリーが作ってマージされた PR を、後から見直す。",
  ].join("\n"),
} as const;

/**
 * 「問題なし」の監査の見本の報告。結論が「問題なし」で始まり、確信度は高、調査内容は0件で、見た範囲は調べた範囲に書く。
 * サーバーは、この報告を、確認待ちを通さずに完了にする(`isCleanAudit`)。
 */
const AUDIT_CLEAN_REPORT: FixtureReport = {
  overview:
    "マージされた PR の差分を、元のタスクの頼みと照らして読みました。カートの合計の計算と、その単体テストを中心に見ています。",
  conclusion:
    "問題なし。差分は頼みのとおりで、テストも弱められていません。レビューが見送った指摘も、妥当でした。",
  confidence: "high",
  confidenceReason: "差分とテストを読み、テストを動かして確かめた。",
  findings: [],
  scope: [
    "マージのコミットの差分を読んだ",
    "`src/cart/` の単体テストを動かした",
  ],
  unverified: [],
  nextSteps: [],
};

/**
 * ファクトリー側の指摘だけの監査の見本のタスク。見本は、「問題なし」の監査と同じく、ふつうの調査のタスクの追加元を `audit` にして足す。
 * 題は、サーバーの `mergedAuditText` が付ける題と同じ形である。説明は、見本では読まれないので、短い。
 */
export const AUDIT_RECORDED_ITEM = {
  title: `${AUDIT_TITLE_PREFIX}acme/store-web#32`,
  description: [
    "## 知りたいこと",
    "",
    "ファクトリーが作ってマージされた PR を、後から見直す。",
  ].join("\n"),
} as const;

/**
 * ファクトリー側の指摘だけの監査の見本の報告。指摘は1件で、重さは軽微、直す所は「ファクトリーの仕組み」、提案は、本物の監査が挙げた案(#2)と同じ題の「新規」である。
 * 同じ題に寄せるので、案の番号は増えない。
 * サーバーは、この報告を、確認待ちを通さずに完了にする(`isRecordedAudit`)。
 */
const AUDIT_RECORDED_REPORT: FixtureReport = {
  overview:
    "マージされた PR の差分を、元のタスクの頼みと照らして読みました。注文の履歴の並び替えと、その単体テストを中心に見ています。",
  conclusion:
    "指摘あり。頼まれていない整形の変更が、差分に混ざっています。挙動は、頼みのとおりでした。",
  confidence: "high",
  confidenceReason: "差分とテストを読み、テストを動かして確かめた。",
  findings: [
    {
      title: "【軽微】頼まれていない整形の変更が混ざっている",
      body: [
        "防げた段: 実装",
        "直す所: ファクトリーの仕組み",
        "提案: 新規: 頼まれていない整形を、差分から外させる",
        "観点: なし",
        "",
        "注文の履歴の画面の部品で、関係のない import の並びが変わっています。",
        "",
        "直し方: 実装の段で、頼みに関係のない整形を、差分に入れさせない。",
      ].join("\n"),
      references: ["src/orders/history.tsx:2"],
    },
  ],
  scope: [
    "マージのコミットの差分を読んだ",
    "`src/orders/` の単体テストを動かした",
  ],
  unverified: [],
  nextSteps: [],
};

/**
 * タスクの題から、調査の報告を決める。
 *
 * @param title タスクの題。分からなければ null。
 * @returns 見本の題と一致すればその報告。ほかは、短い報告を返す。
 */
export function investigationOutputFor(
  title: string | null,
): InvestigationOutput {
  if (title === AUDIT_CLEAN_ITEM.title) {
    return { kind: "structured", report: AUDIT_CLEAN_REPORT };
  }
  if (title === AUDIT_RECORDED_ITEM.title) {
    return { kind: "structured", report: AUDIT_RECORDED_REPORT };
  }
  if (title?.startsWith(AUDIT_TITLE_PREFIX) === true) {
    return { kind: "structured", report: AUDIT_REPORT };
  }
  switch (title) {
    case INVESTIGATION_ITEMS.cart.title:
      return { kind: "structured", report: CART_REPORT };
    case INVESTIGATION_ITEMS.search.title:
      return { kind: "structured", report: SEARCH_REPORT };
    case INVESTIGATION_ITEMS.long.title:
      return { kind: "structured", report: LONG_REPORT };
    // 報告の答えも、調べたあとの最後の文も、空にする。ファクトリーは、報告を作れず、`no_result` で失敗にする。
    case INVESTIGATION_ITEMS.broken.title:
      return { kind: "plain", text: "" };
    case INVESTIGATION_ITEMS.logging.title:
      return { kind: "plain", text: LOGGING_TEXT };
    default:
      return {
        kind: "structured",
        report: {
          overview: "見本の、調査の概要です。",
          conclusion: "見本の、調査の結論です。",
          confidence: "medium",
          confidenceReason: "見本の、理由です。",
          findings: [],
          scope: [],
          unverified: [],
          nextSteps: [],
        },
      };
  }
}
