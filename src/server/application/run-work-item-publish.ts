import { checkAddedDependencies } from "@/server/application/check-added-dependencies";
import {
  closingTarget,
  readCommitClosingReadings,
} from "@/server/application/commit-closing-references";
import {
  findCurrentDesignOfFlow,
  redosOf,
} from "@/server/application/gate-document-records";
import { readCiLinks } from "@/server/application/held-ci-files";
import type { TreeDiffEntry } from "@/server/application/ports/git-workspace";
import type { PrText, WrittenPrText } from "@/server/application/ports/pr-text";
import type { OpenPullRequest } from "@/server/application/ports/pull-request-host";
import type { RunChanges } from "@/server/application/ports/run-repository";
import {
  askInForm,
  untilRunLimit,
} from "@/server/application/run-work-item-answer";
import { requestAutoReview } from "@/server/application/run-work-item-auto-review";
import {
  postCaptureComment,
  prepareCaptureComment,
} from "@/server/application/run-work-item-capture-comment";
import {
  readChangeDiff,
  withDeletedLines,
} from "@/server/application/run-work-item-change-summary";
import {
  checkBodyClaims,
  forgetClaimCheck,
  saveClaimCheck,
  savedClaimCheck,
} from "@/server/application/run-work-item-claim-check";
import {
  changesBaseOf,
  finishInReview,
  type RunContext,
  RunFailure,
  RunPaused,
  setPhase,
} from "@/server/application/run-work-item-context";
import { fixPrePrFindings } from "@/server/application/run-work-item-fix-findings";
import { isDelegatedNote } from "@/server/application/run-work-item-gate-prompts";
import { collectNameUses } from "@/server/application/run-work-item-name-uses";
import { reviewBeforePullRequest } from "@/server/application/run-work-item-pre-review";
import {
  type AnswerForm,
  type PrTemplate,
  prTextPrompt,
} from "@/server/application/run-work-item-prompts";
import { recordScreen } from "@/server/application/run-work-item-recording";
import { partialReviewLines } from "@/server/application/run-work-item-review-readers";
import {
  captureScreens,
  dropOutdatedScreenshots,
} from "@/server/application/run-work-item-screenshots";
import { recordChildArrival } from "@/server/application/run-work-item-siblings";
import {
  committedShas,
  leftBranch,
  type Verified,
} from "@/server/application/run-work-item-verify";
import {
  type LeakVerdict,
  scanCommits,
  scanMergeCommit,
  scanProseSources,
  scanPullRequestText,
} from "@/server/application/scan-before-push";
import { scanContents } from "@/server/application/scan-contents";
import {
  scanTestFiles,
  unreadWithoutDiff,
} from "@/server/application/scan-test-files";
import { parentApprovalLines } from "@/server/application/split-parent-records";
import {
  type DependencyCheck,
  dependencyRecordLines,
  needsDependencyLook,
} from "@/server/domain/added-dependencies";
import {
  type ChangeSummary,
  toChangeSummary,
} from "@/server/domain/change-summary";
import {
  isCiFile,
  pushAllowedEntryOf,
  pushApproved,
  type TreeChange,
} from "@/server/domain/ci-files";
import {
  closingSections,
  type CommitClosingRead,
  neutraliseClosingKeywords,
} from "@/server/domain/closing-reference";
import { holdsWorkflowChanges } from "@/server/domain/config-rules";
import type { DecisionEntry } from "@/server/domain/decision-entry";
import {
  byDocument,
  documentApproved,
  GATE_DOCUMENT_NAMES,
  type GateDocument,
} from "@/server/domain/gate-document";
import { withoutImageReferences } from "@/server/domain/image-references";
import { closeCodeFence, safeSpan } from "@/server/domain/markdown-code";
import { mutationTestLine } from "@/server/domain/mutation-test";
import { limitBody } from "@/server/domain/pr-body";
import {
  type ClaimCheck,
  claimCheckSection,
  hasContradiction,
  isNothingToCheck,
  notChecked,
} from "@/server/domain/pr-claim-check";
import {
  closesIssue,
  listsAgentOmission,
  omissionSources,
  omissionsSection,
  type PrOmission,
  saysOmissionsUnread,
} from "@/server/domain/pr-omissions";
import { withoutPrTextMarkers } from "@/server/domain/pr-text-answer";
import { prePrReviewReasonText } from "@/server/domain/pre-pr-review";
import {
  type FinishedPrePrReviewFix,
  fixSection,
  fixSectionWithheld,
  hasUnfixedMust,
  type LaterResolution,
  type NumberedFinding,
  openFindingsOf,
} from "@/server/domain/pre-pr-review-fix";
import type { ReviewReport } from "@/server/domain/pull-request-review";
import {
  changedTestFiles,
  type ContentScan,
  type ReviewFlag,
  reviewFlags,
  type TestScan,
} from "@/server/domain/review-flags";
import {
  RUN_LIMIT_LABELS,
  type RunLimit,
  workTreeOwnerId,
} from "@/server/domain/run";
import { SHORT_SHA_LENGTH } from "@/server/domain/short-sha";

// プロダクトの拡張リポジトリの、PR の本文に足す欄のパス。
const PRODUCT_TEMPLATE = "pr-template.md";

/**
 * エージェントに PR の題と本文を書かせ、ブランチを push して PR を作る。
 *
 * 本文の末尾には、ファクトリーの記録の折りたたみを1つだけ足す。
 * その前に、エージェントが閉じずに残したコメントと折りたたみを閉じる。記録が隠れないようにするため。
 * エージェントが書いた題と本文は、PR を作る前に、参照が続く閉じる語を包んで、閉じる力を外す(`neutraliseClosingKeywords`)。走査の後に行う。
 * Issue から足したタスクの PR が、元の Issue と同じリポジトリのときは、包んだ後の本文に、記録の前に、Issue を閉じる行を1つ足す(`closingSections`)。エージェントには書かせない。
 * この行が、PR の題と本文で閉じる参照のただ1つになる。違うリポジトリの Issue には、足さない。
 * 使う PR(前の流れが作った PR)の本文は、閉じる行に触れない。記録を書き換えても、行は1つのまま残る。
 * コミットのメッセージは、書き換えない。PR ぜんたいのコミット(PR の起点から検証した HEAD まで)の、閉じる語に続く参照を読み、注意が必要な変更の印に出す(`readCommitClosingReferences`)。
 * ファクトリーが閉じる Issue の参照は、印に出さない。
 * 本文を書かせる前に、範囲の起点(`RunContext.base`)の後から検証した HEAD までを、秘密の値の走査にかける。
 * 見つかれば `leak_found` に、走査できなければ `leak_scan_failed` にし、push も PR の作成もしない。
 * 書かせた題と本文も、PR を作る前に走査する。見つかったときと走査できないときの扱いは、コミットと同じ。
 * 走査の後、本文を書かせる前に、push の向かう先が正しいリポジトリかを確かめる。確かめられなければ、push せずに `publish_failed` にする。
 * 範囲の起点の後の差分が CI のファイルに触れ、設定が止める側(`workflowChanges` が `hold`)なら、承認したコミットでない限り、push せずに一時停止にする(`ci_files_changed`)。
 * 設定は、準備で読んだもの(`RunContext.configSha` のコミットから)を使う。初期設定のタスクは、設定のファイルがまだないので、いつも止める。
 * 走査と、push の向き先と CI のファイルの確かめの後、PR の題と本文を書かせる前に、検証した変更の印と要約を決める。
 * 設定が入っているか、注意が必要な変更か、大きい変更か、人が承認した要件があるなら、検証した変更を新しいセッションでレビューして、記録する(`reviewBeforePullRequest`)。
 * 要約は、レビューの判断と実行の記録が、同じ値を読む。決め直さない。
 * レビューの結果は、PR の文も、この後の流れも、変えない。見つけた指摘は、実装のセッションに直させる(`fixPrePrFindings`)。使う PR があるときは、レビューも直しもしない。
 * 題と本文を書かせた後に、ブランチが検証の時から変わっていれば、push せずに失敗にする。
 * HEAD がブランチを離れていれば、`publish_failed` にする。ブランチの先頭が、検証したコミットとは言えないため。
 * push するのは、検証した HEAD のコミット。注意が必要な変更の印も、そのコミットまでの変更から決める。
 * push の直前にも、ブランチの先頭がそのコミットのままかを確かめ、違えば `publish_failed` にする。
 * その確かめの後、push の前に、設定に `recording` があり、「録画を残す」が入なら、画面の操作を録る(`recordScreen`)。録れなくても、PR の作り方は変えない。
 * 録画の後に、設定に `recording.screenshots` があり、設計に見本があるなら、変えた画面を撮る(`captureScreens`)。撮れなくても、PR の作り方は変えない。
 * 設定に `recording.comment` があるなら、残した録画と画像を、PR を作った後に、PR のコメントに貼る(`postCaptureComment`)。貼れなくても、実行は成功にし、`failureDetail` に残す。
 * 前の流れが別のコミットで撮った画像と記録は、この手順の始めと、レビューの指摘を直して先頭が替わった直後に消す(`dropOutdatedScreenshots`)。
 * 録画と撮影の後は、ブランチを確かめ直さない。push は検証したコミットの SHA を送るので、コマンドが残したものは PR に入らない。
 * 作れたら、実行を成功にし、タスクを確認待ちにする。
 * PR の作成の途中で止まった実行を再開したときは、ブランチの開いている PR を先に探し、あればそれを使う。
 * PR を作るときに、同じブランチの開いた PR が既にあれば、それを使う。
 * 使う PR の本文は、ファクトリーの記録を、今回検証したコミットの記録に書き換える。
 * 書き換えられなくても、実行は成功にし、タスクを確認待ちにする。書き換えられなかったことは `failureDetail` に残す。
 * 記録の前後の文は、そのまま残す(`withRecord`)。人が記録の後に足した文も消さない。
 * 変更の要約を作れたときは、実行に残す。
 * PR を作った後に、注意が必要な変更か、大きい変更なら、PR 後のレビューを頼むラベルを PR に付け、頼んだ理由を実行に残す(`requestAutoReview`)。
 * 自分で PR を作ったときは、書かせた本文(閉じる語を包んだ後で、閉じる行と記録の前)を、成功と同じ書き込みで `runs.pr_body` に残す。
 * 修正の実行が、人が本文を書き換えていないかを確かめる控えである。使う PR には残さない。本文を書いたのが、この実行とは限らないため。
 *
 * 題と本文を決める手順(`writeText`)は、呼ぶ側が渡す。実装の実行は `writePrText`、初期設定の実行は `writeSetupPrText` を渡す。
 * 手順が、文を書く段で実行の金額か時間の上限に達したと答えたときは(`WrittenPrText.limit`)、代わりの文のまま PR を作り、上限に達したことを、成功の実行の `failureDetail` に残す。
 * 代わりの文のときは、その後に、エージェントを起こさず(本文の主張の判定も起こさない)、金額と時間の残りも読まないので、上限に達した実行も、push と PR の作成まで進める。
 * 書けたときは、走査と閉じる語の包みの後、push の前に、本文の主張を記録と照らす(`checkBodyClaims`)。道具を持たない新しいセッションを1回だけ起こす。
 * 照らす間の失敗と上限は、記録に書くだけで、PR の作り方を変えない。止める合図(一時停止と中止)と、拡張の食い違い(`extension_mismatch`)は通す。
 *
 * @param context 検証を通った実行。
 * @param verified 検証の結果。直させた回数と検証の名前を折りたたみに書き、注意が必要な変更の印を、その設定から決める。コミットは、ブランチの変化の確かめと push に使う。
 * @param writeText 新しく PR を作るときに、題と本文を決める。着手のコミットから検証した HEAD までの変更と、検証した HEAD を受け取る。この後に、ファクトリーの記録を足す前の文を、走査にかける。
 */
