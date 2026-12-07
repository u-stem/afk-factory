/**
 * リポジトリの準備が、リポジトリを使えないと判断した理由。
 *
 * 案作りの失敗の種類と、承認待ちへ戻る知らせの理由が、同じ名前で持つ。
 * `access_not_found` から `access_archived` までは、作業項目の着手と同じ確かめ(`RepositoryDenial`)の答えである。
 * `access_renamed` は、試みの名前が、確かめたリポジトリとは別のリポジトリを指していること。
 * `access_unchecked` は、gh で確かめられなかったこと。
 */
export const ACCESS_FAILURE_REASONS = [
  "access_not_found",
  "access_owner_outside",
  "access_no_push",
  "access_archived",
  "access_renamed",
  "access_unchecked",
] as const;

export type AccessFailureReason = (typeof ACCESS_FAILURE_REASONS)[number];
