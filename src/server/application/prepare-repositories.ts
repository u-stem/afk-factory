import type { PreviousFailure } from "@/server/application/config-draft-prompts";
import type { DraftRepositoryConfig } from "@/server/application/draft-repository-config";
import type { Clock } from "@/server/application/ports/clock";
import type { IdGenerator } from "@/server/application/ports/id-generator";
import type { PreparationRecords } from "@/server/application/ports/preparation-records";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type { RepoConfigRead } from "@/server/application/ports/repo-config";
import type {
  ConfigCheckOutcome,
  ConfigRound,
  RepositoryConfigs,
} from "@/server/application/repository-configs";
import type { VerifyPreparation } from "@/server/application/verify-preparation";
import {
  isSameRepository,
  type StoredRepository,
} from "@/server/domain/repository-identity";
import {
  closesWhenConfigFound,
  isQueued,
  latestPreparation,
  newAttempt,
  type Preparation,
  previousAttempt,
  previousDraft,
} from "@/server/domain/repository-preparation";

/** 案作りの候補。`queued` は、始める順番待ちの試み。新しく作るなら null。 */
type DraftCandidate = {
  readonly repository: StoredRepository;
  readonly queued: Preparation | null;
};

/** 着手の確かめが呼ぶ、リポジトリの準備の関数。 */
export type PrepareRepositories = {
  /** 人が「作り直す」で頼み、まだ始めていない案作りが、登録したリポジトリにあるか。 */
  hasRequestedDraft(): boolean;
  /** 人が承認し、まだ確かめを始めていない試みが、登録したリポジトリにあるか。 */
  hasQueuedVerification(): boolean;
  /** 最新の試みが PR の確認を待っている、登録したリポジトリの数。同じリポジトリは1つと数える。 */
  countInReview(): number;
  /**
   * 確かめの順番待ちの試みを1つ選んで、待たずに始める。
   *
   * 選んだ試みを、await を挟まずに確かめの流れへ渡す。選んだ後に中止と承認し直しが割り込み、古い承認を流さないため。
   *
   * @returns 始めた試みの ID。順番待ちがなければ undefined。
   */
  startVerification(): string | undefined;
  /** 登録したリポジトリの設定のファイルを確かめ、見つかったリポジトリの、承認待ち、順番待ち、やめた、失敗の試みを済みにする(`closesWhenConfigFound`)。 */
  checkConfigs(round: ConfigRound): Promise<void>;
  /**
   * 案作りを1つ選んで、待たずに始める。
   *
   * @param round この回の設定のファイルの確かめ。
   * @param autoRun 自動進行が入っているか。切れていると、人が頼んだ順番待ちだけを始める。
   * @returns 始めた試みの ID。始めなければ undefined。
   */
  startDraft(round: ConfigRound, autoRun: boolean): Promise<string | undefined>;
};

/**
 * リポジトリの準備を、着手の確かめの中で進めるものを作る。
 *
 * 対象は、生きているプロダクトに登録したリポジトリである。同じリポジトリは、GitHub の ID(なければ名前)で1つにまとめる。
 * どのプロダクトにも登録されていないリポジトリの試みは、新しく始めない。動いている案作りは、最後まで続ける。
 * 案作りの候補は、順番待ちの試み(古い順)、設定のファイルがなく試みのないリポジトリ(名前の順)の順に選ぶ。
 * 人の「作り直す」の順番待ちは、自動進行が切れていても始める。ファクトリーの試みは、自動進行が入っているときだけ始める。
 * 始める直前に取り込み直し、設定のファイルが現れていれば、始めずに順番待ちを済みにする。
 * 確かめの順番待ちは、登録したリポジトリの最新の試みから、試みを作った順に選ぶ。
 * 案作りと確かめは待たずに始め、終わったら `onSettled` を呼ぶ。案作り、確かめ、`onSettled` が投げた例外は `onError` に渡す。
 *
 * @param deps 登録したリポジトリ、準備の保存先、設定のファイルの記憶、案作り、確かめ、時刻、ID、知らせる先。
 * @returns 着手の確かめが呼ぶ関数。
 */
