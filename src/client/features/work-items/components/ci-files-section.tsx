import { RotateCwIcon } from "lucide-react";
import { m, useIsPresent } from "motion/react";
import { type ReactNode, useId, useLayoutEffect, useRef } from "react";

import { PendingLabel } from "@/client/components/form-feedback";
import { StateSwap } from "@/client/components/state-swap";
import { Button } from "@/client/components/ui/button";
import type {
  CiFileEntry,
  CiFileList,
} from "@/client/features/work-items/api/work-items-api";
import { useCiFilesReload } from "@/client/features/work-items/hooks/use-ci-files-reload";
import { usePushApproval } from "@/client/features/work-items/hooks/use-push-approval";
import {
  changeLabel,
  CI_FILES_HEADING,
  CI_FILES_LOAD_FAILED_TEXT,
  CI_FILES_RELOAD_TEXT,
  fileNote,
  lineCounts,
  omittedText,
  PUSH_APPROVAL_TEXT,
} from "@/client/features/work-items/lib/ci-file-text";
import type { CiFilesData } from "@/client/features/work-items/lib/ci-files-loader";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { isFocusLost } from "@/client/lib/main-content";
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

// 読めた一覧と「push してよい」。止めたコミットが替わったら(読み直しで先頭が新しくなったとき)、一覧だけを置き換える。
// ボタンは置き換えない。押している表示が、新しい一覧と一緒に作り直されて戻るちらつきを避けるため。
function LoadedBody({
  itemId,
  runId,
  list,
  present,
}: {
  itemId: string;
  runId: string;
  list: CiFileList;
  present: boolean;
}) {
  const reduceMotion = usePrefersReducedMotion();
  const push = usePushApproval(itemId, runId, list.head, present);
  return (
    <>
      <StateSwap swapKey={list.head}>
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
      </StateSwap>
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
    </>
  );
}

// 一覧を読めなかったときの枠。一覧の代わりに、読めなかったことと「再読み込み」を置く。「push してよい」は置かない。
// 形は知らせの枠の「設定を開く」と揃え、広い幅では文と同じ行の右端に、狭い幅では文の下の行に置く。
function FailedBody() {
  const reduceMotion = usePrefersReducedMotion();
  const reload = useCiFilesReload();
  return (
    <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-border px-4 py-3 text-sm">
      <p className="min-w-0 flex-1 text-pretty text-muted-foreground max-sm:basis-full">
        {CI_FILES_LOAD_FAILED_TEXT}
      </p>
      <Button
        asChild
        variant="outline"
        size="sm"
        className={cn("relative", MOTION_BUTTON_TRANSITION)}
      >
        <m.button
          type="button"
          onClick={reload.reload}
          aria-busy={reload.reloading || undefined}
          {...tapMotion(reduceMotion)}
        >
          <PendingLabel pending={reload.pending}>
            <RotateCwIcon className="size-3.5 text-muted-foreground" />
            {CI_FILES_RELOAD_TEXT}
          </PendingLabel>
        </m.button>
      </Button>
    </div>
  );
}

/**
 * 実行のタブの「ワークフローの変更」の節。CI のファイルの変更で止めた実行の、触れたファイルを並べ、最後に「push してよい」を置く。
 *
 * 知らせの枠の下、回の並びの上に置く。知らせの枠には操作を置かない(docs/ui/detail.md の「知らせの枠」)。
 * 「push してよい」は、差分を読んでから押す順にするため、節の最後に置く。
 * 一覧を読めなかったときは、一覧の代わりに、読めなかったことと「再読み込み」を出す。「push してよい」は、その先頭の一覧を読めたときだけ出す。
 * 読めなかった表示と一覧の間、止めたコミットが替わったときの一覧は、節を残したまま、その場で置き換える(`StateSwap`)。高さは外の `HeightReveal` が動かす。
 * 置き換えたときに、フォーカスが節の中にあったか行き場を失っていれば、節の見出しへ移す。新しい一覧を、最初から読めるようにするため。
 * 出ていく間は、触れなくする(`inert`)。押したボタンが消える前に、フォーカスが行き場を失ったと分かるようにするため。
 *
 * @param itemId 作業項目の ID。
 * @param data 止めた実行と、その一覧か、読めなかったこと。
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
  const sectionRef = useRef<HTMLElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const shownKey = data.kind === "loaded" ? data.list.head : "failed";
  const lastKey = useRef(shownKey);
  // 置き換えた描画の直後に調べる。前の中身は、置き換えた時点で外れているため。
  useLayoutEffect(() => {
    if (lastKey.current === shownKey) return;
    lastKey.current = shownKey;
    const active = document.activeElement;
    if (isFocusLost(active) || sectionRef.current?.contains(active) === true) {
      headingRef.current?.focus();
    }
  }, [shownKey]);
  return (
    // 回の並びとの間(pb-9)は、高さが動く箱の中に持たせる。知らせの枠と同じ。
    <section
      ref={sectionRef}
      aria-labelledby={headingId}
      aria-hidden={present ? undefined : true}
      inert={!present}
      className="pb-9"
    >
      {/* 中身を置き換えたときにフォーカスを受けるので、Tab では止まらないフォーカスの先にする。 */}
      <h2
        ref={headingRef}
        id={headingId}
        tabIndex={-1}
        className="text-sm font-medium outline-none"
      >
        {CI_FILES_HEADING}
      </h2>
      <StateSwap swapKey={data.kind}>
        {data.kind === "loaded" ? (
          <LoadedBody
            itemId={itemId}
            runId={data.runId}
            list={data.list}
            present={present}
          />
        ) : (
          <FailedBody />
        )}
      </StateSwap>
    </section>
  );
}
