import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { AgentMarkdown } from "@/client/components/agent-markdown";
import {
  DiagramPause,
  DiagramProvider,
} from "@/client/components/diagram-slot";

const DIAGRAM = "```mermaid\nflowchart LR\n  A --> B\n```";
const markdown = (source: string) => (
  <AgentMarkdown source={source} headingBase={4} />
);

// 図を描く部品の代わり。渡された文を、そのまま出す。
function FakeDiagram({ source }: { source: string }) {
  return <figure>{source}</figure>;
}

function withDiagrams(source: string): string {
  return renderToStaticMarkup(
    <DiagramProvider value={FakeDiagram}>{markdown(source)}</DiagramProvider>,
  );
}

describe("a mermaid block of a Markdown text", () => {
  test("is handed to the diagram component", () => {
    expect(withDiagrams(DIAGRAM)).toContain(
      "<figure>flowchart LR\n  A --&gt; B</figure>",
    );
  });

  test("stays the written text where no diagram component is given", () => {
    expect(renderToStaticMarkup(markdown(DIAGRAM))).toContain(
      '<pre><code class="language-mermaid">flowchart LR\n  A --&gt; B\n</code></pre>',
    );
  });

  test.each([
    ["stays the written text while the text still arrives", true, false],
    ["is drawn once the text has arrived", false, true],
  ])("%s", (_case, paused, drawn) => {
    const html = renderToStaticMarkup(
      <DiagramProvider value={FakeDiagram}>
        <DiagramPause paused={paused}>{markdown(DIAGRAM)}</DiagramPause>
      </DiagramProvider>,
    );

    expect(html.includes("<figure>")).toBe(drawn);
  });

  test.each([
    ["another language", "```ts\nconst a = 1;\n```"],
    ["no language", "```\nflowchart LR\n```"],
    ["an empty diagram", "```mermaid\n```"],
  ])("leaves the other blocks as code (%s)", (_case, source) => {
    expect(withDiagrams(source)).not.toContain("<figure>");
  });
});
