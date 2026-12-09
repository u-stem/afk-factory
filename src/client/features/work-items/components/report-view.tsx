import { useId } from "react";

import { PathText } from "@/client/components/path-text";
import { TextParts } from "@/client/components/text-parts";
import { AgentMarkdown } from "@/client/features/work-items/components/agent-markdown";
import {
  type ReportData,
  reportLayoutOf,
  titleParts,
} from "@/client/features/work-items/lib/investigation-result";
import type { ReportConfidence } from "@/shared/api-types";
import {
  confidenceLabelText,
  REPORT_TRUNCATED_TEXT,
} from "@/shared/run-labels";

// 節の見出し。本文より小さく控えめにし、節の題としてだけ働かせる(属性の欄のラベルと同じ大きさと色)。
// 結論には付けない。結論は、報告の最初に置く答えそのものであるため(読み上げには、見出しを付ける)。
function SectionLabel({ id, children }: { id: string; children: string }) {
  return (
    <h2 id={id} className="text-[13px] font-medium text-muted-foreground">
      {children}
    </h2>
  );
}

// 根拠の参照。読んだファイルなどの名前で、リンクではない。1行に1件、コードの字体で出す。
// パスは `/` の後でだけ折り、枠より長い1つの塊だけを途中で折る(`PathText`)。
function References({ items }: { items: readonly string[] }) {
  return (
    <ul
      aria-label="参照"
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
// 結論の続きとして読めるよう、枠も色も付けない。段は文字で伝え、色では分けない。
// 理由は、バッククォートで囲んだ名前だけをコードの字体にする(根拠の題と同じ)。リンクは出さない。
// 印と理由の間の点は、見た目の区切りである。読み上げには、点の代わりに読点を読ませる。
function Confidence({
  level,
  reason,
}: {
  level: ReportConfidence;
  reason: string;
}) {
  return (
    <p className="mt-3 text-sm/relaxed text-muted-foreground">
      <span className="font-medium whitespace-nowrap text-foreground">
        {confidenceLabelText(level)}
      </span>
      <span aria-hidden="true" className="px-1.5">
        ·
      </span>
      <span className="sr-only">、</span>
      <TextParts parts={titleParts(reason)} />
    </p>
  );
}

// 静かな箇条書きの節(調べた範囲、確かめていないこと、次の一手)。項目は1行の文で、`code` などの書式だけを読む。
function ListSection({
  title,
  items,
}: {
  title: string;
  items: readonly string[];
}) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId}>
      <SectionLabel id={headingId}>{title}</SectionLabel>
      {/* 黒丸は、本文(15px、行の高さ relaxed)の1行目の中央に置く。共通の黒丸(`BulletList`)は、20px の行の高さに合わせてあるため使わない。 */}
      <ul className="mt-3 space-y-2">
        {items.map((item, index) => (
          <li
            key={`${index}-${item}`}
            className="relative pl-4 before:absolute before:top-[.8em] before:left-0.5 before:size-1 before:rounded-full before:bg-muted-foreground"
          >
            <AgentMarkdown source={item} headingBase={3} size="item" />
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * 「調査結果」のタブの本文。調査報告を、結論、根拠、調べた範囲、確かめていないこと、次の一手の順に、1つの文書として組む。
 *
 * - 結論: 先頭に、本文より少し大きい文字で置く。枠は付けない。すぐ下に、確信度と理由を、小さく静かな1行で添える(`Confidence`)
 * - 根拠: 1件ごとに、題(h3)、本文(Markdown)、参照の並びを置く。題が空の根拠は、題の見出しを付けず、本文と参照だけを置く
 * - 調べた範囲、確かめていないこと、次の一手: 項目がなければ、見出しごと出さない
 * - 決まった形で書けなかった報告(`unstructured`): 結論の欄の平文を、本文として出す。節の見出しは付けない
 *
 * 文はすべて、エージェントが書いたものなので、リンクを出さない(`AgentMarkdown`)。
 * 本文は、説明と同じ字組みにする。文の中身は動かさず、内側にスクロールの箱を作らない(囲みコードだけが横に流れる)。
 */
export function ReportView({ report }: { report: ReportData }) {
  const layout = reportLayoutOf(report);
  const conclusionId = useId();
  const findingsId = useId();
  return (
    <div className="flex flex-col gap-10">
      {layout.kind === "unstructured" ? (
        <AgentMarkdown source={layout.text} headingBase={2} />
      ) : (
        <>
          <section aria-labelledby={conclusionId}>
            <h2 id={conclusionId} className="sr-only">
              結論
            </h2>
            <AgentMarkdown
              source={layout.conclusion}
              headingBase={3}
              size="lead"
            />
            {layout.confidence !== null && (
              <Confidence
                level={layout.confidence.level}
                reason={layout.confidence.reason}
              />
            )}
          </section>
          {layout.findings.length > 0 && (
            <section aria-labelledby={findingsId}>
              <SectionLabel id={findingsId}>根拠</SectionLabel>
              <ol className="mt-4 flex flex-col gap-8">
                {layout.findings.map((finding, index) => (
                  // 同じ報告からは、いつも同じ並びになるので、位置を key にしてよい。
                  <li key={`${index}-${finding.title}`}>
                    {/* 題が空なら、見出しを付けずに本文だけを出す。空の見出しは、読み上げの見出しの一覧に、名前のない項目を作るため。 */}
                    {finding.title !== "" && (
                      <h3 className="text-base font-semibold tracking-tight text-pretty">
                        <TextParts parts={titleParts(finding.title)} />
                      </h3>
                    )}
                    <div className={finding.title === "" ? undefined : "mt-2"}>
                      {/* 本文の見出しは、題(h3)の下の段から始める。題がなければ、節の見出し(h2)の下から始める。 */}
                      <AgentMarkdown
                        source={finding.body}
                        headingBase={finding.title === "" ? 3 : 4}
                      />
                    </div>
                    {finding.references.length > 0 && (
                      <References items={finding.references} />
                    )}
                  </li>
                ))}
              </ol>
            </section>
          )}
          {layout.scope.length > 0 && (
            <ListSection title="調べた範囲" items={layout.scope} />
          )}
          {layout.unverified.length > 0 && (
            <ListSection title="確かめていないこと" items={layout.unverified} />
          )}
          {layout.nextSteps.length > 0 && (
            <ListSection title="次の一手" items={layout.nextSteps} />
          )}
        </>
      )}
      {report.truncated && (
        <p className="text-[13px] text-muted-foreground">
          {REPORT_TRUNCATED_TEXT}
        </p>
      )}
    </div>
  );
}