export async function publish(
  context: RunContext,
  checked: Verified,
  writeText: (
    changes: readonly TreeChange[],
    head: string,
  ) => Promise<WrittenPrText>,
): Promise<void> {
  const { deps, run } = context;
  // 検証した先頭。PR 前のレビューの指摘を直したときは、直したコミットを検証した結果に替わる。
  let verified = checked;
  await dropOutdatedScreenshots(context, verified.head);
  // `context.run` は流れを始めた時の行。PR の作成の途中で止まった実行は、前の流れが PR を作り終えていることがある。
  // あれば、本文を書かせず、作り直さずに、その PR を使う。push はする。検証で直したコミットを送るため。
  // 記録は書き換える。注意が必要な変更の印を、送ったコミットに合わせるため。
  // 使うのは、先頭が今回検証したコミットの PR だけ。先頭が違えば、新しく作ろうとし、作る側の確かめで見つける。
  const existing =
    run.phase === "publishing"
      ? await deps.pullRequests.findOpen(
          run.repository,
          run.branch,
          verified.head,
        )
      : undefined;
  context.stop.check();
  setPhase(context, "publishing");
  let plan = await planPush(
    context,
    verified,
    approvedHeadsOf(context, verified.head),
  );
  // PR を作る前に、検証した変更を、新しいセッションでレビューして記録し、見つけた指摘を直す。
  // 使う PR(前の流れが作った PR)があるときは、もう PR があるので、レビューしない。
  if (existing === undefined) {
    await reviewBeforePullRequest(
      context,
      verified.head,
      plan.counted,
      plan.summary,
      verified.config.checks,
    );
    // レビューが指摘を見つけたときは、実装のセッションに渡して、直させる。直したコミットを検証できたときだけ、先頭を替える。
    // 替えたコミットは、検証済みのコミットとして、手順の最初(走査)からやり直す。直した後は、もう一度レビューしない。
    // CI のファイルの変更の承認は、直す前の先頭のものを引き継ぐ。直しが CI のファイルを変えたときは、直しを残さない。
    const fixed = await fixPrePrFindings(context, verified);
    if (fixed !== undefined) {
      verified = fixed;
      await dropOutdatedScreenshots(context, verified.head);
      // 分けたサブタスクなら、後で着くサブタスクに、直した後の変更を見せる。
      recordChildArrival(context, verified.head);
      plan = await planPush(
        context,
        verified,
        approvedHeadsOf(context, verified.head),
      );
    }
  }
  const { flagChanges, counted, dependencies } = plan;
  const target: Target =
    existing === undefined
      ? await newTarget(context, () => writeText(flagChanges, verified.head))
      : { kind: "existing", pullRequest: existing };
  // 閉じるかは、本文を書かせた後に決まる。閉じないときは、コミットの閉じる語がファクトリーの Issue を閉じることも、印に出す。
  // 前の流れが作った PR は、閉じる行を決め直さないので、閉じるときの印のままにする。
  const { flags, summary } =
    target.kind === "new" && !target.closes ? plan.keepingOpen : plan;
  // 本文のコマンドと主張を、記録と照らす。記録するだけで、止める合図のほかは、PR の作り方を変えない。
  // 照らす間に、道具を持たない新しいセッションを、1回だけ起動する。起動は、ここで終わる。この後にエージェントを起動する手順はない。
  // 使う PR(前の流れが作った PR)は、起動せず、この実行が前の流れで保存した結果を、そのまま使う。
  const claims: ClaimCheck | undefined =
    target.kind === "existing"
      ? savedClaimCheck(context)
      : await checkBodyClaims(context, {
          body: target.claimText,
          standIn: target.limit !== undefined,
          verified,
          files: counted,
        });
  // 結果は、再開した実行が使えるよう、PR を作る前に保存する。PR を作る実行の結果は、前の流れで失敗しても、引き継ぐ相手(修正の実行)がない。
  if (target.kind === "new" && claims !== undefined) {
    saveClaimCheck(context, claims);
  }
  // 記録の指摘の節は、エージェントが書いた文を含む。push の前に、節の文を走査する。`enterCritical` より前なので、一時停止と中止を受ける。
  const fix = await prePrFixRecord(context, verified.head);
  const missingTemplate = await missingTemplatePath(context);
  // 道具を使わせずに書かせるが、念のため、検証したものと同じブランチだけを push する。
  await ensureVerifiedBranch(context, verified);
  // PR の先頭になるコミットで、画面の操作を録り、変えた画面を撮る。後にエージェントを起こす手順はなく、どちらの成否も、この後の手順を変えない。
  const changedFiles = flagChanges.map((change) => change.path);
  await recordScreen(context, verified.head, changedFiles);
  await captureScreens(context, verified.head, changedFiles);
  // 貼る画面の名前は、エージェントが書いた文なので、一時停止と中止を受ける間に走査する。
  const captures = await prepareCaptureComment(context, verified.head);
  // ここから PR を作り終えるまでは、一時停止と中止を受けない。PR を作った後に、タスクを止めないため。
  context.stop.enterCritical();
  const pushed = await deps.pullRequests.push({
    fullName: run.repository,
    branch: run.branch,
    sha: verified.head,
  });
  if (!pushed.ok) throw new RunFailure("publish_failed", pushed.detail);
  const record = factoryRecord(context, verified, flags, dependencies, {
    claims:
      claims === undefined ? undefined : { check: claims, carried: false },
    fix,
    missingTemplate,
  });
  const created =
    target.kind === "existing"
      ? { ...target.pullRequest, reused: true }
      : await deps.pullRequests.create({
          fullName: run.repository,
          head: run.branch,
          sha: verified.head,
          base: target.base,
          title: target.text.title,
          body: joinBody(
            target.text.body,
            ...factoryClosingLines(context, target.closes),
            record,
          ),
        });
  if (!created.ok) throw new RunFailure("publish_failed", created.detail);
  // 前の流れが作った PR は、作るときに見つけたものも含めて、記録を書き換える。
  // 探しても読めなかった再開は、作る側の確かめで見つかるため。
  // 書き換えられなくても、PR はあるので、成功にして確認待ちで追い、そのことだけを残す。
  // 失敗にすると、開いた PR を追わなくなり、やり直しで2つ目の PR を作るため。
  const notes: string[] = [];
  if (target.kind === "new" && target.limit !== undefined) {
    notes.push(PR_TEXT_LIMIT_NOTES[target.limit]);
  }
  if (created.reused) {
    // 作ろうとして既にあった PR の本文は、確かめた文ではない。確かめたと書かず、結果も残さない。
    const reusedRecord =
      target.kind === "new" && claims !== undefined && !isNothingToCheck(claims)
        ? factoryRecord(context, verified, flags, dependencies, {
            claims: {
              check: notChecked(claims, "reused_pull_request"),
              carried: false,
            },
            fix,
            missingTemplate,
          })
        : record;
    if (target.kind === "new") forgetClaimCheck(context);
    const rewritten = await deps.pullRequests.rewriteBody({
      fullName: run.repository,
      number: created.number,
      rewrite: (body) =>
        withRecord(body, reusedRecord, factoryClosingLines(context)),
    });
    if (!rewritten.ok) {
      notes.push(`could not rewrite the factory record: ${rewritten.detail}`);
    }
  }
  // 注意が必要な変更か、大きい変更の PR には、PR 後のレビューを、人がラベルを付けなくても頼む。付けられなくても、実行は止めない。
  const autoReview = await requestAutoReview(context, {
    number: created.number,
    summary,
  });
  if (autoReview.kind === "failed") notes.push(autoReview.note);
  // 修正の実行が、人が本文を書き換えていないかを確かめる控え。この実行が書いた本文だけを残す。
  // 作ろうとして、既に開いていた PR を使った場合(`reused`)の本文は、ここで書いた文とは限らないので、残さない。
  const copy =
    target.kind === "new" && !created.reused
      ? { prBody: target.text.body }
      : {};
  keepCopyBeforePost(context, copy, captures !== undefined);
  // 録画と画像を貼れなくても、PR はあるので、実行は止めない。
  notes.push(
    ...(await postCaptureComment(context, captures, {
      number: created.number,
      sha: verified.head,
    })),
  );
  const finishedAt = deps.clock.now();
  const succeeded: RunChanges = {
    result: "succeeded",
    prNumber: created.number,
    prUrl: created.url,
    // GitHub のコメントの受け取りが、PR の先頭と照らす、ファクトリーが最後に push したコミット。
    pushedSha: verified.head,
    ...(summary === undefined ? {} : { changeSummary: summary }),
    ...(autoReview.kind === "requested"
      ? { autoReviewReasons: autoReview.reasons }
      : {}),
    ...(notes.length === 0 ? {} : { failureDetail: notes.join("\n\n") }),
    ...copy,
  };
  // PR はできているので、タスクが先に動かされていても、実行は成功にし、そのことだけを残す。
  finishInReview(context, "pr_created", finishedAt, succeeded, notes);
}

// 本文の控えを、録画と画像を貼る前に書く。貼る間に止まると、再開した実行は、この PR を既にあったものとして扱い、控えを残せないため。
function keepCopyBeforePost(
  { deps, run }: RunContext,
  copy: { readonly prBody?: string },
  posts: boolean,
): void {
  if (posts && copy.prBody !== undefined) deps.runs.update(run.id, copy);
}

/**
 * CI のファイルの変更の承認を数える先頭を決める。
 *
 * 先頭と、その先頭が直しで残したコミット(`fixedHeadSha`)なら、直す前の先頭を含める。
 * 直しは、CI のファイルを変えたときに、コミットを残さない(`ci_files`)。コミットを残した記録だけが、CI のファイルに触れていないと言える。
 * 直しの後、push の前に止まって再開しても、直す前の先頭の承認が、そのまま効く。
 *
 * @param context 実行。
 * @param head 検証した先頭。
 * @returns 承認を数える先頭。先頭を含む。
 */
function approvedHeadsOf(context: RunContext, head: string): string[] {
  return [head, ...headsBeforeFix(context, head)];
}

// 直しが、この先頭に替えた、直す前の先頭。コミットを残した直しだけを見る。
function headsBeforeFix(context: RunContext, head: string): string[] {
  return context.deps.prePrReviews
    .listFixesByRun(context.run.id)
    .flatMap((fix) =>
      fix.state === "finished" &&
      fix.outcome === "fixed" &&
      fix.fixedHeadSha === head
        ? [fix.headSha]
        : [],
    );
}

// この実行のレビューの指摘に、確かめ切れなかった `must` があるか。PR の本文で、人に聞かせる。
function hasUnconfirmedFinding(context: RunContext): boolean {
  return context.deps.prePrReviews
    .listFixesByRun(context.run.id)
    .some(
      (fix) =>
        fix.state === "finished" &&
        fix.findings.some(({ status }) => status === "unconfirmed"),
    );
}

// PR を作る手順のうち、走査から、印と変更の要約を決めるまで。検証した先頭ごとに行う。
// PR 前のレビューの指摘を直したときは、直したコミットで、もう一度行う。
type PushPlan = {
  /** 消した行の数を添えた、PR ぜんたいの変更。PR の文を書かせるときも、同じ一覧を渡す。 */
  readonly flagChanges: readonly TreeChange[];
  /** 行の数を添えた差分。読めなかったときは undefined。 */
  readonly counted: readonly TreeDiffEntry[] | undefined;
  readonly dependencies: DependencyCheck;
  readonly flags: readonly ReviewFlag[];
  readonly summary: ChangeSummary | undefined;
  /**
   * ファクトリーの行が Issue を閉じないとき(`Target.closes` が false)の、印と変更の要約。
   * コミットのメッセージの、ファクトリーの Issue を閉じる語も、印に数える。
   */
  readonly keepingOpen: FlagsAndSummary;
};