export function createPrepareRepositories(deps: {
  readonly products: Pick<ProductRepository, "listRegisteredRepositories">;
  readonly preparations: Pick<PreparationRecords, "list" | "add" | "update">;
  readonly configs: Pick<RepositoryConfigs, "last">;
  readonly draft: DraftRepositoryConfig;
  readonly verify: VerifyPreparation;
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly onSettled: () => void;
  readonly onError: (error: unknown) => void;
}): PrepareRepositories {
  // 同じリポジトリを2つのプロダクトに登録していても、1つにまとめる。先に並んだ行を残す。
  function registered(): StoredRepository[] {
    const kept: StoredRepository[] = [];
    for (const row of deps.products.listRegisteredRepositories()) {
      if (!kept.some((repository) => isSameRepository(repository, row))) {
        kept.push(row);
      }
    }
    return kept;
  }

  function candidates(autoRun: boolean): DraftCandidate[] {
    const repositories = registered();
    const rows = deps.preparations.list();
    const queued = rows.flatMap((row) => {
      if (!isQueued(row) || (row.trigger === "auto" && !autoRun)) return [];
      const repository = repositories.find((entry) =>
        isSameRepository(entry, row),
      );
      // 最新でない順番待ち(作り直しで後ろに新しい試みがあるもの)は始めない。
      return repository === undefined ||
        latestPreparation(repository, rows)?.id !== row.id
        ? []
        : [{ repository, queued: row }];
    });
    const fresh = autoRun
      ? repositories
          .filter(
            (repository) =>
              deps.configs.last(repository.fullName)?.read.kind === "missing" &&
              latestPreparation(repository, rows) === undefined,
          )
          .map((repository) => ({ repository, queued: null }))
      : [];
    return [...queued, ...fresh];
  }

  // 設定のファイルが「壊れている」か「ある」と分かったリポジトリの、最新の試みを済みにする(`closesWhenConfigFound`)。
  // やめたか失敗して終わっていた試みは、終わった時刻を書き換えない。
  function closeIfConfigFound(
    repository: StoredRepository,
    read: RepoConfigRead | undefined,
  ): void {
    if (read === undefined || read.kind === "missing") return;
    const latest = latestPreparation(repository, deps.preparations.list());
    if (latest === undefined || !closesWhenConfigFound(latest)) return;
    const now = deps.clock.now();
    deps.preparations.update(latest.id, latest.state, {
      state: "done",
      finishedAt: latest.finishedAt ?? now,
      updatedAt: now,
    });
  }

  // 例外を `onError` に渡す。`onError` が投げても、捨てた Promise の拒否でサーバーを落とさない。
  function report(error: unknown): void {
    try {
      deps.onError(error);
    } catch {
      // 知らせる先が壊れていれば、ほかに伝える先はない。
    }
  }

  // 登録したリポジトリの最新の試みのうち、確かめの順番待ちの最も古いもの。
  function queuedVerification(): Preparation | undefined {
    const rows = deps.preparations.list();
    const repositories = registered();
    return rows.find(
      (row) =>
        row.state === "verify_queued" &&
        repositories.some(
          (repository) =>
            isSameRepository(repository, row) &&
            latestPreparation(repository, rows)?.id === row.id,
        ),
    );
  }

  // 待たずに始めた流れの終わりに、次の着手の確かめを頼む。
  function launch(flow: Promise<void>): void {
    void flow
      .catch(report)
      .finally(deps.onSettled)
      // `onSettled` が投げた例外も、`onError` に渡す。
      .catch(report);
  }

  // 試みを、読むコミットと一緒に書いて始める。書けなければ(ほかの操作が先に変えた) undefined。
  function begin(
    candidate: DraftCandidate,
    sha: string,
  ): Preparation | undefined {
    const now = deps.clock.now();
    const { repository, queued } = candidate;
    if (queued === null) {
      const row = newAttempt({
        id: deps.ids.generate(),
        repository,
        trigger: "auto",
        baseSha: sha,
        now,
      });
      deps.preparations.add(row);
      return row;
    }
    const change = {
      baseSha: sha,
      githubId: repository.githubId ?? queued.githubId,
      fullName: repository.fullName,
      updatedAt: now,
    };
    return deps.preparations.update(queued.id, "drafting", change)
      ? { ...queued, ...change }
      : undefined;
  }

  // 最後に読んだ結果を、確かめの答えの形にする。まだ読んでいなければ undefined。
  function lastChecked(
    repository: string,
  ): Extract<ConfigCheckOutcome, { kind: "checked" }> | undefined {
    const last = deps.configs.last(repository);
    return last === undefined ? undefined : { kind: "checked", ...last };
  }

  return {
    hasRequestedDraft: () => candidates(false).length > 0,

    hasQueuedVerification: () => queuedVerification() !== undefined,

    countInReview() {
      const rows = deps.preparations.list();
      return registered().filter(
        (repository) =>
          latestPreparation(repository, rows)?.state === "in_review",
      ).length;
    },

    startVerification() {
      const queued = queuedVerification();
      if (queued === undefined) return undefined;
      launch(deps.verify(queued));
      return queued.id;
    },

    async checkConfigs(round) {
      for (const repository of registered()) {
        // 「ある」のリポジトリは取り込まない。作業項目の着手の直前に、取り込み直す。
        if (deps.configs.last(repository.fullName)?.read.kind !== "present") {
          await round.check(repository.fullName, { throttle: true });
        }
        closeIfConfigFound(
          repository,
          deps.configs.last(repository.fullName)?.read,
        );
      }
    },

    async startDraft(round, autoRun) {
      for (const candidate of candidates(autoRun)) {
        const { fullName } = candidate.repository;
        // 間隔の内は取り込まず、最後に読んだコミットから始める。複製はその後 fetch していないので、そのコミットが先頭である。
        const checked = await round.check(fullName, { throttle: true });
        const outcome =
          checked.kind === "throttled" ? lastChecked(fullName) : checked;
        if (outcome === undefined || outcome.kind !== "checked") continue;
        if (outcome.read.kind !== "missing") {
          closeIfConfigFound(candidate.repository, outcome.read);
          continue;
        }
        const started = begin(candidate, outcome.sha);
        if (started === undefined) continue;
        launch(
          deps.draft({
            preparation: started,
            repository: fullName,
            baseSha: outcome.sha,
            previousDraft: previousDraft(
              candidate.repository,
              deps.preparations.list(),
            ),
            previousFailure: previousFailure(started, deps.preparations.list()),
          }),
        );
        return started.id;
      }
      return undefined;
    },
  };
}

// 直前の試みの知らせが、落ちたコマンドなら、そのコマンドと出力の末尾を返す。
function previousFailure(
  started: Preparation,
  rows: readonly Preparation[],
): PreviousFailure | null {
  const notice = previousAttempt(started, rows)?.notice;
  return notice?.kind === "check_failed"
    ? { run: notice.run, outputTail: notice.outputTail }
    : null;
}
