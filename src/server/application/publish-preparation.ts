import type {
  CheckCiExposure,
  CiCheckOutcome,
} from "@/server/application/check-ci-exposure";
import type {
  CheckRepository,
  RepositoryCheckOutcome,
} from "@/server/application/check-repository";
import { firstFreeBranch } from "@/server/application/free-branch";
import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import type { GithubRepositories } from "@/server/application/ports/github-repositories";
import type { LeakScanner } from "@/server/application/ports/leak-scanner";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type { PullRequestHost } from "@/server/application/ports/pull-request-host";
import type { RunStop } from "@/server/application/run-control";
import { checkPushNameRepository } from "@/server/application/run-repository-target";
import {
  scanCommits,
  scanPullRequestText,
} from "@/server/application/scan-before-push";
import type {
  PublishOutcome,
  PublishPreparation,
} from "@/server/application/verify-preparation";
import {
  PREPARATION_PR_TITLE,
  preparationBranch,
  preparationPrBody,
} from "@/server/domain/preparation-pr";
import type { PublishFailureReason } from "@/server/domain/preparation-verification";
import { isSameRepository } from "@/server/domain/repository-identity";
import type { Preparation } from "@/server/domain/repository-preparation";

type PublishDeps = {
  readonly checkRepository: CheckRepository;
  readonly github: Pick<GithubRepositories, "findByName">;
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
 * 最初に、そのリポジトリを登録している、生きたプロダクトのすべてで、リポジトリに push してよいかを GitHub で確かめる(`checkRepository`。覚えた結果は使わない)。
 * 使ってはいけなければ、`access_` に理由(`not_found`、`owner_outside`、`no_push`、`archived`)を続けた種類にする。確かめられなければ `access_unchecked` にする(詳細は gh の失敗の種類)。
 * 確かめた今の名前が試みの名前と違えば、試みの名前が同じリポジトリを指すかも確かめる。違えば `access_renamed` にする。
 * 登録しているプロダクトがなければ、プロダクトなしで確かめる。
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
 * @param deps リポジトリの確かめ、名前の問い合わせ、秘密の値の走査、登録したリポジトリの一覧、CI の確かめ、git、git の錠、push と PR の作成。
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
    const denied = await accessFailure(deps, preparation, stop);
    if (denied !== undefined) return denied;
    // 詳細に、やり直すとエージェントが書き直すことを添えない(`agentRetry: false`)。準備のコミットと PR の文は、やり直しても同じになるため。
    const scanned = await scanCommits(deps.leaks, stop, {
      fullName,
      from: verifiedSha,
      to: commitSha,
      agentRetry: false,
    });
    if (scanned.kind === "found") {
      return failed("leak_found", scanned.detail);
    }
    if (scanned.kind === "unscanned") {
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
      (await deps.gitTurn(() =>
        firstFreeBranch(deps.git, fullName, preparationBranch, 1),
      ));
    stop.check();
    const title = PREPARATION_PR_TITLE;
    const body = preparationPrBody({ draft, approval, verification });
    const text = await scanPullRequestText(deps.leaks, stop, {
      title,
      body,
      agentRetry: false,
    });
    if (text.kind === "found") {
      return failed("text_leak", text.detail);
    }
    if (text.kind === "unscanned") {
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

type Target = {
  readonly productId: string | null;
  readonly fullName: string;
  readonly githubId: string | null;
};

// そのリポジトリを登録している、生きたプロダクトの行を、一覧の順に並べる。1つもなければ、プロダクトなしの1件にする。
// CI と権限を確かめずに push しないため。
function publishTargets(
  deps: Pick<PublishDeps, "products">,
  preparation: Preparation,
): readonly Target[] {
  const registered = deps.products
    .listRegisteredRepositories()
    .filter((row) => isSameRepository(preparation, row));
  if (registered.length === 0) {
    return [
      {
        productId: null,
        fullName: preparation.fullName,
        githubId: preparation.githubId,
      },
    ];
  }
  return registered.map(({ productId, fullName, githubId }) => ({
    productId,
    fullName,
    githubId,
  }));
}

// 作業項目の着手と再開の前と同じ確かめで、push してよいかを、一覧の順に確かめる。最初に通らなかった答えを失敗にして返す。すべて通れば undefined。
// 覚えた結果は使わない。人が権限を外した後に、10 分前の「使ってよい」で push しないため。
// 使ってはいけない答えは、`access_` に理由を続けた種類にする。人が GitHub で直せるものなので、画面が理由ごとの案内を出す。
// 詳細は、gh で確かめられなかったときだけ書く。値は gh の失敗の種類で、画面が人の読む文にする。
// 続けて、名前を一度だけ確かめる(`renamedAway`)。
async function accessFailure(
  deps: Pick<PublishDeps, "products" | "checkRepository" | "github">,
  preparation: Preparation,
  stop: RunStop,
): Promise<PublishOutcome | undefined> {
  let checked: Extract<RepositoryCheckOutcome, { kind: "allowed" }> | undefined;
  for (const target of publishTargets(deps, preparation)) {
    const answer = await deps.checkRepository(
      target.productId,
      target.fullName,
      { reuse: false },
    );
    stop.check();
    if (answer.kind === "denied") {
      // 作る理由の名前: access_not_found、access_owner_outside、access_no_push、access_archived
      return failed(`access_${answer.reason}`, null);
    }
    if (answer.kind === "failed") {
      return failed("access_unchecked", answer.failure);
    }
    checked ??= answer;
  }
  // 登録の行は同じ GitHub の ID の行だけなので、確かめた今の名前と ID は、どの行でも同じ。
  return checked === undefined
    ? undefined
    : renamedAway(deps, preparation, stop, checked);
}

// push は試みの名前(`preparation.fullName`)に向かう。確かめた今の名前と違えば(改名の後)、試みの名前が、確かめたリポジトリと同じ GitHub の ID を指すかも確かめる。
// 作業項目の確かめと同じ決め方(`checkPushNameRepository`)で、別のリポジトリを指すか、確かめた側が ID を持たなければ、`access_renamed` にする。
// 改名の後に、古い名前で別のリポジトリが作られると、GitHub は転送せず、push がその別のリポジトリに向かうため。
async function renamedAway(
  deps: Pick<PublishDeps, "github">,
  preparation: Preparation,
  stop: RunStop,
  checked: Extract<RepositoryCheckOutcome, { kind: "allowed" }>,
): Promise<PublishOutcome | undefined> {
  if (checked.fullName === preparation.fullName) return undefined;
  const named = await checkPushNameRepository(
    deps.github,
    preparation.fullName,
    checked.githubId,
  );
  stop.check();
  if (named.kind === "failed") return failed("access_unchecked", named.failure);
  return named.kind === "different"
    ? failed("access_renamed", null)
    : undefined;
}

// 登録しているプロダクトを、一覧の順に確かめ、最初に `clear` でなかった答えを返す。すべて `clear` なら undefined。
async function blockingCi(
  deps: Pick<PublishDeps, "products" | "checkCiExposure">,
  preparation: Preparation,
  stop: RunStop,
): Promise<Exclude<CiCheckOutcome, { kind: "clear" }> | undefined> {
  for (const target of publishTargets(deps, preparation)) {
    const answer = await deps.checkCiExposure(target);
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
