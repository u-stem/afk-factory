import type { WorkItemDetail } from "@/server/application/get-work-item";
import type { LeftoverIssueItem } from "@/server/application/list-leftover-issues";
import type { ListedWorkItem } from "@/server/application/list-work-items";
import type { IssueLeftover } from "@/server/application/read-issue-leftover";
import type { OriginLink } from "@/server/application/work-item-lineage";
import {
  keepsRecording,
  setsUpDocker,
  type WorkItemLink,
} from "@/server/domain/work-item";
import {
  isReady,
  type WorkItemReadiness,
} from "@/server/domain/work-item-readiness";
import { toEntryResponse } from "@/server/presentation/responses/change-requests";
import { resumesAtOf, toIsoOrNull } from "@/server/presentation/responses/time";

// プロダクトは、効いている値を `productId` の名前で返す。生の値は返さない。消したプロダクトを未定として見せるため。
// 名前は返さない。画面が、ルートの loader が読むプロダクトの一覧から ID で引く。
// 選んだリポジトリの生の値は返さない。実際に使うリポジトリを `repository` の名前で返す(決まらなければ null。終わったタスクは、決める読みをしないので、欄ごと返さない)。
// 着手できない理由の行き先(設定の画面のリポジトリの行)を決めるのに使う。
// 実行は、一覧の行に出す要約だけを返す。全体は `/api/work-items/:id/runs` が返す。
export function toSummaryResponse(item: ListedWorkItem) {
  return {
    id: item.id,
    number: item.number,
    kind: item.kind,
    title: item.title,
    source: item.source,
    status: item.status,
    productId: item.effectiveProductId,
    createdAt: item.createdAt.toISOString(),
    finishedAt: toIsoOrNull(item.finishedAt),
    run:
      item.run === null
        ? null
        : {
            phase: item.run.phase,
            fixCount: item.run.fixCount,
            result: item.run.result,
            failureKind: item.run.failureKind,
            // 一覧の行の理由の文が、工程の上限か、1回の実行の上限かを言うため。MCP の入口には出さない。
            limitStop: item.run.limitStop ?? null,
            startedAt: item.run.startedAt.toISOString(),
            prNumber: item.run.prNumber,
            prUrl: item.run.prUrl,
            pauseReason: item.run.pauseReason,
            // 「再開」を押した時刻は、画面では押したかどうかだけを使う。
            resumeRequested: item.run.resumeRequestedAt !== null,
            // 一時停止した行に、止まるまでに動いていた時間を出すため。
            activeMs: item.run.activeMs,
            pausedMs: item.run.pausedMs,
            resumesAt: resumesAtOf(item.run),
            // ファクトリーが止まった後に、自分で再開するか。真なら、利用者に再開を求めない文を出す。
            stopResume: item.stopResume,
            // 修正の実行は、PR を作った実行を指す。行が、修正の実行の進み具合と失敗を、ふつうの実行と分けて出すため。
            originRunId: item.run.originRunId,
          },
    repository: item.effectiveRepository,
    startBlocker: item.startBlocker,
    // 開始日時。待たないなら null。過ぎた後も残る。
    startAfter: toIsoOrNull(item.startAfter),
    // 実行を始めていない修正依頼があるか。内容は、一覧には載せない。
    changeRequestQueued: item.changeRequestQueued,
    // 確認待ちのタスクの PR が、既定のブランチと衝突しているか。MCP の入口には出さない。
    pullRequestConflicting: item.pullRequestConflicting,
    // 確認待ちのタスクの PR の CI が落ちていて、人が動く番か。原因は、詳細と人の出番が言う。MCP の入口には出さない(人の出番の `pull_request_ci_failed` で知らせる)。
    pullRequestCiFailed: item.pullRequestCiFailed,
    // 元の Issue に、確認済みにしていない変化があるか。変化の中身は、一覧には載せない。一覧の行が、タスクを開かなくても気づける印を出す。MCP の入口には出さない(人の出番の `issue_changed` で知らせる)。
    issueChanged: item.issueChanged,
    // マージした PR の、マージの後の問題を、確認済みにしていないか。問題の中身は、一覧には載せない。一覧の行が、タスクを開かなくても気づける印を出す。MCP の入口には出さない(人の出番の `post_merge_problem` で知らせる)。
    postMergeProblem: item.postMergeProblem,
    // サブタスクに分けた親の、サブタスクの進み具合(完了の数、サブタスクの数、失敗か中止のサブタスクがあるか、ごみ箱のサブタスクがあるか)。完了待ちの親と、終わった仕事の一覧の親だけが持つ。一覧の行の状態と、タスクを置く区切りを決める。MCP の入口には出さない(状態で見分けられる)。
    childrenProgress: item.childrenProgress,
    // サブタスクに分けた親の、サブタスクへのリンク。持つタスクは、上の進み具合と同じ。一覧と履歴が、親の行の下に並べる。終わったタスクを1件ずつ返す一覧は、欄ごと返さない。MCP の入口には出さない(詳細で読める)。
    children: item.children?.map(toLinkResponse) ?? item.children,
    // 設計でサブタスクに分けた親か。中止にした親も含む。一覧の行が、行き先のタブを決めるのと、CLI の補完が、やり直せない親を候補から外すのに使う。MCP の入口には出さない(やり直しが理由付きで断る)。
    splitParent: item.splitParent,
    // 入力待ちのタスクの、開いた止まりが、人の答えを待っているか、続きの枠を待っているか。一覧の行の状態が使う。MCP の入口には出さない。
    inputState: item.inputState,
    // 人の答えを待っている止まりの種類。要点の中身は、一覧には載せない。一覧の行の、次にすることが使う。MCP の入口には出さない。
    stopKind: item.stopKind,
    // 答えた後の入力待ちか、「再開」か承認の後の一時停止の、続きを止めているファクトリー全体の理由。枠を待つだけなら null。一覧の行の理由が使う。MCP の入口には出さない。
    continuationWait: item.continuationWait,
    // 確認待ちのレビューのタスクが、指摘の修正かその後の再レビューを待っているか。待っている間は、人の出番ではない。一覧が、タスクを置く区切りと、行の状態を決める。MCP の入口には出さない。
    findingFixWait: item.findingFixWait,
    // 指摘を渡すのを待つか、修正を待っているときの、待っている相手の元のタスク。CLI が、相手の番号を出す。MCP の入口には出さない。
    findingFixOrigin: item.findingFixOrigin,
    // 前のサブタスクの PR のマージを待つサブタスクを、今止めているタスクの番号。一覧の行の理由が、どのタスクを待っているかを言う。MCP の入口には出さない。
    blockedBy: item.blockedBy,
    // PR の確認待ちのタスクが、ファクトリーが進めるのを待っているときの、待っているものとレビューの番号。人の出番なら null。待っている間は、人の出番ではない。一覧が、タスクを置く区切りと、行の状態を決める。MCP の入口には出さない。
    factoryWait: item.factoryWait,
    // PR の確認待ちのタスクの、今の PR は、注意が必要な変更を含むか。ほかの状態のタスクは false。種類は詳細が出すので、あるかだけを返す。MCP の入口には出さない。
    cautioned: item.cautioned,
    // 今、人の番か。人の番なら、その種類。一覧が、タスクを「要対応」に置くかを決める。終わったタスクは決めないので、欄ごと返さない。MCP の入口には出さない(人の出番の `attention` で知らせる)。
    turn: item.turn,
    // サブタスクの親と、レビューと監査の元のタスク。一覧が、サブタスクを親の下に並べ、レビューと監査を元のタスクの行にまとめる。終わったタスクは、元のタスクを引かないので、`origin` を欄ごと返さない。MCP の入口には出さない(詳細で読める)。
    parent: item.parent == null ? item.parent : toLinkResponse(item.parent),
    origin: item.origin == null ? item.origin : toOriginResponse(item.origin),
  };
}

