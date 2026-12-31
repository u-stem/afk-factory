import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { DiagramProvider } from "@/client/components/diagram-slot";
import {
  DesignOverviewContent,
  type DesignOverviewView,
} from "@/client/features/work-items/components/design-overview-view";

type Block = DesignOverviewView["blocks"][number];

const html = (...blocks: readonly Block[]) =>
  renderToStaticMarkup(
    <DesignOverviewContent
      overview={{
        before: "It stops.",
        after: "It retries.",
        blocks: [...blocks],
        questions: [],
      }}
    />,
  );

const textOf = (markup: string) => markup.replaceAll(/<[^>]*>/g, "");

const mark = (text: string, tone: "plain" | "caution" = "plain") => ({
  text,
  tone,
});

describe("DesignOverviewContent", () => {
  test("shows what happens now before what happens after the design", () => {
    expect(textOf(html())).toBe("今It stops.この設計の後It retries.");
  });

  test("shows a flow with its branches, their notes and how they end", () => {
    const markup = html({
      kind: "flow",
      title: "Flow",
      trunk: [mark("Start"), mark("Compare")],
      branches: [
        {
          when: mark("Below"),
          action: "Send",
          note: "Once",
          result: mark("Told"),
        },
        { when: mark("Above"), action: "Nothing", note: null, result: null },
      ],
    });

    expect(textOf(markup)).toEndWith(
      "FlowStartCompareBelowSendOnceToldAboveNothing",
    );
  });

  test("shows no list of branches for a flow that does not branch", () => {
    const markup = html({
      kind: "flow",
      title: "Flow",
      trunk: [mark("Start")],
      branches: [],
    });

    expect(markup).not.toContain("<ul");
  });

  test("numbers the steps", () => {
    const markup = html({
      kind: "steps",
      title: "Order",
      items: [
        { text: "Type", note: "Any case" },
        { text: "Filter", note: null },
      ],
    });

    expect(textOf(markup)).toEndWith("Order1TypeAny case2Filter");
  });

  test("shows the numbers with their notes", () => {
    const markup = html({
      kind: "numbers",
      title: "Limits",
      items: [{ value: "2 times", note: "In one run" }],
    });

    expect(textOf(markup)).toEndWith("Limits2 timesIn one run");
  });

  test("shows a table under its head", () => {
    const markup = html({
      kind: "table",
      title: "Cases",
      head: ["Value", "Result"],
      rows: [[mark("0"), mark("Stops", "caution")]],
    });

    expect(markup).toMatch(/<th scope="col"[^>]*>Value<\/th>/);
  });

  test("colours only the marks that mean something", () => {
    const markup = html({
      kind: "tags",
      title: "Not covered",
      items: [mark("Login"), mark("Deletes", "caution")],
    });

    expect(markup.match(/bg-tone-caution-fill/g)).toHaveLength(1);
  });

  test("hands the source of a diagram to the component that draws it", () => {
    const markup = renderToStaticMarkup(
      <DiagramProvider value={({ source }) => <figure>{source}</figure>}>
        <DesignOverviewContent
          overview={{
            before: "It stops.",
            after: "It retries.",
            blocks: [
              { kind: "diagram", title: "Parts", source: "flowchart LR" },
            ],
            questions: [],
          }}
        />
      </DiagramProvider>,
    );

    expect(markup).toContain("<figure>flowchart LR</figure>");
  });
});
