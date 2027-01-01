/**
 * 要件と設計の見本。
 *
 * 見本のタスク(`STORE_WORK_ITEMS.designFirst`)は、設計から始めるパターンの実装のタスクで、実装の前に、設計を書かされる。
 * 設計は、要約、方針(Markdown とコードの囲み)、変える見込みのファイル、決まっていない点を持つ。
 * 中身は、画面で設計をどう出すかを見せるための見本で、実際の設計に近い、信じられる日本語にしてある。
 *
 * 要件の見本のタスク(`STORE_WORK_ITEMS.prePrReviewed`、`requirementsGate`)は、要件から始めるパターンの実装のタスクである。
 * 要件は、要約、やらないこと、決まっていない点、受け入れ条件、守る条件を持つ。
 */

/**
 * 要件の確認を待つ見本のタスク(`STORE_WORK_ITEMS.requirementsGate`)の題。
 * このタスクの要件は、人が承認しないまま、タスクが終わるまで、要件の確認の節に出る。
 */
export const REQUIREMENTS_GATE_TITLE =
  "注文の確認メールに、配達の予定日を載せる";

// 形は src/server/infrastructure/requirements-format.ts の入力と同じ。
// タスクの題ごとに持つ。要件が、タスクの題と説明に合うようにするため。
const PRICE_SORT_OUTPUT = {
  summary:
    "商品の一覧で、価格の安い順と高い順を選べるようにする。選んだ順は、アドレスに残す。",
  acceptanceCriteria: [
    "並べ替えの欄で「安い順」を選ぶと、一覧が価格の安い商品から並ぶ",
    "並べ替えの欄で「高い順」を選ぶと、一覧が価格の高い商品から並ぶ",
    "選んだ順は、アドレスに残り、ページを読み直しても同じ並びになる",
    "価格が同じ商品は、今の並びの順を保つ",
  ],
  constraints: ["商品が1万件あっても、一覧は今と同じ1秒以内に出る"],
  outOfScope: ["価格以外の項目での並べ替え", "並べ替えの欄の見た目の作り直し"],
  openQuestions: [
    "セール中の商品は、セール後の価格で並べるか(セール後の価格を勧める)。",
  ],
} as const;

const DELIVERY_DATE_OUTPUT = {
  summary:
    "注文の確認メールに、配達の予定日を載せる。予定日は、注文を確定した時点のものにする。",
  acceptanceCriteria: [
    "注文を確定すると届く確認メールに、配達の予定日が日付で書かれている",
    "予定日は、注文を確定した時点で決まった日で、メールを開いた日によって変わらない",
    "予定日が決まらない注文のメールには、「お届け日は、決まり次第お知らせします」と書かれている",
    "予定日を書く行は、メールの本文の、注文の内容の次にある",
  ],
  constraints: [
    "メールの件名は、配送業者が振り分けに使っているので変えない",
    "メールに、お客さんの住所を書かない",
  ],
  outOfScope: [
    "予定日が変わっても、メールは送り直さない(変わった日は、注文のページで見られるため)。",
    "配送業者の追跡番号は載せない(番号は、発送した後に決まるため)。",
  ],
  openQuestions: [
    "予定日は、配達の時間帯まで書くか(日付だけにすることを勧める。時間帯は、発送するまで決まらないため)。",
    "予定日を問い合わせる配送業者との契約は、どの店の名義で結ぶか(勧めなし。契約は、店の人だけが決められるため)。",
  ],
} as const;

// 要件と設計の両方を書くタスク(`DESIGN_GATE_TITLE`)の要件。設計を書くセッションが、人の承認した要件として読む。
const ORDER_COUNT_OUTPUT = {
  summary: "注文の件数を、期間を決めて数えて、画面で見られるようにする。",
  acceptanceCriteria: [
    "期間を「30日」「90日」「1年」から選ぶと、その期間に確定した注文の件数が出る",
    "件数は、取り消した注文を含まない",
    "期間を選び直すと、件数がすぐに替わる",
  ],
  constraints: ["集計の間も、注文の受け付けを止めない"],
  outOfScope: ["注文の金額の合計", "期間を自由な日付で決めること"],
  openQuestions: [
    "期間の終わりは、今日の終わりか、今この時点か(今日の終わりを勧める)。",
  ],
} as const;

