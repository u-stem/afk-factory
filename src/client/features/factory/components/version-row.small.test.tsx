import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import type { Factory } from "@/client/features/factory/api/factory-api";
import { VersionRow } from "@/client/features/factory/components/version-row";
import { describeUpdate } from "@/client/features/factory/lib/update-text";

const COMMIT = "cb88c214e5d7a3b0f1c2d3e4f5a6b7c8d9e0f1a2";
const CURRENT: Factory["update"] = { kind: "current" };
const AVAILABLE: Factory["update"] = {
  kind: "available",
  tag: "v0.22.0",
  blocker: null,
};

function render(
  version: Factory["version"],
  update: Factory["update"],
  action: string | null = null,
  autoUpdate = false,
): string {
  return renderToStaticMarkup(
    <VersionRow
      version={version}
      display={describeUpdate(update, {
        running: false,
        outage: "none",
        autoUpdate,
        now: new Date("2026-12-25T03:00:00.000Z"),
      })}
      action={action === null ? null : <button type="button">{action}</button>}
    />,
  );
}

// 文だけを取り出す。改行の切れ目(`<wbr>`)と、包みの要素を除く。
function textOf(html: string): string {
  return html.replaceAll("<wbr/>", "").replaceAll(/<[^>]+>/g, "");
}

describe("VersionRow", () => {
  test("names the row 版", () => {
    expect(render({ commit: COMMIT, tag: "v0.2.0" }, CURRENT)).toContain(
      ">版</h3>",
    );
  });

  test("writes the tag as the version", () => {
    expect(render({ commit: COMMIT, tag: "v0.2.0" }, CURRENT)).toContain(
      ">v0.2.0</p>",
    );
  });

  test("writes the short commit when there is no tag", () => {
    expect(render({ commit: COMMIT, tag: null }, CURRENT)).toContain(
      ">cb88c21</p>",
    );
  });

  test("writes 不明 when the version is not known", () => {
    expect(render({ commit: null, tag: null }, CURRENT)).toContain(">不明</p>");
  });

  test("writes the sentence of the state", () => {
    expect(textOf(render({ commit: null, tag: null }, CURRENT))).toContain(
      "最新です",
    );
  });

  test("puts the sentence in a live region, so that a change is read out", () => {
    expect(
      textOf(
        render({ commit: null, tag: null }, CURRENT).replace(
          /^.*?<p role="status"/,
          "<p",
        ),
      ),
    ).toBe("最新です");
  });

  test("writes the command in the code face", () => {
    expect(
      render(
        { commit: COMMIT, tag: "v0.2.0" },
        { kind: "restart-needed", tag: "v0.22.0", commit: COMMIT },
      ),
    ).toMatch(/<code[^>]*>afkctl service restart<\/code>/);
  });

  test("puts the action under the sentence", () => {
    expect(
      textOf(render({ commit: COMMIT, tag: "v0.2.0" }, AVAILABLE, "更新する")),
    ).toBe("版v0.2.0v0.22.0 があります。更新する");
  });

  test("keeps the room of the action while the update runs, with no action", () => {
    expect(
      render(
        { commit: COMMIT, tag: "v0.2.0" },
        { kind: "updating", tag: "v0.22.0" },
      ),
    ).toContain('<div class="mt-3 h-8"></div>');
  });

  test("keeps no room for the action when the state has none", () => {
    expect(render({ commit: COMMIT, tag: "v0.2.0" }, CURRENT)).not.toContain(
      "h-8",
    );
  });

  test("writes the reason under the sentence of a failure", () => {
    const html = render(
      { commit: COMMIT, tag: "v0.2.0" },
      {
        kind: "failed",
        outcome: "refused",
        from: null,
        to: null,
        message: "実行が進行中です。",
        retry: null,
      },
    );

    expect(textOf(html)).toBe(
      "版v0.2.0更新できませんでした。実行が進行中です。",
    );
  });

  test("writes the next release under the reason of a failure", () => {
    const html = render(
      { commit: COMMIT, tag: "v0.2.0" },
      {
        kind: "failed",
        outcome: "refused",
        from: null,
        to: null,
        message: "実行が進行中です。",
        retry: { tag: "v0.22.0" },
        automaticNext: {
          tag: "v0.22.0",
          notBefore: "2026-12-25T06:20:00.000Z",
        },
      },
      null,
      true,
    );

    expect(textOf(html)).toMatch(
      /実行が進行中です。v0\.22\.0 があります。.+ 以降に、作業の合間に更新します。$/,
    );
  });

  test("has no button or link of its own", () => {
    expect(render({ commit: COMMIT, tag: "v0.2.0" }, AVAILABLE)).not.toMatch(
      /<(button|a)[\s>]/,
    );
  });
});
