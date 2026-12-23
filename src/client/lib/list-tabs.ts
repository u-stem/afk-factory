import { isOnScreen } from "@/client/lib/arrival-focus";
import type { WorkItemStatus } from "@/shared/api-types";
import {
  type ChildrenProgressText,
  childrenStalled,
} from "@/shared/children-progress-text";
import type { FactoryWait, FindingFixWait } from "@/shared/finding-fix-text";
import type { PostMergeProblemText } from "@/shared/post-merge-text";
import {
  SECTION_ORDER,
  type SectionId,
  sectionOf,
} from "@/shared/work-item-sections";

/**
 * 作業項目の一覧のタブ。次に動くのが誰かで分ける。
 *
 * - `attention`: 次に動くのは人(失敗、確認待ち、一時停止)
 * - `auto`: 次に動くのはファクトリー(進行中、レビュー・修正待ち、マージ後の CI 待ち、子の完了待ち、着手待ち)
 * - `held`: 人が戻すまで、誰も動かない(保留)
 * - `done`: 終わった(完了、中止)
 *
 * 値は、そのままパスの末尾になる。
 */
export const LIST_TABS = ["attention", "auto", "held", "done"] as const;

/** 作業項目の一覧のタブ。 */
export type ListTab = (typeof LIST_TABS)[number];

/** 状態ごとの区切りに分けて並べるタブ。終わった項目のタブ(`done`)は、区切らずに1本に並べる。 */
export type SectionTab = Exclude<ListTab, "done">;

/** タブの名前。 */
export const LIST_TAB_LABELS = {
  attention: "要対応",
  auto: "自動",
  held: "保留",
  done: "終了",
} as const satisfies Record<ListTab, string>;

// 状態から、その項目が並ぶタブへの対応。タブと状態の対応は、ここだけが持つ。
const TAB_OF_STATUS = {
  awaiting_input: "attention",
  failed: "attention",
  in_review: "attention",
  reported: "attention",
  paused: "attention",
  running: "auto",
  // マージ後の CI 待ちは、ファクトリーが結果を待つので自動に並ぶ。CI が失敗したか終わらないときは、人が決めるので要対応に並ぶ(`tabOfItem`)。
  merge_checking: "auto",
  // 子の完了待ちは、ファクトリーが子を進めるので自動に並ぶ。失敗か中止の子か、ごみ箱の子があるときは、人が決めるので要対応に並ぶ(`tabOfItem`)。
  awaiting_children: "auto",
  todo: "auto",
  on_hold: "held",
  done: "done",
  canceled: "done",
} as const satisfies Record<WorkItemStatus, ListTab>;

// 状態でない区切りも引ける、タブへの対応。どちらの区切りも、ファクトリーが進めるので自動に並ぶ。
const TAB_OF_SECTION = {
  ...TAB_OF_STATUS,
  review_waiting: "auto",
  scheduled: "auto",
} as const satisfies Record<WorkItemStatus | SectionId, ListTab>;

/**
 * 項目が並ぶタブを決める材料。
 *
 * どの欄も省けない。渡し忘れると、一覧と違うタブに決まるので、型の検査で落とすため。
 */
export type TabItem = {
  readonly status: WorkItemStatus;
  /** マージのコミットの CI を待つ項目の、人に知らせる問題(CI の失敗か、終わらないこと)。ないときと、待つ項目でないときは null。 */
  readonly postMergeProblem: PostMergeProblemText | null;
  /** 確認待ちのレビューの項目が、指摘の修正かその後の再レビューを待っているときの、待っているもの。 */
  readonly findingFixWait: FindingFixWait | null;
  /** PR の確認待ちの項目が、ファクトリーが進めるのを待っているときの、待っているものとレビューの番号。人の出番なら null。 */
  readonly factoryWait: FactoryWait | null;
  /** 子の完了待ちの親の、子の進み具合。子に分けていない項目では null。 */
  readonly childrenProgress: ChildrenProgressText | null;
};

