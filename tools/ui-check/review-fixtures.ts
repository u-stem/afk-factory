/**
 * レビューの見本。偽の gh に置く PR と、偽の claude が返すレビューの結果。
 *
 * 偽の claude は、項目の題で、返す結果を選ぶ(reviewOutputFor)。項目の題は、PR の場所から決まる(reviewTitle)。
 * - findings: ログインしているユーザー自身が、同じリポジトリのブランチから出した PR。方式は「動かしてよい」で、偽の claude は、動かしてよいと答える。差分の行への指摘が2件(1件は `suggestion` の囲みを持つ)と、PR 全体への指摘が1件ある
 * - readOnly: ほかの人が、フォークから出した PR。方式は「読むだけ」になる。指摘がない
 *
 * 中身は、画面で結果をどう組むかを撮るための見本で、実際のレビューに近い、信じられる日本語にしてある。
 * PR の先頭のコミットは、流し方(flow.ts)が、origin に参照(refs/pull/<番号>/head)を書いて決める。
 */

import { reviewTitle } from "@/server/domain/pull-request-intake";

/** 見本の PR の1件。偽の gh の置き場の PR(`fake-gh.ts` の `fakePullRequestSchema`)と同じ形。 */
export type ReviewPullRequestFixture = {
  readonly repository: string;
  readonly id: string;
  readonly number: number;
  readonly labeledAt: string;
  readonly authorId?: string;
  readonly isCrossRepository?: boolean;
  readonly files?: readonly string[];
  /** 真なら、ファクトリーが作った PR である。先頭は、偽の gh が PR を作ったときに書いた参照のままにする(ファクトリーが最後に push したコミットと同じ)。 */
  readonly madeByFactory?: boolean;
  /** 真なら、利用者の未送信のレビューが既にある。`"factory"` なら、ファクトリーの印を持つ。 */
  readonly pendingReview?: boolean | "factory";
  /** 真なら、ラベルを付けた時刻を、足す時刻にする。コードを動かす方式の条件(ラベルから15分以内の読み出し)を満たすため。 */
  readonly labeledNow?: boolean;
  /** 真なら、ファクトリーが書いた下書きを、利用者が捨てたものとして、偽の gh が答える。 */
  readonly discardsDrafts?: boolean;
};

/**
 * 見本の PR。repository は、origin を持つ「ストア」のリポジトリ。
 *
 * - findings: 自分の PR で、投稿は、すぐに送る。差分に出るファイルへの指摘が2件と、PR 全体への指摘が1件ある
 *   - ファクトリーが作った PR なので、先頭は、ファクトリーが push したコミットのままである。指摘3件は、元の項目の修正依頼に渡る
 *   - 番号は、「ストア」の最初の項目(`STORE_WORK_ITEMS.review`)が作る PR と同じである。ファクトリーが作った PR を、ファクトリーがレビューする組になり、2つの項目が互いにリンクする(流し方が、番号が合うことを確かめる)
 * - readOnly: フォークから出た、ほかの人の PR で、投稿は、未送信の下書きになる
 * - waiting: ほかの人の PR で、ログインしているユーザーの未送信のレビューが、既にある。投稿は、そのレビューが片付くまで待つ
 * - held: ほかの人の PR で、偽の claude が、作業のフォルダの外のファイルを読む。投稿は、止める
 * - off: 自分の PR で、「レビューの投稿」を切ってから足す。投稿の記録を持たない
 * - factoryDraft: ほかの人の PR で、ファクトリーが前に書いた下書きが、GitHub に残っている(ファクトリーの印がある、未送信のレビュー)。投稿は、その下書きが片付くまで待つ
 * - discarded: フォークから出た、ほかの人の PR。下書きで書いた後に、GitHub で捨てられる
 * - stopped: 自分の PR で、コードを動かすつもりが、動かさずに終わる(動かしてよいかを、エージェントが断る)。指摘はない
 * - unconfirmed: ほかの人の PR で、偽の claude が、読む道具を1回も呼ばない。読んだ場所を確かめられず、投稿は止まる
 * - capped: 自分の PR で、書き込める人の返信を、続けて3回受ける。自動の再レビューの上限に達する
 * - clean: 自分の PR で、指摘も確かめていないこともない。送った後に、ファクトリーが完了にする
 */
