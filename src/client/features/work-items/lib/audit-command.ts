import type { WorkItemDetail } from "@/client/features/work-items/api/work-items-api";
import { isReportEntry } from "@/client/features/work-items/lib/investigation-result";

/** 監査の操作の名前。「…」のメニューは項目の画面の中にあるので短く、⌘K は何を監査するかも言う。 */
type AuditCommandLabels = {
  readonly menuLabel: string;
  readonly paletteLabel: string;
};

/** 監査の操作。監査の項目を開く(`open`)か、監査を頼む(`request`)。 */
type AuditCommandPlan = AuditCommandLabels &
  (
    | {
        readonly kind: "open";
        /** 開く監査の項目の ID。 */
        readonly id: string;
        /** 開くタブ。結果を読める状態なら結果で、ほかは説明。 */
        readonly tab: "result" | "description";
      }
    | { readonly kind: "request" }
  );

const OPEN_LABELS = {
  menuLabel: "監査を開く",
  paletteLabel: "監査を開く",
} as const satisfies AuditCommandLabels;

const REQUEST_LABELS = {
  menuLabel: "監査する",
  paletteLabel: "この項目を監査する",
} as const satisfies AuditCommandLabels;

/**
 * 詳細の「…」のメニューと ⌘K に置く、監査の操作を決める。
 *
 * 監査があれば、その項目を開く。なければ、サーバーが頼めると決めたとき(`auditRequestable`)だけ、監査を頼む。
 * 監査は右の欄に出さない。指摘のある監査は、それ自体が要対応に並び、元の項目から開くのは、後で振り返るときだけなため。
 *
 * @param item 監査の項目へのリンクと、監査を頼めるか。
 * @returns 操作。監査がなく、頼むこともできないときは undefined。
 */
export function auditCommandOf(
  item: Pick<WorkItemDetail, "audit" | "auditRequestable">,
): AuditCommandPlan | undefined {
  if (item.audit !== null) {
    const { id, status } = item.audit;
    return {
      kind: "open",
      id,
      tab: isReportEntry({ kind: "investigation", status })
        ? "result"
        : "description",
      ...OPEN_LABELS,
    };
  }
  return item.auditRequestable
    ? { kind: "request", ...REQUEST_LABELS }
    : undefined;
}
