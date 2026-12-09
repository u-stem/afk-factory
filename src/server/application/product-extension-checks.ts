import type { Clock } from "@/server/application/ports/clock";
import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import type { ProductStageRead } from "@/server/application/ports/product-stage";
import { BLOCKED_RECHECK_MS } from "@/server/application/repository-configs";
import {
  mergeExtensions,
  type StageExtensions,
} from "@/server/domain/extension";
import {
  boundIssues,
  type ExtensionIssues,
  mergeErrorIssues,
} from "@/server/domain/extension-issue";

/** 拡張リポジトリのあるコミットの、中身の判定。 */
type ExtensionVerdict =
  | { readonly kind: "valid" }
  /** `issues` は、悪いファイルと、上限を超えて持たなかった件数。中身は持たない。 */
  | { readonly kind: "invalid"; readonly issues: ExtensionIssues };

/** 1つの拡張リポジトリの確かめの答え。 */
export type ExtensionCheckOutcome =
  /** 取り込めなかった。消されたか、権限がないか、gh と git の失敗である。読めなかったときも、これにする。 */
  | { readonly kind: "unsynced" }
  /** 既定のブランチの先頭(`sha`)の中身を判定した。 */
  | {
      readonly kind: "checked";
      readonly sha: string;
      readonly verdict: ExtensionVerdict;
    };

/** 1回の着手の確かめの中の、拡張リポジトリの確かめ。同じ回では、同じ拡張リポジトリを1回だけ取り込む。 */
export type ExtensionRound = {
  /**
   * 拡張リポジトリを取り込み、既定のブランチの先頭の中身を判定する。
   *
   * @param options `throttle` が真なら、この回でまだ取り込んでおらず、最後に取り込んでから `BLOCKED_RECHECK_MS` 経っていないときに、取り込まずに、最後の答えを返す。
   */
  check(
    fullName: string,
    options: { readonly throttle: boolean },
  ): Promise<ExtensionCheckOutcome>;
};

/** 拡張リポジトリの単位の、確かめの記憶。メモリにだけ持ち、サーバーを起こし直すと消える。 */
export type ProductExtensionChecks = {
  /** 1回の着手の確かめを始める。 */
  beginRound(): ExtensionRound;
  /** 最後の答え。まだ確かめていなければ undefined。名前の大文字と小文字は区別しない。 */
  last(fullName: string): ExtensionCheckOutcome | undefined;
  /**
   * 拡張リポジトリの、最後の答えと、取り込んだ時刻を忘れる。次の確かめは、間隔によらず、取り込んで読み直す。
   * 確かめを頼まれた時刻(`requestedAt`)を覚える。
   */
  forget(fullName: string): void;
  /** `forget` で確かめを頼まれた時刻(UTC のミリ秒)。頼まれていなければ undefined。 */
  requestedAt(fullName: string): number | undefined;
};

/**
 * 拡張リポジトリの確かめの記憶を作る。
 *
 * 判定は、拡張リポジトリごとに、読んだ既定のブランチの先頭の SHA と一緒に覚える。SHA が同じなら、読み直さない。
 * 判定は、拡張を読めるか(`readStage`)と、初期設定の項目の本体に重ねて名前がぶつからないかで決める。
 * 初期設定の項目の本体を使うのは、初期設定の skill の名前を、プロダクトの拡張が使えないようにするため。
 * 取り込めなかったことは、同じ拡張リポジトリでは `BLOCKED_RECHECK_MS` に1回だけ知らせる。
 *
 * @param deps 複製の取り込み、拡張の読み方、本体、時刻、知らせる先。
 */
export function createProductExtensionChecks(deps: {
  readonly git: Pick<GitWorkspace, "sync">;
  /** 複製の中のコミットから、プロダクトの拡張を読む。 */
  readonly readStage: (
    fullName: string,
    sha: string,
  ) => Promise<ProductStageRead>;
  /** 初期設定の項目に渡す本体。予約した名前を、プロダクトの拡張が使っていないかを調べるために重ねる。 */
  readonly factorySetupStage: StageExtensions;
  readonly clock: Clock;
  readonly onError: (error: unknown) => void;
}): ProductExtensionChecks {
  const outcomes = new Map<string, ExtensionCheckOutcome>();
  const verdicts = new Map<
    string,
    { readonly sha: string; readonly verdict: ExtensionVerdict }
  >();
  const syncedAt = new Map<string, number>();
  const reportedAt = new Map<string, number>();
  const requested = new Map<string, number>();

  function recordSync(
    key: string,
    fullName: string,
    synced: Awaited<ReturnType<GitWorkspace["sync"]>>,
  ): void {
    const now = deps.clock.now().getTime();
    syncedAt.set(key, now);
    if (synced.ok) {
      reportedAt.delete(key);
      return;
    }
    const reported = reportedAt.get(key);
    if (reported === undefined || now - reported >= BLOCKED_RECHECK_MS) {
      reportedAt.set(key, now);
      deps.onError(
        new Error(
          `could not sync the extension repository ${fullName}: ${synced.detail}`,
        ),
      );
    }
  }

  async function judge(
    fullName: string,
    sha: string,
  ): Promise<ExtensionVerdict> {
    const read = await deps.readStage(fullName, sha);
    if (!read.ok) {
      return { kind: "invalid", issues: boundIssues(read.issues) };
    }
    const merged = mergeExtensions([deps.factorySetupStage, read.stage]);
    return merged.ok
      ? { kind: "valid" }
      : {
          kind: "invalid",
          issues: boundIssues(mergeErrorIssues(merged.errors, read.stage)),
        };
  }

  async function verdictAt(
    key: string,
    fullName: string,
    sha: string,
  ): Promise<ExtensionCheckOutcome> {
    const kept = verdicts.get(key);
    if (kept?.sha === sha)
      return { kind: "checked", sha, verdict: kept.verdict };
    try {
      const verdict = await judge(fullName, sha);
      verdicts.set(key, { sha, verdict });
      return { kind: "checked", sha, verdict };
    } catch (error) {
      // 読めなかったことは、判定として覚えない。次の確かめで読み直す。
      deps.onError(error);
      return { kind: "unsynced" };
    }
  }

  function recentlySynced(key: string): boolean {
    const at = syncedAt.get(key);
    return (
      at !== undefined && deps.clock.now().getTime() - at < BLOCKED_RECHECK_MS
    );
  }

  return {
    beginRound() {
      const round = new Map<string, ExtensionCheckOutcome>();
      return {
        async check(fullName, { throttle }) {
          const key = fullName.toLowerCase();
          const done = round.get(key);
          if (done !== undefined) return done;
          const remembered = outcomes.get(key);
          if (throttle && remembered !== undefined && recentlySynced(key)) {
            return remembered;
          }
          const synced = await deps.git.sync(fullName);
          recordSync(key, fullName, synced);
          const outcome: ExtensionCheckOutcome = synced.ok
            ? await verdictAt(key, fullName, synced.sha)
            : { kind: "unsynced" };
          outcomes.set(key, outcome);
          round.set(key, outcome);
          return outcome;
        },
      };
    },
    last: (fullName) => outcomes.get(fullName.toLowerCase()),
    forget: (fullName) => {
      const key = fullName.toLowerCase();
      outcomes.delete(key);
      verdicts.delete(key);
      syncedAt.delete(key);
      requested.set(key, deps.clock.now().getTime());
    },
    requestedAt: (fullName) => requested.get(fullName.toLowerCase()),
  };
}
