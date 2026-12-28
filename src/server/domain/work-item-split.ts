import type { DesignSectionKind } from "@/server/domain/design-sections";
import type { FlowPattern } from "@/server/domain/flow-pattern";
import type { WorkItemFlow, WorkItemStatus } from "@/server/domain/work-item";

/**
 * 分ける案の1件。承認すると、サブタスクになるもの。
 */
export type DesignChild = {
  /** サブタスクの題。1行。 */
  readonly title: string;
  /** サブタスクの説明。Markdown を使ってよい。 */
  readonly description: string;
  /** サブタスクが受け持つ、人が承認した要件の受け入れ条件の番号。1から数える。1件以上ある。 */
  readonly criteria: readonly number[];
  /** サブタスクの順番。サブタスクの並びの中で、1から n まで1つずつ持つ。 */
  readonly order: number;
  /**
   * サブタスクの着手を止める、前のサブタスク(ブロック元)の順番(`order`)。自分より前のサブタスクだけを指せる。
   *
   * 同じサブタスクを2回書いても、断らない。ブロック元の集まりの意味は変わらないため。
   */
  readonly dependsOn: readonly number[];
  /**
   * サブタスクに当てはまる、設計の節の種類。設計が書いた節だけを指す。サブタスクの実装に、この節だけを全文で渡す。
   *
   * 1つの節が、2つ以上のサブタスクに当てはまってよい。当てはまる節がなければ空。
   * この欄を足す前に保存した案は、持たない。
   */
  readonly sections?: readonly DesignSectionKind[];
};

/**
 * 設計の分ける案。サブタスクの並びと、分けないときの理由を持つ。
 *
 * サブタスクが空なら、分けない案である。
 */
export type DesignSplit = {
  readonly children: readonly DesignChild[];
  /**
   * 分けない理由。1行。分けるときは空でもよく、分けないときは必ずある(`checkSplit`)。
   *
   * サブタスクがあるときに理由が書いてあっても、断らない。サブタスクの受け持ちと順番は、理由で変わらないため。
   * 理由も指紋に入るので、人は、サブタスクと理由の両方を見て承認する。
   */
  readonly noSplitReason: string;
};

/**
 * 分ける案を確かめる文脈。
 */
export type SplitContext = {
  /** 流れの要件の、受け入れ条件の件数。パターンが要件を書かなければ undefined。 */
  readonly criteriaCount: number | undefined;
  /** タスクをサブタスクに分けてよいか(`isSplittable`)。 */
  readonly splittable: boolean;
};

/**
 * 分けるかを考える目安。設計の頼みで、どれか1つに当たるなら、分けることを考えるよう伝える。
 *
 * 守らせる決まりではない。当たるかを、ファクトリーは確かめない。
 *
 * - `lines`: 変える見込みの、本体のコードの行数。テスト、文書、生成したファイルを除く
 *   - 400 にしたのは、後から不具合が見つかった PR の多くが、これ以上だったため。監査は大きい PR に偏るので、確かな境目ではない
 *   - 効いたかは、変更の要約の `productionLines` で確かめる
 * - `criteria`: 受け入れ条件の件数
 * - `layers`: 変える層の数
 */
export const SPLIT_GUIDE = { lines: 400, criteria: 10, layers: 3 } as const;

/**
 * 分ける案を受け取らない理由の一覧。
 *
 * - `no_reason`: サブタスクがないのに、分けない理由が空である
 * - `not_splittable`: 分けられないタスクか段なのに、サブタスクがある
 * - `single_child`: サブタスクが1件だけである。元と同じ範囲のサブタスクが1件できるだけで、分けたことにならない
 * - `blank_child`: 題か説明が空か、受け持つ受け入れ条件のないサブタスクがある
 * - `out_of_range`: 受け入れ条件の範囲の外の番号を持つサブタスクがある
 * - `overlap`: 同じ受け入れ条件を、2回以上受け持つ(2つ以上のサブタスクか、1つのサブタスクの中で)
 * - `gap`: どのサブタスクも受け持たない受け入れ条件がある
 * - `order`: サブタスクの順番が、1から n までの並びになっていない
 * - `forward_dependency`: 自分か、自分より後ろの順番を、ブロック元に選んだサブタスクがある
 */
const SPLIT_PROBLEMS = [
  "no_reason",
  "not_splittable",
  "single_child",
  "blank_child",
  "out_of_range",
  "overlap",
  "gap",
  "order",
  "forward_dependency",
] as const;

