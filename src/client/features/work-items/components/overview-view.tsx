import { ArrowDownIcon, ArrowRightIcon } from "lucide-react";
import type { ReactNode } from "react";

import { DiagramSlot } from "@/client/components/diagram-slot";
import { Phrases } from "@/client/components/phrases";
import type { WorkItemDetail } from "@/client/features/work-items/api/work-items-api";
import { DesignSectionLabel } from "@/client/features/work-items/components/design-section-label";
import { cn } from "@/client/lib/utils";

/** 図解。API のタスクの `overview` である。設計の図解も、同じ欄を持つ。 */
export type OverviewView = NonNullable<WorkItemDetail["overview"]>;

type OverviewBlockView = OverviewView["blocks"][number];

type ChangeLabels = { readonly before: string; readonly after: string };

type Mark = { readonly text: string; readonly tone: Tone };
type BlockOf<K extends OverviewBlockView["kind"]> = Extract<
  OverviewBlockView,
  { kind: K }
>;
type Tone = BlockOf<"flow">["trunk"][number]["tone"];

const TONES = {
  main: "border-tone-main-line bg-tone-main-fill text-tone-main",
  good: "border-tone-good-line bg-tone-good-fill text-tone-good",
  person: "border-tone-person-line bg-tone-person-fill text-tone-person",
  caution: "border-tone-caution-line bg-tone-caution-fill text-tone-caution",
  plain: "border-border bg-muted text-foreground",
} as const satisfies Record<Tone, string>;

function Tag({ mark }: { mark: Mark }) {
  return (
    <span
      className={cn(
        "inline-block rounded-md border px-2 py-0.5 text-xs/5 font-medium wrap-anywhere",
        TONES[mark.tone],
      )}
    >
      <Phrases text={mark.text} />
    </span>
  );
}

function Arrow() {
  return (
    <ArrowRightIcon
      aria-hidden="true"
      className="size-3.5 shrink-0 text-muted-foreground"
    />
  );
}

