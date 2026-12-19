import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import type { Factory } from "@/client/features/factory/api/factory-api";
import { VersionRow } from "@/client/features/factory/components/version-row";

const COMMIT = "cb88c214e5d7a3b0f1c2d3e4f5a6b7c8d9e0f1a2";

function render(
  version: Factory["version"],
  update: Factory["update"],
): string {
  return renderToStaticMarkup(<VersionRow version={version} update={update} />);
}

describe("VersionRow", () => {
  test("names the row 版", () => {
    expect(
      render({ commit: COMMIT, tag: "v0.2.0" }, { kind: "current" }),
    ).toContain(">版</h3>");
  });

  test("writes the tag as the version", () => {
    expect(
      render({ commit: COMMIT, tag: "v0.2.0" }, { kind: "current" }),
    ).toContain(">v0.2.0</p>");
  });

  test("writes the short commit when there is no tag", () => {
    expect(
      render({ commit: COMMIT, tag: null }, { kind: "current" }),
    ).toContain(">cb88c21</p>");
  });

  test("writes 不明 when the version is not known", () => {
    expect(render({ commit: null, tag: null }, { kind: "current" })).toContain(
      ">不明</p>",
    );
  });

  test("writes the sentence of the state", () => {
    expect(render({ commit: null, tag: null }, { kind: "current" })).toContain(
      "最新です",
    );
  });

  test("writes the command of the update in the code face", () => {
    expect(
      render(
        { commit: COMMIT, tag: "v0.2.0" },
        { kind: "available", tag: "v0.22.0", blocker: null },
      ),
    ).toMatch(/<code[^>]*>afkctl update<\/code>/);
  });

  test("has no button and no link", () => {
    expect(
      render(
        { commit: COMMIT, tag: "v0.2.0" },
        { kind: "available", tag: "v0.22.0", blocker: null },
      ),
    ).not.toMatch(/<(button|a)[\s>]/);
  });
});
