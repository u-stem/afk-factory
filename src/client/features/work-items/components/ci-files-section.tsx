import { m, useIsPresent } from "motion/react";
import { type ReactNode, useId } from "react";

import { PendingLabel } from "@/client/components/form-feedback";
import { Button } from "@/client/components/ui/button";
import type { CiFileEntry } from "@/client/features/work-items/api/work-items-api";
import { usePushApproval } from "@/client/features/work-items/hooks/use-push-approval";
import {
  changeLabel,
  CI_FILES_HEADING,
  fileNote,
  lineCounts,
  omittedText,
  PUSH_APPROVAL_TEXT,
} from "@/client/features/work-items/lib/ci-file-text";
import type { CiFilesData } from "@/client/features/work-items/lib/ci-files-loader";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { MOTION_BUTTON_TRANSITION, tapMotion } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

// 1つのファイルの枠。見出しに、パス、変わり方、足した行と消した行の数を置き、その下に注記と差分を置く。
// 背景と枠線は、知らせの枠と同じ控えめなトークンにする。色では区別しない。
function CiFileCard({
  file,
  children,
}: {
  file: CiFileEntry;
  children?: ReactNode;
}) {
  const note = fileNote(file);
  const counts = lineCounts(file);
  return (
    <div className="overflow-hidden rounded-lg border border-border">
      <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1 bg-muted/40 px-3 py-2 text-[13px]">
        {/* パスは長いので、どこでも折る。 */}
        <code className="min-w-0 font-mono break-all text-foreground">
          {file.path}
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

/**
 * 実行のタブの「ワークフローの変更」の節。CI のファイルの変更で止めた実行の、触れたファイルを並べ、最後に「push してよい」を置く。
 *
 * 知らせの枠の下、回の並びの上に置く。知らせの枠には操作を置かない(docs/ui/detail.md の「知らせの枠」)。
 * 「push してよい」は、差分を読んでから押す順にするため、節の最後に置く。
 * 出ていく間は、触れなくする(`inert`)。押したボタンが消える前に、フォーカスが行き場を失ったと分かるようにするため。
 *
 * @param itemId 作業項目の ID。
 * @param data 止めた実行と、その一覧。
 */
export function CiFilesSection({
  itemId,
  data,
}: {
  itemId: string;
  data: CiFilesData;
}) {
  const headingId = useId();
  const present = useIsPresent();
  const reduceMotion = usePrefersReducedMotion();
  const { runId, list } = data;
  const push = usePushApproval(itemId, runId, list.head);
  return (
    // 回の並びとの間(pb-9)は、高さが動く箱の中に持たせる。知らせの枠と同じ。
    <section
      aria-labelledby={headingId}
      aria-hidden={present ? undefined : true}
      inert={!present}
      className="pb-9"
    >
      <h2 id={headingId} className="text-sm font-medium">
        {CI_FILES_HEADING}
      </h2>
      <ul className="mt-3 grid gap-3">
        {list.files.map((file) => (
          <li key={file.path}>
            <CiFileCard file={file} />
          </li>
        ))}
      </ul>
      {list.omitted > 0 && (
        <p className="mt-3 text-[13px] text-muted-foreground">
          {omittedText(list.omitted)}
        </p>
      )}
      <div className="mt-4">
        <Button asChild className={cn("relative", MOTION_BUTTON_TRANSITION)}>
          <m.button
            type="button"
            onClick={push.approve}
            aria-busy={push.approving || undefined}
            {...tapMotion(reduceMotion)}
          >
            <PendingLabel pending={push.pending}>
              {PUSH_APPROVAL_TEXT}
            </PendingLabel>
          </m.button>
        </Button>
      </div>
    </section>
  );
}
