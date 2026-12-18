import { z } from "zod";

import { ACCENT_IDS, type AccentId, DEFAULT_ACCENT } from "@/client/lib/accent";
import type { Theme } from "@/client/lib/theme";

/** 詳細の画面の置き場のパス。撮るときに、見本として登録した項目の ID に差し替える。 */
export const DETAIL_PATH = "/items/:id";

/** リポジトリと作業項目のあるプロダクトのページの置き場のパス。見本のプロダクトの ID に差し替える。タブを決める前の根なので、開くとタブへ置き換わる。 */
export const PRODUCT_PATH = "/products/:id";

/** リポジトリも作業項目もないプロダクトのページの置き場のパス。見本のプロダクトの ID に差し替える。 */
export const EMPTY_PRODUCT_PATH = "/products/:empty-id";

/** リポジトリのあるプロダクトの、設定の画面の置き場のパス。見本のプロダクトの ID に差し替える。 */
export const PRODUCT_SETTINGS_PATH = "/products/:id/settings";

/** リポジトリのないプロダクトの、設定の画面の置き場のパス。見本のプロダクトの ID に差し替える。 */
export const EMPTY_PRODUCT_SETTINGS_PATH = "/products/:empty-id/settings";

/** 設定のファイルがないリポジトリ(store-docs)のある「ストア」の、設定の画面の置き場のパス。見本のプロダクトの ID に差し替える。 */
export const STORE_SETTINGS_PATH = "/products/:store-id/settings";

/** 終わった項目のないプロダクト(「ブログ」)の、終了のタブの置き場のパス。ほかのタブに項目があるので、タブごとの空の文を撮る。見本のプロダクトの ID に差し替える。 */
export const PRODUCT_DONE_PATH = "/products/:id/done";

/** 「ストア」のページの置き場のパス。追加のダイアログを、プロダクトを選んだ状態で開くために使う。見本のプロダクトの ID に差し替える。 */
export const STORE_PATH = "/products/:store-id";

/** 完了と中止の項目のあるプロダクト(「ストア」)のページの、終了のタブの置き場のパス。見本のプロダクトの ID に差し替える。 */
export const STORE_DONE_PATH = "/products/:store-id/done";

/** 検証が通らずに失敗した項目の、詳細の画面の置き場のパス。流した見本の項目の ID に差し替える。 */
export const FAILED_ITEM_PATH = "/items/:failed-id";

/** PR を作って確認待ちになった項目の、詳細の画面の置き場のパス。流した見本の項目の ID に差し替える。 */
export const REVIEW_ITEM_PATH = "/items/:review-id";

/** エージェントが動いている途中の項目の、詳細の画面の置き場のパス。流した見本の項目の ID に差し替える。 */
export const RUNNING_ITEM_PATH = "/items/:running-id";

/** 設定のファイルがなく、着手できない印の付いた待機中の項目の、状況のタブの置き場のパス。実行がまだない本文の上の、知らせの帯(着手できない理由と「プロダクトの設定を開く」)を撮るため。 */
export const BLOCKED_RUNS_PATH = "/items/:blocked-id/runs";

/** PR を作って確認待ちになった、初期設定の項目の、状況のタブの置き場のパス。普通の項目と同じ段階の並びで出ることを撮るため。 */
export const SETUP_RUNS_PATH = "/items/:setup-id/runs";

/**
 * PR が既定のブランチと衝突している、確認待ちの項目の、状況のタブの置き場のパス。知らせの「衝突の解消を頼む」を撮る。
 *
 * 見本の流れの最後(`data: "revising"`)に、衝突の解消を頼んだ後の知らせも撮る。
 */
export const CONFLICT_RUNS_PATH = "/items/:conflict-id/runs";

/**
 * PR がマージされ、マージのコミットの CI が終わらない項目の、詳細の画面の置き場のパス。
 * 状態「マージ後の CI 待ち」と、右の欄の「マージ後」の行(「CI を待っています」)を撮る。操作の帯には、何も出ない。
 */
export const POST_MERGE_WAITING_ITEM_PATH = "/items/:post-merge-waiting-id";

/**
 * PR がマージされ、マージのコミットの CI が失敗した項目の、詳細の画面の置き場のパス。
 * 知らせの帯と、右の欄の「マージ後」の行(「CI が失敗しました」)と、操作の帯の「完了にする」を撮る。
 */
export const POST_MERGE_FAILED_ITEM_PATH = "/items/:post-merge-failed-id";

/** `POST_MERGE_FAILED_ITEM_PATH` の項目の、状況のタブの置き場のパス。知らせの帯の「マージの後の CI が失敗しました。…」を撮る。 */
export const POST_MERGE_FAILED_RUNS_PATH = "/items/:post-merge-failed-id/runs";

/**
 * PR を作る前に、変更をレビューされた、確認待ちの項目の、状況のタブの置き場のパス。回の中の「PR 前のレビュー」の1行と、指摘の一覧を撮る。
 *
 * 見本の流れが、設定の「PR 前のレビュー」を入れた間に、この項目だけを流す。
 */
export const PRE_PR_REVIEW_RUNS_PATH = "/items/:pre-pr-review-id/runs";

/**
 * 要件の門で止まって、人の承認を待つ項目の、状況のタブの置き場のパス。「要件の確認」の節と、知らせの帯を撮る。
 *
 * 見本の流れが、要件を書かせ、承認しないまま残す。
 */
export const REQUIREMENTS_GATE_RUNS_PATH = "/items/:requirements-gate-id/runs";

/**
 * 設計から始めるパターンの、確認待ちの項目の置き場のパス。説明のタブで、右の欄の「パターン」の行を撮る。
 *
 * 見本の流れが、この項目だけを流す。設計を書いてから、実装し、PR を作る。
 */
export const DESIGN_FIRST_ITEM_PATH = "/items/:design-first-id";

/** 設計から始めるパターンの項目の、状況のタブの置き場のパス。段階の並びの「設計」と、回の中の「設計」の行を撮る。 */
export const DESIGN_FIRST_RUNS_PATH = "/items/:design-first-id/runs";

/**
 * 実装の前に、要件と設計の両方を書く項目の、説明のタブの置き場のパス。右の欄の「実装の前に」の行(「要件、設計」)を撮る。
 *
 * この項目は、設計の門で止まって、人の承認を待つ(`DESIGN_GATE_RUNS_PATH`)。
 */
export const DESIGN_GATE_ITEM_PATH = "/items/:design-gate-id";

/**
 * 設計の門で止まって、人の承認を待つ項目の、状況のタブの置き場のパス。「設計の確認」の節と、知らせの帯を撮る。
 *
 * この項目は、要件と設計の両方を書くパターンである。見本の流れが、要件を書かせて承認し、設計を書かせて、承認しないまま残す。
 * 回には、承認した要件の行が残り、設計の確認の節が、設計を開いて出す。
 */
export const DESIGN_GATE_RUNS_PATH = "/items/:design-gate-id/runs";

/**
 * 設計を、人が注文を添えて書き直させた項目の、状況のタブの置き場のパス。
 * 書き直させた最初の回(結果は「設計をやり直し」)と、注文を添えた新しい回と、書き直した設計の「設計の確認」の節を撮る。
 *
 * 見本の流れが、設計の門で止めてから、画面の操作と同じ API でやり直しを頼み、書き直した設計の門で、承認しないまま残す。
 */
export const DESIGN_REDONE_RUNS_PATH = "/items/:design-redone-id/runs";

/** 設定のファイルの形が正しくなく、着手できない印の付いた待機中の項目の、状況のタブの置き場のパス。知らせの帯の、誤りの場所の並びを撮るため。 */
export const INVALID_CONFIG_RUNS_PATH = "/items/:invalid-config-id/runs";

/** 登録の後に権限を外したリポジトリを使う、待機中の項目の、状況のタブの置き場のパス。知らせの帯の「リポジトリに push できません」を撮るため。 */
export const NO_PUSH_RUNS_PATH = "/items/:no-push-id/runs";

/** ワークフローの変更で、push の前に一時停止にした項目の、状況のタブの置き場のパス。「ワークフローの変更」の節と差分を撮るため。 */
export const CI_FILES_RUNS_PATH = "/items/:ci-files-id/runs";

/** 失敗した項目の、状況のタブの置き場のパス。2回の失敗の回の並びを撮る。 */
export const FAILED_RUNS_PATH = "/items/:failed-id/runs";

/** 確認待ちの項目の、状況のタブの置き場のパス。成功した回(開けない回)を撮る。同じ PR は右の欄にだけ出る。 */
export const REVIEW_RUNS_PATH = "/items/:review-id/runs";

/** 進行中の項目の、状況のタブの置き場のパス。進行中の回の段階の並びを撮る。 */
export const RUNNING_RUNS_PATH = "/items/:running-id/runs";

/** 確認待ちの項目の、作業ログのタブの置き場のパス。起動が2つの、終わったログ(文、考え、道具、エラーの結果、省かれた結果、サブエージェントの中の行)を撮る。 */
export const REVIEW_LOG_PATH = "/items/:review-id/log";

/** 進行中の項目の、作業ログのタブの置き場のパス。結果をまだ返していない道具の行(「結果待ち」)を撮る。 */
export const RUNNING_LOG_PATH = "/items/:running-id/log";

