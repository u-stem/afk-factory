import { ChevronRightIcon, TriangleAlertIcon } from "lucide-react";
import {
  AnimatePresence,
  m,
  PresenceContext,
  useIsPresent,
} from "motion/react";
import { type ReactNode, useId, useState } from "react";

import { ExternalLink } from "@/client/components/external-link";
import { PendingLabel } from "@/client/components/form-feedback";
import { HeightReveal } from "@/client/components/height-reveal";
import { Phrases } from "@/client/components/phrases";
import { Button } from "@/client/components/ui/button";
import type {
  CiChoice,
  CiFinding,
  RepositorySummary,
} from "@/client/features/products/api/products-api";
import { AcceptCiExposureDialog } from "@/client/features/products/components/accept-ci-exposure-dialog";
import {
  CiFindingList,
  CiText,
} from "@/client/features/products/components/ci-finding-list";
import { useCiExposure } from "@/client/features/products/hooks/use-ci-exposure";
import {
  CI_ACCEPTED_TEXT,
  CI_CHANGE_CHOICE_TEXT,
  CI_EXPOSURE_GUIDANCE,
  CI_EXPOSURE_TITLE,
  CI_HELD_TEXT,
  CI_UNCHECKED_TEXT,
  ciAcceptedAtText,
  ciAcceptLabel,
  ciChangeChoiceLabel,
  ciRecheckLabel,
} from "@/client/features/products/lib/ci-exposure-text";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { githubUrl } from "@/client/lib/github-repository";
import {
  MOTION_BUTTON_TRANSITION,
  SELECTION_FADE,
  SIDEBAR_LABEL_TRANSITION,
  tapMotion,
} from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

// 入れ替わる表示の、現れ始めの値。最初に描いた表示は動かさず、表示が替わった後に現れる表示だけを、不透明度 0 から始める。
// 外の AnimatePresence の initial={false} は使えない。PresenceChild は最初の描画の文脈を覚えたままにするので、
// その下で後から key が替わって入った表示も、動かずに現れるため。
// 使う側は、入れ替わる表示を `PresenceContext` の null で包み、外の存在の文脈から外す。
// 一度替わった後は、最初の表示に戻ったときも動かす。
function useSwapFadeInitial(swapKey: string): { readonly opacity: 0 } | false {
  const [firstKey] = useState(swapKey);
  const [swapped, setSwapped] = useState(false);
  if (!swapped && swapKey !== firstKey) setSwapped(true);
  return swapped || swapKey !== firstKey ? { opacity: 0 } : false;
}

// 状態が替わったら、前の表示を一度に置き換え、新しい表示がその場で現れる(key が `swapKey`)。
// 箱と一緒に入ってくるので、箱が入ってきたときの表示は動かさない。箱の出入りは HeightReveal が動かす。
function StateSwap({
  swapKey,
  children,
}: {
  swapKey: string;
  children: ReactNode;
}) {
  const initial = useSwapFadeInitial(swapKey);
  return (
    <PresenceContext.Provider value={null}>
      <m.div
        key={swapKey}
        initial={initial}
        animate={{ opacity: 1 }}
        transition={SELECTION_FADE}
      >
        {children}
      </m.div>
    </PresenceContext.Provider>
  );
}

// 文の中に置く「確かめ直す」。候補の一覧の「読み直す」と同じ見た目にする。
// 確かめ直している表示は、待ちが少し続いたときだけ出す(`pending`)。
function RecheckButton({
  fullName,
  onClick,
  checking,
  pending,
}: {
  fullName: string;
  onClick: () => void;
  checking: boolean;
  pending: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={ciRecheckLabel(fullName)}
      aria-busy={checking || undefined}
      className="relative rounded-sm font-medium text-foreground underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
    >
      <PendingLabel pending={pending}>確かめ直す</PendingLabel>
    </button>
  );
}

