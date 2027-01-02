import {
  type HeldCiChanges,
  heldRunOf,
} from "@/server/application/held-ci-files";
import type {
  GitWorkspace,
  TreeDiffEntry,
} from "@/server/application/ports/git-workspace";
import type { RunRepository } from "@/server/application/ports/run-repository";
import {
  type CiFileKind,
  entryKind,
  SUBMODULE_MODE,
  SYMLINK_MODE,
} from "@/server/domain/ci-files";
import { showHiddenCharacters } from "@/server/domain/hidden-characters";

/** 一覧に並べるファイルの数の上限。超えた数は `omitted` で返す。 */
export const CI_FILE_LIST_LIMIT = 100;

/** 大きなファイルとみなす大きさ(バイト)。どちらかの側が超えれば、画面は最初は畳む。 */
export const CI_FILE_LARGE_BYTES = 512 * 1024;

// リンク先として読む大きさの上限(バイト)。リンク先のパスは短い。
const LINK_MAX_BYTES = 4096;

/** ファイルの変わり方の一覧。 */
export const CI_FILE_CHANGES = ["added", "modified", "deleted"] as const;

/**
 * 一覧の1つのファイル。
 *
 * `binary` は、git が行を数えなかった(`added` が null)か。大きいか、ファイルでないときは null。目安であり、決めるのは中身の API である。
 * `shownPath` は、`path` の、描いても見えない文字を印に替えたもの(`showHiddenCharacters`)。画面は、これを見せる。中身を頼むときは `path` を使う。
 * `hasHiddenCharacters` は、`path` かリンク先に、その文字があるか。中身にあるかは、中身の API が答える。
 * `link` はシンボリックリンクの前と後のリンク先(リンクでない側は null)。見えない文字は、印に替えてある。
 * `submodule` はサブモジュールの前と後のコミット(サブモジュールでない側は null)。
 */
export type CiFileEntry = {
  readonly path: string;
  readonly shownPath: string;
  readonly hasHiddenCharacters: boolean;
  readonly change: (typeof CI_FILE_CHANGES)[number];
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

type Git = Pick<GitWorkspace, "readBlob" | "blobSizes">;

// 片方の側のオブジェクトを、その側の mode が `mode` のときだけ返す。
function sideOid(oid: string | null, sideMode: string, mode: string) {
  return sideMode === mode ? oid : null;
}

// リンクの側のリンク先を読む。リンクでない側と、ない側は null。読めないリンク先(大きい、バイナリ)も null。
async function linkTarget(
  git: Git,
  repository: string,
  oid: string | null,
  mode: string,
): Promise<string | null> {
  const linkOid = sideOid(oid, mode, SYMLINK_MODE);
  if (linkOid === null) return null;
  const read = await git.readBlob(repository, linkOid, LINK_MAX_BYTES);
  return read.kind === "text" ? read.text : null;
}

// 種類がファイルの差分の、前と後の blob。大きさを1回でまとめて読むため。
function fileOids(entries: readonly TreeDiffEntry[]): string[] {
  return entries.flatMap((entry) =>
    entryKind(entry.oldMode, entry.newMode) === "file"
      ? [entry.oldOid, entry.newOid].filter((oid) => oid !== null)
      : [],
  );
}

// 見えない文字を、印に替える。ない側は、ないまま返す。
function marked(text: string | null) {
  return text === null ? { text, count: 0 } : showHiddenCharacters(text);
}

function sizeOf(sizes: ReadonlyMap<string, number>, oid: string): number {
  const size = sizes.get(oid);
  if (size === undefined) throw new Error(`no size of the blob ${oid}`);
  return size;
}

async function describeEntry(
  git: Git,
  repository: string,
  sizes: ReadonlyMap<string, number>,
  entry: TreeDiffEntry,
): Promise<CiFileEntry> {
  const kind = entryKind(entry.oldMode, entry.newMode);
  const large =
    kind === "file" &&
    [entry.oldOid, entry.newOid].some(
      (oid) => oid !== null && sizeOf(sizes, oid) > CI_FILE_LARGE_BYTES,
    );
  const hasSubmodule = [entry.oldMode, entry.newMode].includes(SUBMODULE_MODE);
  const path = showHiddenCharacters(entry.path);
  const before = marked(
    await linkTarget(git, repository, entry.oldOid, entry.oldMode),
  );
  const after = marked(
    await linkTarget(git, repository, entry.newOid, entry.newMode),
  );
  return {
    path: entry.path,
    shownPath: path.text,
    hasHiddenCharacters: path.count + before.count + after.count > 0,
    change: CHANGE_NAMES[entry.status],
    kind,
    modeChange:
      entry.status === "M" && entry.oldMode !== entry.newMode
        ? { before: entry.oldMode, after: entry.newMode }
        : null,
    added: entry.added,
    deleted: entry.deleted,
    binary: kind === "file" && !large ? entry.added === null : null,
    large,
    link:
      kind === "symlink" ? { before: before.text, after: after.text } : null,
    submodule: hasSubmodule
      ? {
          before: sideOid(entry.oldOid, entry.oldMode, SUBMODULE_MODE),
          after: sideOid(entry.newOid, entry.newMode, SUBMODULE_MODE),
        }
      : null,
  };
}

/**
 * 止めた実行の、触れた CI のファイルの一覧を返すユースケースを作る。
 *
 * 止めたコミット(`held_sha`)を1回だけ読み、そのコミットで差分を取り、そのコミットを `head` として返す。
 * 一覧は、複製から、範囲の起点との木の差分で作る(作業のフォルダは使わない)。
 * `CI_FILE_LIST_LIMIT` を超えたら、最初のファイルだけを並べ、残りの数を返す。
 * ファイルの中身は読まない。大きさは、すべての blob を1回でまとめて読み、`CI_FILE_LARGE_BYTES` を超える側があれば大きいとする。
 * バイナリかは、git が行を数えなかったかで決める(目安)。中身に NUL があるかで決めるのは、中身の API である。
 *
 * @param deps 実行の保存先、止めた実行の CI のファイルの差分、複製を読む ports。
 * @returns タスクと実行の ID を受け取り、一覧か理由を返す関数。
 */
export function createListCiFiles(deps: {
  readonly runs: Pick<RunRepository, "findById">;
  readonly heldCiChanges: HeldCiChanges;
  readonly git: Git;
}): ListCiFiles {
  return async (workItemId, runId) => {
    const held = heldRunOf(deps.runs, workItemId, runId);
    if (!held.ok) return held;
    const { run } = held;
    const head = run.heldSha;
    const changes = await deps.heldCiChanges(run, head);
    const shown = changes.slice(0, CI_FILE_LIST_LIMIT);
    const sizes = await deps.git.blobSizes(run.repository, [
      ...new Set(fileOids(shown)),
    ]);
    const files: CiFileEntry[] = [];
    for (const entry of shown) {
      files.push(await describeEntry(deps.git, run.repository, sizes, entry));
    }
    return {
      ok: true,
      value: { head, files, omitted: changes.length - shown.length },
    };
  };
}
