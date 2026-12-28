import type {
  RequestChangesResult,
  WorkItemStatus,
} from "@/client/features/work-items/api/work-items-api";
import {
  connectionFailureMessage,
  type FormErrors as SharedFormErrors,
  groupFieldErrors,
  NO_ERRORS,
} from "@/client/lib/form-errors";
import { requestConflictText } from "@/shared/action-conflict-text";
import { describeFieldError } from "@/shared/field-error-text";

/** 修正依頼のダイアログで、エラーを結ぶ欄の名前。欄は、依頼の内容だけである。 */
type RequestErrorField = "content";

const FIELD_ORDER = ["content"] as const satisfies readonly RequestErrorField[];

/** 修正依頼のダイアログに出すエラー。 */
export type RequestFormErrors = SharedFormErrors<RequestErrorField>;

/**
 * 修正依頼の下書きを置く localStorage のキー。タスクごとに分ける。
 *
 * @param id タスクの ID。
 * @returns localStorage のキー。
 */
export function changeRequestDraftKey(id: string): string {
  return `work-item-change-request-draft:${id}`;
}

/**
 * 保存した修正依頼の下書きを、入力に戻す。
 *
 * 下書きは、書いた文そのままである。空白だけの文は、下書きとして保存しない(`serializeChangeRequestDraft`)ので、読めない値として捨てる。
 *
 * @param saved localStorage から読んだ値。保存がなければ null。
 * @returns 入力。保存がないか、空白だけなら undefined。
 */
export function parseChangeRequestDraft(
  saved: string | null,
): string | undefined {
  return saved === null || isBlankRequest(saved) ? undefined : saved;
}

/**
 * 修正依頼の入力を、保存する文字列にする。
 *
 * @param content 入力。
 * @returns 保存する文字列。何も書いていなければ null で、保存を消すことを表す。
 */
export function serializeChangeRequestDraft(content: string): string | null {
  return isBlankRequest(content) ? null : content;
}

/**
 * 依頼の内容が、何も書いていないのと同じか。「破棄」を出すかと、下書きに保存するかを決めるのに使う。
 *
 * @param content 入力。
 * @returns 前後の空白を除いて空なら true。
 */
export function isBlankRequest(content: string): boolean {
  return content.trim() === "";
}

/**
 * 修正依頼を出した結果のうち、失敗を、ダイアログに出すエラーにする。
 *
 * 内容が決まりに合わなければ、欄の下に出す。今の状態では出せなかったことと、通信やサーバーの失敗は、保存の操作の近くに出す。
 *
 * @param failure 修正依頼を出した結果のうち、失敗のもの。
 * @returns ダイアログに出すエラー。
 */
export function requestFailureErrors(
  failure: Exclude<RequestChangesResult, { readonly ok: true }>,
): RequestFormErrors {
  switch (failure.reason) {
    case "invalid":
      return groupFieldErrors(failure.errors, FIELD_ORDER, describeFieldError);
    case "conflict":
      return { ...NO_ERRORS, form: requestConflictText(failure.conflict) };
    case "not_found":
      return { ...NO_ERRORS, form: "このタスクは見つかりません。" };
    case "network":
    case "server":
      return {
        ...NO_ERRORS,
        form: connectionFailureMessage(failure.reason),
      };
  }
}

/**
 * 修正依頼を出せなかったときに、画面を読み直すか。
 *
 * タスクがないときと、確認待ちでなくなったときは、画面が古いので、読み直して今の状態を出す。
 * 初期設定のタスクは、あとから変わらないので、読み直さない。
 *
 * @param failure 修正依頼を出した結果のうち、失敗のもの。
 */
export function reloadsAfterRequestFailure(
  failure: Exclude<RequestChangesResult, { readonly ok: true }>,
): boolean {
  if (failure.reason === "not_found") return true;
  return (
    failure.reason === "conflict" &&
    failure.conflict !== "setup_not_change_requestable"
  );
}

/**
 * 修正依頼を出せなかったときに、書きかけの下書きを捨てるか。
 *
 * タスクがないときと、確認待ちでなくなったとき、初期設定のタスクのときは、このタスクにもう依頼を出せないので、捨てる。
 * 通信やサーバーの失敗と、知らない理由は、依頼を出せるかが分からないので、残す。
 *
 * @param failure 修正依頼を出した結果のうち、失敗のもの。
 */
export function dropsDraftAfterRequestFailure(
  failure: Exclude<RequestChangesResult, { readonly ok: true }>,
): boolean {
  switch (failure.reason) {
    case "not_found":
      return true;
    case "conflict":
      return (
        failure.conflict === "not_change_requestable" ||
        failure.conflict === "setup_not_change_requestable"
      );
    case "invalid":
    case "network":
    case "server":
      return false;
  }
}

/**
 * タスクの状態から、修正依頼の下書きが、もう使われないか。
 *
 * 完了と中止のタスクと、マージ後の CI 待ちのタスク(PR はもうマージされている)には、もう依頼を出せないので、残った下書きは捨てる。
 * ほかの状態は、確認待ちに戻って依頼を出せるようになるかもしれないので、残す。
 * 例えば、別の入口(CLI など)で出した依頼で、修正の実行が動いている間である。
 *
 * @param status タスクの状態。
 */
export function isChangeRequestDraftStale(status: WorkItemStatus): boolean {
  return (
    status === "merge_checking" || status === "done" || status === "canceled"
  );
}
