import type { Confinement } from "@/server/application/ports/confinement";
import {
  mutationReportPath,
  recordingVideoPath,
  screenshotsPath,
  workTreePath,
} from "@/server/application/run-paths";
import { workTreeOwnerId } from "@/server/domain/run";
import type { RunPlace } from "@/server/domain/run-place";

/** 囲いを開いた結果。 */
type OpenedConfinement =
  | {
      readonly ok: true;
      readonly place: Extract<RunPlace, { readonly kind: "confined" }>;
    }
  | { readonly ok: false; readonly detail: string };

export type OpenConfinement = (
  run: Parameters<typeof workTreeOwnerId>[0] & { readonly repository: string },
) => Promise<OpenedConfinement>;

/**
 * 実行のコマンドを閉じ込める囲いを開くユースケースを作る。
 *
 * @param deps 囲いを確かめる ports、実行の場所を置くフォルダ、複製の場所。
 * @returns 囲いを開く関数。効かなければ、その理由を返す。投げない。
 */
export function createOpenConfinement(deps: {
  readonly confinement: Confinement;
  readonly dirs: { readonly runs: string };
  /** リポジトリの複製の絶対パス。 */
  readonly clonePath: (repository: string) => string;
}): OpenConfinement {
  const { dirs } = deps;
  return async (run) => {
    try {
      const ownerId = workTreeOwnerId(run);
      const paths = {
        worktree: workTreePath(dirs, ownerId),
        clone: deps.clonePath(run.repository),
        outputs: [
          mutationReportPath(dirs, run.id),
          recordingVideoPath(dirs, run.id),
          screenshotsPath(dirs, run.id),
        ],
        runFolders: [ownerId, run.id].map((id) => `${dirs.runs}/${id}`),
      };
      const problem = await deps.confinement.check(paths);
      return problem === undefined
        ? { ok: true, place: { kind: "confined", paths } }
        : { ok: false, detail: problem };
    } catch (error) {
      return { ok: false, detail: String(error) };
    }
  };
}
