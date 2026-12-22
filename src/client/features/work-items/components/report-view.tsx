import { type ComponentType, memo, type ReactNode } from "react";

import { PathText } from "@/client/components/path-text";
import { TextParts } from "@/client/components/text-parts";
import { AgentMarkdown } from "@/client/features/work-items/components/agent-markdown";
import { proseHeadingClassName } from "@/client/features/work-items/components/markdown-prose";
import {
  type AuditDefectSource,
  type ProductFinding,
  productFindingOf,
  sameDefectSource,
} from "@/client/features/work-items/lib/audit-finding-defect";
import {
  type ReportData,
  reportLayoutOf,
  sameReport,
  titleParts,
} from "@/client/features/work-items/lib/investigation-result";
import {
  findingId,
  hasOverviewChapter,
  REPORT_IDS,
} from "@/client/features/work-items/lib/report-outline";
import { cn } from "@/client/lib/utils";
import type { ReportConfidence } from "@/shared/api-types";
import { INVESTIGATION_REPORT_HEADINGS } from "@/shared/investigation-report-text";
import {
  confidenceLabelText,
  REPORT_TRUNCATED_TEXT,
} from "@/shared/run-labels";

// 見出しは、移動先として、キーボードの止まり先にはしないが、フォーカスは受ける(`tabIndex={-1}`)。
// 目次から移ったとき、続きの Tab が、その見出しの次から始まるようにするため。
// 上の余白(scroll-mt-6)は、右の欄の貼り付く位置(`Page` の `top-6`)と同じにする。移動した見出しが、画面の上端に貼り付かないため。
const HEADING_BASE = "scroll-mt-6 focus:outline-none";

// 章の見出し(h2)。説明の `##` と同じ字組み。章の間は、章を囲む節(`Chapter`)が取るので、上の余白は持たない。
function ChapterHeading({ id, children }: { id: string; children: string }) {
  return (
    <h2
      id={id}
      tabIndex={-1}
      className={cn(proseHeadingClassName(2), "mt-0", HEADING_BASE)}
    >
      {children}
    </h2>
  );
}

// 章の中の節の見出し(h3)。説明の `###` と同じ字組み。
function SubHeading({ id, children }: { id: string; children: ReactNode }) {
  return (
    <h3
      id={id}
      tabIndex={-1}
      className={cn(proseHeadingClassName(3), HEADING_BASE, "text-pretty")}
    >
      {children}
    </h3>
  );
}

// 章。見出しの `id` を、節の名前に結ぶ。章と章の間は、調査内容の1件と1件の間(見出しの余白)より広く取る。
// 節の上の余白は、先頭の章では持たない(`ReportView` の `first:mt-0`)。
function Chapter({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="mt-12 first:mt-0">
      <ChapterHeading id={id}>{title}</ChapterHeading>
      {children}
    </section>
  );
}

// 調査内容の参照。読んだファイルなどの名前で、リンクではない。1行に1件、コードの字体で出す。
// パスは `/` の後でだけ折り、枠より長い1つの塊だけを途中で折る(`PathText`)。
// 本文の補足(出典)なので、本文より小さく控えめにする。
function References({ items }: { items: readonly string[] }) {
  return (
    <ul
      aria-label={INVESTIGATION_REPORT_HEADINGS.references}
      className="mt-3 flex flex-col gap-1 font-mono text-xs/5 text-muted-foreground"
    >
      {items.map((reference, index) => (
        // 同じ並びからは、いつも同じ並びになるので、位置を key にしてよい。
        <li key={`${index}-${reference}`} className="min-w-0 wrap-anywhere">
          <PathText text={reference} />
        </li>
      ))}
    </ul>
  );
}

