import { ChevronRightIcon } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { Fragment, type ReactNode } from "react";

import { AgentMarkdown } from "@/client/components/agent-markdown";
import { RenderGuard } from "@/client/components/render-guard";
import { WrappedText } from "@/client/components/wrapped-text";
import { DesignFold } from "@/client/features/work-items/components/design-fold";
import { DesignOverviewContent } from "@/client/features/work-items/components/design-overview-view";
import { DesignRefutationContent } from "@/client/features/work-items/components/design-refutation-view";
import { DesignSectionLabel } from "@/client/features/work-items/components/design-section-label";
import { OpenPointList } from "@/client/features/work-items/components/open-point-list";
import { OverviewHeading } from "@/client/features/work-items/components/overview-heading";
import { UnverifiedList } from "@/client/features/work-items/components/review-result-view";
import type { DesignDisclosure } from "@/client/features/work-items/hooks/use-design-disclosure";
import type { DesignOverviewView } from "@/client/features/work-items/lib/design-overview";
import { HEIGHT_REVEAL, SIDEBAR_LABEL_TRANSITION } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";
import { leftMustObjections } from "@/shared/design-refutation-text";
import {
  decisionSections,
  DESIGN_SECTION_LABELS,
  DESIGN_SECTION_TITLES,
  DESIGN_SPLIT_TEXTS,
  designLine,
  type DesignView,
  FULL_TEXT_LABELS,
  GATE_DOCUMENT_TEXTS,
  notApplicableSectionsText,
  orderedSplitChildren,
  pointsOutside,
  proposesSplit,
  QUESTION_TEXTS,
  REQUIREMENTS_SECTION_LABELS,
  requirementsLine,
  type RequirementsView,
  splitChildFactsText,
  splitCriteriaItems,
} from "@/shared/gate-document-text";
import type { GateContent } from "@/shared/gate-review";
import { decidedAnswers } from "@/shared/question-conditions";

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

// 要件の節の見出し。確認の節(`atGate`)では、設計の要点と同じ大きさにして、件数を添える。回の行では、行が件数を言うので添えない。
function RequirementsLabel({
  atGate,
  yours = false,
  count,
  children,
}: {
  atGate: boolean;
  yours?: boolean;
  count?: number;
  children: string;
}) {
  if (!atGate) return <DesignSectionLabel>{children}</DesignSectionLabel>;
  return (
    <OverviewHeading yours={yours}>
      {children}
      {count !== undefined && (
        <span className="text-sm font-normal text-muted-foreground tabular-nums">
          {count}
        </span>
      )}
    </OverviewHeading>
  );
}

// 書かれたとおりの文を並べる節。1件もなければ、見出しも出さない。
// `numbered` の節は、1から番号を付ける。設計と反証は、受け入れ条件と守る条件を、この番号で指すため。
function PlainListSection({
  label,
  items,
  atGate,
  numbered = false,
}: {
  label: string;
  items: readonly string[];
  atGate: boolean;
  numbered?: boolean;
}) {
  if (items.length === 0) return null;
  const List = numbered ? "ol" : "ul";
  return (
    <div>
      {numbered ? (
        <RequirementsLabel atGate={atGate} count={items.length}>
          {label}
        </RequirementsLabel>
      ) : (
        <RequirementsLabel atGate={atGate}>{label}</RequirementsLabel>
      )}
      <List
        className={cn(
          "text-sm/relaxed marker:text-muted-foreground",
          atGate ? "mt-2 space-y-1.5" : "mt-1 space-y-1",
          numbered ? "list-decimal pl-7 marker:tabular-nums" : "list-disc pl-5",
        )}
      >
        {items.map((item, index) => (
          // 同じ要件からは、いつも同じ並びになるので、位置を key にしてよい。
          <li key={`${index}-${item}`} className="pl-1 wrap-anywhere">
            {item}
          </li>
        ))}
      </List>
    </div>
  );
}

