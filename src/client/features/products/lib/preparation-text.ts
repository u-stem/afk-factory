import type {
  DraftSummary,
  PreparationAction,
  PreparationActionFailure,
  PreparationNotice,
  PreparationSummary,
} from "@/client/features/products/api/products-api";
import type { ApprovalList } from "@/client/features/products/lib/approval-form";
import { connectionFailureMessage } from "@/client/lib/form-errors";
import {
  code,
  codeAfterBreak,
  plain,
  quotedLabel,
  type TextPart,
} from "@/client/lib/text-parts";

/** 承認待ちの帯の見出し。作業項目の側の文(`run-labels.ts` の `config_awaiting_approval`)と揃える。 */
export const PREPARATION_TITLE = "設定の案を確かめてください";

/** 案を作っている間の、1行の小さな文。 */
export const PREPARATION_DRAFTING_TEXT = "設定の案を作っています";

/** 案作りの順番を待っている間の、1行の小さな文。 */
export const PREPARATION_QUEUED_TEXT = "設定の案を作る順番を待っています";

/** 案をやめた後の、1行の小さな文。後に「作り直す」を置く。 */
export const PREPARATION_DISMISSED_TEXT = "設定の案をやめました";

/** 案を作れなかった後の、1行の小さな文。押すと理由が開く。後に「作り直す」を置く。 */
export const PREPARATION_FAILED_TEXT = "設定の案を作れませんでした";

/** 確かめの順番を待っている間の、1行の小さな文。後に「中止」を置く。 */
export const PREPARATION_VERIFY_QUEUED_TEXT = "確かめの順番を待っています";

/** 承認した設定のコマンドを流して確かめている間の、1行の小さな文。 */
export const PREPARATION_VERIFYING_TEXT = "設定のコマンドを流しています";

/** 済みの後に、設定のファイルがないと分かったときの、1行の小さな文。後に「作り直す」を置く。 */
export const PREPARATION_CONFIG_MISSING_TEXT = "設定のファイルがありません";

/**
 * PR の確認を待っている間の、1行の小さな文。`link` を PR へのリンクにする。
 *
 * リンクは「PR #12」の全体にする。作業項目の一覧の行と実行のタブの「PR #12」のリンクと揃えるため。
 *
 * @param prNumber PR の番号。
 * @returns リンクの前の文、リンクの文、リンクの後の文。
 */
export function preparationReviewText(prNumber: number): {
  readonly before: string;
  readonly link: string;
  readonly after: string;
} {
  return {
    before: "設定の ",
    link: `PR #${prNumber}`,
    after: " の確認を待っています",
  };
}

/** 見せた後に、試みか版が替わっていたときの、エラーのトーストの文。 */
export const PREPARATION_STALE_MESSAGE =
  "設定の案の状態が変わりました。もう一度確かめてください。";

/**
 * 承認待ちの帯の本文の頭の文。
 *
 * パス(`.afk-factory/config.json`)は、本文にここで1度だけ出す。
 * 理由と出どころが、エージェントの確かめていない説明であることも、ここで伝える。
 */
export const PREPARATION_LEAD: readonly TextPart[] = [
  plain("エージェントがリポジトリを読んで作った "),
  code(".afk-factory/config.json"),
  plain(
    " の案です。理由と出どころはエージェントの説明で、ファクトリーは確かめていません。",
  ),
];

type DraftCommandSummary = DraftSummary["setup"][number];
type ExcludedSummary = DraftSummary["excluded"][number];
type FailureKind = Extract<
  PreparationSummary,
  { kind: "failed" }
>["failureKind"];