// 判断が要るときの箱。
// 背景と枠線は、詳細の知らせの枠と同じ控えめなトークンにし、注意は見出しのアイコンと文で伝える。
// 色で区別しないため(docs/ui/principles.md の「色」)。アクセント色のオレンジ、イエロー、レッドとも、ぶつからない。
function DecisionBox({
  fullName,
  findings,
  recheck,
  onAccept,
}: {
  fullName: string;
  findings: readonly CiFinding[];
  recheck: ReactNode;
  onAccept: () => void;
}) {
  const titleId = useId();
  const reduceMotion = usePrefersReducedMotion();
  return (
    <div
      role="group"
      aria-labelledby={titleId}
      className="rounded-lg border border-border bg-muted/40 px-4 py-3"
    >
      <p
        id={titleId}
        className="flex items-start gap-2.5 font-medium text-pretty"
      >
        <TriangleAlertIcon
          aria-hidden="true"
          className="mt-0.5 size-4 shrink-0 text-muted-foreground"
        />
        <span className="min-w-0">
          <Phrases text={CI_EXPOSURE_TITLE} />
        </span>
      </p>
      {/* 見出しの下は、見出しの文の左端(アイコンと隙間の分だけ右)に揃える。 */}
      <div className="pl-6.5">
        <CiFindingList findings={findings} />
        <p className="mt-2 text-pretty text-muted-foreground">
          <CiText parts={CI_EXPOSURE_GUIDANCE} />{" "}
          <ExternalLink href={`${githubUrl(fullName)}/settings/actions`}>
            Actions の設定
          </ExternalLink>
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
          <Button
            asChild
            variant="outline"
            size="sm"
            className={MOTION_BUTTON_TRANSITION}
          >
            <m.button
              type="button"
              aria-label={ciAcceptLabel(fullName)}
              data-ci-accept={fullName}
              onClick={onAccept}
              {...tapMotion(reduceMotion)}
            >
              分かったうえで進める
            </m.button>
          </Button>
          {recheck}
        </div>
      </div>
    </div>
  );
}

