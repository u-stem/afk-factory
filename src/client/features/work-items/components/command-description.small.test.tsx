import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { CommandDescription } from "@/client/features/work-items/components/command-description";

describe("CommandDescription", () => {
  test("names the agent as the writer before the description", () => {
    const text = renderToStaticMarkup(
      <CommandDescription text="Fix lint errors" />,
    ).replace(/<[^>]*>/g, "");

    expect(text).toBe("エージェント: Fix lint errors");
  });

  test("shows Markdown and HTML as plain text", () => {
    const html = renderToStaticMarkup(
      <CommandDescription text="**a** [b](https://example.com) <b>c</b>" />,
    );

    expect(html).toContain(
      "**a** [b](https://example.com) &lt;b&gt;c&lt;/b&gt;",
    );
  });
});
