import type { Run } from "@/shared/api-types";
import { MOCKUP_REASON_TEXTS } from "@/shared/design-mockup-text";
import { formatSeconds, formatUsd } from "@/shared/duration";
import { GATE_DOCUMENT_TEXTS } from "@/shared/gate-document-text";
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

/**
 * 直しを頼む、画面の操作とダイアログの言葉。
 *
 * - `label`: 「設計の確認」の節の操作の文字と、ダイアログの題
 * - `description`: ダイアログの説明
 * - `submitLabel`、`pendingText`: 送るボタンの文字と、送っている間の文字
 * - `placesLabel`、`placesPlaceholder`、`placesHint`、`pickedLabel`: 場所の選択欄の名前、選ぶ前の文字、選べる数の案内、選んだ場所の並びの名前。`placesHint` の引数は、選べる数の上限である
 * - `frameLabel`: 番号付きの枠の名前
 * - `stale`、`worktreeMissing`、`unaffordable`: 断られたときの、ダイアログのエラーの文
 */
export const MOCKUP_REDO_TEXTS = {
  label: "モックアップを直す",
  description:
    "設計の文は変えずに、モックアップだけを直します。直した後も、承認するまで実装には進みません。",
  submitLabel: "直す",
  pendingText: "依頼中",
  placesLabel: "場所（任意）",
  placesPlaceholder: "場所を選ぶ",
  placesHint: (max: number): string => `${max}件まで選べます。`,
  pickedLabel: "選んだ場所",
  frameLabel: "画面のモックアップ（番号付き）",
  stale: "このモックアップは、今は直せません。画面を読み直しました。",
  worktreeMissing:
    "作業のフォルダが見つからないため、モックアップを直せません。中止してやり直してください。",
  unaffordable:
    "実行の残りの金額か時間が足りず、モックアップを直せません。この設計で進めるか、1回の実行の上限（プロダクトが上書きしていれば、プロダクトの設定の上限）を上げてください。",
} as const;

/**
 * 直しの番号の文。MCP から頼んだ直しは、利用者が判断を任せたエージェントの注文なので、そのことも言う。画面と `afktory show` が、同じ文を使う。
 *
 * @param revision 直しの番号と、頼んだ入口。
 * @returns 番号の文(`1件目`、MCP からなら `1件目（MCP から）`)。
 */
export function mockupRevisionNumberText({
  number,
  entry,
}: Pick<MockupRevisionView, "number" | "entry">): string {
  return entry === "mcp" ? `${number}件目（MCP から）` : `${number}件目`;
}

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
 * 直しに使った費用と時間の文。
 *
 * @param revision 直し。
 * @param runResult 直しを頼んだ実行の結果。
 * @returns `$0.82 · 1分48秒` の形の文。これから増えるかもしれない間は undefined。
 */
