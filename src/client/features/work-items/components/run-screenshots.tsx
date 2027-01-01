import {
  type ReactNode,
  type Ref,
  type RefObject,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { Phrases } from "@/client/components/phrases";
import { SegmentedChoice } from "@/client/components/segmented-choice";
import { RadioGroup, RadioGroupItem } from "@/client/components/ui/radio-group";
import { Skeleton } from "@/client/components/ui/skeleton";
import { WrappedText } from "@/client/components/wrapped-text";
import { MockupFrame } from "@/client/features/work-items/components/design-mockup-view";
import { EnlargeDialog } from "@/client/features/work-items/components/enlarge-dialog";
import { LoadFailed } from "@/client/features/work-items/components/load-failed";
import {
  type ComparedMockupLoad,
  useScreenshotMockup,
} from "@/client/features/work-items/hooks/use-design-mockup";
import {
  type ImageLoad,
  useScreenshot,
} from "@/client/features/work-items/hooks/use-work-item-image";
import {
  type CapturedScreenshots,
  comparedMockupLabel,
  firstScreenshot,
  missingImagesText,
  MOCKUP_GONE_TEXT,
  notCapturedText,
  PARENT_MOCKUP_NOTE,
  parseScreenshotWidth,
  type RunScreenshotsRecord,
  SCREENSHOT_LOAD_FAILED_TEXT,
  SCREENSHOT_MISSING_TEXT,
  type ScreenshotChoice,
  screenshotLabel,
  SCREENSHOTS_LABEL,
  WIDTH_OPTIONS,
} from "@/client/features/work-items/lib/run-screenshots";
import { usePendingDelay } from "@/client/hooks/use-pending-delay";
import { isFocusLost } from "@/client/lib/main-content";
import { cn } from "@/client/lib/utils";
import { MOCKUP_LOAD_FAILED_TEXT } from "@/shared/design-mockup-text";
import { shortSha } from "@/shared/review-report-text";

// 見本と画像を置く場所。`body` は回の中身、`dialog` は「大きく見比べる」のダイアログ。
type Place = "body" | "dialog";

// 回の中身の枠の高さは、名前を足した2つが、狭い幅で1画面に収まるように決める。
// 枠の下地を白にするのは、見本も画像も、明るい配色だからである。
const FRAME_CLASSES: Readonly<Record<Place, string>> = {
  body: "h-[36svh] rounded-lg border border-border @xl:h-[60svh]",
  dialog: "h-full min-h-0",
};

// 枠のフォーカスの輪。枠の内側に、`outline` で描く。
// 外に描くと、外の箱に切られる。内向きの影(`ring-inset`)は、枠を埋める中身の下に描かれ、隠れる。
// `outline-none` は並べない。並べると、輪も消える。
const RING_CLASSES =
  "focus-visible:outline-3 focus-visible:-outline-offset-3 focus-visible:outline-ring/50";

// 名前の行と枠の行を、並べた2つで揃える(subgrid)。片方の名前だけが2行になっても、枠の上端がずれないため。
const PAIR_CLASSES: Readonly<Record<Place, string>> = {
  body: "grid grid-cols-1 gap-x-3 gap-y-1 @xl:grid-cols-2",
  dialog:
    "grid min-h-0 flex-1 grid-cols-1 grid-rows-[auto_minmax(0,1fr)_auto_minmax(0,1fr)] sm:grid-cols-2 sm:grid-rows-[auto_minmax(0,1fr)]",
};

// 並べる片方。名前と、その下の枠。
function Pane({
  place,
  label,
  note,
  children,
}: {
  place: Place;
  label: string;
  note?: string | undefined;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "row-span-2 grid min-w-0 grid-rows-subgrid",
        place === "body"
          ? "not-first:mt-2 @xl:not-first:mt-0"
          : "not-first:border-t sm:not-first:border-t-0 sm:not-first:border-l",
      )}
    >
      <div
        className={cn(
          "self-end text-muted-foreground",
          place === "dialog" && "self-stretch border-b px-3 py-1.5",
        )}
      >
        <p className="text-xs">
          <WrappedText text={label} />
        </p>
        {note !== undefined && (
          <p className="text-note text-pretty">
            <WrappedText text={note} />
          </p>
        )}
      </div>
      <div className="min-h-0 min-w-0">{children}</div>
    </div>
  );
}

// 読む間の表示。枠の場所を空けておき、待ちが続いたときだけ、骨組みを出す。
function LoadingFrame({ place }: { place: Place }) {
  const waitedLong = usePendingDelay(true);
  return (
    <div
      aria-busy="true"
      className={cn("overflow-hidden", FRAME_CLASSES[place])}
    >
      {waitedLong && (
        <>
          <span className="sr-only">読み込んでいます</span>
          <Skeleton aria-hidden="true" className="size-full rounded-none" />
        </>
      )}
    </div>
  );
}