/** 分ける案を受け取らない理由。 */
export type SplitProblem = (typeof SPLIT_PROBLEMS)[number];

/**
 * タスクを、設計の分ける案でサブタスクに分けてよいかを答える。
 *
 * 要件を書いた後に設計を書くパターン(`requirements_design_first`)で、実装の流れのタスクだけが分けられる。
 * サブタスクが受け持つ受け入れ条件は、人が承認した要件のものなので、要件のないパターンでは分けない。
 * 設計で分けたサブタスクは、分けない。さらに分けたタスクの実行は、直の親の要件しか読まず、その上の親の守る条件が渡らないためである。
 * 調査、レビュー、初期設定の流れは、結果の文か設定のファイルを書くだけで、分ける実装がない。
 *
 * 種別の一覧でなく流れで分けるのは、新しい流れの種別が、分けてよい側へ黙って入らないためである。
 * 種別でなく流れを受け取るのは、`work-item.ts` を読み込むと、`design.ts` との間で読み込みが輪になるためである。
 *
 * @param pattern 実行の流れのパターン。
 * @param flow タスクの種別の流れ(`flowOf`)。
 * @param splitChild 設計で分けたサブタスクか。
 */
export function isSplittable(
  pattern: FlowPattern,
  flow: WorkItemFlow,
  splitChild: boolean,
): boolean {
  return (
    !splitChild &&
    pattern === "requirements_design_first" &&
    flow === "implementation"
  );
}

/**
 * サブタスクに割り振る、受け入れ条件の件数を答える。
 *
 * 設計の頼みと、分ける案の確かめ(`checkSplit`)が、分けられるかを同じに決めるために、1か所で答える。
 *
 * 受け入れ条件が2件に満たないタスクは、2件以上のサブタスクに割り振れないので、分けられない。
 *
 * @param context 分けてよいかと、受け入れ条件の件数。
 * @returns 件数。2以上である。タスクをサブタスクに分けられなければ undefined。
 */
export function criteriaToShare(context: SplitContext): number | undefined {
  const { splittable, criteriaCount } = context;
  return splittable && criteriaCount !== undefined && criteriaCount >= 2
    ? criteriaCount
    : undefined;
}

// 1から `count` までの整数か。
const inRange = (value: number, count: number): boolean =>
  Number.isInteger(value) && value >= 1 && value <= count;

/**
 * 分ける案の、サブタスクどうしの組み立てを確かめる。長さと件数の上限は見ない(`readDesign` が見る)。
 *
 * サブタスクが空の案は、分けない案なので、分けない理由があるかだけを確かめる。分けられないタスクでも、同じである。
 * 理由が複数あるときは、上の一覧(`SPLIT_PROBLEMS`)の順で、最初のものを返す。
 * ブロック元に選べるのは前のサブタスクだけなので、輪になる案は、`forward_dependency` になる。
 *
 * @param split 1行にそろえた分ける案。
 * @param context 分けてよいかと、受け入れ条件の件数。
 * @returns 受け取らない理由。受け取れるなら undefined。
 */
export function checkSplit(
  split: DesignSplit,
  context: SplitContext,
): SplitProblem | undefined {
  const { children } = split;
  if (children.length === 0) {
    return split.noSplitReason === "" ? "no_reason" : undefined;
  }
  const count = criteriaToShare(context);
  if (count === undefined) return "not_splittable";
  if (children.length === 1) return "single_child";
  if (
    children.some(
      (child) =>
        child.title === "" ||
        child.description === "" ||
        child.criteria.length === 0,
    )
  ) {
    return "blank_child";
  }
  const criteria = children.flatMap((child) => child.criteria);
  if (criteria.some((criterion) => !inRange(criterion, count))) {
    return "out_of_range";
  }
  if (new Set(criteria).size !== criteria.length) return "overlap";
  if (new Set(criteria).size !== count) return "gap";
  const orders = new Set(children.map((child) => child.order));
  if (
    orders.size !== children.length ||
    children.some((child) => !inRange(child.order, children.length))
  ) {
    return "order";
  }
  if (
    children.some((child) =>
      child.dependsOn.some(
        (before) =>
          !Number.isInteger(before) || before < 1 || before >= child.order,
      ),
    )
  ) {
    return "forward_dependency";
  }
  return undefined;
}

