/**
 * 止まる見本。偽の claude が、題で見分けて、止まり方を変える項目の題と説明。
 *
 * どれも store-api の項目で、検証(`false`)が通らない。止まり方は、偽の claude の動きで分かれる。
 * - `failed`: 結果を出さずに終わる(`agent_error`)。入力待ちにならず、失敗のまま残る
 * - `awaitingInput`: 全体に波及する大きな変更をコミットしたうえで、最後に長い文を書く。検証が通らないので、問いと一緒に入力待ちになる
 *   - 変えたファイルは42件。既存のテスト23件の書き換えと、新しいファイル19件で、パスの並びが上限を超える
 *   - 最後の文は、終えられなかった実装と、問いと、作業を分ける勧めを書く
 *   - 検証の出力は、ファクトリーが残す4000字を超える長さになる
 *   - 費用は、実行の金額の上限(10米ドル)に近い
 * - `unchangedStop`: 何もコミットせず、すでに解消済みで変更は要らないと結論する。コミットがないので、手つかずのまま入力待ちになり、入力待ちのカードに「変更不要で完了にする」が出る
 * - `checksRepeat`: 問いを書かない。1回目の呼び出しで金額の上限に近い費用を使い、残りの金額が足りず、直しを始めずに入力待ちになる。知らせの帯が、そのことを言う
 * - `closingStop`: `awaitingInput` と同じ止まり方をする。コミットのメッセージに、閉じる語を書く。カードの、人の確認が要る変更に、閉じる Issue の参照が写る
 * - `noChangeDone`: `unchangedStop` と同じ止まり方をする。流し方(`flow.ts`)が、人の操作として変更不要で完了にする。知らせの帯の完了の理由を撮る
 * - `issueUnchangedStop`: `unchangedStop` と同じ止まり方をする、GitHub の Issue から足した項目。カードに「元の Issue も閉じる」が出る。題と説明は、Issue の題と本文になる
 * - `issueNoChangeDone`: `issueUnchangedStop` と同じ止まり方をし、流し方が、元の Issue も閉じて完了にする。知らせの帯の、元の Issue を閉じた文を撮る
 */

/** 見本の項目の題と説明。 */
export const STOP_ITEMS = {
  failed: {
    title: "注文の API で、配送の希望日を受け取れるようにする",
    description: "希望日は、注文の日の3日後から14日後までにする。",
  },
  awaitingInput: {
    title: "注文の API で、割引コードの併用を止める",
    description: "割引コードは、1つの注文に1つまでにする。",
  },
  checksRepeat: {
    title: "注文の API で、注文の履歴を新しい順に並べる",
    description: "注文の日の新しい順に並べる。",
  },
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
 * 変更は要らないと結論する題と、偽の claude が最後に書く文。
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
 * 入力待ちの見本で、偽の claude が最後に書く文。Markdown(見出し、強調、文中のコード、箇条書き)で、実際のエージェントの書き方に近い。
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

/** 入力待ちの見本で、偽の claude が書き換える、既存のテストのファイルの数と、足す新しいファイルの数。 */
const AWAITING_INPUT_REWRITTEN_TESTS = 23;
const AWAITING_INPUT_ADDED_FILES = 15;

// 注文の処理の名前。テストのファイルと、足すファイルの名前に使う。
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

/** 既存のテストのファイルのパス。見本の origin が最初から持ち、偽の claude が書き換える。 */
export function awaitingInputTestPaths(): readonly string[] {
  return ORDER_HANDLERS.slice(0, AWAITING_INPUT_REWRITTEN_TESTS).map(
    (name) => `src/orders/handlers/${name}.small.test.ts`,
  );
}

/**
 * 既存のテストのファイルの、最初の中身。
 *
 * @param path `awaitingInputTestPaths` のパス。
 */
export function awaitingInputTestOriginal(path: string): string {
  return `import { expect, test } from "bun:test";\n\ntest("${path}", () => {\n  expect(handle()).toBe(1);\n});\n`;
}

/**
 * 偽の claude が、見本の項目の変更に足すファイル。既存のテストの行を書き換え、新しいファイルを足す。
 *
 * 書き換えたテストは、既存のテストの行を消すので、人の確認が要る変更として、パスが並ぶ。
 * 検証の出力のファイル(`AWAITING_INPUT_CHECK_OUTPUT_PATH`)も含む。
 *
 * @param title 項目の題。分からなければ null。
 * @returns 足すファイル。見本の項目の題でなければ空。
 */
export function awaitingInputFilesFor(
  title: string | null,
): readonly { readonly path: string; readonly text: string }[] {
  if (title !== STOP_ITEMS.awaitingInput.title) return [];
  const rewritten = awaitingInputTestPaths().map((path) => ({
    path,
    text: `import { expect, test } from "bun:test";\n\ntest("${path}", () => {\n  expect(handle({ combinable: true })).toBe(1);\n});\n`,
  }));
  const added = ORDER_HANDLERS.slice(0, AWAITING_INPUT_ADDED_FILES).map(
    (name) => ({
      path: `src/orders/combinable/${name}.ts`,
      text: `export const ${name.replaceAll("-", "_")} = { combinable: true };\n`,
    }),
  );
  return [
    ...rewritten,
    ...added,
    {
      path: AWAITING_INPUT_CHECK_OUTPUT_PATH,
      text: awaitingInputCheckOutput(),
    },
  ];
}

/**
 * 見本の検証が、通らないときに出す出力を書いたファイルのパス。
 *
 * store-api の検証のコマンドは、このファイルがあれば、中身を出して失敗する。ほかの項目は、何も出さずに失敗する。
 */
export const AWAITING_INPUT_CHECK_OUTPUT_PATH = "ui-check-check-output.txt";

/**
 * 型検査の誤りが並ぶ、検証の出力。400行あり、ファクトリーが残す4000字を超える。
 *
 * ファクトリーが残すのは末尾の4000字だけである(`outputTail`)。
 */
export function awaitingInputCheckOutput(): string {
  const lines: string[] = [];
  for (let index = 0; index < 400; index += 1) {
    const handler = ORDER_HANDLERS[index % ORDER_HANDLERS.length];
    lines.push(
      `src/orders/handlers/${handler}.small.test.ts(${12 + (index % 40)},${5 + (index % 7)}): error TS2741: Property 'combinable' is missing in type '{ id: string; amount: number; }' but required in type 'Discount'.`,
    );
  }
  return `${lines.join("\n")}\n`;
}

/**
 * `awaitingInput` の見本の、呼び出しごとの費用(米ドル)。合計は、実行の金額の上限(10米ドル)に近い。
 * 1回目の直しの後の残り(1.55米ドル)が、直しを始める下限(1.5米ドル)に足りるので、2回目の直しも始まり、直しの上限(2回)に達して止まる。
 */
export const AWAITING_INPUT_COSTS = { implement: 7.5, fix: 0.95 } as const;

/** `checksRepeat` の見本の、呼び出しごとの費用(米ドル)。1回目で、残りが直しを始める下限(1.5米ドル)を下回る。 */
export const CHECKS_REPEAT_COSTS = { implement: 9.4 } as const;

/** `closingStop` の見本で、偽の claude が最後に書く問い。 */
export const CLOSING_STOP_QUESTION = [
  "メモの上限を超えた注文を、**断る**か、**切り詰める**かが、説明だけでは決められませんでした。",
  "",
  "今の変更は、メモを200文字までにする検査だけです。",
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
