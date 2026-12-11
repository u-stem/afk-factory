/**
 * レビューの見本。偽の gh に置く PR と、偽の claude が返すレビューの結果。
 *
 * 偽の claude は、項目の題で、返す結果を選ぶ(reviewOutputFor)。項目の題は、PR の場所から決まる(reviewTitle)。
 * - findings: ログインしているユーザー自身が、同じリポジトリのブランチから出した PR。方式は「動かしてよい」で、偽の claude は、動かしてよいと答える。指摘が2件ある
 * - readOnly: ほかの人が、フォークから出した PR。方式は「読むだけ」になる。指摘がない
 *
 * 中身は、画面で結果をどう組むかを撮るための見本で、実際のレビューに近い、信じられる日本語にしてある。
 * PR の先頭のコミットは、流し方(flow.ts)が、origin に参照(refs/pull/<番号>/head)を書いて決める。
 */

import { reviewTitle } from "@/server/domain/pull-request-intake";

/** 見本の PR。repository は、origin を持つ「ストア」のリポジトリ。 */
export const REVIEW_PULL_REQUESTS = {
  findings: {
    repository: "acme/store-web",
    id: "PR_store_web_71",
    number: 71,
    labeledAt: "2026-12-02T09:00:00.000Z",
  },
  readOnly: {
    repository: "acme/store-docs",
    id: "PR_store_docs_12",
    number: 12,
    labeledAt: "2026-12-02T09:30:00.000Z",
    authorId: "U_contributor",
    isCrossRepository: true,
  },
} as const;

/** 見本の項目の題。ファクトリーが PR から足す項目の題と同じ。 */
export const REVIEW_ITEM_TITLES = {
  findings: reviewTitle(REVIEW_PULL_REQUESTS.findings),
  readOnly: reviewTitle(REVIEW_PULL_REQUESTS.readOnly),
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
  for (const [key, fixture] of Object.entries(REVIEW_PULL_REQUESTS)) {
    if (fixture.number !== number) continue;
    return key === "findings"
      ? REVIEW_ITEM_TITLES.findings
      : REVIEW_ITEM_TITLES.readOnly;
  }
  return null;
}

/** 偽の claude が、動かしてよいかを尋ねられたときの答え。 */
export const REVIEW_TRIAGE_ANSWER = {
  safeToExecute: true,
  reason:
    "変えたのは、検索欄の画面とそのテストだけで、動かして困る処理はない。",
} as const;

// 形は src/server/infrastructure/review-report.ts の入力と同じ。方式と先頭のコミットは、ファクトリーが足す。
type ReviewOutput = {
  readonly summary: string;
  readonly findings: readonly {
    readonly path: string;
    readonly line: number;
    readonly severity: "critical" | "major" | "minor";
    readonly title: string;
    readonly body: string;
  }[];
  readonly unverified: readonly string[];
};

const FINDINGS_OUTPUT: ReviewOutput = {
  summary:
    "商品の一覧に、キーワードの検索欄を足す変更を読んだ。検索の条件は、URL の q に残り、一覧は、その値で絞り込まれる。テストは流して、通ることを確かめた。空の語と、特殊な文字の扱いに、直したほうがよい点が2つある。",
  findings: [
    {
      path: "src/search/filter-products.ts",
      line: 24,
      severity: "major",
      title: "空の語で、全件を返してしまう",
      body: "q が空白だけのとき、絞り込みの条件が空になり、全件が一覧に並ぶ。\n空白だけの語は、検索なしとして扱い、URL から q を外すのがよい。",
    },
    {
      path: "src/search/search-box.tsx",
      line: 41,
      severity: "minor",
      title: "入力のたびに、URL の履歴が増える",
      body: "1文字打つごとに、履歴を足している。\n戻るボタンで、検索の前の画面に戻れなくなる。\n履歴は置き換えで書き、入力が止まってから書くのがよい。",
    },
  ],
  unverified: ["実際のブラウザで、日本語の変換中の入力を確かめていない"],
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
 * @returns 見本の題と一致すればその結果。ほかは、指摘のない短い結果を返す。
 */
export function reviewOutputFor(title: string | null): ReviewOutput {
  switch (title) {
    case REVIEW_ITEM_TITLES.findings:
      return FINDINGS_OUTPUT;
    case REVIEW_ITEM_TITLES.readOnly:
      return READ_ONLY_OUTPUT;
    default:
      return {
        summary: "ui-check の偽の claude が書いた、レビューの概要です。",
        findings: [],
        unverified: [],
      };
  }
}
