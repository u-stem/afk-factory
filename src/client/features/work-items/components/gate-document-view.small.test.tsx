import { describe, expect, test } from "bun:test";

import { isValidElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import {
  GateDocumentContent,
  GateDocumentRow,
} from "@/client/features/work-items/components/gate-document-view";
import type {
  DesignDisclosure,
  DisclosureKey,
} from "@/client/features/work-items/hooks/use-design-disclosure";
import { PLAIN_OVERVIEW } from "@/shared/design-overview.test-support";
import { REFUTATION_SAMPLE } from "@/shared/design-refutation.test-support";
import type { DesignView, RequirementsView } from "@/shared/gate-document-text";

const DESIGN: DesignView = {
  summary: "Add a search box",
  approach: "Filter the posts by **title**.\n\n```ts\nfilter();\n```",
  files: ["src/list.ts", "src/list.test.ts"],
  openQuestions: ["Should the search ignore case?"],
  overview: null,
  answers: [],
  mockup: null,
  mockupVersion: 0,
  mockupRedoable: false,
  details: null,
  decision: null,
  digest: "d".repeat(64),
  costUsd: 0.5,
  activeMs: 4000,
  createdAt: "2026-12-04T09:10:00.000Z",
  approvedAt: null,
  approvedEntry: null,
  redoable: false,
  split: null,
  refutation: null,
};

type Options = {
  readonly open?: boolean;
  readonly onToggle?: () => void;
  readonly approvedText?: string;
  /** 説明を開いている、分ける案のサブタスクの順番。省くと、どれも閉じている。 */
  readonly openChildren?: readonly number[];
  /** 反証の、畳んだ反論を開いているか。省くと、閉じている。 */
  readonly openRefutation?: boolean;
  /** 要点の下の全文を開いているか。省くと、閉じている。 */
  readonly openText?: boolean;
  /** 開閉する行を押したときに呼ぶ関数。 */
  readonly onToggleChild?: (key: DisclosureKey) => void;
  /** 設計が前提にした要件の受け入れ条件。省くと、見つからないとき。 */
  readonly acceptanceCriteria?: readonly string[];
};

// 分ける案の、サブタスクごとの説明の開閉の見本。
function disclosureOf(options: Options): DesignDisclosure {
  return {
    isOpen: (key) => {
      if (key === "refutation") return options.openRefutation ?? false;
      if (key === "text") return options.openText ?? false;
      return options.openChildren?.includes(key) ?? false;
    },
    toggleOf: (key) => () => options.onToggleChild?.(key),
    bodyIdOf: (key) => `split-${key}`,
  };
}

function view(design: DesignView, options: Options = {}) {
  return GateDocumentRow({
    document: "design",
    content: design,
    approvedText: options.approvedText,
    bodyId: "body-1",
    open: options.open ?? false,
    onToggle: options.onToggle ?? (() => {}),
    acceptanceCriteria: options.acceptanceCriteria ?? [],
    disclosure: disclosureOf(options),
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

// 分ける案のサブタスクの行と、反証の反論を開く行までの部品。フックを使わないので、関数として呼んで、描いた要素を取り出せる。
const SPLIT_COMPONENTS = [
  "GateDocumentContent",
  "DesignContent",
  "SplitContent",
  "SplitChildRow",
  "DesignRefutationContent",
  "OverviewedDesign",
  "DesignOverviewContent",
  "DesignFullText",
  "DesignFold",
  "FoldRow",
];

// 部品を描いた要素に置き換えながら、押せる要素の `onClick` を、`aria-controls` の値ごとに集める。
function pressesOf(node: unknown): Map<unknown, () => unknown> {
  if (Array.isArray(node)) {
    return new Map(node.flatMap((child) => [...pressesOf(child)]));
  }
  if (!isValidElement(node)) return new Map();
  const props = propsOf(node);
  const { type } = node;
  if (typeof type === "function" && SPLIT_COMPONENTS.includes(type.name)) {
    return pressesOf(Reflect.apply(type, undefined, [props]));
  }
  const presses = pressesOf(props.children);
  const { onClick } = props;
  if (typeof onClick === "function") {
    presses.set(props["aria-controls"], () =>
      Reflect.apply(onClick, undefined, []),
    );
  }
  return presses;
}

describe("GateDocumentRow of a design", () => {
  test("says the number of the files and of the points that are not decided", () => {
    expect(textOf(html(DESIGN))).toContain(
      "設計: ファイル2件、決まっていない点1件",
    );
  });

  test("adds when a person approved the design to the closed row", () => {
    expect(
      textOf(html(DESIGN, { approvedText: "12月15日 0:20 に承認" })),
    ).toContain(
      "設計: ファイル2件、決まっていない点1件 · 12月15日 0:20 に承認",
    );
  });

  test("keeps the separator with the first word of the approval, so a line never ends with it", () => {
    expect(html(DESIGN, { approvedText: "12月15日 0:20 に承認" })).toContain(
      '<span class="whitespace-nowrap">· 12月</span>',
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
  constraints: ["Keep the list under one second"],
  outOfScope: ["Searching the body of a post"],
  openQuestions: ["Should the search ignore case?"],
  digest: "f".repeat(64),
  costUsd: 0.5,
  activeMs: 4000,
  createdAt: "2026-12-04T09:10:00.000Z",
  approvedAt: null,
  approvedEntry: null,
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
      acceptanceCriteria: [],
      disclosure: disclosureOf(options),
    }),
  );
}

describe("GateDocumentRow of a design with a split", () => {
  const SPLIT: NonNullable<DesignView["split"]> = {
    children: [
      {
        title: "Show the results",
        description: "List the **posts** that match.",
        criteria: [3, 2],
        order: 2,
        dependsOn: [1],
      },
      {
        title: "Add the box",
        description: "Only the box.",
        criteria: [1],
        order: 1,
        dependsOn: [],
      },
    ],
    noSplitReason: "",
  };
  const SPLIT_DESIGN = { ...DESIGN, split: SPLIT };

  test("says the number of the children in the closed row", () => {
    expect(textOf(html(SPLIT_DESIGN))).toContain(
      "設計: サブタスク2件に分ける案",
    );
  });

  test("lists the children in their order, with the criteria and the children that block them", () => {
    const text = textOf(html(SPLIT_DESIGN, { open: true }));

    expect(text).toContain("分ける案");
    expect(text.indexOf("Add the box")).toBeLessThan(
      text.indexOf("Show the results"),
    );
    expect(text).toContain("要件 1");
    expect(text).toContain("要件 2、3 · ブロック元: 1番目");
  });

  test("keeps the description of a child closed at first", () => {
    const markup = html(SPLIT_DESIGN, { open: true });

    expect(textOf(markup)).not.toContain("Only the box.");
    expect(markup).toContain('aria-controls="split-1"');
    expect(markup).toContain('id="split-1"');
  });

  test("shows the description of an open child as Markdown", () => {
    const markup = html(SPLIT_DESIGN, { open: true, openChildren: [2] });

    expect(markup).toContain("<strong>posts</strong>");
    expect(textOf(markup)).not.toContain("Only the box.");
  });

  test("asks to open the child whose row is pressed", () => {
    const toggled: DisclosureKey[] = [];
    const presses = pressesOf(
      view(SPLIT_DESIGN, {
        open: true,
        onToggleChild: (order) => toggled.push(order),
      }),
    );
    presses.get("split-2")?.();

    expect(toggled).toEqual([2]);
  });

  test("lists the criteria of an open child after its description, with their numbers", () => {
    const markup = html(SPLIT_DESIGN, {
      open: true,
      openChildren: [2],
      acceptanceCriteria: ["Has a box", "Lists the posts", "Says **none**"],
    });
    const text = textOf(markup);

    expect(text.indexOf("受け持つ受け入れ条件")).toBeGreaterThan(
      text.indexOf("that match."),
    );
    expect(markup.match(/<li value="\d+"[^>]*>[^<]*/g)).toEqual([
      '<li value="2" class="wrap-anywhere">Lists the posts',
      '<li value="3" class="wrap-anywhere">Says **none**',
    ]);
  });

  test("keeps the text of the criteria out of a closed child", () => {
    const text = textOf(
      html(SPLIT_DESIGN, {
        open: true,
        acceptanceCriteria: ["Has a box", "Lists the posts", "Says none"],
      }),
    );

    expect(text).toContain("要件 2、3");
    expect(text).not.toContain("Lists the posts");
  });

  test("leaves out the heading of the criteria when the requirements are not found", () => {
    expect(
      textOf(html(SPLIT_DESIGN, { open: true, openChildren: [2] })),
    ).not.toContain("受け持つ受け入れ条件");
  });

  test("shows the reason for not splitting as one paragraph", () => {
    const text = textOf(
      html(
        { ...DESIGN, split: { children: [], noSplitReason: "It is small." } },
        { open: true },
      ),
    );

    expect(text).toContain("分けない理由");
    expect(text).toContain("It is small.");
  });

  test("shows nothing of a split that keeps the item whole without a reason", () => {
    const text = textOf(
      html(
        { ...DESIGN, split: { children: [], noSplitReason: "" } },
        { open: true },
      ),
    );

    expect(text).not.toContain("分け");
  });
});

describe("GateDocumentRow of requirements", () => {
  test("says the number of the criteria and of the points that are not decided", () => {
    expect(textOf(requirementsHtml(REQUIREMENTS))).toContain(
      "要件: 受け入れ条件2件、決まっていない点1件",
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
      "要件: 受け入れ条件2件、決まっていない点1件 · 12月15日 0:20 に承認",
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
        {
          ...REQUIREMENTS,
          constraints: [],
          outOfScope: [],
          openQuestions: [],
        },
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

  test("puts what a person decides before the long lists", () => {
    const text = textOf(requirementsHtml(REQUIREMENTS, { open: true }));
    const body = text.slice(text.indexOf("要約"));
    const names = [
      "要約",
      "やらないこと",
      "決まっていない点",
      "受け入れ条件",
      "守る条件",
    ];

    expect(names.toSorted((a, b) => body.indexOf(a) - body.indexOf(b))).toEqual(
      names,
    );
  });

  test("numbers the criteria and the conditions to keep", () => {
    expect(
      requirementsHtml(REQUIREMENTS, { open: true }).match(/<ol /g)?.length,
    ).toBe(2);
  });

  test("puts the advice of an open point on its own line", () => {
    expect(
      requirementsHtml(
        { ...REQUIREMENTS, openQuestions: ["Which one?(The first one)"] },
        { open: true },
      ),
    ).toMatch(/<\/p><p [^>]*><span[^>]*>The first/);
  });

  test("shows the answer that a person gave to an open point", () => {
    expect(
      textOf(
        requirementsHtml(
          {
            ...REQUIREMENTS,
            openQuestions: ["Who?(Us) → 人の答え: 「Who?」には「them」"],
          },
          { open: true },
        ),
      ),
    ).toContain("人の答え: 「Who?」には「them」");
  });

  test("leaves out the section of the conditions to keep when there is none", () => {
    expect(
      textOf(
        requirementsHtml({ ...REQUIREMENTS, constraints: [] }, { open: true }),
      ),
    ).not.toContain("守る条件");
  });

  test("leaves out the section of what is left out when there is none", () => {
    expect(
      textOf(
        requirementsHtml({ ...REQUIREMENTS, outOfScope: [] }, { open: true }),
      ),
    ).not.toContain("やらないこと");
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

describe("the refutation of a design", () => {
  const REFUTED: DesignView = { ...DESIGN, refutation: REFUTATION_SAMPLE };

  test("comes after the rest of the design", () => {
    expect(textOf(html(REFUTED, { open: true }))).toMatch(
      /方針.*決まっていない点.*反証.*MARK-must-title/s,
    );
  });

  test("asks to open the other objections when their row is pressed", () => {
    const toggled: DisclosureKey[] = [];
    const presses = pressesOf(
      view(REFUTED, { open: true, onToggleChild: (key) => toggled.push(key) }),
    );
    presses.get("split-refutation")?.();

    expect(toggled).toEqual(["refutation"]);
  });
});

describe("the impact and the sections of a design", () => {
  const DETAILED: DesignView = {
    ...DESIGN,
    details: {
      impact: "The drafts use the **same** list.",
      sections: [
        { kind: "screen", text: "A box above the list." },
        { kind: "test", text: "Narrow the list by a word." },
      ],
    },
  };

  test("shows what the approval depends on between the approach and the impact", () => {
    const decision = {
      irreversible: ["The notes are deleted."],
      personSteps: [],
      notDoing: ["A search over the `comments`"],
      alternatives: [],
    };

    expect(textOf(html({ ...DETAILED, decision }, { open: true }))).toMatch(
      /方針.*取り返しがつかないこと.*The notes are deleted\..*やらないこと.*A search over the comments.*影響の範囲/s,
    );
  });

  test("shows them after the approach, with the sections that do not apply", () => {
    expect(textOf(html(DETAILED, { open: true }))).toMatch(
      /方針.*影響の範囲.*The drafts use the same list\..*画面と出力.*A box above the list\..*テスト.*Narrow the list by a word\..*当てはまらない節: データ.*変える見込みのファイル/s,
    );
  });

  test("shows the mockup right under the section of the screens", () => {
    const markup = renderToStaticMarkup(
      GateDocumentRow({
        document: "design",
        content: DETAILED,
        approvedText: undefined,
        bodyId: "body-1",
        open: true,
        onToggle: () => {},
        mockup: "The mockup",
        acceptanceCriteria: [],
        disclosure: disclosureOf({}),
      }),
    );

    expect(textOf(markup)).toMatch(
      /A box above the list\.\s*The mockup\s*テスト/,
    );
  });

  test("shows no line of sections for a design stored before them", () => {
    expect(textOf(html(DESIGN, { open: true }))).not.toContain(
      "当てはまらない節",
    );
  });
});

describe("a design with an overview", () => {
  const OVERVIEWED: DesignView = {
    ...DESIGN,
    overview: PLAIN_OVERVIEW,
    refutation: { ...REFUTATION_SAMPLE, objections: [], dropped: [] },
  };

  const content = (
    design: DesignView,
    options: Options & { readonly requirements?: RequirementsView } = {},
  ) =>
    textOf(
      renderToStaticMarkup(
        <GateDocumentContent
          document="design"
          content={design}
          requirements={options.requirements}
          mockup={<p>THE MOCKUP</p>}
          acceptanceCriteria={[]}
          disclosure={disclosureOf(options)}
        />,
      ),
    );

  test("shows the overview, the mockup and the open points, and folds the text", () => {
    expect(content(OVERVIEWED)).toBe(
      "It retries by itselfIt stops at night変わるものNow it stops. After this it retriesTHE MOCKUP決まっていない点Should the search ignore case?承認した後に、あなたがすること1.PR を確認して、マージする設計の全文",
    );
  });

  test("opens the text of the design without the points that are already shown", () => {
    const [, text] = content(OVERVIEWED, { openText: true }).split(
      "設計の全文",
    );

    expect(text).toMatch(
      /^要約Add a search box方針.*変える見込みのファイル.*反証/s,
    );
  });

  test("puts the requirements that are reviewed together before the design", () => {
    const text = content(OVERVIEWED, {
      openText: true,
      requirements: {
        ...REQUIREMENTS,
        openQuestions: ["Which order?"],
      },
    });

    expect(text.replaceAll(/\s+/g, " ")).toMatch(
      /決まっていない点Which order\?Should the search ignore case\?承認した後に.*要件と設計の全文要件要約.*設計要約/,
    );
  });

  test("asks to open the text when its row is pressed", () => {
    const toggled: DisclosureKey[] = [];
    const presses = pressesOf(
      view(OVERVIEWED, {
        open: true,
        onToggleChild: (key) => toggled.push(key),
      }),
    );
    presses.get("split-text")?.();

    expect(toggled).toEqual(["text"]);
  });

  test("shows the proposed split beside the overview", () => {
    const split: DesignView["split"] = {
      children: [
        {
          title: "Count first",
          description: "D",
          criteria: [],
          order: 1,
          dependsOn: [],
        },
      ],
      noSplitReason: "",
    };

    expect(content({ ...OVERVIEWED, split })).toMatch(
      /サブタスク1件に分けて進める1\.Count first承認した後に、あなたがすること1\.サブタスクごとに、PR を確認してマージする設計の全文$/,
    );
  });

  test("tells the facts of a child item inside it, once it is opened", () => {
    const split: DesignView["split"] = {
      children: [
        {
          title: "Count first",
          description: "D",
          criteria: [1],
          order: 1,
          dependsOn: [],
        },
      ],
      noSplitReason: "",
    };

    expect(content({ ...OVERVIEWED, split }, { openChildren: [1] })).toContain(
      "1.Count first要件 1D",
    );
  });

  test("keeps the reason for not splitting in the folded text", () => {
    const split = { children: [], noSplitReason: "It is small." };

    expect(content({ ...OVERVIEWED, split })).not.toContain("It is small.");
  });

  test.each(["failed", "skipped"] as const)(
    "tells beside the overview that the refutation was %s",
    (outcome) => {
      const refutation = {
        ...REFUTATION_SAMPLE,
        outcome,
        reason: outcome === "failed" ? "agent_error" : "budget_short",
        objections: [],
        dropped: [],
      } as const;

      expect(content({ ...OVERVIEWED, refutation })).toMatch(
        /反証.+設計の全文$/,
      );
    },
  );

  test("folds the note that a change has no screen", () => {
    const mockup = { outcome: "not_needed", reason: "Only a log." } as const;

    expect(content({ ...OVERVIEWED, mockup })).not.toContain("THE MOCKUP");
  });

  test("shows the objections that were left unfixed beside the overview", () => {
    const [left] = REFUTATION_SAMPLE.objections;

    expect(content({ ...OVERVIEWED, refutation: REFUTATION_SAMPLE })).toContain(
      left?.title ?? "none",
    );
  });

  const ASKED: DesignView = {
    ...OVERVIEWED,
    openQuestions: ["Should the search ignore case?", "Who reads it?"],
    overview: {
      ...PLAIN_OVERVIEW,
      questions: [
        {
          text: "Ignore case?",
          options: ["Yes"],
          recommended: 1,
          reason: "",
          points: ["Should the search ignore case?"],
          when: null,
          redoOptions: [],
        },
      ],
    },
  };

  test("shows the questions to answer in place of their points at the gate", () => {
    const markup = renderToStaticMarkup(
      <GateDocumentContent
        document="design"
        content={ASKED}
        questions={<p>THE QUESTIONS</p>}
        acceptanceCriteria={[]}
        disclosure={disclosureOf({})}
      />,
    );

    expect(textOf(markup)).toContain(
      "THE QUESTIONS決まっていない点Who reads it?承認した後に",
    );
  });

  test("shows the points as they are where nobody can answer", () => {
    expect(content(ASKED)).toContain(
      "決まっていない点Should the search ignore case?Who reads it?",
    );
  });

  test("shows what a person decided in an approved design, and what was left", () => {
    const approved: DesignView = {
      ...ASKED,
      openQuestions: ["Should the search ignore case? → 人の答え: Yes"],
      answers: [
        { question: "Ignore case?", answer: "Yes" },
        { question: "Who?", answer: null },
      ],
    };

    expect(content(approved)).toContain(
      "決めたことIgnore case?YesWho?未回答承認した後に",
    );
  });
});

describe("the requirements at the gate", () => {
  const atGate = (content: typeof REQUIREMENTS): string =>
    textOf(
      renderToStaticMarkup(
        GateDocumentContent({
          document: "requirements",
          content,
          atGate: true,
          acceptanceCriteria: [],
          disclosure: disclosureOf({}),
        }),
      ),
    );

  test("names the open points as what the person decides, with their number", () => {
    expect(atGate(REQUIREMENTS)).toContain("あなたが決めること1");
  });

  test("gives the number of the criteria in their heading", () => {
    expect(atGate(REQUIREMENTS)).toContain("受け入れ条件2");
  });

  test("starts with the summary, without a heading", () => {
    expect(atGate(REQUIREMENTS)).toMatch(/^Readers can search the posts/);
  });
});
