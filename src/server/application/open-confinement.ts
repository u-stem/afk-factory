import type { Confinement } from "@/server/application/ports/confinement";
import type { RunFolders } from "@/server/application/ports/run-folders";
import { workTreeOwnerId } from "@/server/domain/run";
import type { RunPlace } from "@/server/domain/run-place";

/** 囲いを開いた結果。 */
type OpenedConfinement =
  | { readonly ok: true; readonly place: RunPlace }
  | { readonly ok: false; readonly detail: string };

export type OpenConfinement = (
  run: Parameters<typeof workTreeOwnerId>[0] & { readonly repository: string },
) => Promise<OpenedConfinement>;

/**
 * 実行のコマンドを閉じ込める囲いを開くユースケースを作る。
 *
 * コマンドに読み書きさせるのは、作業のフォルダを持つ実行の場所、この実行の場所、リポジトリの複製である。
 *
 * @param deps 囲いを確かめる ports、実行の場所、複製の場所。
 * @returns 囲いを開く関数。効かなければ、その理由を返す。投げない。
 */
export function createOpenConfinement(deps: {
  readonly confinement: Confinement;
  readonly folders: Pick<RunFolders, "create">;
  /** リポジトリの複製の絶対パス。 */
  readonly clonePath: (repository: string) => string;
}): OpenConfinement {
  return async (run) => {
    try {
      const owner = await deps.folders.create(workTreeOwnerId(run));
      const own = await deps.folders.create(run.id);
      const folders = [
        ...new Set([owner, own]),
        deps.clonePath(run.repository),
      ];
      const problem = await deps.confinement.check(owner, folders);
      return problem === undefined
        ? { ok: true, place: { kind: "confined", folders } }
        : { ok: false, detail: problem };
    } catch (error) {
      return { ok: false, detail: String(error) };
    }
  };
}
