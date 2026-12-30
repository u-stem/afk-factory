import {
  changesBaseOf,
  type RunContext,
} from "@/server/application/run-work-item-context";
import { collectSiblingNameUses } from "@/server/application/run-work-item-name-uses";
import { findSplitParentRecords } from "@/server/application/split-parent-records";
import { showHiddenCharacters } from "@/server/domain/hidden-characters";
import type { NameUses } from "@/server/domain/name-uses";
import type { Requirements } from "@/server/domain/requirements";
import {
  type ChildArrival,
  type DesignChild,
  lastToArrive,
  type SplitSibling,
} from "@/server/domain/work-item-split";

/**
 * ほかのサブタスクの変更を、パッチにできなかった理由。
 *
 * - `deleted`: ごみ箱にある
 * - `canceled`: 中止した
 * - `unrecorded`: レビューに着いた記録がない(記録を足す前に進んだサブタスク)
 * - `unreadable`: 差分を読めなかった
 */
export type MissingChangeReason =
  "deleted" | "canceled" | "unrecorded" | "unreadable";

/** ほかのサブタスクの1件の、レビューに渡す変更。`file` は、パッチのファイルの絶対パス。`lines` は、パッチの行数。`hiddenCharacters` は、パッチで印に置き換えた、見えない文字の数。 */
export type SiblingChange = Pick<SplitSibling, "order" | "title"> &
  (
    | {
        readonly file: string;
        readonly lines: number;
        readonly hiddenCharacters: number;
      }
    | { readonly missing: MissingChangeReason }
  );

/** 最後のサブタスクのレビューに渡す、ほかのサブタスクの変更と、親の全体の影響の範囲。 */
export type CombinedChanges = {
  readonly siblings: readonly SiblingChange[];
  /** 親の受け入れ条件のすべてと、受け持つサブタスクの順番。親の記録を読めなければ空。 */
  readonly criteria: readonly {
    readonly text: string;
    readonly order: number;
  }[];
  /** 設計が調べた、親の全体の影響の範囲。読めないか、書いていなければ空。 */
  readonly impact: string;
  /** ほかのサブタスクが変えた名前を、その変更が触れていないファイルで使う場所。 */
  readonly nameUses: NameUses | null;
};

/**
 * 設計で分けたサブタスクが、PR 前のレビューに着いたことを記録し、ほかのサブタスクを読む。
 *
 * レビューの指摘を直した後にも呼び、先頭を書き換える。
 *
 * @param context 検証を通った実行。
 * @param head 検証した先頭のコミット。
 * @returns ほかのサブタスク。分けたサブタスクでなければ空。
 */
export function recordChildArrival(
  context: RunContext,
  head: string,
): readonly SplitSibling[] {
  const { deps, item } = context;
  const range = { baseSha: changesBaseOf(context), headSha: head };
  return deps.splits.recordArrival(item.id, range) ?? [];
}

/**
 * 最後に着いたサブタスクのレビューに渡す、ほかのサブタスクの変更を集める。
 *
 * ほかのサブタスクごとに、変更をパッチのファイルに書く。長い変更も切らない。読む所はレビューに選ばせ、読まなかったサブタスクを報告に書かせる。
 * 読めない変更があっても、レビューは止めない。どのサブタスクの変更がないかを、理由と一緒に伝える。
 *
 * @param context 最後に着いたサブタスクの実行。
 * @param siblings 着いたときに読んだ、ほかのサブタスク(`recordChildArrival`)。
 * @param head レビューする先頭のコミット。
 * @returns 最後に着いたサブタスクでなければ null。分けたサブタスクでない実行も null。
 */
export async function collectCombinedChanges(
  context: RunContext,
  siblings: readonly SplitSibling[],
  head: string,
): Promise<CombinedChanges | null> {
  if (!lastToArrive(siblings)) return null;
  const { deps, item } = context;
  const changes: SiblingChange[] = [];
  const diffs: string[] = [];
  for (const sibling of siblings) {
    const { order, title } = sibling;
    const written = await writeChange(context, sibling);
    if (typeof written === "string") {
      changes.push({ order, title, missing: written });
      continue;
    }
    diffs.push(written.diff);
    changes.push({
      order,
      title,
      file: written.file,
      lines: written.diff.split("\n").length - 1,
      hiddenCharacters: showHiddenCharacters(written.diff).count,
    });
  }
  const parent = findSplitParentRecords(deps, item.id);
  return {
    siblings: changes,
    ...(parent.state === "found"
      ? {
          criteria: sharedCriteria(parent.requirements, parent.children),
          impact: parent.design.details?.impact ?? "",
        }
      : { criteria: [], impact: "" }),
    nameUses: await collectSiblingNameUses(context, diffs, head),
  };
}

// 受け入れ条件は、分ける案の確かめ(`checkSplit`)が、どれも1つのサブタスクに割り振らせている。
function sharedCriteria(
  { acceptanceCriteria }: Pick<Requirements, "acceptanceCriteria">,
  children: readonly DesignChild[],
): CombinedChanges["criteria"] {
  return children.flatMap(({ criteria, order }) =>
    acceptanceCriteria
      .filter((_text, index) => criteria.includes(index + 1))
      .map((text) => ({ text, order })),
  );
}

/**
 * レビューに読ませる、ほかのサブタスクのパッチのファイル。
 *
 * @param combined ほかのサブタスクの変更。最後に着いたサブタスクでなければ null。
 * @returns パッチの絶対パス。渡せる変更がなければ空。
 */
export function patchFilesOf(
  combined: CombinedChanges | null,
): readonly string[] {
  return (combined?.siblings ?? []).flatMap((change) =>
    "file" in change ? [change.file] : [],
  );
}

// ほかのサブタスクの変更を、実行のフォルダのパッチに書く。書けなければ、理由を返す。
async function writeChange(
  { deps, run, stop }: RunContext,
  { order, deleted, status, arrival }: SplitSibling,
): Promise<
  { readonly file: string; readonly diff: string } | MissingChangeReason
> {
  if (deleted) return "deleted";
  if (status === "canceled") return "canceled";
  if (arrival === null) return "unrecorded";
  const file = `${deps.dirs.runs}/${run.id}/sibling-${order}.patch`;
  const diff = await textOf(arrival);
  return diff === undefined ? "unreadable" : { file, diff };

  async function textOf({ baseSha, headSha }: ChildArrival) {
    try {
      const text = await deps.git.writeTextDiff(
        run.repository,
        baseSha,
        headSha,
        file,
      );
      stop.check();
      return text;
    } catch (error) {
      // 止めた後の失敗は、誤りではない。止めることは、そのまま通す。
      stop.check();
      deps.logError(
        `Failed to read the change of child ${order} for run ${run.id}:`,
        error,
      );
      return undefined;
    }
  }
}
