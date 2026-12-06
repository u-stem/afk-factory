import { heldCiChanges, heldRunOf } from "@/server/application/held-ci-files";
import type {
  GitWorkspace,
  TreeDiffEntry,
} from "@/server/application/ports/git-workspace";
import type { RunRepository } from "@/server/application/ports/run-repository";
import {
  type CiFileKind,
  entryKind,
  SYMLINK_MODE,
} from "@/server/domain/ci-files";

/** 一覧に並べるファイルの数の上限。超えた数は `omitted` で返す。 */
export const CI_FILE_LIST_LIMIT = 100;

/** 大きなファイルとみなす大きさ(バイト)。超えれば、中身を読まず、画面は最初は畳む。 */
export const CI_FILE_LARGE_BYTES = 512 * 1024;

// リンク先として読む大きさの上限(バイト)。リンク先のパスは短い。
const LINK_MAX_BYTES = 4096;

/**
 * 一覧の1つのファイル。
 *
 * `binary` は中身に NUL があるか。中身を読まなかった(大きいか、ファイルでない)ときは null。
 * `link` はシンボリックリンクの前と後のリンク先(リンクでない側は null)、`submodule` はサブモジュールの前と後のコミット。
 */
type CiFileEntry = {
  readonly path: string;
  readonly change: "added" | "modified" | "deleted";
  readonly kind: CiFileKind;
  readonly modeChange: {
    readonly before: string;
    readonly after: string;
  } | null;
  readonly added: number | null;
  readonly deleted: number | null;
  readonly binary: boolean | null;
  readonly large: boolean;
  readonly link: {
    readonly before: string | null;
    readonly after: string | null;
  } | null;
  readonly submodule: {
    readonly before: string | null;
    readonly after: string | null;
  } | null;
};

/** 止めた実行の、CI のファイルの一覧。`head` は差分を取ったコミット(止めたコミット)。 */
type CiFileList = {
  readonly head: string;
  readonly files: readonly CiFileEntry[];
  readonly omitted: number;
};

export type ListCiFiles = (
  workItemId: string,
  runId: string,
) => Promise<
  | { readonly ok: true; readonly value: CiFileList }
  | { readonly ok: false; readonly reason: "not_found" | "conflict" }
>;

const CHANGE_NAMES = {
  A: "added",
  M: "modified",
  D: "deleted",
} as const satisfies Record<TreeDiffEntry["status"], CiFileEntry["change"]>;

type Git = Pick<GitWorkspace, "treeDiff" | "listSymlinks" | "readBlob">;

// リンクの側のリンク先を読む。リンクでない側と、ない側は null。読めないリンク先(大きい、バイナリ)も null。
async function linkTarget(
  git: Git,
  repository: string,
  oid: string | null,
  mode: string,
): Promise<string | null> {
  if (oid === null || mode !== SYMLINK_MODE) return null;
  const read = await git.readBlob(repository, oid, LINK_MAX_BYTES);
  return read.kind === "text" ? read.text : null;
}

async function describeEntry(
  git: Git,
  repository: string,
  entry: TreeDiffEntry,
): Promise<CiFileEntry> {
  const kind = entryKind(entry.oldMode, entry.newMode);
  const base = {
    path: entry.path,
    change: CHANGE_NAMES[entry.status],
    kind,
    modeChange:
      entry.status === "M" && entry.oldMode !== entry.newMode
        ? { before: entry.oldMode, after: entry.newMode }
        : null,
    added: entry.added,
    deleted: entry.deleted,
  };
  if (kind === "file") {
    const reads = await Promise.all(
      [entry.oldOid, entry.newOid].map(async (oid) =>
        oid === null
          ? null
          : git.readBlob(repository, oid, CI_FILE_LARGE_BYTES),
      ),
    );
    const large = reads.some((read) => read?.kind === "too_large");
    return {
      ...base,
      binary: large ? null : reads.some((read) => read?.kind === "binary"),
      large,
      link: null,
      submodule: null,
    };
  }
  if (kind === "symlink") {
    return {
      ...base,
      binary: null,
      large: false,
      link: {
        before: await linkTarget(git, repository, entry.oldOid, entry.oldMode),
        after: await linkTarget(git, repository, entry.newOid, entry.newMode),
      },
      submodule: null,
    };
  }
  return {
    ...base,
    binary: null,
    large: false,
    link: null,
    submodule: { before: entry.oldOid, after: entry.newOid },
  };
}

/**
 * 止めた実行の、触れた CI のファイルの一覧を返すユースケースを作る。
 *
 * 止めたコミット(`held_sha`)を1回だけ読み、そのコミットで差分を取り、そのコミットを `head` として返す。
 * 一覧は、複製から、着手のコミットとの木の差分で作る(作業場所は使わない)。
 * `CI_FILE_LIST_LIMIT` を超えたら、最初のファイルだけを並べ、残りの数を返す。
 * ファイルは、前と後を `CI_FILE_LARGE_BYTES` まで読み、バイナリか大きいかを決める。
 *
 * @param deps 実行の保存先と、複製を読む ports。
 * @returns 作業項目と実行の ID を受け取り、一覧か理由を返す関数。
 */
export function createListCiFiles(deps: {
  readonly runs: Pick<RunRepository, "findById">;
  readonly git: Git;
}): ListCiFiles {
  return async (workItemId, runId) => {
    const held = heldRunOf(deps.runs, workItemId, runId);
    if (!held.ok) return held;
    const { run } = held;
    const head = run.heldSha;
    const changes = await heldCiChanges(deps.git, run, head);
    const shown = changes.slice(0, CI_FILE_LIST_LIMIT);
    const files: CiFileEntry[] = [];
    for (const entry of shown) {
      files.push(await describeEntry(deps.git, run.repository, entry));
    }
    return {
      ok: true,
      value: { head, files, omitted: changes.length - shown.length },
    };
  };
}
