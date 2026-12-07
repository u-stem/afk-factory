import type { PreviousFailure } from "@/server/application/config-draft-prompts";
import type { DraftRepositoryConfig } from "@/server/application/draft-repository-config";
import type { CiExposureRecords } from "@/server/application/ports/ci-exposure-records";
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
import { ciExposureState } from "@/server/domain/ci-exposure";
import {
  isSameRepository,
  type StoredRepository,
} from "@/server/domain/repository-identity";
import {
  canRequeueAfterCi,
  closesWhenConfigFound,
  compareByAge,
  isStartableDraft,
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
  /**
   * CI の判断が済んだ、PR にする前に CI の確かめで止めた試みを、確かめの順番待ちに戻す(`canRequeueAfterCi`)。
   *
   * そのリポジトリを登録している、生きたプロダクトのすべてで、記録した CI の状態が、安全か受け入れ済みか止めて進めているときだけ戻す。
   * さらに、試みが承認待ちに戻った後に、どれかのプロダクトで、CI の確かめか受け入れが新しく記録されているときだけ戻す。
   * 記録だけを読み、gh には問い合わせない。コマンドは流し直さず、承認した設定のまま PR を作り直す。
   * 戻した試みは、前の知らせを持ったままである。確かめは、それで自動の作り直しだと分かり、変わったパスを確かめる。
   */
  requeueCiBlocked(): void;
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
 * CI の確かめで止めた試みは、CI の判断が済んだら、人の操作なしに確かめの順番待ちへ戻す(`requeueCiBlocked`)。
 * 案作りと確かめは待たずに始め、終わったら `onSettled` を呼ぶ。案作り、確かめ、`onSettled` が投げた例外は `onError` に渡す。
 *
 * @param deps 登録したリポジトリ、リポジトリの準備の保存先、設定のファイルの記憶、案作り、確かめ、時刻、ID、知らせる先。
 * @returns 着手の確かめが呼ぶ関数。
 */
export function createPrepareRepositories(deps: {
  readonly products: Pick<ProductRepository, "listRegisteredRepositories">;
  readonly preparations: Pick<
    PreparationRecords,
    "list" | "latest" | "add" | "update"
  >;
  readonly configs: Pick<RepositoryConfigs, "last">;
  readonly ciRecords: Pick<CiExposureRecords, "find">;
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
    const latest = registered().map((repository) => ({
      repository,
      latest: deps.preparations.latest(repository),
    }));
    // 順番待ちは、リポジトリの最新の試みだけを見る。作り直しで後ろに新しい試みがある順番待ちは、始めない。
    const queued = latest
      .flatMap(({ repository, latest: row }) =>
        row === undefined || !isStartableDraft(row, autoRun)
          ? []
          : [{ repository, queued: row }],
      )
      .sort((a, b) => compareByAge(a.queued, b.queued));
    const fresh = autoRun
      ? latest
          .filter(
            ({ repository, latest: row }) =>
              row === undefined &&
              deps.configs.last(repository.fullName)?.read.kind === "missing",
          )
          .map(({ repository }) => ({ repository, queued: null }))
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
    const latest = deps.preparations.latest(repository);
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
    return registered()
      .flatMap((repository) => {
        const latest = deps.preparations.latest(repository);
        return latest?.state === "verify_queued" ? [latest] : [];
      })
      .sort(compareByAge)[0];
  }

  // 同じリポジトリを登録しているすべてのプロダクトの行の、記録した CI の状態。
  function ciRecordsOf(repository: StoredRepository) {
    return deps.products
      .listRegisteredRepositories()
      .filter((row) => isSameRepository(repository, row))
      .map((row) => deps.ciRecords.find(row.productId, row.id));
  }

  // 同じリポジトリを登録しているすべてのプロダクトの行で、記録した CI の状態が、PR にしてよいものか。
  // PR にする流れ(`publish-preparation.ts`)が、すべてのプロダクトで `clear` を求めるのと同じ決まりである。
  function ciClearEverywhere(repository: StoredRepository): boolean {
    return ciRecordsOf(repository).every((record) => {
      if (record === undefined || record.check === null) return false;
      const state = ciExposureState(record.check, record.acceptance);
      return state === "safe" || state === "accepted" || state === "held";
    });
  }

  // 試みが承認待ちに戻った後に、人が受け入れたか、進め方を変えたか、確かめ直したか。
  // 戻ったときの記録は、戻した確かめ自身が書いたものか古いものなので、戻った時刻より新しいものだけを、新しい判断とみなす。
  // 確かめが記録を書かずに「判断が要る」と答えても、古い記録のまま繰り返し戻さないため。
  function decidedSince(repository: StoredRepository, since: Date): boolean {
    return ciRecordsOf(repository).some(
      (record) =>
        record !== undefined &&
        ((record.check !== null && record.check.checkedAt > since) ||
          (record.acceptance !== null && record.acceptance.decidedAt > since)),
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

    requeueCiBlocked() {
      for (const repository of registered()) {
        const latest = deps.preparations.latest(repository);
        if (
          latest === undefined ||
          !canRequeueAfterCi(latest) ||
          !decidedSince(repository, latest.updatedAt) ||
          !ciClearEverywhere(repository)
        ) {
          continue;
        }
        // 知らせは残す。確かめが、人が押した作り直しではなく、自動で戻した作り直しだと分かるため(`verify-preparation.ts`)。
        deps.preparations.update(latest.id, "awaiting_approval", {
          state: "verify_queued",
          updatedAt: deps.clock.now(),
        });
      }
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
        // 履歴をすべて読むのは、案作りを始めるときだけである。前の案と前の失敗を引くために使う。
        const history = deps.preparations.list();
        launch(
          deps.draft({
            preparation: started,
            repository: fullName,
            baseSha: outcome.sha,
            previousDraft: previousDraft(candidate.repository, history),
            previousFailure: previousFailure(started, history),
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
