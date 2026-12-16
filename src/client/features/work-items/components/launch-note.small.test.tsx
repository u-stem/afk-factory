import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { LaunchNoteView } from "@/client/features/work-items/components/launch-note";

function html(kind: "failed_calls" | "context_near_limit"): string {
  return renderToStaticMarkup(
    <LaunchNoteView note={{ kind, text: "文のテスト" }} />,
  );
}

describe("LaunchNoteView", () => {
  test.each(["failed_calls", "context_near_limit"] as const)(
    "writes the text of the %s note",
    (kind) => {
      expect(html(kind).replace(/<[^>]*>/g, "")).toBe("文のテスト");
    },
  );

  test.each(["failed_calls", "context_near_limit"] as const)(
    "puts an icon before the text of the %s note, hidden from assistive technology",
    (kind) => {
      expect(html(kind)).toContain('aria-hidden="true"');
    },
  );

  test("shows failed calls in the error colour", () => {
    expect(html("failed_calls")).toContain("text-destructive");
  });

  test("shows the context in a muted colour", () => {
    expect(html("context_near_limit")).toContain("text-muted-foreground");
  });

  test("does not show the context in the error colour", () => {
    expect(html("context_near_limit")).not.toContain("text-destructive");
  });
});
