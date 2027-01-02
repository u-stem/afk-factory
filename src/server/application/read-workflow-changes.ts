import { heldRunOf } from "@/server/application/held-ci-files";
import type {
  CiFileEntry,
  ListCiFiles,
} from "@/server/application/list-ci-files";
import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import type { RunRepository } from "@/server/application/ports/run-repository";
import { type DiffHunk, diffHunks } from "@/server/domain/diff-hunks";
import { showHiddenCharacters } from "@/server/domain/hidden-characters";

/**
 * ファイルの差分を返さないわけ。
 *
 * `binary` は、git が行を数えない。`too_large` は、どちらかの側が `CI_FILE_LARGE_BYTES` を超えるか、差分の合計が上限(`WORKFLOW_DIFF_MAX_CHARS`、`WORKFLOW_DIFF_MAX_BYTES`)を超える。
 * `symlink` は、差分にはリンク先のパスしか出ず、CI が読む中身が、一覧にないファイルのことがある。
 * `submodule` は、中身がこのリポジトリにない。`unreadable` は、名前か中身が UTF-8 でないか、差分の行の数が、一覧の数と合わない。
 */
export const WORKFLOW_UNREAD_REASONS = [
  "binary",
  "too_large",
  "symlink",
  "submodule",
  "unreadable",
] as const;

/** `WORKFLOW_UNREAD_REASONS` の1つ。 */
type WorkflowUnreadReason = (typeof WORKFLOW_UNREAD_REASONS)[number];

/**
 * 返す差分の、全ファイルの文字数の合計の上限。
 *
 * Claude Code は、5万文字を超える MCP の結果をファイルに書き出し、エージェントには場所だけを渡す。
 * 読み飛ばしたまま承認させないよう、ほかの欄を足しても、ふつうは1回の結果に収まる大きさにする。
 */
export const WORKFLOW_DIFF_MAX_CHARS = 40_000;

/**
 * git から読む差分の大きさの上限(バイト)。
 *
 * `WORKFLOW_DIFF_MAX_CHARS` に収まる差分は、1文字3バイトまでと、ファイルごとの見出しなので、ふつうは超えない。
 * 大きいファイルを並べた変更で、メモリと、行に分ける時間が膨らむのを防ぐ。
 */
export const WORKFLOW_DIFF_MAX_BYTES = 1024 * 1024;

/** 読んで判断する、CI のファイルの1つ。`diff` は、印を付けたファイルの全体で、読めないときは null。 */
export type WorkflowFile = Pick<
  CiFileEntry,
  "path" | "change" | "kind" | "modeChange" | "added" | "deleted"
> & {
  readonly diff: string | null;
  /** `path` と `diff` の、描いても見えない文字の数。その文字は、印に置き換えてある。 */
  readonly hiddenCharacters: number;
  readonly unread: WorkflowUnreadReason | null;
};

/** 止めた実行の、CI のファイルの変更。`head` は止めたコミット、`omitted` は一覧に並べなかったファイルの数。 */
type WorkflowChanges = {
  readonly head: string;
  readonly files: readonly WorkflowFile[];
  readonly omitted: number;
};

export type ReadWorkflowChanges = (
  workItemId: string,
  runId: string,
) => Promise<
  | { readonly ok: true; readonly value: WorkflowChanges }
  | { readonly ok: false; readonly reason: "not_found" | "conflict" }
>;

const CONFLICT = { ok: false, reason: "conflict" } as const;

// UTF-8 でないバイトは、読むときに、この文字になる。元のバイトが分からないので、名前か中身にあれば、読めないものとして扱う。
const NOT_UTF8 = "\ufffd";

// git に頼む前に分かる、差分を返さないわけ。
function unreadByList(file: CiFileEntry): WorkflowUnreadReason | null {
  if (file.kind !== "file") return file.kind;
  // UTF-8 でない名前は、本物の U+FFFD を持つ名前と重なり、ほかのファイルの中身を見せてしまう。
  if (file.path.includes(NOT_UTF8)) return "unreadable";
  if (file.large) return "too_large";
  return file.added === null || file.deleted === null ? "binary" : null;
}

