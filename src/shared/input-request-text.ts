import type { WorkItemDetail } from "@/shared/api-types";
import { formatMinutes, formatUsd } from "@/shared/duration";
import { FAILURE_LABELS } from "@/shared/run-labels";

/** 入力待ちの止まりの、ファクトリーが確かめた事実。画面と CLI が、同じ並びで出す。 */
export type InputFacts = NonNullable<
  NonNullable<WorkItemDetail["inputRequest"]>["facts"]
>;

/** 止まった実行の失敗の種類。 */
type InputFailureKind = NonNullable<
  WorkItemDetail["inputRequest"]
>["failureKind"];

/**
 * 入力待ちのカードと、`afktory show` の節が使う、小見出しと注意書きの文。
 *
 * エージェントの最後の文は、エージェントが書いたもので、サーバーが確かめていない。そのことを、小見出しの下に添える。
 * `briefNote` は、最後の文の要点に添える。要点を出すときは、最後の文は、小見出しを押すと開く形に畳む。
 * `continueAnyway` は、もう済んでいたと要点が言うときに、補足の欄と「続ける」を開く行の文字である。
 * `unanswered` は、「決めること」に答えずに続けると起きること。引数は、答えていない問いの数である。
 * `continueHint` は、「続ける」が何をするかを言う文で、1文ずつの並び。画面は、つなげて1行にする。`afktory show` は、1文ずつの行にする。
 */
export const INPUT_REQUEST_TEXTS = {
  factsHeading: "確認できたこと",
  messageHeading: "エージェントが最後に書いた文",
  messageNote: "エージェントが書いたもので、内容は未確認です。",
  briefNote: "エージェントの報告をまとめたもので、内容は未確認です。",
  unanswered: (count: number): string =>
    `未回答の点が${count}件あり、また止まることがあります。`,
  messageTruncated: "長いため前の部分を省いています。",
  messageGone: "エージェントの最後の文は残っていません。",
  noteHeading: "補足",
  noteHint: "書いた文は続きの実行でエージェントに渡します。",
  continueHint: [
    "新しいセッションで今のブランチの続きから始めます。",
    "時間と金額と直しの回数は数え直します。",
  ],
  continueAnyway: "補足して続ける",
  completeNoChange: "変更不要で完了にする",
  closeIssue: "元の Issue も閉じる",
  unreadable: "読めませんでした",
} as const;

/**
 * 事実の1行。
 *
 * - `text`: 値の文。`code` か `flags` だけで足りるときは空
 * - `code`: コードの字体で出す値(検証の名前)
 * - `paths`: コードの字体で並べるパス。リポジトリが書いた文なので、信頼しない
 * - `more`: パスの上限で省いた分(`ほか2件`)
 * - `flags`: 注意が必要な変更。理由ごとに、当たったパスと、その数を持つ
 */
export type InputFactRow = {
  readonly label: string;
  readonly text: string;
  readonly code?: string;
  readonly paths?: readonly string[];
  readonly more?: string;
  readonly flags?: readonly {
    readonly reason: string;
    readonly paths: readonly string[];
    /** 上限で省いた分(`ほか2件`)。省かなかったときは持たない。 */
    readonly more?: string;
    /** 理由に当たるパスの数。止まりに残すとき(`INPUT_REQUEST_LIMITS.paths`)に省いた分も含む。 */
    readonly count: number;
  }[];
};

const { unreadable } = INPUT_REQUEST_TEXTS;

// パスの並びと、省いた数を、行に足す。省いた数が 0 なら、`more` は付けない。
function withPaths(
  row: InputFactRow,
  list: { readonly paths: readonly string[]; readonly omitted: number },
): InputFactRow {
  return {
    ...row,
    paths: list.paths,
    ...(list.omitted === 0 ? {} : { more: `ほか${list.omitted}件` }),
  };
}

function changesRow(facts: InputFacts): InputFactRow {
  const label = "変えたファイル";
  const { changes } = facts;
  if (changes === null) return { label, text: unreadable };
  return withPaths(
    {
      label,
      text: `${changes.files}件（+${changes.additions} −${changes.deletions}）`,
    },
    changes,
  );
}

