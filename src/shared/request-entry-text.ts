/**
 * 修正依頼の中身の出どころと、GitHub のコメントの受け取りの文。画面と CLI が使う。
 *
 * 依頼の中身は、人が今頼んだもの(画面か端末で打った文`screen`と、衝突の解消の依頼`conflict`)と、MCP からの依頼と、GitHub のコメントなどがある。
 * 人が今頼んだ中身には、出どころの印を出さない。
 */

import type { ChangeRequestStop, StartBlocker } from "@/shared/api-types";
import { formatReleaseTime } from "@/shared/date-format";
import { isAutomaticResolutionNotStarting } from "@/shared/pull-request-conflict-text";

/** MCP の入口からの依頼の出どころの印。利用者が判断を任せたエージェントの依頼に付く。 */
export const DELEGATED_SOURCE_LABEL = "MCP から";

// MCP の入口からの種別。サーバーの `isDelegatedEntryKind`(`server/domain/change-request.ts`)と同じ並びである。
// `shared` はサーバーの層を import できないので写している。食い違わないことは、テストが種別ごとに確かめる。
const DELEGATED_ENTRY_KINDS: readonly string[] = [
  "delegated",
  "delegated_conflict",
];

/** GitHub のコメントの出どころの印。 */
export const GITHUB_SOURCE_LABEL = "GitHub";

/** コメントを付けた差分が、その後に変わったことの印。行がなくなったコメントに付く。 */
export const OUTDATED_LABEL = "差分は変わっています";

/** レビューの指摘の出どころの印。ファクトリーが作った PR への、ファクトリーのレビューの指摘に付く。 */
export const FINDING_SOURCE_LABEL = "レビューの指摘";

/** レビューの指摘が、特定のファイルに結ばない(PR 全体への指摘)ときの場所の語。 */
export const FINDING_WHOLE_PULL_REQUEST = "PR 全体";

/**
 * 依頼の中身が、レビューの指摘かを答える。
 *
 * @param entries 依頼の中身。
 */
export function hasFindingEntry(
  entries: readonly { readonly finding?: object | null }[],
): boolean {
  return entries.some((entry) => entry.finding != null);
}

/**
 * 依頼の中身の出どころの行を、語の並びにする。画面は語を並べ、CLI は ` · ` でつなぐ。
 *
 * GitHub のコメントは、「GitHub」、場所、差分が変わった印の順に並べる。
 * レビューの指摘は、「レビューの指摘」と、場所(`path:line`。ファイルに結ばない指摘は「PR 全体」)の順に並べる。
 * MCP からの中身は、「MCP から」だけである。
 * 画面と端末で打った中身には、出どころの行がない。
 *
 * @param entry 依頼の中身の種別と出どころ。
 * @returns 語の並び。出どころの行がなければ null。
 */
export function entrySourceWords(entry: {
  readonly kind: string;
  readonly github: {
    readonly location: string | null;
    readonly outdated: boolean;
  } | null;
  readonly finding?: { readonly location: string | null } | null;
}): readonly { readonly text: string; readonly path: boolean }[] | null {
  const { kind, github, finding = null } = entry;
  if (DELEGATED_ENTRY_KINDS.includes(kind)) {
    return [{ text: DELEGATED_SOURCE_LABEL, path: false }];
  }
  if (github !== null) {
    return [
      { text: GITHUB_SOURCE_LABEL, path: false },
      ...(github.location === null
        ? []
        : [{ text: github.location, path: true }]),
      ...(github.outdated ? [{ text: OUTDATED_LABEL, path: false }] : []),
    ];
  }
  if (finding === null) return null;
  return [
    { text: FINDING_SOURCE_LABEL, path: false },
    finding.location === null
      ? { text: FINDING_WHOLE_PULL_REQUEST, path: false }
      : { text: finding.location, path: true },
  ];
}

/**
 * 依頼の中身の、画面と CLI に出す文を返す。
 *
 * レビューの指摘は、題だけを返す。本文は、指摘を書いたレビューの結果のタブにあるので、状況のタブには出さない。
 * 本文は、Markdown の源の文である。囲みの印や箇条書きの印が、そのまま画面を埋めるため。
 * エージェントに渡す文は、別である(`run-work-item-prompts.ts`)。題と本文の両方を渡す。
 *
 * @param entry 依頼の中身。
 */
export function entryText(entry: {
  readonly body: string;
  readonly finding?: { readonly title: string } | null;
}): string {
  const { finding = null } = entry;
  return finding === null ? entry.body : finding.title;
}

/** 並んでいる依頼が GitHub のコメントを含むときに、依頼の中身の下に添える文。 */
export const WITHDRAW_GITHUB_NOTE =
  "GitHub のコメントを含みます。取り消した依頼のコメントは受け取りません。";

/** コメントを含む依頼を取り消す確認のダイアログの題と説明と、押すボタンの名前。 */
export const WITHDRAW_GITHUB_CONFIRMATION = {
  title: "GitHub のコメントを含む依頼を取り消しますか",
  description:
    "取り消したコメントは受け取りません。もう一度依頼するには、修正依頼を画面か端末から出すか、GitHub に新しくコメントを書いてください。",
  confirm: "取り消す",
} as const;

