import type { DesignSectionKind } from "@/server/domain/design-sections";
import type { FlowPattern } from "@/server/domain/flow-pattern";
import type { WorkItemFlow, WorkItemStatus } from "@/server/domain/work-item";

/**
 * 分ける案の子の1件。設計が、作業項目を子に分けるときの、子の作業項目になるもの。
 */
export type DesignChild = {
  /** 子の題。1行。 */
  readonly title: string;
  /** 子の説明。Markdown を使ってよい。 */
  readonly description: string;
  /** 子が受け持つ、人が承認した要件の受け入れ条件の番号。1から数える。1件以上ある。 */
  readonly criteria: readonly number[];
  /** 子の順番。子の並びの中で、1から n まで1つずつ持つ。 */
  readonly order: number;
  /**
   * 子が頼る、前の子の順番(`order`)。自分より前の子だけを指せる。
   *
   * 同じ子を2回書いても、断らない。頼る先の集まりの意味は変わらないため。
   */
  readonly dependsOn: readonly number[];
  /**
   * 子に当てはまる、設計の節の種類。設計が書いた節だけを指す。子の実装に、この節だけを全文で渡す。
   *
   * 1つの節が、2つ以上の子に当てはまってよい。当てはまる節がなければ空。
   * この欄を足す前に保存した案は、持たない。
   */
  readonly sections?: readonly DesignSectionKind[];
};

/**
 * 設計の分ける案。子の並びと、分けないときの理由を持つ。
 *
 * 子が空なら、分けない案である。
 */
export type DesignSplit = {
  readonly children: readonly DesignChild[];
  /**
   * 分けない理由。1行。分けるときは空でもよく、分けないときは必ずある(`checkSplit`)。
   *
   * 子があるときに理由が書いてあっても、断らない。子の受け持ちと順番は、理由で変わらないため。
   * 理由も指紋に入るので、人は、子と理由の両方を見て承認する。
   */
  readonly noSplitReason: string;
};

/**
 * 分ける案を確かめる文脈。
 */
