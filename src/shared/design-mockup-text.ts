import type { DesignView } from "@/shared/gate-document-text";
import { limitPlaceText } from "@/shared/limit-place-text";

/** 画面のモックアップを作った結果。API の実行の `design.mockup` である。 */
export type MockupView = NonNullable<DesignView["mockup"]>;

/** 見本の名前。画面の見出しと、`afktory show` の行と、枠の読み上げの名前が使う。 */
export const MOCKUP_LABEL = "画面のモックアップ";

/**
 * 見本の上に添える文。見本は、描いて確かめたものではないので、実物と違いうることを、承認の前に伝える。
 *
 * 点線の意味も、ここで伝える。見本の中に書かせると、画面より先に説明が見えるためである。点線は、サーバーの頼みの文(`mockupReportPrompt`)が、どの見本にも引かせる。
 */
export const MOCKUP_NOTE =
  "コードを読んで描いた目安で、実際の画面とは違うことがあります。青い点線は、変わる所です。";

/** 設計に書いていないので、仮に決めて描いたことの見出し。見本のすぐ下と、`afktory show` の見本の行の下に出す。 */
export const MOCKUP_ASSUMPTIONS_LABEL = "仮に決めたこと";

/** 見本を読めなかったときに、見本の代わりに出す文。 */
export const MOCKUP_LOAD_FAILED_TEXT = "モックアップを読み込めませんでした";

/** 見本が枠に出ていないので、設計を承認できない理由の文。承認のボタンのすぐ上に出す。 */
export const MOCKUP_HOLD_TEXTS = {
  loading: "モックアップが出るまで承認できません。",
  failed: "モックアップを読み込めないため、承認できません。",
} as const;

/** 作らなかったか、作れなかった理由の文。モックアップの直しも使う。サーバーの理由の値(`src/server/domain/design-mockup.ts`)ごとに持つ。値が増えたら、型検査が文を足すまで通らない。 */
export const MOCKUP_REASON_TEXTS = {
  budget_cap: "画面のモックアップの金額の上限に達したため",
  time_cap: "画面のモックアップの時間の上限に達したため",
  run_budget: "1回の実行の金額の上限に達したため",
  run_time: "1回の実行の時間の上限に達したため",
  run_limit: "実行の上限に達したため",
  agent_error: "エージェントの起動が終わらなかったため",
  no_mockup: "決まった形のモックアップが得られなかったため",
  unreadable_record: "保存したモックアップを読み込めなかったため",
  budget_short: "1回の実行の残りの金額が足りなかったため",
  time_short: "1回の実行の残りの時間が足りなかったため",
} as const satisfies Record<
  Extract<MockupView, { outcome: "failed" | "skipped" }>["reason"],
  string
>;

/**
 * 見本がないときの、理由の文。
 *
 * 見本を作らなかった理由(`not_needed`)は、エージェントが書いた文なので、ここに入れない。出すかは、呼ぶ側が決める。
 *
 * @param mockup 見本を作れなかったか、作り始めなかった結果。
 * @returns 理由を括弧に入れた1文。
 */
export function missingMockupText(
  mockup: Extract<MockupView, { outcome: "failed" | "skipped" }>,
): string {
  return `作れませんでした（${MOCKUP_REASON_TEXTS[mockup.reason]}）`;
}

/**
 * `afktory show` に出す1行。見本そのものは、端末では描けないので、画面で見るよう伝える。
 *
 * @param mockup 見本を作った結果。
 * @param showText エージェントが書いた文を出してよいか。端末の外では偽で、画面がない変更の理由を「なし」にする。
 * @returns 見出しを付けた1行。
 */
export function mockupLine(mockup: MockupView, showText: boolean): string {
  switch (mockup.outcome) {
    case "drawn":
      return `${MOCKUP_LABEL}: 画面で見られます`;
    case "not_needed":
      return `${MOCKUP_LABEL}: ${showText ? mockup.reason : "なし"}`;
    default:
      return `${MOCKUP_LABEL}: ${missingMockupText(mockup)}`;
  }
}

/**
 * 見本が、上限のために作れなかったか、作り始めなかったときの、その上限を変えられる場所の文。
 *
 * @param mockup 見本を作った結果。
 * @returns 場所の文。上限の理由でなければ undefined。
 */
export function mockupLimitPlaceText(mockup: MockupView): string | undefined {
  // `not_needed` の理由は、エージェントが書いた文なので、理由の値として読まない。
  return mockup.outcome === "failed" || mockup.outcome === "skipped"
    ? limitPlaceText(mockup.reason)
    : undefined;
}
