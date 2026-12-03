import type { Ref } from "react";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/client/components/ui/select";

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
}: {
  ref: Ref<HTMLButtonElement>;
  id: string;
  repositories: readonly string[];
  value: string | null;
  onChange: (repository: string | null) => void;
  errorId: string | undefined;
}) {
  return (
    <Select
      value={value ?? UNASSIGNED}
      onValueChange={(next) => onChange(next === UNASSIGNED ? null : next)}
    >
      <SelectTrigger
        ref={ref}
        id={id}
        aria-describedby={errorId}
        aria-invalid={errorId !== undefined || undefined}
        // 長い表記を選んだときに、引き金が表記の幅まで広がって、ダイアログの本文ごと横にはみ出さないようにする。
        className="w-full min-w-0 sm:max-w-72"
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent className="max-w-(--radix-select-trigger-width)">
        <SelectItem value={UNASSIGNED}>
          <span className="text-muted-foreground">未定</span>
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
