import type {
  SplitChildLink,
  WorkItemSplitRepository,
} from "@/server/application/ports/work-item-split-repository";
import { siblingBlocksOf } from "@/server/domain/work-item-split";

/** 分けたサブ項目の、親の ID と順番と、今止めている項目と、今止めている相手(`siblingBlocksOf`)。 */
type SiblingBlocks = {
  readonly parentId: string;
  readonly order: number;
} & ReturnType<typeof siblingBlocksOf<SplitChildLink>>;

/**
 * 分けたサブ項目を、今どの項目が止めているかと、どの項目を止めているかを、項目へのリンクで読む。
 *
 * 一覧の行と詳細が、同じ答えを出すために、1か所で読む。着手の判断(`predecessorsMerged`)と同じ決めである。
 *
 * @param splits 分割の保存先。
 * @param id 作業項目の ID。
 * @returns 分けたサブ項目でなければ undefined。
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