// コミットしていない変更。ないときは、行を出さない。数には、パスの上限で省いた分を足す。
function uncommittedRows(facts: InputFacts): readonly InputFactRow[] {
  const label = "コミットしていない変更";
  const { uncommitted } = facts;
  if (uncommitted === null) return [{ label, text: unreadable }];
  const count = uncommitted.paths.length + uncommitted.omitted;
  if (count === 0) return [];
  return [
    withPaths(
      { label, text: `${count}件あります。上の数には含みません。` },
      uncommitted,
    ),
  ];
}

// `omitted` を持つ前の記録は、上限で省いた数を、パスの並びの最後の1つの文(`ほか3件`)として持つ。
const LEGACY_OMITTED_ENTRY = /^ほか(\d+)件$/;

type StoredFlag = NonNullable<InputFacts["reviewFlags"]>[number];

/**
 * 注意が必要な変更の印の1つから、パスの並びと、省いた数を取り出す。
 *
 * `omitted` を持つ印は、そのまま読む。持たない印だけは、旧い記録として、最後のパスが「ほかN件」の文なら、省いた数として読み、並びから外す。
 * リポジトリのファイルが、同じ名前でも、新しい記録では、数と間違えない。
 * 旧い記録の読み替えは、`omitted` を持たない止まりが、すべてなくなったら外す。止まりの行は、タスクを完全に消すまで残る。
 *
 * @param flag 止まりに残した、注意が必要な変更の印の1つ。
 * @returns 並べるパスと、省いた数。
 */
function flagPaths(flag: StoredFlag): {
  readonly paths: readonly string[];
  readonly omitted: number;
} {
  if (flag.omitted !== undefined) {
    return { paths: flag.paths, omitted: flag.omitted };
  }
  const last = flag.paths.at(-1);
  const found = last === undefined ? null : LEGACY_OMITTED_ENTRY.exec(last);
  return found?.[1] === undefined
    ? { paths: flag.paths, omitted: 0 }
    : { paths: flag.paths.slice(0, -1), omitted: Number(found[1]) };
}

function flagsRow(facts: InputFacts): InputFactRow {
  const label = "注意が必要な変更";
  const { reviewFlags } = facts;
  if (reviewFlags === null) return { label, text: unreadable };
  if (reviewFlags.length === 0) return { label, text: "なし" };
  return {
    label,
    text: "",
    flags: reviewFlags.map((flag) => {
      const { paths, omitted } = flagPaths(flag);
      return {
        reason: flag.reason,
        paths,
        ...(omitted === 0 ? {} : { more: `ほか${omitted}件` }),
        count: paths.length + omitted,
      };
    }),
  };
}

// 変えたファイルも、コミットしていない変更も、注意が必要な変更の印もないと、読めた欄だけで言い切れるか。
function hasNothingToCheck(facts: InputFacts): boolean {
  return (
    facts.changes?.files === 0 &&
    facts.uncommitted !== null &&
    facts.uncommitted.paths.length + facts.uncommitted.omitted === 0 &&
    facts.reviewFlags?.length === 0
  );
}

// 金額が、実行を縛ったか。金額の上限で止まったときと、残りの金額が足りず直しを始めなかったときと、止まったときの残りが、直しを始める下限を下回ったときである。
// 下限は、サーバーが止まったときに決めて残す(`budgetLow`)。
function costBoundsRun(failureKind: InputFailureKind, facts: InputFacts) {
  return (
    failureKind === "budget_exceeded" || facts.fixNotStarted || facts.budgetLow
  );
}

