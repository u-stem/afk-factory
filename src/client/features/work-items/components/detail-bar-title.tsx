import type { WorkItemDetail } from "@/client/features/work-items/api/work-items-api";
import { StatusBadge } from "@/client/features/work-items/components/status-badge";
import { detailTabItemOf } from "@/client/features/work-items/lib/detail-tab-item";
import { statusToneOf } from "@/client/features/work-items/lib/status-tone";

/**
 * 見出しが隠れた後に、上の帯に出す1行。状態のラベルとタイトルを、見出しのまわりと同じ順に並べる。
 *
 * 帯の空いた幅で、出すものを決める。操作の数とサイドバーの開閉で、空く幅が変わるため。
 * タイトルが10文字ほど入る幅がなければ、状態だけにする。4文字の状態も入らなければ、何も出さない。
 */
export function DetailBarTitle({ item }: { item: WorkItemDetail }) {
  return (
    <div className="hidden items-center gap-2.5 @min-[6.5rem]:flex">
      {/* タイトルと並ぶときは、タイトルだけを省く。 */}
      <span className="flex min-w-0 @min-[16rem]:shrink-0">
        <StatusBadge
          status={item.status}
          tone={statusToneOf(detailTabItemOf(item))}
        />
      </span>
      <span
        data-bar-title
        className="hidden min-w-0 truncate text-[13px] font-medium @min-[16rem]:block"
      >
        {item.title}
      </span>
    </div>
  );
}
