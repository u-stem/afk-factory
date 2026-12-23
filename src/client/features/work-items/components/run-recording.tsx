import { RotateCwIcon } from "lucide-react";
import { m } from "motion/react";
import { useLayoutEffect, useRef } from "react";

import { PendingLabel } from "@/client/components/pending-label";
import { Phrases } from "@/client/components/phrases";
import { StateSwap } from "@/client/components/state-swap";
import { Button } from "@/client/components/ui/button";
import { Skeleton } from "@/client/components/ui/skeleton";
import { useRecordingVideo } from "@/client/features/work-items/hooks/use-recording-video";
import {
  RECORDING_LABEL,
  RECORDING_LOAD_FAILED_TEXT,
  RECORDING_RELOAD_TEXT,
  recordingReasonText,
  recordingVideoLabel,
  type RunRecordingRecord,
} from "@/client/features/work-items/lib/run-recording";
import { usePendingDelay } from "@/client/hooks/use-pending-delay";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { isFocusLost } from "@/client/lib/main-content";
import { MOTION_BUTTON_TRANSITION, tapMotion } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";
import { shortSha } from "@/shared/review-report-text";

// 読む間の表示。録画は手元のサーバーから読むので、ふつうはすぐ終わる。骨組みが一瞬だけ見えないよう、待ちが続いたときだけ出す。
// それまでも、録画の場所は空けておく。録画が出たときに、下の内容が跳ばないようにするため。
function LoadingVideo() {
  const waitedLong = usePendingDelay(true);
  return (
    <div aria-busy="true" className="aspect-video max-h-[70svh] w-full">
      {waitedLong && (
        <>
          <span className="sr-only">読み込んでいます</span>
          <Skeleton aria-hidden="true" className="size-full" />
        </>
      )}
    </div>
  );
}

// 読めなかったときの枠。形は「ワークフローの変更」の読めなかった枠と揃える。
function FailedVideo({
  reloading,
  onReload,
}: {
  reloading: boolean;
  onReload: () => void;
}) {
  const reduceMotion = usePrefersReducedMotion();
  const pending = usePendingDelay(reloading);
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-border px-4 py-3 text-sm">
      <p className="min-w-0 flex-1 text-pretty text-muted-foreground max-sm:basis-full">
        <Phrases text={RECORDING_LOAD_FAILED_TEXT} />
      </p>
      <Button
        asChild
        variant="outline"
        size="sm"
        className={cn("relative", MOTION_BUTTON_TRANSITION)}
      >
        <m.button
          type="button"
          onClick={reloading ? undefined : onReload}
          aria-busy={reloading || undefined}
          {...tapMotion(reduceMotion)}
        >
          <PendingLabel pending={pending} pendingText="読み込み中">
            <RotateCwIcon className="size-3.5 text-muted-foreground" />
            {RECORDING_RELOAD_TEXT}
          </PendingLabel>
        </m.button>
      </Button>
    </div>
  );
}

// 録画。幅は、回の中身の幅に収め、縦に長い録画は、画面の高さに収める。自動では再生しない。
// 「再読み込み」を押して読めたとき(`takesFocus`)は、ボタンが消えて行き場を失ったフォーカスを受ける。
// 画面を開いた直後も、フォーカスはどこにもない。そのときに奪うと、画面が録画まで流れるので、受けない。
// 大きさが分かるまでは、読む間の表示と同じ 16:9 で場所を取る。分かったら、録画の比に従う。
function Video({
  url,
  label,
  takesFocus,
}: {
  url: string;
  label: string;
  takesFocus: boolean;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  useLayoutEffect(() => {
    if (takesFocus && isFocusLost(document.activeElement)) {
      videoRef.current?.focus();
    }
  }, [takesFocus]);
  return (
    <video
      ref={videoRef}
      src={url}
      controls
      playsInline
      preload="metadata"
      aria-label={label}
      className="block aspect-[auto_16/9] h-auto max-h-[70svh] w-full max-w-full rounded-lg border border-border bg-muted/40 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
    />
  );
}

function RecordedVideo({
  itemId,
  runId,
  attempt,
  headSha,
}: {
  itemId: string;
  runId: string;
  attempt: number;
  headSha: string;
}) {
  const { video, reload, reloaded } = useRecordingVideo(itemId, runId, headSha);
  return (
    <div className="flex flex-col gap-2">
      <p className="text-[13px] text-muted-foreground">
        {RECORDING_LABEL} ·{" "}
        <code className="font-mono">{shortSha(headSha)}</code>
      </p>
      <StateSwap swapKey={video.kind}>
        {video.kind === "loading" && <LoadingVideo />}
        {video.kind === "failed" && (
          <FailedVideo reloading={video.reloading} onReload={reload} />
        )}
        {video.kind === "ready" && (
          <Video
            url={video.url}
            label={recordingVideoLabel(attempt)}
            takesFocus={reloaded}
          />
        )}
      </StateSwap>
    </div>
  );
}

/**
 * 実行の回の中身に置く、操作の録画。
 *
 * 録れた回は、録ったコミットと録画を出す。録れなかった回は、理由の値ごとに決まった1文だけを出す。
 * 録画は、この部品が描かれたとき(回を開いたとき)に読む。閉じた回の録画は、読まない。
 *
 * @param props `attempt` は、読み上げの名前に使う、実行の回数。`recording` は、終えた録画の記録。
 */
export function RunRecording({
  itemId,
  runId,
  attempt,
  recording,
}: {
  itemId: string;
  runId: string;
  attempt: number;
  recording: RunRecordingRecord;
}) {
  if (recording.outcome === "not_recorded") {
    return (
      <p className="text-[13px] text-pretty text-muted-foreground">
        <Phrases text={recordingReasonText(recording.reason)} />
      </p>
    );
  }
  return (
    <RecordedVideo
      // 別のコミットで録り直したら、前の録画を見せたままにしない。
      key={recording.headSha}
      itemId={itemId}
      runId={runId}
      attempt={attempt}
      headSha={recording.headSha}
    />
  );
}
