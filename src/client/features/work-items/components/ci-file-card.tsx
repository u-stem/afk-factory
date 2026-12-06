import type { ReactNode } from "react";

import { PathText } from "@/client/components/path-text";
import type { CiFileEntry } from "@/client/features/work-items/api/work-items-api";
import {
  changeLabel,
  fileNote,
  lineCounts,
} from "@/client/features/work-items/lib/ci-file-text";

/**
 * 「ワークフローの変更」の節の、1つのファイルの枠。
 *
 * 見出しに、パス、変わり方、足した行と消した行の数を置き、その下に注記と差分(`children`)を置く。
 * 背景と枠線は、知らせの枠と同じ控えめなトークンにする。色では区別しない。
 * `action` は、見出しの右端に置く操作(差分をすべて広げるボタン)。
 */
export function CiFileCard({
  file,
  action,
  children,
}: {
  file: CiFileEntry;
  action?: ReactNode;
  children?: ReactNode;
}) {
  const note = fileNote(file);
  const counts = lineCounts(file);
  return (
    <div className="overflow-hidden rounded-lg border border-border">
      <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1 bg-muted/40 px-3 py-2 text-[13px]">
        {/* パスは `/` の後でだけ折る。1つの塊が枠より長いときだけ、途中で折る。 */}
        <code className="min-w-0 font-mono wrap-anywhere text-foreground">
          <PathText text={file.path} />
        </code>
        <span className="text-muted-foreground">
          {changeLabel(file.change)}
        </span>
        {counts !== undefined && (
          <span className="font-mono text-muted-foreground tabular-nums">
            <span aria-hidden="true">{counts.text}</span>
            <span className="sr-only">{counts.label}</span>
          </span>
        )}
        {action}
      </div>
      {note !== undefined && (
        <p className="border-t border-border px-3 py-2 text-[13px] text-pretty text-muted-foreground">
          {note}
        </p>
      )}
      {children}
    </div>
  );
}