// 見本か画像がないことだけを、枠の場所で伝える。
// `ref` は、フォーカスを受けさせるときに渡す。文が受けるので、輪は出さない。
function EmptyFrame({
  place,
  text,
  ref,
}: {
  place: Place;
  text: string;
  ref?: Ref<HTMLDivElement>;
}) {
  return (
    <div
      ref={ref}
      tabIndex={ref === undefined ? undefined : -1}
      className={cn(
        "grid place-items-center bg-muted/40 p-3 text-center text-note text-muted-foreground outline-none",
        FRAME_CLASSES[place],
      )}
    >
      <p className="text-pretty">
        <Phrases text={text} />
      </p>
    </div>
  );
}

// 「再読み込み」を押した場所。代わりの枠が現れたら消す。ほかの場所の枠や、後で開いたダイアログの枠が、フォーカスを受けないため。
type ReloadedAt = RefObject<Place | undefined>;

// 「再読み込み」を押した場所に枠が現れたときに1回だけ、ボタンが消えて行き場を失ったフォーカスを、枠が受ける。
function useTakeFocus(
  ref: RefObject<HTMLElement | null>,
  place: Place,
  reloadedAt: ReloadedAt,
): void {
  useLayoutEffect(() => {
    if (reloadedAt.current !== place) return;
    reloadedAt.current = undefined;
    if (isFocusLost(document.activeElement)) ref.current?.focus();
  }, [ref, place, reloadedAt]);
}

// 読めなかったことと、「再読み込み」。読み直したものを描けずに戻ったときは、文がフォーカスを受ける。
function FailedFrame({
  place,
  reloadedAt,
  ...failure
}: {
  place: Place;
  reloadedAt: ReloadedAt;
  text: string;
  reloading: boolean;
  onReload: () => void;
}) {
  // 見本と画像の両方を読めないと、同じ名前のボタンが並ぶ。どちらのものかを、文で伝える。
  const textId = useId();
  const ref = useRef<HTMLDivElement>(null);
  useTakeFocus(ref, place, reloadedAt);
  return (
    <div
      ref={ref}
      tabIndex={-1}
      className={cn("outline-none", place === "dialog" && "p-3")}
    >
      <LoadFailed {...failure} textId={textId} />
    </div>
  );
}