/**
 * サブタスクに当てはまる節を、設計の節と合わせられない理由。
 *
 * - `foreign_section`: 設計にない節を、当てはまるとしたサブタスクがある
 * - `unassigned_section`: どのサブタスクにも当てはまらない節がある
 */
export type ChildSectionProblem = "foreign_section" | "unassigned_section";

/**
 * サブタスクに当てはまる節が、設計の節と合うかを確かめる。
 *
 * どの節も、1つ以上のサブタスクに当てはめさせる。当てはめ漏れた節は、どのサブタスクの実装にも全文が渡らないためである。
 *
 * @param split 分ける案。分けない案なら、いつも合う。
 * @param written 設計が書いた節の種類。
 * @returns 合わない理由と、理由に当たる節の種類。合えば undefined。
 */
export function checkChildSections(
  split: DesignSplit,
  written: readonly DesignSectionKind[],
):
  | {
      readonly problem: ChildSectionProblem;
      readonly kinds: readonly DesignSectionKind[];
    }
  | undefined {
  if (split.children.length === 0) return undefined;
  const assigned = new Set(
    split.children.flatMap(({ sections = [] }) => sections),
  );
  const foreign = [...assigned].filter((kind) => !written.includes(kind));
  if (foreign.length > 0) return { problem: "foreign_section", kinds: foreign };
  const left = written.filter((kind) => !assigned.has(kind));
  return left.length > 0
    ? { problem: "unassigned_section", kinds: left }
    : undefined;
}

/**
 * 分けたサブタスクの1件。保存先が持つ、サブタスクと、分ける案の受け持ちを結んだもの。
 */
export type SplitChild = {
  readonly childId: string;
  readonly parentId: string;
  /** サブタスクの順番(`DesignChild` の `order`)。 */
  readonly order: number;
  /** サブタスクの着手を止める、前のサブタスク(ブロック元)の順番。 */
  readonly dependsOn: readonly number[];
  /** サブタスクが受け持つ、要件の受け入れ条件の番号。1から数える。 */
  readonly criteria: readonly number[];
};

/** サブタスクの説明を作る材料。 */
export type ChildDescriptionInput = {
  readonly child: Pick<DesignChild, "description" | "criteria">;
  /** 人が承認した要件の受け入れ条件の本文。1件目が、番号1である。 */
  readonly acceptanceCriteria: readonly string[];
};

/**
 * サブタスクの説明を作る。人が、このサブタスクの仕事として読む文である。
 *
 * 入れるのは、サブタスクの説明と、受け持つ受け入れ条件の本文だけである。親の設計は、どのサブタスクにも同じ文なので入れず、実行のたびに足す(`childBackground`)。
 * 範囲の外の条件の番号は、分ける案の確かめ(`checkSplit`)が断るので、ここでは来ない。来ても、書かずに飛ばす。
 *
 * @param input サブタスクと、承認した要件の受け入れ条件。
 * @returns Markdown の説明。
 */
export function childDescription(input: ChildDescriptionInput): string {
  const { child, acceptanceCriteria } = input;
  const criteria = child.criteria.flatMap((number) => {
    const text = acceptanceCriteria[number - 1];
    return text === undefined ? [] : [`- （${number}）${text}`];
  });
  return [
    child.description,
    "",
    "## 受け持つ受け入れ条件",
    "",
    ...criteria,
    "",
  ].join("\n");
}

/**
 * サブタスクの説明の後ろに足して、エージェントに渡す文を作る。親の設計の要約と方針、順番とブロック元のサブタスク、親の題である。
 *
 * サブタスクは、要件と設計の段を通らずに実装から始まるので、親で承認した設計を渡す。
 * 親の番号は書かない。`#<番号>` を PR の本文に写すと、GitHub が別の Issue か PR へのリンクにするため。
 *
 * @param input サブタスクと、分ける案のサブタスクのすべてと、人が承認した設計と、親の題。親が消えていれば、題は undefined。
 * @returns Markdown の文。
 */
