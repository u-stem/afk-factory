import type {
  CheckCiExposure,
  CiCheckOutcome,
} from "@/server/application/check-ci-exposure";
import {
  type CheckPushTarget,
  isSamePushTarget,
  type PushTarget,
} from "@/server/application/check-push-target";
import { firstFreeBranch } from "@/server/application/free-branch";
import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import type { LeakScanner } from "@/server/application/ports/leak-scanner";
import type { PullRequestHost } from "@/server/application/ports/pull-request-host";
import type { RunStop } from "@/server/application/run-control";
import {
  scanCommits,
  scanPullRequestText,
} from "@/server/application/scan-before-push";
import type {
  PublishOutcome,
  PublishPreparation,
} from "@/server/application/verify-preparation";
import {
  preparationBranch,
  preparationPrBody,
  preparationPrTitle,
} from "@/server/domain/preparation-pr";
import type { PublishFailureReason } from "@/server/domain/preparation-verification";

type PublishDeps = {
  readonly checkPushTarget: CheckPushTarget;
  readonly leaks: Pick<LeakScanner, "scan" | "scanText">;
  readonly checkCiExposure: CheckCiExposure;
  readonly git: Pick<GitWorkspace, "branchTaken">;
  readonly gitTurn: <T>(task: () => Promise<T>) => Promise<T>;
  readonly pullRequests: Pick<PullRequestHost, "push" | "create">;
};

/**
 * 確かめたコミットを push し、設定の PR を作る流れを作る。
 *
 * 最初に、リポジトリを GitHub で確かめる(`checkPushTarget`)。覚えた結果は使わない。
 * 使えなければ、その理由(`access_` で始まる種類)で失敗にする。作業項目の印は付けない。
 * 確かめたリポジトリの正式な名前と ID が、以後の CI の確かめ、push、PR の作成の向き先になる。確かめたリポジトリと push の向き先は、同じ値である。
 * 複製を読む走査とブランチの探索だけは、試みの名前の複製を使う。確かめの流れが、その名前で取り込んである。
 * 確かめたコミットの後から作ったコミットまでを、秘密の値の走査にかける。見つかれば `leak_found`、走査できなければ `leak_scan_failed` にする。
 * そのリポジトリを登録している、生きたプロダクトのすべてで CI を確かめる。どれかが `clear` でなければ `ci_blocked` にする。
 * 登録しているプロダクトがなければ、プロダクトなしで確かめる。CI を確かめずに push しないため。
 * ブランチは、試みが持っていれば(前の試みで push して、PR を作れなかった)それを使い、なければ複製で空いている最初の候補(`preparationBranch`)にする。
 * 決まった題と、組み立てた本文を走査する。見つかれば `text_leak`、走査できなければ `leak_scan_failed` にする。
 * 止められない区間に入る直前に、リポジトリをもう一度確かめる。確かめた結果(名前、ID、登録しているプロダクト)と違うか、確かめられなければ、push せずに失敗にする。確かめてから push するまでの間に、名前が別のリポジトリのものになる場合を、できるだけ小さくするため。
 * ここまでは止める合図を受ける。push の直前に止められない区間に入り、push と PR の作成を続けて行う。
 * push に失敗すれば `push_failed`、PR を作れなければ `pr_failed` にする。`pr_failed` には、push したブランチを添える。
 * 同じブランチに開いた PR が既にあれば、それを使う。
 * 試みが、確かめたコミット、作ったコミット、承認、案、流したコマンドのどれかを持たなければ、例外を投げる。確かめの流れが、思わぬ失敗として扱う。
 *
 * @param deps リポジトリの確かめ、秘密の値の走査、CI の確かめ、git、git の錠、push と PR の作成。
 * @returns 確かめの流れ(`createVerifyPreparation`)に渡す関数。
 */