/** 修正の依頼を3回続けて出した項目の、作業ログのタブの置き場のパス。実行が複数あるので、回を選ぶ欄を撮る。 */
export const REVISED_LOG_PATH = "/items/:revised-id/log";

/** 利用者が一時停止した項目の、詳細の画面の置き場のパス。流した見本の項目の ID に差し替える。 */
export const PAUSED_ITEM_PATH = "/items/:paused-id";

/** 一時停止した項目の、状況のタブの置き場のパス。一時停止した回と、止まった段階の印を撮る。 */
export const PAUSED_RUNS_PATH = "/items/:paused-id/runs";

/**
 * ファクトリーが止まって一時停止になった項目の、状況のタブの置き場のパス。「ファクトリーが止まりました · 自動で再開します」を撮る。
 *
 * 項目は、見本の流れの最後(`data: "revising"`)に、修正の実行が枠を取っている間だけ足す。撮るのは、その画面だけである。
 */
export const STOPPED_RUNS_PATH = "/items/:stopped-id/runs";

/** 利用者が中止した項目の、詳細の画面の置き場のパス。中止の状態と「やり直す」を撮る。 */
export const CANCELED_ITEM_PATH = "/items/:canceled-id";

/** PR を閉じて中止になった項目の、状況のタブの置き場のパス。閉じた理由を選んだ回を撮る。 */
export const CLOSED_RUNS_PATH = "/items/:closed-id/runs";

/** 修正の依頼を3回続けて出した、確認待ちの項目の、詳細の画面の置き場のパス。依頼のダイアログに、修正が続いているという添え書きが出ることを撮るため。流した見本の項目の ID に差し替える。 */
export const REVISED_ITEM_PATH = "/items/:revised-id";

/** 修正の依頼を3回続けて出した項目の、状況のタブの置き場のパス。修正の実行の回と、頼んだことを撮る。 */
export const REVISED_RUNS_PATH = "/items/:revised-id/runs";

/** 最新の修正の実行が、ブランチの食い違いで失敗した、確認待ちの項目の、状況のタブの置き場のパス。知らせの帯と、失敗した修正の回を撮る。 */
export const FAILED_REVISION_RUNS_PATH = "/items/:failed-revision-id/runs";

/**
 * 修正の依頼が並んでいる、確認待ちの項目の、状況のタブの置き場のパス。知らせの帯と、「修正待ち」の回を撮る。
 *
 * 見本の流れの最後(`data: "revising"`)に、同じ項目の依頼が始まり、修正の実行が進行中の画面も撮る。
 */
export const REVISION_RUNS_PATH = "/items/:revision-id/runs";

/**
 * 質問に、コミットを足さずに答えた修正の実行がある項目の、状況のタブの置き場のパス。依頼の下の「回答」を撮る。
 *
 * 項目は、答えた後に、PR がマージされて完了になる。
 */
export const ANSWERED_RUNS_PATH = "/items/:answered-id/runs";

/**
 * 頼みを見送った修正の実行がある項目の、状況のタブの置き場のパス。依頼の下の「見送り」を撮る。
 *
 * 項目は、見送った後に、PR が閉じられて中止になる。
 */
export const DECLINED_RUNS_PATH = "/items/:declined-id/runs";

/**
 * 後から不具合が見つかった、完了の項目の、詳細の画面の置き場のパス。右の欄の「見つかった不具合」の行を撮る。
 *
 * 項目は、質問に答えた後に、PR がマージされて完了になった `merged` である。
 * 見本の流れの本物の監査が、この項目の PR を見直すので、右の欄の「監査」の行も写る。
 */
export const CAUSE_ITEM_PATH = "/items/:cause-id";

/**
 * 完了して、マージした PR を持ち、まだ監査していない項目の、詳細の画面の置き場のパス。
 * 「…」のメニューの「監査する」を撮る(`more-menu`)。項目は、見本の DB に直に足す(`auditable-fixtures.ts`)。
 */
export const AUDITABLE_ITEM_PATH = "/items/:auditable-id";

/** 完了した項目を原因の項目として結んだ、不具合の項目の、詳細の画面の置き場のパス。右の欄の「原因の項目」の行を撮る。 */
export const DEFECT_ITEM_PATH = "/items/:defect-id";

/** 確認待ちの調査(決まった形の報告)の、詳細の画面の置き場のパス。説明のタブを、ふつうの項目の説明と並べて見るため。 */
export const INVESTIGATION_ITEM_PATH = "/items/:investigation-id";

/** 確認待ちの調査(決まった形の報告)の、調査結果のタブの置き場のパス。報告の組み方を撮る。 */
export const INVESTIGATION_RESULT_PATH = "/items/:investigation-id/result";

/** 確認待ちのレビュー(動かしてよい方式で、修正の後の再レビューに指摘がない)の、レビュー結果のタブの置き場のパス。再レビューの行と、指摘のない形を撮る。 */
export const REVIEW_RESULT_PATH = "/items/:review-result-id/result";

/** ファクトリーが作った PR のレビュー(指摘が3件、直された後の再レビューに指摘がない)の、状況のタブの置き場のパス。回の下の、指摘を元の項目の修正に渡した1行と、修正の後の再レビューの行を撮る。 */
export const REVIEW_RESULT_RUNS_PATH = "/items/:review-result-id/runs";

/** 確認待ちのレビュー(読むだけの方式で、指摘がない)の、レビュー結果のタブの置き場のパス。動かしていないことと、指摘のない形を撮る。 */
export const REVIEW_READ_ONLY_RESULT_PATH =
  "/items/:review-read-only-id/result";

/** 確認待ちのレビュー(ほかの人の PR で、ログインしているユーザーの未送信のレビューが既にある)の、レビュー結果のタブの置き場のパス。投稿が待っている状態を撮る。 */
export const REVIEW_WAITING_RESULT_PATH = "/items/:review-waiting-id/result";

/** 確認待ちのレビュー(作業のフォルダの外を読み、投稿を止めた)の、レビュー結果のタブの置き場のパス。止めた状態を撮る。 */
export const REVIEW_HELD_RESULT_PATH = "/items/:review-held-id/result";

/** 確認待ちのレビュー(「レビューの投稿」を切ってから足した)の、レビュー結果のタブの置き場のパス。投稿の記録がない状態を撮る。 */
export const REVIEW_OFF_RESULT_PATH = "/items/:review-off-id/result";

/** 確認待ちのレビュー(ファクトリーが前に書いた下書きが、GitHub に残っている)の、レビュー結果のタブの置き場のパス。待っている状態の、もう1つの文を撮る。 */
export const REVIEW_FACTORY_DRAFT_RESULT_PATH =
  "/items/:review-factory-draft-id/result";

/** 確認待ちのレビュー(書いた下書きを、利用者が捨てた)の、レビュー結果のタブの置き場のパス。捨てられた状態を撮る。 */
export const REVIEW_DISCARDED_RESULT_PATH =
  "/items/:review-discarded-id/result";

/** 確認待ちのレビュー(コードを動かすつもりが、動かさずに終え、書いた)の、レビュー結果のタブの置き場のパス。止まったレビューの書き方を撮る。 */
export const REVIEW_STOPPED_RESULT_PATH = "/items/:review-stopped-id/result";

/** 確認待ちのレビュー(読む道具を1回も呼ばず、読んだ場所を確かめられない)の、レビュー結果のタブの置き場のパス。止めた状態を撮る。 */
export const REVIEW_UNCONFIRMED_RESULT_PATH =
  "/items/:review-unconfirmed-id/result";

/** 確認待ちのレビュー(返信で、続けて3回、再レビューを始めた)の、レビュー結果のタブの置き場のパス。返信で始めた再レビューの行と、上限に達した行を撮る。 */
export const REVIEW_CAPPED_RESULT_PATH = "/items/:review-capped-id/result";

/** 確認待ちのレビュー(返信で、続けて3回、再レビューを始めた)の、状況のタブの置き場のパス。いちばん新しい回の下の、上限に達した一行を撮る。 */
export const REVIEW_CAPPED_RUNS_PATH = "/items/:review-capped-id/runs";

/** 再レビューを待つ待機中のレビューの、状況のタブの置き場のパス。知らせの帯の、再レビューを待っている文を撮る。 */
export const REVIEW_PENDING_RUNS_PATH = "/items/:review-pending-id/runs";

/** PR がマージされて、ファクトリーが完了にしたレビューの、状況のタブの置き場のパス。知らせの帯の、完了の理由の文を撮る。 */
export const REVIEW_FINISHED_RUNS_PATH = "/items/:review-finished-id/runs";

/** 指摘がなく、書き終えて、ファクトリーが完了にしたレビューの、状況のタブの置き場のパス。知らせの帯の、完了の理由の文を撮る。 */
export const REVIEW_CLEAN_RUNS_PATH = "/items/:review-clean-id/runs";

/** やり直したレビュー(結果に外を指すリンクがあり、投稿を止めた)の、状況のタブの置き場のパス。結果が破棄された回の下の、投稿の状態の一行を撮る。 */
export const REVIEW_RETRIED_RUNS_PATH = "/items/:review-retried-id/runs";

/** 確認待ちの調査の、状況のタブの置き場のパス。成功した回の下の、調査結果への一行を撮る。 */
export const INVESTIGATION_RUNS_PATH = "/items/:investigation-id/runs";