/**
 * 検証した先頭を、秘密の値の走査にかけ、変更を読み、push の前の確かめを通し、印と変更の要約を決める。
 *
 * 印と変更の要約は、PR 前のレビューを行うかの判断にも、PR の記録にも使う。1回だけ決め、両方が同じ値を読む。
 * CI のファイルの変更を承認した先頭(`approvedHeads`)が、この先頭を含めば、承認を求めずに通す。
 * PR 前のレビューの指摘の直しは、CI のファイルを変えたときに残さないので、直す前の先頭の承認を、直した先頭に引き継げる。
 *
 * @param context 検証を通った実行。
 * @param verified 検証の結果。
 * @param approvedHeads CI のファイルの変更の承認を数える先頭。
 */
async function planPush(
  context: RunContext,
  verified: Verified,
  approvedHeads: readonly string[],
): Promise<PushPlan> {
  const { deps, run } = context;
  await scanForLeaks(context, verified.head);
  // PR ぜんたいの変更。PR の文と、注意が必要な変更の印は、これから決める。
  const changes = await deps.git.changesSince(
    run.repository,
    context.configSha,
    verified.head,
  );
  // 変更の要約の元になる、行の数を添えた差分。印と同じ範囲を、push の直前ではなく、ここで読む。push するのは `verified.head` で、ブランチが動けば `ensureVerifiedBranch` が失敗にするので、読んだ先頭と push する先頭は同じである。
  const counted = await readChangeDiff(context, verified.head);
  // 文を書かせるときに渡す、書き換えたテストの一覧が、行を足しただけの変更を除けるよう、消した行の数を添える。
  const flagChanges = withDeletedLines(changes, counted);
  const { added, links } = await readPushScope(context, verified.head, changes);
  const ciPaths = ciFilePaths(changes, links);
  const closingReadings = await readCommitClosingReadings(
    deps,
    run,
    context.item.effectiveProductId,
    context.configSha,
    verified.head,
  );
  const { skippedTests, contents, dependencies } =
    await readScansAndDependencies(context, verified.head, {
      counted,
      changes,
    });
  context.stop.check();
  await checkBeforePush(
    context,
    verified.head,
    ciFilePaths(added, links),
    approvedHeads,
  );
  const decide = (closingReferences: CommitClosingRead) =>
    decideFlags(verified, {
      flagChanges,
      counted,
      ciPaths,
      closingReferences,
      skippedTests,
      contents,
    });
  return {
    flagChanges,
    counted,
    dependencies,
    ...decide(closingReadings.closing),
    keepingOpen: decide(closingReadings.keepingOpen),
  };
}

/**
 * ブランチと作業ツリーが、検証した時から変わっていないかを確かめる。変わっていれば、push させずに失敗にする。
 *
 * HEAD がブランチを離れていれば `publish_failed`、検証の後にコミットが変わったか、コミットしていない変更があれば `checks_failed`。
 * 確かめてから push するまでの間に、エージェントの残したプロセスがブランチを動かしうる。
 * push は渡したコミットを送るので、検証していないコミットは送らない。ここでは、送るものとブランチが食い違うことを知らせる(`publish_failed`)。
 *
 * @param context 検証を通った実行。
 * @param verified 検証の結果。
 */
export async function ensureVerifiedBranch(
  context: RunContext,
  verified: Verified,
): Promise<void> {
  const { deps, run } = context;
  const left = await leftBranch(context);
  if (left !== undefined) throw new RunFailure("publish_failed", left);
  // ブランチの先頭は1回だけ読み、コミットの並びも、先頭との照らし合わせも、その SHA で行う。
  const tip = await deps.git.branchHead(
    run.repository,
    context.worktree,
    run.branch,
  );
  const changed =
    tip !== undefined &&
    (await committedShas(context, tip)) !== verified.commits;
  if (changed || !(await deps.git.isClean(context.worktree))) {
    throw new RunFailure(
      "checks_failed",
      "the branch changed after verification",
    );
  }
  if (tip !== verified.head) {
    const now = tip === undefined ? "now deleted" : `now at ${short(tip)}`;
    throw new RunFailure(
      "publish_failed",
      `the branch ${run.branch} is not at the verified commit ${short(verified.head)} (${now})`,
    );
  }
}

// 本文の後に足す、Issue を閉じる行。Issue から足したタスクでなければ、足さない。
// 設計で分けたサブタスクは、親の Issue を参照する行だけを足す(`closingTarget`)。親が Issue から来ていなければ、足さない。
// 本文は、足す前に閉じる語を包んである(`newTarget`)ので、この行が、閉じる参照のただ1つになる。
// `closes` が false なら、閉じずに参照する行にする(`closingSections`)。省くと、閉じる行にする。
export function factoryClosingLines(
  context: RunContext,
  closes = true,
): string[] {
  const target = closingTarget(
    context.deps,
    context.run,
    context.item.effectiveProductId,
  );
  return target === undefined
    ? []
    : closingSections(
        target.issue,
        target.pullRequest,
        closes && target.closes,
      );
}

// 注意が必要な変更の印と、変更の要約(`decideFlags`)。
type FlagsAndSummary = {
  readonly flags: readonly ReviewFlag[];
  readonly summary: ChangeSummary | undefined;
};

// 作る PR。前の流れが作った PR を使うか、新しく作るか。
type Target =
  | { readonly kind: "existing"; readonly pullRequest: OpenPullRequest }
  | {
      readonly kind: "new";
      readonly text: PrText;
      /** 本文の主張の確認が読む、エージェントが書いた部分。閉じる語を包んである。 */
      readonly claimText: string;
      readonly base: string;
      readonly limit: RunLimit | undefined;
      /** 元の Issue を閉じる行を足すか。false なら、参照する行を足す(`WrittenPrText.keepsIssueOpen`)。 */
      readonly closes: boolean;
    };

// push するコミットを走査する。PR の本文を書かせる前に行い、見つかったときに書かせる費用を払わない。
// 走査するのは、範囲の起点の後から。除外は、エージェントが変えられないよう、`configSha` のコミットを `ignoreFrom` で渡す。
// 一時停止と中止は、走査の間も受ける(`scanCommits`)。
// 足したコミットがない実行(衝突なしに取り込めた既定のブランチを push する実行)は、範囲が空なので走査しない。push するマージのコミットは、`scanMergeCommitObject` が走査する。
export async function scanForLeaks(
  context: RunContext,
  head: string,
): Promise<void> {
  if (head === context.base) return;
  const { deps, run } = context;
  const verdict = await scanCommits(deps.leaks, context.stop, {
    fullName: run.repository,
    from: context.base,
    ignoreFrom: context.configSha,
    to: head,
  });
  failOnLeak(verdict);
}

/**
 * push するきれいなマージのコミットの、生のオブジェクトを、秘密の値の走査にかける。
 *
 * マージのコミットは、範囲の走査(`scanForLeaks`)に入らない。作者の名前とメールアドレスは、利用者の設定から読むが、エージェントも書ける。
 * そのため、読み方によらず、オブジェクトの全体を文として走査する。読めないか走査できなければ、`leak_scan_failed` にする。
 * `enterCritical` より前に行う。走査の間も、一時停止と中止を受ける。
 *
 * @param context 検証を通った、衝突の解消の実行。
 * @param sealed きれいなマージのコミット。複製にあること。
 */
export async function scanMergeCommitObject(
  context: RunContext,
  sealed: string,
): Promise<void> {
  const { deps, run } = context;
  let object: string;
  try {
    object = await deps.git.readCommitObject(run.repository, sealed);
  } catch (error) {
    context.stop.check();
    throw new RunFailure(
      "leak_scan_failed",
      `could not read the merge commit to scan it: ${String(error)}`,
    );
  }
  context.stop.check();
  failOnLeak(await scanMergeCommit(deps.leaks, context.stop, object));
}

// CI のパスのリンクの集合。リンクは、エージェントが変えられないよう、`configSha` のコミットと範囲の起点から読む(`readCiLinks`)。
async function ciLinks(context: RunContext): Promise<ReadonlySet<string>> {
  const links = await readCiLinks(
    context.deps.git,
    context.run.repository,
    context.configSha,
    context.base,
  );
  context.stop.check();
  return links;
}

// 差分のうち、CI のファイルのパス。
export function ciFilePaths(
  changes: readonly TreeChange[],
  links: ReadonlySet<string>,
): readonly string[] {
  return changes
    .filter((change) => isCiFile(change, links))
    .map((change) => change.path);
}

/**
 * この実行が足した変更と、CI のパスのリンクを読む。止めるかどうかは、この2つで決める(`checkBeforePush`)。
 *
 * 足した変更は、範囲の起点(`RunContext.base`)から検証した HEAD まで。起点が `configSha` と同じなら、同じ差分なので読み直さない。
 * 読んだ後に、リンクを読む(`ciLinks`)。
 *
 * @param context 検証を通った実行。
 * @param head 検証したコミット。
 * @param changes PR ぜんたいの変更(`changesBaseOf` から `head` まで)。範囲の起点が `configSha` と同じときに、そのまま返す。既定のブランチを取り込んだ実行の起点は、取り込みのコミットなので、同じにならない。
 * @returns 足した変更と、CI のパスのリンク。
 */
export async function readPushScope(
  context: RunContext,
  head: string,
  changes: readonly TreeChange[],
): Promise<{
  readonly added: readonly TreeChange[];
  readonly links: ReadonlySet<string>;
}> {
  const added =
    context.base === context.configSha
      ? changes
      : await context.deps.git.changesSince(
          context.run.repository,
          context.base,
          head,
        );
  return { added, links: await ciLinks(context) };
}

/**
 * 飛ばす書き方を足したテストのファイルと、差分を読む人に見えない変更と、足した依存を読む。どれも、PR の記録の印に使う。
 *
 * どれも、印と同じ範囲の差分から読む。
 * 差分を読めなかったときは、足したか変えたテストのファイルを、確かめられなかったものとして知らせる(`unreadWithoutDiff`)。
 * 変わった `package.json` も、読めなかったものとして知らせる(`readAddedDependencies`)。
 *
 * @param context 検証を通った実行。
 * @param head 検証したコミット。
 * @param input `counted` は行の数を添えた差分(読めなかったときは undefined)、`changes` は同じ範囲の、変わったファイルの一覧。
 * @returns 飛ばす書き方を足したテストのファイルと、差分を読む人に見えない変更と、追加した依存の確認の結果。
 */
export async function readScansAndDependencies(
  context: RunContext,
  head: string,
  input: {
    readonly counted: readonly TreeDiffEntry[] | undefined;
    readonly changes: readonly TreeChange[];
  },
): Promise<{
  readonly skippedTests: TestScan;
  readonly contents: ContentScan;
  readonly dependencies: DependencyCheck;
}> {
  const { counted, changes } = input;
  const skippedTests =
    counted === undefined
      ? unreadWithoutDiff(changes)
      : await scanTestFiles(context.deps, context.run.repository, counted);
  const contents = await scanContents(
    context.deps,
    context.run.repository,
    { from: changesBaseOf(context), to: head },
    input,
  );
  const dependencies = await readAddedDependencies(
    context,
    head,
    counted,
    changes,
  );
  return { skippedTests, contents, dependencies };
}

