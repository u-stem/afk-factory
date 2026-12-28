/**
 * PR 前のレビューの見本の報告と、その指摘を直した結果。
 *
 * 見本のタスク(`STORE_WORK_ITEMS.prePrReviewed`)は、実装のタスクで、PR を作る前に、変更をレビューされ、指摘を直される。
 * 報告は、実害のある点(`must`)が1件、決まりに反する点(`nits`)が1件、提案(`imo`)が1件、質問(`q`)が1件、確かめていないことが1件ある。
 * 直した結果は、直した指摘が2件、直さないと決めた指摘が1件、答えた質問が1件である。
 * 指摘は、報告と同じく、印の順(`must`、`nits`、`imo`、`q`)に並べる。
 *
 * もう1つの見本のタスク(`STORE_WORK_ITEMS.prePrNotFixed`)は、直そうとして、検証が通らなかったために、直しを残さなかった形である。
 * 直せなかった指摘(`must`)が1件と、直さないと決めた指摘が1件、答えた質問が1件ある。
 *
 * 中身は、画面で指摘をどう出すかを見せるための見本で、実際のレビューに近い、信じられる日本語にしてある。
 */

/** 見本のタスクの題。 */
export const PRE_PR_REVIEWED_TITLE =
  "商品の一覧を、価格の順に並べ替えられるようにする";

/** 直しを残さなかった見本のタスクの題。 */
export const PRE_PR_NOT_FIXED_TITLE =
  "注文の確認の画面に、配送先の電話番号を出す";

// 形は src/server/infrastructure/review-report.ts の入力と同じ。方式と先頭のコミットは、ファクトリーが足す。
const PRE_REVIEW_OUTPUT = {
  summary:
    "価格のない商品が安い順の先頭に並ぶので、このままではマージできない。",
  findings: [
    {
      path: "src/search/sort-products.ts",
      line: 18,
      label: "must",
      depth: "guessed",
      title: "価格のない商品が、先頭に並んでしまう",
      body: "価格が `null` の商品は、数の比べ方で `0` として扱われ、安い順の先頭に並ぶ。\n\n- 価格のない商品は、並びの最後に置く\n- 同じ価格の商品は、名前の順に並べて、並びが毎回同じになるようにする",
      checked: [],
    },
    {
      path: null,
      line: null,
      label: "nits",
      depth: null,
      title: "並べ替えの選択肢の名前が、一覧の見出しとそろっていない",
      body: "選択肢は「安い順」と「高い順」だが、見出しは「価格」と書かれている。画面の決まり「同じものは同じ名前で呼ぶ」に反する。見出しを「価格（安い順）」のように、選んだ順が分かる名前にする。",
      checked: [],
    },
    {
      path: "src/search/sort-products.ts",
      line: 42,
      label: "imo",
      depth: null,
      title: "並べ替えの結果を、描くたびに作り直している",
      body: "商品の一覧が変わらなくても、描くたびに並べ直している。結果を覚えておくと、無駄な計算を省ける。",
      checked: [],
    },
    {
      path: "src/search/url-state.ts",
      line: 9,
      label: "q",
      depth: null,
      title: "選んだ順を、アドレスに残すとき、ほかの条件と混ざらないか",
      body: "アドレスの `sort` に、選んだ順を書いている。絞り込みの条件も、同じ書き方で書かれていると、読み違えることはないか。",
      checked: [],
    },
  ],
  unverified: [
    "価格の単位が商品ごとに違う場合(円とドル)に、正しく並ぶか(その商品の見本がなく未確認)",
  ],
  checked: ["**テストの改変**: 既存のテストの期待値は、変わっていない"],
} as const;

