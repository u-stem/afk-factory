import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { RowStatusGroup } from "@/client/features/products/components/row-status-group";

// leadを包む段落の `id` と、まとまりの `aria-labelledby` を取り出す。
const LABELLED_BY = /aria-labelledby="([^"]+)"/;
const LEAD_ID = /<p id="([^"]+)"/;

function renderWithLead() {
  return renderToStaticMarkup(
    <RowStatusGroup lead="lead" body={<div>body</div>} />,
  );
}

describe("RowStatusGroup", () => {
  test("is a group when it has a lead", () => {
    expect(renderWithLead()).toContain('role="group"');
  });

  test("is named by the id of the lead", () => {
    const html = renderWithLead();

    expect(LABELLED_BY.exec(html)?.[1]).toBe(LEAD_ID.exec(html)?.[1]);
  });

  test("names the group with an id that exists", () => {
    expect(LABELLED_BY.exec(renderWithLead())?.[1]).toBeDefined();
  });

  test("has no role without a lead", () => {
    const html = renderToStaticMarkup(
      <RowStatusGroup body={<div>body</div>} />,
    );

    expect(html).not.toContain("role=");
  });

  test("has no label without a lead", () => {
    const html = renderToStaticMarkup(
      <RowStatusGroup body={<div>body</div>} />,
    );

    expect(html).not.toContain("aria-labelledby");
  });

  test("sets the lead apart by weight and keeps its colour", () => {
    expect(renderWithLead()).toContain('class="font-medium"');
  });

  test("puts the lead, the body, the note and the actions in this order", () => {
    const html = renderToStaticMarkup(
      <RowStatusGroup
        lead="lead"
        body={<div>body</div>}
        note="note"
        actions={<button type="button">actions</button>}
      />,
    );

    const order = ["lead", "body", "note", "actions"].map((text) =>
      html.indexOf(text),
    );

    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  test("leaves out the note and the actions when they are not given", () => {
    const html = renderToStaticMarkup(
      <RowStatusGroup body={<div>body</div>} />,
    );

    expect(html).not.toContain("flex-wrap");
  });

  test("puts the actions on a row of their own below the note", () => {
    const html = renderToStaticMarkup(
      <RowStatusGroup
        body={<div>body</div>}
        note="note"
        actions={<button type="button">actions</button>}
      />,
    );

    expect(html).toContain('note</span></p><p class="flex ');
  });
});