/**
 * 止まりの事実を、画面と CLI が並べる行にする。
 *
 * 読めなかった欄は、「読めませんでした」と書く。コミットしていない変更だけは、ないときに行を出さない。
 * 事実を丸ごと読めなかったときは、止まった理由の行(あれば)と、読めなかったことを言う1行だけを返す。
 *
 * 画面のカードは、`informativeOnly` で、同じ画面の知らせの帯と回の行がすでに言う行を省く。
 * 費用は、カードのすぐ下の回の行が同じ値を出すので、金額が実行を縛ったときだけ、上限を添えて出す(`costBoundsRun`)。上限に対する位置を言うためである。
 * 動いていた時間は、回の行が出す時間(始めてから終わるまで)と別の数なので、時間の上限で止まったときだけ出す。上限が数えるのは、この時間である。
 * 直した回数は、直していれば出し、0回なら出さない。知らせの帯が、直しの上限に達したことを言っているときも、出さない(`bandSaysFixLimit`)。
 * 変えたファイルは、何もコミットしなかった止まりで、変えたファイルが0件のときに出さない。帯が同じことを言う。
 * 注意が必要な変更は、変えたファイルも、コミットしていない変更も、印もないときに出さない。「なし」は、確かめる対象がないので、何も言わない。
 * 読めなかった欄が混じるときは、ないと言い切れないので、省かない。
 *
 * @param failureKind 止まった実行の失敗の種類。止まった理由の文になる。`informativeOnly` では、何もコミットしなかった止まりと、時間の上限の止まりかも決める。
 * @param facts 事実。保存した値を読み戻せなかったときは null。
 * @param options `withReason` は、止まった理由の行を先頭に置くか。画面のカードは、同じ理由を別の場所で出すので置かない。`afktory show` は置く。`informativeOnly` は、画面のカードだけが真にする。`afktory show` は、隣に回の行も帯もないので、省かない。`bandSaysFixLimit` は、知らせの帯が直しの上限に達したことを言っているか。`informativeOnly` のときだけ読む。
 * @returns 並べる行。止まった理由(`withReason` のとき)、通らなかった検証、直した回数、動いていた時間、費用、変えたファイル、コミットしていない変更、注意が必要な変更の順。
 */
export function inputFactRows(
  failureKind: InputFailureKind,
  facts: InputFacts | null,
  options: {
    readonly withReason: boolean;
    readonly informativeOnly?: boolean;
    readonly bandSaysFixLimit?: boolean;
  },
): readonly InputFactRow[] {
  const reason: readonly InputFactRow[] = options.withReason
    ? [{ label: "止まった理由", text: FAILURE_LABELS[failureKind] }]
    : [];
  if (facts === null) return [...reason, { label: "記録", text: unreadable }];
  const failedCheck: readonly InputFactRow[] =
    facts.failedCheck === null
      ? []
      : [{ label: "通らなかった検証", text: "", code: facts.failedCheck }];
  // 直しを始めなかった止まりは、上限を添えない。まだ直せるように読めてしまうため。
  const fixCount: InputFactRow = {
    label: "直した回数",
    text: facts.fixNotStarted
      ? `${facts.fixCount}回`
      : `${facts.fixCount}回（上限${facts.fixLimit}回）`,
  };
  const fixNotStarted: readonly InputFactRow[] = facts.fixNotStarted
    ? [
        {
          label: "直しを始めなかった理由",
          text: "残りの金額が足りませんでした",
        },
      ]
    : [];
  const cost: InputFactRow = {
    label: "費用",
    text:
      facts.budgetUsd === null
        ? formatUsd(facts.costUsd)
        : `${formatUsd(facts.costUsd)}（上限 ${formatUsd(facts.budgetUsd)}）`,
  };
  const activeTime: InputFactRow = {
    label: "動いていた時間",
    text: formatMinutes(facts.activeMs),
  };
  if (options.informativeOnly === true) {
    return [
      ...reason,
      ...failedCheck,
      ...(facts.fixCount > 0 && options.bandSaysFixLimit !== true
        ? [fixCount]
        : []),
      ...(failureKind === "time_exceeded" ? [activeTime] : []),
      ...(costBoundsRun(failureKind, facts) ? [cost] : []),
      ...(failureKind === "no_commits" && facts.changes?.files === 0
        ? []
        : [changesRow(facts)]),
      ...uncommittedRows(facts),
      ...(hasNothingToCheck(facts) ? [] : [flagsRow(facts)]),
    ];
  }
  return [
    ...reason,
    ...failedCheck,
    fixCount,
    ...fixNotStarted,
    activeTime,
    cost,
    changesRow(facts),
    ...uncommittedRows(facts),
    flagsRow(facts),
  ];
}

/**
 * 入力待ちの補足の見出し。MCP から渡した補足は、利用者が判断を任せたエージェントの文なので、そのことも言う。画面と `afktory show` が、同じ文を使う。
 *
 * @param entry 「続ける」を送った入口。欄を持たない古いサーバーの応答では undefined である。
 * @returns 見出し。
 */
export function inputNoteLabel(
  entry:
    NonNullable<WorkItemDetail["inputRequest"]>["answeredEntry"] | undefined,
): string {
  return entry === "mcp"
    ? `${INPUT_REQUEST_TEXTS.noteHeading}（MCP から）`
    : INPUT_REQUEST_TEXTS.noteHeading;
}