// レビューと監査の元のタスクへのリンク。元のタスクがサブタスクなら、その親へのリンクも持つ。
function toOriginResponse(origin: OriginLink) {
  return {
    ...toLinkResponse(origin),
    productId: origin.productId,
    parent: origin.parent === null ? null : toLinkResponse(origin.parent),
  };
}

// 原因のタスクと不具合のタスクが、互いを指すリンク。
function toLinkResponse(link: WorkItemLink) {
  return {
    id: link.id,
    number: link.number,
    title: link.title,
    status: link.status,
  };
}

// 分けたサブタスクを今止めているタスクと、このサブタスクが止めているタスクへのリンク。
function toSiblingBlocksResponse(blocks: WorkItemDetail["siblingBlocks"]) {
  return blocks === null
    ? null
    : {
        blockedBy: blocks.blockedBy.map((blocker) => ({
          ...toLinkResponse(blocker),
          deleted: blocker.deleted,
          merged: blocker.merged,
        })),
        blocking: blocks.blocking.map(toLinkResponse),
      };
}

// 元の Issue が残っていることの知らせ。入れなかった部分の文は、エージェントが書いた文なので、読む側は平文で出す。
function toLeftoverResponse(leftover: IssueLeftover) {
  return {
    state: leftover.state,
    closable: leftover.closable,
    omissions: leftover.omissions,
    pullRequestUrl: leftover.pullRequestUrl,
  };
}

