import { describe, expect, test } from "bun:test";

import { isValidElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { GateDocumentRow } from "@/client/features/work-items/components/gate-document-view";
import type { DesignView, RequirementsView } from "@/shared/gate-document-text";

const DESIGN: DesignView = {
  summary: "Add a search box",
  approach: "Filter the posts by **title**.\n\n```ts\nfilter();\n```",
  files: ["src/list.ts", "src/list.test.ts"],
  openQuestions: ["Should the search ignore case?"],
  digest: "d".repeat(64),
  costUsd: 0.5,
  activeMs: 4000,
  createdAt: "2026-12-04T09:10:00.000Z",
  approvedAt: null,
  redoable: false,
};

type Options = {
  readonly open?: boolean;
  readonly onToggle?: () => void;
  readonly approvedText?: string;
};

function view(design: DesignView, options: Options = {}) {
  return GateDocumentRow({
    document: "design",
    content: design,
    approvedText: options.approvedText,
    bodyId: "body-1",
    open: options.open ?? false,
    onToggle: options.onToggle ?? (() => {}),
  });
}

function html(design: DesignView, options: Options = {}): string {
  return renderToStaticMarkup(view(design, options));
}

function textOf(markup: string): string {
  return markup.replaceAll(/<[^>]*>/g, "");
}

// 要素の属性。要素の型は、属性を unknown で持つ。
function propsOf(element: ReactElement): Record<string, unknown> {
  const props: unknown = element.props;
  return typeof props === "object" && props !== null
    ? Object.fromEntries(Object.entries(props))
    : {};
}

// 要素の木から、述語に合う要素を集める。
function collect(
  node: unknown,
  matches: (props: Record<string, unknown>) => boolean,
): ReactElement[] {
  if (Array.isArray(node)) {
    return node.flatMap((child) => collect(child, matches));
  }
  if (!isValidElement(node)) return [];
  const props = propsOf(node);
  return [
    ...(matches(props) ? [node] : []),
    ...collect(props.children, matches),
  ];
}

describe("GateDocumentRow of a design", () => {
  test("says the number of the files and of the points that are not decided", () => {
    expect(textOf(html(DESIGN))).toContain(
      "設計: ファイル 2 件、決まっていない点 1 件",
    );
  });

  test("adds when a person approved the design to the closed row", () => {
    expect(
      textOf(html(DESIGN, { approvedText: "12月15日 0:20 に承認" })),
    ).toContain(
      "設計: ファイル 2 件、決まっていない点 1 件 · 12月15日 0:20 に承認",
    );
  });

  test("keeps the separator with the first word of the approval, so a line never ends with it", () => {
    expect(html(DESIGN, { approvedText: "12月15日 0:20 に承認" })).toContain(
      '<span class="whitespace-nowrap">· 1</span>',
    );
  });

  test("adds nothing about an approval to a design that nobody approved", () => {
    expect(textOf(html(DESIGN))).not.toContain("承認");
  });

  test("says only that a design was recorded when it has no file and no open point", () => {
    expect(textOf(html({ ...DESIGN, files: [], openQuestions: [] }))).toContain(
      "設計: 記録あり",
    );
  });

  test("does not put the text of the agent in the closed row", () => {
    expect(textOf(html(DESIGN))).not.toContain("Add a search box");
  });

  test("puts a button on the row", () => {
    expect(html(DESIGN)).toContain("<button");
  });

  test("tells a closed row by aria-expanded", () => {
    expect(html(DESIGN)).toContain('aria-expanded="false"');
  });

  test("tells an open row by aria-expanded", () => {
    expect(html(DESIGN, { open: true })).toContain('aria-expanded="true"');
  });

  test("points the button at the place of the body", () => {
    expect(html(DESIGN)).toContain('aria-controls="body-1"');
  });

  test("keeps the place of the body while it is closed", () => {
    expect(html(DESIGN)).toContain('id="body-1"');
  });

  test("shows nothing of the design while it is closed", () => {
    expect(textOf(html(DESIGN))).not.toContain("src/list.ts");
  });

  test("shows the summary when it is open", () => {
    expect(textOf(html(DESIGN, { open: true }))).toContain("Add a search box");
  });

  test("shows the approach as Markdown when it is open", () => {
    expect(html(DESIGN, { open: true })).toContain("<strong>title</strong>");
  });

  test("shows the files in a monospaced list when it is open", () => {
    expect(html(DESIGN, { open: true })).toContain(
      '<li class="font-mono text-xs/5 wrap-anywhere">src/list.ts</li>',
    );
  });

  test("shows the points that are not decided when it is open", () => {
    expect(textOf(html(DESIGN, { open: true }))).toContain(
      "Should the search ignore case?",
    );
  });

  test("names the four sections when it is open", () => {
    const text = textOf(html(DESIGN, { open: true }));

    expect(
      ["要約", "方針", "変える見込みのファイル", "決まっていない点"].filter(
        (name) => text.includes(name),
      ),
    ).toEqual(["要約", "方針", "変える見込みのファイル", "決まっていない点"]);
  });

  test("leaves out the section of the files when there is none", () => {
    expect(
      textOf(html({ ...DESIGN, files: [] }, { open: true })),
    ).not.toContain("変える見込みのファイル");
  });

  test("leaves out the section of the open points when there is none", () => {
    expect(
      textOf(html({ ...DESIGN, openQuestions: [] }, { open: true })),
    ).not.toContain("決まっていない点");
  });

  test("does not make a link of the text of the agent", () => {
    const linked = {
      ...DESIGN,
      approach: "See [the guide](https://example.com/guide).",
    };

    expect(html(linked, { open: true })).not.toContain("<a ");
  });

  test("does not show an image of the text of the agent", () => {
    const pictured = {
      ...DESIGN,
      approach: "![x](https://example.com/x.png)",
    };

    expect(html(pictured, { open: true })).not.toContain("<img");
  });

  test("toggles when the row is pressed", () => {
    let toggled = 0;
    const [button] = collect(
      view(DESIGN, { onToggle: () => (toggled += 1) }),
      (props) => typeof props.onClick === "function",
    );
    const onClick = button === undefined ? undefined : propsOf(button).onClick;
    if (typeof onClick === "function") onClick();

    expect(toggled).toBe(1);
  });
});

const REQUIREMENTS: RequirementsView = {
  summary: "Readers can search the posts by title",
  acceptanceCriteria: [
    "Typing in the box narrows the list to matching titles",
    "Clearing the box shows every post again",
  ],
  outOfScope: ["Searching the body of a post"],
  openQuestions: ["Should the search ignore case?"],
  digest: "f".repeat(64),
  costUsd: 0.5,
  activeMs: 4000,
  createdAt: "2026-12-04T09:10:00.000Z",
  approvedAt: null,
  redoable: false,
};

function requirementsHtml(
  requirements: RequirementsView,
  options: Options = {},
): string {
  return renderToStaticMarkup(
    GateDocumentRow({
      document: "requirements",
      content: requirements,
      approvedText: options.approvedText,
      bodyId: "body-1",
      open: options.open ?? false,
      onToggle: options.onToggle ?? (() => {}),
    }),
  );
}

describe("GateDocumentRow of requirements", () => {
  test("says the number of the criteria and of the points that are not decided", () => {
    expect(textOf(requirementsHtml(REQUIREMENTS))).toContain(
      "要件: 受け入れ条件 2 件、決まっていない点 1 件",
    );
  });

  test("adds when a person approved the requirements to the closed row", () => {
    expect(
      textOf(
        requirementsHtml(REQUIREMENTS, {
          approvedText: "12月15日 0:20 に承認",
        }),
      ),
    ).toContain(
      "要件: 受け入れ条件 2 件、決まっていない点 1 件 · 12月15日 0:20 に承認",
    );
  });

  test("does not put the text of the agent in the closed row", () => {
    expect(textOf(requirementsHtml(REQUIREMENTS))).not.toContain(
      "Readers can search",
    );
  });

  test("shows the summary when it is open", () => {
    expect(textOf(requirementsHtml(REQUIREMENTS, { open: true }))).toContain(
      "Readers can search the posts by title",
    );
  });

  test("lists the criteria when it is open", () => {
    expect(
      requirementsHtml(
        { ...REQUIREMENTS, outOfScope: [], openQuestions: [] },
        { open: true },
      ).match(/<li /g)?.length,
    ).toBe(2);
  });

  test("shows each criterion as it was written", () => {
    expect(requirementsHtml(REQUIREMENTS, { open: true })).toContain(
      "Clearing the box shows every post again",
    );
  });

  test("shows what the requirements leave out when it is open", () => {
    expect(textOf(requirementsHtml(REQUIREMENTS, { open: true }))).toContain(
      "Searching the body of a post",
    );
  });

  test("names the four sections when it is open", () => {
    const text = textOf(requirementsHtml(REQUIREMENTS, { open: true }));

    expect(
      ["要約", "受け入れ条件", "対象外", "決まっていない点"].filter((name) =>
        text.includes(name),
      ),
    ).toEqual(["要約", "受け入れ条件", "対象外", "決まっていない点"]);
  });

  test("leaves out the section of what is left out when there is none", () => {
    expect(
      textOf(
        requirementsHtml({ ...REQUIREMENTS, outOfScope: [] }, { open: true }),
      ),
    ).not.toContain("対象外");
  });

  test("leaves out the section of the open points when there is none", () => {
    expect(
      textOf(
        requirementsHtml(
          { ...REQUIREMENTS, openQuestions: [] },
          { open: true },
        ),
      ),
    ).not.toContain("決まっていない点");
  });

  test("does not read the text of the agent as Markdown", () => {
    expect(
      requirementsHtml(
        { ...REQUIREMENTS, summary: "See [the guide](https://example.com)." },
        { open: true },
      ),
    ).not.toContain("<a ");
  });
});