export function childBackground(input: {
  readonly child: Pick<DesignChild, "order" | "dependsOn">;
  readonly children: readonly DesignChild[];
  readonly design: { readonly summary: string; readonly approach: string };
  readonly parentTitle: string | undefined;
}): string {
  const { child, children, design, parentTitle } = input;
  const depends = [...new Set(child.dependsOn)]
    .toSorted((a, b) => a - b)
    .map((order) => {
      const before = children.find((other) => other.order === order);
      return before === undefined
        ? `- ${order}番目`
        : `- ${order}番目: ${before.title}`;
    });
  return [
    "## 親の設計",
    "",
    "- この設計は、親の全体のものである",
    "- このサブタスクで実装するのは、上の受け持つ受け入れ条件の分だけである",
    "- ほかのサブタスクが受け持つ分は、実装しない",
    // 理由: 書かないと、人がサブタスクの説明を直して親と違う形に決めたときに、どちらに従うかを決められないため。
    // 消してよい条件: この行を外したサブタスクの実行が、直した説明に従うことを確かめたとき。
    "- 上の説明と食い違う所は、上の説明に従う",
    "",
    design.summary,
    "",
    design.approach,
    "",
    "## 順番",
    "",
    `- ${children.length}件のうち${child.order}番目である`,
    ...(depends.length === 0
      ? ["- ほかのサブタスクのマージを待たずに着手する"]
      : [
          "- 下に並べた前のサブタスクの PR がマージされてから着手する",
          ...depends,
        ]),
    "",
    ...(parentTitle === undefined ? [] : ["## 親", "", `- ${parentTitle}`, ""]),
  ].join("\n");
}

/** 前のサブタスクが、マージを済ませたとみなす状態。マージ後の CI 待ちか、完了。 */
const MERGED_STATUSES = [
  "merge_checking",
  "done",
] as const satisfies readonly WorkItemStatus[];

/**
 * 分けたサブタスクの1件の、今の状態と、ごみ箱にあるか。
 *
 * ごみ箱のサブタスク(削除の印が付いたサブタスク)は、どこでも、完了していないサブタスクとして数える。
 * 黙って数から外すと、残りのサブタスクだけで親を完了にし、元の Issue を閉じてしまうため。
 * 人が、サブタスクを戻すか、親を中止するかを選ぶ。
 */
export type ChildState = {
  readonly status: WorkItemStatus;
  /** 削除の印が付いているか。 */
  readonly deleted: boolean;
};

// サブタスクの PR がマージされていて、ごみ箱にないか。
const isMerged = (child: ChildState): boolean =>
  !child.deleted && MERGED_STATUSES.some((status) => status === child.status);

// サブタスクが、着手を待っているか。保留も、解けば着手を待つので含める。
const waitsToStart = (child: ChildState): boolean =>
  !child.deleted && (child.status === "todo" || child.status === "on_hold");

// サブタスクが完了していて、ごみ箱にないか。
const finished = (child: ChildState): boolean =>
  child.status === "done" && !child.deleted;

/**
 * ブロック元のサブタスクの PR が、すべてマージされたかを答える。
 *
 * 前のサブタスクのすべてが、マージ後の CI 待ちか完了なら、マージされている。
 * ごみ箱の前のサブタスクは、マージされていないとみなす。30日の間は、人が戻せるため。
 * 兄弟に見つからない前のサブタスクは、完全に消えたサブタスクなので、待たない。
 * 完全に消えるのは、ごみ箱に入れてから30日の間に、人が戻さなかったときである。そのサブタスクの範囲は、捨てたものとして扱う。
 * 待つと、戻せないサブタスクを待ち続けて、後ろのサブタスクが止まったままになる。
 * サブタスクの順番は、分けたときに1から n まで揃うので、兄弟から消えるのは、完全に消したときだけである。
 * ブロック元がなければ、真である。
 *
 * @param child 着手を確かめるサブタスク。
 * @param siblings 同じ親のサブタスクのうち、完全に消していないもののすべてと、その状態と、ごみ箱にあるか。
 */
export function predecessorsMerged(
  child: Pick<SplitChild, "dependsOn">,
  siblings: readonly (Pick<SplitChild, "order"> & ChildState)[],
): boolean {
  return siblings.every(
    (sibling) => !child.dependsOn.includes(sibling.order) || isMerged(sibling),
  );
}

/**
 * 分けたサブタスクを、今、どのサブタスクが止めているかと、どのサブタスクを止めているかを答える。
 *
 * 止まっているのは、着手を待つサブタスク(着手待ちと保留)のうち、前のサブタスクの PR が1つでもマージされていないもの(`predecessorsMerged`)である。
 * `blockedBy` は、このサブタスクが止まっていなければ空である。`blocking` は、このサブタスクの PR がマージされると空になる。
 *
 * @param child 確かめるサブタスク。
 * @param siblings 同じ親のサブタスクのうち、完全に消していないもののすべて。
 * @returns `blockedBy` は、止まっているサブタスクの、前のサブタスクのすべて。もうマージされたものも、`merged` を付けて入れる。`blocking` は、このサブタスクの PR のマージを待って、止まっているサブタスク。
 */
