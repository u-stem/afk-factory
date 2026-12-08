import type {
  PreparationAction,
  PreparationActionFailure,
  PreparationNotice,
  PreparationSummary,
  RepositorySummary,
} from "@/client/features/products/api/products-api";
import { approvalFailureMessage } from "@/client/lib/approval-text";
import { checkOutput, returnedNoticeSummary } from "@/client/lib/draft-text";
import {
  code,
  plain,
  quotedLabel,
  type TextPart,
} from "@/client/lib/text-parts";
import { formatMinutes, formatUsd } from "@/shared/duration";
import {
  GH_QUERY_FAILURE_TEXTS,
  GH_TOKEN_REJECTED_TEXT,
} from "@/shared/gh-failure-text";

/** リポジトリを使えない理由。設定の画面の行の使えない理由と同じ。 */
export type AccessDenial = Extract<
  NonNullable<RepositorySummary["blocker"]>,
  { kind: "access" }
>["reason"];

type FailureKind = Extract<
  PreparationSummary,
  { kind: "failed" }
>["failureKind"];

const FAILURE_TEXTS = {
  timed_out: "時間の上限に達しました。",
  budget_exceeded: "金額の上限に達しました。",
  agent_error: "エージェントが失敗しました。",
  extension_mismatch: "エージェントの起動の確かめが合いませんでした。",
  worktree_changed: "読むだけの場所が書き換えられました。",
  worktree_unavailable: "読むだけの場所を作れませんでした。",
  access_not_found: "リポジトリが GitHub で見つかりませんでした。",
  access_owner_outside:
    "リポジトリが、あなたか所属する組織の下にありませんでした。",
  access_no_push: "リポジトリに push できませんでした。",
  access_archived: "リポジトリがアーカイブされていました。",
  access_renamed:
    "リポジトリの名前が、GitHub で別のリポジトリのものになっていました。",
  access_unchecked: "GitHub でリポジトリを確かめられませんでした。",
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
 * 流せる検証がなかったときと、リポジトリを使えなかったときだけ出す。ほかの失敗は、横の「作り直す」を押せばよく、案内が要らないため。
 *
 * @param kind 失敗の種類。
 * @returns 文の片。案内がなければ null。
 */
export function draftFailureGuidance(
  kind: FailureKind,
): readonly TextPart[] | null {
  if (kind === "no_checks") {
    return [
      plain(
        "このリポジトリをプロダクトから外すか、リポジトリに検証を足してから、",
      ),
      REDRAFT,
      plain("を押してください。"),
    ];
  }
  // 案を作る前の、リポジトリの確かめで止まった。GitHub の側を直せば、作り直しで通る。確かめられなかったときは、直すものがない。
  if (kind === "access_renamed") {
    return [
      plain("リポジトリの名前が、今も同じリポジトリを指すかを確かめてから、"),
      REDRAFT,
      plain("を押してください。"),
    ];
  }
  const denial = DRAFT_ACCESS_DENIALS[kind];
  return denial === undefined ? null : accessGuidance(denial, REDRAFT);
}

// 案作りの失敗の種類のうち、リポジトリを使えない理由と同じものの、使えない理由。
const DRAFT_ACCESS_DENIALS: Partial<Record<FailureKind, AccessDenial>> = {
  access_not_found: "not_found",
  access_owner_outside: "owner_outside",
  access_no_push: "no_push",
  access_archived: "archived",
};

// 使えない理由ごとの、直し方の文。押すボタンの前に置く。
const ACCESS_FIX_LEADS = {
  not_found:
    "リポジトリが消えていないか、gh のログインで見えるかを確かめてから、",
  owner_outside:
    "gh のログインを、リポジトリの owner か、owner の組織のメンバーのユーザーにしてから、",
  no_push:
    "gh のログインのユーザーに、書き込みの権限（Write 以上）を付けてから、",
  archived: "アーカイブを解いてから、",
} as const satisfies Record<AccessDenial, string>;

/**
 * リポジトリを使えないときの、次にすることの案内。
 *
 * 直し方は、使えない理由ごとに1つの文にする。押すボタンだけが場所ごとに違う。
 * 案を作れなかった理由の案内、PR にできなかった理由の案内、設定の画面のリポジトリの行の使えない理由の案内が、同じ文を使う。
 * どの文も、案内の通りに直して、ボタンを押し直せば通る。
 *
 * @param denial 使えない理由。
 * @param button 押すボタンの名前の片(`quotedLabel`)。
 * @returns 文の片。
 */
export function accessGuidance(
  denial: AccessDenial,
  button: TextPart,
): readonly TextPart[] {
  return [plain(ACCESS_FIX_LEADS[denial]), button, plain("を押してください。")];
}

/**
 * 案作りに使った時間と金額の文(`案作り 4 分 · $0.31`)。
 *
 * 時間と金額の書き方は、実行のタブの回の見出しと同じにする(`formatMinutes`、`formatUsd`)。
 * 金額が知らされていなければ、時間だけにする。「·」の前は改行しない空白でつなぎ、「·」が行の頭に来ないようにする。
 *
 * @param usage エージェントが動いていた時間(ミリ秒)と、金額(米ドル。知らされていなければ null)。
 */
export function draftUsageText(usage: {
  readonly activeMs: number;
  readonly costUsd: number | null;
}): string {
  const time = `案作り ${formatMinutes(usage.activeMs)}`;
  return usage.costUsd === null
    ? time
    : `${time}\u00a0· ${formatUsd(usage.costUsd)}`;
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
  draft: {
    label: "案を作る",
    pending: "案作りを頼んでいます",
    spoken: "設定の案を作る",
  },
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

type PublishFailureReason = Extract<
  PreparationNotice,
  { kind: "publish_failed" }
>["reason"];

// 案内の文の中の、帯のボタンの名前。
const APPROVE = quotedLabel(PREPARATION_APPROVE_TEXT);
const REDRAFT = quotedLabel(PREPARATION_ACTION_TEXTS.redraft.label);

// CI の判断が要って止めたときの案内。判断が済めば、ファクトリーが同じ設定で確かめ直す(docs/factory/preparation.md の「コミットと PR」)。
// 判断が要るプロダクトが、この行のプロダクトとは限らないので、すべてのプロダクトで済むことを言う。
const CI_DECISION_GUIDANCE = [
  plain(
    "CI の判断が、このリポジトリを登録しているすべてのプロダクトで済むと、自動でやり直します。",
  ),
];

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
  // push の前の、リポジトリの確かめ。どれも、案内の通りに直して押し直せば通る。
  access_not_found: {
    summary: "リポジトリが GitHub で見つからないので、PR にしませんでした。",
    guidance: accessGuidance("not_found", APPROVE),
  },
  access_owner_outside: {
    summary:
      "リポジトリが、あなたか所属する組織の下にないので、PR にしませんでした。",
    guidance: accessGuidance("owner_outside", APPROVE),
  },
  access_no_push: {
    summary: "リポジトリに push できないので、PR にしませんでした。",
    guidance: accessGuidance("no_push", APPROVE),
  },
  access_archived: {
    summary: "リポジトリがアーカイブされているので、PR にしませんでした。",
    guidance: accessGuidance("archived", APPROVE),
  },
  // 押し直しが通るのは、確かめの名前の書き戻しが、試みの名前を今の名前に変えたときだけである。いつも通る「作り直す」を案内する。
  access_renamed: {
    summary:
      "この案を作ったときのリポジトリの名前が、GitHub で別のリポジトリのものになっているので、PR にしませんでした。",
    guidance: [REDRAFT, plain("で、今の名前から案を作り直してください。")],
  },
  leak_found: {
    summary: "設定のファイルに秘密の値が見つかったので、PR にしませんでした。",
    guidance: REMOVE_VALUE,
  },
  leak_scan_failed: {
    summary: "秘密の値を走査できず、PR にできませんでした。",
    guidance: RETRY,
  },
  // CI を確かめられなかったとき(詳細がある)の案内。判断が要ったときは、`CI_DECISION_GUIDANCE` を使う。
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
  Exclude<PublishFailureReason, "access_unchecked">,
  { readonly summary: string; readonly guidance: readonly TextPart[] }
>;

// gh でリポジトリを確かめられなかった理由の文と、案内。詳細は、サーバーが書く gh の失敗の種類である。
const UNCHECKED_CAUSES = {
  gh_missing: {
    cause: GH_QUERY_FAILURE_TEXTS.gh_missing,
    guidance: [
      plain("gh を入れてから、"),
      APPROVE,
      plain("を押してください。"),
    ],
  },
  gh_timeout: { cause: GH_QUERY_FAILURE_TEXTS.gh_timeout, guidance: RETRY },
  gh_network: { cause: GH_QUERY_FAILURE_TEXTS.gh_network, guidance: RETRY },
  gh_rate_limited: {
    cause: GH_QUERY_FAILURE_TEXTS.gh_rate_limited,
    guidance: [
      plain("しばらく待ってから、"),
      APPROVE,
      plain("を押してください。"),
    ],
  },
  gh_unexpected: {
    cause: GH_QUERY_FAILURE_TEXTS.gh_unexpected,
    guidance: RETRY,
  },
  gh_unauthenticated: {
    cause: "gh でログインできていません",
    guidance: [
      code("gh auth login"),
      plain("でログインしてから、"),
      APPROVE,
      plain("を押してください。"),
    ],
  },
  gh_token_rejected: {
    cause: GH_TOKEN_REJECTED_TEXT,
    guidance: [
      plain("トークンを確かめてから、"),
      APPROVE,
      plain("を押してください。"),
    ],
  },
} as const;

type UncheckedCause = keyof typeof UNCHECKED_CAUSES;

function isUncheckedCause(detail: string | null): detail is UncheckedCause {
  return detail !== null && Object.hasOwn(UNCHECKED_CAUSES, detail);
}

// 知らない値は、答えを読めなかったものとして扱う。
function uncheckedText(detail: string | null) {
  const { cause, guidance } =
    UNCHECKED_CAUSES[isUncheckedCause(detail) ? detail : "gh_unexpected"];
  return {
    summary: [
      plain(`${cause}。リポジトリを確かめられず、PR にできませんでした。`),
    ],
    guidance,
  };
}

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
        summary: returnedNoticeSummary(notice),
        guidance: [
          APPROVE,
          plain("でコマンドを直すか、"),
          REDRAFT,
          plain("で、この出力を渡して作り直させてください。"),
        ],
      };
    case "leftover":
      return {
        summary: returnedNoticeSummary(notice),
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
        summary: returnedNoticeSummary(notice),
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
      if (notice.reason === "access_unchecked") {
        return uncheckedText(notice.detail);
      }
      const { summary, guidance } = PUBLISH_FAILURE_TEXTS[notice.reason];
      return {
        summary: [plain(summary)],
        guidance:
          notice.reason === "ci_blocked" && notice.detail === null
            ? CI_DECISION_GUIDANCE
            : guidance,
      };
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
  if (notice.kind === "check_failed") return checkOutput(notice.outputTail);
  // `access_unchecked` の詳細は gh の失敗の種類で、文にして出すので、出力の欄には出さない。
  if (
    notice.kind === "publish_failed" &&
    notice.reason !== "access_unchecked" &&
    notice.detail !== null
  ) {
    return { output: notice.detail };
  }
  return null;
}

/**
 * リポジトリの準備の操作に失敗したときの、エラーのトーストの文。
 *
 * @param reason 失敗の理由。
 * @returns 日本語の文。
 */
export function preparationFailureMessage(
  reason: PreparationActionFailure["reason"],
): string {
  return approvalFailureMessage(
    reason,
    "このリポジトリは、もうプロダクトにありません。",
  );
}
