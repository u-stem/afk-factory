import { UnfoldVerticalIcon } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { type Ref, useCallback, useMemo, useRef } from "react";

import { FileDiff, useFileDiff } from "@/client/components/file-diff";
import {
  HeightReveal,
  useInstantResize,
} from "@/client/components/height-reveal";
import { PendingLabel } from "@/client/components/pending-label";
import { Button } from "@/client/components/ui/button";
import type { CiFileEntry } from "@/client/features/work-items/api/work-items-api";
import { CiFileCard } from "@/client/features/work-items/components/ci-file-card";
import { useCiFileContent } from "@/client/features/work-items/hooks/use-ci-file-content";
import {
  BINARY_TEXT,
  diffRegionLabel,
  SHOW_DIFF_TEXT,
  TOO_LARGE_TEXT,
} from "@/client/features/work-items/lib/ci-file-text";
import type { LoadedContent } from "@/client/features/work-items/lib/ci-files-loader";
import { useFocusAfterRender } from "@/client/hooks/use-focus-after-render";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { EXPAND_ALL_TEXT, fitsDiffView } from "@/client/lib/diff-file";
import { MOTION_BUTTON_TRANSITION, tapMotion } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

type DiffCardProps = {
  itemId: string;
  runId: string;
  head: string;
  file: CiFileEntry;
  initial: LoadedContent | undefined;
};

// 差分の代わりに出す一文。見出しの下の注記と同じ形にする。
// 「差分を表示」を押して読んだ後は、押したボタンが消えるので、この文がフォーカスを受ける。
function Note({ text, ref }: { text: string; ref: Ref<HTMLParagraphElement> }) {
  return (
    <p
      ref={ref}
      tabIndex={-1}
      className="border-t border-border px-3 py-2 text-note text-pretty text-muted-foreground outline-none"
    >
      {text}
    </p>
  );
}

// 見出しの右端の「すべて広げる」。ライブラリの広げる操作は、間が40行に満たないときにしか「すべて」を出さないため、ファイルごとに置く。
// 見出しの高さを変えないよう、上下の余白を詰める。
function ExpandAllButton({
  path,
  onClick,
}: {
  path: string;
  onClick: () => void;
}) {
  const reduceMotion = usePrefersReducedMotion();
  return (
    <Button
      asChild
      variant="ghost"
      size="sm"
      className={cn(
        "relative -my-1 ml-auto h-7 gap-1 self-center px-2 text-note font-normal text-muted-foreground",
        MOTION_BUTTON_TRANSITION,
      )}
    >
      <m.button type="button" onClick={onClick} {...tapMotion(reduceMotion)}>
        <UnfoldVerticalIcon className="size-3.5" />
        {/* 同じ文のボタンが並ぶので、読み上げにだけパスを足す。 */}
        <span className="sr-only">{path} を</span>
        {EXPAND_ALL_TEXT}
      </m.button>
    </Button>
  );
}

// ファイルの枠と、その中の差分。高さを動かす箱(`HeightReveal`)の中に置き、広げるときに、箱へすぐ移すよう頼む。
function DiffCard({ itemId, runId, head, file, initial }: DiffCardProps) {
  const regionRef = useRef<HTMLDivElement>(null);
  const noteRef = useRef<HTMLParagraphElement>(null);
  const focusBody = useFocusAfterRender<"diff">(() =>
    (regionRef.current ?? noteRef.current)?.focus(),
  );
  const onLoaded = useCallback(() => focusBody("diff"), [focusBody]);
  const reduceMotion = usePrefersReducedMotion();
  const requestInstant = useInstantResize();
  const { content, load, loading, pending } = useCiFileContent({
    itemId,
    runId,
    head,
    path: file.path,
    initial,
    onLoaded,
  });
  // 変わった範囲が大きすぎる中身は、組み立てずに、大きすぎるファイルと同じ一文で示す(`fitsDiffView`)。
  // 読み直しのたびに中身を数え直さないよう、中身ごとに1回だけ決める。
  const text = useMemo(() => {
    if (content?.kind !== "text") return undefined;
    const sides = { before: content.before ?? "", after: content.after ?? "" };
    return { sides, fits: fitsDiffView(sides) };
  }, [content]);
  const fits = text === undefined || text.fits;
  const diff = useFileDiff(
    file.path,
    text?.fits === true ? text.sides : undefined,
  );
  // 押したボタンは、広げ終えると消えるので、差分の領域へフォーカスを移す。
  const expandAll = useCallback(() => {
    requestInstant();
    diff?.expandAll();
    focusBody("diff");
  }, [requestInstant, diff, focusBody]);
  return (
    <CiFileCard
      file={file}
      content={content}
      action={
        diff?.expandable === true && (
          <ExpandAllButton path={file.shownPath} onClick={expandAll} />
        )
      }
    >
      {content === undefined && (
        <div className="border-t border-border px-3 py-2">
          <Button
            asChild
            variant="outline"
            size="sm"
            className={cn("relative", MOTION_BUTTON_TRANSITION)}
          >
            <m.button
              type="button"
              onClick={load}
              aria-busy={loading || undefined}
              {...tapMotion(reduceMotion)}
            >
              <PendingLabel pending={pending} pendingText="読み込み中">
                {/* 同じ文のボタンが並ぶので、読み上げにだけパスを足す。 */}
                <span className="sr-only">{file.shownPath} の</span>
                {SHOW_DIFF_TEXT}
              </PendingLabel>
            </m.button>
          </Button>
        </div>
      )}
      {content?.kind === "binary" && <Note ref={noteRef} text={BINARY_TEXT} />}
      {(content?.kind === "too_large" || !fits) && (
        <Note ref={noteRef} text={TOO_LARGE_TEXT} />
      )}
      {diff !== undefined && (
        <div className="border-t border-border">
          <FileDiff
            ref={regionRef}
            diff={diff}
            label={diffRegionLabel(file.shownPath)}
          />
        </div>
      )}
    </CiFileCard>
  );
}

/**
 * 「ワークフローの変更」の節の、差分を出すファイル(`showsDiff`)の枠。見出しの下に差分を置く。
 *
 * 前もって読んだ中身があれば、すぐ差分を出す。なければ「差分を表示」を置き、押したときに読む。
 * 読んだら、押したボタンが消えるので、差分の領域へフォーカスを移す。
 * 中身がバイナリか、大きすぎたとき(変わった範囲が大きすぎるときも)は、一文で示す。
 * 差分を開いたときは、枠の高さを動かし、下のファイルを飛ばさない(`HeightReveal`)。最初の描画では動かさない。
 * 広げる操作では、高さを動かさず、行をすぐ出す(GitHub と同じ)。
 * 広げる行が残っているあいだは、見出しの右端に「すべて広げる」を置く。
 * `initial` は、loader が前もって読んだ中身である。
 */
export function CiFileDiff(props: DiffCardProps) {
  return (
    <AnimatePresence initial={false}>
      <HeightReveal key="file">
        <DiffCard {...props} />
      </HeightReveal>
    </AnimatePresence>
  );
}