/**
 * 項目が並ぶタブを決める。人の出番かどうかで決まる、一覧のタブの唯一の決め方である。
 *
 * 確認待ちのレビューの項目が、指摘の修正かその後の再レビューを待っている間は、人の出番ではないので、自動に並べる(`sectionOf` の `review_waiting`)。
 * PR の確認待ちの項目が、レビューか修正依頼をファクトリーが進めるのを待っている間も、同じである。
 * マージ後の CI 待ちの項目は、CI の失敗か、終わらないことを人に知らせるとき(`postMergeProblem`)だけ、要対応に並べる。
 * 子の完了待ちの親は、失敗か中止の子か、ごみ箱の子があるとき(`childrenStalled`)だけ、要対応に並べる。
 *
 * @param item 項目の状態と、指摘の修正か、ファクトリーが PR を進めるのを待っているかと、マージの後の問題と、子の進み具合。
 */
export function tabOfItem(item: TabItem): ListTab {
  if (item.status === "merge_checking" && item.postMergeProblem !== null) {
    return "attention";
  }
  if (childrenStalled(item)) return "attention";
  return sectionOf(item) === "review_waiting"
    ? TAB_OF_SECTION.review_waiting
    : TAB_OF_STATUS[item.status];
}

// 自動のタブの区切りのうち、人に知らせる問題がある項目だけが、要対応のタブにも並ぶもの。
const ATTENTION_TOO: readonly SectionId[] = [
  "merge_checking",
  "awaiting_children",
];

/**
 * タブに並べる区切りを、上から並べた順で返す。
 *
 * 順は `SECTION_ORDER` のまま、そのタブの区切りだけを取り出す。終わった項目のタブは区切らないので、空になる。
 * マージ後の CI 待ちと子の完了待ちの区切りは、自動と要対応の両方に出る。要対応には、人に知らせる問題がある項目だけが入る(`tabOfItem`)。
 *
 * @param tab タブ。
 */
export function sectionsOfTab(tab: ListTab): readonly SectionId[] {
  return SECTION_ORDER.filter(
    (id) =>
      TAB_OF_SECTION[id] === tab ||
      (ATTENTION_TOO.includes(id) && tab === "attention"),
  );
}

/** 区切るタブごとの、項目の数。 */
export type TabCounts = Readonly<Record<SectionTab, number>>;

/**
 * 区切るタブごとに、項目の数を数える。終わった項目は数えない。
 *
 * @param items 一覧の項目。
 * @param productId 数えるプロダクトの ID(効いているプロダクトで比べる)。undefined なら絞らない。
 */
export function tabCounts(
  items: readonly (TabItem & { readonly productId: string | null })[],
  productId: string | undefined,
): TabCounts {
  const counts = { attention: 0, auto: 0, held: 0 };
  for (const item of items) {
    if (productId !== undefined && item.productId !== productId) continue;
    const tab = tabOfItem(item);
    if (tab !== "done") counts[tab] += 1;
  }
  return counts;
}

/**
 * `/` と `/products/:id` を開いたときに、開くタブを決める。
 *
 * 人の出番があれば要対応を、なければ自動を開く。出番がないときは、ファクトリーの進み具合を見せるため。
 *
 * @param counts 区切るタブごとの、項目の数。
 */
export function defaultTab(counts: TabCounts): "attention" | "auto" {
  return counts.attention > 0 ? "attention" : "auto";
}

/**
 * 区切りの見出しを出すかを決める。タブに、項目のある区切りが2つ以上あるときだけ出す。
 *
 * 1つしかないときは、タブの名前が状態を言うので、見出しは足さない。
 * 予約だけは、1つでも出す。見出しがないと、上から順に始まる着手待ちの並びに見えるため。
 *
 * @param sections タブにある、項目のある区切り。
 */
export function showsSectionHeadings(sections: readonly SectionId[]): boolean {
  return sections.length >= 2 || sections.includes("scheduled");
}

/**
 * タブの名前の後ろに添える数を決める。
 *
 * 添えるのは、区切るタブで、0件のときも添える。数が 0 と 1 の間で変わるたびに、右のタブが動かないようにするため。
 * 終わったタブには添えない。
 *
 * @param tab タブ。
 * @param counts 区切るタブごとの、項目の数。
 * @returns 添える数。添えないときは undefined。
 */
export function tabCountOf(
  tab: ListTab,
  counts: TabCounts,
): number | undefined {
  return tab === "done" ? undefined : counts[tab];
}

/**
 * 親(一覧の枠)の読み込みの結果から、タブを決める前の根で、移るタブを決める。
 *
 * 読み込みに成功したときだけ決める。失敗したときに移ると、枠のエラーの表示を、自動のタブが隠してしまい、読み直しても移った先に残るため。
 *
 * @param parent 親の読み込み。`status` は、ルーターが付ける状態。成功したときだけ `loaderData` を持つ。
 * @param productId 数えるプロダクトの ID。全体の一覧なら undefined。
 * @returns 移るタブ。移らないとき(読み込みが成功していないとき)は undefined。
 */
