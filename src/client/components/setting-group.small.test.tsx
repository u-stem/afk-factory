import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { SettingGroup } from "@/client/components/setting-group";

describe("SettingGroup", () => {
  test("names the group with its title", () => {
    const html = renderToStaticMarkup(
      <SettingGroup title="進め方">
        <div />
      </SettingGroup>,
    );
    const id = /<h2 id="([^"]+)"/.exec(html)?.[1];
    expect(html).toContain(`<section aria-labelledby="${id}"`);
  });

  test("leaves out the description when there is none", () => {
    const html = renderToStaticMarkup(
      <SettingGroup title="進め方">
        <div />
      </SettingGroup>,
    );
    expect(html).not.toContain("<p");
  });

  test("writes the description between the title and the box", () => {
    const html = renderToStaticMarkup(
      <SettingGroup title="進め方" description="説明です。">
        <div data-row="" />
      </SettingGroup>,
    );
    expect(html).toMatch(
      /<\/h2><p[^>]*><span[^>]*>説明です。<\/span><\/p><div[^>]*><div data-row/,
    );
  });

  test("writes the footer under the box", () => {
    const html = renderToStaticMarkup(
      <SettingGroup title="進め方" footer="合計です。">
        <div data-row="" />
      </SettingGroup>,
    );
    expect(html).toMatch(
      /data-row=""><\/div><\/div><p[^>]*><span[^>]*>合計です。<\/span><\/p>/,
    );
  });

  test("has no name when there is no title", () => {
    const html = renderToStaticMarkup(
      <SettingGroup>
        <div />
      </SettingGroup>,
    );
    expect(html).toStartWith('<section class="not-first:mt-9"><div');
  });
});
