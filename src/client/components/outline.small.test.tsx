import { describe, expect, test } from "bun:test";

import { Children, isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import {
  Outline,
  type OutlineItem,
  OutlineList,
} from "@/client/components/outline";

const ITEMS: readonly OutlineItem[] = [
  { id: "a", level: 1, label: "章" },
  { id: "b", level: 2, label: "節" },
];

// 描かずに、要素の木をたどり、`onClick` を持つ要素の `onClick` を集める。フックを使わない部品だけに使える。
function clickHandlers(node: ReactNode): (() => void)[] {
  return Children.toArray(node).flatMap((child) => {
    if (!isValidElement(child)) return [];
    const props: unknown = child.props;
    const onClick = Reflect.get(Object(props), "onClick");
    const inner = clickHandlers(Reflect.get(Object(props), "children"));
    return typeof onClick === "function" ? [() => onClick(), ...inner] : inner;
  });
}

function list(current: string | null, onSelect = (_id: string) => {}) {
  return OutlineList({ items: ITEMS, current, onSelect });
}

describe("OutlineList", () => {
  test("marks the current entry with aria-current", () => {
    expect(renderToStaticMarkup(list("b"))).toContain(
      'aria-current="location"',
    );
  });

  test("marks nothing when there is no current entry", () => {
    expect(renderToStaticMarkup(list(null))).not.toContain("aria-current");
  });

  test("marks only one entry", () => {
    expect([
      ...renderToStaticMarkup(list("a")).matchAll(/aria-current/g),
    ]).toHaveLength(1);
  });

  test("quiets every entry but the current one when nested", () => {
    const html = renderToStaticMarkup(
      OutlineList({
        items: ITEMS,
        current: "b",
        onSelect: () => {},
        nested: true,
      }),
    );
    const quiet = [...html.matchAll(/<button[^>]*class="([^"]*)"/g)].map(
      (match) => (match[1] ?? "").split(" ").includes("text-muted-foreground"),
    );

    expect(quiet).toEqual([true, false]);
  });

  // 項目のボタンの class を、項目の並びの順に取り出す。
  function classesOf(current: string | null): string[] {
    return [
      ...renderToStaticMarkup(list(current)).matchAll(
        /<button[^>]*class="([^"]*)"/g,
      ),
    ].map((match) => match[1] ?? "");
  }

  test("starts the text of an entry of the first level at the left edge", () => {
    expect(classesOf(null)[0]?.split(" ")).not.toContain("pl-3");
  });

  test("indents an entry of the second level by one step from the left edge", () => {
    expect(classesOf(null)[1]?.split(" ")).toContain("pl-3");
  });

  test("draws the mark in the gutter to the left of the text", () => {
    expect(classesOf(null).map((c) => c.split(" "))).toEqual([
      expect.arrayContaining(["before:-left-3"]),
      expect.arrayContaining(["before:-left-3"]),
    ]);
  });

  test("keeps the padding of an entry when it becomes the current one", () => {
    const padding = (classes: string | undefined) =>
      classes?.split(" ").filter((name) => /^p[lrxy]?-/.test(name));

    expect(padding(classesOf("a")[0])).toEqual(padding(classesOf(null)[0]));
  });

  test("makes the entries buttons that do not submit a form", () => {
    expect(
      renderToStaticMarkup(list(null)).match(/type="button"/g),
    ).toHaveLength(2);
  });

  test("tells which entry was pressed", () => {
    const pressed: string[] = [];

    clickHandlers(list(null, (id) => pressed.push(id))).forEach((press) =>
      press(),
    );

    expect(pressed).toEqual(["a", "b"]);
  });
});

describe("Outline", () => {
  test("indents the entries by one step under its name", () => {
    const html = renderToStaticMarkup(
      <Outline
        items={[{ id: "a", level: 1, label: "A" }]}
        current={null}
        onSelect={() => {}}
      />,
    );

    expect(html.match(/<nav[^>]*class="([^"]*)"/)?.[1]?.split(" ")).toContain(
      "pl-3",
    );
  });
});
