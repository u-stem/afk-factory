/**
 * 調査の見本。偽の claude が、調査の項目に返す報告の中身と、その項目の題と説明。
 *
 * 偽の claude は、項目の題で、返す報告を選ぶ(`investigationOutputFor`)。見本の項目(`seed.ts`)は、ここの題と説明を使う。
 * 画面で報告をどう組むかを撮るための見本なので、中身は、実際の調査に近い、信じられる日本語にしてある。
 * - `cart`: 決まった形の報告。結論は 2 文、根拠は 3 件(囲みコード、箇条書き、文の中のコード)、参照は 2〜3 件ずつ、確かめていないことは 2 件、次の一手は 2 件
 * - `logging`: 決まった形で書けなかった報告。結論の欄にある平文だけを、本文として出す
 * - `search`: 決まった形の報告で、確かめていないことを持たない。項目のない節を出さない形を撮る
 */

/** 見本の項目の題と説明。 */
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
  search: {
    title: "商品の検索が、遅くなる原因を調べる",
    description: [
      "## 知りたいこと",
      "",
      "商品の名前で検索すると、1 秒以上かかることがある。",
      "遅い理由を知りたい。",
      "",
      "## 背景",
      "",
      "商品が 8 万件を超えたころから、遅くなった。",
    ].join("\n"),
  },
} as const;

/** 調査報告の、見本の中身。形は `src/server/domain/investigation.ts` の `InvestigationReportDraft` と同じ。 */
type FixtureReport = {
  readonly conclusion: string;
  readonly findings: readonly {
    readonly title: string;
    readonly body: string;
    readonly references: readonly string[];
  }[];
  readonly unverified: readonly string[];
  readonly nextSteps: readonly string[];
};

const CART_REPORT: FixtureReport = {
  conclusion:
    "合計がずれるのは、カートの画面と注文の確定が、別々の関数で送料を決めているためです。送料無料の判定に使う小計が、画面は割引の前、確定は割引の後なので、割引で 5,000 円を割る注文でだけ、送料の分だけずれます。",
  findings: [
    {
      title: "合計の計算が、2 か所に分かれている",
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
        "送料は、小計が 5,000 円以上で無料になります。割引で 5,000 円を割る注文では、確定の合計にだけ、送料(550 円)が足されます。",
      ].join("\n"),
      references: [
        "src/cart/total.ts:47",
        "src/orders/finalize.ts:131",
        "src/shipping/fee.ts:14",
      ],
    },
    {
      title: "割引つきの注文を、2 つの合計で比べるテストがない",
      body: "`total.test.ts` と `finalize.test.ts` は、割引のない注文だけを確かめています。同じ注文を、画面側と確定側の両方で計算して比べるテストは、見つかりませんでした。",
      references: [
        "src/cart/total.test.ts:15",
        "src/orders/finalize.test.ts:60",
      ],
    },
  ],
  unverified: [
    "本番の注文データで、実際に何件がずれているかは、確かめていません。",
    "クーポンを併用した注文で、ほかのずれ方がないかは、確かめていません。",
  ],
  nextSteps: [
    "送料の判定に渡す小計を、`shippingFee()` の呼び出しの前に 1 か所で決め、画面と確定で同じ値を渡す",
    "割引で 5,000 円を割る注文で、画面と確定の合計を比べるテストを足す",
  ],
};

const SEARCH_REPORT: FixtureReport = {
  conclusion:
    "商品名の部分一致が、インデックスを使えない形になっていることが原因です。検索のたびに、商品の全件を読んでいます。",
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
      body: "商品は 8 万件あり、1 回の検索で全件を読んでいます。件数が少ないころは、気づきにくい作りです。",
      references: ["src/search/query.ts:27", "db/schema.sql:112"],
    },
  ],
  unverified: [],
  nextSteps: ["全文検索のインデックスを足すか、前方一致に絞る"],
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
  "形式をそろえるなら、`worker` にも `pino` を使うのが近道です。",
  "ただし、`worker` のログを読む運用の道具が、今の文字列の形に頼っているかは、確かめていません。",
  "",
  "次にやるなら、`src/worker/log.ts` を `pino` に替える小さな変更から始めるのがよいと思います。",
].join("\n");

/**
 * 偽の claude が、調査の報告を頼まれたときに返すもの。
 *
 * - `structured`: 決まった形の報告。返す項目は、本物の claude の `structured_output` と同じ
 * - `plain`: 決まった形の報告を返さず、平文だけを返す。ファクトリーは、その平文を結論の欄に入れた報告にする
 */
export type InvestigationOutput =
  | { readonly kind: "structured"; readonly report: FixtureReport }
  | { readonly kind: "plain"; readonly text: string };

/**
 * 項目の題から、偽の claude が返す調査の報告を決める。
 *
 * @param title 作業項目の題。分からなければ null。
 * @returns 見本の題と一致すればその報告。ほかは、短い報告を返す。
 */
export function investigationOutputFor(
  title: string | null,
): InvestigationOutput {
  switch (title) {
    case INVESTIGATION_ITEMS.cart.title:
      return { kind: "structured", report: CART_REPORT };
    case INVESTIGATION_ITEMS.search.title:
      return { kind: "structured", report: SEARCH_REPORT };
    case INVESTIGATION_ITEMS.logging.title:
      return { kind: "plain", text: LOGGING_TEXT };
    default:
      return {
        kind: "structured",
        report: {
          conclusion: "ui-check の偽の claude が書いた、調査の結論です。",
          findings: [],
          unverified: [],
          nextSteps: [],
        },
      };
  }
}
