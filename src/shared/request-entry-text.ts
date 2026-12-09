/**
 * 修正依頼の中身の出どころと、GitHub のコメントの受け取りの文。画面と `afkctl` が使う。
 *
 * 依頼の中身は、画面か端末で打った文(`screen`)と、GitHub のコメントがある。
 * 打った文には、出どころの印を出さない。印は、GitHub のコメントにだけ付ける。
 */

/** GitHub のコメントの出どころの印。 */
export const GITHUB_SOURCE_LABEL = "GitHub";

/** コメントを付けた差分が、その後に変わったことの印。行がなくなったコメントに付く。 */
export const OUTDATED_LABEL = "差分は変わっています";

/** 並んでいる依頼が GitHub のコメントを含むときに、依頼の中身の下に添える文。 */
export const WITHDRAW_GITHUB_NOTE =
  "GitHub のコメントを含みます。取り消した依頼のコメントは、もう受け取りません。";

/** コメントを含む依頼を取り消す確認のダイアログの題と説明と、押すボタンの名前。 */
export const WITHDRAW_GITHUB_CONFIRMATION = {
  title: "GitHub のコメントを含む依頼を取り消しますか",
  description:
    "取り消したコメントは、もう受け取りません。もう一度頼むには、修正依頼を画面か端末から出すか、GitHub に新しくコメントを書いてください。",
  confirm: "取り消す",
} as const;

/** GitHub のコメントの位置。API の応答の `github` と同じ形で受ける。 */
type EntryPlace = {
  readonly path: string | null;
  readonly line: number | null;
  readonly originalLine: number | null;
  readonly startLine: number | null;
};

/**
 * GitHub のコメントを付けた場所を、`ファイル:行` の形にする。
 *
 * 複数行のコメントは `ファイル:先頭の行-末尾の行` にする。差分が変わって行がなくなったコメントは、付けたときの行を使う。
 * ファイルを持たないコメント(会話のコメントとレビューの本文)には、場所がない。
 *
 * @param github コメントの位置。
 * @returns 場所。ファイルがなければ undefined。行がなければ、ファイルだけ。
 */
export function entryLocation(github: EntryPlace): string | undefined {
  if (github.path === null) return undefined;
  const end = github.line ?? github.originalLine;
  if (end === null) return github.path;
  const start = github.startLine;
  return start === null || start === end
    ? `${github.path}:${end}`
    : `${github.path}:${start}-${end}`;
}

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

/**
 * 並んでいる依頼が、自動進行が切れているために始まらないかを答える。
 *
 * 画面と端末で打った中身を持たない依頼(GitHub のコメントだけ)は、自動進行が切れていると始まらない。
 * 打った中身を持つ依頼は、人が頼んだ作業なので、自動進行によらず始まる。
 *
 * @param entries 並んでいる依頼の中身。
 * @param autoRun 自動進行が入っているか。ファクトリーの状態が読めていなければ undefined で、始まらないとは言わない。
 */
export function waitsForAutoRun(
  entries: readonly { readonly kind: string }[],
  autoRun: boolean | undefined,
): boolean {
  return autoRun === false && !entries.some((entry) => entry.kind === "screen");
}

/**
 * GitHub のコメントの受け取りを止めている理由の文。項目の詳細の画面と、`afkctl show` が出す。
 *
 * - `paused_limit`: 画面と CLI からの依頼を挟まずに、コメントだけで修正の実行が続いた
 * - `paused_head`: PR の先頭が、ファクトリーが最後に push したコミットと違うか、ファクトリーに push の記録がない
 * - `paused_overflow`: PR のコメントが多く、1回で読み切れない
 *
 * どちらも、画面と CLI から修正依頼は出せる。回数の上限は、文に書かない。上限の SSOT は、サーバーの `AUTOMATED_REVISION_LIMIT` である。
 */
export const COMMENT_INTAKE_NOTICES = {
  paused_limit: {
    title: "GitHub のコメントの受け取りを止めています",
    detail:
      "画面と端末からの依頼を挟まずに、コメントだけで修正の実行が続いたためです。修正依頼を出すと、受け取りを再開します。",
  },
  paused_head: {
    title: "GitHub のコメントの受け取りを止めています",
    detail:
      "PR の先頭が、ファクトリーが最後に push したコミットと違うか、ファクトリーに push の記録がないためです。ほかの人が push したか、記録を持たない古い PR のときです。ファクトリーが次に push すると、再開します。修正依頼は、画面と端末から出せます。",
  },
  paused_overflow: {
    title: "GitHub のコメントの受け取りを止めています",
    detail:
      "PR のコメントが多く、1回では読み切れないためです。読み切れるようになると、再開します。修正依頼は、画面と端末から出せます。",
  },
} as const satisfies Record<
  "paused_limit" | "paused_head" | "paused_overflow",
  { readonly title: string; readonly detail: string }
>;

/**
 * 項目の受け取りの状態から、止めているときの文を決める。
 *
 * @param state 詳細の応答の `commentIntake`。
 * @returns 止めているときの題と説明。受け取っているときと、対象でないときは undefined。
 */
export function commentIntakeNotice(
  state:
    | "active"
    | "paused_limit"
    | "paused_head"
    | "paused_overflow"
    | null
    | undefined,
):
  | (typeof COMMENT_INTAKE_NOTICES)[keyof typeof COMMENT_INTAKE_NOTICES]
  | undefined {
  return state === "paused_limit" ||
    state === "paused_head" ||
    state === "paused_overflow"
    ? COMMENT_INTAKE_NOTICES[state]
    : undefined;
}
