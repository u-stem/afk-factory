import { TriangleAlertIcon } from "lucide-react";
import type { ReactNode } from "react";

import { WrappedText } from "@/client/components/wrapped-text";
import { OverviewFigure } from "@/client/features/work-items/components/overview-figure";
import { OverviewSection } from "@/client/features/work-items/components/overview-heading";
import { TextLines } from "@/client/features/work-items/components/text-lines";
import {
  type DesignOverviewView,
  stepsAfterApproval,
} from "@/client/features/work-items/lib/design-overview";
import { DESIGN_OVERVIEW_TEXTS as TEXTS } from "@/shared/gate-document-text";

/**
 * 設計の要点。承認する人が、上から1回読んで判断するための1ページである。
 *
 * 並びと色は、ここで決める。青は増えるものと変わるもの、黄は人の番、赤は取り返しがつかないことで、ほかは黒と灰色にする。
 * 書くことがない欄は、見出しも出さない。どの文も、エージェントが書いた文なので、書かれたとおりの文字で出す。
 *
 * @param props `mockup` は、画面のモックアップで、図の代わりに出す。`objections` は、直していない MUST の反論。`questions` は、人が決めることか、決めたこと。`split` は、サブタスクに分ける案で、分けない設計では undefined。`fullText` は、畳んだ全文。
 */
export function DesignOverviewContent({
  overview,
  mockup,
  objections,
  questions,
  split,
  fullText,
}: {
  overview: DesignOverviewView;
  mockup: ReactNode;
  objections: ReactNode;
  questions: ReactNode;
  split: ReactNode | undefined;
  fullText: ReactNode;
}) {
  const { change } = overview;
  const cautions = [
    ...overview.cautions,
    ...(overview.rollback === null ? [] : [overview.rollback]),
  ];
  return (
    <div className="space-y-9 pt-1 pb-2">
      <div>
        <p className="text-xl/8 font-semibold text-pretty">
          <WrappedText text={overview.headline} />
        </p>
        {overview.reason !== null && (
          <p className="mt-2 text-sm/6 text-pretty text-muted-foreground">
            <WrappedText text={overview.reason} />
          </p>
        )}
      </div>
      {overview.irreversible.length > 0 && (
        <section className="rounded-xl border border-tone-caution-line bg-tone-caution-fill px-4 py-3.5">
          <h3 className="flex items-center gap-2 text-base/6 font-semibold text-tone-caution">
            <TriangleAlertIcon aria-hidden="true" className="size-4.5" />
            {TEXTS.irreversible}
          </h3>
          <ul className="mt-1.5 space-y-1 text-sm/6">
            {overview.irreversible.map((text, index) => (
              <li key={`${index}-${text}`} className="wrap-anywhere">
                <WrappedText text={text} />
              </li>
            ))}
          </ul>
        </section>
      )}
      <OverviewSection title={TEXTS.change}>
        <p className="text-sm/6 text-pretty">
          <WrappedText text={change.text} />
        </p>
        {mockup && <div className="mt-3">{mockup}</div>}
        {change.figure !== null && (
          <div className="mt-3">
            <OverviewFigure figure={change.figure} />
          </div>
        )}
      </OverviewSection>
      {cautions.length > 0 && (
        <OverviewSection title={TEXTS.cautions}>
          <TextLines items={cautions} />
        </OverviewSection>
      )}
      {objections}
      {questions}
      {split}
      <OverviewSection title={TEXTS.yourTurn} yours>
        <TextLines
          items={stepsAfterApproval(overview.yourTurn, split !== undefined)}
          numbered
        />
      </OverviewSection>
      {overview.notDoing.length > 0 && (
        <OverviewSection title={TEXTS.notDoing}>
          <TextLines items={overview.notDoing} />
        </OverviewSection>
      )}
      {overview.alternatives.length > 0 && (
        <OverviewSection title={TEXTS.alternatives}>
          <dl className="space-y-2 text-sm/6">
            {overview.alternatives.map(({ option, reason }, index) => (
              <div key={`${index}-${option}`} className="wrap-anywhere">
                <dt>
                  <WrappedText text={option} />
                </dt>
                <dd className="text-muted-foreground">
                  <WrappedText text={reason} />
                </dd>
              </div>
            ))}
          </dl>
        </OverviewSection>
      )}
      {fullText}
    </div>
  );
}