/**
 * 依頼の中身に、GitHub のコメントがあるかを答える。
 *
 * @param entries 依頼の中身。
 */
export function hasGithubEntry(
  entries: readonly { readonly github: object | null }[],
): boolean {
  return entries.some((entry) => entry.github !== null);
}

// 依頼を止めているものごとの、待っているもの。修正依頼を止めないもの(レビューだけを止めるもの)は、null にする。
// 止めているものを足したときの漏れは、型が断る。着手できない理由は、修正依頼も止めるものだけを載せる。
const WAIT_OF_CAUSE = {
  repository_unavailable: "repository_unavailable",
  finding_off: "finding_off",
  finding_review_off: "finding_review_off",
  finding_label_gone: "finding_label",
  finding_label_unverified: "finding_label_unverified",
  auto_run_off: "auto_run",
  review_undecided: "review",
  usage_limited: "usage_limited",
  usage_threshold: "usage_threshold",
  repository_busy: "repository_busy",
  pull_request_busy: "pull_request_busy",
  docker_busy: "docker_busy",
  docker_not_ready: "docker_not_ready",
  docker_login_missing: "docker_login_missing",
  docker_github_login: "docker_github_login",
  paused_by_person: null,
  resume_needed: null,
  held: "held",
  update_pending: "update_pending",
  answer_needed: null,
} as const satisfies Record<
  | Exclude<ChangeRequestStop["cause"], StartBlocker>
  | "repository_busy"
  | "pull_request_busy"
  | "docker_busy"
  | "docker_not_ready"
  | "docker_login_missing"
  | "docker_github_login",
  string | null
>;

/** 並んでいる依頼が、始まらずに待っているもの(`changeRequestWaitOf`)。 */
export type ChangeRequestWait =
  | NonNullable<(typeof WAIT_OF_CAUSE)[keyof typeof WAIT_OF_CAUSE]>
  | "resolution";

function isListedCause(
  cause: ChangeRequestStop["cause"],
): cause is keyof typeof WAIT_OF_CAUSE {
  return Object.hasOwn(WAIT_OF_CAUSE, cause);
}

/**
 * 依頼を止めているものから、依頼が待っているものを決める。依頼の中身は見ない。
 *
 * @param cause サーバーが答えた、止めているもの。
 * @returns 待っているもの。修正依頼を止めないものと、知らない値では undefined。
 */
export function changeRequestWaitOfCause(
  cause: ChangeRequestStop["cause"],
): ChangeRequestWait | undefined {
  return isListedCause(cause) ? (WAIT_OF_CAUSE[cause] ?? undefined) : undefined;
}

/**
 * 並んでいる依頼が、始まらずに待っているとき、何を待っているかを決める。知らせの帯の文を選ぶのに使う。
 *
 * 何が止めているかは、サーバーが決める(詳細の応答の `changeRequest.wait`)。ここでは、その答えを読むだけである。
 *
 * - `resolution`: ファクトリーが並べた衝突の解消の依頼が、始まらない(`isAutomaticResolutionNotStarting`)。止めているものによらず、頼む操作で、人が頼んだ依頼に替えられるので、先に言う。替えた後も止めるもの(リポジトリの印、利用の上限、ほかの実行との重なり、更新の準備、更新の待ち)は、衝突の知らせが言う(`pullRequestConflictNotice`)
 * - `review`: ファクトリーが並べた、落ちた CI の修正だけの依頼が、PR のレビューとその指摘の扱いが決まるのを待っている。衝突の解消の依頼も同じものを待つが、上の `resolution` が先に当たる
 * - `repository_unavailable`: リポジトリを使ってはいけない印がある
 * - `finding_off`、`finding_review_off`: レビューの指摘だけの依頼が、設定の「指摘の自動修正」か「PR のレビュー」が切れているので始まらない
 * - `finding_label`: レビューの指摘だけの依頼が、レビューを頼んだラベルが付いていると確かめられないので始まらない(外された、PR が閉じられた、付けたのが利用者でない)
 * - `finding_label_unverified`: レビューの指摘だけの依頼の、ラベルの確かめがまだ済んでいない。ひとりでに解ける
 * - `auto_run`: 人が頼んだ中身を持たない依頼が、自動進行が切れているので始まらない
 * - `usage_threshold`、`usage_limited`: 使用率が新しく着手しない値以上か、利用の上限に達している。ひとりでに解ける
 * - `held`: 更新の準備のために、新しい作業の開始を止めている。ひとりでに解ける
 * - `update_pending`: 新しい版への自動の更新を待っている。ひとりでに解ける
 * - `repository_busy`、`pull_request_busy`、`docker_busy`: ほかの実行と重なるので、その実行が終わるまで始まらない。人の手は要らず、ひとりでに始まる
 * - `docker_not_ready`、`docker_login_missing`、`docker_github_login`: VM を使う準備が足りない。人が準備を終えると始まる
 *
 * @param request 並んでいる依頼(詳細の応答の `changeRequest`)。なければ null。`wait` は、欄を持たない古いサーバーでは undefined である。
 * @returns 待っているもの。枠を待つだけのときと、欄がないときは undefined。
 */
