import { CircleCheckIcon } from "lucide-react";
import type { ReactNode } from "react";

import { BulletItem, BulletList } from "@/client/components/bullet-list";
import { Phrases } from "@/client/components/phrases";
import {
  READINESS_TEXTS,
  type ReadinessSummary,
  type ReadinessView,
  summarizeReadiness,
} from "@/client/features/work-items/lib/readiness-check";

// 結果に添える小さな1行を描く関数。入れ替える動きは、動きを持つ側(`ReadinessResult`)が決める。
// 2つ目の引数は、行の上の間隔。文の直下(`tight`)か、並びや段落の後(`loose`)か。
type RenderMeta = (
  basis: string | undefined,
  gap: "tight" | "loose",
) => ReactNode;

function PlainList({ texts }: { texts: readonly string[] }) {
  return (
    <BulletList>
      {texts.map((text, index) => (
        // 同じ文が並ぶことはあるので、位置も鍵に含める。並びは結果ごとに作り直す。
        <BulletItem key={`${index}-${text}`}>
          <Phrases text={text} />
        </BulletItem>
      ))}
    </BulletList>
  );
}

// 足りないものの見出しと、並び。ファクトリーが決めたものを先に、エージェントが書いたものを後に置く。
function MissingList({
  factory,
  agent,
}: {
  factory: readonly string[];
  agent: readonly string[];
}) {
  return (
    <>
      {factory.length > 0 && <PlainList texts={factory} />}
      {agent.length > 0 && (
        <div className={factory.length > 0 ? "mt-3" : undefined}>
          {/* エージェントが書いた文は、ファクトリーが確かめていない。入力待ちのカードと同じ言い方で、そう添える。 */}
          <p className="mb-1.5 text-xs text-muted-foreground text-pretty">
            <Phrases text={READINESS_TEXTS.agentNote} />
          </p>
          {/* エージェントの文は、Markdown としても、リンクとしても読まず、文字として出す。 */}
          <PlainList texts={agent} />
        </div>
      )}
    </>
  );
}

function Summary({
  summary,
  renderMeta,
}: {
  summary: ReadinessSummary;
  renderMeta: RenderMeta;
}) {
  switch (summary.kind) {
    case "ready":
      return (
        <>
          <p className="flex items-start gap-2 text-pretty">
            <CircleCheckIcon
              aria-hidden="true"
              className="mt-0.5 size-4 shrink-0 text-primary-text"
            />
            <span className="min-w-0">
              <Phrases text={READINESS_TEXTS.ready} />
            </span>
          </p>
          <div className="ml-6">
            {renderMeta(READINESS_TEXTS.basis, "tight")}
          </div>
        </>
      );
    case "missing":
      return (
        <>
          <h3 className="text-[13px] font-medium">
            {READINESS_TEXTS.missingHeading}
          </h3>
          <div className="mt-2">
            <MissingList factory={summary.factory} agent={summary.agent} />
          </div>
          {/* 箱の終わりの1行は、どの状態でも、入力を変えた後の印が入る所である。足りないものの結果には、ふだんは何も入らない。 */}
          {renderMeta(undefined, "loose")}
        </>
      );
    case "unjudged":
      return (
        <>
          {summary.factory.length > 0 && (
            <>
              <h3 className="text-[13px] font-medium">
                {READINESS_TEXTS.missingHeading}
              </h3>
              <div className="mt-2">
                <PlainList texts={summary.factory} />
              </div>
            </>
          )}
          <p
            className={`text-[13px] text-muted-foreground text-pretty ${summary.factory.length > 0 ? "mt-3" : ""}`}
          >
            <Phrases text={summary.note} />
          </p>
          {renderMeta(undefined, "loose")}
        </>
      );
  }
}

/**
 * 足す前の確かめの結果の、状態ごとの中身。動きと領域は持たない(`ReadinessResult`)。
 *
 * 動きの部品を読み込まない、描くだけの部品に分けてある。文の決まりを、動きから切り離して確かめるため。
 *
 * @param view 出す状態。空(`idle`)のときは、呼ばない。
 * @param renderMeta 結果に添える小さな1行を描く。引数は、入力を変えていないときに添える文(ないときは undefined)と、行の上の間隔である。
 */
export function ReadinessBody({
  view,
  renderMeta,
}: {
  view: Exclude<ReadinessView, { phase: "idle" }>;
  renderMeta: RenderMeta;
}) {
  switch (view.phase) {
    case "checking":
      return (
        <p className="text-[13px] text-muted-foreground text-pretty">
          <Phrases text={READINESS_TEXTS.checking} />
        </p>
      );
    case "busy":
      return (
        <p className="text-[13px] text-muted-foreground text-pretty">
          <Phrases text={READINESS_TEXTS.busy} />
        </p>
      );
    case "done":
      return (
        <Summary
          summary={summarizeReadiness(view.readiness)}
          renderMeta={renderMeta}
        />
      );
  }
}
