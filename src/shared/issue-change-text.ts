/** 確認済みにする操作の名前。画面のボタンの名前になる。 */
export const ISSUE_CHANGE_ACK_LABEL = "確認済みにする";

/** 元の Issue を GitHub で開くリンクの名前。 */
export const ISSUE_CHANGE_LINK_LABEL = "GitHub で開く";

/**
 * サーバーが1回で読むコメントの数(`ISSUE_COMMENT_READ_LIMIT`、`server/domain/issue-change.ts`)。
 * 数がこれに達したときは、「以上」と出す。それより多いコメントは、数え切れないため。
 * `shared` はサーバーの層を import できないので写している。食い違わないことは、テストが確かめる。
 */
export const ISSUE_COMMENT_COUNT_CAP = 100;

/** 詳細の応答の、元の Issue の変化(`issue.changes`)。画面と CLI が同じ文を出す。 */
type IssueChangesText = {
  readonly bodyEditedAt: string | null;
  readonly newComments: number;
};

/**
 * 説明の変化を、作業項目に取り込む方法。
 *
 * - `edit`: 説明を編集する
 * - `request`: 確認待ちの PR の項目が、「修正依頼・質問」で伝える
 * - `redo`: 結果が出た調査が、やり直してから説明を編集する(結果が出た後は、説明を変えられない)
 */
export type IssueChangeTakeIn = "edit" | "request" | "redo";

const TAKE_IN_TEXT = {
  edit: "取り込むときは、説明を編集してください。",
  request: "取り込むときは、「修正依頼・質問」で伝えてください。",
  redo: "取り込むときは、やり直してから説明を編集してください。",
} as const satisfies Record<IssueChangeTakeIn, string>;

/**
 * 一覧の行に添える、元の Issue が変わったことを伝える文。
 * 何が変わったかは、行には書かない。短く、2行目の他の文の後ろに続けるため。詳しくは、詳細の知らせと、人の出番の通知の題が言う。
 */
export const ISSUE_CHANGED_ROW_TEXT = "元の Issue が変わりました";

// コメントの数。上限に達したときは、数え切れないので「以上」を添える。
function commentCountText(count: number): string {
  return count >= ISSUE_COMMENT_COUNT_CAP
    ? `${ISSUE_COMMENT_COUNT_CAP} 件以上`
    : `${count} 件`;
}

// 何が変わったかの1文。主語を持たない。
function summaryOf(bodyEdited: boolean, newComments: number): string {
  const comments = `新しいコメントが ${commentCountText(newComments)}あります`;
  if (!bodyEdited) return comments;
  return newComments === 0
    ? "本文が編集されました"
    : `本文が編集され、${comments}`;
}

// 元の Issue を主語にした題。本文の編集があれば「元の Issue の本文が…」、コメントだけなら「元の Issue に新しいコメントが…」と続ける。
function titleOf(bodyEdited: boolean, newComments: number): string {
  return `元の Issue ${bodyEdited ? "の" : "に"}${summaryOf(bodyEdited, newComments)}`;
}

/**
 * 何が変わったかを、1つの文にする。主語は、呼ぶ側が前に添える。
 *
 * 例は、「本文が編集されました」「新しいコメントが 2 件あります」「本文が編集され、新しいコメントが 2 件あります」である。
 * 変化の中身(本文と、コメントの文)は、画面にも出さない。時刻と数だけで言う。
 *
 * @param changes 本文の編集があったか(`bodyEditedAt`)と、新しいコメントの数(`newComments`)。
 * @returns 主語を持たない1文。コメントの数は「件」で言い、上限に達したときは「100 件以上」と言う。
 */
export function issueChangeSummary(changes: IssueChangesText): string {
  return summaryOf(changes.bodyEditedAt !== null, changes.newComments);
}

/**
 * 元の Issue を主語にして、何が変わったかを言う題。詳細の知らせの題と、人の出番の通知の題が、同じ文を使う。
 *
 * 例は、「元の Issue の本文が編集されました」「元の Issue に新しいコメントが 2 件あります」である。
 *
 * @param changes 本文が編集されたか(`bodyEdited`)と、新しいコメントの数(`newComments`)。人の出番の `issue_changed` が持つ値。
 * @returns 題。コメントの数は、上限に達したときに「100 件以上」と言う。
 */
export function issueChangeTitle(changes: {
  readonly bodyEdited: boolean;
  readonly newComments: number;
}): string {
  return titleOf(changes.bodyEdited, changes.newComments);
}

/**
 * 詳細に出す、元の Issue の変化の知らせ。
 *
 * 題は、何が変わったかを言う。説明は、作業項目の説明が自動では変わらないことと、取り込み方を言う。
 *
 * @param changes 詳細の応答の、元の Issue の変化。
 * @param takeIn 取り込み方。項目の状態が決める。
 * @returns 題と説明。
 */
export function issueChangeNotice(
  changes: IssueChangesText,
  takeIn: IssueChangeTakeIn,
): { readonly title: string; readonly detail: string } {
  return {
    title: titleOf(changes.bodyEditedAt !== null, changes.newComments),
    detail: `作業項目の説明は自動では変わりません。${TAKE_IN_TEXT[takeIn]}`,
  };
}

/**
 * `afkctl show` に出す、1行の知らせ。何が変わったかと、確認済みにするコマンドを言う。
 *
 * @param changes 詳細の応答の、元の Issue の変化。
 * @param command 確認済みにするコマンド。
 * @returns 端末に出す1行。
 */
export function issueChangeHint(
  changes: IssueChangesText,
  command: string,
): string {
  return `元の Issue は、${issueChangeSummary(changes)}。確認したら: ${command}`;
}
