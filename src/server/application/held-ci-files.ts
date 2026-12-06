import type {
  GitWorkspace,
  TreeDiffEntry,
} from "@/server/application/ports/git-workspace";
import type {
  Run,
  RunRepository,
} from "@/server/application/ports/run-repository";
import { ciLinkTargets, isCiFile } from "@/server/domain/ci-files";

/** CI のファイルの中身を返す上限(バイト)。超えれば、中身を返さない。 */
export const CI_FILE_CONTENT_MAX_BYTES = 5 * 1024 * 1024;

/** CI のファイルの変更で止めた実行。着手のコミットと、止めたコミットを持つ。 */
export type HeldRun = Run & {
  readonly startSha: string;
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
  return { ok: true, run: { ...run, startSha, heldSha } };
}

/**
 * 止めた実行の、着手のコミットから `head` までの差分のうち、CI のファイルを返す。
 *
 * 複製から読み、作業場所は使わない。リンク先は、着手のコミットから読む(publish と同じ決まり)。
 *
 * @param git 複製の差分とリンクを読む ports。
 * @param run 止めた実行。
 * @param head 差分の先のコミット。止めたコミットを渡す。
 * @returns CI のファイルの差分。パスの名前の順。
 */
export async function heldCiChanges(
  git: Pick<GitWorkspace, "treeDiff" | "listSymlinks">,
  run: HeldRun,
  head: string,
): Promise<readonly TreeDiffEntry[]> {
  const links = ciLinkTargets(
    await git.listSymlinks(run.repository, run.startSha),
  );
  const changes = await git.treeDiff(run.repository, run.startSha, head);
  return changes.filter((change) => isCiFile(change, links));
}