export type SplitContext = {
  /** 流れの要件の、受け入れ条件の件数。パターンが要件を書かなければ undefined。 */
  readonly criteriaCount: number | undefined;
  /** 項目を子に分けてよいか(`isSplittable`)。 */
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
 * - `no_reason`: 子がないのに、分けない理由が空である
 * - `not_splittable`: 分けられない項目か段なのに、子がある
 * - `single_child`: 子が1件だけである。元と同じ範囲の子が1件できるだけで、分けたことにならない
 * - `blank_child`: 題か説明が空か、受け持つ受け入れ条件のない子がある
 * - `out_of_range`: 受け入れ条件の範囲の外の番号を持つ子がある
 * - `overlap`: 同じ受け入れ条件を、2回以上受け持つ(2つ以上の子か、1つの子の中で)
 * - `gap`: どの子も受け持たない受け入れ条件がある
 * - `order`: 子の順番が、1から n までの並びになっていない
 * - `forward_dependency`: 自分か、自分より後ろの順番に頼る子がある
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
 * 項目を、設計の分ける案で子に分けてよいかを答える。
 *
 * 要件を書いた後に設計を書くパターン(`requirements_design_first`)で、実装の流れの項目だけが分けられる。
 * 子が受け持つ受け入れ条件は、人が承認した要件のものなので、要件のないパターンでは分けない。
 * 設計で分けた子は、分けない。孫の実行は、直の親の要件しか読まず、上の親の守る条件が渡らないためである。
 * 調査、レビュー、初期設定の流れは、結果の文か設定のファイルを書くだけで、分ける実装がない。
 *
 * 種別の一覧でなく流れで分けるのは、新しい流れの種別が、分けてよい側へ黙って入らないためである。
 * 種別でなく流れを受け取るのは、`work-item.ts` を読み込むと、`design.ts` との間で読み込みが輪になるためである。
 *
 * @param pattern 実行の流れのパターン。
 * @param flow 項目の種別の流れ(`flowOf`)。
 * @param splitChild 設計で分けた子か。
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
 * 子に割り振る、受け入れ条件の件数を答える。
 *
 * 設計の頼みと、分ける案の確かめ(`checkSplit`)が、分けられるかを同じに決めるために、1か所で答える。
 *
 * 受け入れ条件が2件に満たない項目は、2件以上の子に割り振れないので、分けられない。
 *
 * @param context 分けてよいかと、受け入れ条件の件数。
 * @returns 件数。2以上である。項目を子に分けられなければ undefined。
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
 * 分ける案の、子どうしの組み立てを確かめる。長さと件数の上限は見ない(`readDesign` が見る)。
 *
 * 子が空の案は、分けない案なので、分けない理由があるかだけを確かめる。分けられない項目でも、同じである。
 * 理由が複数あるときは、上の一覧(`SPLIT_PROBLEMS`)の順で、最初のものを返す。
 * 頼る先が前の子だけなので、頼り方が輪になる案は、`forward_dependency` になる。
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
 * 子に当てはまる節を、設計の節と合わせられない理由。
 *
 * - `foreign_section`: 設計にない節を、当てはまるとした子がある
 * - `unassigned_section`: どの子にも当てはまらない節がある
 */
export type ChildSectionProblem = "foreign_section" | "unassigned_section";

/**
 * 子に当てはまる節が、設計の節と合うかを確かめる。
 *
 * どの節も、1つ以上の子に当てはめさせる。当てはめ漏れた節は、どの子の実装にも全文が渡らないためである。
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
 * 分けた子の1件。保存先が持つ、子の作業項目と、分ける案の受け持ちを結んだもの。
 */
export type SplitChild = {
  readonly childId: string;
  readonly parentId: string;
  /** 子の順番(`DesignChild` の `order`)。 */
  readonly order: number;
  /** 子が頼る、前の子の順番。 */
  readonly dependsOn: readonly number[];
  /** 子が受け持つ、要件の受け入れ条件の番号。1から数える。 */
  readonly criteria: readonly number[];
};

/** 子の説明を作る材料。 */
export type ChildDescriptionInput = {
  readonly child: DesignChild;
  /** 分ける案の子のすべて。頼る子の題を書くのに使う。 */
  readonly children: readonly DesignChild[];
  /** 人が承認した要件の受け入れ条件の本文。1件目が、番号1である。 */
  readonly acceptanceCriteria: readonly string[];
  /** 人が承認した設計の要約と方針。 */
  readonly design: { readonly summary: string; readonly approach: string };
  /**
   * 親の作業項目の題。
   *
   * 番号は持たない。説明は実装のエージェントに渡り、`#<番号>` を PR の本文に写すと、GitHub が別の Issue か PR へのリンクにするため。
   */
  readonly parent: { readonly title: string };
};

/**
 * 子の作業項目の説明を作る。
 *
 * 子は、要件と設計の段を通らずに実装から始まるので、親で承認した要件と設計のうち、子が受け持つ分を説明に入れる。
 * 入れるのは、子の説明、受け持つ受け入れ条件の本文、設計の要約と方針、順番と頼る子、親への参照である。
 * 範囲の外の条件の番号は、分ける案の確かめ(`checkSplit`)が断るので、ここでは来ない。来ても、書かずに飛ばす。
 *
 * @param input 子と、分ける案の子のすべてと、承認した要件と設計と、親。
 * @returns Markdown の説明。
 */
export function childDescription(input: ChildDescriptionInput): string {
  const { child, children, acceptanceCriteria, design, parent } = input;
  const criteria = child.criteria.flatMap((number) => {
    const text = acceptanceCriteria[number - 1];
    return text === undefined ? [] : [`- （${number}）${text}`];
  });
  const depends = [...new Set(child.dependsOn)]
    .toSorted((a, b) => a - b)
    .map((order) => {
      const before = children.find((other) => other.order === order);
      return before === undefined
        ? `- ${order}番目`
        : `- ${order}番目: ${before.title}`;
    });
  return [
    child.description,
    "",
    "## 受け持つ受け入れ条件",
    "",
    ...criteria,
    "",
    "## 親の設計",
    "",
    "- この設計は、親の全体のものである",
    "- この子で実装するのは、上の受け持つ受け入れ条件の分だけである",
    "- ほかの子が受け持つ分は、実装しない",
    "",
    design.summary,
    "",
    design.approach,
    "",
    "## 順番",
    "",
    `- ${children.length}件のうち${child.order}番目である`,
    ...(depends.length === 0
      ? ["- 頼る子はない"]
      : ["- 下に並べた前の子の PR がマージされてから着手する", ...depends]),
    "",
    "## 親",
    "",
    `- ${parent.title}`,
    "",
  ].join("\n");
}

/** 前の子が、マージを済ませたとみなす状態。マージ後の CI 待ちか、完了。 */
const MERGED_STATUSES = [
  "merge_checking",
  "done",
] as const satisfies readonly WorkItemStatus[];

/**
 * 分けた子の1件の、今の状態と、ごみ箱にあるか。
 *
 * ごみ箱の子(削除の印が付いた子)は、どこでも、完了していない子として数える。
 * 黙って数から外すと、残りの子だけで親を完了にし、元の Issue を閉じてしまうため。
 * 人が、子を戻すか、親を中止するかを選ぶ。
 */
export type ChildState = {
  readonly status: WorkItemStatus;
  /** 削除の印が付いているか。 */
  readonly deleted: boolean;
};

// 子が完了していて、ごみ箱にないか。
const finished = (child: ChildState): boolean =>
  child.status === "done" && !child.deleted;

/**
 * 子が頼る前の子の PR が、すべてマージされたかを答える。
 *
 * 前の子のすべてが、マージ後の CI 待ちか完了なら、マージされている。
 * ごみ箱の前の子は、マージされていないとみなす。30日の間は、人が戻せるため。
 * 兄弟に見つからない前の子は、完全に消えた子なので、待たない。
 * 完全に消えるのは、ごみ箱に入れてから30日の間に、人が戻さなかったときである。その子の範囲は、捨てたものとして扱う。
 * 待つと、戻せない子を待ち続けて、後ろの子が止まったままになる。
 * 子の順番は、分けたときに1から n まで揃うので、兄弟から消えるのは、完全に消したときだけである。
 * 頼る子がなければ、真である。
 *
 * @param child 着手を確かめる子。
 * @param siblings 同じ親の子のうち、完全に消していないもののすべてと、その状態と、ごみ箱にあるか。
 */
export function predecessorsMerged(
  child: Pick<SplitChild, "dependsOn">,
  siblings: readonly (Pick<SplitChild, "order"> & ChildState)[],
): boolean {
  return child.dependsOn.every((order) => {
    const sibling = siblings.find((other) => other.order === order);
    if (sibling === undefined) return true;
    return (
      !sibling.deleted &&
      MERGED_STATUSES.some((status) => status === sibling.status)
    );
  });
}

/**
 * PR 前のレビューに着いた子の、変更の範囲。
 *
 * レビューの指摘を直したときは、直した後の先頭に書き換える。PR を作った後の直しは、入らない。
 */
export type ChildArrival = {
  /** 変更の起点のコミット。 */
  readonly baseSha: string;
  /** 変更の先頭のコミット。 */
  readonly headSha: string;
};

/** レビューに着いた子から見た、ほかの子の1件。 */
export type SplitSibling = Pick<SplitChild, "order"> &
  ChildState & {
    readonly title: string;
    /** 着いていなければ null。この記録を足す前に進んだ子も、null である。 */
    readonly arrival: ChildArrival | null;
  };

/**
 * レビューに着いた子が、最後の子かを答える。最後の子のレビューだけが、ほかの子の変更を合わせて見る。
 *
 * ほかの子のどれもが、着いているか、もう着くことがなければ、最後の子である。
 * 中止の子とごみ箱の子を待たないのは、待つと、合わせて見るレビューが来なくなるためである。後で戻した子は、その子が最後の子になる。
 *
 * @param siblings ほかの子のすべて。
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
 * 子の進み具合。一覧の行と、親の完了の判断に使う。
 *
 * - `done`: 完了の子の数。ごみ箱の子は、完了していても数えない
 * - `total`: 子の数。ごみ箱の子も数える
 * - `stalled`: ごみ箱にない、失敗か中止の子があるか。あれば、人に知らせ、自動では親を完了にしない
 * - `trashed`: ごみ箱の子があるか。あれば、人に知らせ、自動では親を完了にしない
 */
export type ChildrenProgress = {
  readonly done: number;
  readonly total: number;
  readonly stalled: boolean;
  readonly trashed: boolean;
};

/**
 * 子の状態から、子の進み具合を数える。
 *
 * @param children 子のすべての、状態と、ごみ箱にあるか。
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
 * 親を完了にしてよいかを答える。子がすべて完了していて、どれもごみ箱にないときだけ、真である。
 *
 * 子が1つもなければ、偽である。中止の子か、ごみ箱の子が1つでもあれば、偽である。
 *
 * @param children 子のすべての、状態と、ごみ箱にあるか。
 */
export function allChildrenDone(children: readonly ChildState[]): boolean {
  return children.length > 0 && children.every(finished);
}
