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
      '<h3 id="t" class="text-sm font-semibold">名前</h3>',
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
});