/** 確認待ちの調査(決まった形で書けなかった報告)の、調査結果のタブの置き場のパス。平文だけの本文を撮る。 */
export const INVESTIGATION_PLAIN_RESULT_PATH =
  "/items/:investigation-plain-id/result";

/** 完了にした調査(確かめていないことを持たない報告)の、調査結果のタブの置き場のパス。完了の状態と、項目のない節を出さない形を撮る。 */
export const INVESTIGATION_DONE_RESULT_PATH =
  "/items/:investigation-done-id/result";

/** 確認待ちの調査(報告が上限を超えて切られた)の、調査結果のタブの置き場のパス。末尾の「長いため一部を省いています。」を撮る。 */
export const INVESTIGATION_LONG_RESULT_PATH =
  "/items/:investigation-long-id/result";

/** 報告で失敗した調査の、状況のタブの置き場のパス。止まった段階(報告)と、失敗の文を撮る。 */
export const INVESTIGATION_FAILED_RUNS_PATH =
  "/items/:investigation-broken-id/runs";

/** 検証が通らずに、問いを書いて止まった項目(入力待ち)の、状況のタブの置き場のパス。入力を求めるカードと、止まった回を撮る。 */
export const AWAITING_INPUT_RUNS_PATH = "/items/:awaiting-input-id/runs";

/** 検証が通らずに、問いを書いて止まった項目(入力待ち)の、作業ログのタブの置き場のパス。実装と、2回の直しの、3つの起動の区切りを撮る。 */
export const AWAITING_INPUT_LOG_PATH = "/items/:awaiting-input-id/log";

/** 検証が通らず、残りの金額が足りずに直しを始めなかった項目(入力待ち)の、状況のタブの置き場のパス。知らせの帯の、直しを始めなかった文と、費用の行を撮る。 */
export const CHECKS_REPEAT_RUNS_PATH = "/items/:checks-repeat-id/runs";

/** コミットのメッセージに閉じる語を書いて止まった項目(入力待ち)の、状況のタブの置き場のパス。入力を求めるカードの、人の確認が要る変更に写る、閉じる Issue の参照を撮る。 */
export const CLOSING_STOP_RUNS_PATH = "/items/:closing-stop-id/runs";

/** 何もコミットせず、変更は要らないと結論して止まった項目(入力待ち)の、状況のタブの置き場のパス。入力を求めるカードの、「変更不要で完了にする」と「続ける」の2つのボタンを撮る。 */
export const UNCHANGED_STOP_RUNS_PATH = "/items/:unchanged-stop-id/runs";

/** 変更不要で完了にした項目の、状況のタブの置き場のパス。知らせの帯の、完了の理由を撮る。 */
export const NO_CHANGE_DONE_RUNS_PATH = "/items/:no-change-done-id/runs";

/** 変更は要らないと結論して止まった、Issue から足した項目(入力待ち)の、状況のタブの置き場のパス。入力を求めるカードの、「元の Issue も閉じる」のチェックボックスを撮る。 */
export const ISSUE_UNCHANGED_STOP_RUNS_PATH =
  "/items/:issue-unchanged-stop-id/runs";

/** 元の Issue も閉じて、変更不要で完了にした項目の、状況のタブの置き場のパス。知らせの帯の、元の Issue も閉じた文を撮る。 */
export const ISSUE_NO_CHANGE_DONE_RUNS_PATH =
  "/items/:issue-no-change-done-id/runs";

/** MCP の入口から足した(保留の)項目の、詳細の画面の置き場のパス。「追加元」の行を撮るため。 */
export const MCP_ITEM_PATH = "/items/:mcp-id";

/** 同じ失敗が繰り返されて、ファクトリーが保留で足した、改善の提案の詳細の画面の置き場のパス。「追加元」の行に、「改善の提案」が写る。 */
export const IMPROVEMENT_ITEM_PATH = "/items/:improvement-id";

/** マージされた PR を見直すために、ファクトリーが調査の項目として足した、監査の詳細の画面の置き場のパス。「追加元」の行に、「監査」が写る。 */
export const AUDIT_ITEM_PATH = "/items/:audit-id";

/** 結果が出て確認待ちになった監査の、調査結果のタブの置き場のパス。「指摘あり」と、重さ付きの指摘を撮る。 */
export const AUDIT_RESULT_PATH = "/items/:audit-id/result";

/** 「問題なし」で、ファクトリーが完了にした監査の、状況のタブの置き場のパス。知らせの帯の、完了の理由の文を撮る。 */
export const AUDIT_CLEAN_RUNS_PATH = "/items/:audit-clean-id/runs";

/** 「問題なし」で、ファクトリーが完了にした監査の、調査結果のタブの置き場のパス。調査内容のない報告と、完了の状態を撮る。 */
export const AUDIT_CLEAN_RESULT_PATH = "/items/:audit-clean-id/result";

/** ファクトリー側の指摘だけで、改善案に記録して、ファクトリーが完了にした監査の、状況のタブの置き場のパス。知らせの帯の、完了の理由の文を撮る。 */
export const AUDIT_RECORDED_RUNS_PATH = "/items/:audit-recorded-id/runs";

/** ファクトリー側の指摘だけで、改善案に記録して、ファクトリーが完了にした監査の、調査結果のタブの置き場のパス。指摘のある報告と、完了の状態を撮る。 */
export const AUDIT_RECORDED_RESULT_PATH = "/items/:audit-recorded-id/result";

/** GitHub の Issue から足した(プロダクトとリポジトリが決まった)項目の、詳細の画面の置き場のパス。「追加元」の行と、元の Issue へのリンクを撮るため。 */
export const ISSUE_ITEM_PATH = "/items/:issue-id";

/** GitHub の Issue から足した(プロダクトが未定の)項目の、詳細の画面の置き場のパス。同じラベルを分け合うリポジトリの Issue を撮るため。 */
export const ISSUE_UNDECIDED_ITEM_PATH = "/items/:issue-undecided-id";

/** ファクトリーが、要件から始める流れを、理由つきで選んだ、GitHub の Issue の項目の、詳細の画面の置き場のパス。「実装の前に」の行の下に、理由が写る。 */
export const FLOW_CHOSEN_ITEM_PATH = "/items/:flow-chosen-id";

/** ファクトリーが、要件から始める流れを、理由なしで選んだ、GitHub の Issue の項目の、詳細の画面の置き場のパス。「ファクトリーが選びました」だけが写る。 */
export const FLOW_NO_REASON_ITEM_PATH = "/items/:flow-no-reason-id";

/** 誰も流れを選んでいない、GitHub の Issue の項目の、詳細の画面の置き場のパス。編集のダイアログの「ファクトリーに任せる」を撮るため。 */
export const FLOW_UNJUDGED_ITEM_PATH = "/items/:flow-unjudged-id";

/** 人が、設計から始める流れを選んだ、GitHub の Issue の項目の、詳細の画面の置き場のパス。編集のダイアログの「ファクトリーに任せる」が、切れた形で写る。 */
export const FLOW_HUMAN_ITEM_PATH = "/items/:flow-human-id";

/** ファクトリーが判断を試みて、何も選べなかった、GitHub の Issue の項目の、詳細の画面の置き場のパス。編集のダイアログの「ファクトリーに任せる」が、切れた形で写り、入れると添え書きが出る。 */
export const FLOW_JUDGED_NOTHING_ITEM_PATH = "/items/:flow-judged-nothing-id";

/** GitHub の Issue から足した(プロダクトとリポジトリが決まった)項目で、足した後に本文が編集され、コメントが付いた項目の、状況のタブの置き場のパス。元の Issue の変更の知らせを撮るため。 */
export const ISSUE_CHANGES_RUNS_PATH = "/items/:issue-changes-id/runs";

/** GitHub の Issue から足した項目のうち、着手する前に Issue が閉じられて、ファクトリーが中止にした項目の、状況のタブの置き場のパス。中止の理由の帯を撮るため。 */
export const ISSUE_CLOSED_RUNS_PATH = "/items/:issue-closed-id/runs";