/**
 * 要件の中身。要約、やらないこと、決まっていない点、受け入れ条件、守る条件の順に出す。
 *
 * 人が決めることを、長い並びの前に置く。承認の操作は窓の下端に留まるので、後に置くと、読まずに押せてしまうため。
 * 受け入れ条件と守る条件は、番号を付けて並べる。要約と受け入れ条件のほかは、なければ、その節を出さない。
 * どの文も、書かれたとおりの文として出す。Markdown としては読まない。エージェントがリポジトリを読んで書いた文なので、記法を効かせない。
 * 実行の回の要件の行を開いたときと、「要件の確認」の節が、同じ並びを使う。
 *
 * @param props `requirements` は、実行の要件。`withoutQuestions` は、決まっていない点を、設計の要点の中に出しているか。`atGate` は、承認する前の確認の節か。見出しを大きくし、決まっていない点を、人が決めることとして出す。
 */
function RequirementsContent({
  requirements,
  withoutQuestions = false,
  atGate = false,
}: {
  requirements: RequirementsView;
  withoutQuestions?: boolean;
  atGate?: boolean;
}) {
  const { openQuestions } = requirements;
  return (
    <div className={cn("pt-1 pb-2", atGate ? "space-y-8" : "space-y-3")}>
      {atGate ? (
        <p className="text-base/7 text-pretty wrap-anywhere whitespace-pre-wrap">
          {requirements.summary}
        </p>
      ) : (
        <div>
          <DesignSectionLabel>
            {REQUIREMENTS_SECTION_LABELS.summary}
          </DesignSectionLabel>
          <p className="mt-0.5 text-sm/relaxed wrap-anywhere whitespace-pre-wrap">
            {requirements.summary}
          </p>
        </div>
      )}
      <PlainListSection
        label={REQUIREMENTS_SECTION_LABELS.outOfScope}
        items={requirements.outOfScope}
        atGate={atGate}
      />
      {!withoutQuestions && openQuestions.length > 0 && (
        <div>
          <RequirementsLabel atGate={atGate} yours count={openQuestions.length}>
            {atGate
              ? QUESTION_TEXTS.yours
              : REQUIREMENTS_SECTION_LABELS.openQuestions}
          </RequirementsLabel>
          <div className={atGate ? "mt-2.5" : "mt-1"}>
            <OpenPointList points={openQuestions} />
          </div>
        </div>
      )}
      <PlainListSection
        label={REQUIREMENTS_SECTION_LABELS.acceptanceCriteria}
        items={requirements.acceptanceCriteria}
        atGate={atGate}
        numbered
      />
      <PlainListSection
        label={REQUIREMENTS_SECTION_LABELS.constraints}
        items={requirements.constraints}
        atGate={atGate}
        numbered
      />
    </div>
  );
}

// 見出しを付けた、Markdown の節。
function ProseSection({ label, source }: { label: string; source: string }) {
  return (
    <div>
      <DesignSectionLabel>{label}</DesignSectionLabel>
      <div className="mt-0.5">
        <Prose source={source} />
      </div>
    </div>
  );
}

// 設計の影響の範囲と、当てはまる節。最後に、当てはまらない節の名前を1行で出す。
// 欄を足す前に保存した設計は、何も出さない。画面のモックアップは、「画面と出力」の節のすぐ下に出す。
function DesignDetailsContent({
  details,
  mockup,
}: {
  details: DesignView["details"];
  mockup: ReactNode;
}) {
  if (details === null) return null;
  const notApplicable = notApplicableSectionsText(details.sections);
  return (
    <>
      <ProseSection
        label={DESIGN_SECTION_LABELS.impact}
        source={details.impact}
      />
      {details.sections.map(({ kind, text }) => (
        <Fragment key={kind}>
          <ProseSection label={DESIGN_SECTION_TITLES[kind]} source={text} />
          {kind === "screen" && mockup}
        </Fragment>
      ))}
      {notApplicable !== undefined && (
        <DesignSectionLabel>
          <WrappedText text={notApplicable} />
        </DesignSectionLabel>
      )}
    </>
  );
}

