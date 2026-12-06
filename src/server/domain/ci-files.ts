import type { FileChange } from "@/server/domain/review-flags";

/** シンボリックリンクの mode。git の木の項目で、リンクを表す。 */
export const SYMLINK_MODE = "120000";

/** サブモジュールの mode。 */
export const SUBMODULE_MODE = "160000";

/** ない側の mode。git の差分は、足したファイルの前と、消したファイルの後を、この値で表す。 */
export const ABSENT_MODE = "000000";

/**
 * 2つのコミットの木の間で変わったファイル。
 *
 * `oldMode` と `newMode` は、前と後の mode（`100644` など）。ない側は `ABSENT_MODE`。
 */
export type TreeChange = FileChange & {
  readonly oldMode: string;
  readonly newMode: string;
};

/** コミットの木の中のシンボリックリンク。`target` は、リンクに書かれたリンク先の文字列のまま。 */
export type SymlinkEntry = { readonly path: string; readonly target: string };

/** 木の項目の種類。どちらかの側がリンクならリンク、サブモジュールならサブモジュールとする。 */
export type CiFileKind = "file" | "symlink" | "submodule";

/** CI のファイルの変更で止めたことと、人が許したことの記録。`runs` の4列にあたる。 */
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

// 小文字にしたパスが、CI のパスかを答える。ワークフローのフォルダ自身も含める。リンクにされうるため。
function isCiPath(lowerPath: string): boolean {
  const name = lowerPath.slice(lowerPath.lastIndexOf("/") + 1);
  return (
    lowerPath === WORKFLOW_DIR ||
    lowerPath.startsWith(`${WORKFLOW_DIR}/`) ||
    ACTION_NAMES.has(name)
  );
}

// リンクのあるフォルダから、リンク先をたどったパス。リポジトリの直下は空文字。
// 絶対パスと、リポジトリの外へ出るリンク先は、直下（空文字）にする。
// Actions のランナーは自分のファイルシステムでリンクをたどり、作業の木の中へ戻りうるため、すべての変更を当たりにする側へ倒す。
function resolveTarget(linkPath: string, target: string): string {
  if (target.startsWith("/")) return "";
  const parts = linkPath.split("/").slice(0, -1);
  for (const part of target.split("/")) {
    if (part === "" || part === ".") continue;
    if (part !== "..") {
      parts.push(part);
      continue;
    }
    if (parts.length === 0) return "";
    parts.pop();
  }
  return parts.join("/");
}

// 小文字のパスが、リンク先の集合のどれかの上か下にあるかを答える。空文字は直下なので、すべてが当たる。
function underTarget(lowerPath: string, targets: ReadonlySet<string>): boolean {
  return [...targets].some(
    (target) =>
      target === "" ||
      lowerPath === target ||
      lowerPath.startsWith(`${target}/`),
  );
}

/**
 * 着手のコミットで、CI のパスにあるシンボリックリンクの、リンク先のパスを集める。
 *
 * リンク先のファイルを書き換えると、リンクを通して CI のファイルを書き換えたのと同じになるため。
 * `.github` 自身のリンクも CI のパスとみなす。`.github/workflows` が、リンクを通して別の場所になるため。
 * リンク先がまた別のリンクなら、増えなくなるまでたどる。輪になっていても、集合は有限なので止まる。
 * パスは小文字にする。大文字と小文字を区別せず、当たりうる側に倒すため。
 *
 * @param links 着手のコミットのシンボリックリンク。
 * @returns リポジトリの直下からのリンク先。リンク先が直下なら空文字を含む。
 */
export function ciLinkTargets(
  links: readonly SymlinkEntry[],
): ReadonlySet<string> {
  const entries = links.map((link) => ({
    lowerPath: link.path.toLowerCase(),
    resolved: resolveTarget(link.path, link.target).toLowerCase(),
  }));
  const targets = new Set<string>();
  let grown = true;
  while (grown) {
    grown = false;
    for (const { lowerPath, resolved } of entries) {
      const isCiLink =
        isCiPath(lowerPath) ||
        lowerPath === ".github" ||
        underTarget(lowerPath, targets);
      if (isCiLink && !targets.has(resolved)) {
        targets.add(resolved);
        grown = true;
      }
    }
  }
  return targets;
}

/**
 * 変わったファイルが、CI のファイルかを答える。決め方の SSOT である。
 *
 * `.github/workflows/` の下、名前が `action.yml` か `action.yaml` のファイル、どこにあってもシンボリックリンク、
 * 着手のコミットで CI のパスにあるリンクの先（フォルダならその下も）を、CI のファイルとする。
 * 大文字と小文字は区別しない。追加、変更、削除、mode の変化のどれも、触れたとみなす。
 *
 * @param change 着手のコミットから検証したコミットまでに変わったファイル。
 * @param linkTargets `ciLinkTargets` が集めたリンク先。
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
    underTarget(lower, linkTargets)
  );
}

/**
 * 差分の1件の種類を、前と後の mode から決める。
 *
 * @param oldMode 前の mode。ない側は `ABSENT_MODE`。
 * @param newMode 後の mode。ない側は `ABSENT_MODE`。
 * @returns どちらかがリンクなら `symlink`、サブモジュールなら `submodule`、ほかは `file`。
 */
export function entryKind(oldMode: string, newMode: string): CiFileKind {
  const modes = [oldMode, newMode];
  if (modes.includes(SYMLINK_MODE)) return "symlink";
  return modes.includes(SUBMODULE_MODE) ? "submodule" : "file";
}

/**
 * 人が許したコミットを、止めずに push してよいかを答える。
 *
 * 許したコミットが止めたコミットと同じで、止めたコミットが検証したコミットと同じで、許した時刻が止めた時刻より後のときだけ通す。
 * 止める前に書き込まれた許可を効かせないため。
 *
 * @param hold 実行の、止めたことと許したことの記録。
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
