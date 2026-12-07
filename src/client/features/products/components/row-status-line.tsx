import { ChevronRightIcon } from "lucide-react";
import { m } from "motion/react";
import { type ReactNode, useId } from "react";

import { Phrases } from "@/client/components/phrases";
import { StateSwap } from "@/client/components/state-swap";
import { SIDEBAR_LABEL_TRANSITION } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

// 文の後に、操作のボタンを間を空けて並べる。狭い幅では、ボタンを次の行へ折り返す。
function StatusActions({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return (
    <p className={cn("flex flex-wrap items-center gap-x-2 gap-y-1", className)}>
      {children}
    </p>
  );
}

/** 文字だけでない1行の小さな文(リンクを含む文など)。`key` は、文が替わったかを見分ける鍵である。 */
type RowStatusText = { readonly key: string; readonly node: ReactNode };

/** 1行の小さな文を押して開く中身。 */
type RowStatusDetails = {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** 開いた中の頭に置く、並びが何かを言う文。なければ置かない。 */
  readonly lead?: string;
  /** 開いた中に出すもの。 */
  readonly body: ReactNode;
  /** 本文の下に置く、記録の文(日時など)。なければ置かない。 */
  readonly note?: string | undefined;
  /** 記録の文の下に、別の行で並べる、`xs` の操作のボタン(`RowActionButton`)。なければ置かない。 */
  readonly actions?: ReactNode;
};

/**
 * 押すと中身を開閉する、控えめな文のボタン。文の右に右向きの矢印を付け、開くと矢印が下を向く(実行のタブの回と同じ)。
 *
 * `controls` は、開閉する中身の要素の ID。中身の要素は、閉じている間も残す。
 */
export function RowDisclosureButton({
  open,
  controls,
  onToggle,
  children,
}: {
  open: boolean;
  controls: string;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-controls={controls}
      onClick={onToggle}
      className="inline-flex items-center gap-1 rounded-sm text-left text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
    >
      {children}
      {/* 動きを減らす設定では、回る動きは MotionConfig がすぐ終わらせる。 */}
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
  );
}

/**
 * 一覧の行の下に出す、1行の小さな文。判断が要らない行の状態を出す。行の中身のすぐ下、帯より上に置く。
 *
 * 文は 13px の控えめな色にし、行の名前の左端に揃える。
 * `text` は、文字の文か、リンクを含む文などの要素と、その鍵である。要素の文も `Phrases` を通して渡す。
 * `actions` は、文の後に間を空けて並べる、`xs` の操作のボタン(`RowActionButton`)。
 * `details` があれば、文を押すと中身が開く。開くと、右向きの矢印が下を向く(実行のタブの回と同じ)。
 * `details` と `actions` の両方があれば、`actions` を開閉の矢印の後に並べ、閉じていても出す。
 * 開いた中は、左に細い線(1px)を引いた1つのまとまりにする。枠で囲まないのは、行の箱の中に枠線付きの箱を入れ子にしないため。
 * まとまりの中は、頭の文(`lead`)、本文、記録の文(`note`)、操作の順に、上から並べる。操作は、記録の文と別の行に置く。
 * 中身は一度に出し入れし、高さは外の `HeightReveal` が動かす。中で高さを動かすと、外の箱が後から追い、二重に動くため。
 * 文が替わったら、前の文を一度に置き換え、新しい文がその場で現れる(`StateSwap`)。最初に描いたときの文は動かさない。
 */
export function RowStatusLine({
  text,
  actions,
  details,
}: {
  text: string | RowStatusText;
  actions?: ReactNode;
  details?: RowStatusDetails;
}) {
  const bodyId = useId();
  const label = (
    <StateSwap as="span" swapKey={typeof text === "string" ? text : text.key}>
      {typeof text === "string" ? <Phrases text={text} /> : text.node}
    </StateSwap>
  );
  const head =
    details === undefined ? (
      label
    ) : (
      <RowDisclosureButton
        open={details.open}
        controls={bodyId}
        onToggle={() => details.onOpenChange(!details.open)}
      >
        {label}
      </RowDisclosureButton>
    );
  return (
    // 下の余白は、行の下の余白(8px)と揃える。後に帯が続いても、帯の区切り線に接しないため。
    // 行の高さは、帯と揃える。中の文は `Phrases` を通すので、包む側で `text-pretty` を付ける。
    <div className="pr-4 pb-2 pl-11 text-[13px] leading-5 text-pretty text-muted-foreground">
      {details !== undefined && actions === undefined ? (
        head
      ) : (
        <StatusActions>
          {head}
          {actions}
        </StatusActions>
      )}
      {details !== undefined && (
        // `aria-controls` の先は、閉じている間も残す。
        <div id={bodyId}>
          {details.open && (
            <div className="mt-1.5 border-l border-border pl-3">
              {details.lead !== undefined && (
                <p className="text-foreground">
                  <Phrases text={details.lead} />
                </p>
              )}
              <div
                className={details.lead === undefined ? undefined : "mt-1.5"}
              >
                {details.body}
              </div>
              {details.note !== undefined && (
                <p className="mt-1.5">
                  <Phrases text={details.note} />
                </p>
              )}
              {details.actions !== undefined && (
                <StatusActions className="mt-1.5">
                  {details.actions}
                </StatusActions>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
