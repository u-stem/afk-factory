/**
 * 止まる見本。偽の claude が、題で見分けて、止まり方を変える項目の題と説明。
 *
 * どれも store-api の項目で、検証(`false`)が通らない。止まり方は、偽の claude の動きで分かれる。
 * - `failed`: 結果を出さずに終わる(`agent_error`)。入力待ちにならず、失敗のまま残る
 * - `awaitingInput`: コミットしたうえで、最後に問いを書く。検証が通らないので、問いと一緒に入力待ちになる
 * - `unchangedStop`: 何もコミットせず、すでに解消済みで変更は要らないと結論する。コミットがないので、手つかずのまま入力待ちになり、入力待ちのカードに「変更不要で完了にする」が出る
 * - `closingStop`: `awaitingInput` と同じ止まり方をする。コミットのメッセージに、閉じる語を書く。カードの、人の確認が要る変更に、閉じる Issue の参照が写る。文書に残す画像を持たない
 * - `noChangeDone`: `unchangedStop` と同じ止まり方をする。流し方(`flow.ts`)が、人の操作として変更不要で完了にする。知らせの帯の完了の理由を撮る
 * - `issueUnchangedStop`: `unchangedStop` と同じ止まり方をする、GitHub の Issue から足した項目。カードに「元の Issue も閉じる」が出る。題と説明は、Issue の題と本文になる
 * - `issueNoChangeDone`: `issueUnchangedStop` と同じ止まり方をし、流し方が、元の Issue も閉じて完了にする。知らせの帯の、元の Issue を閉じた文を撮る
 */

/** 見本の項目の題と説明。 */
export const STOP_ITEMS = {
  failed: {
    title: "注文の API で、配送の希望日を受け取れるようにする",
    description: "希望日は、注文の日の 3 日後から 14 日後までにする。",
  },
  awaitingInput: {
    title: "注文の API で、割引コードの併用を止める",
    description: "割引コードは、1つの注文に1つまでにする。",
  },
  closingStop: {
    title: "注文の API で、注文のメモを 200 文字までにする",
    description: "メモが長いと、配送の伝票の欄に収まらない。",
  },
  unchangedStop: {
    title: "注文の API で、送料の端数を切り捨てにする",
    description: "送料は、1 円未満を切り捨てる。",
  },
  noChangeDone: {
    title: "注文の API で、割引の合計が負の値になる誤りを直す",
    description: "割引の合計は、0 円を下回らないようにする。",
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
 * 変更は要らないと結論する題と、偽の claude が最後に書く文。
 *
 * 実際のエージェントは、すでに解消済みであることを確かめ、根拠を添えて結論を書く。Markdown(強調、文中のコード、箇条書き)で書く。
 */
export const NO_CHANGE_CONCLUSIONS: Readonly<Record<string, string>> = {
  [STOP_ITEMS.unchangedStop.title]: [
    "確かめたところ、**すでに解消済み**でした。",
    "",
    "- `shippingFee` は、`Math.floor` で 1 円未満を切り捨てている",
    "- 同じ内容のテストも、すでにある",
    "",
    "そのため、変更は要りません。",
  ].join("\n"),
  [STOP_ITEMS.noChangeDone.title]: [
    "確かめたところ、**すでに解消済み**でした。",
    "",
    "- `discountTotal` は、`Math.max(0, …)` で 0 円を下回らないようにしている",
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

/** 入力待ちの見本で、偽の claude が最後に書く問い。Markdown(強調、文中のコード、箇条書き)で、実際のエージェントの書き方に近い。 */
export const AWAITING_INPUT_QUESTION = [
  "割引コードの併用を止める**範囲**が、説明だけでは決められませんでした。",
  "",
  "今の変更は、次のとおりです。",
  "",
  "- 割引コード同士の併用は、`stackable` が false の割引で止めている",
  "- クーポンとポイントの併用は、まだ止めていない",
  "",
  "クーポンとポイントの併用も、止める対象にしますか。",
].join("\n");

/** `closingStop` の見本で、偽の claude が最後に書く問い。 */
export const CLOSING_STOP_QUESTION = [
  "メモの上限を超えた注文を、**断る**か、**切り詰める**かが、説明だけでは決められませんでした。",
  "",
  "今の変更は、メモを 200 文字までにする検査だけです。",
  "",
  "超えた注文は、断る形でよいですか。",
].join("\n");

/**
 * `closingStop` の見本で、偽の claude が、コミットのメッセージの本文に書く、閉じる語の段落。
 *
 * 実際のエージェントが、うっかり書く形である。カードの、人の確認が要る変更に、閉じる Issue の参照が写る。
 * 参照の1つは、同じリポジトリの Issue、もう1つは、ほかのリポジトリの Issue。
 */
export const CLOSING_STOP_COMMIT_CLOSING = "Fixes #31\nCloses acme/store-web#8";