/**
 * 要件の見本。
 *
 * @param title タスクの題。要件の確認を待つタスク(`REQUIREMENTS_GATE_TITLE`)と、要件と設計の両方を書くタスク(`DESIGN_GATE_TITLE`)は、その題に合う要件を返す。ほかの題は、価格の並べ替えの要件を返す。
 * @returns 要約、やらないこと、決まっていない点、受け入れ条件、守る条件の要件。
 */
export function requirementsOutput(title?: string | null) {
  switch (title) {
    case REQUIREMENTS_GATE_TITLE:
      return DELIVERY_DATE_OUTPUT;
    case DESIGN_GATE_TITLE:
      return ORDER_COUNT_OUTPUT;
    default:
      return PRICE_SORT_OUTPUT;
  }
}

/** 見本のタスクの題。 */
export const DESIGN_FIRST_TITLE = "注文の履歴を、CSV で書き出せるようにする";

/**
 * 設計の確認を待つ見本のタスク(`STORE_WORK_ITEMS.designGate`)の題。
 * このタスクは、要件と設計の両方を書くパターンで、要件を承認した後に、設計を書いて、設計の門で止まる。
 * 設計は、人が承認しないまま、タスクが終わるまで、設計の確認の節に出る。
 */
export const DESIGN_GATE_TITLE =
  "注文の件数を、期間ごとに数えて見られるようにする";

/**
 * 設計をやり直した見本のタスク(`STORE_WORK_ITEMS.designRedone`)の題。
 * このタスクは、最初の設計を、人が注文を添えて書き直させ、書き直した設計が、設計の確認の節に出る。
 */
export const DESIGN_REDONE_TITLE =
  "注文の履歴を、お客さんの名前で絞り込めるようにする";

/** 見本のタスクに、人が添える注文。画面の回に、人が書いた文として出る。 */
export const DESIGN_REDO_NOTE =
  "名前の絞り込みは、画面の側だけで足したい。サーバーの入口は変えないでほしい。\n一覧の読み込みは、今のままにする。";

// 形は src/server/infrastructure/design-format.ts の入力と同じ。
const DESIGN_OUTPUT = {
  summary:
    "注文の履歴の画面に、期間を決めて CSV を書き出すボタンを足す。書き出しはサーバーで行い、画面は、できたファイルを受け取る。",
  approach: [
    "書き出しは、サーバーの新しい入口と、その結果を受け取る画面の部品に分ける。",
    "",
    "- 入口: `GET /api/orders/export` が、期間を受け取り、行ごとに書き出して返す",
    "- 画面: 履歴の見出しの右に「CSV で書き出す」を置き、押すと入口を呼んで、ファイルを保存させる",
    "- 列は、注文の番号、日時、合計、状態の4つにする",
    "",
    "```mermaid",
    "sequenceDiagram",
    "  participant P as 履歴の画面",
    "  participant S as サーバー",
    "  participant D as 注文の表",
    "  P->>S: 期間を渡して書き出しを頼む",
    "  S->>D: 期間の注文を少しずつ読む",
    "  D-->>S: 注文",
    "  S-->>P: CSV を行ごとに返す",
    "```",
    "",
    "金額と日時の書き方は、既にある `formatMoney()` と `formatDate()` を使い、新しい書式は作らない。",
    "",
    "```ts",
    "// 1件を1行にする。コンマと改行を含む値は、引用符で囲む。",
    "const row = [order.number, formatDate(order.at), formatMoney(order.total), order.state];",
    "```",
    "",
    "できるファイルは、次の形になる。",
    "",
    "```",
    "番号,日時,合計,状態",
    '1024,2026-12-20 10:15,"¥3,200",確定',
    '1025,2026-12-20 11:40,"¥980",取り消し',
    "```",
  ].join("\n"),
  impact: [
    "- 履歴の画面を開くだけの動きは、変わらない",
    "- `formatMoney()` は、領収書のメールも使う。書式は変えず、呼ぶだけにする",
    "- 取り消した注文も、一覧と同じく書き出す。状態の列で見分けられる",
  ].join("\n"),
  sections: [
    {
      kind: "screen",
      text: "書き出している間は、ボタンに「書き出し中」と出し、もう一度押せないようにする。0件の期間でも、見出しの行だけのファイルを渡す。",
    },
    {
      kind: "interface",
      text: "期間は、店の時刻の日付で受け取る。終わりの日も含める。形が違う日付には、400 を返す。",
    },
    {
      kind: "security",
      text: [
        "入口は、履歴の画面と同じ確かめを通し、自分の店の注文だけを返す。",
        "",
        "`=` や `+` で始まる名前は、表計算ソフトが式として動かすので、先頭に `'` を足す。",
      ].join("\n"),
    },
    {
      kind: "test",
      text: "行の書き方(引用符、式になる名前、空の期間)を、純粋な関数として確かめる。入口は、1件の期間と、ほかの店の注文が混ざらないことを確かめる。",
    },
  ],
  notApplicable: ["data", "flow", "migration", "operation"],
  files: [
    "src/orders/export-csv.ts",
    "src/orders/export-csv.test.ts",
    "src/routes/orders-export.ts",
    "src/pages/order-history.tsx",
  ],
  openQuestions: [
    "書き出す期間の上限は、30日と1年のどちらにするか(30日を勧める)。",
  ],
  split: {
    children: [],
    noSplitReason:
      "入口と画面を合わせても変更が小さく、片方だけでは役に立たないため。",
  },
  decision: {
    irreversible: [],
    personSteps: [],
    notDoing: [],
    alternatives: [],
  },
} as const;

