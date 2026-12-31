import type { Run } from "@/shared/api-types";
import { MOCKUP_REASON_TEXTS } from "@/shared/design-mockup-text";
import { limitPlaceText } from "@/shared/limit-place-text";
import { FAILURE_LABELS } from "@/shared/run-labels";

/** 人が頼んだ、画面のモックアップの直し。API の実行の `mockupRevisions` の1件である。 */
export type MockupRevisionView = Omit<
  Run["mockupRevisions"][number],
  "places"
> & {
  readonly places:
    | readonly NonNullable<Run["mockupRevisions"][number]["places"]>[number][]
    | null;
};

type RevisionResult = NonNullable<MockupRevisionView["result"]>;

/** 直しの節の見出し。 */
export const MOCKUP_REVISION_LABEL = "モックアップの直し";

const RESULT_TEXTS = {
  drawn: "直しました",
  declined: "直しませんでした",
  failed: "直せませんでした",
  skipped: "直せませんでした",
} as const satisfies Record<RevisionResult["outcome"], string>;

// 直しの準備で失敗したときは、実行の失敗の種類の文を使う。両方にある理由は、見本の文を使う。
const REASON_TEXTS = {
  ...FAILURE_LABELS,
  ...MOCKUP_REASON_TEXTS,
  no_current_mockup: "今のモックアップを用意できなかったため",
} as const satisfies Record<
  Extract<RevisionResult, { outcome: "failed" | "skipped" }>["reason"],
  string
>;

// 終えていない直しの文を、実行の結果ごとに持つ。
// 中止は元に戻せるので、直しは終えないまま残る。続きが流れないことを、「まだ」と言わずに伝える。
const OPEN_TEXTS = {
  running: "まだ終わっていません",
  paused: "まだ終わっていません",
  succeeded: "途中で終わりました",
  failed: "途中で終わりました",
  canceled: "中止しました",
} as const satisfies Record<Run["result"], string>;

/**
 * 直しの結果の文。
 *
 * @param revision 直し。
 * @param runResult 直しを頼んだ実行の結果。終えていない直しが、これから続くかを決める。
 * @returns 結果。終えていなければ、続きを待つか、実行ごと終わったかを伝える文。
 */
export function mockupRevisionResultText(
  { result }: MockupRevisionView,
  runResult: Run["result"],
): string {
  return result === null ? OPEN_TEXTS[runResult] : RESULT_TEXTS[result.outcome];
}

/**
 * 直しが、これから続くかもしれないか。偽なら、費用と時間は、もう増えない。
 *
 * @param revision 直し。
 * @param runResult 直しを頼んだ実行の結果。
 */
export function mockupRevisionGoesOn(
  { result }: MockupRevisionView,
  runResult: Run["result"],
): boolean {
  return result === null && (runResult === "running" || runResult === "paused");
}

/**
 * 直しが見本を替えなかった理由の文。
 *
 * 直さなかった理由(`declined`)は、エージェントが書いた文である。
 *
 * @param revision 直し。
 * @param showText エージェントが書いた文を出してよいか。端末の外では偽で、注文が設計と食い違ったことだけを伝える。
 * @returns 理由。直したか、まだ終えていなければ undefined。
 */
export function mockupRevisionReasonText(
  { result }: MockupRevisionView,
  showText: boolean,
): string | undefined {
  if (result === null || result.outcome === "drawn") return undefined;
  if (result.outcome === "declined") {
    return showText ? result.reason : "注文が設計の文と食い違うため";
  }
  return REASON_TEXTS[result.reason];
}

/**
 * 注文が指した場所の文。
 *
 * @param revision 直し。
 * @param showText エージェントが書いた見本の文を出してよいか。端末の外では偽で、番号だけにする。
 * @returns 番号と文の並び。場所を指さない注文では undefined。
 */
export function mockupRevisionPlacesText(
  { places }: MockupRevisionView,
  showText: boolean,
): string | undefined {
  if (places === null) return "読み込めませんでした";
  if (places.length === 0) return undefined;
  return places
    .map(({ number, label }) =>
      showText && label !== "" ? `${number}「${label}」` : String(number),
    )
    .join("、");
}

/**
 * 直しが上限のために終わらなかったときの、その上限を変えられる場所の文。
 *
 * 準備の途中で実行の上限に達したときは、1回の実行の上限の場所を言う。
 *
 * @param revision 直し。
 * @returns 場所の文。上限の理由でなければ undefined。
 */
export function mockupRevisionLimitPlaceText({
  result,
}: MockupRevisionView): string | undefined {
  if (result?.outcome !== "failed" && result?.outcome !== "skipped") {
    return undefined;
  }
  switch (result.reason) {
    case "budget_exceeded":
      return limitPlaceText("run_budget");
    case "time_exceeded":
      return limitPlaceText("run_time");
    default:
      return limitPlaceText(result.reason);
  }
}
