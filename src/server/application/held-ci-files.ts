import type {
  GitWorkspace,
  TreeDiffEntry,
} from "@/server/application/ports/git-workspace";
import type {
  Run,
  RunRepository,
} from "@/server/application/ports/run-repository";
import { pullRequestBase } from "@/server/application/pull-request-base";
import { ciLinkTargets, isCiFile } from "@/server/domain/ci-files";
import { isRevision, rangeBaseOf } from "@/server/domain/run";

/** CI のファイルの中身を返す上限(バイト)。超えれば、中身を返さない。 */
export const CI_FILE_CONTENT_MAX_BYTES = 5 * 1024 * 1024;

/** CI のファイルの変更で止めた実行。着手のコミットと、範囲の起点と、止めたコミットを持つ。 */
export type HeldRun = Run & {
  readonly startSha: string;
  /** この実行が足したコミットの範囲の起点。止めた差分は、このコミットの後から止めたコミットまで。 */
  readonly base: string;
  readonly heldSha: string;
};

const NOT_FOUND = { ok: false, reason: "not_found" } as const;
const CONFLICT = { ok: false, reason: "conflict" } as const;

/**
 * 作業項目の、CI のファイルの変更で止めた実行を引く。
 *
 * @param runs 実行の保存先。
 * @param workItemId パスの作業項目の ID。
 * @param runId パスの実行の ID。
 * @returns 止めた実行。実行がないか、ほかの作業項目のものなら `not_found`、
 *   理由 `ci_files_changed` の一時停止でないか、着手のコミットか止めたコミットがなければ `conflict`。
 */
export function heldRunOf(
  runs: Pick<RunRepository, "findById">,
  workItemId: string,
  runId: string,
):
  | { readonly ok: true; readonly run: HeldRun }
  | { readonly ok: false; readonly reason: "not_found" | "conflict" } {
  const run = runs.findById(runId);
  if (run === undefined || run.workItemId !== workItemId) return NOT_FOUND;
  const { startSha, heldSha } = run;
  if (
    run.result !== "paused" ||
    run.pauseReason !== "ci_files_changed" ||
    startSha === null ||
    heldSha === null
  ) {
    return CONFLICT;
  }
  return {
    ok: true,
    run: { ...run, startSha, base: rangeBaseOf({ ...run, startSha }), heldSha },
  };
}

/**
 * CI のパスのリンクの集合を読む。リンクは、エージェントが変えられないよう、複製の確定したコミットから読む。
 *
 * 起点のコミット(`startSha`)と、範囲の起点のコミットの、リンクを合わせて見る。
 * 修正の実行では、PR が起点のコミットの後に足したリンクを、範囲の起点が持つため。
 * そのリンクの先を変える修正を、CI のファイルの変更として扱うために必要である。
 * 起点が着手のコミットと同じなら、1回だけ読む。
 *
 * @param git 複製のリンクを読む ports。
 * @param repository GitHub の `owner/name`。
 * @param startSha PR ぜんたいの起点のコミット。PR を作る実行は着手のコミット、修正の実行は PR の基点(`pullRequestBase`)。
 * @param base 範囲の起点のコミット。
 * @returns `ciLinkTargets` の戻り値。
 */
export async function readCiLinks(
  git: Pick<GitWorkspace, "listSymlinks">,
  repository: string,
  startSha: string,
  base: string,
): Promise<ReadonlySet<string>> {
  const atStart = await git.listSymlinks(repository, startSha);
  const atBase =
    base === startSha ? [] : await git.listSymlinks(repository, base);
  return ciLinkTargets([...atStart, ...atBase]);
}

/** 覚えておく差分の数の既定。止めた実行ごとに1つ使う。 */
const HELD_CI_CHANGES_CACHE_SIZE = 32;

/**
 * 止めた実行の、範囲の起点から `head` までの差分のうち、CI のファイルを返す関数。
 *
 * @param run 止めた実行。
 * @param head 差分の先のコミット。止めたコミットを渡す。
 * @returns CI のファイルの差分。パスの名前の順。
 */
export type HeldCiChanges = (
  run: HeldRun,
  head: string,
) => Promise<readonly TreeDiffEntry[]>;

/**
 * 止めた実行の、CI のファイルの差分を返す関数を作る。
 *
 * 複製から読み、作業のフォルダは使わない。リンクは、PR ぜんたいの起点と範囲の起点から読む(publish と同じ決まり。`readCiLinks`)。
 * 修正の実行の起点は、止めるかを決めたときと同じ、PR の基点である(`pullRequestBase`)。
 * 基点を決める入力は、止めるかを決めたときと同じに、実行に書いた値と、この PR の修正の実行が記録した先頭から読む。
 * 結果は、リポジトリ、着手のコミット、既定のブランチの先頭、記録した先頭、範囲の起点、差分の先のコミットの組で覚える。
 * どれも、その時点で変わらない値なので、覚えた結果は古くならない。
 * 一覧の API は、画面が開いている間、数秒ごとに呼ばれる。中身の API は、ファイルごとに呼ばれる。
 * そのたびに木の全体を読み直さないために覚える。
 * 同時の呼び出しは、読み取りを1回にまとめる。失敗した読み取りは覚えない。
 * 覚える数は `maxEntries` までで、超えたらいちばん長く使っていない組を忘れる。
 *
 * @param git 複製の差分と、リンクと、PR の基点を読む ports。
 * @param runs この PR の修正の実行が記録した、既定のブランチの先頭を読む保存先。
 * @param maxEntries 覚えておく組の数の上限。
 * @returns 止めた実行の、CI のファイルの差分を返す関数。
 */
export function createHeldCiChanges(
  git: Pick<
    GitWorkspace,
    "treeDiff" | "listSymlinks" | "mergeBase" | "isAncestor"
  >,
  runs: Pick<RunRepository, "targetShas">,
  maxEntries: number = HELD_CI_CHANGES_CACHE_SIZE,
): HeldCiChanges {
  // Map は足した順を保つ。使うたびに入れ直し、先頭をいちばん古いものにする。
  const cache = new Map<string, Promise<readonly TreeDiffEntry[]>>();
  const compute = async (
    run: HeldRun,
    head: string,
    recordedTips: readonly string[],
  ) => {
    const origin = isRevision(run)
      ? await pullRequestBase(
          git,
          run.repository,
          run.startSha,
          run.targetSha,
          run.baseSha,
          recordedTips,
        )
      : run.startSha;
    const links = await readCiLinks(git, run.repository, origin, run.base);
    const changes = await git.treeDiff(run.repository, run.base, head);
    return changes.filter((change) => isCiFile(change, links));
  };
  return (run, head) => {
    // 記録した先頭は、あとの修正の実行が増やす。基点が変わりうるので、組に含める。
    const recordedTips = isRevision(run)
      ? runs.targetShas(run.originRunId).toSorted()
      : [];
    const key = `${run.repository}\0${run.startSha}\0${run.targetSha ?? ""}\0${recordedTips.join(",")}\0${run.base}\0${head}`;
    const cached = cache.get(key);
    if (cached !== undefined) {
      cache.delete(key);
      cache.set(key, cached);
      return cached;
    }
    const pending = compute(run, head, recordedTips);
    cache.set(key, pending);
    pending.catch(() => {
      if (cache.get(key) === pending) cache.delete(key);
    });
    for (const oldest of cache.keys()) {
      if (cache.size <= maxEntries) break;
      cache.delete(oldest);
    }
    return pending;
  };
}
