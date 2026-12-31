import { CountedFailure } from "@/server/application/loggable-error";
import type { Clock } from "@/server/application/ports/clock";
import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import type { RepoConfigRead } from "@/server/application/ports/repo-config";
import { readConfigText } from "@/server/application/read-config-text";

/**
 * 設定のファイルがないか壊れていて着手できないリポジトリを、取り込み直さない長さと、複製できない知らせを繰り返さない長さ。
 *
 * 待たずに毎回調べると、15秒ごとに、リポジトリごとのネットワークの fetch が走り、オフラインでは毎回知らせてしまうため。
 */
export const BLOCKED_RECHECK_MS = 3 * 60 * 1000;

/** 1つのリポジトリの、設定のファイルの確かめの答え。 */
export type ConfigCheckOutcome =
  /** 最近取り込んだので、取り込まなかった。 */
  | { readonly kind: "throttled" }
  /** 取り込めなかった。ネットワークなどの一時的な理由が多いので、結果を変えない。 */
  | { readonly kind: "unsynced" }
  /** 既定のブランチの先頭(`sha`)の設定のファイルを読んだ。 */
  | {
      readonly kind: "checked";
      readonly sha: string;
      readonly read: RepoConfigRead;
    };

/** 1回の着手の確かめの中の、設定のファイルの確かめ。同じ回では、同じリポジトリを1回だけ取り込む。 */
export type ConfigRound = {
  /**
   * リポジトリを取り込み、既定のブランチの先頭の設定のファイルを読む。
   *
   * @param options `throttle` が真なら、この回でまだ取り込んでおらず、最後に取り込んでから `BLOCKED_RECHECK_MS` 経っていないときに、取り込まずに `throttled` を返す。
   */
  check(
    repository: string,
    options: { readonly throttle: boolean },
  ): Promise<ConfigCheckOutcome>;
};

/** 最後に読んだ、設定のファイルの結果と、読んだコミット。 */
type LastConfigRead = { readonly sha: string; readonly read: RepoConfigRead };

/** リポジトリの単位の、設定のファイルの確かめの記憶。メモリにだけ持ち、サーバーを起こし直すと消える。 */
export type RepositoryConfigs = {
  /** 1回の着手の確かめを始める。 */
  beginRound(): ConfigRound;
  /** 最後に読んだ結果。まだ読んでいなければ undefined。「ない」も返す。 */
  last(repository: string): LastConfigRead | undefined;
  /** 最後の取り込みに失敗したか。`last` の結果が、今のファイルと違うかもしれないことを表す。まだ取り込んでいなければ偽。 */
  syncFailed(repository: string): boolean;
  /** リポジトリの、最後に読んだ結果と、取り込んだ時刻と、取り込みに失敗したことを忘れる。次の確かめは、間隔によらず取り込む。名前の大文字と小文字は区別しない(`StartBlocks.clearConfig` と同じ)。 */
  forget(repository: string): void;
};

type SyncResult = Awaited<ReturnType<GitWorkspace["sync"]>>;

/**
 * 設定のファイルの確かめの記憶を作る。
 *
 * 読んだ結果は、リポジトリごとに、読んだ既定のブランチの先頭の SHA と一緒に覚える。
 * 壊れているかあるという結果は、SHA が同じなら読み直さない。ないという結果は、確かめのたびに読み直す。
 * 読み出しは軽く、「ない」という答えは、着手を止めるため。
 * 読み出しが失敗したとき(複製の中身が ID と合わないときを含む)は、前の結果を変えずに投げる。
 * 取り込めなかったことは、同じリポジトリでは `BLOCKED_RECHECK_MS` に1回だけ知らせる。
 *
 * @param deps 複製の取り込みと読み出し、設定のファイルの読み方、時刻、知らせる先。
 * @returns 着手の確かめと、設定の画面と、PR の取り込みなど、設定のファイルを読むものに、同じものを渡す記憶。
 */
export function createRepositoryConfigs(deps: {
  readonly git: Pick<GitWorkspace, "sync" | "readFile">;
  readonly parseRepoConfig: (text: string | undefined) => RepoConfigRead;
  readonly clock: Clock;
  readonly onError: (error: unknown) => void;
}): RepositoryConfigs {
  const syncedAt = new Map<string, number>();
  // 最後の取り込みに失敗したリポジトリ。
  const failed = new Set<string>();
  // 取り込みの失敗を知らせた時刻。`forget` でも消さない。忘れた直後の失敗を、もう一度知らせないため。
  const reportedAt = new Map<string, number>();
  const reads = new Map<string, LastConfigRead>();

  function recordSync(repository: string, synced: SyncResult): void {
    const now = deps.clock.now().getTime();
    syncedAt.set(repository, now);
    if (synced.ok) {
      failed.delete(repository);
      reportedAt.delete(repository);
      return;
    }
    failed.add(repository);
    const reported = reportedAt.get(repository);
    if (reported === undefined || now - reported >= BLOCKED_RECHECK_MS) {
      reportedAt.set(repository, now);
      deps.onError(
        new CountedFailure(`could not sync ${repository}: ${synced.detail}`),
      );
    }
  }

  // 読み出しはネットワークを使わない git の呼び出しなので、読み直しても重くない。
  async function readAt(
    repository: string,
    sha: string,
  ): Promise<RepoConfigRead> {
    const remembered = reads.get(repository);
    if (remembered?.sha === sha && remembered.read.kind !== "missing") {
      return remembered.read;
    }
    const read = deps.parseRepoConfig(
      await readConfigText(deps.git, repository, sha),
    );
    reads.set(repository, { sha, read });
    return read;
  }

  function recentlySynced(repository: string): boolean {
    const at = syncedAt.get(repository);
    return (
      at !== undefined && deps.clock.now().getTime() - at < BLOCKED_RECHECK_MS
    );
  }

  return {
    beginRound() {
      const syncs = new Map<string, SyncResult>();
      return {
        async check(repository, { throttle }) {
          let synced = syncs.get(repository);
          if (synced === undefined) {
            if (throttle && recentlySynced(repository)) {
              return { kind: "throttled" };
            }
            synced = await deps.git.sync(repository);
            syncs.set(repository, synced);
            recordSync(repository, synced);
          }
          if (!synced.ok) return { kind: "unsynced" };
          return {
            kind: "checked",
            sha: synced.sha,
            read: await readAt(repository, synced.sha),
          };
        },
      };
    },
    last: (repository) => reads.get(repository),
    syncFailed: (repository) => failed.has(repository),
    forget: (repository) => {
      const name = repository.toLowerCase();
      for (const known of [...reads.keys(), ...syncedAt.keys()]) {
        if (known.toLowerCase() === name) {
          reads.delete(known);
          syncedAt.delete(known);
          failed.delete(known);
        }
      }
    },
  };
}