// 撮る画面、テーマ、幅の標準の一式。幅は広い画面とスマホ。
const PATHS = [
  // 一覧の根(開くとタブへ置き換わる)と、4つのタブ。
  "/",
  "/attention",
  "/auto",
  "/held",
  "/done",
  DETAIL_PATH,
  PRODUCT_PATH,
  PRODUCT_DONE_PATH,
  EMPTY_PRODUCT_PATH,
  PRODUCT_SETTINGS_PATH,
  EMPTY_PRODUCT_SETTINGS_PATH,
  STORE_SETTINGS_PATH,
  STORE_PATH,
  STORE_DONE_PATH,
  FAILED_ITEM_PATH,
  REVIEW_ITEM_PATH,
  RUNNING_ITEM_PATH,
  BLOCKED_RUNS_PATH,
  INVALID_CONFIG_RUNS_PATH,
  NO_PUSH_RUNS_PATH,
  SETUP_RUNS_PATH,
  CONFLICT_RUNS_PATH,
  POST_MERGE_WAITING_ITEM_PATH,
  POST_MERGE_FAILED_ITEM_PATH,
  POST_MERGE_FAILED_RUNS_PATH,
  PRE_PR_REVIEW_RUNS_PATH,
  REQUIREMENTS_GATE_RUNS_PATH,
  DESIGN_FIRST_ITEM_PATH,
  DESIGN_FIRST_RUNS_PATH,
  DESIGN_GATE_ITEM_PATH,
  DESIGN_GATE_RUNS_PATH,
  DESIGN_REDONE_RUNS_PATH,
  CI_FILES_RUNS_PATH,
  FAILED_RUNS_PATH,
  REVIEW_RUNS_PATH,
  RUNNING_RUNS_PATH,
  REVIEW_LOG_PATH,
  RUNNING_LOG_PATH,
  REVISED_LOG_PATH,
  PAUSED_ITEM_PATH,
  PAUSED_RUNS_PATH,
  STOPPED_RUNS_PATH,
  CANCELED_ITEM_PATH,
  CLOSED_RUNS_PATH,
  REVISED_ITEM_PATH,
  REVISED_RUNS_PATH,
  FAILED_REVISION_RUNS_PATH,
  REVISION_RUNS_PATH,
  ANSWERED_RUNS_PATH,
  DECLINED_RUNS_PATH,
  CAUSE_ITEM_PATH,
  AUDITABLE_ITEM_PATH,
  DEFECT_ITEM_PATH,
  INVESTIGATION_ITEM_PATH,
  INVESTIGATION_RESULT_PATH,
  INVESTIGATION_RUNS_PATH,
  INVESTIGATION_PLAIN_RESULT_PATH,
  INVESTIGATION_DONE_RESULT_PATH,
  INVESTIGATION_LONG_RESULT_PATH,
  INVESTIGATION_FAILED_RUNS_PATH,
  REVIEW_RESULT_PATH,
  REVIEW_RESULT_RUNS_PATH,
  REVIEW_READ_ONLY_RESULT_PATH,
  REVIEW_WAITING_RESULT_PATH,
  REVIEW_HELD_RESULT_PATH,
  REVIEW_OFF_RESULT_PATH,
  REVIEW_FACTORY_DRAFT_RESULT_PATH,
  REVIEW_DISCARDED_RESULT_PATH,
  REVIEW_STOPPED_RESULT_PATH,
  REVIEW_UNCONFIRMED_RESULT_PATH,
  REVIEW_CAPPED_RESULT_PATH,
  REVIEW_CAPPED_RUNS_PATH,
  REVIEW_PENDING_RUNS_PATH,
  REVIEW_FINISHED_RUNS_PATH,
  REVIEW_CLEAN_RUNS_PATH,
  REVIEW_RETRIED_RUNS_PATH,
  AWAITING_INPUT_RUNS_PATH,
  AWAITING_INPUT_LOG_PATH,
  CHECKS_REPEAT_RUNS_PATH,
  CLOSING_STOP_RUNS_PATH,
  UNCHANGED_STOP_RUNS_PATH,
  NO_CHANGE_DONE_RUNS_PATH,
  ISSUE_UNCHANGED_STOP_RUNS_PATH,
  ISSUE_NO_CHANGE_DONE_RUNS_PATH,
  MCP_ITEM_PATH,
  IMPROVEMENT_ITEM_PATH,
  AUDIT_ITEM_PATH,
  AUDIT_RESULT_PATH,
  AUDIT_CLEAN_RUNS_PATH,
  AUDIT_CLEAN_RESULT_PATH,
  AUDIT_RECORDED_RUNS_PATH,
  AUDIT_RECORDED_RESULT_PATH,
  ISSUE_ITEM_PATH,
  ISSUE_UNDECIDED_ITEM_PATH,
  ISSUE_CLOSED_RUNS_PATH,
  ISSUE_CHANGES_RUNS_PATH,
  FLOW_CHOSEN_ITEM_PATH,
  FLOW_NO_REASON_ITEM_PATH,
  FLOW_UNJUDGED_ITEM_PATH,
  FLOW_HUMAN_ITEM_PATH,
  FLOW_JUDGED_NOTHING_ITEM_PATH,
  // 統計。PR のタブは、期間の既定(4週)と、ほかの2つの期間。レビューと変更とモデルと監査のタブは、既定の期間。数字は、見本の流れが作った PR とレビューのものになる。
  // 監査のタブは、見本の流れが足した監査と、過去の監査(`audit-fixtures.ts`)の数が並ぶ。
  "/stats/pull-requests",
  "/stats/pull-requests?period=7d",
  "/stats/pull-requests?period=12w",
  "/stats/reviews",
  "/stats/changes",
  "/stats/models",
  "/stats/audits",
  // 改善案。期間で絞らない。見本の流れが足した監査と、過去の監査(`audit-fixtures.ts`)の案が、すべて並ぶ。
  "/proposals",
  "/settings",
  "/settings/agent",
  "/settings/github",
  "/settings/notifications",
  "/settings/mcp",
  "/nope",
] as const;
const THEMES = ["light", "dark"] as const satisfies readonly Theme[];
const WIDTHS = [1280, 390] as const;

type Path = (typeof PATHS)[number];

// 見本を登録する前にも撮る画面。0件のときの表示を確かめるため。
// 一覧は、どのタブも作業項目が0件になる。根は、要対応が空なので、自動のタブへ置き換わる。
// 統計は、5つのタブとも、数えたものがない期間の表示を撮る。監査のタブは、設定が切で、監査がない表示になる。
// 改善案は、設定が切で、案がない表示になる。
const EMPTY_STATE_PATHS: readonly Path[] = [
  "/",
  "/attention",
  "/auto",
  "/held",
  "/done",
  "/stats/pull-requests",
  "/stats/reviews",
  "/stats/changes",
  "/stats/models",
  "/stats/audits",
  "/proposals",
];

/** 見本として登録したものの ID。置き場のパスを差し替えるのに使う。 */
export type SeededIds = {
  readonly workItem: string;
  readonly causeItem: string;
  readonly auditableItem: string;
  readonly defectItem: string;
  readonly product: string;
  readonly emptyProduct: string;
  readonly storeProduct: string;
  readonly failedItem: string;
  readonly reviewItem: string;
  readonly runningItem: string;
  readonly blockedItem: string;
  readonly invalidConfigItem: string;
  readonly noPushItem: string;
  readonly setupItem: string;
  readonly conflictItem: string;
  readonly postMergeWaitingItem: string;
  readonly postMergeFailedItem: string;
  readonly prePrReviewItem: string;
  readonly requirementsGateItem: string;
  readonly designFirstItem: string;
  readonly designGateItem: string;
  readonly designRedoneItem: string;
  readonly ciFilesItem: string;
  readonly pausedItem: string;
  readonly stoppedItem: string;
  readonly canceledItem: string;
  readonly closedItem: string;
  readonly mcpItem: string;
  readonly improvementItem: string;
  readonly auditItem: string;
  readonly auditCleanItem: string;
  readonly auditRecordedItem: string;
  readonly issueItem: string;
  readonly issueUndecidedItem: string;
  readonly issueClosedItem: string;
  readonly answeredItem: string;
  readonly declinedItem: string;
  readonly revisedItem: string;
  readonly failedRevisionItem: string;
  readonly revisionItem: string;
  readonly investigationItem: string;
  readonly investigationPlainItem: string;
  readonly investigationDoneItem: string;
  readonly investigationLongItem: string;
  readonly investigationBrokenItem: string;
  readonly awaitingInputItem: string;
  readonly checksRepeatItem: string;
  readonly closingStopItem: string;
  readonly unchangedStopItem: string;
  readonly noChangeDoneItem: string;
  readonly issueUnchangedStopItem: string;
  readonly issueNoChangeDoneItem: string;
  readonly flowChosenItem: string;
  readonly flowNoReasonItem: string;
  readonly flowUnjudgedItem: string;
  readonly flowHumanItem: string;
  readonly flowJudgedNothingItem: string;
  readonly reviewResultItem: string;
  readonly reviewReadOnlyItem: string;
  readonly reviewWaitingItem: string;
  readonly reviewHeldItem: string;
  readonly reviewOffItem: string;
  readonly reviewFactoryDraftItem: string;
  readonly reviewDiscardedItem: string;
  readonly reviewStoppedItem: string;
  readonly reviewUnconfirmedItem: string;
  readonly reviewCappedItem: string;
  readonly reviewCleanItem: string;
};

