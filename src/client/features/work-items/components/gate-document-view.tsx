import { ChevronRightIcon } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import type { ReactNode } from "react";

import { Phrases } from "@/client/components/phrases";
import { RenderGuard } from "@/client/components/render-guard";
import { AgentMarkdown } from "@/client/features/work-items/components/agent-markdown";
import { UnverifiedList } from "@/client/features/work-items/components/review-result-view";
import type { GateContent } from "@/client/features/work-items/lib/gate-review";
import { HEIGHT_REVEAL, SIDEBAR_LABEL_TRANSITION } from "@/client/lib/motion";
import {
  DESIGN_SECTION_LABELS,
  designLine,
  type DesignView,
  REQUIREMENTS_SECTION_LABELS,
  requirementsLine,
  type RequirementsView,
} from "@/shared/gate-document-text";

// 開いた中身の節の名前。文字を小さく、薄くして、本文と見分ける(PR 前のレビューの節の名前と同じ字組み)。
function Caption({ children }: { children: ReactNode }) {
  return <p className="text-xs text-muted-foreground">{children}</p>;
}

// エージェントが書いた Markdown の文を、安全な経路で出す。描画に失敗したときは、文字のまま出す。
function Prose({ source }: { source: string }) {
  return (
    <RenderGuard
      resetKey={source}
      fallback={
        <p className="text-sm/relaxed wrap-anywhere whitespace-pre-wrap">
          {source}
        </p>
      }
    >
      <AgentMarkdown source={source} headingBase={4} size="card" />
    </RenderGuard>
  );
}

/**
 * 要件の中身。要約、受け入れ条件、対象外、決まっていない点の順に出す。
 *
 * 受け入れ条件は、1件を1つの項目として並べる。対象外と決まっていない点がなければ、その節は出さない。
 * 要約と受け入れ条件と対象外は、書かれたとおりの文として出す。Markdown としては読まない。エージェントがリポジトリを読んで書いた文なので、記法を効かせない。
 * 決まっていない点は、設計と同じ一覧(`UnverifiedList`)で出す。
 * 実行の回の要件の行を開いたときと、「要件の確認」の節が、同じ中身を使う。
 *
 * @param props `requirements` は、実行の要件。
 */
