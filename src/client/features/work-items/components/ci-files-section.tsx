import { RotateCwIcon } from "lucide-react";
import { m, useIsPresent } from "motion/react";
import { useId, useLayoutEffect, useRef, useState } from "react";

import { PendingLabel } from "@/client/components/pending-label";
import { useOnPhone } from "@/client/components/phone-mode";
import { StateSwap } from "@/client/components/state-swap";
import { Button } from "@/client/components/ui/button";
import { WrappedText } from "@/client/components/wrapped-text";
import type { CiFileList } from "@/client/features/work-items/api/work-items-api";
import { CiFileCard } from "@/client/features/work-items/components/ci-file-card";
import { CiFileDiff } from "@/client/features/work-items/components/ci-file-diff";
import { DecisionBar } from "@/client/features/work-items/components/decision-bar";
import { useCiFilesReload } from "@/client/features/work-items/hooks/use-ci-files-reload";
import { usePushApproval } from "@/client/features/work-items/hooks/use-push-approval";
import { showsDiff } from "@/client/features/work-items/lib/ci-file-diff";
import {
  CI_FILES_HEADING,
  CI_FILES_LOAD_FAILED_TEXT,
  CI_FILES_RELOAD_TEXT,
  omittedText,
  PUSH_APPROVAL_TEXT,
} from "@/client/features/work-items/lib/ci-file-text";
import type {
  CiFilesData,
  LoadedContent,
} from "@/client/features/work-items/lib/ci-files-loader";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { isFocusLost } from "@/client/lib/main-content";
import { MOTION_BUTTON_TRANSITION, tapMotion } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

// 読めた一覧と「承認して進める」。止めたコミットが替わったら(読み直しで先頭が新しくなったとき)、一覧だけを置き換える。
// ボタンは置き換えない。押している表示が、新しい一覧と一緒に作り直されて戻るちらつきを避けるため。
// 新しい一覧が現れ終わるまでは、ボタンを押しても何もしない。まだ見えていない変更を許させないため。
function LoadedBody({
  itemId,
  runId,
  list,
  contents,
  present,
}: {
  itemId: string;
  runId: string;
  list: CiFileList;
  contents: Readonly<Record<string, LoadedContent>>;
  present: boolean;
}) {
  const reduceMotion = usePrefersReducedMotion();
  const onPhone = useOnPhone();
  const push = usePushApproval(itemId, runId, list.head, present);
  // 現れ終わった一覧の、止めたコミット。今の一覧と違う間は、置き換えた一覧が現れている途中である。
  const [shownHead, setShownHead] = useState(list.head);
  const settling = shownHead !== list.head;
  return (
    <>
      <StateSwap swapKey={list.head} onShown={() => setShownHead(list.head)}>
        <ul className="mt-3 grid gap-3">
          {list.files.map((file) => (
            // 差分の長い行は、差分の中で横にスクロールさせる。並びの幅を、長い行に合わせて広げないため。
            <li key={file.path} className="min-w-0">
              {showsDiff(file) ? (
                <CiFileDiff
                  itemId={itemId}
                  runId={runId}
                  head={list.head}
                  file={file}
                  initial={contents[file.path]}
                />
              ) : (
                <CiFileCard file={file} />
              )}
            </li>
          ))}
        </ul>
      </StateSwap>
      <DecisionBar>
        {/* 出していないファイルがあることは、ボタンと一緒に留める。知らずに承認させないため。 */}
        {list.omitted > 0 && (
          <p className="mb-3 text-note text-muted-foreground">
            {omittedText(list.omitted)}
          </p>
        )}
        {onPhone ? (
          <p className="text-sm">
            <WrappedText text="承認は、Mac の画面で行ってください。" />
          </p>
        ) : (
          <Button asChild className={cn("relative", MOTION_BUTTON_TRANSITION)}>
            <m.button
              type="button"
              onClick={settling ? undefined : push.approve}
              aria-disabled={settling || undefined}
              aria-busy={push.approving || undefined}
              {...tapMotion(reduceMotion || settling)}
            >
              <PendingLabel pending={push.pending} pendingText="承認中">
                {PUSH_APPROVAL_TEXT}
              </PendingLabel>
            </m.button>
          </Button>
        )}
      </DecisionBar>
    </>
  );
}

// 一覧を読めなかったときの枠。一覧の代わりに、読めなかったことと「再読み込み」を置く。「承認して進める」は置かない。
// 形は知らせの帯の「プロダクトの設定を開く」と揃え、広い幅では文と同じ行の右端に、狭い幅では文の下の行に置く。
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
          <PendingLabel pending={reload.pending} pendingText="読み込み中">
            <RotateCwIcon className="size-3.5 text-muted-foreground" />
            {CI_FILES_RELOAD_TEXT}
          </PendingLabel>
        </m.button>
      </Button>
    </div>
  );
}

/**
 * 状況のタブの「ワークフローの変更」の節。CI のファイルの変更で止めた実行の、触れたファイルを並べ、最後に「承認して進める」を置く。
 *
 * 知らせの帯の下、回の並びの上に置く。知らせの帯には操作を置かない(docs/ui/detail.md の「知らせの帯」)。
 * 「承認して進める」は、差分を読んでから押す順にするため、節の最後に置く。節を読んでいる間は、窓の下端に留める(`DecisionBar`)。スマホの幅では留めない。
 * 一覧を読めなかったときは、一覧の代わりに、読めなかったことと「再読み込み」を出す。「承認して進める」は、その先頭の一覧を読めたときだけ出す。
 * 読めなかった表示と一覧の間、止めたコミットが替わったときの一覧は、節を残したまま、その場で置き換える(`StateSwap`)。高さは外の `HeightReveal` が動かす。
 * 置き換えたときに、フォーカスが節の中にあったか行き場を失っていれば、節の見出しへ移す。新しい一覧を、最初から読めるようにするため。
 * 出ていく間は、触れなくする(`inert`)。押したボタンが消える前に、フォーカスが行き場を失ったと分かるようにするため。
 *
 * @param itemId タスクの ID。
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
    // 回の並びとの間(pb-9)は、高さが動く箱の中に持たせる。知らせの帯と同じ。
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
            contents={data.contents}
            present={present}
          />
        ) : (
          <FailedBody />
        )}
      </StateSwap>
    </section>
  );
}
