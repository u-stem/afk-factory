import {
  CI_FILE_CONTENT_MAX_BYTES,
  type HeldCiChanges,
  heldRunOf,
} from "@/server/application/held-ci-files";
import type {
  BlobRead,
  GitWorkspace,
} from "@/server/application/ports/git-workspace";
import type { RunRepository } from "@/server/application/ports/run-repository";
import { entryKind } from "@/server/domain/ci-files";
import { showHiddenCharacters } from "@/server/domain/hidden-characters";

/**
 * 1つのファイルの、範囲の起点と止めたコミットの中身。ない側は null。バイナリなら中身を持たない。
 *
 * 描いても見えない文字は、印に替えてある(`showHiddenCharacters`)。`hasHiddenCharacters` は、どちらかの側に、その文字があったか。
 */
type CiFileContent =
  | {
      readonly kind: "text";
      readonly before: string | null;
      readonly after: string | null;
      readonly hasHiddenCharacters: boolean;
    }
  | { readonly kind: "binary" };

export type ReadCiFile = (
  workItemId: string,
  runId: string,
  input: { readonly path: string; readonly head: string },
) => Promise<
  | { readonly ok: true; readonly value: CiFileContent }
  | {
      readonly ok: false;
      readonly reason: "not_found" | "conflict" | "not_listed" | "too_large";
    }
>;

const CONFLICT = { ok: false, reason: "conflict" } as const;
const NOT_LISTED = { ok: false, reason: "not_listed" } as const;
const TOO_LARGE = { ok: false, reason: "too_large" } as const;

function textOf(read: BlobRead | null) {
  return read !== null && read.kind === "text"
    ? showHiddenCharacters(read.text)
    : { text: null, count: 0 };
}

/**
 * 止めた実行の、1つの CI のファイルの、前と後の中身を返すユースケースを作る。
 *
 * 画面が見せたコミット(`head`)が、止めたコミットと違えば `conflict` にする。見ていない変更を読ませないため。
 * パスが CI のファイルの一覧にないか、どちらかの側がファイルでなければ `not_listed` にする。
 * 中身は、複製から blob を直接読む。`.gitattributes` や textconv で、見え方を偽らせないため。
 * 人は、画面で見た変更を許す。見えない文字をそのまま渡すと、隠れたコードに気づけないので、印に替えて返す。
 * バイナリかは、中身に NUL があるかで決める。どちらかが `CI_FILE_CONTENT_MAX_BYTES` を超えれば `too_large` にする。
 *
 * @param deps 実行の保存先、止めた実行の CI のファイルの差分、複製を読む ports。
 * @returns タスクと実行の ID、パスと見せたコミットを受け取り、中身か理由を返す関数。
 */
export function createReadCiFile(deps: {
  readonly runs: Pick<RunRepository, "findById">;
  readonly heldCiChanges: HeldCiChanges;
  readonly git: Pick<GitWorkspace, "readBlob">;
}): ReadCiFile {
  return async (workItemId, runId, input) => {
    const held = heldRunOf(deps.runs, workItemId, runId);
    if (!held.ok) return held;
    const { run } = held;
    if (input.head !== run.heldSha) return CONFLICT;
    const entry = (await deps.heldCiChanges(run, input.head)).find(
      (change) => change.path === input.path,
    );
    if (
      entry === undefined ||
      entryKind(entry.oldMode, entry.newMode) !== "file"
    ) {
      return NOT_LISTED;
    }
    const readSide = async (oid: string | null) =>
      oid === null
        ? null
        : deps.git.readBlob(run.repository, oid, CI_FILE_CONTENT_MAX_BYTES);
    const [before, after] = await Promise.all([
      readSide(entry.oldOid),
      readSide(entry.newOid),
    ]);
    const reads = [before, after];
    if (reads.some((read) => read?.kind === "too_large")) return TOO_LARGE;
    if (reads.some((read) => read?.kind === "binary")) {
      return { ok: true, value: { kind: "binary" } };
    }
    const [shownBefore, shownAfter] = [textOf(before), textOf(after)];
    return {
      ok: true,
      value: {
        kind: "text",
        before: shownBefore.text,
        after: shownAfter.text,
        hasHiddenCharacters: shownBefore.count + shownAfter.count > 0,
      },
    };
  };
}