// push の直前に、向かう先が正しいリポジトリかを確かめる。確かめられなければ、`publish_failed` にする。
// 止める側の設定(`holdsWorkflowChanges`)で、差分に CI のファイルがあれば、承認したコミットでない限り、`ci_files_changed` で止める。
// PR の文を書かせる前(`newTarget` より前)に行う。止めるときに、書かせる費用を払わないため。
// `enterCritical` より前なので、確かめの間も一時停止と中止を受ける。
export async function checkBeforePush(
  context: RunContext,
  head: string,
  ciPaths: readonly string[],
  approvedHeads: readonly string[] = [head],
): Promise<void> {
  const { deps, run } = context;
  const target = await deps.checkPushTarget({
    workItemId: run.workItemId,
    repository: run.repository,
  });
  context.stop.check();
  if (target.kind === "blocked") {
    throw new RunFailure("publish_failed", target.detail);
  }
  if (
    !holdsWorkflowChanges(context.config) ||
    ciPaths.length === 0 ||
    approvedHeads.some((approved) => pushApproved(run, approved))
  ) {
    return;
  }
  throw new RunPaused(head);
}

// 向き先を先に読む。読めずに失敗する実行に、本文を書かせる費用を払わないため。
// 書かせた文は、PR を作る前に走査し、走査を通った後に、題と本文の閉じる語を包む(`neutraliseClosingKeywords`)。
// 題も包む。開いている PR の題は、GitHub が読まないが、マージのコミットとスカッシュのコミットの既定のメッセージには、題が入る。
// 包むのは、本文の全体。初期設定の PR のように、ファクトリーが足した節も含むが、節に閉じる語はない。
// 包む前に、タスクの画像への参照も除く(`publicText`)。控え(`prBody`)に残す文と、GitHub に書く文を、同じにするため。
async function newTarget(
  context: RunContext,
  writeText: () => Promise<WrittenPrText>,
): Promise<Target> {
  const base = context.defaultBranch ?? (await readDefaultBranch(context));
  const written = await writeText();
  const text = await scanWrittenText(context, written);
  return {
    kind: "new",
    base,
    text: {
      title: publicTitle(context, text.title),
      body: publicText(text.body),
    },
    claimText: publicText(written.claimText ?? text.body),
    limit: written.limit,
    closes: written.keepsIssueOpen !== true,
  };
}

/**
 * エージェントが書いた PR の文を、走査の後に、GitHub に書く文にする。
 *
 * タスクの画像への参照を除いてから、参照が続く閉じる語を包む。逆にすると、除いたことで、閉じる語と参照がつながりうるため。
 *
 * @param text 走査を通った、題か本文。
 * @returns GitHub に書き、控えに残す文。
 */
export function publicText(text: string): string {
  return neutraliseClosingKeywords(withoutImageReferences(text));
}

// 題が画像への参照だけで、除くと空になるときの、決まった題。
const FALLBACK_TITLE = "chore: update the repository";

// 種類とコロンだけの題(`docs:`、`fix(ui)!:`)。
const TYPE_ONLY = /^\s*\w+(?:\([^()]*\))?!?:\s*$/;

// 画像への参照を除いた題。種類だけが残ったら、中身がないので、空にする。参照のない題は、変えない。
function titleWithoutImages(title: string): string {
  const shown = withoutImageReferences(title);
  return shown !== title && TYPE_ONLY.test(shown) ? "" : shown;
}

// GitHub に書く題。除いて空になったら、タスクの題を使う。タスクの題も、同じに除く。
function publicTitle(context: RunContext, title: string): string {
  return (
    [title, context.item.title]
      .map((text) => neutraliseClosingKeywords(titleWithoutImages(text)))
      .find((text) => text.trim() !== "") ?? FALLBACK_TITLE
  );
}

/**
 * エージェントが書いた題と本文を、秘密の値の走査にかける。
 *
 * 記録の折りたたみを足す前の文で、push の前に行う。
 * `enterCritical` より前なので、走査の間も一時停止と中止を受ける(`scanPullRequestText`)。
 * 見つかれば `leak_found`、走査できなければ `leak_scan_failed` で失敗にする。
 *
 * @param context 検証を通った実行。
 * @param text 走査する題と本文。題を書き直さないときは、題を空にする。
 */
export async function scanPrText(
  context: RunContext,
  text: PrText,
): Promise<void> {
  failOnLeak(await readPrTextVerdict(context, text));
}

// 題と本文を走査にかけ、結果を返す。失敗にするかは、呼ぶ側が決める。
// 公開する文(`publicTitle` と `publicText`)が違えば、その文も走査する。画像への参照を除いて前後がつながるか、題がタスクの題に替わると、走査していない値が載りうるため。
async function readPrTextVerdict(
  context: RunContext,
  { title, body }: PrText,
): Promise<LeakVerdict> {
  const scan = (text: PrText) =>
    scanPullRequestText(context.deps.leaks, context.stop, {
      title: text.title,
      body: text.body,
    });
  const verdict = await scan({ title, body });
  if (
    verdict.kind !== "clean" ||
    (withoutImageReferences(title) === title &&
      withoutImageReferences(body) === body)
  ) {
    return verdict;
  }
  return scan({
    title: title === "" ? "" : publicTitle(context, title),
    body: publicText(body),
  });
}

// 書かせた文を走査にかけ、PR に使う文を返す。見つかったとき、走査できなかったときは、失敗にする。
// 例外は、代わりの文(`limit` がある)の本文が見つかったとき。作業の最後の文だけが原因かもしれず、検証を通った作業を失わないよう、その文を省いた本文に替えて、もう一度走査する。
// 省いた本文も見つかれば、失敗にする。見つかった中身は、どこにも書かない。
// 節に入れたエージェントの文は、記号を整える前の文も走査する(`scanProseSources`)。代わりの文には、この文はない。
async function scanWrittenText(
  context: RunContext,
  written: WrittenPrText,
): Promise<PrText> {
  const verdict = await readPrTextVerdict(context, written);
  if (
    verdict.kind === "found" &&
    written.limit !== undefined &&
    written.bodyWithoutMessage !== undefined
  ) {
    const without = { title: written.title, body: written.bodyWithoutMessage };
    await scanPrText(context, without);
    return without;
  }
  failOnLeak(verdict);
  failOnLeak(
    await scanProseSources(
      context.deps.leaks,
      context.stop,
      written.proseSources ?? [],
    ),
  );
  return written;
}

// 走査が通らなかったときの失敗にする。文の走査も、見つかったものは `leak_found` にする。
// `clean` のときだけ先へ進む。
function failOnLeak(verdict: LeakVerdict): void {
  if (verdict.kind === "clean") return;
  throw new RunFailure(
    verdict.kind === "found" ? "leak_found" : "leak_scan_failed",
    verdict.detail,
  );
}

/**
 * エージェントに PR のタイトルと本文を書かせる。形に沿った結果がなくても、PR は作る。エージェントの作業を無駄にしないため。
 *
 * 同じセッションのキャッシュを読めるときは、作業の起動と同じ道具で、呼び出しを断り、答えを文で書かせる。読めないときは、道具を渡さず、形に沿った結果で答えさせる(`askPrText`)。
 * 既存のテストのファイルを変えているときだけ、本文に、変えたテストと理由の節を頼む(`prTextPrompt`)。
 * 書かせる起動が、実行の金額か時間の上限に達したときも、PR は作る。検証とレビューを通った作業を、文が書けないことで失わないため(`untilRunLimit`)。
 * このときの題はタスクの題、本文は作業の最後の文(`RunContext.lastMessage`)で、先頭に、代わりの文であることを書く(`standInBody`)。
 * 決まった形の答えがなく、起動の最後の文を本文にするときも、長さを切り、開いたままのコードのフェンスを閉じる(`limitBody`)。
 *
 * @param context 検証を通った実装の実行。同じセッションに頼む。
 * @param changes PR ぜんたいの変更。印と同じ範囲で、`publish` が渡す。
 * @param head 検証した先頭。題の手本にする、この作業のコミットを読む(`commitMessagesOf`)。
 * @returns PR の題と本文。`publish` の `writeText` に渡す。上限に達したときは、達した上限を `limit` に持つ。
 */
export async function writePrText(
  context: RunContext,
  changes: readonly TreeChange[],
  head: string,
): Promise<WrittenPrText> {
  const asked = await askPrText(
    context,
    async (answer) =>
      prTextPrompt(
        await findTemplate(context),
        () => context.deps.ids.generate(),
        changedTestFiles(changes),
        answer,
        await commitMessagesOf(context, head),
        await collectNameUses(context, {
          from: changesBaseOf(context),
          to: head,
        }),
        hasUnconfirmedFinding(context),
      ),
    context.deps.prText,
  );
  // 本文の主張の確認には、節を足す前の本文を渡す(`claimText`)。入れなかった理由は、確かめる主張ではないため。
  if (asked.kind === "limited") {
    const body = standInBody(context, asked.limit, false);
    return {
      title: context.item.title,
      body: withOmissions(body, undefined),
      claimText: body,
      limit: asked.limit,
      bodyWithoutMessage: withOmissions(
        standInBody(context, asked.limit, true),
        undefined,
      ),
      keepsIssueOpen: true,
    };
  }
  const parsed = asked.parsed;
  if (parsed === undefined) {
    const body = unreadBody(context, asked, withoutPrTextMarkers);
    return {
      title: context.item.title,
      body: withOmissions(body, undefined),
      claimText: body,
      keepsIssueOpen: true,
    };
  }
  return {
    title: parsed.title,
    body: withOmissions(parsed.body, parsed.omitted),
    claimText: parsed.body,
    proseSources: omissionSources(parsed.omitted),
    keepsIssueOpen: !closesIssue(parsed.omitted),
  };
}

// 本文の後に、頼まれた範囲で入れなかった部分の節を足す(`omissionsSection`)。
// ファクトリーが足すので、エージェントが節を書き忘れても、本文に残る。読めなかったときは、読めなかったと書く。
// 本文が開いたままのコードの囲みで終わると、節がコードに入るので、先に囲みを閉じる(`closeCodeFence`)。
function withOmissions(
  body: string,
  omitted: readonly PrOmission[] | undefined,
): string {
  return joinBody(closeCodeFence(body), omissionsSection(omitted));
}

/**
 * この作業のコミットのメッセージを、古い順に返す。PR の題を、その件名に揃えさせるため(`commitTitleLines`)。
 *
 * 範囲は、検証が数えるコミットと同じく、範囲の起点(`RunContext.base`)の後から `head` までである。
 * ただし、最初の親だけをたどる。作業の中で既定のブランチを取り込んだときに、取り込んだ他人のコミットの件名を、手本に混ぜないため。
 * コミットは、SHA から参照のない一時のリポジトリで読む(`commitsBetween`)。
 *
 * @param context 検証を通った実行。
 * @param head 検証した先頭。
 * @returns コミットのメッセージ。本文と署名を含む。
 */
export async function commitMessagesOf(
  context: RunContext,
  head: string,
): Promise<string[]> {
  const commits = await context.deps.git.commitsBetween(
    context.run.repository,
    context.base,
    head,
    { firstParent: true },
  );
  return commits.map((commit) => commit.message);
}

/**
 * 読めなかった答えの代わりに置く、本文を作る。
 *
 * 形に沿った結果で答えさせた起動(`structured`)は、答えの文が、エージェントの最後の文である。長さを切って、そのまま本文にする。
 * 文で答えさせた起動(`text`)の答えの文は、決まった形の行や JSON の囲みを含むので、そのまま載せない。
 * 作業の最後の文(`RunContext.lastMessage`)を本文にする。残っていなければ(再開した実行など)、`fromAnswer` で答えの文から作る。
 * どちらも、長さを切り、開いたままのフェンスを閉じる(`limitBody`)。
 *
 * @param context 実行。
 * @param answered `askPrText` の答えた結果。
 * @param fromAnswer 作業の最後の文がないときに、答えの文から本文を作る関数。
 */
export function unreadBody(
  context: RunContext,
  answered: { readonly form: AnswerForm; readonly resultText: string },
  fromAnswer: (resultText: string) => string,
): string {
  if (answered.form === "structured") return limitBody(answered.resultText);
  const message = context.lastMessage.current?.trim() ?? "";
  return limitBody(message === "" ? fromAnswer(answered.resultText) : message);
}

