import type { DecisionEntry } from "@/server/domain/decision-entry";
import type { FileChange } from "@/server/domain/review-flags";

/** シンボリックリンクの mode。git の木の項目で、リンクを表す。 */
export const SYMLINK_MODE = "120000";

/** サブモジュールの mode。 */
export const SUBMODULE_MODE = "160000";

/**
 * 2つのコミットの木の間で変わったファイル。
 *
 * `oldMode` と `newMode` は、前と後の mode（`100644` など）。足したファイルの前と、消したファイルの後は、`000000` である。
 */
export type TreeChange = FileChange & {
  readonly oldMode: string;
  readonly newMode: string;
};

/** コミットの木の中のシンボリックリンク。リンク先は持たない。見たいときは、blob を `readBlob` で読む。 */
export type SymlinkEntry = { readonly path: string };

/** 木の項目の種類の一覧。 */
export const CI_FILE_KINDS = ["file", "symlink", "submodule"] as const;

/** 木の項目の種類。どちらかの側がリンクならリンク、サブモジュールならサブモジュールとする。 */
export type CiFileKind = (typeof CI_FILE_KINDS)[number];

/** CI のファイルの変更で止めたことと、push を許したことの記録。`runs` の4列にあたる。 */
export type PushHold = {
  readonly heldSha: string | null;
  readonly heldAt: Date | null;
  readonly pushAllowedSha: string | null;
  readonly pushAllowedAt: Date | null;
};

const WORKFLOW_DIR = ".github/workflows";
const ACTION_NAMES: ReadonlySet<string> = new Set([
  "action.yml",
  "action.yaml",
]);

/**
 * パスの形だけから、CI のパスかを答える。ワークフローのフォルダ自身も含める。リンクにされうるため。
 *
 * push を止めるかは、リンクも見る `isCiFile` で決める。
 *
 * @param lowerPath 小文字にしたパス。
 */
export function isCiPath(lowerPath: string): boolean {
  const name = lowerPath.slice(lowerPath.lastIndexOf("/") + 1);
  return (
    lowerPath === WORKFLOW_DIR ||
    lowerPath.startsWith(`${WORKFLOW_DIR}/`) ||
    ACTION_NAMES.has(name)
  );
}

/**
 * PR ぜんたいの起点のコミット(PR を作る実行は着手のコミット、修正の実行は PR の基点)に、CI のパスか、その祖先（`.github`、`.github/workflows`）のシンボリックリンクがあるかを調べ、あれば「すべての変更を CI のファイルとみなす」集合を返す。
 *
 * リンク先を正確に解くのは誤りやすい。Actions のランナーは自分のファイルシステムでリンクをたどるためである。
 * `.github` の下のリンクは珍しいので、解かずに、すべての変更を当たりにする側へ倒す。
 * 大文字と小文字は区別しない。
 *
 * @param links PR ぜんたいの起点のコミットのシンボリックリンク。
 * @returns リンクがあれば、直下を表す空文字だけの集合。なければ空の集合。
 */
export function ciLinkTargets(
  links: readonly SymlinkEntry[],
): ReadonlySet<string> {
  const hasCiLink = links.some((link) => {
    const lower = link.path.toLowerCase();
    return isCiPath(lower) || lower === ".github";
  });
  return hasCiLink ? new Set([""]) : new Set();
}

/**
 * 変わったファイルが、CI のファイルかを答える。決め方の SSOT である。
 *
 * `.github/workflows/` の下、名前が `action.yml` か `action.yaml` のファイル、どこにあってもシンボリックリンクを、CI のファイルとする。
 * PR ぜんたいの起点のコミットに CI のパスのリンクがあるときは、リンク先を解かず、すべての変更を CI のファイルとする。
 * 大文字と小文字は区別しない。追加、変更、削除、mode の変化のどれも、触れたとみなす。
 *
 * @param change PR ぜんたいの起点から検証したコミットまでに変わったファイル。
 * @param linkTargets `ciLinkTargets` の戻り値。空でなければ、すべての変更が当たる。
 */
export function isCiFile(
  change: TreeChange,
  linkTargets: ReadonlySet<string>,
): boolean {
  const lower = change.path.toLowerCase();
  return (
    isCiPath(lower) ||
    change.oldMode === SYMLINK_MODE ||
    change.newMode === SYMLINK_MODE ||
    linkTargets.size > 0
  );
}

/**
 * 差分の1件の種類を、前と後の mode から決める。
 *
 * @param oldMode 前の mode。足したファイルでは `000000`。
 * @param newMode 後の mode。消したファイルでは `000000`。
 * @returns どちらかがリンクなら `symlink`、サブモジュールなら `submodule`、ほかは `file`。
 */
export function entryKind(oldMode: string, newMode: string): CiFileKind {
  const modes = [oldMode, newMode];
  if (modes.includes(SYMLINK_MODE)) return "symlink";
  return modes.includes(SUBMODULE_MODE) ? "submodule" : "file";
}

/**
 * 止めたコミットの push を許した入口を返す。
 *
 * @param run 実行の、止めたコミットと、許したコミットと、許した入口。
 * @returns 止めたコミットを許してあれば、その入口。許していないか、記録がなければ null。
 */
export function pushAllowedEntryOf(run: {
  readonly heldSha: string | null;
  readonly pushAllowedSha: string | null;
  readonly pushAllowedEntry: DecisionEntry | null;
}): DecisionEntry | null {
  return run.pushAllowedSha !== null && run.pushAllowedSha === run.heldSha
    ? run.pushAllowedEntry
    : null;
}

/**
 * 承認したコミットを、止めずに push してよいかを答える。
 *
 * 承認したコミットが止めたコミットと同じで、止めたコミットが検証したコミットと同じで、承認した時刻が止めた時刻より後のときだけ通す。
 * 止める前に書き込まれた承認を効かせないため。
 *
 * @param hold 実行の、止めたことと承認したことの記録。
 * @param verifiedHead 今回検証したコミット。
 */
export function pushApproved(hold: PushHold, verifiedHead: string): boolean {
  const { heldSha, heldAt, pushAllowedSha, pushAllowedAt } = hold;
  return (
    heldSha !== null &&
    heldAt !== null &&
    pushAllowedAt !== null &&
    pushAllowedSha === heldSha &&
    heldSha === verifiedHead &&
    pushAllowedAt.getTime() > heldAt.getTime()
  );
}
