import { describe, expect, test } from "bun:test";

import { Children, isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { type OutlineItem, OutlineList } from "@/client/components/outline";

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

  test("indents an entry of the second level further than one of the first", () => {
    expect(renderToStaticMarkup(list(null))).toMatch(
      /pl-3[^>]*><span[^>]*>章.*pl-6[^>]*><span[^>]*>節/,
    );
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