// パスごとの、差分の行。ファイルの全体を文脈にするので、1つのパスの節は1つである。
function linesByPath(
  hunks: readonly DiffHunk[],
): ReadonlyMap<string | null, readonly string[]> {
  return new Map(
    hunks.map(({ newPath, oldPath, lines }) => [newPath ?? oldPath, lines]),
  );
}

// 足した行と消した行の数が、一覧の数と同じか。違えば、差分を取り違えている。
function agrees(file: CiFileEntry, lines: readonly string[]): boolean {
  const count = (mark: string) =>
    lines.filter((line) => line.startsWith(mark)).length;
  return count("+") === file.added && count("-") === file.deleted;
}

function describeFile(
  file: CiFileEntry,
  diff: string | null,
  hiddenInDiff: number,
  unread: WorkflowUnreadReason | null,
): WorkflowFile {
  const path = showHiddenCharacters(file.path);
  return {
    path: path.text,
    change: file.change,
    kind: file.kind,
    modeChange: file.modeChange,
    added: file.added,
    deleted: file.deleted,
    diff,
    hiddenCharacters: path.count + hiddenInDiff,
    unread,
  };
}

// `diff` は git の差分で、上限を超えて読めなければ undefined。
function describeFiles(
  files: readonly CiFileEntry[],
  diff: string | undefined,
): readonly WorkflowFile[] {
  const lines = linesByPath(diffHunks(diff ?? ""));
  let total = 0;
  return files.map((file) => {
    const skipped =
      unreadByList(file) ?? (diff === undefined ? "too_large" : null);
    if (skipped !== null) return describeFile(file, null, 0, skipped);
    const own = lines.get(file.path) ?? [];
    if (!agrees(file, own) || own.some((line) => line.includes(NOT_UTF8))) {
      return describeFile(file, null, 0, "unreadable");
    }
    // 行の終わりを、最後の行にも付ける。CRLF のファイルの、行末の CR を、隠れた文字に数えないため。
    const shown = showHiddenCharacters(own.map((line) => `${line}\n`).join(""));
    if (total + shown.text.length > WORKFLOW_DIFF_MAX_CHARS) {
      return describeFile(file, null, 0, "too_large");
    }
    total += shown.text.length;
    return describeFile(file, shown.text, shown.count, null);
  });
}

/**
 * CI のファイルの変更で止めた実行の、変更を読むユースケースを作る。MCP の入口だけが使う。
 *
 * 並べるファイルと、その数の上限は、画面の一覧(`ListCiFiles`)と同じである。
 * 差分は、変わった行のまわりのジョブ、権限、秘密が読めるように、ファイルの全体にする。
 * 描いても見えない文字は、除かずに印に置き換える。コードの中では、それ自体が、許さないわけになるため。
 * 一覧を作ってから差分を取るまでに、止めたコミットが変われば `conflict` にする。
 *
 * @param deps CI のファイルの一覧、実行の保存先、複製を読む ports。
 * @returns タスクと実行の ID を受け取り、変更か理由を返す関数。
 */
export function createReadWorkflowChanges(deps: {
  readonly list: ListCiFiles;
  readonly runs: Pick<RunRepository, "findById">;
  readonly git: Pick<GitWorkspace, "fullContextDiff">;
}): ReadWorkflowChanges {
  return async (workItemId, runId) => {
    const listed = await deps.list(workItemId, runId);
    if (!listed.ok) return listed;
    const held = heldRunOf(deps.runs, workItemId, runId);
    if (!held.ok) return held;
    const { head, files, omitted } = listed.value;
    if (held.run.heldSha !== head) return CONFLICT;
    const diff = await deps.git.fullContextDiff(
      held.run.repository,
      held.run.base,
      head,
      files
        .filter((file) => unreadByList(file) === null)
        .map(({ path }) => path),
      WORKFLOW_DIFF_MAX_BYTES,
    );
    return {
      ok: true,
      value: {
        head,
        files: describeFiles(files, diff),
        omitted,
      },
    };
  };
}
