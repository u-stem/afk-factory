import { TriangleAlertIcon } from "lucide-react";
import type { ReactNode } from "react";

import { PathText } from "@/client/components/path-text";
import { Phrases } from "@/client/components/phrases";
import {
  OverviewHeading,
  YouMark,
} from "@/client/features/work-items/components/overview-heading";
import {
  type DesignFigureView,
  type DesignOverviewView,
  marksAdded,
  stepsAfterApproval,
  terminalCells,
} from "@/client/features/work-items/lib/design-overview";
import { cn } from "@/client/lib/utils";
import { DESIGN_OVERVIEW_TEXTS as TEXTS } from "@/shared/gate-document-text";

type FigureOf<K extends DesignFigureView["kind"]> = Extract<
  DesignFigureView,
  { kind: K }
>;

function Section({
  title,
  yours = false,
  children,
}: {
  title: string;
  yours?: boolean;
  children: ReactNode;
}) {
  return (
    <section>
      <OverviewHeading yours={yours}>{title}</OverviewHeading>
      <div className="mt-2.5">{children}</div>
    </section>
  );
}

// 文の並び。順のあるものは番号を、ないものは点を付ける。同じ文が2つあってもよいよう、key には位置も入れる。
function Lines({
  items,
  numbered = false,
}: {
  items: readonly string[];
  numbered?: boolean;
}) {
  const List = numbered ? "ol" : "ul";
  return (
    <List className="space-y-1">
      {items.map((text, index) => (
        <li key={`${index}-${text}`} className="flex gap-2 text-sm/6">
          <span
            aria-hidden="true"
            className="w-4 shrink-0 text-muted-foreground tabular-nums"
          >
            {numbered ? (
              `${index + 1}.`
            ) : (
              <span className="mt-2.25 ml-1 block size-1.5 rounded-full bg-muted-foreground" />
            )}
          </span>
          <span className="min-w-0 wrap-anywhere">
            <Phrases text={text} />
          </span>
        </li>
      ))}
    </List>
  );
}

// 新しく増えるものの印。色だけに頼らないよう、記号で出し、読み上げには語で伝える。
function AddedMark() {
  return (
    <>
      <span aria-hidden="true">+</span>
      <span className="sr-only">{TEXTS.added}</span>
    </>
  );
}