export function changeRequestWaitOf(
  request: {
    readonly entries: readonly { readonly kind: string }[];
    readonly willStart: boolean;
    readonly wait?: Pick<ChangeRequestStop, "cause"> | null;
  } | null,
): ChangeRequestWait | undefined {
  const cause = request?.wait?.cause;
  if (request === null || cause === undefined) return undefined;
  if (isAutomaticResolutionNotStarting(request)) return "resolution";
  return changeRequestWaitOfCause(cause);
}

/**
 * GitHub のコメントの受け取りを止めている理由の文。タスクの詳細の画面と、`afktory show` が出す。
 *
 * - `paused_limit`: 画面と CLI からの依頼を挟まずに、修正の実行が続いた(コメントだけの実行と、ファクトリーが並べた、衝突の解消と落ちた CI の修正の実行を合わせて数える)。止めるのは、コメントの受け取りと、衝突の自動の解消と、落ちた CI の自動の修正である
 * - `paused_head`: PR の先頭が、ファクトリーが最後に push したコミットと違うか、ファクトリーに push の記録がない
 * - `paused_overflow`: PR のコメントが多く、1回で読み切れない
 *
 * どちらも、画面と CLI から修正依頼は出せる。回数の上限は、文に書かない。上限は、設定の `automatedRevisionLimit` である。
 */
export const COMMENT_INTAKE_NOTICES = {
  paused_limit: {
    kind: "paused",
    title: "人の依頼を挟まない実行が続いたため止めています",
    detail:
      "GitHub のコメントの受け取りと、衝突の自動の解消と、失敗した CI の自動の修正を止めています。修正依頼か質問を出すと再開します。",
  },
  paused_head: {
    kind: "paused",
    title: "GitHub のコメントの受け取りを止めています",
    detail:
      "PR に、ファクトリーの知らないコミットがあるためです。ほかの人が push したか、古い PR のときです。直すときは、画面か端末から修正依頼を出してください。ファクトリーが次に push すると再開します。",
  },
  paused_overflow: {
    kind: "paused",
    title: "GitHub のコメントの受け取りを止めています",
    detail:
      "PR のコメントが多く、1回では読み切れないためです。読み切れるようになると再開します。修正依頼と質問は画面と端末から出せます。",
  },
} as const satisfies Record<
  "paused_limit" | "paused_head" | "paused_overflow",
  CommentIntakeNotice
>;

/**
 * GitHub のコメントの受け取りの知らせ。題と、止めた訳か待つ訳と戻し方を書いた説明からなる。
 *
 * `kind` は、知らせの重さである。止めている(`paused`)は、人が何かするまで戻らない。
 * 待っている(`waiting`)は、問い合わせの回数の上限が解ければ、何もしなくても戻る。
 */
export type CommentIntakeNotice = {
  readonly kind: "paused" | "waiting";
  readonly title: string;
  readonly detail: string;
};

/**
 * タスクの受け取りの状態から、知らせの文を決める。
 *
 * 止めているときは、止めた理由の文(`COMMENT_INTAKE_NOTICES`)を返す。
 * 受け取る状態(`active`)でも、GitHub への問い合わせを回数の上限のために控えている間は、再開の時刻を添えた、待っている文を返す。
 * 時刻の書き方は `formatReleaseTime` に従う。今日のうちなら時刻だけを書く。
 *
 * @param state 詳細の応答の `commentIntake`。
 * @param resumesAt 詳細の応答の `commentIntakeResumesAt`(ISO 8601)。控えていなければ null。
 * @param now 今の時刻。再開の時刻が今日か、過ぎたかの判断に使う。
 * @param timeZone 書く時間帯(IANA の名前)。省くと、表示する場所の時間帯。
 * @returns 知らせの種類と題と説明。受け取っていて控えてもいないときと、対象でないときは undefined。
 */
export function commentIntakeNotice(
  state:
    | "active"
    | "paused_limit"
    | "paused_head"
    | "paused_overflow"
    | null
    | undefined,
  resumesAt: string | null | undefined,
  now: Date,
  timeZone?: string,
): CommentIntakeNotice | undefined {
  if (
    state === "paused_limit" ||
    state === "paused_head" ||
    state === "paused_overflow"
  ) {
    return COMMENT_INTAKE_NOTICES[state];
  }
  if (state !== "active" || resumesAt === null || resumesAt === undefined) {
    return undefined;
  }
  const at = new Date(resumesAt);
  // 時刻が過ぎた後も、読み直すまでは古い応答が残る。待っているとは言わない。
  if (at.getTime() <= now.getTime()) return undefined;
  return {
    kind: "waiting",
    title: "GitHub のコメントの受け取りを待っています",
    detail: `GitHub への問い合わせが回数の上限に達したためです。${formatReleaseTime(at, now, timeZone)} より後に受け取りを再開します。`,
  };
}