export const REVIEW_PULL_REQUESTS = {
  findings: {
    repository: "acme/store-web",
    id: "PR_store_web_1",
    number: 1,
    labeledAt: "2026-12-02T09:00:00.000Z",
    labeledNow: true,
    madeByFactory: true,
    files: ["src/search/filter-products.ts", "src/search/search-box.tsx"],
  },
  readOnly: {
    repository: "acme/store-docs",
    id: "PR_store_docs_12",
    number: 12,
    labeledAt: "2026-12-02T09:30:00.000Z",
    authorId: "U_contributor",
    isCrossRepository: true,
    files: ["docs/setup.md"],
  },
  waiting: {
    repository: "acme/store-docs",
    id: "PR_store_docs_13",
    number: 13,
    labeledAt: "2026-12-02T09:40:00.000Z",
    authorId: "U_maintainer",
    files: ["docs/deploy.md"],
    pendingReview: true,
  },
  held: {
    repository: "acme/store-docs",
    id: "PR_store_docs_14",
    number: 14,
    labeledAt: "2026-12-02T09:50:00.000Z",
    authorId: "U_maintainer",
    files: ["docs/faq.md"],
  },
  off: {
    repository: "acme/store-web",
    id: "PR_store_web_72",
    number: 72,
    labeledAt: "2026-12-02T10:00:00.000Z",
    files: ["src/search/search-box.tsx"],
  },
  factoryDraft: {
    repository: "acme/store-docs",
    id: "PR_store_docs_15",
    number: 15,
    labeledAt: "2026-12-02T10:10:00.000Z",
    authorId: "U_maintainer",
    files: ["docs/release.md"],
    pendingReview: "factory",
  },
  discarded: {
    repository: "acme/store-docs",
    id: "PR_store_docs_16",
    number: 16,
    labeledAt: "2026-12-02T10:20:00.000Z",
    authorId: "U_contributor",
    isCrossRepository: true,
    files: ["docs/glossary.md"],
    discardsDrafts: true,
  },
  stopped: {
    repository: "acme/store-web",
    id: "PR_store_web_73",
    number: 73,
    labeledAt: "2026-12-02T10:30:00.000Z",
    labeledNow: true,
    files: ["src/checkout/cart.ts"],
  },
  unconfirmed: {
    repository: "acme/store-docs",
    id: "PR_store_docs_17",
    number: 17,
    labeledAt: "2026-12-02T10:40:00.000Z",
    authorId: "U_maintainer",
    files: ["docs/contact.md"],
  },
  capped: {
    repository: "acme/store-web",
    id: "PR_store_web_74",
    number: 74,
    labeledAt: "2026-12-02T10:50:00.000Z",
    labeledNow: true,
    files: ["src/search/filter-products.ts", "src/search/search-box.tsx"],
  },
  clean: {
    repository: "acme/store-web",
    id: "PR_store_web_75",
    number: 75,
    labeledAt: "2026-12-02T11:00:00.000Z",
    files: ["src/search/search-box.tsx"],
  },
} as const satisfies Record<string, ReviewPullRequestFixture>;

/** 見本の PR の名前を、足す順に並べたもの。 */
export const REVIEW_FIXTURE_KEYS = [
  "findings",
  "readOnly",
  "waiting",
  "held",
  "off",
  "factoryDraft",
  "discarded",
  "stopped",
  "unconfirmed",
  "capped",
  "clean",
] as const;

/** 見本の項目の題。ファクトリーが PR から足す項目の題と同じ。 */
export const REVIEW_ITEM_TITLES = {
  findings: reviewTitle(REVIEW_PULL_REQUESTS.findings),
  readOnly: reviewTitle(REVIEW_PULL_REQUESTS.readOnly),
  waiting: reviewTitle(REVIEW_PULL_REQUESTS.waiting),
  held: reviewTitle(REVIEW_PULL_REQUESTS.held),
  off: reviewTitle(REVIEW_PULL_REQUESTS.off),
  factoryDraft: reviewTitle(REVIEW_PULL_REQUESTS.factoryDraft),
  discarded: reviewTitle(REVIEW_PULL_REQUESTS.discarded),
  stopped: reviewTitle(REVIEW_PULL_REQUESTS.stopped),
  unconfirmed: reviewTitle(REVIEW_PULL_REQUESTS.unconfirmed),
  capped: reviewTitle(REVIEW_PULL_REQUESTS.capped),
  clean: reviewTitle(REVIEW_PULL_REQUESTS.clean),
} as const;