// 出力の見本。1文字ずつ幅を付けた並びは読み上げにくいので、読み上げには、行の文をそのまま渡す。
// 印の場所は、増えた行があるときだけ空ける。
function Sample({ figure }: { figure: FigureOf<"sample"> }) {
  const marked = figure.lines.some(({ added }) => added);
  return (
    <div className="overflow-x-auto rounded-xl border bg-card py-2">
      <ul className="min-w-max font-mono text-xs/6">
        {figure.lines.map(({ text, added }, index) => (
          <li
            key={`${index}-${text}`}
            className={cn(
              "flex pr-4",
              !marked && "pl-4",
              added && "bg-tone-main-fill",
            )}
          >
            {marked && (
              <span className="w-8 shrink-0 text-center font-semibold text-tone-main select-none">
                {added && <AddedMark />}
              </span>
            )}
            <span aria-hidden="true" className="whitespace-pre">
              {terminalCells(text).map((cell, at) =>
                cell.wide ? (
                  <span key={at} className="inline-block w-[2ch]">
                    {cell.text}
                  </span>
                ) : (
                  cell.text
                ),
              )}
            </span>
            {/* 選んで写したときに、同じ行が2つ入らないようにする。 */}
            <span className="sr-only select-none">{text}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Files({ figure }: { figure: FigureOf<"files"> }) {
  return (
    <ul className="divide-y rounded-xl border bg-card">
      {figure.items.map(({ path, change, note }, index) => (
        <li
          key={`${index}-${path}`}
          className="grid grid-cols-[3.5rem_minmax(0,1fr)] gap-x-2 px-4 py-2.5 text-sm/6 md:grid-cols-[3.5rem_14rem_minmax(0,1fr)]"
        >
          <span
            className={cn(
              "text-xs/6 font-medium",
              change === "removed" ? "text-muted-foreground" : "text-tone-main",
            )}
          >
            {change === "added" && <span aria-hidden="true">+ </span>}
            {TEXTS.fileChanges[change]}
          </span>
          <span className="font-mono text-note/6 wrap-anywhere">
            <PathText text={path} />
          </span>
          <span className="text-muted-foreground max-md:col-start-2">
            <Phrases text={note} />
          </span>
        </li>
      ))}
    </ul>
  );
}

function StepMark({ by, added }: { by: "app" | "you"; added: boolean }) {
  if (by === "you") {
    return (
      <>
        <YouMark className="size-6" />
        <span className="sr-only">{TEXTS.you}</span>
      </>
    );
  }
  return (
    <span
      className={cn(
        "relative flex size-6 shrink-0 items-center justify-center rounded-full border text-sm font-semibold",
        added
          ? "border-tone-main-line bg-tone-main-fill text-tone-main"
          : "bg-card",
      )}
    >
      {added ? (
        <AddedMark />
      ) : (
        <span className="size-1.5 rounded-full bg-muted-foreground" />
      )}
    </span>
  );
}

// 流れは縦に並べる。横に並べると、折り返した所で、つながりが切れて見えるためである。
function Flow({ figure }: { figure: FigureOf<"flow"> }) {
  const { trunk, branches } = figure;
  const marked = marksAdded(trunk);
  return (
    <div className="rounded-xl border bg-card p-4">
      <ol>
        {trunk.map(({ text, by, added }, index) => (
          <li
            key={`${index}-${text}`}
            className="relative flex gap-3 pb-3 last:pb-0"
          >
            {index < trunk.length - 1 && (
              <span
                aria-hidden="true"
                className="absolute top-6 bottom-0 left-3 -ml-px border-l-2"
              />
            )}
            <StepMark by={by} added={marked && added} />
            <span className="min-w-0 text-sm/6 font-medium wrap-anywhere">
              {by === "you" && marked && added && (
                <span className="mr-2 text-tone-main">
                  <AddedMark />
                </span>
              )}
              <Phrases text={text} />
            </span>
          </li>
        ))}
      </ol>
      {branches.length > 0 && (
        <ul className="ml-3 -translate-x-px pl-6">
          {branches.map(({ when, action }, index) => (
            <li
              key={`${index}-${when}`}
              className="relative grid gap-x-4 border-b py-2.5 text-sm/6 before:absolute before:top-5.5 before:-left-6 before:w-4 before:border-t-2 before:border-border after:absolute after:top-0 after:-bottom-px after:-left-6 after:border-l-2 after:border-border last:border-b-0 last:after:bottom-auto last:after:h-5.5 md:grid-cols-[13rem_minmax(0,1fr)]"
            >
              <span className="min-w-0 wrap-anywhere text-muted-foreground">
                <Phrases text={when} />
              </span>
              <span className="min-w-0 wrap-anywhere">
                <Phrases text={action} />
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// 狭い幅では、1行を1つのまとまりにし、値の前に見出しを添える。
function Cases({ figure }: { figure: FigureOf<"table"> }) {
  const { head, rows } = figure;
  const marked = marksAdded(rows);
  return (
    <div className="overflow-hidden rounded-xl border bg-card">
      <table className="w-full text-sm/6 max-md:block">
        <thead className="border-b text-xs text-muted-foreground max-md:sr-only">
          <tr>
            {head.map((name, index) => (
              <th
                key={`${index}-${name}`}
                scope="col"
                className="px-4 py-2 text-left font-medium"
              >
                {name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y max-md:block">
          {rows.map(({ cells, added }, rowIndex) => (
            <tr
              key={`${rowIndex}-${cells[0]}`}
              className={cn(
                "max-md:block max-md:px-4 max-md:py-3",
                marked && added && "bg-tone-main-fill",
              )}
            >
              {cells.map((cell, index) => (
                <td
                  key={`${index}-${cell}`}
                  className={cn(
                    "px-4 py-2 align-top wrap-anywhere max-md:block max-md:p-0",
                    index === 0 && "font-medium",
                  )}
                >
                  {index === 0 && marked && added && (
                    <span className="mr-2 font-semibold text-tone-main">
                      <AddedMark />
                    </span>
                  )}
                  {index > 0 && (
                    <span
                      aria-hidden="true"
                      className="mr-2 text-xs text-muted-foreground md:hidden"
                    >
                      {head[index]}
                    </span>
                  )}
                  <Phrases text={cell} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function figureBody(figure: DesignFigureView): ReactNode {
  switch (figure.kind) {
    case "sample":
      return <Sample figure={figure} />;
    case "files":
      return <Files figure={figure} />;
    case "flow":
      return <Flow figure={figure} />;
    case "table":
      return <Cases figure={figure} />;
  }
}

function Figure({ figure }: { figure: DesignFigureView }) {
  const allNew = figure.kind === "flow" && !marksAdded(figure.trunk);
  return (
    <figure className="mt-3">
      <figcaption className="mb-1.5 text-xs text-muted-foreground">
        <Phrases text={`${figure.title}${allNew ? TEXTS.allNew : ""}`} />
      </figcaption>
      {figureBody(figure)}
      {figure.omits && (
        <p className="mt-1.5 text-xs text-muted-foreground">
          <Phrases
            text={figure.kind === "files" ? TEXTS.omitsFiles : TEXTS.omits}
          />
        </p>
      )}
    </figure>
  );
}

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
          <Phrases text={overview.headline} />
        </p>
        {overview.reason !== null && (
          <p className="mt-2 text-sm/6 text-pretty text-muted-foreground">
            <Phrases text={overview.reason} />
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
                <Phrases text={text} />
              </li>
            ))}
          </ul>
        </section>
      )}
      <Section title={TEXTS.change}>
        <p className="text-sm/6 text-pretty">
          <Phrases text={change.text} />
        </p>
        {mockup && <div className="mt-3">{mockup}</div>}
        {change.figure !== null && <Figure figure={change.figure} />}
      </Section>
      {cautions.length > 0 && (
        <Section title={TEXTS.cautions}>
          <Lines items={cautions} />
        </Section>
      )}
      {objections}
      {questions}
      {split}
      <Section title={TEXTS.yourTurn} yours>
        <Lines
          items={stepsAfterApproval(overview.yourTurn, split !== undefined)}
          numbered
        />
      </Section>
      {overview.notDoing.length > 0 && (
        <Section title={TEXTS.notDoing}>
          <Lines items={overview.notDoing} />
        </Section>
      )}
      {overview.alternatives.length > 0 && (
        <Section title={TEXTS.alternatives}>
          <dl className="space-y-2 text-sm/6">
            {overview.alternatives.map(({ option, reason }, index) => (
              <div key={`${index}-${option}`} className="wrap-anywhere">
                <dt>
                  <Phrases text={option} />
                </dt>
                <dd className="text-muted-foreground">
                  <Phrases text={reason} />
                </dd>
              </div>
            ))}
          </dl>
        </Section>
      )}
      {fullText}
    </div>
  );
}