/**
 * 撮る前に、ページで行う操作。決まった操作だけを名前で選べる。
 *
 * - `add-config-missing`: 追加のダイアログを開き、設定のファイルがなく、初期設定が進んでいないリポジトリ(store-docs)を選ぶ
 * - `add-setup-in-progress`: 追加のダイアログを開き、初期設定が進んでいるリポジトリ(store-site)を選ぶ
 * - `add-investigation`: 追加のダイアログを開き、設定のファイルがないリポジトリ(store-docs)を選んでから、種別の「調査」を選ぶ
 * - `add-bug`: 追加のダイアログを開き、リポジトリ(store-web)を選んでから、種別の「不具合」を選ぶ。「原因の項目」の欄が、選ぶ前の形(なし)で出る
 * - `add-bug-cause`: `add-bug` の後に、「原因の項目」の欄を押して、候補の一覧を開く。候補が読めるまで待つ
 * - `add-bug-cause-chosen`: `add-bug-cause` の後に、候補の1つ(完了した項目)を選ぶ。引き金に、選んだ項目の番号とタイトルが出る
 * - `add-bug-cause-outside`: 下書きで、一覧にない古い項目を原因に選んだ追加のダイアログを開き、「原因の項目」の欄を押して一覧を開く。選んでいる項目の行が、「なし」の次に足され、選んだ印が付く
 * - `edit-defect`: 不具合の項目の詳細で、編集のダイアログを開く(「編集」のボタンを押す)。「原因の項目」の欄に、結んだ項目が出る
 * - `edit-started`: 進行中の項目の詳細で、編集のダイアログを開く。プロダクトとリポジトリが押せない見た目で、理由の文が1つ添わる
 * - `edit-review`: 待機中のレビューの項目の状況のタブで、編集のダイアログを開く。タイトルを読むだけの欄にし、説明の欄がないので、広い幅でも1列の狭い枠で出る
 * - `edit-flow`: Issue から足した項目の詳細で、編集のダイアログを開く。「流れ」の欄に、「ファクトリーに任せる」が出る。入っているか、切れているかは、項目の選び手で決まる
 * - `edit-flow-off`: `edit-flow` の後に、「ファクトリーに任せる」を切る。2つのチェックボックスは、ファクトリーの選びを見せたまま、切れる。誰も選んでいない項目では、添え書きも消える
 * - `edit-flow-on`: 人が選んだ項目で、`edit-flow` の後に、「ファクトリーに任せる」を入れる。2つの文書のチェックボックスは空になり、名前の右に添え書きが出る
 * - `edit-flow-pick`: `edit-flow` の後に、「設計を書く」を入れる。「ファクトリーに任せる」は、切れる
 * - `add-preview`: 追加のダイアログを開き、リポジトリ(store-web)を選び、タイトルと説明を打って、説明の「プレビュー」のタブを選ぶ。広い幅では、プレビューが入力欄と同じ高さを埋める
 * - `add-readiness-missing`: 追加のダイアログを、プロダクトを選ばずに開き、タイトルだけを打って「不足を確かめる」を押す。ファクトリーが決める足りないもの(プロダクトが未定)と、エージェントが挙げる足りない点が並ぶ
 * - `add-readiness-ready`: 追加のダイアログを開き、リポジトリ(store-web)を選び、タイトルと説明を打って「不足を確かめる」を押す。足りないものがない答えを撮る
 * - `add-readiness-unjudged`: 追加のダイアログを、プロダクトを選ばずに開き、確かめの見本の失敗の題を打って「不足を確かめる」を押す。エージェントが判断を返せず、ファクトリーが決めた足りないものと、その理由が出る
 * - `add-readiness-stale-missing`: `add-readiness-missing` の後に、説明へ文を足す。足りないものの結果の終わりに、入力を変える前のものだと添える行が足される
 * - `add-readiness-stale`: `add-readiness-ready` の後に、説明へ文を足す。結果は残り、入力を変える前のものだと添える
 * - `request-changes`: 修正依頼のダイアログを開く(「修正依頼・質問」のボタンを押す)
 * - `more-menu`: 上の帯の「…」のメニューを開く。確認待ちでは、帯に収まらない「やり直す」が出る。監査を頼める完了の項目では、「監査する」が出る
 * - `close-and-retry`: PR を閉じてやり直す確認のダイアログを開く(「…」のメニューの「やり直す」を選ぶ)。理由は選ばない
 * - `close-and-retry-reason`: 同じダイアログを開き、閉じる理由(方針違い)を選ぶ
 * - `close-and-cancel`: PR を閉じて中止にする確認のダイアログを開く(確認待ちの「中止」のボタンを押す)。理由は選ばない
 * - `create-extension`: 拡張リポジトリを新しく作るダイアログを開く(拡張リポジトリを結んでいないプロダクトの、「新しく作る」のボタンを押す)。押さないので、偽の gh の `repo create` は、撮影では呼ばれない
 * - `log-open-tool`: 作業ログのタブで、閉じている起動の区切りをすべて開き、最初の道具の行(Grep)を開く
 * - `log-open-section`: 作業ログのタブで、最初の起動の区切り(実装)を開く。区切りは初めは閉じているので、開いた区切りの中の行と、エラーの道具の呼び出しの印が写る
 * - `log-open-notes`: 作業ログのタブで、閉じている起動の区切りをすべて開き、最初の起動の終わりの一言(失敗した呼び出し)を画面の真ん中に運ぶ
 * - `log-open-notes-context`: 同じく、2つ目の起動の終わりの一言(コンテキストが上限に近い)を画面の真ん中に運ぶ
 * - `stop-message-link`: 変更不要で完了にした項目の状況のタブで、止まりの回の「エージェントが最後に書いた文を作業ログで読む」のリンクを押す。作業ログのタブへ移り、最後の文を含む区切りが開いて、その文が見える位置に着く
 * - `input-paths-open`: 入力待ちの項目の状況のタブで、カードの「パスの一覧」のボタンをすべて押して、パスの並びを開く。「変えたファイル」の行を画面の上へ運び、見えている範囲を撮る
 * - `pre-pr-review-open`: PR 前のレビューを受けた項目の状況のタブで、回の「PR 前のレビュー」の行を押して指摘の一覧を開き、最初の指摘の本文も開く
 * - `pre-pr-review-forced`: 設定が切れていて、危険度が高いために PR 前のレビューを受けた項目の状況のタブで、最初の回を開き、その回の「PR 前のレビュー」の行を見える位置へ運ぶ
 * - `requirements-open`: 要件から始めるパターンで、PR 前のレビューを受けた項目の状況のタブで、回の「要件」の行を押して、要件を開く
 * - `requirements-redo`: 要件の確認を待つ項目の状況のタブで、「要件をやり直す」を押して、ダイアログを開き、直してほしい点を打つ
 * - `requirements-redo-from-design`: 設計の確認を待つ項目の状況のタブで、「要件からやり直す」を押して、ダイアログを開き、直してほしい点を打つ
 * - `design-open`: 設計から始めるパターンの項目の状況のタブで、回の「設計」の行を押して、設計を開く
 * - `design-redo`: 設計の確認を待つ項目の状況のタブで、「設計をやり直す」を押して、ダイアログを開き、直してほしい点を打つ
 * - `add-pattern`: 追加のダイアログを開き、リポジトリ(store-web)を選んでから、「流れ」の「設計を書く」を入れる。種別が機能、不具合、改善のときだけ、「流れ」の欄が出る
 * - `add-pattern-requirements`: 同じく、「要件を決める」を入れる。要件の行の後ろに「人の承認」が出る
 * - `add-pattern-both`: 同じく、「要件を決める」と「設計を書く」の両方を入れる。要件の行と設計の行の、それぞれの後ろに「人の承認」が出る
 * - `outline-open`: スマホの幅の調査結果のタブで、閉じた目次(「目次」のボタン)を開く
 * - `outline-jump`: 広い幅の調査結果のタブで、右の欄の目次の、2件目の調査内容の項目を押し、その見出しまでスクロールする
 * - `outline-jump-last`: 同じく、上限で切られた長い報告の、最後の調査内容の項目を押し、ページの終わりまでスクロールする
 * - `launch-choices`: 設定の「エージェント」のページで、基本のモデル(Opus)を選び、現れた「PR の本文と回答」のモデル(Haiku)と、effort(high)を選ぶ。選択欄を押して選ぶので、選ぶ操作と、作業ごとの選択欄が現れる動きも通る。画面を伸ばして、ページ全体を撮る。選んだ設定は、後の撮影にも残る
 * - `outdated-screen`: サーバーの版が、開いた後に変わった状態にして、画面の古さの知らせ(トースト)が出るまで待つ。ページの `/api/factory` の応答だけを、別のコミットに書き換える(撮影のページの中だけで、製品のコードには何も足さない)。タブは見えている印にし、人が触った印を付けるので、自動の読み込み直しの待ちの中で撮れる。戻った直後の読み込み直しは、ページから出した `visibilitychange` を数えないので起きない
 * - `update-hold`: 新しい作業の開始を止めている状態にして、ファクトリーの知らせに「更新の準備のため、新しい作業の開始を止めています」が出るまで待つ。ページの `/api/factory` の応答だけを、`hold` を持つものに書き換える(撮影のページの中だけで、製品のコードには何も足さない)。止めるのは本物では更新する側の操作なので、撮影のサーバーの状態は変えない。タブが見える状態に戻ったことにして、周期を待たずに読み直させる
 *
 * 押した後は、見えている範囲だけを撮る。ページの全体に伸ばすと、スクロールした位置が撮れない。
 * 操作の中身は `openers.ts` にある。
 */
export type Opener =
  | "add-config-missing"
  | "add-setup-in-progress"
  | "add-investigation"
  | "add-bug"
  | "add-bug-cause"
  | "add-bug-cause-chosen"
  | "add-bug-cause-outside"
  | "edit-defect"
  | "edit-started"
  | "edit-review"
  | "edit-flow"
  | "edit-flow-off"
  | "edit-flow-on"
  | "edit-flow-pick"
  | "add-preview"
  | "add-readiness-missing"
  | "add-readiness-ready"
  | "add-readiness-unjudged"
  | "add-readiness-stale"
  | "add-readiness-stale-missing"
  | "request-changes"
  | "more-menu"
  | "close-and-retry"
  | "close-and-retry-reason"
  | "close-and-cancel"
  | "create-extension"
  | "log-open-tool"
  | "log-open-section"
  | "log-open-notes"
  | "log-open-notes-context"
  | "stop-message-link"
  | "input-paths-open"
  | "pre-pr-review-open"
  | "pre-pr-review-forced"
  | "requirements-open"
  | "requirements-redo"
  | "requirements-redo-from-design"
  | "design-open"
  | "design-redo"
  | "add-pattern"
  | "add-pattern-requirements"
  | "add-pattern-both"
  | "outline-open"
  | "outline-jump"
  | "outline-jump-last"
  | "stats-pick"
  | "stats-metric"
  | "stats-scroll"
  | "audit-evidence-open"
  | "audit-linked-open"
  | "audit-dismissed-open"
  | "audit-add-open"
  | "launch-choices"
  | "outdated-screen"
  | "update-hold";