// 結論の下の、確信度の1行。「確信度: 中」の印は、ファクトリーが決める固定の文字で、理由は、エージェントが書いた1行の文である。
// 理由がなければ、印だけを出す(点も、読点も付けない)。
// 結論の続きとして読めるよう、枠も色も付けない。段は文字で伝え、色では分けない。
// 本文と同じ大きさで、理由は控えめな色にする。上の余白は、説明の段落と同じ(`.75em`)。
// 理由は、バッククォートで囲んだ名前だけをコードの字体にする(調査内容の題と同じ)。リンクは出さない。
// 印と理由の間の点は、見た目の区切りである。読み上げには、点の代わりに読点を読ませる。
function Confidence({
  level,
  reason,
}: {
  level: ReportConfidence;
  reason: string | null;
}) {
  return (
    <p className="mt-[.75em] text-muted-foreground">
      <span className="font-medium whitespace-nowrap text-foreground">
        {confidenceLabelText(level)}
      </span>
      {reason !== null && (
        <>
          <span aria-hidden="true" className="px-1.5">
            ·
          </span>
          <span className="sr-only">、</span>
          <TextParts parts={titleParts(reason)} />
        </>
      )}
    </p>
  );
}

/** 指摘の後に置く、不具合の項目を足す操作に渡す値。 */
export type DefectButtonProps = {
  readonly source: AuditDefectSource;
  readonly finding: ProductFinding;
  /** 調査内容の中の、何件目の指摘か。1 から。 */
  readonly findingNumber: number;
  /** 指摘の見出しの `id`。操作の説明にする。 */
  readonly describedBy: string;
};

/** 元の項目を指せる監査の調査結果に、指摘ごとに置く操作。 */
export type DefectAction = {
  readonly source: AuditDefectSource;
  // ボタンは呼ぶ側が渡す。ここから読み込むと、トーストなど、画面の状態まで読み込むことになる。
  readonly Button: ComponentType<DefectButtonProps>;
};

// 直す所がプロダクトのコードの、読める指摘にだけ、操作を置く。
function FindingDefect({
  action: { source, Button },
  finding,
  index,
}: {
  action: DefectAction;
  finding: Parameters<typeof productFindingOf>[0];
  index: number;
}) {
  const read = productFindingOf(finding);
  if (read === undefined) return null;
  return (
    <Button
      source={source}
      finding={read}
      findingNumber={index + 1}
      describedBy={findingId(index)}
    />
  );
}

// 静かな箇条書きの節(調べた範囲、確かめていないこと、次の一手)。章の中の節で、見出しは h3。項目は1行の文で、`code` などの書式だけを読む。
function ListSection({
  id,
  title,
  items,
}: {
  id: string;
  title: string;
  items: readonly string[];
}) {
  return (
    <>
      <SubHeading id={id}>{title}</SubHeading>
      {/* 黒丸は、本文(15px、行の高さ relaxed)の1行目の中央に置く。共通の黒丸(`BulletList`)は、20px の行の高さに合わせてあるため使わない。 */}
      <ul className="space-y-2">
        {items.map((item, index) => (
          <li
            key={`${index}-${item}`}
            className="relative pl-4 before:absolute before:top-[.8em] before:left-0.5 before:size-1 before:rounded-full before:bg-muted-foreground"
          >
            <AgentMarkdown source={item} headingBase={4} size="item" />
          </li>
        ))}
      </ul>
    </>
  );
}

/**
 * 「調査結果」のタブの本文。調査報告を、概要、結論、調査内容の3つの章に、1つの文書として組む。
 *
 * 見出しは、説明の Markdown と同じ字組みにする(`proseHeadingClassName`)。章は h2、章の中の節は h3 である。
 * 見出し以外の文字は、すべて説明の本文と同じ大きさ(15px)である。参照だけが、出典として小さい。
 *
 * - 概要: 何を聞かれ、何を調べたか。本文の下に、調べた範囲(h3)を置く。どちらもなければ、章ごと出さない
 * - 結論: 答え。すぐ下に、確信度と理由を1行で添える(`Confidence`)。その下に、確かめていないこと(h3)と、次の一手(h3)を置く
 * - 調査内容: 1件ごとに、題(h3)、本文(Markdown)、参照の並びを置く。題が空の件は、題の見出しを付けず、本文と参照だけを置く。件がなければ、章ごと出さない
 * - 項目のない節は、見出しごと出さない
 * - `defect` があれば(元の項目を指せる監査)、直す所がプロダクトのコードの指摘の後に、「不具合の項目を足す」を置く
 * - 決まった形で書けなかった報告(`unstructured`): 結論の欄の平文を、本文として出す。章の見出しは付けない
 *
 * 見出しの `id` は、目次の移動先と現在地の印に使う(`REPORT_IDS`、`findingId`)。
 * 文はすべて、エージェントが書いたものなので、リンクを出さない(`AgentMarkdown`)。
 * 本文は、説明と同じ字組みにする。文の中身は動かさず、内側にスクロールの箱を作らない(囲みコードだけが横に流れる)。
 *
 * Markdown の組み立ては重い。報告の中身と `defect.source` の中身が同じ間は、描き直さない(`sameReport`、`sameDefectSource`)。
 * 親が、スクロールの現在地や、分ごとの時計で描き直されても、ここには届かない。
 */