function RequirementsContent({
  requirements,
}: {
  requirements: RequirementsView;
}) {
  return (
    <div className="space-y-3 pt-1 pb-2">
      <div>
        <Caption>{REQUIREMENTS_SECTION_LABELS.summary}</Caption>
        <p className="mt-0.5 text-sm/relaxed wrap-anywhere whitespace-pre-wrap">
          {requirements.summary}
        </p>
      </div>
      <div>
        <Caption>{REQUIREMENTS_SECTION_LABELS.acceptanceCriteria}</Caption>
        <ul className="mt-1 list-disc space-y-1 pl-5 text-sm/relaxed marker:text-muted-foreground">
          {requirements.acceptanceCriteria.map((criterion, index) => (
            // 同じ要件からは、いつも同じ並びになるので、位置を key にしてよい。
            <li key={`${index}-${criterion}`} className="wrap-anywhere">
              {criterion}
            </li>
          ))}
        </ul>
      </div>
      {requirements.outOfScope.length > 0 && (
        <div>
          <Caption>{REQUIREMENTS_SECTION_LABELS.outOfScope}</Caption>
          <ul className="mt-1 list-disc space-y-1 pl-5 text-sm/relaxed marker:text-muted-foreground">
            {requirements.outOfScope.map((item, index) => (
              <li key={`${index}-${item}`} className="wrap-anywhere">
                {item}
              </li>
            ))}
          </ul>
        </div>
      )}
      {requirements.openQuestions.length > 0 && (
        <div>
          <Caption>{REQUIREMENTS_SECTION_LABELS.openQuestions}</Caption>
          <div className="mt-1">
            <UnverifiedList items={requirements.openQuestions} />
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * 設計の中身。要約、方針、変える見込みのファイル、決まっていない点の順に出す。
 *
 * ファイルと決まっていない点がなければ、その節は出さない。
 * 要約と方針と決まっていない点は、Markdown として出す。PR 前のレビューの概要と同じ安全な経路で、リンクは押せる形にせず、画像は出さない。
 * ファイルは、書かれたとおりの文字で、等幅で出す。
 * 実行の回の設計の行を開いたときと、「設計の確認」の節が、同じ中身を使う。
 *
 * @param props `design` は、実行の設計。
 */
function DesignContent({ design }: { design: DesignView }) {
  return (
    <div className="space-y-3 pt-1 pb-2">
      <div>
        <Caption>{DESIGN_SECTION_LABELS.summary}</Caption>
        <div className="mt-0.5">
          <Prose source={design.summary} />
        </div>
      </div>
      <div>
        <Caption>{DESIGN_SECTION_LABELS.approach}</Caption>
        <div className="mt-0.5">
          <Prose source={design.approach} />
        </div>
      </div>
      {design.files.length > 0 && (
        <div>
          <Caption>{DESIGN_SECTION_LABELS.files}</Caption>
          <ul className="mt-1 space-y-1">
            {design.files.map((file, index) => (
              // 同じ設計からは、いつも同じ並びになるので、位置を key にしてよい。
              <li
                key={`${index}-${file}`}
                className="font-mono text-xs/5 wrap-anywhere"
              >
                {file}
              </li>
            ))}
          </ul>
        </div>
      )}
      {design.openQuestions.length > 0 && (
        <div>
          <Caption>{DESIGN_SECTION_LABELS.openQuestions}</Caption>
          <div className="mt-1">
            <UnverifiedList items={design.openQuestions} />
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * 要件か設計の中身を、文書に合わせて出す。
 *
 * 実行の回の行を開いたときと、「要件の確認」「設計の確認」の節が、同じ中身を使う。
 *
 * @param props `document` は文書の名前、`content` はその文書。
 */
export function GateDocumentContent(props: GateContent) {
  switch (props.document) {
    case "requirements":
      return <RequirementsContent requirements={props.content} />;
    case "design":
      return <DesignContent design={props.content} />;
  }
}

// 行の文は、ファクトリーが数えた件数だけである。文書の中身は、エージェントが書いた文なので、入れない。
function lineOf(props: GateContent): string {
  switch (props.document) {
    case "requirements":
      return requirementsLine(props.content);
    case "design":
      return designLine(props.content);
  }
}

/**
 * 実行の回に出す、要件か設計の行。文書を記録したことを1行で出し、行を押すと、文書を読める。
 *
 * 行の文は、ファクトリーが数えた件数だけである(`requirementsLine`、`designLine`)。中身は、エージェントが書いた文である。
 * 人が承認した文書には、行に、承認した時刻を添える(`approvedText`)。
 * 開くと、文書の中身を出す(`GateDocumentContent`)。
 * 開閉は、PR 前のレビューの行と同じ動きである(`HEIGHT_REVEAL`、`SIDEBAR_LABEL_TRANSITION`)。
 * 開閉の状態は、呼ぶ側が持つ(`RunGateDocument`)。
 *
 * @param props `document` と `content` は、実行の文書。`approvedText` は、承認した事実の文(`approvedTextOf`)。承認していなければ省く。`bodyId` は、開く中身の `id` で、ボタンの `aria-controls` が指す。`open` は中身が開いているか。`onToggle` は、行を押したときに呼ぶ。
 */
export function GateDocumentRow({
  approvedText,
  bodyId,
  open,
  onToggle,
  ...document
}: GateContent & {
  approvedText?: string | undefined;
  bodyId: string;
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <div>
      <div className="-mx-2">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={onToggle}
          className="group/row flex w-full items-start gap-2 rounded-md px-2 py-2 text-left transition-[background-color] outline-none hover:bg-accent/60 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset active:bg-accent"
        >
          <span className="min-w-0 flex-1 text-sm/5 text-pretty">
            <Phrases text={lineOf(document)} />
            {approvedText !== undefined && (
              // 承認した事実は、行の文より控えめに、同じ行の後ろに添える。
              // 区切りの「·」は、承認の文と同じ文に入れる。行の終わりに「·」だけが残らず、承認の文と一緒に次の行へ移る(`splitKeptTogether`)。
              <span className="text-muted-foreground">
                {" "}
                <Phrases text={`· ${approvedText}`} />
              </span>
            )}
          </span>
          {/* 開くと下を向く。動きを減らす設定では、回る動きは MotionConfig がすぐ終わらせる。 */}
          <m.span
            aria-hidden="true"
            className="inline-flex h-5 shrink-0 items-center text-muted-foreground"
            initial={false}
            animate={{ rotate: open ? 90 : 0 }}
            transition={SIDEBAR_LABEL_TRANSITION}
          >
            <ChevronRightIcon className="size-4" />
          </m.span>
        </button>
      </div>
      {/* `aria-controls` の先は、閉じている間も残す。 */}
      <div id={bodyId}>
        <AnimatePresence initial={false}>
          {open && (
            <m.div
              key="gate-document"
              // はみ出しは切るが、切る縁を外へ広げ、リンクのフォーカスの輪を切らない。
              className="overflow-clip [overflow-clip-margin:4px]"
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={HEIGHT_REVEAL}
            >
              <GateDocumentContent {...document} />
            </m.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
