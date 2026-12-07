import type {
  CheckCiExposure,
  CiCheckOutcome,
} from "@/server/application/check-ci-exposure";
import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import type { LeakScanner } from "@/server/application/ports/leak-scanner";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type { PullRequestHost } from "@/server/application/ports/pull-request-host";
import type { RunStop } from "@/server/application/run-control";
import { SHORT_SHA_LENGTH } from "@/server/application/run-work-item-context";
import type {
  PublishOutcome,
  PublishPreparation,
} from "@/server/application/verify-preparation";
import {
  leakFoundDetail,
  prTextLeakDetail,
} from "@/server/domain/leak-findings";
import {
  PREPARATION_PR_TITLE,
  preparationBranch,
  preparationPrBody,
} from "@/server/domain/preparation-pr";
import { isSameRepository } from "@/server/domain/repository-identity";
import type { Preparation } from "@/server/domain/repository-preparation";

// 秘密の値の詳細に、やり直すとエージェントが書き直すことを添えない。準備のコミットと PR の文は、やり直しても同じになるため。
const NO_AGENT_RETRY = { agentRetry: false };

type PublishDeps = {
  readonly leaks: Pick<LeakScanner, "scan" | "scanText">;
  readonly products: Pick<ProductRepository, "listRegisteredRepositories">;
  readonly checkCiExposure: CheckCiExposure;
  readonly git: Pick<GitWorkspace, "branchTaken">;
  readonly gitTurn: <T>(task: () => Promise<T>) => Promise<T>;
  readonly pullRequests: Pick<PullRequestHost, "push" | "create">;
};

/**
 * 確かめたコミットを push し、準備の PR を作る流れを作る。
 *
 * 確かめたコミットの後から作ったコミットまでを、秘密の値の走査にかける。見つかれば `leak_found`、走査できなければ `leak_scan_failed` にする。
 * そのリポジトリを登録している、生きたプロダクトのすべてで CI を確かめる。どれかが `clear` でなければ `ci_blocked` にする。作業項目の印は付けない。
 * 登録しているプロダクトがなければ、プロダクトなしで確かめる。CI を確かめずに push しないため。
 * ブランチは、試みが持っていれば(前の試みで push して、PR を作れなかった)それを使い、なければ複製で空いている最初の候補(`preparationBranch`)にする。
 * 決まった題と、組み立てた本文を走査する。見つかれば `text_leak`、走査できなければ `leak_scan_failed` にする。
 * ここまでは止める合図を受ける。push の直前に止められない区間に入り、push と PR の作成を続けて行う。
 * push に失敗すれば `push_failed`、PR を作れなければ `pr_failed` にする。`pr_failed` には、push したブランチを添える。
 * 同じブランチに開いた PR が既にあれば、それを使う。
 * 試みが、確かめたコミット、作ったコミット、承認、案、流したコマンドのどれかを持たなければ、例外を投げる。確かめの流れが、思わぬ失敗として扱う。
 *
 * @param deps 秘密の値の走査、登録したリポジトリの一覧、CI の確かめ、git、git の錠、push と PR の作成。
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
    const scanned = await deps.leaks.scan({
      fullName,
      from: verifiedSha,
      to: commitSha,
      signal: stop.signal,
    });
    // 止められた走査は失敗を返すので、先に止まったかを確かめる。
    stop.check();
    if (scanned.kind === "found") {
      return failed(
        "leak_found",
        leakFoundDetail(scanned.findings, SHORT_SHA_LENGTH, NO_AGENT_RETRY),
      );
    }
    if (scanned.kind === "failed") {
      return failed("leak_scan_failed", scanned.detail);
    }
    const blocked = await blockingCi(deps, preparation, stop);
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
      (await deps.gitTurn(() => freeBranch(deps, fullName)));
    stop.check();
    const title = PREPARATION_PR_TITLE;
    const body = preparationPrBody({ draft, approval, verification });
    const text = await deps.leaks.scanText({
      title,
      body,
      signal: stop.signal,
    });
    stop.check();
    if (text.kind === "found") {
      return failed(
        "text_leak",
        prTextLeakDetail(text.findings, NO_AGENT_RETRY),
      );
    }
    if (text.kind === "failed") {
      return failed("leak_scan_failed", text.detail);
    }
    // ここから PR を作り終えるまでは、止める合図を受けない。push した後に、PR のないブランチを残さないため。
    stop.enterCritical();
    const pushed = await deps.pullRequests.push({
      fullName,
      worktree,
      branch,
      sha: commitSha,
    });
    if (!pushed.ok) return failed("push_failed", pushed.detail);
    const created = await deps.pullRequests.create({
      fullName,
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

// 登録しているプロダクトを、一覧の順に確かめ、最初に `clear` でなかった答えを返す。すべて `clear` なら undefined。
async function blockingCi(
  deps: Pick<PublishDeps, "products" | "checkCiExposure">,
  preparation: Preparation,
  stop: RunStop,
): Promise<Exclude<CiCheckOutcome, { kind: "clear" }> | undefined> {
  const registered = deps.products
    .listRegisteredRepositories()
    .filter((row) => isSameRepository(preparation, row));
  const targets =
    registered.length === 0
      ? [
          {
            productId: null,
            fullName: preparation.fullName,
            githubId: preparation.githubId,
          },
        ]
      : registered.map(({ productId, fullName, githubId }) => ({
          productId,
          fullName,
          githubId,
        }));
  for (const target of targets) {
    const answer = await deps.checkCiExposure(target);
    stop.check();
    if (answer.kind !== "clear") return answer;
  }
  return undefined;
}

// 複製に、ローカルにも origin にもない、最初の候補のブランチを選ぶ。git の錠の中で呼ぶ。
// 確かめの流れが、先に取り込んである。
async function freeBranch(
  deps: Pick<PublishDeps, "git">,
  fullName: string,
): Promise<string> {
  for (let attempt = 1; ; attempt += 1) {
    const branch = preparationBranch(attempt);
    if (!(await deps.git.branchTaken(fullName, branch))) return branch;
  }
}

// `branch` は、push した後に落ちたときだけ渡す。
function failed(
  reason: Extract<PublishOutcome, { kind: "failed" }>["reason"],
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