// 操作ごとの、開くページ。3つ目は、撮る幅の限り。省くと、すべての幅で撮る。
const OPENER_PAGES: readonly (readonly [
  Opener,
  Path,
  readonly number[] | undefined,
])[] = [
  // 統計の棒グラフで、最後の区切りを選んだ形。選んだ区切りの横に、吹き出しが出る。2つのタブとも撮る。
  ["stats-pick", "/stats/pull-requests?period=7d", undefined],
  ["stats-pick", "/stats/reviews", undefined],
  // 統計で、折れ線にする大きな数字(費用)を選び、最後の区切りを選んだ形。折れ線と、縦線と、吹き出しが出る。2つのタブとも撮る。
  ["stats-metric", "/stats/pull-requests?period=7d", undefined],
  ["stats-metric", "/stats/reviews", undefined],
  // 統計の「変更」のタブの表を、右の端までスクロールした形。狭い幅だけが、あふれる。
  ["stats-scroll", "/stats/changes", [390]],
  // 改善案の画面で、最初の案の「根拠」を開いた形と、「作業項目にした案」の区画を開いた形と、「見送った案」の区画を開いた形。
  ["audit-evidence-open", "/proposals", undefined],
  ["audit-linked-open", "/proposals", undefined],
  ["audit-dismissed-open", "/proposals", undefined],
  // 改善案の画面で、対応する案の行の「作業項目を足す」を押して、案から作った下書きで開いた、追加のダイアログ。
  ["audit-add-open", "/proposals", undefined],
  // 設定の「エージェント」のページで、基本のモデルと、「PR の本文と回答」のモデルと、effort を、選択欄で選んだ形。作業ごとの選択欄が現れ、説明が添わる。
  ["launch-choices", "/settings/agent", undefined],
  // サーバーの版が開いた後に変わった形。画面の古さの知らせが、画面の隅に出る。どの画面でも同じなので、作業項目の一覧(`/auto`)で撮る。
  ["outdated-screen", "/auto", undefined],
  // 新しい作業の開始を止めている形。ファクトリーの知らせに、止めていることの文が出る。どの画面でも同じなので、作業項目の一覧(`/auto`)で撮る。
  ["update-hold", "/auto", undefined],
  ["add-config-missing", STORE_PATH, undefined],
  ["add-setup-in-progress", STORE_PATH, undefined],
  ["add-investigation", STORE_PATH, undefined],
  // 「原因の項目」の欄。不具合を選ぶと現れる欄と、開いた候補の一覧と、選んだ後を、追加のダイアログで撮る。編集のダイアログは、結んだ項目が出る形を撮る。
  ["add-bug", STORE_PATH, undefined],
  ["add-bug-cause", STORE_PATH, undefined],
  ["add-bug-cause-chosen", STORE_PATH, undefined],
  ["add-bug-cause-outside", STORE_PATH, undefined],
  ["edit-defect", DEFECT_ITEM_PATH, undefined],
  // 広い幅の2つの欄に分けた並びの確かめ。説明のプレビューと、着手した項目の編集(押せないプロダクトとリポジトリ)。2つの欄は広い幅だけなので、広い幅だけで撮る。
  ["add-preview", STORE_PATH, [1280]],
  ["edit-started", RUNNING_ITEM_PATH, [1280]],
  // 説明の欄がない項目は、広い幅でも2つに分けず、狭い枠で出る。
  ["edit-review", REVIEW_PENDING_RUNS_PATH, [1280]],
  // 「流れ」の欄の、「ファクトリーに任せる」。ファクトリーが選んだ項目(入っている)、判断を待つ項目(入っている)、人が選んだ項目と、判断を試みて選べなかった項目(切れている)を撮る。
  // 切った形と、文書のチェックボックスを入れた形は、ファクトリーが選んだ項目で撮る。
  ["edit-flow", FLOW_CHOSEN_ITEM_PATH, undefined],
  ["edit-flow", FLOW_UNJUDGED_ITEM_PATH, undefined],
  ["edit-flow", FLOW_HUMAN_ITEM_PATH, undefined],
  ["edit-flow", FLOW_JUDGED_NOTHING_ITEM_PATH, undefined],
  ["edit-flow-off", FLOW_CHOSEN_ITEM_PATH, undefined],
  ["edit-flow-off", FLOW_UNJUDGED_ITEM_PATH, undefined],
  ["edit-flow-on", FLOW_HUMAN_ITEM_PATH, undefined],
  ["edit-flow-on", FLOW_JUDGED_NOTHING_ITEM_PATH, undefined],
  ["edit-flow-pick", FLOW_CHOSEN_ITEM_PATH, undefined],
  // 足す前の確かめの結果。プロダクトを選ばない一覧の画面から開く2つと、「ストア」のページから開く2つ。
  ["add-readiness-missing", "/auto", undefined],
  ["add-readiness-unjudged", "/auto", undefined],
  ["add-readiness-stale-missing", "/auto", undefined],
  ["add-readiness-ready", STORE_PATH, undefined],
  ["add-readiness-stale", STORE_PATH, undefined],
  // 修正が続いていない項目と、3回続いた項目の、2つのダイアログを撮る。
  ["request-changes", REVIEW_ITEM_PATH, undefined],
  ["request-changes", REVISED_ITEM_PATH, undefined],
  // 帯に収まらない「やり直す」を持つ「…」のメニューと、その「やり直す」と「中止」の確認のダイアログ。
  // 「やり直す」は、閉じる理由を選ぶ前と、選んだ後を撮る。
  ["more-menu", REVIEW_ITEM_PATH, undefined],
  // 完了して、まだ監査していない項目の「…」のメニュー。「監査する」が、「削除」の前に出る。
  ["more-menu", AUDITABLE_ITEM_PATH, undefined],
  ["close-and-retry", REVIEW_ITEM_PATH, undefined],
  ["close-and-retry-reason", REVIEW_ITEM_PATH, undefined],
  ["close-and-cancel", REVIEW_ITEM_PATH, undefined],
  // 拡張リポジトリを結んでいない「ストア」の設定の画面から、作るダイアログ。
  ["create-extension", STORE_SETTINGS_PATH, undefined],
  // 作業ログのタブで、最初の道具の行を開く。文と、閉じた道具の行の並びと、開いた行が、1枚に写る。
  ["log-open-tool", REVIEW_LOG_PATH, undefined],
  // 作業ログのタブで、最初の起動の区切りを開く。開いた区切りの中の行が、1枚に写る。閉じた見出しの印は、操作のない撮影が写す。
  ["log-open-section", AWAITING_INPUT_LOG_PATH, undefined],
  // 作業ログのタブで、起動の区切りをすべて開き、終わりの一言を運ぶ。失敗した呼び出し(最初の起動)と、コンテキストが上限に近いこと(2つ目の起動)。
  ["log-open-notes", AWAITING_INPUT_LOG_PATH, undefined],
  ["log-open-notes-context", AWAITING_INPUT_LOG_PATH, undefined],
  // 状況のタブの止まりの回のリンクを押して、作業ログのタブの最後の文に着いた位置を撮る。広い幅だけで足りる。
  ["stop-message-link", NO_CHANGE_DONE_RUNS_PATH, [1280]],
  // 入力待ちのカードの、畳んだパスの並びを、すべて開く。閉じた形は、操作のない撮影が写す。
  ["input-paths-open", AWAITING_INPUT_RUNS_PATH, undefined],
  // PR 前のレビューの指摘の一覧と、最初の指摘の本文を開く。
  ["pre-pr-review-open", PRE_PR_REVIEW_RUNS_PATH, undefined],
  // 設定が切れていて、危険度が高いために受けた PR 前のレビュー。修正を重ねた項目の、最初の回を開く。
  // 運んだ位置は、広い幅だけが写す。
  ["pre-pr-review-forced", REVIEW_RUNS_PATH, [1280]],
  // 要件の行を開く。段階の並びの「要件」と、開いた要件が、1枚に写る。
  ["requirements-open", PRE_PR_REVIEW_RUNS_PATH, undefined],
  // 要件の確認の節の「要件をやり直す」を押して、直してほしい点を打った形。
  ["requirements-redo", REQUIREMENTS_GATE_RUNS_PATH, undefined],
  // 設計の確認の節の「要件からやり直す」を押して、直してほしい点を打った形。説明が、設計も書き直すことを伝える。
  ["requirements-redo-from-design", DESIGN_GATE_RUNS_PATH, undefined],
  // 設計の行を開く。段階の並びの「設計」と、開いた設計が、1枚に写る。
  ["design-open", DESIGN_FIRST_RUNS_PATH, undefined],
  // 設計の確認の節の「設計をやり直す」を押して、直してほしい点を打った形。
  ["design-redo", DESIGN_GATE_RUNS_PATH, undefined],
  // 追加のダイアログの「流れ」の欄。「設計を書く」だけを入れた形を撮る。
  ["add-pattern", STORE_PATH, undefined],
  // 同じ欄の、「要件を決める」だけを入れた形と、両方を入れた形。
  ["add-pattern-requirements", STORE_PATH, undefined],
  ["add-pattern-both", STORE_PATH, undefined],
  // 目次。スマホの幅では、閉じた目次を開く。広い幅では、右の欄の目次の項目を押して、スクロールした位置を撮る。
  ["outline-open", INVESTIGATION_RESULT_PATH, [390]],
  ["outline-jump", INVESTIGATION_RESULT_PATH, [1280]],
  ["outline-jump-last", INVESTIGATION_LONG_RESULT_PATH, [1280]],
];