export function mockupRevisionSpentText(
  revision: MockupRevisionView,
  runResult: Run["result"],
): string | undefined {
  return mockupRevisionGoesOn(revision, runResult)
    ? undefined
    : `${formatUsd(revision.costUsd)} · ${formatSeconds(revision.activeMs)}`;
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
 * 見本の中の操作と画像の呼び名。場所の文は、この呼び名の後に、名前を「」で添える。
 *
 * 例は、`入力欄「名前で絞り込む」` である。名前がなければ、呼び名だけにする。ほかの要素の文は、中の文字そのものである。
 */
export const MOCKUP_CONTROL_NAMES = {
  button: "ボタン",
  field: "入力欄",
  choice: "選択欄",
  checkbox: "チェックボックス",
  radio: "ラジオボタン",
  link: "リンク",
  image: "画像",
} as const;

// 呼び名で始まる文。名前は、途中で切れていても「」で閉じてある。
const CONTROL_LABEL = new RegExp(
  `^(?:${Object.values(MOCKUP_CONTROL_NAMES).join("|")})(?:「.*」)?$`,
);

/**
 * 見本の場所の文を、画面と端末に出す形にする。
 *
 * @param label 場所の文。
 * @returns 要素の中の文字は「」で囲み、操作と画像の文(`入力欄「名前で絞り込む」`)は、そのまま返す。
 */
export function mockupPlaceText(label: string): string {
  return CONTROL_LABEL.test(label) ? label : `「${label}」`;
}

// 番号と文の並び。番号の後に「」が続かないときだけ、間を空ける。
function numberedPlaceText(number: number, label: string): string {
  const text = mockupPlaceText(label);
  return text.startsWith("「") ? `${number}${text}` : `${number} ${text}`;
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
      showText && label !== ""
        ? numberedPlaceText(number, label)
        : String(number),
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

/** 「設計の確認」に出す、最後の直しの知らせ。`detail` は、エージェントが書いた、直さなかった理由である。 */
export type MockupRevisionNotice = {
  readonly text: string;
  readonly detail: string | undefined;
  readonly limitPlace: string | undefined;
};

/**
 * 直しが見本を替えずに門へ戻ったときに、見本の枠の下に出す知らせ。
 *
 * 承認できるかは言わない。見本が枠に出るまで承認できず、承認のボタンのそばの文(`MOCKUP_HOLD_TEXTS`)と食い違うため。
 * 知らせるのは、最後の直しだけである。前の直しの失敗は、その後に直せていれば、今の見本に関わらない。
 *
 * @param revisions 設計の確認を待つ実行の直し。古い順。
 * @param redoable 設計のやり直しを頼めるか。頼めなければ、操作が出ていないので、案内しない。
 * @returns 知らせ。直しがないか、直せたか、まだ終えていなければ undefined。
 */
export function mockupRevisionNoticeOf(
  revisions: readonly MockupRevisionView[],
  redoable: boolean,
): MockupRevisionNotice | undefined {
  const last = revisions.at(-1);
  if (last === undefined) return undefined;
  const reason = mockupRevisionReasonText(last, true);
  if (reason === undefined) return undefined;
  if (last.result?.outcome === "declined") {
    return {
      text: `設計の文と食い違うため、直しませんでした。${
        redoable
          ? `設計から変えるときは「${GATE_DOCUMENT_TEXTS.design.redoLabel}」を使ってください。`
          : ""
      }`,
      detail: reason,
      limitPlace: undefined,
    };
  }
  return {
    text: `モックアップを直せませんでした（${reason}）。前のモックアップのままです。`,
    detail: undefined,
    limitPlace: mockupRevisionLimitPlaceText(last),
  };
}

/** 直しを待つ間の文。`stopped` は、直しの途中で、実行が一時停止しているとき。 */
const PROGRESS_TEXTS = {
  going: "モックアップを直しています。終わると、設計の確認に戻ります。",
  stopped:
    "モックアップの直しの途中で止まっています。再開すると、続きから直します。",
} as const;

/**
 * 直しを頼んでから終わるまでの間、「設計の確認」の節の代わりに出す文。
 *
 * 頼むか再開して、始まるのを待つ間も、直していると言う。実行の枠を待つことは、知らせの帯が伝える。
 *
 * @param runs タスクの実行。新しい順。
 * @returns 文。いちばん新しい実行に、これから続く直しがなければ undefined。
 */
export function mockupRevisionProgressText(
  runs: readonly Pick<
    Run,
    "result" | "pauseReason" | "resumeRequested" | "mockupRevisions"
  >[],
): string | undefined {
  const [run] = runs;
  if (
    run === undefined ||
    !run.mockupRevisions.some((one) => mockupRevisionGoesOn(one, run.result))
  ) {
    return undefined;
  }
  return run.result === "running" ||
    run.pauseReason === "mockup_redo" ||
    run.resumeRequested
    ? PROGRESS_TEXTS.going
    : PROGRESS_TEXTS.stopped;
}