/** PR の文の答えを読む手。`PrTextFormat` と `SetupPrTextFormat` が、この形である。 */
type PrTextReader<T> = {
  /** `--json-schema` で渡す、答えの形。 */
  readonly jsonSchema: string;
  /** 形に沿った結果(`structuredOutput`)を読む。 */
  parse(value: unknown): T | undefined;
  /** 文で答えさせた結果(`resultText`)を読む。 */
  parseText(text: string): T | undefined;
};

/**
 * 同じセッションに、PR の文を書かせる起動を流し、答えを読む。実行の金額か時間の上限に達したときは、投げずに、達した上限を返す(`untilRunLimit`)。
 *
 * 書かせる起動は、2通りある(`askInForm`)。
 * - 続けるセッションのキャッシュを読める(`keepsCache`)ときは、作業の起動と同じ道具で、呼び出しを断り、答えを文で書かせる(`answerKeepingCache`)。結果の文を読む(`parseText`)
 * - 読めないとき(PR の文のモデルが、作業のモデルと違う)は、道具を渡さず、`--json-schema` で答えさせる(`answer`)。形に沿った結果を読む(`parse`)
 *
 * どちらも、読めなければ `parsed` は undefined で、呼ぶ側が代わりの文にする。結果の文(`resultText`)は、代わりの本文に使うために返す。
 *
 * @param context 検証を通った実行。同じセッションに頼む。
 * @param prompt 頼む文を作る。答えの渡し方(`AnswerForm`)を受け取り、その形を頼む文を返す。
 * @param reader 答えの形と、結果の読み方。
 * @returns 読んだ答えと結果の文か、達した上限。
 */
export async function askPrText<T>(
  context: RunContext,
  prompt: (answer: AnswerForm) => Promise<string>,
  reader: PrTextReader<T>,
): Promise<
  | {
      readonly kind: "answered";
      /** 答えの渡し方。`text` は文で答えさせ、`structured` は形に沿った結果で答えさせた。 */
      readonly form: AnswerForm;
      readonly parsed: T | undefined;
      readonly resultText: string;
    }
  | { readonly kind: "limited"; readonly limit: RunLimit }
> {
  const asked = await untilRunLimit(async () => {
    const answered = await askInForm(context.session, {
      prompt,
      jsonSchema: reader.jsonSchema,
      purpose: "text",
    });
    return {
      form: answered.form,
      // 文で答えさせた答えは、PR の文の読み方(`parseText`)で、結果の文から読む。
      parsed:
        answered.form === "text"
          ? reader.parseText(answered.resultText)
          : reader.parse(answered.value),
      resultText: answered.resultText,
    };
  });
  return asked.kind === "limited"
    ? asked
    : { kind: "answered", ...asked.outcome };
}

// 上限に達した実行に残す、決まった文。エージェントの文は含めない。
const PR_TEXT_LIMIT_NOTES: Readonly<Record<RunLimit, string>> = {
  budget_exceeded:
    "the pull request text was not written because the run used up the budget",
  time_exceeded:
    "the pull request text was not written because the run used up the time limit",
};

/**
 * PR の文を書く段が上限に達したときの、代わりの本文を作る。
 *
 * 先頭に、上限に達したことと、題と本文の出どころを書く。その後に、作業の最後の文を置く。
 * 作業の最後の文は、主のセッションの `work` が最後に完了したときの文である。直しの後なら、直しの文になる。
 * 最後の文は、長さの上限で切り、開いたままのフェンスを閉じる(`limitBody`)。残っていなければ(再開した実行など)、残っていないと書く。
 * エージェントの文なので、決まった形の本文と同じく、走査と閉じる語の無効化を通す(`newTarget`)。
 * `withoutMessage` が真なら、文を置かず、走査に引っかかったため省いたと書く。引っかかった文の中身は書かない。
 *
 * @param context 実装の実行。
 * @param limit 達した上限。
 * @param withoutMessage 作業の最後の文を省くなら true。
 * @returns 代わりの本文。
 */
export function standInBody(
  context: RunContext,
  limit: RunLimit,
  withoutMessage: boolean,
): string {
  const message = context.lastMessage.current?.trim() ?? "";
  // 本文の先頭の断り。PR を読む人に、文をエージェントが書いたのではないと伝える。
  const head = `> この題と本文は、PR の文を書く段が${RUN_LIMIT_LABELS[limit]}の上限に達したため、ファクトリーが代わりに置いた文です。`;
  if (withoutMessage && message !== "") {
    return `${head}\n> 題はタスクの題です。作業の最後の文は、秘密の値の走査に引っかかったため、省きました。`;
  }
  return message === ""
    ? `${head}\n> 題はタスクの題です。作業の最後の文は残っていません。`
    : `${head}\n> 題はタスクの題で、本文は作業の最後の文です。\n\n${limitBody(message)}`;
}

// `default_branch` を足す前に準備した実行は、PR の向き先を知らない。PR を作るのにネットワークを使うので、ここで複製を最新にして読む。
async function readDefaultBranch(context: RunContext): Promise<string> {
  const synced = await context.deps.git.sync(context.run.repository);
  context.stop.check();
  if (!synced.ok) throw new RunFailure("publish_failed", synced.detail);
  return synced.defaultBranch;
}

/**
 * PR の本文の型を集める。骨組みは、いつも本体のテンプレートである。
 *
 * 足す欄は、プロダクトの拡張リポジトリの `pr-template.md`、設定のファイルの `prTemplate` の順に並べる。広い段から狭い段への順である。
 * リポジトリの標準の置き場のテンプレートは、人が手で作る PR のものなので、読まない。
 * `prTemplate` のファイルがなければ、足さない。そのことは、記録に書く(`missingTemplatePath`)。
 * 空白だけのファイルも、足さない。
 *
 * @param context 準備を終えた実行。
 * @returns PR の本文の型。
 */
export async function findTemplate(context: RunContext): Promise<PrTemplate> {
  const { extension } = context;
  const productTemplate =
    extension === null
      ? undefined
      : await context.deps.git.readFile(
          extension.repository,
          extension.sha,
          PRODUCT_TEMPLATE,
        );
  const configured = await readConfiguredTemplate(context);
  return {
    base: context.deps.factoryPrTemplate,
    additions: [productTemplate, configured?.text]
      .filter((text) => text !== undefined)
      .filter((text) => text.trim() !== ""),
  };
}

// 設定のファイルの `prTemplate` のファイルを読む。エージェントが変えられないよう、`configSha` のコミットから読む。
// パスは、書いたとおりに照らす。git のパスは大文字と小文字を分けるので、違う綴りは、ないものとして扱う。
// 設定になければ undefined。ファイルがなければ、`text` が undefined。
async function readConfiguredTemplate(
  context: RunContext,
): Promise<
  { readonly path: string; readonly text: string | undefined } | undefined
> {
  const path = context.config?.prTemplate ?? null;
  if (path === null) return undefined;
  const text = await context.deps.git.readFile(
    context.run.repository,
    context.configSha,
    path,
  );
  return { path, text };
}

/**
 * 設定のファイルの `prTemplate` が指すのに、ないファイルのパスを返す。記録に書くため。
 *
 * `enterCritical` より前に呼ぶ。
 *
 * @param context 準備を終えた実行。
 * @returns ないファイルのパス。設定になければ、またはファイルがあれば undefined。
 */
export async function missingTemplatePath(
  context: RunContext,
): Promise<string | undefined> {
  const configured = await readConfiguredTemplate(context);
  return configured?.text === undefined ? configured?.path : undefined;
}

// ファクトリーの記録の折りたたみの見出し。記録を書き換えるときは、この始まりから閉じるタグまでを置き換える。
const RECORD_SUMMARY = "ファクトリーの記録";
// GitHub の画面で直した本文は、改行が CRLF になる。
const RECORD_START = new RegExp(
  `<details>\\r?\\n\\r?\\n<summary>${RECORD_SUMMARY}`,
  "g",
);
const RECORD_END = "</details>";
// 記録の本当の終わりのタグ。記録の中のタグは、いつも行の先頭にある。
// リポジトリとエージェントから来た文は、コードの範囲にして1行に畳むので(`codeSpan`)、行の先頭には来ない。
// この修正の前に書いた記録も、同じ作りなので、同じ探し方で終わりを見つけられる。
const RECORD_END_LINE = new RegExp(`\\r?\\n${RECORD_END}`, "g");
// 記録に、リポジトリ、エージェント、レジストリから来た文を書けないとき、代わりに書く文。
const HIDDEN_PATH = "表示できないパス";
const HIDDEN_NAME = "表示できない名前";

// 記録の終わりのタグの位置を返す。見つからなければ -1。
// 行の先頭のタグを先に探す。なければ、最初のタグを終わりとする(人が直して、タグが行の途中にある本文のため)。
function recordEnd(body: string, start: number): number {
  RECORD_END_LINE.lastIndex = start;
  const line = RECORD_END_LINE.exec(body);
  return line === null
    ? body.indexOf(RECORD_END, start)
    : line.index + line[0].length - RECORD_END.length;
}
// 記録の、注意が必要な変更の1行に並べる、パスと参照の上限。
const RECORD_FLAG_ITEMS = 50;
// 記録の、足した依存の行の上限。問い合わせる数の上限(50)を超えた分の、確かめていない行も並べられるようにする。
const RECORD_DEPENDENCY_ITEMS = 100;
// 記録の、足した依存の行の、文字数の合計の上限。本文が GitHub の大きさの上限(65,536文字)に近づかないため。
const RECORD_DEPENDENCY_CHARS = 8_000;

/**
 * 本文の、ファクトリーの記録より前の文を返す。記録がなければ、本文の全体を返す。
 *
 * 記録は、本文に書いたコマンドを引用するので、本文の中に引用が残るかを調べるときは、記録を除く(`carriedOver`)。
 * 記録の始まりは、最後に現れた折りたたみの始まりである(`withRecord` と同じ)。
 *
 * @param body PR の今の本文。
 */
export function proseBeforeRecord(body: string): string {
  const start = [...body.matchAll(RECORD_START)].at(-1)?.index;
  return start === undefined ? body : body.slice(0, start);
}

// 前の流れが作った PR の本文の、ファクトリーの記録を置き換える。
// 記録の前の文は、ファクトリーの閉じる行(`keepLines`)のほかの閉じる語を包む(`neutraliseClosingKeywords`)。この変更の前に作った PR も、次の書き換えで直る。
// 記録の後の文は、人が足したものなので、包まない。
// 最後に現れた始まりから、その後の最初の、行の先頭の閉じるタグまでが、記録である(記録は折りたたみを入れ子にしない。`recordEnd`)。
// 記録の前後の文は、改行も含めて、そのまま残す。人が記録の後に足した文を消さないため。
// 閉じるタグが見つからなければ、記録の始まりから本文の終わりまでを置き換える。改行は LF にそろえる。
// 人が記録を消していれば、本文の後に足す。
export function withRecord(
  body: string,
  record: string,
  keepLines: readonly string[],
): string {
  const safe = (text: string) => neutraliseClosingKeywords(text, keepLines);
  const start = [...body.matchAll(RECORD_START)].at(-1)?.index;
  if (start !== undefined) {
    const end = recordEnd(body, start);
    if (end !== -1) {
      return `${safe(body.slice(0, start))}${record}${body.slice(end + RECORD_END.length)}`;
    }
  }
  const normalized = body.replaceAll("\r\n", "\n");
  const cut = [...normalized.matchAll(RECORD_START)].at(-1)?.index;
  return joinBody(
    safe(cut === undefined ? normalized : normalized.slice(0, cut)),
    record,
  );
}