const FAILURE_TEXTS = {
  timed_out: "時間の上限に達しました。",
  budget_exceeded: "費用の上限に達しました。",
  agent_error: "エージェントが失敗しました。",
  extension_mismatch: "エージェントの起動の確かめが合いませんでした。",
  worktree_changed: "読むだけの場所が書き換えられました。",
  worktree_unavailable: "読むだけの場所を作れませんでした。",
  invalid_draft: "案が決まった形に合いませんでした。",
  no_checks: "このリポジトリには、流せる検証が見つかりませんでした。",
  interrupted: "途中で止まることが続きました。",
  unexpected_error:
    "思わぬ失敗が起きました。サーバーのログを確かめてください。",
} as const satisfies Record<FailureKind, string>;

/**
 * 案を作れなかった理由の文。失敗の1行の小さな文を開いた中に出す。
 *
 * @param kind 失敗の種類。
 * @returns 日本語の文。
 */
export function draftFailureText(kind: FailureKind): string {
  return FAILURE_TEXTS[kind];
}

/**
 * 案を作れなかった理由の後に出す、次にすることの案内。
 *
 * 流せる検証がなかったときだけ出す。ほかの失敗は、横の「作り直す」を押せばよく、案内が要らないため。
 *
 * @param kind 失敗の種類。
 * @returns 文の片。案内がなければ null。
 */
export function draftFailureGuidance(
  kind: FailureKind,
): readonly TextPart[] | null {
  if (kind !== "no_checks") return null;
  return [
    plain(
      "このリポジトリをプロダクトから外すか、リポジトリに検証を足してから、",
    ),
    quotedLabel(PREPARATION_ACTION_TEXTS.redraft.label),
    plain("を押してください。"),
  ];
}

/** 承認待ちの帯の本文の頭の文の次に出す、エージェントが挙げた、人に判断してほしい点の小見出し。 */
export const REVIEW_POINTS_TITLE = "判断が要る点";

/**
 * コマンドの下に出す、出どころと理由の文。出どころがなければ、理由だけにする。
 *
 * 人が直したコマンドには、エージェントの理由の代わりに「直したもの」と出す。
 *
 * @param command エージェントが書いた、出どころと理由と、人が直したか。人が直したコマンドは、出どころと理由を持たない。
 * @returns 文の片。パスと場所は名前の片にする。直しておらず、理由がなければ空。
 */
export function commandNoteParts(
  command: Pick<DraftCommandSummary, "source" | "reason" | "edited">,
): TextPart[] {
  const { source, reason, edited } = command;
  if (edited) return [plain("直したもの")];
  if (reason === null) return [];
  if (source === null) return [plain(reason)];
  return [
    code(source.path),
    // 場所の名前の前で改行してよい。パスと場所がつながって1行に収まらないとき、場所の名前を途中で折らないため。
    ...(source.key === null ? [] : [plain(" の "), codeAfterBreak(source.key)]),
    plain(" から"),
    // 「·」が行の頭に来ないよう、前の空白は改行しない空白にする。
    // 片を分けるのは、1つの片の中では、文節の切れ目(`Phrases`)が「·」の前に入るため。
    plain("\u00a0· "),
    plain(reason),
  ];
}

// ファクトリーが外した決まりごとの文。エージェントが入れた理由の代わりに出す。
// PR の本文の同じ文は `src/server/domain/preparation-pr.ts` の `FACTORY_EXCLUSION_TEXTS` にある。変えるときは揃える。
const FACTORY_EXCLUSION_TEXTS = {
  shell_symbols:
    "シェルの記号を含むので、ファクトリーが外しました。必要なら手で足してください。",
  no_op:
    "検証はコミット済みのきれいな作業ツリーで流れ、何も確かめないので、ファクトリーが外しました。",
} as const satisfies Record<
  Extract<ExcludedSummary, { by: "factory" }>["rule"],
  string
>;

/**
 * 入れなかったコマンドの下に出す文。
 *
 * エージェントが外したものは、その理由を出す。
 * ファクトリーが外したものは、エージェントが入れた理由の代わりに、外した理由を出す。シェルの記号で外したものには、手で足せることも出す。
 *
 * @param command 入れなかったコマンド。
 * @returns 文の片。
 */
