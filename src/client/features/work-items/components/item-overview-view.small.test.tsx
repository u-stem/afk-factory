import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import type { ItemOverviewView } from "@/client/features/work-items/api/work-items-api";
import { ItemOverviewContent } from "@/client/features/work-items/components/item-overview-view";

const EMPTY: ItemOverviewView = {
  before: "It stops",
  after: "It retries",
  changes: [],
  figure: null,
  cautions: [],
  undecided: [],
  notDoing: [],
};

const FIGURE: ItemOverviewView["figure"] = {
  kind: "flow",
  title: "After a failure",
  omits: false,
  trunk: [{ text: "It fails", by: "app" }],
  branches: [],
};

const textOf = (changed: Partial<ItemOverviewView>) =>
  renderToStaticMarkup(
    <ItemOverviewContent overview={{ ...EMPTY, ...changed }} />,
  ).replaceAll(/<[^>]*>/g, "");

describe("ItemOverviewContent", () => {
  test("shows everything in the order of the page of a design", () => {
    expect(
      textOf({
        changes: ["The log tells why"],
        figure: FIGURE,
        cautions: ["It costs twice as much"],
        undecided: ["How often does it try?"],
        notDoing: ["A login is not repeated"],
      }),
    ).toBe(
      [
        "作業の前It stops作業の後It retries",
        "変わるものThe log tells whyAfter a failureIt fails",
        "知っておくことIt costs twice as much",
        "まだ決まっていないことHow often does it try?",
        "やらないことA login is not repeated",
      ].join(""),
    );
  });

  test("leaves out the headings of what the description does not tell", () => {
    expect(textOf({})).toBe("作業の前It stops作業の後It retries");
  });

  test.each<[string, Partial<ItemOverviewView>, string]>([
    ["only a figure", { figure: FIGURE }, "After a failureIt fails"],
    ["only words", { changes: ["The log tells why"] }, "The log tells why"],
  ])("shows what changes when there is %s", (_name, changed, shown) => {
    expect(textOf(changed)).toEndWith(`変わるもの${shown}`);
  });
});