/**
 * 元の Issue が残っているタスクの1行を、API の応答の形にする。
 *
 * @param item ユースケースの答えの1行。
 */
export function toLeftoverIssueResponse(item: LeftoverIssueItem) {
  return {
    id: item.workItemId,
    number: item.workItemNumber,
    title: item.title,
    // プロダクトのページが、そのプロダクトのタスクだけに絞る。
    productId: item.productId,
    mergedAt: item.mergedAt.toISOString(),
    issue: {
      repository: item.issue.repository,
      number: item.issue.number,
      url: item.issue.url,
    },
    issueLeftover: toLeftoverResponse(item.leftover),
  };
}

// ミリ秒の時刻は ISO の文字列にする。分からない時刻は null のまま返す。
function isoOfMsOrNull(ms: number | null): string | null {
  return ms === null ? null : new Date(ms).toISOString();
}

// リポジトリは、実際に使う値を `repository` の名前で返す。選んだ生の値は返さない。
// 外したリポジトリを選んだままのタスクを、決まらない値(null)として見せるため。
export function toDetailResponse(item: WorkItemDetail) {
  return {
    id: item.id,
    number: item.number,
    kind: item.kind,
    title: item.title,
    description: item.description,
    source: item.source,
    status: item.status,
    // 終わった(完了か中止の)日時。終わっていなければ null。画面が、右の欄の「完了日時」と「中止日時」を出す。MCP の入口には出さない。
    finishedAt: toIsoOrNull(item.finishedAt),
    productId: item.effectiveProductId,
    repository: item.effectiveRepository,
    startBlocker: item.startBlocker,
    startAfter: toIsoOrNull(item.startAfter),
    // 「録画を残す」の入切。一覧には載せない。
    recording: keepsRecording(item),
    // 初期設定で、Docker を使う設定を書くか。一覧には載せない。
    docker: setsUpDocker(item),
    configIssues: item.configIssues,
    extensionIssues: item.extensionIssues,
    canceledMidRun: item.canceledMidRun,
    // まだ始まっておらず、ファクトリーによるパターンの判断を待っているか。判断を試みて選べなかったタスクは偽になる。画面が、ファクトリーに任せる欄を入れて開くかを決める。MCP の入口には出さない。
    patternJudgementPending: item.patternJudgementPending,
    // 設計から分けたサブタスクか。画面が、ファクトリーに任せる欄を出さないのに使う。親を削除したサブタスクは `parent` を持たないので、別に返す。MCP の入口には出さない。
    splitChild: item.splitChild === true,
    // 人が選んだパターン。選んでいなければ null(種別の既定のパターンを使う)。画面と CLI が、既定と違うときだけ出す。
    pattern: item.pattern ?? null,
    // パターンを選んだもの(`human` か `factory`)。誰も選んでいなければ null。画面と CLI が、ファクトリーが選んだことを出す。MCP の入口には、選んだものだけを出す。
    patternChosenBy: item.patternChosenBy ?? null,
    // ファクトリーがパターンを選んだ理由の文。エージェントが書いた文なので、画面と CLI は平文で出す。MCP の入口には出さない。
    patternReason: item.patternReason ?? null,
    // ファクトリーがパターンを選んだときに、間違えると戻しにくい変更と判断したか。画面が、設計の確認で止まった理由を伝えるのに使う。MCP の入口には出さない。
    patternHardToUndo: item.patternHardToUndo === true,
    // 開いた入力待ちの止まり。画面と CLI が、「続ける」に添える止まりの ID と、答えたかと、止まりの中身を読む。MCP の入口の `get_work_item` には出さない(任せる間は `get_waiting_result` が返す)。
    // エージェントの最後の文(`agentMessage`)は、エージェントが書いた文なので、画面と CLI は平文で出す。事実のパスと検証の名前は、リポジトリが書いた文である。
    inputRequest:
      item.inputRequest === null
        ? null
        : {
            id: item.inputRequest.id,
            state: item.inputRequest.state,
            failureKind: item.inputRequest.failureKind,
            facts: item.inputRequest.facts,
            factsUnreadable: item.inputRequest.factsUnreadable,
            agentMessage: item.inputRequest.agentMessage,
            agentMessageTruncated: item.inputRequest.agentMessageTruncated,
            // 最後の文の要点。別のエージェントが書いた文。まだないときは null。MCP の入口には出さない。
            brief: item.inputRequest.brief,
            askedAt: item.inputRequest.askedAt.toISOString(),
            note: item.inputRequest.note,
            answeredAt: toIsoOrNull(item.inputRequest.answeredAt),
            // 「続ける」を送った入口。画面と CLI が、MCP から渡された補足の見出しを言い分ける。
            answeredEntry: item.inputRequest.answeredEntry,
            // 画面が「変更不要で完了にする」を出すか。止まったときの写しから決めた安い判定で、完了にしてよいかは、操作を受けたサーバーが決める。
            completable: item.inputRequest.completable,
            // 止まりの種類。一覧の行と同じ決めである。画面が、終えるための操作を先に出すかを決める。
            stopKind: item.inputRequest.stopKind,
          },
    // GitHub のコメントの受け取りの状態。画面が、止めている理由を出す。MCP の入口には出さない。
    commentIntake: item.commentIntake,
    // 受け取りが、回数の上限で待っているときの、再開の時刻。画面と CLI が、待っていることを出す。MCP の入口には出さない。
    commentIntakeResumesAt: isoOfMsOrNull(item.commentIntakeResumesAtMs),
    // 確認待ちの調査を完了にできるときの、人が見る結果の実行の ID。できなければ null。画面が、「完了にする」を出すかと、送る実行の ID に使う。MCP の入口の `get_work_item` には出さない(任せる間は `get_waiting_result` が返す)。
    confirmRunId: item.confirmRunId,
    // 設計でサブタスクに分けた親か。画面が、「やり直す」を置かないのに使う。MCP の入口には出さない。
    splitParent: item.splitParent,
    // 設計でサブタスクに分けた親の、分割の記録。分ける案を書いた設計の実行と、人が承認した時刻と、そのときの設計の指紋。画面と CLI が、承認したことを出す。分けていなければ null。MCP の入口には、時刻とサブタスクの番号だけを出す。
    split:
      item.split === null
        ? null
        : {
            runId: item.split.runId,
            approvedAt: item.split.approvedAt.toISOString(),
            approvedDigest: item.split.approvedDigest,
          },
    // 設計で分けたサブタスクの、親へのリンクと、このサブタスクの順番。画面と CLI が、親へたどるのに使う。分けたサブタスクでなければ null。MCP の入口には、親の番号だけを出す。
    parent:
      item.parent === null
        ? null
        : {
            ...toLinkResponse(item.parent),
            order: item.parent.order,
          },
    // 設計で分けたサブタスクを、今止めている前のサブタスクと、このサブタスクが止めているサブタスク。画面と CLI が、何を待っているかを出し、そのタスクへたどるのに使う。分けたサブタスクでなければ null。MCP の入口には出さない。
    siblingBlocks: toSiblingBlocksResponse(item.siblingBlocks),
    // 設計でサブタスクに分けた親のサブタスク。順番の順で、ごみ箱のサブタスクも含む(`deleted`)。画面と CLI が、サブタスクの状態と順番と費用の合計を出し、サブタスクへたどるのに使う。分けていなければ空。
    children: item.children.map((child) => ({
      ...toLinkResponse(child),
      order: child.order,
      blockedBy: child.blockedBy,
      deleted: child.deleted,
      costUsd: child.costUsd,
    })),
    // 設計でサブタスクに分けた親の、サブタスクの進み具合。ごみ箱のサブタスクは、分母に入れ、分子に入れない。画面と CLI が、「2 / 4 完了」を出す。分けていなければ null。MCP の入口には出さない。
    childrenProgress: item.childrenProgress,
    // 確認待ちのタスクの PR が、既定のブランチと衝突しているか。画面と CLI が、直し方を出す。MCP の入口の `get_work_item` も返す。
    pullRequestConflicting: item.pullRequestConflicting,
    // 確認待ちのタスクの PR の、CI の失敗。先頭のコミットごとに1つで、新しい順。値だけで、CI のログの文を持たない。画面と CLI が、原因とファクトリーがしたことを出す。MCP の入口には出さない。
    ciRepairs: item.ciRepairs.map(
      ({ headSha, state, cause, reason, rerun }) => ({
        headSha,
        state,
        cause,
        reason,
        // ファクトリーが、CI を流し直したか。断られたか、始まったことを確かめられなければ偽で、そのことは `reason` が言う。
        rerun: rerun !== null && rerun.problem === null,
      }),
    ),
    // 確認待ちのタスクの PR の本文に並ぶ、人が決める点の数。画面と CLI が、マージの前に答えを決めるよう伝える。MCP の入口には出さない。
    openPointCount: item.openPointCount,
    // タスクの元になった GitHub の Issue。Issue から足したタスクだけが持つ。画面と CLI が、Issue へのリンクを出す。MCP の入口には出さない。
    issue:
      item.issue === null
        ? null
        : {
            repository: item.issue.repository,
            number: item.issue.number,
            url: item.issue.url,
            // 足した後に見つけた、本文の編集とコメントの追加で、確認済みにしていないもの。時刻と数だけで、文も書いた人も持たない。画面と CLI が、知らせを出す。MCP の入口の `get_work_item` には出さない(任せる間は `get_waiting_result` が返す)。
            changes:
              item.issue.changes === null
                ? null
                : {
                    bodyEditedAt: toIsoOrNull(item.issue.changes.bodyEditedAt),
                    newComments: item.issue.changes.newComments,
                    latestAt: item.issue.changes.latestAt.toISOString(),
                  },
          },
    // レビューのタスクがレビューする PR か、監査のタスクが見直した PR。ほかのタスクは null。画面と CLI が、PR へのリンクを出す。MCP の入口には出さない。
    pullRequest:
      item.pullRequest === null
        ? null
        : {
            repository: item.pullRequest.repository,
            number: item.pullRequest.number,
            url: item.pullRequest.url,
          },
    // 中止のタスクの、ファクトリーが決めた理由(`issue_closed`と`pr_closed`)。ほかは null。画面と CLI が、中止の理由を出す。MCP の入口には出さない。
    cancelReason: item.cancelReason,
    // 着手待ちのレビューのタスクが、再レビューを待っているときの、きっかけ(`reply`、`relabel`)。ほかは null。画面と CLI が、再レビューを待っていることを出す。MCP の入口には出さない。
    rereviewPending: item.rereviewPending,
    // 確認待ちのレビューのタスクに、実行の間に受けたラベルの付け直しが残り、投稿が片づくのを待っているか。画面と CLI が、そのことを出す。MCP の入口には出さない。
    relabelKept: item.relabelKept,
    // 確認待ちのレビューのタスクが、指摘の修正かその後の再レビューを待っているときの、待っているもの。値の意味は、`FindingFixWait` の定義にある。ほかは null。画面と CLI が、待っていることを出す。MCP の入口には出さない。
    findingFixWait: item.findingFixWait,
    // 答えた後の入力待ちか、「再開」か承認の後の一時停止の、続きを止めているファクトリー全体の理由。枠を待つだけのときと、ほかは null。画面と CLI が、いつ始まるかの文を選ぶ。MCP の入口には出さない。
    continuationWait: item.continuationWait,
    // PR の確認待ちのタスクが、ファクトリーが進めるのを待っているときの、待っているものとレビューの番号。ほかは null。画面が、詳細の状態のラベルの強さを、一覧の区切りにそろえる。MCP の入口には出さない。
    factoryWait: item.factoryWait,
    // PR の確認待ちのタスクの PR が、レビューと修正依頼の何を待ち(`reason`)、何が止めていて(`cause`)、次に動くのが人かファクトリーか(`actor`)。待つものがなければ null。MCP の入口には出さない。
    pullRequestWait: item.pullRequestWait,
    // 完了のタスクの、人の選びかファクトリーが決めた理由(`no_change_needed`、レビューのタスクの `pr_merged` と `pr_closed` と `review_clean` と `review_nits_fixed`、監査の `audit_clean` と `audit_recorded`、MCP の入口から完了にした `no_change_needed_over_mcp` と `confirmed_over_mcp`)。ほかは null。画面と CLI が、完了の理由を出す。MCP の入口には出さない。
    doneReason: item.doneReason,
    // 変更不要で完了にしたタスクの、元の Issue の扱い(`keep_open`、`pending`、`closed`、`failed`)。元が Issue でないタスクと、ほかの完了は null。画面と CLI が、完了の理由の2文目を出す。MCP の入口には出さない。
    issueClose: item.issueClose,
    // 残った元の Issue を、MCP の入口が閉じると選んだか、残すと選んだか。画面と CLI が、そのことを出す。MCP の入口には出さない。
    issueDecidedOverMcp: item.issueDecidedOverMcp,
    // PR のマージで完了したタスクの、元の Issue が残っていることの知らせ。知らせるものがなければ null。CLI が出す。MCP の入口には出さない。
    issueLeftover:
      item.issueLeftover === null
        ? null
        : toLeftoverResponse(item.issueLeftover),
    // ファクトリーが作った PR のタスクが持つ、その PR のレビューのタスクへのリンク。ほかは null。画面と CLI が、レビューへのリンクと状態を出す。MCP の入口には出さない(レビューの結果を返さないため)。
    review:
      item.review === null
        ? null
        : {
            id: item.review.id,
            number: item.review.number,
            status: item.review.status,
            findingCount: item.review.findingCount,
            rereviewPending: item.review.rereviewPending,
            findingFixWait: item.review.findingFixWait,
          },
    // ファクトリーが作った PR のタスクが持つ、マージした PR の監査のタスクへのリンク(番号と状態)。ほかは null。画面と CLI が、監査へのリンクと状態を出す。MCP の入口には出さない(監査の結果を返さないため)。
    audit:
      item.audit === null
        ? null
        : {
            id: item.audit.id,
            number: item.audit.number,
            status: item.audit.status,
          },
    // 「監査する」を受けられるか。サーバーが決める。画面と CLI が、頼む操作を出すかを決める。MCP の入口の `get_work_item` も返す。
    auditRequestable: item.auditRequestable,
    // 「もう一度レビューする」を受けられるか。サーバーが決める。画面と CLI が、頼む操作を出すかを決める。MCP の入口の `get_work_item` も返す。
    rereviewRequestable: item.rereviewRequestable,
    // レビューのタスクが持つ、レビューする PR を作ったタスクへのリンク。ファクトリーが作った PR でなければ null。画面と CLI が、元のタスクへのリンクを出す。MCP の入口には出さない。
    originItem:
      item.originItem === null
        ? null
        : {
            id: item.originItem.id,
            number: item.originItem.number,
            title: item.originItem.title,
          },
    // 不具合のタスクが結んだ、原因のタスクへのリンク。結んでいなければ null。画面が「原因のタスク」のまとまりを、CLI が同じ名前の行を出す。MCP の入口には、タイトルを除いて出す。
    cause: item.cause === null ? null : toLinkResponse(item.cause),
    // このタスクを原因として結んだ不具合のタスクへのリンク。古い順。画面が「見つかった不具合」のまとまりを、CLI が同じ名前の行を出す。MCP の入口には、タイトルを除いて出す。
    defects: item.defects.map(toLinkResponse),
    // マージした PR の、マージのコミットの CI の様子(`waiting`、`pending`、`passed`、`failed`、`none`、`failed_unwatched`)。見せるものがなければ null。画面が知らせの帯と状態のラベルを決め、CLI が「マージ後」の行を出す。MCP の入口には出さない(人の出番の `post_merge_problem` で知らせる)。
    postMerge: item.postMerge,
    // 今のタイトルと説明からまとめた要点。なければ null。画面だけが使う。MCP の入口には出さない(説明の全文があり、人が読む形の要約なので)。
    overview: item.overview,
    // 付けた画像。並び順。中身は、画像ごとのルートが返す。画面だけが使う。MCP の入口には出さない。
    images: item.images.map(({ id, mediaType, byteSize }) => ({
      id,
      mediaType,
      byteSize,
    })),
    // Issue から取り込めなかった画像の、理由ごとの枚数。画面だけが使う。MCP の入口には出さない。
    imageFailures: item.imageFailures,
    // 並んでいる修正依頼。画面が、依頼を出した後の帯の状態を決める。
    changeRequest:
      item.changeRequest === null
        ? null
        : {
            entries: item.changeRequest.entries.map((entry) =>
              toEntryResponse(entry, undefined, undefined, undefined),
            ),
            requestedAt: item.changeRequest.requestedAt.toISOString(),
            // 今の状態で始まるか。画面と CLI が、衝突の知らせを、頼む操作と一緒に出すかを決める。MCP の入口には出さない。
            willStart: item.changeRequest.willStart,
            // 依頼を止めているものと、それを解く側。枠を待つだけなら null。画面の知らせの帯と、CLI の「修正依頼」の節が、文を選ぶのに使う。MCP の入口には出さない。
            wait: item.changeRequest.wait,
            // 並んだ依頼に、この後起こりうること(始めないか、指摘に差し替わりうるか、指摘を待たせるか、後にレビューが始まりうるか)。CLI の「次に」の行が、文を選ぶのに使う。MCP の入口には出さない。
            outlook: item.changeRequest.outlook,
            // 人が頼み直しても、止めているものと、それを解く側。枠を待つだけなら null。画面と CLI の衝突の知らせが、文を選ぶのに使う。MCP の入口には出さない。
            askedWait: item.changeRequest.askedWait,
          },
    // 動いているか一時停止の修正の後に、レビューが始まりうるか。修正が動いていなければ null。CLI の「次に」の行が使う。MCP の入口には出さない。
    runningFix: item.runningFix,
    createdAt: item.createdAt.toISOString(),
    updatedAt: item.updatedAt.toISOString(),
  };
}

/**
 * 登録の前の確かめの答えを、API と MCP の入口が返す形にする。
 *
 * `ready` は、足りないものがなく、エージェントが判断を返したか(`isReady`)。呼ぶ側が、決まりを写さずに読めるようにする。
 *
 * @param readiness ユースケースの答え。
 */
export function toReadinessResponse(readiness: WorkItemReadiness) {
  return {
    items: readiness.items,
    agent: readiness.agent,
    ready: isReady(readiness),
  };
}
