import { type Ref, useState } from "react";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/client/components/ui/select";
import { UNDECIDED_TEXT } from "@/shared/work-item-labels";

// Radix の Select は、空文字を値にできない。未定をこの値で表す。リポジトリは `owner/name` の形なので、重ならない。
const UNASSIGNED = "unassigned";

/**
 * 作業項目のリポジトリを、選んだプロダクトのリポジトリと「未定」から1つ選ぶ。
 *
 * 形は、プロダクトの選択欄(`ProductSelect`)と揃える。
 * 「未定」は先頭に置き、区切りでリポジトリと分ける。
 * 表記は `owner/name` をそのまま出す。長い表記は、選択欄の幅で切る。
 */
export function RepositorySelect({
  ref,
  id,
  repositories,
  value,
  onChange,
  errorId,
  locked = false,
  noteId,
}: {
  ref: Ref<HTMLButtonElement>;
  id: string;
  repositories: readonly string[];
  value: string | null;
  onChange: (repository: string | null) => void;
  errorId: string | undefined;
  /** 今の状態では変えられないか。押せない見た目にし、開かず、値も変えない。フォーカスは受けたままにする。 */
  locked?: boolean;
  /** 変えられない理由の添え書きの ID。 */
  noteId?: string | undefined;
}) {
  // 変えられない間は開かないよう、開閉をここで持つ。
  const [open, setOpen] = useState(false);
  // 開いている間に変えられなくなったら、閉じたことにする。変えられるように戻ったときに、ひとりでに開き直さないため。
  if (locked && open) setOpen(false);
  const describedBy =
    [errorId, noteId].filter((part) => part !== undefined).join(" ") ||
    undefined;
  return (
    <Select
      open={open}
      onOpenChange={(next) => setOpen(next && !locked)}
      value={value ?? UNASSIGNED}
      // 閉じたままの引き金でも、文字を打つと値が変わる(Radix の先頭の文字での選択)。変えられない間は受けない。
      onValueChange={(next) => {
        if (!locked) onChange(next === UNASSIGNED ? null : next);
      }}
    >
      <SelectTrigger
        ref={ref}
        id={id}
        aria-describedby={describedBy}
        aria-invalid={errorId !== undefined || undefined}
        // 無効にしてもフォーカスは受けたままにする。開いている間に着手されても、フォーカスが行き場を失わないため。
        aria-disabled={locked || undefined}
        // 長い表記を選んだときに、引き金が表記の幅まで広がって、ダイアログの本文ごと横にはみ出さないようにする。
        // 2つの欄に分けた広い幅では、右の欄の幅いっぱいに広げ、原因の項目の欄の幅と揃える。1列のときは、上限のままにする。
        className="w-full min-w-0 aria-disabled:cursor-not-allowed aria-disabled:opacity-50 sm:max-w-72 lg:group-data-[two-pane]/fields:max-w-none"
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent className="max-w-(--radix-select-trigger-width)">
        <SelectItem value={UNASSIGNED}>
          <span className="text-muted-foreground">{UNDECIDED_TEXT}</span>
        </SelectItem>
        {repositories.length > 0 && <SelectSeparator />}
        {repositories.map((repository) => (
          <SelectItem
            key={repository}
            value={repository}
            // 表記を切れるよう、Radix が表記を包む要素を縮めてよいことにする。
            className="*:[span]:last:min-w-0"
          >
            <span className="truncate">{repository}</span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
