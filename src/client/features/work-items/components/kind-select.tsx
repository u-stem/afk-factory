import { useRouter } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { notifyError } from "@/client/components/toaster";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/client/components/ui/select";
import {
  updateWorkItem,
  type WorkItemDetail,
  type WorkItemKind,
} from "@/client/features/work-items/api/work-items-api";
import { KindLabel } from "@/client/features/work-items/components/kind-status-label";
import { kindSaveFailureMessage } from "@/client/features/work-items/lib/kind-change";
import {
  isWorkItemKind,
  WORK_ITEM_KINDS,
} from "@/client/features/work-items/lib/work-item-labels";

// 属性の欄の行にそろえる。枠と影を消し、ホバーとフォーカスで地の色を付ける(GitHub と Linear の右の欄と同じ)。
// 左に余白の分だけ引き出し、値の文字の左端を、ほかの行の値にそろえる。
// 開く印は、ホバー、フォーカス、開いている間だけ出す。
const TRIGGER_CLASS =
  "-ml-2 data-[size=sm]:h-7 gap-1.5 border-transparent bg-transparent px-2 text-[13px] shadow-none hover:bg-accent focus-visible:border-transparent dark:bg-transparent dark:hover:bg-accent data-[state=open]:bg-accent [&>svg:last-child]:opacity-0 hover:[&>svg:last-child]:opacity-50 focus-visible:[&>svg:last-child]:opacity-50 data-[state=open]:[&>svg:last-child]:opacity-50";

/**
 * 属性の欄の種別。選んだ瞬間に保存する。
 *
 * 選んだ値は、応答を待たずにすぐ出し、読み直しが終わるまで保つ。応答の時点で外すと、古い値に一瞬戻ってちらつくため。
 * 保存中(送ってから読み直しが終わるまで)は、開かせない。開いてから選択を捨てると、選択が黙って消えるため。
 * 失敗したら、保存した値に戻し、トーストで知らせる。
 */
export function KindSelect({
  item,
  labelledBy,
}: {
  item: WorkItemDetail;
  labelledBy: string;
}) {
  const router = useRouter();
  // 選んで、まだ読み直しが終わっていない値。
  const [chosen, setChosen] = useState<WorkItemKind | undefined>(undefined);
  const [open, setOpen] = useState(false);
  // 保存の途中か。同じ描画の中の二度目の選択を止めるため、状態でなく ref で見る。
  const saving = useRef(false);
  const shown = chosen ?? item.kind;

  const choose = async (value: string) => {
    if (saving.current || !isWorkItemKind(value) || value === shown) return;
    saving.current = true;
    setChosen(value);
    const result = await updateWorkItem(item.id, { kind: value });
    if (!result.ok) {
      notifyError(kindSaveFailureMessage(result.reason, item.title));
    }
    // 失敗しても読み直す。保存した値に戻し、ほかで変わった値も取り込む。
    await router.invalidate().catch(() => undefined);
    setChosen(undefined);
    saving.current = false;
  };

  return (
    <Select
      value={shown}
      onValueChange={(value) => void choose(value)}
      open={open}
      onOpenChange={(next) => {
        if (next && saving.current) return;
        setOpen(next);
      }}
    >
      <SelectTrigger
        size="sm"
        aria-labelledby={labelledBy}
        className={TRIGGER_CLASS}
      >
        <SelectValue>
          <KindLabel kind={shown} />
        </SelectValue>
      </SelectTrigger>
      <SelectContent align="start">
        {WORK_ITEM_KINDS.map((kind) => (
          <SelectItem key={kind} value={kind} className="text-[13px]">
            <KindLabel kind={kind} />
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
