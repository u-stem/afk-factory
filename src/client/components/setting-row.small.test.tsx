import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { SettingRow } from "@/client/components/setting-row";

describe("SettingRow", () => {
  test("writes the title as plain text without a control", () => {
    const html = renderToStaticMarkup(
      <SettingRow labelId="t" title="名前">
        <div />
      </SettingRow>,
    );
    expect(html).toContain(
      '<h2 id="t" class="text-sm font-semibold">名前</h2>',
    );
  });

  test("leaves out the description when there is none", () => {
    const html = renderToStaticMarkup(
      <SettingRow labelId="t" title="名前">
        <div />
      </SettingRow>,
    );
    expect(html).not.toContain("<p");
  });

  test("writes the description with the id given for it", () => {
    const html = renderToStaticMarkup(
      <SettingRow
        labelId="t"
        title="名前"
        description="説明です。"
        descriptionId="d"
      >
        <div />
      </SettingRow>,
    );
    expect(html).toContain('<p id="d"');
  });

  test("makes the title the label of the control", () => {
    const html = renderToStaticMarkup(
      <SettingRow
        labelId="t"
        title="名前"
        control={{ id: "c", disabled: false }}
      >
        <div />
      </SettingRow>,
    );
    expect(html).toContain('<label for="c" class="cursor-pointer">');
  });

  test("keeps the arrow cursor on the label of a disabled control", () => {
    const html = renderToStaticMarkup(
      <SettingRow
        labelId="t"
        title="名前"
        control={{ id: "c", disabled: true }}
      >
        <div />
      </SettingRow>,
    );
    expect(html).toContain('<label for="c" class="cursor-not-allowed">');
  });

  test("writes the note under the description", () => {
    const html = renderToStaticMarkup(
      <SettingRow
        labelId="t"
        title="名前"
        description="説明です。"
        note={<p>今は 34%</p>}
      >
        <div />
      </SettingRow>,
    );
    expect(html).toMatch(/説明です。<\/span><\/p><div[^>]*><p>今は 34%<\/p>/);
  });

  test("puts the control beside the title only where the box is wide", () => {
    const html = renderToStaticMarkup(
      <SettingRow labelId="t" title="名前">
        <div />
      </SettingRow>,
    );
    expect(html).toContain("@xl:grid-cols-[minmax(0,1fr)_auto]");
  });

  test("keeps a small control beside the title at any width", () => {
    const html = renderToStaticMarkup(
      <SettingRow labelId="t" title="名前" layout="inline">
        <div />
      </SettingRow>,
    );
    expect(html).toContain(" grid-cols-[minmax(0,1fr)_auto]");
  });

  test("stacks a wide control under the title at any width", () => {
    const html = renderToStaticMarkup(
      <SettingRow labelId="t" title="名前" layout="stack">
        <div />
      </SettingRow>,
    );
    expect(html).not.toContain("grid-cols-[");
  });
});
