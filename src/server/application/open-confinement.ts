import type { SandboxRequest } from "@/server/application/open-sandbox";
import type { Confinement } from "@/server/application/ports/confinement";
import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import type { RunFolders } from "@/server/application/ports/run-folders";
import {
  confinedHomePath,
  mutationReportPath,
  recordingVideoPath,
  screenshotsPath,
  workClonePath,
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

/** 囲いを開く。`mode` が `new` なら、前の準備が残したホームを使わずに、新しく作る。 */
export type OpenConfinement = (
  run: Parameters<typeof workTreeOwnerId>[0],
  mode: SandboxRequest["mode"],
) => Promise<OpenedConfinement>;

/**
 * 実行のコマンドを閉じ込める囲いを開くユースケースを作る。
 *
 * @param deps 囲いを用意する ports、コミットの作者の読み口、実行の場所、複製の場所。
 * @returns 囲いを開く関数。効かなければ、その理由を返す。投げない。
 */
export function createOpenConfinement(deps: {
  readonly confinement: Confinement;
  readonly git: Pick<GitWorkspace, "readIdentity">;
  readonly folders: Pick<RunFolders, "dropHome">;
  readonly dirs: { readonly runs: string };
}): OpenConfinement {
  const { dirs } = deps;
  return async (run, mode) => {
    try {
      const ownerId = workTreeOwnerId(run);
      const worktree = workTreePath(dirs, ownerId);
      const paths = {
        worktree,
        clone: workClonePath(worktree),
        home: confinedHomePath(dirs, ownerId),
        outputs: [
          mutationReportPath(dirs, run.id),
          recordingVideoPath(dirs, run.id),
          screenshotsPath(dirs, run.id),
        ],
        runFolders: [ownerId, run.id].map((id) => `${dirs.runs}/${id}`),
      };
      if (mode === "new") deps.folders.dropHome(ownerId);
      const problem = await deps.confinement.prepare(
        paths,
        await deps.git.readIdentity(),
      );
      return problem === undefined
        ? { ok: true, place: { kind: "confined", paths } }
        : { ok: false, detail: problem };
    } catch (error) {
      return { ok: false, detail: String(error) };
    }
  };
}