/**
 * 本文の、記録の前の、エージェントが書いた文を、書き直した文に置き換える。記録も書き換える。
 *
 * 置き換えるのは、記録の前の文が、ファクトリーが書いた文(`copies` のどれか1つに、ファクトリーの閉じる行を足したもの)と同じときだけ。
 * どれとも違えば、人が書き換えたので、文は残し、記録だけを書き換える(`withRecord`)。
 * ファクトリーが書いた文と同じ文は、人が書き換えた文ではない。書いたかどうか分からない書き込み(GitHub が答えなかった)の文も、`copies` に入れて、通す。
 * 比べるときは、両方の改行を LF にそろえ、記録の前の文の末尾の空白を除く。GitHub の画面で直すと、改行が CRLF になるため。
 * 置き換えたときの本文は、書き直した文、ファクトリーの閉じる行、記録の順に並べる(`joinBody`)。記録の後の文は、人が足したものなので、そのまま残す。
 * 記録を人が消していれば、本文ぜんたいを、記録の前の文として比べる。
 * 足す行は、`refreshedLines` が決める。
 *
 * @param body 今の本文。
 * @param text `copies` は、ファクトリーが書いた文(新しい順でなくてよい)。`prose` は、書き直した文。閉じる語を包んである。
 * @param records 新しい記録の折りたたみ。`replaced` は文を置き換えるとき、`kept` は置き換えないときに書く。
 * @param keepLines ファクトリーの閉じる行。
 * @param referenceLines ファクトリーが、閉じる行の代わりに足す、Issue を参照する行。省くと、閉じる行とだけ比べる。
 * @returns 新しい本文と、文を置き換えたか。
 */
export function withRefreshedProse(
  body: string,
  text: { readonly copies: readonly string[]; readonly prose: string },
  records: { readonly replaced: string; readonly kept: string },
  keepLines: readonly string[],
  referenceLines: readonly string[] = [],
): { readonly body: string; readonly replaced: boolean } {
  const start = [...body.matchAll(RECORD_START)].at(-1)?.index;
  const end = start === undefined ? -1 : recordEnd(body, start);
  const lines = refreshedLines(body, text, keepLines, referenceLines);
  if (lines === undefined) {
    return { body: withRecord(body, records.kept, keepLines), replaced: false };
  }
  const tail = end === -1 ? "" : body.slice(end + RECORD_END.length);
  return {
    body: `${joinBody(text.prose, ...lines, records.replaced)}${tail}`,
    replaced: true,
  };
}

/**
 * 文を置き換えるときに、書き直した文の後に足す行を決める。
 *
 * 今の本文に合った方の行(閉じる行か、参照する行)を残す。PR を作るときに、参照する行を足したことがあるため。
 * 閉じる行と合っても、エージェントの判断で外した部分が、書き直した文で初めて載ったときは、参照する行に替える。頼んだことを終えないまま、Issue が閉じないため。
 * 次のどちらかなのに閉じる行があるのは、人が閉じる行に書き換えたときなので、替えない。
 *
 * - 前の文にも、エージェントの判断で外した部分が載っていた
 * - 前の文に、一覧を読めなかったと書いてある。その PR は、参照する行で作ったため
 *
 * @param body 今の本文。
 * @param text `copies` は、ファクトリーが書いた文。`prose` は、書き直した文。
 * @param keepLines ファクトリーの閉じる行。
 * @param referenceLines 閉じる行の代わりに足す、Issue を参照する行。
 * @returns 足す行。`keepLines` か `referenceLines` の、渡した配列そのもの。人が書き換えていて、文を置き換えないときは undefined。
 */
export function refreshedLines(
  body: string,
  text: { readonly copies: readonly string[]; readonly prose: string },
  keepLines: readonly string[],
  referenceLines: readonly string[],
): readonly string[] | undefined {
  const current = proseBeforeRecord(body).replaceAll("\r\n", "\n").trimEnd();
  const writtenWith = (lines: readonly string[]) =>
    text.copies.find(
      (copy) =>
        joinBody(copy.replaceAll("\r\n", "\n"), ...lines).trimEnd() === current,
    );
  // 前の文は、行を足す前の控えで読む。足した行を、節の中の文と取り違えないため。
  const previous = writtenWith(keepLines);
  if (previous !== undefined) {
    return referenceLines.length > 0 &&
      listsAgentOmission(text.prose) &&
      !listsAgentOmission(previous) &&
      !saysOmissionsUnread(previous)
      ? referenceLines
      : keepLines;
  }
  return referenceLines.length > 0 && writtenWith(referenceLines) !== undefined
    ? referenceLines
    : undefined;
}

/**
 * 本文の後に、ファクトリーの文を足す。
 *
 * 足す前に、本文が閉じずに残したコメントと折りたたみを閉じる。足す文が隠れないようにするため。
 *
 * @param body エージェントか人が書いた本文。
 * @param sections 本文の後に、順に足す文。
 * @returns 空の行でつないだ本文。
 */
function joinBody(body: string, ...sections: string[]): string {
  return [...closeOpenBlocks(body.trimEnd()), ...sections].join("\n\n");
}

const COMMENT_START = "<!--";
const COMMENT_END = "-->";

// 本文と、閉じずに残ったコメントと `<details>` を閉じるタグを、並べて返す。
// コメントの中の `<details>` は数えない。開いたコメントは、その後のすべてを隠すので、先に閉じる。
// コードブロックの中の `<!--` も数えるので、そこでは閉じるタグが、文として見えることがある。隠れるよりよいので受け入れる。
function closeOpenBlocks(body: string): string[] {
  let visible = "";
  let rest = body;
  let commentOpen = false;
  for (;;) {
    const start = rest.indexOf(COMMENT_START);
    if (start === -1) {
      visible += rest;
      break;
    }
    visible += rest.slice(0, start);
    const end = rest.indexOf(COMMENT_END, start + COMMENT_START.length);
    if (end === -1) {
      commentOpen = true;
      break;
    }
    rest = rest.slice(end + COMMENT_END.length);
  }
  const unclosed =
    (visible.match(/<details\b/gi)?.length ?? 0) -
    (visible.match(/<\/details\s*>/gi)?.length ?? 0);
  return [
    body,
    ...(commentOpen ? [COMMENT_END] : []),
    ...Array.from({ length: Math.max(0, unclosed) }, () => "</details>"),
  ];
}

/**
 * 修正の実行が、本文の、エージェントが書いた文を、置き換えなかったわけ。記録の1行になる。
 *
 * - `edited`: ファクトリーが書いた文と、今の文が違った
 * - `no_copy`: ファクトリーが書いた文の控えがなかった
 * - `no_body`: エージェントが、書き直した本文を返さなかった。書かせる起動が、実行の上限に達したときを含む
 * - `only_images`: 書き直した本文が、タスクの画像への参照を除くと空になった
 * - `too_long`: 書き直した本文が、長さの上限を超えた
 * - `merge_only`: 既定のブランチの取り込みだけを push するので、書き直しを頼まなかった
 */
export type ProseNotice =
  "edited" | "no_copy" | "no_body" | "only_images" | "too_long" | "merge_only";

// 記録の1行に書く、置き換えなかったわけ。決まった文だけで、エージェントの文は入れない。
const PROSE_NOTICE_REASONS: Readonly<Record<ProseNotice, string>> = {
  edited: "ファクトリーが書いた後に、本文が変わっていました",
  no_copy: "ファクトリーが前に書いた本文の控えがありません",
  no_body: "エージェントが、書き直した本文を返しませんでした",
  only_images: "書き直した本文が、画像への参照を除くと空になりました",
  too_long: "書き直した本文が、長さの上限を超えました",
  merge_only: "既定のブランチの取り込みだけを push しました",
};

/**
 * 記録の1行。本文の、エージェントが書いた部分を、直近の push で置き換えなかったことと、そのわけを書く。
 *
 * @param notice 置き換えなかったわけ。
 */
function proseNoticeLine(notice: ProseNotice): string {
  return `本文のエージェントが書いた部分は、直近の push で更新していません。理由: ${PROSE_NOTICE_REASONS[notice]}`;
}

// 本文の末尾の折りたたみ。注意が必要な変更を含めば、閉じたままでも見えるよう、見出しにも印を出す。
// ミューテーションテストの記録があれば、PR 前のレビューを終えられなかったことの行の次に、その結果の1行を足す(`mutationTestLines`)。
// 修正の実行が、エージェントが書いた文を置き換えなかったときは、その次に、そのわけの1行を足す(`proseNoticeLine`)。
// 設定の `prTemplate` のファイルがないときは、その次に、そのことの1行を足す。
// 本文の主張の確認があれば、足した依存の次(検証の前)に、その節を足す(`claimCheckSection`)。本文が空で、確かめるものがなかったときは、足さない。
// 記録と合わない主張(`contradicted`)があれば、見出しに印を出す。裏づけられない主張(`unsupported`)だけのときは、印を出さない。
// タスクの画像への参照は、コードの範囲にする前に除く(`safeSpan`)。記録の全体から除くと、範囲が壊れるため。
// リポジトリとエージェントから来た名前とパスは、コードとして書く。
// `@org/team` のような名前で人に通知が飛ばず、HTML としても読まれないため。
export function factoryRecord(
  context: RunContext,
  verified: Verified,
  flags: readonly ReviewFlag[],
  dependencies: DependencyCheck,
  extras: {
    /** 本文の、エージェントが書いた部分を置き換えなかったわけ。 */
    readonly notice?: ProseNotice | undefined;
    /** 本文の主張の確認の結果。`carried` は、前の push のときの結果を引き継いだものか。 */
    readonly claims?:
      { readonly check: ClaimCheck; readonly carried: boolean } | undefined;
    /** PR 前のレビューの指摘の節。走査を済ませた文である(`prePrFixRecord`)。 */
    readonly fix?: PrePrFixRecord | undefined;
    /** 設定の `prTemplate` が指すのに、ないファイルのパス(`missingTemplatePath`)。 */
    readonly missingTemplate?: string | undefined;
  },
): string {
  const { notice, claims, fix, missingTemplate } = extras;
  const now = context.deps.clock.now();
  const dependencyLines = dependencyRecordLines(dependencies, now, {
    maxLines: RECORD_DEPENDENCY_ITEMS,
    maxChars: RECORD_DEPENDENCY_CHARS,
  });
  const headings = [
    ...(flags.length === 0 ? [] : ["注意が必要な変更あり"]),
    ...(fix?.unfixedMust === true ? ["直していない指摘（must）あり"] : []),
    ...(needsDependencyLook(dependencies, now) ? ["追加した依存に要確認"] : []),
    ...(claims !== undefined && hasContradiction(claims.check)
      ? ["記録と合わない主張あり"]
      : []),
  ];
  const summary =
    headings.length === 0
      ? RECORD_SUMMARY
      : `${RECORD_SUMMARY}（${headings.join("、")}）`;
  // 入力待ちで止まった作業を、補足を渡して続けた回数。作業のフォルダを持つ実行の上で数える。0回なら書かない。
  // MCP から続けた分があれば、そのことも書く。マージする人が、自分の書いていない補足で続けた作業だと分かるため。
  const inputs = context.deps.inputRequests.continuedEntriesOn(
    workTreeOwnerId(context.run),
  );
  const gateLines = gateReviewLines(context);
  const missingReviewLines = prePrReviewMissingLines(context, verified.head);
  return [
    "<details>",
    `<summary>${summary}</summary>`,
    ...gateLines,
    ...workflowApprovalLines(context),
    ...missingReviewLines,
    ...mutationTestLines(context, verified.head),
    ...(notice === undefined ? [] : [proseNoticeLine(notice)]),
    ...(missingTemplate === undefined
      ? []
      : [
          `設定の \`prTemplate\` のファイルが見つからないので、その欄を本文に追加できません: ${safeSpan(missingTemplate, HIDDEN_NAME)}`,
        ]),
    "#### 注意が必要な変更",
    bullets(
      flags.length === 0
        ? ["なし"]
        : flags.map((flag) => `${flag.reason}: ${flagItems(flag.paths)}`),
    ),
    // 足した依存は、あるときだけ節を書く。足さなかった PR の記録は、この節を足す前と同じ。
    ...(dependencyLines.length === 0
      ? []
      : ["#### 追加した依存", bullets(dependencyLines)]),
    ...(fix === undefined ? [] : fix.lines),
    ...(claims === undefined
      ? []
      : claimCheckSection(claims.check, claims.carried)),
    "#### 検証",
    bullets([
      `直した回数: ${verified.fixCount}`,
      ...verified.config.checks.map(
        (check) => `${safeSpan(check.name, HIDDEN_NAME)}: 通った`,
      ),
      ...humanInputLines(inputs),
    ]),
    "#### 拡張",
    bullets(
      context.record.map((entry) => {
        const origin =
          entry.sha === null
            ? entry.stage
            : `${entry.stage} ${short(entry.sha)}`;
        return `${entry.kind}: ${safeSpan(entry.name, HIDDEN_NAME)}（${origin}）`;
      }),
    ),
    "</details>",
  ].join("\n\n");
}