// 読み直しても、見本がもう残っていなかったときは、「再読み込み」が消えるので、文がフォーカスを受ける。
function GoneMockup({
  place,
  reloadedAt,
}: {
  place: Place;
  reloadedAt: ReloadedAt;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useTakeFocus(ref, place, reloadedAt);
  return <EmptyFrame ref={ref} place={place} text={MOCKUP_GONE_TEXT} />;
}

function ReadyMockup({
  place,
  label,
  srcDoc,
  reloadedAt,
}: {
  place: Place;
  label: string;
  srcDoc: string;
  reloadedAt: ReloadedAt;
}) {
  const ref = useRef<HTMLIFrameElement>(null);
  useTakeFocus(ref, place, reloadedAt);
  return (
    // 見本の枠は、フォーカスを受けても `:focus-visible` に当たらない。包む要素に、`:focus-within` で輪を描く。
    <div
      className={cn(
        "overflow-hidden focus-within:outline-3 focus-within:-outline-offset-3 focus-within:outline-ring/50",
        FRAME_CLASSES[place],
      )}
    >
      <MockupFrame
        ref={ref}
        title={label}
        srcDoc={srcDoc}
        className="h-full outline-none"
      />
    </div>
  );
}

// 画像の枠。フォーカスを受けるので、矢印キーで中を動かせる。
// 回の中身では枠の幅に収め、ダイアログでは、細部を読めるよう原寸で出して、縦にも横にも動かす。
function ReadyImage({
  place,
  label,
  url,
  reloadedAt,
  onBroken,
}: {
  place: Place;
  label: string;
  url: string;
  reloadedAt: ReloadedAt;
  onBroken: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useTakeFocus(ref, place, reloadedAt);
  return (
    <div
      ref={ref}
      role="region"
      aria-label={label}
      // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- キーボードだけで、枠の中を動かせるようにするため。
      tabIndex={0}
      className={cn(
        "overflow-auto overscroll-contain bg-white",
        RING_CLASSES,
        FRAME_CLASSES[place],
      )}
    >
      <img
        src={url}
        alt={label}
        onError={() => {
          // 枠は、読めなかったことの文に替わる。枠が持っていたフォーカスを、文が受ける。
          if (document.activeElement === ref.current) {
            reloadedAt.current = place;
          }
          onBroken();
        }}
        className={
          place === "dialog" ? "block max-w-none" : "block h-auto w-full"
        }
      />
    </div>
  );
}

// 読んだものと、読み直し方。回の中身とダイアログが、同じものを使う。ダイアログを開いたときに、読み直さないため。
type Compared = {
  readonly mockupLabel: string;
  readonly mockupNote: string | undefined;
  readonly mockup: ReturnType<typeof useScreenshotMockup>;
  readonly imageLabel: string;
  readonly captured: boolean;
  readonly screenshot: ReturnType<typeof useScreenshot>;
  readonly mockupReloadedAt: ReloadedAt;
  readonly imageReloadedAt: ReloadedAt;
};

function MockupContent({
  place,
  load,
  label,
  reloadedAt,
  onReload,
}: {
  place: Place;
  load: ComparedMockupLoad;
  label: string;
  reloadedAt: ReloadedAt;
  onReload: () => void;
}) {
  switch (load.kind) {
    case "loading":
      return <LoadingFrame place={place} />;
    case "gone":
      return <GoneMockup place={place} reloadedAt={reloadedAt} />;
    case "failed":
      return (
        <FailedFrame
          place={place}
          text={MOCKUP_LOAD_FAILED_TEXT}
          reloading={load.reloading}
          reloadedAt={reloadedAt}
          onReload={onReload}
        />
      );
    case "ready":
      return (
        <ReadyMockup
          place={place}
          label={label}
          srcDoc={load.document}
          reloadedAt={reloadedAt}
        />
      );
  }
}

function ImageContent({
  place,
  load,
  label,
  reloadedAt,
  onReload,
  onBroken,
}: {
  place: Place;
  load: ImageLoad;
  label: string;
  reloadedAt: ReloadedAt;
  onReload: () => void;
  onBroken: () => void;
}) {
  switch (load.kind) {
    case "loading":
      return <LoadingFrame place={place} />;
    case "failed":
      return (
        <FailedFrame
          place={place}
          text={SCREENSHOT_LOAD_FAILED_TEXT}
          reloading={load.reloading}
          reloadedAt={reloadedAt}
          onReload={onReload}
        />
      );
    case "ready":
      return (
        <ReadyImage
          // 画像を選び直したら、枠の中の位置を先頭に戻す。
          key={load.url}
          place={place}
          label={label}
          url={load.url}
          reloadedAt={reloadedAt}
          onBroken={onBroken}
        />
      );
  }
}

// 見本と画像。広ければ左右に、狭ければ上下に並べる。
function Pair({ place, compared }: { place: Place; compared: Compared }) {
  const { mockup, screenshot } = compared;
  return (
    <div className={PAIR_CLASSES[place]}>
      <Pane
        place={place}
        label={compared.mockupLabel}
        note={compared.mockupNote}
      >
        <MockupContent
          place={place}
          load={mockup.mockup}
          label={compared.mockupLabel}
          reloadedAt={compared.mockupReloadedAt}
          onReload={() => {
            compared.mockupReloadedAt.current = place;
            mockup.reload();
          }}
        />
      </Pane>
      <Pane place={place} label={compared.imageLabel}>
        {compared.captured ? (
          <ImageContent
            place={place}
            load={screenshot.image}
            label={compared.imageLabel}
            reloadedAt={compared.imageReloadedAt}
            onReload={() => {
              compared.imageReloadedAt.current = place;
              screenshot.reload();
            }}
            onBroken={screenshot.fail}
          />
        ) : (
          <EmptyFrame place={place} text={SCREENSHOT_MISSING_TEXT} />
        )}
      </Pane>
    </div>
  );
}

// 画面を選ぶ、縦の並び。名前は長いことがあるので、横に並べない。
function ScreenPicker({
  names,
  value,
  onChange,
}: {
  names: readonly string[];
  value: number;
  onChange: (screen: number) => void;
}) {
  const labelId = useId();
  return (
    <div className="flex flex-col gap-1">
      <p id={labelId} className="text-xs text-muted-foreground">
        画面
      </p>
      <RadioGroup
        value={String(value)}
        onValueChange={(next) => onChange(Number(next))}
        aria-labelledby={labelId}
        className="flex flex-col gap-0.5"
      >
        {names.map((name, index) => (
          <RadioGroupItem
            key={name}
            value={String(index)}
            className="group flex items-start gap-2 rounded-md px-2.5 py-1.5 text-left text-sm text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 data-[state=checked]:bg-muted data-[state=checked]:font-medium data-[state=checked]:text-foreground"
          >
            <span aria-hidden="true" className="flex h-lh items-center">
              <span className="size-3.5 rounded-full border-[1.5px] border-muted-foreground/50 group-data-[state=checked]:border-[4.5px] group-data-[state=checked]:border-foreground" />
            </span>
            <span className="min-w-0 flex-1">
              <WrappedText text={name} />
            </span>
          </RadioGroupItem>
        ))}
      </RadioGroup>
    </div>
  );
}

function CapturedScreens({
  itemId,
  runId,
  record,
}: {
  itemId: string;
  runId: string;
  record: CapturedScreenshots;
}) {
  const { screens } = record;
  const [choice, setChoice] = useState(() => firstScreenshot(screens));
  const mockupReloadedAt: ReloadedAt = useRef(undefined);
  const imageReloadedAt: ReloadedAt = useRef(undefined);
  const widthLabelId = useId();
  const chosen = screens[choice.screen];
  const captured = chosen?.[choice.width] === true;
  const compared: Compared = {
    mockupLabel: comparedMockupLabel(record.mockupApproved),
    mockupNote: record.mockupOfParent ? PARENT_MOCKUP_NOTE : undefined,
    mockup: useScreenshotMockup(itemId, runId),
    imageLabel: screenshotLabel(chosen?.name ?? "", choice.width),
    captured,
    screenshot: useScreenshot(
      itemId,
      runId,
      choice.screen + 1,
      choice.width,
      captured,
    ),
    mockupReloadedAt,
    imageReloadedAt,
  };
  const choose = (change: Partial<ScreenshotChoice>) => {
    // 読み直しの途中でほかの画像を選んだら、その画像の枠に、フォーカスを受けさせない。
    imageReloadedAt.current = undefined;
    setChoice((current) => ({ ...current, ...change }));
  };
  const missing = missingImagesText(record);
  return (
    <div className="@container flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <p className="text-note text-muted-foreground">
          {SCREENSHOTS_LABEL} ·{" "}
          <code className="font-mono">{shortSha(record.headSha)}</code>
        </p>
        <EnlargeDialog
          trigger="大きく見比べる"
          title={SCREENSHOTS_LABEL}
          // 開くか閉じたら、フォーカスはダイアログの部品が移す。前の場所で頼んだ読み直しの枠には、受けさせない。
          onOpenChange={() => {
            mockupReloadedAt.current = undefined;
            imageReloadedAt.current = undefined;
          }}
          // 狭い幅では、次の行の左端に回ることがある。ボタンの余白の分を戻し、文の左端を揃える。
          className="max-sm:-ml-2.5"
        >
          <Pair place="dialog" compared={compared} />
        </EnlargeDialog>
      </div>
      {missing !== undefined && (
        <p className="text-note text-pretty text-muted-foreground">
          <WrappedText text={missing} />
        </p>
      )}
      {screens.length > 1 && (
        <ScreenPicker
          names={screens.map(({ name }) => name)}
          value={choice.screen}
          onChange={(screen) => choose({ screen })}
        />
      )}
      <div className="flex flex-col gap-1">
        <p id={widthLabelId} className="text-xs text-muted-foreground">
          幅
        </p>
        <SegmentedChoice
          options={WIDTH_OPTIONS}
          value={choice.width}
          onValueChange={(value) => {
            const width = parseScreenshotWidth(value);
            if (width !== undefined) choose({ width });
          }}
          labelledBy={widthLabelId}
        />
      </div>
      <Pair place="body" compared={compared} />
    </div>
  );
}

/**
 * 実行の回の中身に置く、実装した画面の画像。設計の見本と並べて見せる。
 *
 * 画像を残した回は、撮ったコミットと、選んだ画面と幅の画像を、見本と並べて出す。足りない画像があれば、枚数と理由を添える。
 * 1枚も残せなかった回は、理由の値ごとに決まった1文だけを出す。
 * 見本と画像は、この部品が描かれたとき(回を開いたとき)に、別々に読む。画像は、選んだ1枚だけを読む。
 *
 * @param props `screenshots` は、終えた撮影の記録。
 */
export function RunScreenshots({
  itemId,
  runId,
  screenshots,
}: {
  itemId: string;
  runId: string;
  screenshots: RunScreenshotsRecord;
}) {
  if (screenshots.outcome === "not_captured") {
    return (
      <p className="text-note text-pretty text-muted-foreground">
        <WrappedText text={notCapturedText(screenshots.reason)} />
      </p>
    );
  }
  return (
    <CapturedScreens
      // 別のコミットで撮り直したら、前の画像と選びを残さない。
      key={screenshots.headSha}
      itemId={itemId}
      runId={runId}
      record={screenshots}
    />
  );
}