export function createPublishPreparation(
  deps: PublishDeps,
): PublishPreparation {
  return async ({ preparation, worktree, defaultBranch, stop }) => {
    const { fullName } = preparation;
    const verifiedSha = required(preparation.verifiedSha, "verified commit");
    const commitSha = required(preparation.commitSha, "commit");
    const approval = required(preparation.approval, "approval");
    const draft = required(preparation.draft, "draft");
    const verification = required(preparation.verification, "verification");
    const confirmed = await deps.checkPushTarget(preparation, stop);
    if (confirmed.kind === "refused") {
      return failed(confirmed.reason, confirmed.detail);
    }
    const { target } = confirmed;
    // 詳細に、やり直すとエージェントが書き直すことを添えない(`agentRetry: false`)。リポジトリの準備のコミットと PR の文は、やり直しても同じになるため。
    const scanned = await scanCommits(deps.leaks, stop, {
      fullName,
      from: verifiedSha,
      to: commitSha,
      agentRetry: false,
    });
    if (scanned.kind !== "clean") {
      return failed(
        scanned.kind === "found" ? "leak_found" : "leak_scan_failed",
        scanned.detail,
      );
    }
    const blocked = await blockingCi(deps, target, stop);
    if (blocked !== undefined) {
      return failed(
        "ci_blocked",
        blocked.kind === "failed"
          ? `could not check the CI: ${blocked.failure}`
          : null,
      );
    }
    // 前の試みで push したブランチがあれば、そこへ push し直す。同じコミットなので、強制せずに通る。
    const branch =
      preparation.branch ??
      (await deps.gitTurn(() =>
        firstFreeBranch(deps.git, fullName, preparationBranch, 1),
      ));
    stop.check();
    const title = preparationPrTitle(verification.claudeMd);
    const body = preparationPrBody({ draft, approval, verification });
    const text = await scanPullRequestText(deps.leaks, stop, {
      title,
      body,
      agentRetry: false,
    });
    if (text.kind !== "clean") {
      return failed(
        text.kind === "found" ? "text_leak" : "leak_scan_failed",
        text.detail,
      );
    }
    // 走査と CI の確かめの間に、名前が別のリポジトリを指すようになっていないかを、push の直前に確かめ直す。
    // 確かめた名前、ID、登録しているプロダクトのどれかが変わっていれば、push しない。CI を確かめていないプロダクトのまま、push しないため。
    const again = await deps.checkPushTarget(preparation, stop);
    if (again.kind === "refused") return failed(again.reason, again.detail);
    if (!isSamePushTarget(target, again.target)) {
      return failed("access_renamed", null);
    }
    // ここから PR を作り終えるまでは、止める合図を受けない。push した後に、PR のないブランチを残さないため。
    stop.enterCritical();
    const pushed = await deps.pullRequests.push({
      fullName: target.fullName,
      worktree,
      branch,
      sha: commitSha,
    });
    if (!pushed.ok) return failed("push_failed", pushed.detail);
    const created = await deps.pullRequests.create({
      fullName: target.fullName,
      head: branch,
      sha: commitSha,
      base: defaultBranch,
      title,
      body,
    });
    if (!created.ok) return failed("pr_failed", created.detail, branch);
    return {
      kind: "published",
      branch,
      prNumber: created.number,
      prUrl: created.url,
    };
  };
}

// 確かめたリポジトリを登録している、生きたプロダクトを、一覧の順に確かめ、最初に `clear` でなかった答えを返す。すべて `clear` なら undefined。
// 名前と ID は、確かめたリポジトリのものを渡す。CI の確かめと push の向き先が、同じリポジトリになるため。
async function blockingCi(
  deps: Pick<PublishDeps, "checkCiExposure">,
  target: PushTarget,
  stop: RunStop,
): Promise<Exclude<CiCheckOutcome, { kind: "clear" }> | undefined> {
  for (const productId of target.productIds) {
    const answer = await deps.checkCiExposure({
      productId,
      fullName: target.fullName,
      githubId: target.githubId,
    });
    stop.check();
    if (answer.kind !== "clear") return answer;
  }
  return undefined;
}

// `branch` は、push した後に落ちたときだけ渡す。
function failed(
  reason: PublishFailureReason,
  detail: string | null,
  branch: string | null = null,
): PublishOutcome {
  return { kind: "failed", reason, detail, branch };
}

function required<T>(value: T | null, label: string): T {
  if (value === null) {
    throw new Error(`The attempt to publish has no ${label}`);
  }
  return value;
}
