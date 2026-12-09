import { countGraphemes, type Result } from "@/server/domain/validation";
import {
  DESCRIPTION_MAX_LENGTH,
  isSetupKind,
  type WorkItemKind,
  type WorkItemStatus,
} from "@/server/domain/work-item";

const CHANGE_REQUEST_ENTRY_KINDS = [
  "screen",
  "review_comment",
  "review",
  "issue_comment",
] as const;

/**
 * 依頼の中身の種別。
 *
 * - `screen`: ファクトリーの画面か CLI で打った文
 * - `review_comment`: PR の差分に付いたレビューのコメント
 * - `review`: レビューの本文
 * - `issue_comment`: PR の会話のコメント
 *
 * `change_request_entries.kind` は CHECK を付けず、この値で決める。
 */
export type ChangeRequestEntryKind =
  (typeof CHANGE_REQUEST_ENTRY_KINDS)[number];

/**
 * 値が `ChangeRequestEntryKind` かを答える。DB の種別の列は検査しないので、読み戻すときに使う。
 *
 * @param value DB から読んだ文字列。
 */
export function isChangeRequestEntryKind(
  value: string,
): value is ChangeRequestEntryKind {
  return CHANGE_REQUEST_ENTRY_KINDS.some((kind) => kind === value);
}

/** 人が頼んだことの1件。依頼は、1つ以上の中身を並び順に持つ。 */
export type ChangeRequestEntry = {
  readonly id: string;
  readonly kind: ChangeRequestEntryKind;
  /** 人が書いた文。画面で打った文は、前後の空白を除いてある。 */
  readonly body: string;
};

/** 確認待ちの PR に出した修正依頼。 */
export type ChangeRequest = {
  readonly id: string;
  readonly workItemId: string;
  /** PR を作った実行。 */
  readonly originRunId: string;
  /** 依頼の中身。並び順に、1つ以上。 */
  readonly entries: readonly ChangeRequestEntry[];
  readonly requestedAt: Date;
  /** 依頼で始めた実行。始めるまでは null。 */
  readonly runId: string | null;
  /** 取り下げた時刻。取り下げていなければ null。 */
  readonly withdrawnAt: Date | null;
};

/**
 * 画面で打つ依頼の内容が決まりに合うかを確かめる。
 *
 * 前後の空白を除いた文が、空でなく、説明と同じ上限(`DESCRIPTION_MAX_LENGTH`)に収まることを求める。
 * 上限は、書記素の数で数える。
 *
 * @param content 人が書いた依頼の内容。
 * @returns 決まりに合えば前後の空白を除いた内容を、合わなければ理由を返す。
 */
export function validateChangeRequestContent(content: string): Result<string> {
  const trimmed = content.trim();
  const length = countGraphemes(trimmed);
  if (length === 0) {
    return { ok: false, errors: [{ field: "content", code: "required" }] };
  }
  if (length > DESCRIPTION_MAX_LENGTH) {
    return {
      ok: false,
      errors: [
        { field: "content", code: "too_long", max: DESCRIPTION_MAX_LENGTH },
      ],
    };
  }
  return { ok: true, value: trimmed };
}

/**
 * 依頼を受けられない理由。名前は、API の 409 の `reason` と同じである。
 *
 * - `not_change_requestable`: 確認待ちでない
 * - `setup_not_change_requestable`: 初期設定の項目である
 * - `change_request_queued`: 実行を始めていない依頼が、すでにある
 */
export type ChangeRequestRefusal =
  | "not_change_requestable"
  | "setup_not_change_requestable"
  | "change_request_queued";

/**
 * 作業項目が、修正依頼を受けられるかを答える。
 *
 * 件数の上限は置かない。人が毎回自分で頼むので、勝手には回らないため。
 *
 * @param item 作業項目の状態と種別。
 * @param hasQueuedRequest 実行を始めていない、取り下げていない依頼が、すでにあるか。
 * @returns 受けられれば成功を、受けられなければ理由を返す。理由は、確認待ちか、種別か、並んでいる依頼の順に見る。
 */
export function judgeChangeRequest(
  item: { readonly status: WorkItemStatus; readonly kind: WorkItemKind },
  hasQueuedRequest: boolean,
):
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: ChangeRequestRefusal } {
  if (item.status !== "in_review") {
    return { ok: false, reason: "not_change_requestable" };
  }
  if (isSetupKind(item.kind)) {
    return { ok: false, reason: "setup_not_change_requestable" };
  }
  if (hasQueuedRequest) return { ok: false, reason: "change_request_queued" };
  return { ok: true };
}