export const ReportView = memo(
  function ReportView({
    report,
    defect,
  }: {
    report: ReportData;
    defect?: DefectAction | undefined;
  }) {
    const layout = reportLayoutOf(report);
    return (
      // 見出しの大きさ(em)は、この箱の本文の大きさに対する比である。
      <div className="text-[15px]/relaxed">
        {layout.kind === "unstructured" ? (
          <AgentMarkdown source={layout.text} headingBase={2} />
        ) : (
          <>
            {hasOverviewChapter(layout) && (
              <Chapter
                id={REPORT_IDS.overview}
                title={INVESTIGATION_REPORT_HEADINGS.overview}
              >
                {layout.overview !== "" && (
                  <AgentMarkdown source={layout.overview} headingBase={3} />
                )}
                {layout.scope.length > 0 && (
                  <ListSection
                    id={REPORT_IDS.scope}
                    title={INVESTIGATION_REPORT_HEADINGS.scope}
                    items={layout.scope}
                  />
                )}
              </Chapter>
            )}
            <Chapter
              id={REPORT_IDS.conclusion}
              title={INVESTIGATION_REPORT_HEADINGS.conclusion}
            >
              <AgentMarkdown source={layout.conclusion} headingBase={3} />
              {layout.confidence !== null && (
                <Confidence
                  level={layout.confidence.level}
                  reason={layout.confidence.reason}
                />
              )}
              {layout.unverified.length > 0 && (
                <ListSection
                  id={REPORT_IDS.unverified}
                  title={INVESTIGATION_REPORT_HEADINGS.unverified}
                  items={layout.unverified}
                />
              )}
              {layout.nextSteps.length > 0 && (
                <ListSection
                  id={REPORT_IDS.nextSteps}
                  title={INVESTIGATION_REPORT_HEADINGS.nextSteps}
                  items={layout.nextSteps}
                />
              )}
            </Chapter>
            {layout.findings.length > 0 && (
              <Chapter
                id={REPORT_IDS.findings}
                title={INVESTIGATION_REPORT_HEADINGS.findings}
              >
                <ol>
                  {layout.findings.map((finding, index) => (
                    // 同じ報告からは、いつも同じ並びになるので、位置を key にしてよい。
                    <li key={`${index}-${finding.title}`}>
                      {/* 題が空なら、見出しを付けずに本文だけを出す。空の見出しは、読み上げの見出しの一覧に、名前のない項目を作るため。 */}
                      {finding.title !== "" && (
                        <SubHeading id={findingId(index)}>
                          <TextParts parts={titleParts(finding.title)} />
                        </SubHeading>
                      )}
                      {/* 本文の見出しは、題(h3)の下の段(h4)から始める。題がなければ、章の見出し(h2)の下(h3)から始める。 */}
                      <AgentMarkdown
                        source={finding.body}
                        headingBase={finding.title === "" ? 3 : 4}
                      />
                      {finding.references.length > 0 && (
                        <References items={finding.references} />
                      )}
                      {defect !== undefined && (
                        <FindingDefect
                          action={defect}
                          finding={finding}
                          index={index}
                        />
                      )}
                    </li>
                  ))}
                </ol>
              </Chapter>
            )}
          </>
        )}
        {report.truncated && (
          <p className="mt-12 text-muted-foreground">{REPORT_TRUNCATED_TEXT}</p>
        )}
      </div>
    );
  },
  (before, after) =>
    sameReport(before.report, after.report) &&
    sameDefectSource(before.defect?.source, after.defect?.source),
);