export function excludedNoteParts(command: ExcludedSummary): TextPart[] {
  return command.by === "agent"
    ? [plain(command.reason)]
    : [plain(FACTORY_EXCLUSION_TEXTS[command.rule])];
}

/**
 * 作り直しで消えた検証の文。
 *
 * @param names 前の案にあり、この案にない検証の名前。
 * @returns 文の片。名前は名前の片にし、「、」で区切る。
 */
export function removedChecksParts(names: readonly string[]): TextPart[] {
  return [
    plain("消えた検証: "),
    ...names.flatMap((name, index) =>
      index === 0 ? [code(name)] : [plain("、"), code(name)],
    ),
  ];
}

/**
 * 入れなかったコマンドの、開閉する行の文。
 *
 * @param count 入れなかったコマンドの数。
 * @returns 日本語の文。
 */
export function excludedSummaryText(count: number): string {
  return `入れなかったコマンド（${count} 件）`;
}

/**
 * 操作のボタンの文(`label`)と、送っている間に読み上げに足す文(`pending`)と、読み上げの名前のリポジトリの後の文(`spoken`)。
 */
export const PREPARATION_ACTION_TEXTS = {
  redraft: {
    label: "作り直す",
    pending: "作り直しを頼んでいます",
    spoken: "設定の案を作り直す",
  },
  dismiss: {
    label: "やめる",
    pending: "やめています",
    spoken: "設定の案をやめる",
  },
  cancel: {
    label: "中止",
    pending: "中止しています",
    spoken: "設定の確かめを中止",
  },
} as const satisfies Record<
  PreparationAction,
  {
    readonly label: string;
    readonly pending: string;
    readonly spoken: string;
  }
>;

/**
 * 操作の読み上げの名前。リポジトリの名前を含め、行が何本並んでも見分けられるようにする。画面の文字は替えない。
 *
 * @param fullName 行のリポジトリの `owner/name`。
 * @param action 操作。
 * @returns 読み上げの名前。
 */
export function preparationActionLabel(
  fullName: string,
  action: PreparationAction,
): string {
  return `${fullName} の${PREPARATION_ACTION_TEXTS[action].spoken}`;
}

/** 承認待ちの帯の、確かめのダイアログを開くボタンの文。帯の強い操作で、先頭に置く。 */
export const PREPARATION_APPROVE_TEXT = "確かめて PR にする";

/**
 * 確かめのダイアログを開くボタンの読み上げの名前。リポジトリの名前を含める。
 *
 * @param fullName 行のリポジトリの `owner/name`。
 * @returns 読み上げの名前。
 */
export function preparationApproveLabel(fullName: string): string {
  return `${fullName} の設定の案を${PREPARATION_APPROVE_TEXT}`;
}

/** 確かめのダイアログの見出し。 */
export const APPROVAL_TITLE = "この設定のコマンドを流して確かめますか？";

/** 確かめのダイアログの、見出しの下の注意の1行。 */
export const APPROVAL_NOTE: readonly TextPart[] = [
  code("setup"),
  plain(" と "),
  code("checks"),
  plain(" は、この Mac の上で、あなたのユーザーとして動きます。"),
];

/** 確かめのダイアログの、承認を送るボタンの文。 */
export const APPROVAL_SUBMIT_TEXT = "流して確かめる";

/** 確かめのダイアログの、並びに行を足すボタンの文。 */
export const APPROVAL_ADD_TEXTS = {
  setup: "コマンドを足す",
  checks: "検証を足す",
  protectedPaths: "パスを足す",
} as const satisfies Record<ApprovalList, string>;

// 名前の後に続く助詞の前に、空白を置くか。英数字の名前と日本語の間に、空白を1つ置く書き方に揃える。
function joinParticle(subject: string, rest: string): string {
  return /[\x21-\x7E]$/.test(subject)
    ? `${subject} ${rest}`
    : `${subject}${rest}`;
}