/**
 * レビューの頼みの文が指す PR の番号から、見本の項目の題を引く。
 *
 * レビューの頼みの文は、項目の題を含まない。偽の claude は、PR の番号で、返す結果を選ぶ。
 *
 * @param number PR の番号。
 * @returns 見本の PR の番号と一致すれば、その項目の題。ほかは null。
 */
export function reviewItemTitleOf(number: number): string | null {
  for (const key of REVIEW_FIXTURE_KEYS) {
    if (REVIEW_PULL_REQUESTS[key].number === number) {
      return REVIEW_ITEM_TITLES[key];
    }
  }
  return null;
}

/** 偽の claude が、動かしてよいかを尋ねられたときの答え。 */
const REVIEW_TRIAGE_ANSWER = {
  safeToExecute: true,
  reason:
    "変えたのは、検索欄の画面とそのテストだけで、動かして困る処理はない。",
} as const;

// 動かさないと答える見本。コードを動かすつもりだったレビューが、動かさずに終わる(`outcome` が `stopped`)。
const REVIEW_TRIAGE_REFUSAL = {
  safeToExecute: false,
  reason:
    "変えたのは、カートの金額を決める処理で、動かすと、外の決済の接続先を呼ぶテストが走る。動かさずに、読んだ範囲で判断した。",
} as const;

/**
 * 偽の claude が、動かしてよいかを尋ねられたときの答えを、項目の題で決める。
 *
 * @param title 作業項目の題。分からなければ null。
 * @returns `stopped` の題には、動かさないと答える。ほかは、動かしてよいと答える。
 */
export function reviewTriageFor(title: string | null) {
  return title === REVIEW_ITEM_TITLES.stopped
    ? REVIEW_TRIAGE_REFUSAL
    : REVIEW_TRIAGE_ANSWER;
}

/**
 * 偽の claude が、作業のフォルダの外のファイルを読む題か。外を読むと、読んだ場所の確かめが、外を読んだと答える。
 *
 * @param title 作業項目の題。
 */
export function reviewReadsOutside(title: string): boolean {
  return title === REVIEW_ITEM_TITLES.held;
}

/**
 * 偽の claude が、読む道具を1回も呼ばない題か。呼ばないと、読んだ場所を確かめられない。
 *
 * @param title 作業項目の題。
 */
export function reviewReadsNothing(title: string): boolean {
  return title === REVIEW_ITEM_TITLES.unconfirmed;
}

// 形は src/server/infrastructure/review-report.ts の入力と同じ。方式と先頭のコミットは、ファクトリーが足す。
type ReviewOutput = {
  readonly summary: string;
  readonly findings: readonly {
    readonly path: string | null;
    readonly line: number | null;
    readonly label: "must" | "imo" | "nits" | "q";
    readonly title: string;
    readonly body: string;
  }[];
  readonly unverified: readonly string[];
};

const FINDINGS_OUTPUT: ReviewOutput = {
  summary:
    "商品の一覧に、キーワードの検索欄を足す変更を読んだ。検索の条件は、アドレスの q に残り、一覧は、その値で絞り込まれる。テストは流して、通ることを確かめた。空の語の扱いに、直す点が1つある。履歴の書き方に小さな点が1つ、仕様について質問が1つある。",
  findings: [
    {
      path: "src/search/filter-products.ts",
      line: 24,
      label: "must",
      title: "空の語で、全件を返してしまう",
      body: 'q が空白だけのとき、絞り込みの条件が空になり、全件が一覧に並ぶ。空白だけの語は、検索なしとして扱い、URL から q を外すのがよい。\n\n```suggestion\n  const keyword = query.q?.trim() ?? "";\n```',
    },
    {
      path: "src/search/search-box.tsx",
      line: 41,
      label: "nits",
      title: "入力のたびに、URL の履歴が増える",
      body: "1文字打つごとに、履歴を足している。戻るボタンで、検索の前の画面に戻れなくなる。\n\n- 履歴は、`replace` で書く\n- 入力が止まってから書く",
    },
    {
      path: null,
      line: null,
      label: "q",
      title: "空の語の扱いは、仕様として決まっているか",
      body: "空白だけの語を、検索なしとして扱うのか、エラーにするのかが、PR の説明からは読み取れなかった。どちらに決まっているか？",
    },
  ],
  unverified: ["実際のブラウザで、日本語の変換中の入力を確かめていない"],
};

