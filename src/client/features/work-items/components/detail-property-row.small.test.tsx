import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import {
  Property,
  PropertyList,
  RevealedProperty,
} from "@/client/features/work-items/components/detail-property-row";

function ddCount(html: string): number {
  return (html.match(/<dd\b/g) ?? []).length;
}

describe("PropertyList", () => {
  test("gives the labels a width that no label changes", () => {
    expect(
      renderToStaticMarkup(
        <PropertyList>
          <Property label="種別">値</Property>
        </PropertyList>,
      ),
    ).toContain("grid-cols-[5em_minmax(0,1fr)]");
  });
});

describe("Property", () => {
  test("pairs the label with one value", () => {
    expect(
      ddCount(renderToStaticMarkup(<Property label="種別">値</Property>)),
    ).toBe(1);
  });

  test("stacks the value from the top when it is asked to", () => {
    expect(
      renderToStaticMarkup(
        <Property label="種別" stacked>
          値
        </Property>,
      ),
    ).toContain("flex-col");
  });
});

describe("RevealedProperty", () => {
  test("pairs the label with one value when there is no note", () => {
    expect(
      ddCount(
        renderToStaticMarkup(
          <RevealedProperty label="種別">値</RevealedProperty>,
        ),
      ),
    ).toBe(1);
  });

  test("draws no empty cell when there is no note", () => {
    expect(
      renderToStaticMarkup(
        <RevealedProperty label="種別">値</RevealedProperty>,
      ),
    ).not.toContain("@3xl:col-span-2");
  });

  test("stacks the value from the top when it is asked to", () => {
    expect(
      renderToStaticMarkup(
        <RevealedProperty label="種別" stacked>
          値
        </RevealedProperty>,
      ),
    ).toContain("flex-col");
  });

  test("puts a note in a cell of its own", () => {
    expect(
      ddCount(
        renderToStaticMarkup(
          <RevealedProperty label="種別" note={<p>文</p>}>
            値
          </RevealedProperty>,
        ),
      ),
    ).toBe(2);
  });

  test("lets the note span the whole column at the wide layout", () => {
    expect(
      renderToStaticMarkup(
        <RevealedProperty label="種別" note={<p>文</p>}>
          値
        </RevealedProperty>,
      ),
    ).toContain("@3xl:col-span-2");
  });

  test("puts the note after the value", () => {
    expect(
      renderToStaticMarkup(
        <RevealedProperty label="種別" note={<p>文</p>}>
          値
        </RevealedProperty>,
      ),
    ).toMatch(/値.*<dd[^>]*><p>文<\/p><\/dd>/);
  });
});