/**
 * 確かめのダイアログの、並びの1行の欄と「消す」の読み上げの名前。行の位置を含め、行が何本並んでも見分けられるようにする。
 *
 * 並びの名前は含めない。並びの見出しが、読み上げで節のまとまりの名前になるため。
 * 名詞(コマンド、検証、パス)が並びごとに違うので、並びの名前がなくても、ダイアログの中で名前は重ならない。
 * 検証は、名前が書いてあれば、コマンドの欄と「消す」の名前にも含める。
 *
 * @param list 並びの名前。
 * @param index 行の位置(0 から)。
 * @param name 検証の名前の欄の文字。ほかの並びでは使わない。
 * @returns `field` はコマンドかパスの欄の名前、`name` は検証の名前の欄の名前(検証だけ)、`remove` は「消す」の名前。
 */
export function approvalRowLabels(
  list: ApprovalList,
  index: number,
  name: string,
): { readonly field: string; readonly name?: string; readonly remove: string } {
  const position = `${index + 1} 番目`;
  if (list !== "checks") {
    const field =
      list === "setup" ? `${position}のコマンド` : `${position}のパス`;
    return { field, remove: `${field}を消す` };
  }
  const check =
    name.trim() === "" ? `${position}の検証` : `${position}の検証 ${name}`;
  return {
    field: joinParticle(check, "のコマンド"),
    name: `${position}の検証の名前`,
    remove: joinParticle(check, "を消す"),
  };
}

type PublishFailureReason = Extract<
  PreparationNotice,
  { kind: "publish_failed" }
>["reason"];

// 案内の文の中の、帯のボタンの名前。
const APPROVE = quotedLabel(PREPARATION_APPROVE_TEXT);
const REDRAFT = quotedLabel(PREPARATION_ACTION_TEXTS.redraft.label);

// 帯のボタンを押せば、同じ設定でやり直せるときの案内。
const RETRY = [APPROVE, plain("を押すと、やり直します。")];
// 秘密の値が見つかったときの案内。値を外すまで、押し直しても同じところで止まるため。
const REMOVE_VALUE = [
  plain("見つかった値を外してから、"),
  APPROVE,
  plain("を押してください。"),
];

const PUBLISH_FAILURE_TEXTS = {
  commit_failed: {
    summary: "コミットを作れず、PR にできませんでした。",
    guidance: RETRY,
  },
  leak_found: {
    summary: "設定のファイルに秘密の値が見つかったので、PR にしませんでした。",
    guidance: REMOVE_VALUE,
  },
  leak_scan_failed: {
    summary: "秘密の値を走査できず、PR にできませんでした。",
    guidance: RETRY,
  },
  ci_blocked: {
    summary: "CI の確かめで止めたので、PR にしませんでした。",
    guidance: [
      plain("CI の表示を確かめてから、"),
      APPROVE,
      plain("を押してください。"),
    ],
  },
  push_failed: {
    summary: "push できず、PR にできませんでした。",
    guidance: RETRY,
  },
  pr_failed: {
    summary: "push しましたが、PR を作れませんでした。",
    guidance: RETRY,
  },
  text_leak: {
    summary: "PR の題か本文に秘密の値が見つかったので、PR にしませんでした。",
    // 本文には、エージェントが書いた理由も載る。その値は承認のダイアログで直せないため、作り直させる。
    guidance: [
      ...REMOVE_VALUE,
      plain("エージェントが書いた文の中の値なら、"),
      REDRAFT,
      plain("で作り直させてください。"),
    ],
  },
} as const satisfies Record<
  PublishFailureReason,
  { readonly summary: string; readonly guidance: readonly TextPart[] }
>;

/**
 * 承認待ちに戻った理由の文。帯の本文の先頭に出す。
 *
 * @param notice 承認待ちに戻った理由。
 * @returns 何が起きたかの文(`summary`)と、次にすることの案内(`guidance`)。案内がなければ null。
 */