function Flow({ block }: { block: BlockOf<"flow"> }) {
  return (
    <div className="rounded-xl border bg-card p-4">
      <ol className="flex flex-wrap items-center gap-x-2 gap-y-2">
        {block.trunk.map((node, index) => (
          <li key={`${index}-${node.text}`} className="flex items-center gap-2">
            {index > 0 && <Arrow />}
            <span
              className={cn(
                "rounded-lg border px-3 py-1.5 text-note font-medium",
                TONES[node.tone],
              )}
            >
              <Phrases text={node.text} />
            </span>
          </li>
        ))}
      </ol>
      {block.branches.length > 0 && (
        <ul className="mt-3 ml-4 border-l-2">
          {block.branches.map((branch, index) => (
            <li
              key={`${index}-${branch.when.text}`}
              className="relative grid gap-x-3 gap-y-1 py-2 pl-6 before:absolute before:top-5 before:left-0 before:w-4 before:border-t-2 before:border-border md:grid-cols-[10rem_minmax(0,1fr)_auto] md:items-start"
            >
              <span>
                <Tag mark={branch.when} />
              </span>
              <span className="min-w-0 text-sm/6 wrap-anywhere">
                <Phrases text={branch.action} />
                {branch.note !== null && (
                  <span className="block text-xs/5 text-muted-foreground">
                    <Phrases text={branch.note} />
                  </span>
                )}
              </span>
              {branch.result !== null && (
                <span className="md:max-w-36 md:text-right">
                  <Tag mark={branch.result} />
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Steps({ block }: { block: BlockOf<"steps"> }) {
  return (
    <ol className="space-y-0">
      {block.items.map((item, index) => (
        <li
          key={`${index}-${item.text}`}
          className="relative flex gap-3 pb-4 last:pb-0"
        >
          {index < block.items.length - 1 && (
            <span
              aria-hidden="true"
              className="absolute top-6 bottom-0 left-3 -ml-px border-l-2"
            />
          )}
          <span
            className={cn(
              "flex size-6 shrink-0 items-center justify-center rounded-full border text-xs font-medium tabular-nums",
              TONES.main,
            )}
          >
            {index + 1}
          </span>
          <span className="min-w-0 text-sm/6 wrap-anywhere">
            <Phrases text={item.text} />
            {item.note !== null && (
              <span className="block text-xs/5 text-muted-foreground">
                <Phrases text={item.note} />
              </span>
            )}
          </span>
        </li>
      ))}
    </ol>
  );
}

function Numbers({ block }: { block: BlockOf<"numbers"> }) {
  return (
    <ul className="grid gap-2 md:auto-cols-fr md:grid-flow-col">
      {block.items.map((item, index) => (
        <li
          key={`${index}-${item.value}`}
          className="rounded-xl border bg-card p-4"
        >
          <span className="block text-xl/7 font-semibold wrap-anywhere">
            <Phrases text={item.value} />
          </span>
          <span className="mt-0.5 block text-xs/5 text-pretty text-muted-foreground">
            <Phrases text={item.note} />
          </span>
        </li>
      ))}
    </ul>
  );
}

// 1行に1つずつ並べる。札にして横へ流すと、読む順が分からず、押せるものにも見えるため。
function List({ block }: { block: BlockOf<"list"> }) {
  return (
    <ul className="space-y-1">
      {block.items.map((text, index) => (
        <li key={`${index}-${text}`} className="flex gap-3 text-sm/6">
          <span
            aria-hidden="true"
            className="mt-2.25 ml-1 size-1.5 shrink-0 rounded-full bg-muted-foreground"
          />
          <span className="min-w-0 wrap-anywhere">
            <Phrases text={text} />
          </span>
        </li>
      ))}
    </ul>
  );
}

function Table({ block }: { block: BlockOf<"table"> }) {
  return (
    <div className="overflow-hidden rounded-xl border bg-card">
      <table className="w-full text-sm/6 max-md:block">
        <thead className="bg-muted/50 text-xs text-muted-foreground max-md:sr-only">
          <tr>
            {block.head.map((name, index) => (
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
          {block.rows.map((row, rowIndex) => (
            <tr
              key={`${rowIndex}-${row[0]?.text}`}
              className="max-md:block max-md:px-4 max-md:py-3"
            >
              {row.map((cell, index) => (
                <td
                  key={`${index}-${cell.text}`}
                  className={cn(
                    "px-4 py-2.5 align-top wrap-anywhere max-md:block max-md:p-0",
                    index === 0 && "font-medium",
                  )}
                >
                  {index > 0 && (
                    <span
                      aria-hidden="true"
                      className="mr-2 text-xs text-muted-foreground md:hidden"
                    >
                      {block.head[index]}
                    </span>
                  )}
                  {cell.tone === "plain" ? (
                    <Phrases text={cell.text} />
                  ) : (
                    <Tag mark={cell} />
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function blockBody(block: OverviewBlockView): ReactNode {
  switch (block.kind) {
    case "flow":
      return <Flow block={block} />;
    case "steps":
      return <Steps block={block} />;
    case "numbers":
      return <Numbers block={block} />;
    case "table":
      return <Table block={block} />;
    case "list":
      return <List block={block} />;
    case "diagram":
      return (
        <div className="rounded-xl border bg-card px-4">
          <DiagramSlot
            source={block.source}
            fallback={
              <pre className="py-4 text-xs whitespace-pre-wrap">
                {block.source}
              </pre>
            }
          />
        </div>
      );
  }
}

function Change({
  overview,
  labels,
}: {
  overview: OverviewView;
  labels: ChangeLabels;
}) {
  return (
    <div className="grid items-stretch gap-2 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
      <div className={cn("rounded-xl border p-4", TONES.plain)}>
        <p className="text-xs font-medium text-muted-foreground">
          {labels.before}
        </p>
        <p className="mt-1 text-sm/6 text-pretty">
          <Phrases text={overview.before} />
        </p>
      </div>
      <span
        aria-hidden="true"
        className="flex items-center justify-center text-muted-foreground"
      >
        <ArrowRightIcon className="size-4 max-md:hidden" />
        <ArrowDownIcon className="size-4 md:hidden" />
      </span>
      <div className="rounded-xl border border-tone-main-line bg-tone-main-fill p-4">
        <p className="text-xs font-medium text-tone-main">{labels.after}</p>
        <p className="mt-1 text-sm/6 text-pretty">
          <Phrases text={overview.after} />
        </p>
      </div>
    </div>
  );
}

/**
 * 図解。設計の確認の節と、説明のタブの先頭に出す。元の全文を読まずに、何が変わるかをつかむための要約である。
 *
 * 部品の種類と中身はエージェントが選び、描き方と色はここで決める。どの文も、書かれたとおりの文字で出す。
 * 色の意味は、必ず文字でも伝わる。色は、文字のない所には付けない。
 * 同じ語が2回出ることがあるので、並びの key には位置も入れる。同じ図解からは、いつも同じ並びになる。
 *
 * @param props `labels` は、今の動きと、変えた後の動きの箱の名前。出す場所で違う。
 */
export function OverviewContent({
  overview,
  labels,
}: {
  overview: OverviewView;
  labels: ChangeLabels;
}) {
  return (
    <div className="space-y-7">
      <Change overview={overview} labels={labels} />
      {overview.blocks.map((block, index) => (
        <section key={`${index}-${block.title}`}>
          <DesignSectionLabel prominent>{block.title}</DesignSectionLabel>
          <div className="mt-2.5">{blockBody(block)}</div>
        </section>
      ))}
    </div>
  );
}