// 見本の流れの最後に、修正の実行が進行中になってから撮る画面。ほかの画面は、その前に撮る。
// 進行中の修正の実行は、止められるまで動く `running` と同時には作れないので、`running` を一時停止して枠を空ける。
const REVISING_PATHS: readonly Path[] = [
  REVISION_RUNS_PATH,
  CONFLICT_RUNS_PATH,
  STOPPED_RUNS_PATH,
  "/auto",
];

// REVISING_PATHS のうち、その時機にだけ項目が足されるもの。見本を登録した直後には、項目がないので撮らない。
const REVISING_ONLY_PATHS: readonly Path[] = [STOPPED_RUNS_PATH];

/** 1枚の撮影の条件。 */
export type Scenario = {
  path: Path;
  /** 撮る前にページで行う操作。省くと、開いたままを撮る。 */
  opener?: Opener;
  theme: Theme;
  accent: AccentId;
  width: number;
  /** `empty` は見本を登録する前、`seeded` は登録した後、`revising` は、その後に修正の実行が進行中になってから撮る。 */
  data: "empty" | "seeded" | "revising";
};

const filtersSchema = z.object({
  path: z.enum(PATHS).optional(),
  theme: z.enum(THEMES).optional(),
  accent: z.enum(ACCENT_IDS).optional(),
  // 320px はこのアプリが支える最小の幅(index.css の body の min-width)。
  width: z.coerce.number().int().min(320).max(3840).optional(),
});

/** コマンドの引数で指定された絞り込み。指定のない項目は絞らない。 */
export type Filters = z.infer<typeof filtersSchema>;

/**
 * コマンドの引数を検証し、絞り込みにする。
 *
 * @param values `parseArgs` が返した値。
 * @returns 検証済みの絞り込み。
 * @throws 不正な値があれば、理由を含む `Error`。
 */
