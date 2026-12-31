/**
 * 止まったタスクの見本の、題と説明と、止まったときの文。
 *
 * どれも store-api のタスクで、検証(`false`)が通らない。止まり方は、タスクごとに分かれる。
 * - `failed`: 結果を出さずに終わる(`agent_error`)。入力待ちにならず、失敗のまま残る
 * - `awaitingInput`: 全体に波及する大きな変更をコミットしたうえで、最後に長い文を書く。検証が通らないので、問いと一緒に入力待ちになる
 *   - 変えたファイルは42件。既存のテスト23件の書き換えと、新しいファイル19件で、パスの並びが上限を超える
 *   - 最後の文は、終えられなかった実装と、問いと、作業を分ける勧めを書く
 *   - 検証の出力は、ファクトリーが残す4000字を超える長さになる
 *   - 費用は、実行の金額の上限(10米ドル)に近い
 * - `unchangedStop`: 何もコミットせず、すでに解消済みで変更は要らないと結論する。コミットがないので、手つかずのまま入力待ちになり、入力待ちのカードに「変更不要で完了にする」が出る
 * - `checksRepeat`: 問いを書かない。1回目の呼び出しで金額の上限に近い費用を使い、残りの金額が足りず、直しを始めずに入力待ちになる。知らせの帯が、そのことを言う(e2e が使うタスクと同じである。`tools/fakes/stop-fixtures.ts`)
 * - `closingStop`: `awaitingInput` と同じ止まり方をする。コミットのメッセージに、閉じる語を書く。カードの、注意が必要な変更に、閉じる Issue の参照が写る
 * - `noChangeDone`: `unchangedStop` と同じ止まり方をする。見本が、人の操作として変更不要で完了にした形で足す。知らせの帯に、完了の理由が出る
 * - `issueUnchangedStop`: `unchangedStop` と同じ止まり方をする、GitHub の Issue から足したタスク。カードに「元の Issue も閉じる」が出る。題と説明は、Issue の題と本文になる
 * - `issueNoChangeDone`: `issueUnchangedStop` と同じ止まり方をし、見本が、元の Issue も閉じて完了にした形で足す。知らせの帯に、元の Issue を閉じた文が出る
 */

import { CHECKS_REPEAT } from "@tools/fakes/stop-fixtures";

import type { InputBrief } from "@/server/domain/input-brief";

/** 見本のタスクの題と説明。 */
export const STOP_ITEMS = {
  failed: {
    title: "注文の API で、配送の希望日を受け取れるようにする",
    description: "希望日は、注文の日の3日後から14日後までにする。",
  },
  awaitingInput: {
    title: "注文の API で、割引コードの併用を止める",
    description: "割引コードは、1つの注文に1つまでにする。",
  },
  checksRepeat: CHECKS_REPEAT,
  closingStop: {
    title: "注文の API で、注文のメモを200文字までにする",
    description: "メモが長いと、配送の伝票の欄に収まらない。",
  },
  unchangedStop: {
    title: "注文の API で、送料の端数を切り捨てにする",
    description: "送料は、1円未満を切り捨てる。",
  },
  noChangeDone: {
    title: "注文の API で、割引の合計が負の値になる誤りを直す",
    description: "割引の合計は、0円を下回らないようにする。",
  },
  issueUnchangedStop: {
    title: "注文の API で、取り消した注文を一覧に出さない",
    description:
      "取り消した注文が、注文の一覧に残る。取り消しの印を見て、除く。",
  },
  issueNoChangeDone: {
    title: "注文の API で、空のカートの注文を断る",
    description: "商品が1つもない注文は、受け付けずに断る。",
  },
} as const;

/**
 * 変更は要らないと結論する題と、最後の文。
 *
 * 実際のエージェントは、すでに解消済みであることを確かめ、根拠を添えて結論を書く。Markdown(強調、文中のコード、箇条書き)で書く。
 */
export const NO_CHANGE_CONCLUSIONS: Readonly<Record<string, string>> = {
  [STOP_ITEMS.unchangedStop.title]: [
    "確かめたところ、**すでに解消済み**でした。",
    "",
    "- `shippingFee` は、`Math.floor` で1円未満を切り捨てている",
    "- 同じ内容のテストも、すでにある",
    "",
    "そのため、変更は要りません。",
  ].join("\n"),
  [STOP_ITEMS.noChangeDone.title]: [
    "確かめたところ、**すでに解消済み**でした。",
    "",
    "- `discountTotal` は、`Math.max(0, …)` で0円を下回らないようにしている",
    "",
    "そのため、変更は要りません。",
  ].join("\n"),
  [STOP_ITEMS.issueUnchangedStop.title]: [
    "確かめたところ、**すでに解消済み**でした。",
    "",
    "- `listOrders` は、`canceledAt` のある注文を除いている",
    "- 同じ内容のテストも、すでにある",
    "",
    "そのため、変更は要りません。",
  ].join("\n"),
  [STOP_ITEMS.issueNoChangeDone.title]: [
    "確かめたところ、**すでに解消済み**でした。",
    "",
    "- `createOrder` は、商品が空なら `EmptyCartError` で断っている",
    "",
    "そのため、変更は要りません。",
  ].join("\n"),
};

/**
 * 入力待ちの見本の、最後の文。Markdown(見出し、強調、文中のコード、箇条書き)で、実際のエージェントの書き方に近い。
 *
 * 長い報告の末尾に、終えられなかった部分、問い、作業を分ける勧めが並ぶ。
 */