export function bareRedirectTab(
  parent: {
    readonly status: string;
    readonly loaderData?:
      | {
          readonly items: readonly (TabItem & {
            readonly productId: string | null;
          })[];
        }
      | undefined;
  },
  productId: string | undefined,
): "attention" | "auto" | undefined {
  if (parent.status !== "success" || parent.loaderData === undefined) {
    return undefined;
  }
  return defaultTab(tabCounts(parent.loaderData.items, productId));
}

/**
 * 一覧へ移るリンクを押したとき、動かさないかを決める。
 *
 * 動かさないのは、開いている画面(解決済み)も、移る先として待っている画面も、そのリンクの一覧のタブのときだけ。
 * 別の画面へ移るのを待っているときは、動かすと、その移動が済んでしまうため。
 *
 * @param resolvedPath 開いている画面のパス。読み込みが済んでいなければ undefined。
 * @param targetPath 今の移る先のパス。移っていなければ、開いている画面と同じ。
 * @param base 一覧の根のパス。全体の一覧は空、プロダクトのページは `/products/<ID>`。
 */
export function staysOnList(
  resolvedPath: string | undefined,
  targetPath: string,
  base: string,
): boolean {
  return (
    resolvedPath !== undefined &&
    isListViewPath(resolvedPath, base) &&
    isListViewPath(targetPath, base)
  );
}

/**
 * タブのパスを作る。
 *
 * @param tab タブ。
 * @param base 一覧の根のパス。全体の一覧は空、プロダクトのページは `/products/<ID>`。
 */
export function tabPath(tab: ListTab, base = ""): string {
  return `${base}/${tab}`;
}

/**
 * 項目が並ぶタブのパスを作る。詳細の「戻る」の、上の階層に使う。
 *
 * @param item 項目が並ぶタブを決める材料。`tabOfItem` と同じ。
 * @param base 一覧の根のパス。全体の一覧は空、プロダクトのページは `/products/<ID>`。
 */
export function listPathOfItem(item: TabItem, base = ""): string {
  return tabPath(tabOfItem(item), base);
}

/**
 * パスが、一覧のどれかのタブ(か、タブを決める前の根)かを決める。末尾の `/` は除いて比べる。
 *
 * 4つのタブは同じ画面なので、どのタブでも true になる。
 *
 * @param pathname 比べるパス。
 * @param base 一覧の根のパス。全体の一覧は空、プロダクトのページは `/products/<ID>`。
 */
export function isListViewPath(pathname: string, base: string): boolean {
  return (
    isOnScreen(pathname, base === "" ? "/" : base) ||
    LIST_TABS.some((tab) => isOnScreen(pathname, tabPath(tab, base)))
  );
}

// 全体の一覧と、どれかのプロダクトのページの、根とタブのパス。
const LIST_PATH = new RegExp(
  `^(?:/products/[^/]+)?(?:/(?:${LIST_TABS.join("|")}))?/?$`,
);

const TAB_PATH = new RegExp(
  `^(?:/products/([^/]+))?/(${LIST_TABS.join("|")})/?$`,
);

/**
 * 開いているパスから、どの一覧のどのタブかを読む。
 *
 * タブを決める前の根(`/` と `/products/<ID>`)は、開いたままにならない(タブへ置き換える)ので、読まない。
 *
 * @param pathname 開いているパス。問い合わせとハッシュは含めない。末尾の `/` は問わない。
 * @returns プロダクトの ID(全体の一覧なら undefined)とタブ。タブのパスでなければ undefined。
 */
export function parseListPath(
  pathname: string,
):
  | { readonly productId: string | undefined; readonly tab: ListTab }
  | undefined {
  const match = TAB_PATH.exec(pathname);
  const tab = LIST_TABS.find((candidate) => candidate === match?.[2]);
  return match === null || tab === undefined
    ? undefined
    : { productId: match[1], tab };
}

/**
 * パスが、全体かどれかのプロダクトの、一覧のパス(根とタブ)かを決める。末尾の `/` は問わない。
 *
 * @param pathname 比べるパス。問い合わせとハッシュは含めない。
 */
export function isListPath(pathname: string): boolean {
  return LIST_PATH.test(pathname);
}