/**
 * 注意が必要な変更の印と、変更の要約を決める。
 *
 * 読み書きはしない。印の元になる値は、呼ぶ側が先に読んで渡す。
 * 変更の要約は、行の数を添えた差分を読めなければ作らない。
 *
 * @param verified 検証の結果。設定の保護するパスから、印を決める。
 * @param input.flagChanges 消した行の数を添えた変更の一覧(`withDeletedLines`)。
 * @param input.counted 行の数を添えた差分。読めなかったときは undefined。
 * @param input.ciPaths CI のファイルのパス。
 * @param input.closingReferences コミットの閉じる語の参照。
 * @param input.skippedTests 飛ばす書き方を足したテストのファイル。
 * @param input.contents 差分を読む人に見えない変更。
 * @returns 印と、変更の要約。要約は、作らなかったときは undefined。
 */
export function decideFlags(
  verified: Verified,
  input: {
    readonly flagChanges: readonly TreeChange[];
    readonly counted: readonly TreeDiffEntry[] | undefined;
    readonly ciPaths: readonly string[];
    readonly closingReferences: CommitClosingRead;
    readonly skippedTests: TestScan;
    readonly contents: ContentScan;
  },
): FlagsAndSummary {
  const { flagChanges, counted, ciPaths, closingReferences } = input;
  const flags = reviewFlags(
    flagChanges,
    verified.config.protectedPaths,
    ciPaths,
    closingReferences,
    input.skippedTests,
    input.contents,
  );
  // 印を決めた範囲の大きさを、実行に残す。読めなければ、残さない。ここでは待たない。
  const summary =
    counted === undefined ? undefined : toChangeSummary(counted, flags);
  return { flags, summary };
}

// 記録の、要件と設計の行の文。MCP からの承認は、言い分ける。代わりのエージェントが承認した場合を、マージする人が読めるようにするため。
const GATE_RECORD_LABELS = {
  requirements: {
    person: "要件: 実装の前に人が承認",
    mcp: "要件: 実装の前に MCP から承認",
  },
  design: {
    person: "設計: 実装の前に人が承認",
    mcp: "設計: 実装の前に MCP から承認",
  },
} as const satisfies Record<GateDocument, { person: string; mcp: string }>;

// 記録の節に書く、PR 前のレビューの指摘の直し。PR を作った実行の、終えた直しの記録と、そのレビューの報告。
// 新しく PR を作る実行と、前の流れが作った PR を書き換える実行は、自分の実行の記録を読み、検証した先頭が、直した後の先頭か、レビューした先頭のものを選ぶ。
// 修正の実行は、先頭が直したコミットの後に進んでいるので、PR を作った実行の、いちばん新しい記録を読む。PR の記録から、節を消さないため。
// 直しの記録がないとき(指摘がなかった、レビューしなかった、この変更の前の実行)と、報告を持たないときは、書かない。
function prePrFixOf(
  context: RunContext,
  head: string,
):
  | { readonly report: ReviewReport; readonly fix: FinishedPrePrReviewFix }
  | undefined {
  const { deps, run, runKind } = context;
  const runId = runKind.kind === "revision" ? runKind.originRunId : run.id;
  const finished = deps.prePrReviews
    .listFixesByRun(runId)
    .filter((fix) => fix.state === "finished");
  const fix =
    runKind.kind === "revision"
      ? finished.at(-1)
      : finished.find(
          (one) => one.headSha === head || one.fixedHeadSha === head,
        );
  if (fix === undefined) return undefined;
  const review = deps.prePrReviews
    .listByRun(runId)
    .find((one) => one.headSha === fix.headSha);
  return review?.report === null || review === undefined
    ? undefined
    : { report: review.report, fix };
}

/** PR を作ったときに直していなかった、PR 前の指摘の、今の扱い。 */
export type OpenPrePrFindings = {
  /** まだ解けていない指摘。修正の実行に、後の修正で解けたかを確かめさせる。番号は、報告の指摘の番号である。すべて解けていれば空。 */
  readonly findings: readonly NumberedFinding[];
  /** 前の修正の実行が解けたと確かめた指摘のうち、解いたコミットが、今の並びにあるもの。 */
  readonly resolved: readonly LaterResolution[];
  /** PR を作ったときの先頭。直したなら直した後の先頭、直さなかったならレビューした先頭である。これより後のコミットだけを、解いたコミットとして受ける。 */
  readonly since: string;
  /** レビューしたコミット。確かめた結果を、この値と、PR を作った実行に結んで残す(`saveLaterResolutions`)。 */
  readonly reviewedHead: string;
};

// 解いたコミットとして受けるコミットの SHA。PR を作ったときの先頭(`since`)の後から `head` までを読む。読めなければ、ログに残して undefined。
// 最初の親だけをたどり、マージのコミットを外す。既定のブランチをマージして入ったコミットも、取り込んだマージのコミット自身も、解いたコミットとして受けないため。
async function readResolvingShas(
  context: RunContext,
  since: string,
  head: string,
): Promise<readonly string[] | undefined> {
  try {
    const commits = await context.deps.git.commitsBetween(
      context.run.repository,
      since,
      head,
      { firstParent: true, noMerges: true },
    );
    return commits.map((commit) => commit.sha);
  } catch (error) {
    context.deps.logError(
      `Failed to read the commits of run ${context.run.id} to confirm the later resolutions:`,
      error,
    );
    return undefined;
  }
}

/**
 * 修正の実行で、PR を作ったときに直していなかった PR 前の指摘を、まだ解けていないものと、後の修正で解けたものに分けて返す。
 *
 * 記録の節と同じ直しの記録(PR を作った実行の、いちばん新しい記録)から読む。
 * 解けたものは、前の修正の実行が確かめて残した結果である。解いたコミットが、PR を作ったときの先頭の後から `head` までにまだあるものだけを引き継ぐ。
 * 残した結果がなければ、コミットを読まない。コミットを読めなければ、引き継がず、すべてをまだ解けていないものとする。残した結果は消さない。
 *
 * @param context 修正の実行。
 * @param head 確かめる範囲の終わりのコミット。
 * @returns 指摘と、PR を作ったときの先頭。修正の実行でないとき、直しの記録がないとき、PR を作ったときに直していない指摘がなかったときは undefined。
 */
export async function openPrePrFindings(
  context: RunContext,
  head: string,
): Promise<OpenPrePrFindings | undefined> {
  if (context.runKind.kind !== "revision") return undefined;
  // 修正の実行では、`prePrFixOf` は先頭を使わず、PR を作った実行の、いちばん新しい記録を返す。
  const found = prePrFixOf(context, context.base);
  if (found === undefined) return undefined;
  const { report, fix } = found;
  const findings = openFindingsOf(report, fix);
  if (findings.length === 0) return undefined;
  const since = fix.fixedHeadSha ?? fix.headSha;
  const saved = context.deps.prePrReviews.listLaterResolutions(
    context.runKind.originRunId,
    fix.headSha,
  );
  const shas =
    saved.length === 0
      ? []
      : ((await readResolvingShas(context, since, head)) ?? []);
  const resolved = saved.filter(({ commit }) => shas.includes(commit));
  const numbers = new Set(resolved.map(({ finding }) => finding));
  return {
    findings: findings.filter(({ number }) => !numbers.has(number)),
    resolved,
    since,
    reviewedHead: fix.headSha,
  };
}

// 答えのコミットとして受ける SHA の長さの下限。短い SHA と同じ長さである。
const RESOLVING_SHA_MIN_LENGTH = 7;

/**
 * エージェントが、後の修正で解けたと答えた PR 前の指摘を、確かめて残す。
 *
 * 番号は、確かめさせた指摘(`open.findings`)のものだけを受ける。同じ番号は、最初の答えだけを確かめ、後の答えは捨てる。
 * コミットは、PR を作ったときの先頭(`open.since`)の後から、`head` までの、最初の親の並びの、マージでない、ただ1つのコミットに当たるものだけを受ける。短い SHA でもよい。
 * 当たらない答えは、確かめられなかったものとして捨てる。コミットを読めなければ、すべて捨てて、ログに残す。
 *
 * @param context 修正の実行。
 * @param open 確かめさせた指摘(`openPrePrFindings`)。
 * @param head 確かめる範囲の終わりのコミット。`openPrePrFindings` に渡したものと同じにする。
 * @param answers エージェントの答え。`commit` は、信頼しない文である。
 * @returns 確かめた答え。`commit` は、完全な SHA である。
 */
export async function confirmLaterResolutions(
  context: RunContext,
  open: OpenPrePrFindings,
  head: string,
  answers: readonly LaterResolution[],
): Promise<readonly LaterResolution[]> {
  const numbers = new Set(open.findings.map(({ number }) => number));
  const asked = new Map<number, string>();
  for (const { finding, commit } of answers) {
    if (numbers.has(finding) && !asked.has(finding)) asked.set(finding, commit);
  }
  if (asked.size === 0) return [];
  const shas = await readResolvingShas(context, open.since, head);
  if (shas === undefined) return [];
  const confirmed = new Map<number, string>();
  for (const [finding, commit] of asked) {
    const prefix = commit.trim().toLowerCase();
    if (!/^[0-9a-f]+$/.test(prefix)) continue;
    if (prefix.length < RESOLVING_SHA_MIN_LENGTH) continue;
    const matched = shas.filter((sha) => sha.startsWith(prefix));
    const [only] = matched;
    if (matched.length === 1 && only !== undefined) {
      confirmed.set(finding, only);
    }
  }
  return [...confirmed].map(([finding, commit]) => ({ finding, commit }));
}

/** 記録に書く、PR 前のレビューの指摘の節。走査を済ませた文である。 */
export type PrePrFixRecord = {
  /** 節の行。見つかったか走査できなかったときは、エージェントの文を含まない(`fixSectionWithheld`)。 */
  readonly lines: readonly string[];
  /** 見出しに印を出すか。直していない `must` があるか。 */
  readonly unfixedMust: boolean;
};