/**
 * 設計の見本。
 *
 * @returns 要約、方針、変えるファイル4件、決まっていない点1件の設計。
 */
export function designOutput() {
  return DESIGN_OUTPUT;
}

// 書き直した設計。人の注文に沿って、サーバーの入口を変えず、画面の側だけで絞り込む形にしてある。
const REDONE_DESIGN_OUTPUT = {
  summary:
    "注文の履歴の画面に、お客さんの名前で絞り込む入力欄を足す。絞り込みは、読み込み済みの一覧に対して、画面の側だけで行う。",
  approach: [
    "サーバーの入口は変えない。一覧の読み込みも、今のままにする。",
    "",
    "- 画面: 履歴の見出しの下に、名前の入力欄を置く",
    "- 絞り込み: 読み込み済みの注文を、名前に入力の文字を含むものだけに絞る",
    "- 大文字と小文字は区別せず、前後の空白は除く",
    "",
    "```ts",
    "// 入力の文字を含む名前の注文だけを残す。",
    "const shown = orders.filter((order) => order.name.toLowerCase().includes(query));",
    "```",
  ].join("\n"),
  impact:
    "なし。絞り込みは、履歴の画面の中だけで行う。同じ一覧の部品を使うほかの画面を探したが、なかった。",
  sections: [
    {
      kind: "screen",
      text: "一致する注文がないときは、「見つかりません」と出し、入力欄は残す。",
    },
    {
      kind: "test",
      text: "絞り込みの関数を、空の入力、一致なし、大文字と小文字の違いで確かめる。",
    },
  ],
  notApplicable: [
    "data",
    "interface",
    "flow",
    "security",
    "migration",
    "operation",
  ],
  files: ["src/pages/order-history.tsx", "src/orders/filter-by-name.ts"],
  openQuestions: [],
  split: {
    children: [],
    noSplitReason:
      "画面の部品1つと、絞り込みの関数1つだけの小さい変更で、1つの PR で読み切れるため。",
  },
  decision: {
    irreversible: [],
    personSteps: [],
    notDoing: [],
    alternatives: [],
  },
} as const;

/**
 * 設計のやり直しの見本。
 *
 * @returns 要約、方針、変えるファイル2件の設計。決まっていない点はない。
 */
export function redoneDesignOutput() {
  return REDONE_DESIGN_OUTPUT;
}

/**
 * 画面のモックアップだけの直しを頼んだ見本のタスクの題。設計とモックアップは、`redoneDesignOutput` と `MOCKUP_HTML` である。
 *
 * - `limit`: 1件目は直し、2件目は設計と食い違うので直さなかった。頼める回数の上限に達している
 * - `failed`: 時間の上限に達して、直せなかった。もう1回頼める
 */
export const MOCKUP_REVISED_TITLES = {
  limit: "注文の履歴に、名前で探す欄を置く",
  failed: "注文の履歴の画面に、名前の絞り込みを足す",
} as const;