export const AWAITING_INPUT_QUESTION = [
  "## 実装の状況",
  "",
  "割引コードの併用を止める変更は、**終えられていません**。",
  "",
  "割引の型に、必須の欄 `combinable` を足したところ、注文の API の全体で型検査が通らなくなりました。",
  "",
  "### 済んだこと",
  "",
  "- 割引の型に `combinable` を足した",
  "- 注文の確定の処理が、`combinable` が false の割引を2つ以上受け取ると断るようにした",
  "- 割引の port に、併用できる割引を数えるメソッドを2つ足した",
  "- 固定のデータと呼び出しを、新しい欄に合わせて直した(23のテストのファイル)",
  "",
  "### 終えられていないこと",
  "",
  "- 型検査には、まだ50件ほどの誤りが残っている",
  "- 手書きの偽物の割引の置き場が、新しいメソッドを持たない",
  "- 併用を断ったときの、注文の画面の文は、まだ足していない",
  "",
  "### 決めてほしいこと",
  "",
  "クーポンとポイントの併用も、止める対象にしますか。",
  "説明の「割引コード」は、クーポンとポイントを含むかが、読み取れませんでした。",
  "含むなら、割引の型の `combinable` を、割引の種類ごとに持たせ直す必要があります。",
  "",
  "### 作業の分け方の提案",
  "",
  "この変更は、1つの作業にしては大きすぎます。次の3つに分けると、確かめながら進められます。",
  "",
  "1. 割引の型に、任意の欄 `combinable` を足す。型検査とテストは通したままにする",
  "2. 注文の確定の処理に、併用を断る検査を足す",
  "3. `combinable` を必須の欄にして、固定のデータと呼び出しを直す",
  "",
  "分ける場合は、先に1を進めて、PR にしてください。",
].join("\n");

/** 入力待ちの見本で書き換えた、既存のテストのファイルの数。 */
const AWAITING_INPUT_REWRITTEN_TESTS = 23;

// 注文の処理の名前。テストのファイルの名前に使う。
const ORDER_HANDLERS = [
  "create-order",
  "cancel-order",
  "update-order",
  "list-orders",
  "find-order",
  "confirm-order",
  "apply-discount",
  "remove-discount",
  "stack-discounts",
  "validate-coupon",
  "redeem-points",
  "refund-order",
  "split-shipment",
  "merge-shipments",
  "calculate-tax",
  "calculate-shipping",
  "round-total",
  "format-receipt",
  "export-orders",
  "import-orders",
  "archive-order",
  "reopen-order",
  "notify-buyer",
  "audit-order",
] as const;

/** 書き換えた、既存のテストのファイルのパス。 */
export function awaitingInputTestPaths(): readonly string[] {
  return ORDER_HANDLERS.slice(0, AWAITING_INPUT_REWRITTEN_TESTS).map(
    (name) => `src/orders/handlers/${name}.small.test.ts`,
  );
}

/**
 * 見本の検証が、通らないときに出す出力を書いたファイルのパス。入力待ちの見本の変更に含まれる。
 */
export const AWAITING_INPUT_CHECK_OUTPUT_PATH = "fake-check-output.txt";

/**
 * `awaitingInput` の見本の、呼び出しごとの費用(米ドル)。合計は、実行の金額の上限(10米ドル)に近い。
 * 1回目の直しの後の残り(1.55米ドル)が、直しを始める下限(1.5米ドル)に足りるので、2回目の直しも始まり、直しの上限(2回)に達して止まる。
 */
export const AWAITING_INPUT_COSTS = { implement: 7.5, fix: 0.95 } as const;

/** `closingStop` の見本の、最後の問い。 */
export const CLOSING_STOP_QUESTION = [
  "メモの上限を超えた注文を、**断る**か、**切り詰める**かが、説明だけでは決められませんでした。",
  "",
  "今の変更は、メモを200文字までにする検査だけです。",
  "",
  "超えた注文は、断る形でよいですか。",
].join("\n");

/**
 * `closingStop` の見本の、コミットのメッセージの本文に書かれた、閉じる語の段落。
 *
 * 実際のエージェントが、うっかり書く形である。カードの、注意が必要な変更に、閉じる Issue の参照が写る。
 * 参照の1つは、同じリポジトリの Issue、もう1つは、ほかのリポジトリの Issue。
 */
export const CLOSING_STOP_COMMIT_CLOSING = "Fixes #31\nCloses acme/store-web#8";

/** `awaitingInput` の最後の文の要点。決めることを2つ持ち、1つには勧めがない。 */
export const AWAITING_INPUT_BRIEF: InputBrief = {
  kind: "decide",
  headline:
    "併用を止める変更は途中で、止める範囲を決めてもらう必要があります。",
  facts: [
    "割引コードどうしの併用は、断るようにした",
    "型の検査に、まだ50件ほどの誤りが残っている",
    "併用を断ったときの画面の文は、まだない",
  ],
  questions: [
    {
      text: "クーポンとポイントの併用も、止めますか？",
      options: ["止める", "割引コードだけを止める"],
      recommended: null,
      reason:
        "説明の「割引コード」が、クーポンとポイントを含むかが分からないため。",
    },
    {
      text: "残りの作業を、3つに分けて進めますか？",
      options: ["分けて進める", "このまま1つで進める"],
      recommended: 1,
      reason: "1つの作業にしては大きく、分けると確かめながら進められるため。",
    },
  ],
};

/** `unchangedStop` の最後の文の要点。変えることがないので、決めることもない。 */
export const UNCHANGED_BRIEF: InputBrief = {
  kind: "settled",
  headline:
    "送料の端数は、すでに切り捨てになっていたため、何も変えていません。",
  facts: ["同じ内容のテストも、すでにある"],
  questions: [],
};