export function parseFilters(values: Record<string, unknown>): Filters {
  const result = filtersSchema.safeParse(values);
  if (!result.success) {
    throw new Error(`Invalid options:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}

function combine(
  paths: readonly Path[],
  themes: readonly Theme[],
  widths: readonly number[],
  accents: readonly AccentId[],
  data: Scenario["data"],
): Scenario[] {
  return paths.flatMap((path) =>
    themes.flatMap((theme) =>
      widths.flatMap((width) =>
        accents.map((accent) => ({ path, theme, accent, width, data })),
      ),
    ),
  );
}

// 操作つきの撮影を作る。開くページが絞り込みに入っているものだけを、テーマ、幅、色の組み合わせで撮る。
function openerScenarios(
  paths: readonly Path[],
  themes: readonly Theme[],
  widths: readonly number[],
  accents: readonly AccentId[],
): Scenario[] {
  return OPENER_PAGES.flatMap(([opener, path, only]) => {
    if (!paths.includes(path)) return [];
    const shotWidths = widths.filter(
      (width) => only === undefined || only.includes(width),
    );
    return combine([path], themes, shotWidths, accents, "seeded").map(
      (scenario) => ({ ...scenario, opener }),
    );
  });
}

/**
 * 撮影の組み合わせを作る。
 *
 * 色を指定しないときは、全画面を既定の色で撮り、設定の外観のページ(`/settings`)だけ残りの色も撮る。
 * 一覧の画面(根と4つのタブ)は、見本を登録する前の0件の表示も撮る。それらを先頭に並べる。
 *
 * @param filters 絞り込み。空なら標準の一式。
 * @returns 撮る順に並べた組み合わせ。重複はない。
 */
export function buildScenarios(filters: Filters): Scenario[] {
  const paths = filters.path === undefined ? PATHS : [filters.path];
  const themes = filters.theme === undefined ? THEMES : [filters.theme];
  const widths = filters.width === undefined ? WIDTHS : [filters.width];
  const accents =
    filters.accent === undefined ? [DEFAULT_ACCENT] : [filters.accent];

  const empty = combine(
    paths.filter((path) => EMPTY_STATE_PATHS.includes(path)),
    themes,
    widths,
    accents,
    "empty",
  );
  const seededPaths = paths.filter(
    (path) => !REVISING_ONLY_PATHS.includes(path),
  );
  const seeded = combine(seededPaths, themes, widths, accents, "seeded");
  const opened = openerScenarios(paths, themes, widths, accents);
  // 修正の実行が進行中の画面は、いちばん最後に撮る。
  const revising = combine(
    paths.filter((path) => REVISING_PATHS.includes(path)),
    themes,
    widths,
    accents,
    "revising",
  );
  if (filters.accent !== undefined || !paths.includes("/settings")) {
    return [...empty, ...seeded, ...opened, ...revising];
  }

  // 色の一覧は、色を選ぶ外観のページを1つの幅で撮れば足りる。
  const sweepWidth = filters.width ?? WIDTHS[0];
  const others = ACCENT_IDS.filter((accent) => accent !== DEFAULT_ACCENT);
  return [
    ...empty,
    ...seeded,
    ...combine(["/settings"], themes, [sweepWidth], others, "seeded"),
    ...opened,
    ...revising,
  ];
}

/**
 * 撮影の条件から、開くパスを決める。
 *
 * @param path 撮影の条件のパス。
 * @param ids 見本として登録したものの ID。
 * @returns 置き場のパスなら見本の ID に差し替えたパス、それ以外はそのままのパス。
 */
export function resolvePath(path: Path, ids: SeededIds): string {
  switch (path) {
    case DETAIL_PATH:
      return `/items/${ids.workItem}`;
    case PRODUCT_PATH:
      return `/products/${ids.product}`;
    case PRODUCT_DONE_PATH:
      return `/products/${ids.product}/done`;
    case EMPTY_PRODUCT_PATH:
      return `/products/${ids.emptyProduct}`;
    case PRODUCT_SETTINGS_PATH:
      return `/products/${ids.product}/settings`;
    case EMPTY_PRODUCT_SETTINGS_PATH:
      return `/products/${ids.emptyProduct}/settings`;
    case STORE_SETTINGS_PATH:
      return `/products/${ids.storeProduct}/settings`;
    case STORE_PATH:
      return `/products/${ids.storeProduct}`;
    case STORE_DONE_PATH:
      return `/products/${ids.storeProduct}/done`;
    case FAILED_ITEM_PATH:
      return `/items/${ids.failedItem}`;
    case REVIEW_ITEM_PATH:
      return `/items/${ids.reviewItem}`;
    case RUNNING_ITEM_PATH:
      return `/items/${ids.runningItem}`;
    case BLOCKED_RUNS_PATH:
      return `/items/${ids.blockedItem}/runs`;
    case INVALID_CONFIG_RUNS_PATH:
      return `/items/${ids.invalidConfigItem}/runs`;
    case NO_PUSH_RUNS_PATH:
      return `/items/${ids.noPushItem}/runs`;
    case SETUP_RUNS_PATH:
      return `/items/${ids.setupItem}/runs`;
    case CONFLICT_RUNS_PATH:
      return `/items/${ids.conflictItem}/runs`;
    case POST_MERGE_WAITING_ITEM_PATH:
      return `/items/${ids.postMergeWaitingItem}`;
    case POST_MERGE_FAILED_ITEM_PATH:
      return `/items/${ids.postMergeFailedItem}`;
    case POST_MERGE_FAILED_RUNS_PATH:
      return `/items/${ids.postMergeFailedItem}/runs`;
    case PRE_PR_REVIEW_RUNS_PATH:
      return `/items/${ids.prePrReviewItem}/runs`;
    case REQUIREMENTS_GATE_RUNS_PATH:
      return `/items/${ids.requirementsGateItem}/runs`;
    case DESIGN_FIRST_ITEM_PATH:
      return `/items/${ids.designFirstItem}`;
    case DESIGN_FIRST_RUNS_PATH:
      return `/items/${ids.designFirstItem}/runs`;
    case DESIGN_GATE_ITEM_PATH:
      return `/items/${ids.designGateItem}`;
    case DESIGN_GATE_RUNS_PATH:
      return `/items/${ids.designGateItem}/runs`;
    case DESIGN_REDONE_RUNS_PATH:
      return `/items/${ids.designRedoneItem}/runs`;
    case CI_FILES_RUNS_PATH:
      return `/items/${ids.ciFilesItem}/runs`;
    case FAILED_RUNS_PATH:
      return `/items/${ids.failedItem}/runs`;
    case REVIEW_RUNS_PATH:
      return `/items/${ids.reviewItem}/runs`;
    case RUNNING_RUNS_PATH:
      return `/items/${ids.runningItem}/runs`;
    case REVIEW_LOG_PATH:
      return `/items/${ids.reviewItem}/log`;
    case RUNNING_LOG_PATH:
      return `/items/${ids.runningItem}/log`;
    case REVISED_LOG_PATH:
      return `/items/${ids.revisedItem}/log`;
    case PAUSED_ITEM_PATH:
      return `/items/${ids.pausedItem}`;
    case PAUSED_RUNS_PATH:
      return `/items/${ids.pausedItem}/runs`;
    case STOPPED_RUNS_PATH:
      return `/items/${ids.stoppedItem}/runs`;
    case CANCELED_ITEM_PATH:
      return `/items/${ids.canceledItem}`;
    case CLOSED_RUNS_PATH:
      return `/items/${ids.closedItem}/runs`;
    case REVISED_ITEM_PATH:
      return `/items/${ids.revisedItem}`;
    case REVISED_RUNS_PATH:
      return `/items/${ids.revisedItem}/runs`;
    case FAILED_REVISION_RUNS_PATH:
      return `/items/${ids.failedRevisionItem}/runs`;
    case REVISION_RUNS_PATH:
      return `/items/${ids.revisionItem}/runs`;
    case ANSWERED_RUNS_PATH:
      return `/items/${ids.answeredItem}/runs`;
    case DECLINED_RUNS_PATH:
      return `/items/${ids.declinedItem}/runs`;
    case CAUSE_ITEM_PATH:
      return `/items/${ids.causeItem}`;
    case AUDITABLE_ITEM_PATH:
      return `/items/${ids.auditableItem}`;
    case DEFECT_ITEM_PATH:
      return `/items/${ids.defectItem}`;
    case INVESTIGATION_ITEM_PATH:
      return `/items/${ids.investigationItem}`;
    case INVESTIGATION_RESULT_PATH:
      return `/items/${ids.investigationItem}/result`;
    case INVESTIGATION_RUNS_PATH:
      return `/items/${ids.investigationItem}/runs`;
    case INVESTIGATION_PLAIN_RESULT_PATH:
      return `/items/${ids.investigationPlainItem}/result`;
    case INVESTIGATION_DONE_RESULT_PATH:
      return `/items/${ids.investigationDoneItem}/result`;
    case INVESTIGATION_LONG_RESULT_PATH:
      return `/items/${ids.investigationLongItem}/result`;
    case INVESTIGATION_FAILED_RUNS_PATH:
      return `/items/${ids.investigationBrokenItem}/runs`;
    case REVIEW_RESULT_PATH:
      return `/items/${ids.reviewResultItem}/result`;
    case REVIEW_RESULT_RUNS_PATH:
      return `/items/${ids.reviewResultItem}/runs`;
    case REVIEW_READ_ONLY_RESULT_PATH:
      return `/items/${ids.reviewReadOnlyItem}/result`;
    case REVIEW_WAITING_RESULT_PATH:
      return `/items/${ids.reviewWaitingItem}/result`;
    case REVIEW_HELD_RESULT_PATH:
      return `/items/${ids.reviewHeldItem}/result`;
    case REVIEW_OFF_RESULT_PATH:
      return `/items/${ids.reviewOffItem}/result`;
    case REVIEW_FACTORY_DRAFT_RESULT_PATH:
      return `/items/${ids.reviewFactoryDraftItem}/result`;
    case REVIEW_DISCARDED_RESULT_PATH:
      return `/items/${ids.reviewDiscardedItem}/result`;
    case REVIEW_STOPPED_RESULT_PATH:
      return `/items/${ids.reviewStoppedItem}/result`;
    case REVIEW_UNCONFIRMED_RESULT_PATH:
      return `/items/${ids.reviewUnconfirmedItem}/result`;
    case REVIEW_CAPPED_RESULT_PATH:
      return `/items/${ids.reviewCappedItem}/result`;
    case REVIEW_CAPPED_RUNS_PATH:
      return `/items/${ids.reviewCappedItem}/runs`;
    case REVIEW_PENDING_RUNS_PATH:
      return `/items/${ids.reviewWaitingItem}/runs`;
    case REVIEW_FINISHED_RUNS_PATH:
      return `/items/${ids.reviewDiscardedItem}/runs`;
    case REVIEW_CLEAN_RUNS_PATH:
      return `/items/${ids.reviewCleanItem}/runs`;
    case REVIEW_RETRIED_RUNS_PATH:
      return `/items/${ids.reviewHeldItem}/runs`;
    case AWAITING_INPUT_RUNS_PATH:
      return `/items/${ids.awaitingInputItem}/runs`;
    case AWAITING_INPUT_LOG_PATH:
      return `/items/${ids.awaitingInputItem}/log`;
    case CHECKS_REPEAT_RUNS_PATH:
      return `/items/${ids.checksRepeatItem}/runs`;
    case CLOSING_STOP_RUNS_PATH:
      return `/items/${ids.closingStopItem}/runs`;
    case UNCHANGED_STOP_RUNS_PATH:
      return `/items/${ids.unchangedStopItem}/runs`;
    case NO_CHANGE_DONE_RUNS_PATH:
      return `/items/${ids.noChangeDoneItem}/runs`;
    case ISSUE_UNCHANGED_STOP_RUNS_PATH:
      return `/items/${ids.issueUnchangedStopItem}/runs`;
    case ISSUE_NO_CHANGE_DONE_RUNS_PATH:
      return `/items/${ids.issueNoChangeDoneItem}/runs`;
    case MCP_ITEM_PATH:
      return `/items/${ids.mcpItem}`;
    case IMPROVEMENT_ITEM_PATH:
      return `/items/${ids.improvementItem}`;
    case AUDIT_ITEM_PATH:
      return `/items/${ids.auditItem}`;
    case AUDIT_RESULT_PATH:
      return `/items/${ids.auditItem}/result`;
    case AUDIT_CLEAN_RUNS_PATH:
      return `/items/${ids.auditCleanItem}/runs`;
    case AUDIT_CLEAN_RESULT_PATH:
      return `/items/${ids.auditCleanItem}/result`;
    case AUDIT_RECORDED_RUNS_PATH:
      return `/items/${ids.auditRecordedItem}/runs`;
    case AUDIT_RECORDED_RESULT_PATH:
      return `/items/${ids.auditRecordedItem}/result`;
    case ISSUE_ITEM_PATH:
      return `/items/${ids.issueItem}`;
    case ISSUE_UNDECIDED_ITEM_PATH:
      return `/items/${ids.issueUndecidedItem}`;
    case ISSUE_CLOSED_RUNS_PATH:
      return `/items/${ids.issueClosedItem}/runs`;
    case FLOW_CHOSEN_ITEM_PATH:
      return `/items/${ids.flowChosenItem}`;
    case FLOW_NO_REASON_ITEM_PATH:
      return `/items/${ids.flowNoReasonItem}`;
    case FLOW_UNJUDGED_ITEM_PATH:
      return `/items/${ids.flowUnjudgedItem}`;
    case FLOW_HUMAN_ITEM_PATH:
      return `/items/${ids.flowHumanItem}`;
    case FLOW_JUDGED_NOTHING_ITEM_PATH:
      return `/items/${ids.flowJudgedNothingItem}`;
    case ISSUE_CHANGES_RUNS_PATH:
      return `/items/${ids.issueItem}/runs`;
    default:
      return path;
  }
}

/**
 * 置き場を持つパスの一覧を、見本の ID に差し替えたパスと組にして返す。
 *
 * `--serve` が、起動したままの画面を開くパスを知らせるために使う。置き場のない固定のパスは含めない。
 *
 * @param ids 見本として登録したものの ID。
 * @returns 標準の一式の順に並べた、置き場のパスと、開けるパスの組。
 */
export function seededPaths(
  ids: SeededIds,
): { readonly template: string; readonly path: string }[] {
  return PATHS.filter((path) => path.includes(":")).map((path) => ({
    template: path,
    path: resolvePath(path, ids),
  }));
}

/**
 * 撮影の条件から、画像のファイル名(拡張子なし)を作る。
 *
 * @param scenario 撮影の条件。
 * @returns `<画面>-<テーマ>-<色>-<幅>`。操作つきの撮影は、画面の名前の後に操作の名前を付ける(`products-store-id-add-config-missing`)。一覧の根(`/`)は `items` と呼び、タブはパスのとおり `attention`、`auto`、`held`、`done` と呼ぶ。見本を登録する前は、画面の名前の後に `-empty` を付ける(`items-empty`、`done-empty`)。問い合わせのあるパスは、`?` と `=` を `-` にして続ける(`stats-period-7d`)。修正の実行が進行中になってからは `-revising` を付ける(`auto-revising`)。
 */
export function scenarioName({
  path,
  opener,
  theme,
  accent,
  width,
  data,
}: Scenario): string {
  const page =
    path === "/"
      ? "items"
      : path
          .slice(1)
          .replaceAll("/", "-")
          .replaceAll(":", "")
          // 問い合わせは、`?period=7d` を `-period-7d` にする。
          .replaceAll(/[?=]/g, "-");
  const state = data === "seeded" ? "" : `-${data}`;
  const opened = opener === undefined ? "" : `-${opener}`;
  return `${page}${state}${opened}-${theme}-${accent}-${width}`;
}