export function siblingBlocksOf<
  T extends Pick<SplitChild, "order" | "dependsOn"> & ChildState,
>(
  child: T,
  siblings: readonly T[],
): {
  readonly blockedBy: readonly (T & { readonly merged: boolean })[];
  readonly blocking: readonly T[];
} {
  const blocked = waitsToStart(child) && !predecessorsMerged(child, siblings);
  return {
    blockedBy: blocked
      ? siblings
          .filter(({ order }) => child.dependsOn.includes(order))
          .map((sibling) => ({ ...sibling, merged: isMerged(sibling) }))
      : [],
    blocking: isMerged(child)
      ? []
      : siblings.filter(
          (sibling) =>
            waitsToStart(sibling) && sibling.dependsOn.includes(child.order),
        ),
  };
}

/**
 * PR 前のレビューに着いたサブタスクの、変更の範囲。
 *
 * レビューの指摘を直したときは、直した後の先頭に書き換える。PR を作った後の直しは、入らない。
 */
export type ChildArrival = {
  /** 変更の起点のコミット。 */
  readonly baseSha: string;
  /** 変更の先頭のコミット。 */
  readonly headSha: string;
};

/** レビューに着いたサブタスクから見た、ほかのサブタスクの1件。 */
export type SplitSibling = Pick<SplitChild, "order"> &
  ChildState & {
    readonly title: string;
    /** 着いていなければ null。この記録を足す前に進んだサブタスクも、null である。 */
    readonly arrival: ChildArrival | null;
  };

/**
 * レビューに着いたサブタスクが、最後のサブタスクかを答える。最後のサブタスクのレビューだけが、ほかのサブタスクの変更を合わせて見る。
 *
 * ほかのサブタスクのどれもが、着いているか、もう着くことがなければ、最後のサブタスクである。
 * 中止のサブタスクとごみ箱のサブタスクを待たないのは、待つと、合わせて見るレビューが来なくなるためである。後で戻したサブタスクは、そのサブタスクが最後のサブタスクになる。
 *
 * @param siblings ほかのサブタスクのすべて。
 */
export function lastToArrive(siblings: readonly SplitSibling[]): boolean {
  return (
    siblings.length > 0 &&
    siblings.every(
      ({ arrival, deleted, status }) =>
        arrival !== null ||
        deleted ||
        status === "canceled" ||
        MERGED_STATUSES.some((merged) => merged === status),
    )
  );
}

/**
 * サブタスクの進み具合。一覧の行と、親の完了の判断に使う。
 *
 * - `done`: 完了のサブタスクの数。ごみ箱のサブタスクは、完了していても数えない
 * - `total`: サブタスクの数。ごみ箱のサブタスクも数える
 * - `stalled`: ごみ箱にない、失敗か中止のサブタスクがあるか。あれば、人に知らせ、自動では親を完了にしない
 * - `trashed`: ごみ箱のサブタスクがあるか。あれば、人に知らせ、自動では親を完了にしない
 */
export type ChildrenProgress = {
  readonly done: number;
  readonly total: number;
  readonly stalled: boolean;
  readonly trashed: boolean;
};

/**
 * サブタスクの状態から、サブタスクの進み具合を数える。
 *
 * @param children サブタスクのすべての、状態と、ごみ箱にあるか。
 */
export function childrenProgressOf(
  children: readonly ChildState[],
): ChildrenProgress {
  return {
    done: children.filter(finished).length,
    total: children.length,
    stalled: children.some(
      (child) =>
        !child.deleted &&
        (child.status === "failed" || child.status === "canceled"),
    ),
    trashed: children.some((child) => child.deleted),
  };
}

/**
 * 親を完了にしてよいかを答える。サブタスクがすべて完了していて、どれもごみ箱にないときだけ、真である。
 *
 * サブタスクが1つもなければ、偽である。中止のサブタスクか、ごみ箱のサブタスクが1つでもあれば、偽である。
 *
 * @param children サブタスクのすべての、状態と、ごみ箱にあるか。
 */
export function allChildrenDone(children: readonly ChildState[]): boolean {
  return children.length > 0 && children.every(finished);
}