/**
 * 要件と設計の門をまとめた確認を待つ見本のタスク(`combined-gate`)の題。
 * このタスクは、Issue から足して、ファクトリーが要件と設計の両方を選んだタスクで、要件の後で止まらず、設計の門で止まる。
 */
export const COMBINED_GATE_TITLE =
  "在庫が少なくなった商品を、店の人にメールで知らせる";

// まとめた門の見本の要件と設計。どちらにも、決まっていない点を持たせる。承認の1行が、両方の件数を言う。
const STOCK_NOTICE_REQUIREMENTS = {
  summary: "商品の在庫が決めた数を下回ったら、店の人にメールで知らせる。",
  acceptanceCriteria: [
    "商品ごとに、知らせる在庫の数を決められる",
    "在庫が決めた数を下回ると、店の人にメールが届く",
    "同じ商品の知らせは、在庫が戻るまで、もう一度送らない",
  ],
  constraints: [],
  outOfScope: ["発注の自動化"],
  openQuestions: [
    "知らせる数を決めていない商品は、知らせないか、5個で知らせるか(知らせないことを勧める)。",
  ],
} as const;

const STOCK_NOTICE_DESIGN = {
  summary:
    "商品に知らせる数の列を足し、注文の確定で在庫を減らした後に、下回った商品を知らせる。",
  approach: [
    "- 商品の表に、知らせる数と、知らせた時刻の列を足す",
    "- 注文の確定の処理の後で、下回った商品を選んで、メールを送る",
    "- 在庫が戻ったら、知らせた時刻を消す",
  ].join("\n"),
  impact:
    "在庫を減らすのは、注文の確定だけではない。店の人が手で直す画面も、同じ関数を通す。手で直したときも、同じ決まりで知らせる。",
  sections: [
    {
      kind: "data",
      text: "知らせる数の列は、空でもよい。空は「知らせない」で、0は「なくなったときに知らせる」である。今ある商品は、空のままにする。",
    },
    {
      kind: "flow",
      text: "メールを送れなくても、注文の確定は取り消さない。知らせた時刻は、送れた後に書くので、次の確定でもう一度送る。",
    },
    {
      kind: "migration",
      text: "商品の「在庫のメモ」は、知らせる数に置き換わるので、この変更で列ごと消す。変更を取り消しても、メモの中身は戻らない。",
    },
    {
      kind: "test",
      text: "ちょうどの数、下回った数、空、送れなかったときを確かめる。",
    },
  ],
  notApplicable: ["screen", "interface", "security", "operation"],
  files: [
    "src/products/schema.ts",
    "src/orders/confirm.ts",
    "src/notices/low-stock.ts",
  ],
  openQuestions: [
    "送るのは、注文の確定のたびか、1日1回まとめてか(注文の確定のたびを勧める)。",
    "宛先は、店の代表のアドレスか、管理者の全員か(店ごとの受け取り方が分からず、勧められない)。",
    "知らせる方法は、メールか、画面の通知か(メールを勧める。画面の通知にするなら、設計からやり直す)。",
    "画面の通知にするとき、見るまで残すか、1日で消すか(見るまで残すことを勧める)。",
    "メールの件名は、商品の名前を入れる。",
  ],
  split: {
    children: [],
    noSplitReason:
      "列と知らせは、片方だけでは役に立たず、1つの PR で読み切れるため。",
  },
  decision: {
    irreversible: [
      "商品の「在庫のメモ」の列を、中身ごと消す。変更を取り消しても、メモは戻らない。",
    ],
    personSteps: [
      {
        at: "after_merge",
        text: "知らせてほしい商品に、知らせる在庫の数を入れる。入れるまで、どの商品も知らせない。",
      },
    ],
    notDoing: ["お客さんへの、在庫が戻った知らせ"],
    alternatives: [
      {
        option: "在庫が減るたびに、毎回知らせる",
        reason: "同じ商品のメールが、何通も届く",
      },
    ],
  },
} as const;

/** まとめた門の見本の要件。 */
export function combinedRequirementsOutput() {
  return STOCK_NOTICE_REQUIREMENTS;
}

/** まとめた門の見本の設計。 */
export function combinedDesignOutput() {
  return STOCK_NOTICE_DESIGN;
}