export function preparationNoticeText(notice: PreparationNotice): {
  readonly summary: readonly TextPart[];
  readonly guidance: readonly TextPart[] | null;
} {
  switch (notice.kind) {
    case "check_failed":
      return {
        summary:
          notice.name === null
            ? [
                plain("確かめで、"),
                code(notice.phase),
                plain(" のコマンドが通りませんでした。"),
              ]
            : [
                plain("確かめで、検証 "),
                code(notice.name),
                plain(" が通りませんでした。"),
              ],
        guidance: [
          APPROVE,
          plain("でコマンドを直すか、"),
          REDRAFT,
          plain("で、この出力を渡して作り直させてください。"),
        ],
      };
    case "leftover":
      return {
        summary: [
          plain("確かめで、"),
          code(notice.phase),
          plain(" の後に、作業ツリーに変更が残りました。"),
        ],
        guidance: [
          plain("残ったパスを、既定のブランチの "),
          code(".gitignore"),
          plain(" に足してから、"),
          APPROVE,
          plain("を押してください。"),
        ],
      };
    case "changed":
      return {
        summary: [
          plain("案を作った後に、既定のブランチで次のパスが変わりました。"),
        ],
        guidance: [
          plain("古い中身から作った案なので、"),
          REDRAFT,
          plain("で作り直してください。"),
        ],
      };
    case "interrupted":
      return {
        summary: [plain("確かめが途中で止まりました。")],
        guidance: [APPROVE, plain("を押すと、流し直します。")],
      };
    case "unsynced":
      return {
        summary: [plain("既定のブランチを取り込めませんでした。")],
        guidance: RETRY,
      };
    case "publish_failed": {
      const { summary, guidance } = PUBLISH_FAILURE_TEXTS[notice.reason];
      return { summary: [plain(summary)], guidance };
    }
    case "unexpected":
      return {
        summary: [plain("確かめで思わぬ失敗が起きました。")],
        guidance: [plain("サーバーのログを確かめてください。")],
      };
  }
}

/**
 * 知らせに添えて、枠付きの箱に出す出力を決める。
 *
 * 落ちたコマンドは、出力の末尾を出す。PR にできなかったときは、サーバーが添えた詳細を出す。
 *
 * @param notice 承認待ちに戻った理由。
 * @returns 箱に出す出力。落ちたコマンドが空白しか出力しなかったときは `no_output`。出すものがなければ null。
 */
export function noticeOutput(
  notice: PreparationNotice,
): { readonly output: string } | "no_output" | null {
  if (notice.kind === "check_failed") {
    return notice.outputTail.trim() === ""
      ? "no_output"
      : { output: notice.outputTail };
  }
  if (notice.kind === "publish_failed" && notice.detail !== null) {
    return { output: notice.detail };
  }
  return null;
}

/** 落ちたコマンドが何も出力しなかったときに、空の箱の代わりに出す文。 */
export const NOTICE_NO_OUTPUT_TEXT = "コマンドは何も出力しませんでした。";

/**
 * 知らせのパスの並びを、サーバーが上限で切ったときの文。並びの後に出す。
 *
 * @param count 並べたパスの数。
 * @returns 日本語の文。
 */
export function truncatedPathsText(count: number): string {
  return `最初の ${count} 件だけを並べています。`;
}

/**
 * 準備の操作に失敗したときの、エラーのトーストの文。
 *
 * @param reason 失敗の理由。
 * @returns 日本語の文。
 */
export function preparationFailureMessage(
  reason: PreparationActionFailure["reason"],
): string {
  switch (reason) {
    case "stale":
      return PREPARATION_STALE_MESSAGE;
    case "not_found":
      return "このリポジトリは、もうプロダクトにありません。";
    case "invalid":
      return "送った値を、サーバーが受け付けませんでした。もう一度お試しください。";
    case "network":
    case "server":
      return connectionFailureMessage(reason);
  }
}
