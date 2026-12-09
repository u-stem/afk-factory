import { useId } from "react";

import { PathText } from "@/client/components/path-text";
import { Phrases } from "@/client/components/phrases";
import { TextParts } from "@/client/components/text-parts";
import { AgentMarkdown } from "@/client/features/work-items/components/agent-markdown";
import {
  reportLayoutOf,
  type ShownReport,
  titleParts,
} from "@/client/features/work-items/lib/investigation-result";
import { attemptText } from "@/client/features/work-items/lib/run-labels";
import { REPORT_TRUNCATED_TEXT } from "@/shared/run-labels";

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

// 静かな箇条書きの節(確かめていないこと、次の一手)。項目は1行の文で、`code` などの書式だけを読む。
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
            <AgentMarkdown source={item} size="item" />
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * 「調査結果」のタブの本文。調査報告を、結論、根拠、確かめていないこと、次の一手の順に、1つの文書として組む。
 *
 * - 結論: 先頭に、本文より少し大きい文字で置く。枠は付けない
 * - 根拠: 1件ごとに、題(h3)、本文(Markdown)、参照の並びを置く
 * - 確かめていないこと、次の一手: 項目がなければ、見出しごと出さない
 * - 決まった形で書けなかった報告(`unstructured`): 結論の欄の平文を、本文として出す。節の見出しは付けない
 *
 * 文はすべて、エージェントが書いたものなので、リンクを出さない(`AgentMarkdown`)。
 * 本文は、説明と同じ字組みにする。文の中身は動かさず、内側にスクロールの箱を作らない(囲みコードだけが横に流れる)。
 * 報告を書いた回が、やり直した後の回に替わっているとき(`replaced`)は、どの回の結果かを、最初に静かに添える。
 */
export function ReportView({ view }: { view: ShownReport }) {
  const layout = reportLayoutOf(view.report);
  const conclusionId = useId();
  const findingsId = useId();
  return (
    <div className="flex flex-col gap-10">
      {view.replaced && (
        <p className="text-[13px] text-pretty text-muted-foreground">
          <Phrases
            text={`${attemptText(view.attempt)}の結果です。やり直した後の回には、まだ結果がありません。`}
          />
        </p>
      )}
      {layout.kind === "unstructured" ? (
        <AgentMarkdown source={layout.text} />
      ) : (
        <>
          <section aria-labelledby={conclusionId}>
            <h2 id={conclusionId} className="sr-only">
              結論
            </h2>
            <AgentMarkdown source={layout.conclusion} size="lead" />
          </section>
          {layout.findings.length > 0 && (
            <section aria-labelledby={findingsId}>
              <SectionLabel id={findingsId}>根拠</SectionLabel>
              <ol className="mt-4 flex flex-col gap-8">
                {layout.findings.map((finding, index) => (
                  // 同じ報告からは、いつも同じ並びになるので、位置を key にしてよい。
                  <li key={`${index}-${finding.title}`}>
                    <h3 className="text-base font-semibold tracking-tight text-pretty">
                      <TextParts parts={titleParts(finding.title)} />
                    </h3>
                    <div className="mt-2">
                      <AgentMarkdown source={finding.body} />
                    </div>
                    {finding.references.length > 0 && (
                      <References items={finding.references} />
                    )}
                  </li>
                ))}
              </ol>
            </section>
          )}
          {layout.unverified.length > 0 && (
            <ListSection title="確かめていないこと" items={layout.unverified} />
          )}
          {layout.nextSteps.length > 0 && (
            <ListSection title="次の一手" items={layout.nextSteps} />
          )}
        </>
      )}
      {view.report.truncated && (
        <p className="text-[13px] text-muted-foreground">
          {REPORT_TRUNCATED_TEXT}
        </p>
      )}
    </div>
  );
}