// 受け入れ済みと、止めて進めているときの、小さな文。押すと、受け入れたもの、受け入れた日時、「確かめ直す」、「進め方を変える」が開く。
// 開閉の形は、実行のタブの回と同じにする(右向きの矢印が下を向く)。
// 中身は一度に出し入れし、高さは外の HeightReveal が動かす。中で高さを動かすと、外の箱が後から追い、二重に動くため。
// 開閉の状態は親が持つ。進め方を変えて、受け入れ済みと止めて進めているの間で替わっても、開いたまま残すため。
function DecidedLine({
  text,
  fullName,
  findings,
  acceptedAt,
  recheck,
  open,
  onOpenChange,
  onChangeChoice,
}: {
  text: string;
  fullName: string;
  findings: readonly CiFinding[];
  acceptedAt: string | null;
  recheck: ReactNode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onChangeChoice: () => void;
}) {
  const bodyId = useId();
  const textInitial = useSwapFadeInitial(text);
  return (
    <div className="text-muted-foreground">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={() => onOpenChange(!open)}
        className="inline-flex items-center gap-1 rounded-sm transition-colors outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        {/* 進め方を変えて文が替わったら、前の文を一度に置き換え、新しい文がその場で現れる(key が文)。 */}
        {/* この行を最初に描いたときの文は動かさない(`useSwapFadeInitial`)。 */}
        <PresenceContext.Provider value={null}>
          <m.span
            key={text}
            initial={textInitial}
            animate={{ opacity: 1 }}
            transition={SELECTION_FADE}
          >
            {text}
          </m.span>
        </PresenceContext.Provider>
        {/* 開くと下を向く。動きを減らす設定では、回る動きは MotionConfig がすぐ終わらせる。 */}
        <m.span
          aria-hidden="true"
          className="inline-flex"
          initial={false}
          animate={{ rotate: open ? 90 : 0 }}
          transition={SIDEBAR_LABEL_TRANSITION}
        >
          <ChevronRightIcon className="size-3.5" />
        </m.span>
      </button>
      {/* `aria-controls` の先は、閉じている間も残す。 */}
      <div id={bodyId}>
        {open && (
          <div className="pt-1.5">
            <CiFindingList findings={findings} />
            <p className="mt-1.5 flex flex-wrap items-center gap-x-1.5">
              {acceptedAt !== null && (
                <>
                  <span>{ciAcceptedAtText(acceptedAt)}</span>
                  <span aria-hidden="true">·</span>
                </>
              )}
              {recheck}
              <span aria-hidden="true">·</span>
              {/* 「確かめ直す」と同じ、文の形のボタン。ダイアログを閉じた後のフォーカスの目印(`data-ci-accept`)を持つ。 */}
              <button
                type="button"
                onClick={onChangeChoice}
                aria-label={ciChangeChoiceLabel(fullName)}
                data-ci-accept={fullName}
                className="rounded-sm font-medium text-foreground underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
              >
                {CI_CHANGE_CHOICE_TEXT}
              </button>
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

// 出ていく間の表示は、触れなくする。押したボタンが消える前に、フォーカスが行き場を失ったと分かるようにするため(`isFocusLost`)。
function CiPresence({
  className,
  children,
}: {
  className: string;
  children: ReactNode;
}) {
  const present = useIsPresent();
  return (
    <div
      className={className}
      aria-hidden={present ? undefined : true}
      inert={!present}
    >
      {children}
    </div>
  );
}

/**
 * 登録済みのリポジトリの行の下に出す、CI の状態。
 *
 * 判断が要るときは、箱に、見つかったもの、直し方、「分かったうえで進める」と「確かめ直す」を出す。
 * 受け入れ済みと止めて進めているときは小さな文を出し、押すと、受け入れたもの、日時、「確かめ直す」、「進め方を変える」が開く。
 * 「進め方を変える」は、同じダイアログを、今の進め方を選んだ状態で開く。同じ進め方のまま「進める」を押したら、何も送らずに閉じる。
 * まだ調べていないときは、そのことと「確かめ直す」を出す。安全なら何も出さない。
 * 確かめ直せなかったときは、理由の文を添える。
 * 出入りと高さの変化は、高さごと動かす(`HeightReveal`)。状態が替わったら、前の表示を一度に置き換え、新しい表示がその場で現れる。
 * 画面を開いたときと読み直したときは、変わっていない表示を動かさない。
 */
export function CiExposureStatus({
  productId,
  repository,
}: {
  productId: string;
  repository: RepositorySummary;
}) {
  const ci = useCiExposure(productId, repository);
  const { state, findings, findingsKey, acceptedAt } = repository.ci;
  // ダイアログが見せる見つかったもの、送る鍵、選び方は、開いた時点のものに固定する。開いている間に状態が替わっても、見せたものだけを受け入れるため。
  // `current` は開いた時点の進め方。新しく受け入れるときは null。同じ進め方のまま「進める」を押したら、何も送らずに閉じる。
  const [shown, setShown] = useState<{
    readonly findings: readonly CiFinding[];
    readonly findingsKey: string;
    readonly choice: CiChoice;
    readonly current: CiChoice | null;
  }>({ findings, findingsKey, choice: "hold_ci_files", current: null });
  const [decidedOpen, setDecidedOpen] = useState(false);
  // 開いたまま残すのは、受け入れ済みと止めて進めているの間で替わるときだけである。
  // ほかの状態を通ったら閉じる。次に受け入れたとき、閉じた行から始め、フォーカスが行のリンクへ移るため。
  const decided = state === "accepted" || state === "held";
  if (!decided && decidedOpen) setDecidedOpen(false);
  const openDialog = (current: CiChoice | null) => {
    setShown({
      findings,
      findingsKey,
      choice: current ?? "hold_ci_files",
      current,
    });
    ci.dialog.setOpen(true);
  };
  const recheck = (
    <RecheckButton
      fullName={repository.fullName}
      onClick={ci.recheck}
      checking={ci.checking}
      pending={ci.pending}
    />
  );
  return (
    <>
      <AnimatePresence initial={false}>
        {state !== "safe" && (
          <HeightReveal key="ci">
            {/* 行の名前の左端(アイコンと隙間の分だけ右)に揃える。下の余白は、行の下の余白(8px)と揃える。 */}
            <CiPresence className="pr-4 pb-2 pl-11 text-[13px]">
              {/* 受け入れ済みと止めて進めているの間では、置き換えない。替わるのは文だけで、DecidedLine が文だけを置き換えるため。 */}
              <StateSwap swapKey={state === "held" ? "accepted" : state}>
                {state === "needs_decision" && (
                  <DecisionBox
                    fullName={repository.fullName}
                    findings={findings}
                    recheck={recheck}
                    onAccept={() => openDialog(null)}
                  />
                )}
                {decided && (
                  <DecidedLine
                    text={state === "held" ? CI_HELD_TEXT : CI_ACCEPTED_TEXT}
                    fullName={repository.fullName}
                    findings={findings}
                    acceptedAt={acceptedAt}
                    recheck={recheck}
                    open={decidedOpen}
                    onOpenChange={setDecidedOpen}
                    onChangeChoice={() =>
                      openDialog(state === "held" ? "hold_ci_files" : "accept")
                    }
                  />
                )}
                {state === "unchecked" && (
                  <p className="flex flex-wrap items-center gap-x-1.5 text-muted-foreground">
                    <span>{CI_UNCHECKED_TEXT}</span>
                    <span aria-hidden="true">·</span>
                    {recheck}
                  </p>
                )}
              </StateSwap>
              {/* 読み上げの領域は、理由の前から置いておく。文がないときは、場所を取らない。 */}
              <p
                role="alert"
                className={cn(
                  "text-pretty text-destructive",
                  ci.failure !== undefined && "pt-1.5",
                )}
              >
                {ci.failure !== undefined && <Phrases text={ci.failure} />}
              </p>
            </CiPresence>
          </HeightReveal>
        )}
      </AnimatePresence>
      {/* 開いている間に状態が替わっても、ダイアログを途中で外さないよう、いつも置く。 */}
      <AcceptCiExposureDialog
        findings={shown.findings}
        choice={shown.choice}
        onChoiceChange={(choice) =>
          setShown((current) => ({ ...current, choice }))
        }
        dialog={ci.dialog}
        onConfirm={() => {
          if (shown.choice !== shown.current) {
            ci.accept(shown.findingsKey, shown.choice);
          }
        }}
        onConfirmedClose={ci.focusAfterAccept}
      />
    </>
  );
}
