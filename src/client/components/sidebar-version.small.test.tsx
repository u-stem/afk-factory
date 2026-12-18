import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { SidebarVersion } from "@/client/components/sidebar-version";

function render(text: string | null, hidden = false): string {
  return renderToStaticMarkup(<SidebarVersion text={text} hidden={hidden} />);
}

describe("SidebarVersion", () => {
  test("writes the text it is given", () => {
    expect(render("v0.2.0")).toContain("v0.2.0");
  });

  test("starts the spoken text with a hidden 版", () => {
    expect(render("v0.2.0")).toContain('<span class="sr-only">版: </span>');
  });

  test("lines the digits up", () => {
    expect(render("v0.2.0")).toContain("tabular-nums");
  });

  test("is not a link", () => {
    expect(render("v0.2.0")).not.toContain("<a");
  });

  test("is not a button", () => {
    expect(render("v0.2.0")).not.toContain("<button");
  });

  test("has no tooltip", () => {
    expect(render("v0.2.0")).not.toContain("title=");
  });

  test("stays reachable while the sidebar is open", () => {
    expect(render("v0.2.0")).not.toContain("inert");
  });

  test("leaves reading and focus while the sidebar is collapsed", () => {
    expect(render("v0.2.0", true)).toContain("inert");
  });

  test("writes nothing when there is no text", () => {
    expect(render(null)).toBe("");
  });
});