// 報告の指摘と同じ並びで答える。報告の指摘は、印の順(`must`、`nits`、`imo`、`q`)に並ぶ。
const PRE_REVIEW_FIXED_ANSWERS = [
  {
    status: "fixed",
    reply:
      "価格のない商品を、並びの最後に置くようにした。同じ価格は、名前の順に並べる。テストも足した。",
  },
  {
    status: "fixed",
    reply: "見出しを「価格（安い順）」のように、選んだ順が分かる名前にした。",
  },
  {
    status: "declined",
    reply:
      "一覧は数十件までで、並べ直しは遅くならない。測ってから決めるほうがよいので、この変更では直さない。",
  },
  {
    status: "answered",
    reply:
      "絞り込みの条件は、別の名前（`filter`）で持つので、混ざらない。テストで確かめた。",
  },
] as const;

const PRE_REVIEW_NOT_FIXED_OUTPUT = {
  summary: "電話番号が空のとき、画面が崩れるので、このままではマージできない。",
  findings: [
    {
      path: "src/checkout/summary.tsx",
      line: 31,
      label: "must",
      depth: "traced",
      title: "電話番号が空のとき、「未入力」と書かれずに、空の行が出る",
      body: "配送先の電話番号は任意の欄である。空のときに、見出しだけが残り、読む人が入力漏れと取り違える。\n\n- 空のときは、「未入力」と書く",
      checked: [],
    },
    {
      path: "src/checkout/phone.ts",
      line: 19,
      label: "must",
      depth: "guessed",
      title: "古い注文では、電話番号を読めずに、画面が開かないかもしれない",
      body: "電話番号の欄を足す前の注文に、欄がない場合の扱いが書かれていない。\n\n確かめていないこと: 古い注文が、読むときに空の値で補われるか",
      checked: [],
    },
    {
      path: "src/checkout/summary.tsx",
      line: 12,
      label: "imo",
      depth: null,
      title: "電話番号の書式を整える関数を、ほかの画面と共通にしたい",
      body: "同じ書式の整え方が、請求先の画面にもある。共通の関数にすると、直す場所が1つになる。",
      checked: [],
    },
    {
      path: "src/checkout/phone.ts",
      line: 4,
      label: "q",
      depth: null,
      title: "国番号がない番号は、国内の番号として扱うのか",
      body: "番号の先頭に `+` がない場合の扱いが、どこにも書かれていない。",
      checked: [],
    },
  ],
  unverified: [],
  checked: [],
} as const;

const PRE_REVIEW_NOT_FIXED_ANSWERS = [
  {
    status: "fixed",
    reply: "空のときは、「未入力」と書くようにした。",
  },
  {
    status: "unconfirmed",
    reply:
      "古い注文の見本がなく、読み込む道筋も、保存先の設定によって変わるため、起きるかを決められなかった。",
  },
  {
    status: "declined",
    reply:
      "請求先の画面は、別の作業で書き直す予定である。共通にするのは、そのときにまとめて行う。",
  },
  {
    status: "answered",
    reply: "国番号がない番号は、国内の番号として扱う。画面の説明にも書いた。",
  },
] as const;

/**
 * PR 前のレビューの報告の見本。
 *
 * @returns 実害のある点が1件、決まりに反する点が1件、提案が1件、質問が1件、確かめていないことが1件の報告。
 */
export function preReviewOutput() {
  return PRE_REVIEW_OUTPUT;
}

/**
 * 見本の報告の指摘に、エージェントが答えた扱い。直した指摘が2件、直さないと決めた指摘が1件、答えた質問が1件。
 *
 * @returns 指摘の並びと同じ順の、扱いと理由。
 */
export function preReviewFixAnswers() {
  return PRE_REVIEW_FIXED_ANSWERS;
}

/**
 * 直しを残さなかった見本の報告。
 *
 * @returns 実害のある点が1件、提案が1件、質問が1件の報告。
 */
export function preReviewNotFixedOutput() {
  return PRE_REVIEW_NOT_FIXED_OUTPUT;
}

/**
 * 直しを残さなかった見本の報告の指摘に、エージェントが答えた扱い。
 *
 * 直したと答えた指摘(`must`)は、検証が通らず、コミットを残さなかったので、直せなかった扱いになる。
 *
 * @returns 指摘の並びと同じ順の、扱いと理由。
 */
export function preReviewNotFixedAnswers() {
  return PRE_REVIEW_NOT_FIXED_ANSWERS;
}