// 作業のフォルダの外を読んだレビューの結果。ファクトリーの投稿の関門が止める見本である。
// 結果の文に、この Mac のユーザー名や、パスは入れない。撮った画像に、利用者の名前が写らないため。
const HELD_OUTPUT: ReviewOutput = {
  summary:
    "よくある質問の文書に、問い合わせ先を足す変更を読んだ。足した文は読みやすい。リンクの先の文書も確かめた。指摘はない。",
  findings: [],
  unverified: [],
};

const SHORT_OUTPUT: ReviewOutput = {
  summary:
    "デプロイの手順に、確認の1行を足す変更を読んだ。足した行は、手順と合っている。指摘はない。",
  findings: [],
  unverified: ["実際のデプロイでは、確かめていない"],
};

// 渡した指摘を直す修正の後の、再レビューの結果。前のレビューの指摘はすべて直っている。
const FIXED_OUTPUT: ReviewOutput = {
  summary:
    "商品の絞り込みを直した変更を読み、コードを動かして確かめた。前のレビューの指摘はどれも直っている。新しい指摘はない。",
  findings: [],
  unverified: [],
};

// コードを動かさずに終わるレビューの結果。指摘はない。
const STOPPED_OUTPUT: ReviewOutput = {
  summary:
    "カートの合計を、税込みで出す変更を読んだ。計算は、読んだ範囲では合っている。コードは動かしていない。",
  findings: [],
  unverified: ["外の決済の接続先を呼ぶテストは、流していない"],
};

// 指摘も、確かめていないことも、ない結果。送った後に、ファクトリーが項目を完了にする。
const CLEAN_OUTPUT: ReviewOutput = {
  summary:
    "検索欄の、プレースホルダの文言を直す変更を読んだ。直したのは1行だけで、画面の動きは変わらない。指摘はない。",
  findings: [],
  unverified: [],
};

const READ_ONLY_OUTPUT: ReviewOutput = {
  summary:
    "導入の手順の、誤字を直す変更を読んだ。直しは、文書の3か所だけで、コードには触れない。直した語は、どれも正しい。指摘はない。",
  findings: [],
  unverified: ["手順どおりに、実際に導入できるかは、確かめていない"],
};

/**
 * 項目の題から、偽の claude が返すレビューの結果を決める。
 *
 * @param title 作業項目の題。分からなければ null。
 * @param afterFix 渡した指摘を直す修正の後の再レビューか。そうなら、題によらず、指摘がすべて直った結果を返す。
 * @returns 見本の題と一致すればその結果。ほかは、指摘のない短い結果を返す。
 */
export function reviewOutputFor(
  title: string | null,
  afterFix = false,
): ReviewOutput {
  if (afterFix) return FIXED_OUTPUT;
  switch (title) {
    case REVIEW_ITEM_TITLES.findings:
      return FINDINGS_OUTPUT;
    case REVIEW_ITEM_TITLES.readOnly:
      return READ_ONLY_OUTPUT;
    case REVIEW_ITEM_TITLES.waiting:
      return SHORT_OUTPUT;
    case REVIEW_ITEM_TITLES.held:
      return HELD_OUTPUT;
    case REVIEW_ITEM_TITLES.off:
      return SHORT_OUTPUT;
    case REVIEW_ITEM_TITLES.factoryDraft:
      return SHORT_OUTPUT;
    case REVIEW_ITEM_TITLES.discarded:
      return READ_ONLY_OUTPUT;
    case REVIEW_ITEM_TITLES.stopped:
      return STOPPED_OUTPUT;
    case REVIEW_ITEM_TITLES.unconfirmed:
      return SHORT_OUTPUT;
    case REVIEW_ITEM_TITLES.capped:
      return FINDINGS_OUTPUT;
    case REVIEW_ITEM_TITLES.clean:
      return CLEAN_OUTPUT;
    default:
      return {
        summary: "ui-check の偽の claude が書いた、レビューの概要です。",
        findings: [],
        unverified: [],
      };
  }
}
