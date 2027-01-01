import type { ReactNode } from "react";

import { PathText } from "@/client/components/path-text";
import { Phrases } from "@/client/components/phrases";
import type { ItemOverviewView } from "@/client/features/work-items/api/work-items-api";
import { YouMark } from "@/client/features/work-items/components/overview-heading";
import {
  type DesignFigureView,
  marksAdded,
  terminalCells,
} from "@/client/features/work-items/lib/design-overview";
import { cn } from "@/client/lib/utils";
import { DESIGN_OVERVIEW_TEXTS as TEXTS } from "@/shared/gate-document-text";

type FigureView = DesignFigureView | NonNullable<ItemOverviewView["figure"]>;

type FigureOf<K extends DesignFigureView["kind"]> = Extract<
  DesignFigureView,
  { kind: K }
>;

// 印を持つ図と、持たない図の、どちらも受ける形。
type Markable<Part> = Omit<Part, "added"> & { readonly added?: boolean };

type FlowView = Pick<FigureOf<"flow">, "branches"> & {
  readonly trunk: readonly Markable<FigureOf<"flow">["trunk"][number]>[];
};

type TableView = Pick<FigureOf<"table">, "head"> & {
  readonly rows: readonly Markable<FigureOf<"table">["rows"][number]>[];
};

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
function Flow({ figure }: { figure: FlowView }) {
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
            <StepMark by={by} added={marked && added === true} />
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
function Cases({ figure }: { figure: TableView }) {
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

// すべての段が新しい流れか。段ごとの印を付けない代わりに、題で伝える。
const isAllNew = ({ trunk }: FlowView) => !marksAdded(trunk);

function figureBody(figure: FigureView): ReactNode {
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

/**
 * 変わるものを見せる図。設計の要点と、説明の要点で使う。
 *
 * 新しく増える所には、地の色と「+」の印を付ける。印を持たない説明の要点の図には、どこにも付けない。どの文も、エージェントが書いた、書かれたとおりの文字で出す。
 *
 * @param props `figure` は、どちらかの図。
 */
export function OverviewFigure({ figure }: { figure: FigureView }) {
  const allNew = figure.kind === "flow" && isAllNew(figure);
  return (
    <figure>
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
