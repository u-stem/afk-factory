import type {
  SplitChildLink,
  WorkItemSplitRepository,
} from "@/server/application/ports/work-item-split-repository";
import { siblingBlocksOf } from "@/server/domain/work-item-split";

/** 分けたサブタスクの、親の ID と順番と、今止めているタスクと、今止めている相手(`siblingBlocksOf`)。 */
type SiblingBlocks = {
  readonly parentId: string;
  readonly order: number;
} & ReturnType<typeof siblingBlocksOf<SplitChildLink>>;

/**
 * 分けたサブタスクを、今どのタスクが止めているかと、どのタスクを止めているかを、タスクへのリンクで読む。
 *
 * 一覧の行と詳細が、同じ答えを出すために、1か所で読む。着手の判断(`predecessorsMerged`)と同じ決めである。
 *
 * @param splits 分割の保存先。
 * @param id タスクの ID。
 * @returns 分けたサブタスクでなければ undefined。
 */
export function readSiblingBlocks(
  splits: Pick<WorkItemSplitRepository, "findParentOf" | "listChildLinks">,
  id: string,
): SiblingBlocks | undefined {
  const parentId = splits.findParentOf(id);
  if (parentId === undefined) return undefined;
  const children = splits.listChildLinks(parentId);
  const own = children.find((child) => child.id === id);
  return own === undefined
    ? undefined
    : { parentId, order: own.order, ...siblingBlocksOf(own, children) };
}

/** 親から見たサブタスクの1件と、今それを止めているタスクの番号。順番の順。止まっていなければ空。 */
export type BlockableChild = SplitChildLink & {
  readonly blockedBy: readonly number[];
};

/**
 * 親のサブタスクのそれぞれに、今それを止めているタスクの番号を添える。もうマージされて、止めていないタスクは入れない。
 *
 * サブタスクの詳細(`readSiblingBlocks`)と、同じ決めである。
 *
 * @param children 同じ親のサブタスクのうち、完全に消していないもののすべて。順番の順。
 */
export function withBlockers(
  children: readonly SplitChildLink[],
): BlockableChild[] {
  return children.map((child) => ({
    ...child,
    blockedBy: siblingBlocksOf(child, children).blockedBy.flatMap(
      ({ number, merged }) => (merged ? [] : [number]),
    ),
  }));
}
