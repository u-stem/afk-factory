import type { ChangeRequestEntryKind } from "@/server/domain/change-request";

/** GitHub のコメントの種別。依頼の中身の種別のうち、画面で打つ `screen` 以外である。 */
export type GithubCommentKind = Exclude<ChangeRequestEntryKind, "screen">;

/**
 * 受け取り記録(`github_comments`)に書く、コメントの扱い。
 *
 * - `ingested`: 依頼にした
 * - `skipped`: 見送った。解決済みのスレッドのコメントと、本文が空か自動返信の文
 *
 * ファクトリーが書いたコメントを示す `factory_posted` は、返信を書く機能が足す。
 * `github_comments.disposition` は CHECK を付けず、この値で決める。
 */
export type GithubCommentDisposition = "ingested" | "skipped";