/**
 * 記録に足す、PR 前のレビューの指摘の節を作り、節の文だけを秘密の値の走査にかける。
 *
 * 節の題と場所と理由は、エージェントが書いた文を含む。PR の本文として push の前に走査した文には入らないので、ここで走査する。
 * 見つかったか、走査できなければ、エージェントの文を全部落とし、件数と、省いたことだけを書く。PR は出す。見つかった中身は、どこにも書かない。
 * 新しく PR を作る道、前の流れが作った PR の記録を書き換える道、修正の実行が記録を作り直す道は、みな、この関数の結果を使う。
 * `enterCritical` より前に呼ぶ。走査の間も、一時停止と中止を受ける。
 *
 * @param context 実行。
 * @param head 検証した先頭。
 * @param resolutions PR を作った後の修正で解けた指摘。前の実行から引き継いだもの(`openPrePrFindings`)と、この実行が確かめたもの(`confirmLaterResolutions`)。修正の実行だけが渡す。省くと、ない。
 * @returns 節。直しの記録がないとき、節に書くものがないときは undefined。
 */
export async function prePrFixRecord(
  context: RunContext,
  head: string,
  resolutions: readonly LaterResolution[] = [],
): Promise<PrePrFixRecord | undefined> {
  const found = prePrFixOf(context, head);
  if (found === undefined) return undefined;
  const lines = fixSection(found.report, found.fix, resolutions);
  if (lines.length === 0) return undefined;
  const unfixedMust = hasUnfixedMust(found.report, found.fix, resolutions);
  let clean: boolean;
  try {
    const verdict = await scanPullRequestText(
      context.deps.leaks,
      context.stop,
      { title: "", body: lines.join("\n\n") },
    );
    clean = verdict.kind === "clean";
  } catch (error) {
    // 止める合図は、そのまま通す。ほかの失敗は、走査できなかったものとして、文を省く。
    context.stop.check();
    context.deps.logError(
      `Failed to scan the fix section of the record of run ${context.run.id}:`,
      error,
    );
    clean = false;
  }
  if (!clean) {
    context.deps.log(
      `Left out the text of the fix section of the record of run ${context.run.id}: the scan did not pass`,
    );
  }
  return {
    lines: clean ? lines : fixSectionWithheld(found.fix, resolutions),
    unfixedMust,
  };
}

// 記録の行。PR 前のレビューを行うはずだったのに、残りが足りずに行わなかったか、終えられなかったこと。
// どちらかは、そのコミットに残した記録で決める(`reviewBeforePullRequest`)。レビューの対象でない実行は、書かない。
// レビューを終えた実行は、読めなかった立場と、まとめられなかったことだけを書く(`partialReviewLines`)。
// 指摘を直して先頭が替わっていれば、直す前の先頭の記録を読む。直した後には、レビューし直さないため。
// 差分が空のときの見送りは、レビューするものがないので、書かない。
// 読む人が、検証した変更を、レビューなしで読むと分かるようにする。理由は決まった文だけで、エラーの文と、エージェントの文は入れない。
// 新しく PR を作る実行は、自分の実行の、検証した先頭の記録を読む。
// 修正の実行は PR 前のレビューをせず、先頭も進んでいるので、`prePrFixOf` と同じく、PR を作った実行の、いちばん新しい記録を読む。PR の記録から、行を消さないため。
// そのときは、今の先頭のことと読まれないよう、PR を作ったときのことだと書く。
// 分けたサブタスクのうち最後のサブタスクなら、ほかのサブタスクの変更と合わせた確かめを、どのサブタスクでも行っていないことも書く。差分が空の見送りでも書く。
function prePrReviewMissingLines(context: RunContext, head: string): string[] {
  const { deps, run, runKind } = context;
  const revising = runKind.kind === "revision";
  const runId = revising ? runKind.originRunId : run.id;
  const reviews = deps.prePrReviews.listByRun(runId);
  const heads = approvedHeadsOf(context, head);
  const review = revising
    ? reviews.at(-1)
    : reviews.find((one) => heads.includes(one.headSha));
  if (review === undefined) return [];
  if (review.outcome === "reviewed") {
    return partialReviewLines(
      deps.reviewReaders,
      { runId, headSha: review.headSha },
      revising,
    );
  }
  const combined =
    review.lastChild === true
      ? [
          `ほかのサブタスクの変更と合わせた確認は、${revising ? "PR を作ったとき、行いませんでした" : "行っていません"}`,
        ]
      : [];
  if (review.outcome === "skipped") {
    if (review.reason === "empty_diff") return combined;
    const skipped = revising
      ? "PR を作ったとき、行いませんでした"
      : "行っていません";
    return [
      `PR 前のレビュー: ${skipped}（${prePrReviewReasonText(review.reason)}）`,
      ...combined,
    ];
  }
  // 読み戻せない記録は、値を知らない失敗のほかに、報告を読めない、終えたレビューも、値を知らない見送りも含みうる(`readPrePrReview`)。
  // どれかは見分けられない。失敗を見落とさせないよう、終えられなかったほうに寄せて書く。
  const why =
    review.reason === "unreadable_record"
      ? "記録を読み込めず、理由は分かりません"
      : prePrReviewReasonText(review.reason);
  const failed = revising
    ? "PR を作ったとき、終えられませんでした"
    : "終えられませんでした";
  return [`PR 前のレビュー: ${failed}（${why}）`, ...combined];
}

// 記録の行。ミューテーションテストの結果か、結果がない理由(`mutationTestLine`)。記録がなければ、書かない。
// PR を作る実行は、自分の実行の、検証した先頭の記録を読む。指摘を直して先頭が替わっていれば、直す前の先頭の記録を読む。直した後には、流し直さないため。
// 修正の実行は、コマンドを流さず、先頭も進んでいるので、PR を作った実行の、いちばん新しい記録を読む。PR の記録から、行を消さないため。
function mutationTestLines(context: RunContext, head: string): string[] {
  const { deps, run, runKind } = context;
  const revising = runKind.kind === "revision";
  const runId = revising ? runKind.originRunId : run.id;
  const tests = deps.mutationTests
    .listByRun(runId)
    .filter((test) => test.state === "finished");
  const before = headsBeforeFix(context, head);
  const test = revising
    ? tests.at(-1)
    : (tests.find((one) => one.headSha === head) ??
      tests.find((one) => before.includes(one.headSha)));
  if (test === undefined) return [];
  const beforeFix = deps.prePrReviews
    .listFixesByRun(runId)
    .some(
      (fix) =>
        fix.state === "finished" &&
        fix.outcome === "fixed" &&
        fix.headSha === test.headSha,
    );
  return [mutationTestLine(test, { atCreation: revising, beforeFix })];
}

// 記録の、入力待ちから続けた回数の行。続けていなければ、行を書かない。
function humanInputLines(entries: readonly (DecisionEntry | null)[]): string[] {
  if (entries.length === 0) return [];
  const overMcp = entries.filter((entry) => entry === "mcp").length;
  const mcp = overMcp === 0 ? "" : `（うち MCP から${overMcp}回）`;
  return [`人の入力: ${entries.length}回${mcp}`];
}

// 記録の行に添える、やり直した回数。MCP から頼んだ分があれば、そのことも書く。
// マージする人が、自分の書いていない注文で書き直した文書だと分かるため。
function redoCountText(all: number, overMcp: number): string {
  if (all === 0) return "";
  const mcp = overMcp === 0 ? "" : `、うち MCP から${overMcp}回`;
  return `（やり直し${all}回${mcp}）`;
}

// 記録の行。実装の前に、人が要件か設計を承認したこと。文書ごとに、やり直した回数があれば、添える。
// 流れ(作業のフォルダを持つ実行の連なり)のいちばん新しい文書に、人の承認があるときだけ書く。要件を書き直した後の、古い要件に合わせた設計は、書かない。文書のない実行と、承認のない前の記録は、書かない。
// 実行の連なりから決めるので、同じ PR を書き換える修正の実行も、同じ行になる。文書の文は、PR の本文に入れない。
function gateReviewLines(context: RunContext): string[] {
  const { deps } = context;
  const owner = workTreeOwnerId(context.run);
  const own = GATE_DOCUMENT_NAMES.flatMap((document) => {
    const latest = byDocument(document, {
      requirements: () => deps.runRequirements.findLatestOfFlow(owner),
      design: () => findCurrentDesignOfFlow(deps, owner),
    });
    if (latest === undefined || !documentApproved(latest)) return [];
    const redos = redosOf(deps, document);
    const redone = redoCountText(
      redos.countInFlow(owner),
      redos.listInFlow(owner).filter(isDelegatedNote).length,
    );
    const labels = GATE_RECORD_LABELS[document];
    const label = latest.approvedEntry === "mcp" ? labels.mcp : labels.person;
    return [`${label}${redone}`];
  });
  return [...parentApprovalLines(deps, context.item.id), ...own];
}

// 記録の行。MCP の入口が、CI のファイルを変える push を許したこと。画面で許した分は、書かない。
// 同じ作業のフォルダを持つ実行(この実行と、前の続きの実行と、修正の実行)のどれかを許していれば書くので、後の修正の実行が記録を書き直しても、行は残る。
function workflowApprovalLines(context: RunContext): string[] {
  const owner = workTreeOwnerId(context.run);
  const allowed = context.deps.runs
    .listByWorkItem(context.item.id)
    .some(
      (run) =>
        workTreeOwnerId(run) === owner && pushAllowedEntryOf(run) === "mcp",
    );
  return allowed ? ["ワークフローの変更: push の前に MCP から承認"] : [];
}

/**
 * push する変更が足した依存を、npm のレジストリで確かめる。PR の記録に書くための結果で、実行の流れは変えない。
 *
 * 記録の他の印と同じ範囲(`changesBaseOf` から検証した HEAD まで)の差分を読む。
 * 差分を読めなかったときは、変わった `package.json` を、確かめられなかったものとして返す。
 * 確かめられなかったことは、実行を失敗にも、一時停止にもしない(`checkAddedDependencies`)。
 * 確かめ全体には期限があり、実行を止める合図(一時停止と中止)でも打ち切る。止める合図が出ていれば、確かめた後に `RunStopped` を投げる。
 *
 * @param context 検証を通った実行。
 * @param head 検証したコミット。リポジトリのレジストリの設定を、このコミットと、着手のコミット(`RunContext.configSha`)の2つの時点から読む。
 * @param counted 行の数を添えた差分。読めなかったときは undefined。
 * @param changes 同じ範囲の、変わったファイルの一覧。
 * @returns 追加した依存の確認の結果。
 * @throws 実行を止める合図が出ていれば `RunStopped`。
 */
async function readAddedDependencies(
  context: RunContext,
  head: string,
  counted: readonly TreeDiffEntry[] | undefined,
  changes: readonly TreeChange[],
): Promise<DependencyCheck> {
  const { deps, run } = context;
  // 確かめ全体の期限と、実行を止める合図の、早いほうで打ち切る。
  const signal = AbortSignal.any([
    context.stop.signal,
    deps.dependencyDeadline(),
  ]);
  const result = await checkAddedDependencies(
    {
      git: deps.git,
      trustedSha: context.configSha,
      registry: deps.packageRegistry,
      parseToml: deps.parseToml,
      parseYaml: deps.parseYaml,
      logError: deps.logError,
    },
    run.repository,
    head,
    counted,
    changes,
    signal,
  );
  // 止める合図で打ち切ったときは、問い合わせの結果を使わず、ここで流れを抜ける。
  context.stop.check();
  return result;
}

// 印に当たるパスと参照の並び。コードとして書き、上限を超えた分は、数だけを書く。
function flagItems(paths: readonly string[]): string {
  const shown = paths
    .slice(0, RECORD_FLAG_ITEMS)
    .map((path) => safeSpan(path, HIDDEN_PATH));
  const omitted = paths.length - shown.length;
  return [...shown, ...(omitted > 0 ? [`ほか${omitted}件`] : [])].join(", ");
}

function short(sha: string): string {
  return sha.slice(0, SHORT_SHA_LENGTH);
}

function bullets(lines: readonly string[]): string {
  return lines.map((line) => `- ${line}`).join("\n");
}