// 設計の文。要約、方針、承認の判断に使うこと、影響の範囲、当てはまる節、変える見込みのファイルの順に出す。ファイルがなければ、その節は出さない。
function DesignText({
  design,
  mockup,
}: {
  design: DesignView;
  mockup?: ReactNode;
}) {
  return (
    <>
      <ProseSection
        label={DESIGN_SECTION_LABELS.summary}
        source={design.summary}
      />
      <ProseSection
        label={DESIGN_SECTION_LABELS.approach}
        source={design.approach}
      />
      {decisionSections(design.decision).map(({ title, items }) => (
        <ProseSection
          key={title}
          label={title}
          source={items.map((item) => `- ${item}`).join("\n")}
        />
      ))}
      <DesignDetailsContent details={design.details} mockup={mockup} />
      {design.files.length > 0 && (
        <div>
          <DesignSectionLabel>{DESIGN_SECTION_LABELS.files}</DesignSectionLabel>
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
    </>
  );
}

// 決まっていない点。1件もなければ、見出しも出さない。
function OpenQuestions({
  items,
  prominent = false,
}: {
  items: readonly string[];
  prominent?: boolean;
}) {
  if (items.length === 0) return null;
  return (
    <div>
      <DesignSectionLabel prominent={prominent}>
        {DESIGN_SECTION_LABELS.openQuestions}
      </DesignSectionLabel>
      <div className={prominent ? "mt-2" : "mt-1"}>
        <UnverifiedList items={items} />
      </div>
    </div>
  );
}

type DesignContentProps = {
  design: DesignView;
  requirements: RequirementsView | undefined;
  questions: ReactNode;
  mockup: ReactNode;
  acceptanceCriteria: readonly string[];
  disclosure: DesignDisclosure;
};

// 承認の前に見せる反証か。直さなかった MUST の反論があるときと、反証を終えられなかったか見送ったときである。
// 反証を受けていない設計だと気づかずに、承認しないようにするため。
function needsAttention(refutation: DesignView["refutation"]): boolean {
  return (
    leftMustObjections(refutation).length > 0 ||
    (refutation !== null && refutation.outcome !== "refuted")
  );
}

// 承認した設計の、問いと人の答え。答えずに承認した問いも、答えていないと分かるように出す。
function DecidedList({
  answers,
}: {
  answers: readonly DesignView["answers"][number][];
}) {
  return (
    <div>
      <DesignSectionLabel prominent>
        {QUESTION_TEXTS.decided}
      </DesignSectionLabel>
      <dl className="mt-2.5 divide-y rounded-xl border bg-card px-4">
        {answers.map(({ question, answer }, index) => (
          <div key={`${index}-${question}`} className="py-3">
            <dt className="text-note text-pretty text-muted-foreground">
              <WrappedText text={question} />
            </dt>
            <dd className="mt-0.5 text-sm/6 wrap-anywhere">
              {answer ?? QUESTION_TEXTS.skipped}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

// 決まっていない点の見せ方。確認の節では人が答える問いを、承認した後の回では人の答えを出し、どちらでもない点は、文のまま並べる。
// 点は、一緒に確かめる要件のものを先に、1つの並びにする。
function OpenPoints({
  overview,
  design,
  requirements,
  questions,
}: Pick<DesignContentProps, "design" | "requirements" | "questions"> & {
  overview: DesignOverviewView;
}) {
  const points = [
    ...(requirements?.openQuestions ?? []),
    ...design.openQuestions,
  ];
  const decided = design.answers.length > 0;
  const shown = decided || questions !== undefined;
  return (
    <>
      {questions}
      {decided && (
        <DecidedList
          answers={decidedAnswers(overview.questions, design.answers)}
        />
      )}
      <OpenQuestions
        items={shown ? pointsOutside(points, overview.questions) : points}
        prominent
      />
    </>
  );
}

// 要点の下に畳む全文。一緒に確かめる要件があれば、要件を先に置く。
// 分けない理由と、画面がない変更だという知らせと、残った問題のない反証は、判断に使わないので、ここに出す。
function DesignFullText({
  requirements,
  disclosure,
  children,
}: Pick<DesignContentProps, "requirements" | "disclosure"> & {
  children: ReactNode;
}) {
  if (requirements === undefined) {
    return (
      <DesignFold
        name="text"
        text={FULL_TEXT_LABELS.design}
        disclosure={disclosure}
      >
        <div className="space-y-3 pt-1 pb-2">{children}</div>
      </DesignFold>
    );
  }
  return (
    <DesignFold
      name="text"
      text={FULL_TEXT_LABELS.combined}
      disclosure={disclosure}
    >
      <div className="space-y-3 pt-1 pb-2">
        <div className="border-b pb-3">
          <h3 className="text-sm font-medium">
            {GATE_DOCUMENT_TEXTS.requirements.label}
          </h3>
          <RequirementsContent requirements={requirements} withoutQuestions />
        </div>
        <h3 className="text-sm font-medium">
          {GATE_DOCUMENT_TEXTS.design.label}
        </h3>
        {children}
      </div>
    </DesignFold>
  );
}

// 要点のある設計の中身。要点の並び(`DesignOverviewContent`)に、モックアップ、残った反論、問い、分ける案を入れ、全文を畳む。
function OverviewedDesign({
  overview,
  design,
  requirements,
  questions,
  mockup,
  acceptanceCriteria,
  disclosure,
}: DesignContentProps & { overview: DesignOverviewView }) {
  const splits = proposesSplit(design);
  const objected = needsAttention(design.refutation);
  const screenless = design.mockup?.outcome === "not_needed";
  const split = (
    <SplitContent
      split={design.split}
      acceptanceCriteria={acceptanceCriteria}
      disclosure={disclosure}
      prominent={splits}
    />
  );
  const refutation = (
    <DesignRefutationContent
      refutation={design.refutation}
      disclosure={disclosure}
      prominent={objected}
    />
  );
  return (
    <DesignOverviewContent
      overview={overview}
      mockup={!screenless && mockup}
      objections={objected && refutation}
      questions={
        <OpenPoints
          overview={overview}
          design={design}
          requirements={requirements}
          questions={questions}
        />
      }
      split={splits ? split : undefined}
      fullText={
        <DesignFullText requirements={requirements} disclosure={disclosure}>
          <DesignText design={design} mockup={screenless && mockup} />
          {!splits && split}
          {!objected && refutation}
        </DesignFullText>
      }
    />
  );
}

/**
 * 設計の中身。要点があれば、要点を出し、全文を畳む(`OverviewedDesign`)。
 * 要点がなければ、全文、決まっていない点、分ける案、反証の順に出す。
 *
 * 決まっていない点がなければ、その節は出さない。
 * 要約と方針と影響の範囲と節と決まっていない点は、Markdown として出す。PR 前のレビューの概要と同じ安全な経路で、リンクは押せる形にせず、画像は出さない。
 * ファイルは、書かれたとおりの文字で、等幅で出す。
 * 実行の回の設計の行を開いたときと、「設計の確認」の節が、同じ中身を使う。
 *
 * @param props `design` は、実行の設計。`requirements` は、要点の下の全文に合わせて出す要件。`questions` は、人が答える問い(`QuestionList`)。`mockup` は、画面のモックアップ。`acceptanceCriteria` は分ける案に、`disclosure` は分ける案と反証と全文に渡す(`GateDocumentContent`)。
 */
function DesignContent(props: DesignContentProps) {
  const { design, mockup, acceptanceCriteria, disclosure } = props;
  if (design.overview !== null) {
    return <OverviewedDesign {...props} overview={design.overview} />;
  }
  return (
    <div className="space-y-3 pt-1 pb-2">
      <DesignText design={design} mockup={mockup} />
      <OpenQuestions items={design.openQuestions} />
      <SplitContent
        split={design.split}
        acceptanceCriteria={acceptanceCriteria}
        disclosure={disclosure}
      />
      <DesignRefutationContent
        refutation={design.refutation}
        disclosure={disclosure}
      />
    </div>
  );
}

type SplitChildView = NonNullable<DesignView["split"]>["children"][number];

// 分ける案のサブタスクの1件。順番と題を太く、受け持つ受け入れ条件とブロック元と当てはまる節を淡く出し、押すと、説明と、受け持つ受け入れ条件の本文を開く。
// 設計の要点の中では(`prominent`)、題だけを並べ、受け持つ条件などは、開いた中に出す。承認する人が先に知りたいのは、何件に、どう分けるかだからである。
// 題は、書かれたとおりの文字で出す。説明は、要約と同じ安全な経路の Markdown で出す。
// 条件の本文は、要件の受け入れ条件と同じく、書かれたとおりの文として出す。字の大きさは、上の説明(`Prose`)に揃える。並びの印は、要件の番号にする。本文が見つからなければ、見出しごと出さない。
// 開閉は、実行の回の文書の行と同じ部品と動きである(`GateDocumentRow`)。門の画面が長くなりすぎないよう、初めは閉じておく。
// 開閉の状態は、呼ぶ側が持つ(`useDesignDisclosure`)。
function SplitChildRow({
  child,
  acceptanceCriteria,
  open,
  onToggle,
  bodyId,
  prominent,
}: {
  child: SplitChildView;
  acceptanceCriteria: readonly string[];
  open: boolean;
  onToggle: () => void;
  bodyId: string;
  prominent: boolean;
}) {
  const facts = <WrappedText text={splitChildFactsText(child)} />;
  const criteria = splitCriteriaItems(child.criteria, acceptanceCriteria);
  return (
    <li>
      <div className="-mx-2">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={onToggle}
          className="group/row flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left transition-[background-color] outline-none hover:bg-accent/60 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset active:bg-accent"
        >
          <span className="w-4 shrink-0 text-sm/5 font-medium text-muted-foreground tabular-nums">
            {child.order}.
          </span>
          <span className="min-w-0 flex-1">
            <span
              className={cn(
                "block text-sm/5 wrap-anywhere",
                !prominent && "font-medium",
              )}
            >
              {child.title}
            </span>
            {!prominent && (
              <span className="block text-xs/5 text-muted-foreground">
                {facts}
              </span>
            )}
          </span>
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
              key="split-child"
              className="overflow-clip [overflow-clip-margin:4px]"
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={HEIGHT_REVEAL}
            >
              <div className="space-y-3 pt-1 pb-2 pl-6">
                {prominent && (
                  <p className="text-xs/5 text-muted-foreground">{facts}</p>
                )}
                <Prose source={child.description} />
                {criteria.length > 0 && (
                  <div>
                    <DesignSectionLabel>
                      {DESIGN_SPLIT_TEXTS.criteria}
                    </DesignSectionLabel>
                    <ol className="mt-1 list-decimal space-y-1 pl-6 text-note/relaxed text-pretty marker:text-muted-foreground marker:tabular-nums">
                      {criteria.map(({ number, text }) => (
                        <li
                          key={number}
                          value={number}
                          className="wrap-anywhere"
                        >
                          {text}
                        </li>
                      ))}
                    </ol>
                  </div>
                )}
              </div>
            </m.div>
          )}
        </AnimatePresence>
      </div>
    </li>
  );
}

/**
 * 設計の分ける案。設計の文書の後に出す。
 *
 * サブタスクに分ける案は、サブタスクを順番の順の番号付きの並びにする(`SplitChildRow`)。
 * 分けない案は、分けない理由を1つの段落で出す。理由がなければ、何も出さない。
 * 案の欄のない設計(今までに保存した設計)は、何も出さない。
 */
function SplitContent({
  split,
  acceptanceCriteria,
  disclosure,
  prominent = false,
}: {
  split: DesignView["split"];
  acceptanceCriteria: readonly string[];
  disclosure: DesignDisclosure;
  prominent?: boolean;
}) {
  if (split === null) return null;
  if (split.children.length === 0) {
    return split.noSplitReason === "" ? null : (
      <div>
        <DesignSectionLabel>
          {DESIGN_SPLIT_TEXTS.noSplitReason}
        </DesignSectionLabel>
        <p className="mt-0.5 text-sm/relaxed wrap-anywhere whitespace-pre-wrap">
          {split.noSplitReason}
        </p>
      </div>
    );
  }
  return (
    <div>
      <DesignSectionLabel prominent={prominent}>
        {prominent
          ? DESIGN_SPLIT_TEXTS.prominentHeading(split.children.length)
          : DESIGN_SPLIT_TEXTS.heading}
      </DesignSectionLabel>
      <ol className={cn("space-y-0.5", prominent ? "mt-2" : "mt-1")}>
        {orderedSplitChildren(split).map((child) => (
          <SplitChildRow
            key={child.order}
            child={child}
            acceptanceCriteria={acceptanceCriteria}
            open={disclosure.isOpen(child.order)}
            onToggle={disclosure.toggleOf(child.order)}
            bodyId={disclosure.bodyIdOf(child.order)}
            prominent={prominent}
          />
        ))}
      </ol>
    </div>
  );
}

/**
 * 要件か設計の中身を、文書に合わせて出す。
 *
 * 実行の回の行を開いたときと、「要件の確認」「設計の確認」の節が、同じ中身を使う。
 *
 * @param props `document` は文書の名前、`content` はその文書。`requirements` は、設計と一緒に確かめる要件で、要点のある設計だけが使う。`questions` は、人が答える問い(`QuestionList`)で、確認の節だけが渡す。`mockup` は、設計に添えた画面のモックアップ(`DesignMockup`)。`acceptanceCriteria` は、設計が前提にした要件の受け入れ条件(`criteriaOfDesign`)で、分ける案のサブタスクを開いたときに出す。`disclosure` は、設計の分ける案のサブタスクの説明と、反証の反論と、全文の開閉(`useDesignDisclosure`)。`atGate` は、承認を求めている文書か。要件だけが使う。
 */
export function GateDocumentContent({
  atGate = false,
  requirements,
  questions,
  mockup,
  acceptanceCriteria,
  disclosure,
  ...props
}: GateContent & {
  atGate?: boolean;
  requirements?: RequirementsView | undefined;
  questions?: ReactNode;
  mockup?: ReactNode;
  acceptanceCriteria: readonly string[];
  disclosure: DesignDisclosure;
}) {
  switch (props.document) {
    case "requirements":
      return (
        <RequirementsContent requirements={props.content} atGate={atGate} />
      );
    case "design":
      return (
        <DesignContent
          design={props.content}
          requirements={requirements}
          questions={questions}
          mockup={mockup}
          acceptanceCriteria={acceptanceCriteria}
          disclosure={disclosure}
        />
      );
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
 * @param props `document` と `content` は、実行の文書。`approvedText` は、承認した事実の文(`approvedTextOf`)。承認していなければ省く。`bodyId` は、開く中身の `id` で、ボタンの `aria-controls` が指す。`open` は中身が開いているか。`onToggle` は、行を押したときに呼ぶ。`mockup` と `acceptanceCriteria` と `disclosure` は、設計の中身に使う(`GateDocumentContent`)。
 */
export function GateDocumentRow({
  approvedText,
  bodyId,
  open,
  onToggle,
  mockup,
  acceptanceCriteria,
  disclosure,
  ...document
}: GateContent & {
  approvedText?: string | undefined;
  bodyId: string;
  open: boolean;
  onToggle: () => void;
  mockup?: ReactNode;
  acceptanceCriteria: readonly string[];
  disclosure: DesignDisclosure;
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
            <WrappedText text={lineOf(document)} />
            {approvedText !== undefined && (
              // 承認した事実は、行の文より控えめに、同じ行の後ろに添える。
              // 区切りの「·」は、承認の文と同じ文に入れる。行の終わりに「·」だけが残らず、承認の文と一緒に次の行へ移る(`splitKeptParts`)。
              <span className="text-muted-foreground">
                {" "}
                <WrappedText text={`· ${approvedText}`} />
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
              <GateDocumentContent
                {...document}
                mockup={mockup}
                acceptanceCriteria={acceptanceCriteria}
                disclosure={disclosure}
              />
            </m.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
