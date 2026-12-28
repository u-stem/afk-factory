import { z } from "zod";

import { LEFTOVER_ISSUE_ACTIONS } from "@/server/domain/issue-leftover";
import { CLOSE_REASONS } from "@/server/domain/run";
import { entityId } from "@/server/presentation/entity-id";

// 「PR を閉じてやり直す」と「PR を閉じて中止にする」の本文。余計な項目を持つ本文は断る。
// 閉じた理由は必須で、値は domain の一覧から作る。
// `prNumber` は、人が確かめた PR の番号で、必須である。今の PR と違えば、サーバーは GitHub に触れずに断る。
export const closePullRequestBody = z.strictObject({
  reason: z.enum(CLOSE_REASONS),
  prNumber: z.number().int().positive(),
});

// 「完了にする」の本文。人が見た結果の実行の ID は必須である。最新の実行と違えば、サーバーは断る。余計な項目を持つ本文は断る。
export const confirmBody = z.strictObject({ runId: entityId });
// 人が読んだ結果の実行。投稿の頼みも、完了と同じく、読んでいない新しい結果に効かせない。
export const reviewPostBody = z.strictObject({ runId: entityId });

// 「確認済みにする」の本文。人が見た変化のいちばん新しい時刻(詳細の `issue.changes.latestAt`)は必須である。
// 画面を開いた後に見つけた変化を、見ないまま消さないため、サーバーは、これより新しい変化を残す。余計な項目を持つ本文は断る。
export const acknowledgeIssueChangesBody = z.strictObject({
  latestAt: z.iso.datetime(),
});

// 「続ける」の本文。画面が見せた止まりの ID は必須で、今の止まりと違えば、サーバーは断る。余計な項目を持つ本文は断る。
// 補足は、省けない文字列である。補足なしで続けるときは、空の文字列を送る。空白だけの文も、補足なしとして扱う。上限は domain が見る。
export const continueBody = z.strictObject({
  inputRequestId: entityId,
  note: z.string(),
});

// 「変更不要で完了にする」の本文。画面が見せた止まりの ID は必須で、今の止まりと違えば、サーバーは断る。余計な項目を持つ本文は断る。
// `closeIssue` は、元の Issue も閉じるか。必須の真偽である。元が Issue でないタスクに真が来ても、閉じる予定を足さず、完了にするだけである(閉じる元がないため)。
export const completeNoChangeBody = z.strictObject({
  inputRequestId: entityId,
  closeIssue: z.boolean(),
});

// マージの後に残った元の Issue を、閉じるか残すかの本文。余計な項目を持つ本文は断る。
export const leftoverIssueBody = z.strictObject({
  action: z.enum(LEFTOVER_ISSUE_ACTIONS),
});
