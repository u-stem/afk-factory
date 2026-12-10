import { describe, expect, test } from "bun:test";

import { Children, isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { type OutlineItem } from "@/client/components/outline";
import {
  OutlineDisclosureView,
  type OutlineDisclosureViewProps,
} from "@/client/components/outline-disclosure-view";

const ITEMS: readonly OutlineItem[] = [
  { id: "a", level: 1, label: "章" },
  { id: "b", level: 2, label: "節" },
];

function props(
  overrides: Partial<OutlineDisclosureViewProps> = {},
): OutlineDisclosureViewProps {
  return {
    items: ITEMS,
    current: null,
    onSelect: () => undefined,
    open: false,
    bodyId: "body-1",
    onToggle: () => undefined,
    ...overrides,
  };
}

function markup(overrides: Partial<OutlineDisclosureViewProps> = {}): string {
  return renderToStaticMarkup(<OutlineDisclosureView {...props(overrides)} />);
}

// 描かずに、要素の木をたどり、`onClick` を持つ要素の `onClick` を集める。フックを使わない部品だけに使える。
function clickHandlers(node: ReactNode): (() => void)[] {
  return Children.toArray(node).flatMap((child) => {
    if (!isValidElement(child)) return [];
    const elementProps: unknown = child.props;
    const onClick = Reflect.get(Object(elementProps), "onClick");
    const inner = clickHandlers(Reflect.get(Object(elementProps), "children"));
    return typeof onClick === "function" ? [() => onClick(), ...inner] : inner;
  });
}

describe("OutlineDisclosureView", () => {
  test("tells that it is closed", () => {
    expect(markup({ open: false })).toContain('aria-expanded="false"');
  });

  test("tells that it is open", () => {
    expect(markup({ open: true })).toContain('aria-expanded="true"');
  });

  test("points the button at the body that stays when it is closed", () => {
    expect(markup({ open: false, bodyId: "body-9" })).toMatch(
      /aria-controls="body-9".*<div id="body-9">/,
    );
  });

  test("puts no outline in the body while it is closed", () => {
    expect(markup({ open: false })).not.toContain("<nav");
  });

  test("puts the outline in the body while it is open", () => {
    expect(markup({ open: true })).toContain('<nav aria-label="目次"');
  });

  test("lists every entry once it is open", () => {
    expect([...markup({ open: true }).matchAll(/type="button"/g)]).toHaveLength(
      1 + ITEMS.length,
    );
  });

  test("marks the current entry once it is open", () => {
    expect(markup({ open: true, current: "b" })).toContain(
      'aria-current="location"',
    );
  });

  test("does not mark the entries in a closed outline", () => {
    expect(markup({ open: false, current: "b" })).not.toContain("aria-current");
  });

  test("turns the arrow when it is open", () => {
    expect(markup({ open: true })).toContain("rotate(90deg)");
  });

  test("keeps the arrow when it is closed", () => {
    expect(markup({ open: false })).not.toContain("rotate(90deg)");
  });

  test("asks to toggle when the button is pressed", () => {
    let toggled = 0;

    const [press] = clickHandlers(
      OutlineDisclosureView(props({ onToggle: () => (toggled += 1) })),
    );
    press?.();

    expect(toggled).toBe(1);
  });
});
