import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { SetupDraftBody } from "@/client/features/work-items/components/setup-draft-body";
import {
  NOTICE_NO_OUTPUT_TEXT,
  REVIEW_POINTS_TITLE,
  truncatedPathsText,
} from "@/client/lib/draft-text";
import type { RunSetup, SetupNotice } from "@/shared/api-types";

// リンクにも太字にも読めそうな、Markdown と HTML の形の文字。文として出ることを確かめるのに使う。
const MARKUP = "[x](http://e) <b>bold</b> **star**";
// 流す前に人が読む全文。折り返してよい場所が多く、先頭と途中に空白を持つ。
const LONG_COMMAND = `  bun   run build --mode production --out-dir dist/some/long/path/name --flag=value --another-flag=another-value ${"x".repeat(60)}`;

const LEAD = "エージェントがリポジトリを読んで作った";

type Draft = RunSetup["draft"];

const EMPTY_DRAFT: Draft = {
  setup: [],
  checks: [],
  excluded: [],
  reviewPoints: [],
  removedChecks: [],
  prTemplate: null,
  protectedPaths: [],
  claudeMd: null,
};

// 取り出し元が文として出す、エージェントやリポジトリが書いた文字を、すべて持つ案。
const FULL_DRAFT: Draft = {
  setup: [
    {
      run: "setupcommand",
      source: { path: "setuppath", key: "setupkey" },
      reason: `setupreason ${MARKUP}`,
      edited: false,
    },
  ],
  checks: [
    {
      name: `checkname ${MARKUP}`,
      run: LONG_COMMAND,
      source: null,
      reason: `checkreason ${MARKUP}`,
      edited: false,
    },
  ],
  excluded: [
    {
      by: "agent",
      run: "excludedcommand",
      reason: `excludedreason ${MARKUP}`,
    },
    {
      by: "factory",
      rule: "shell_symbols",
      run: "factoryexcluded",
      reason: "flow",
    },
  ],
  reviewPoints: [`reviewpoint ${MARKUP}`],
  removedChecks: ["removedcheck"],
  prTemplate: `templatepath ${MARKUP}`,
  protectedPaths: [`protectedpath ${MARKUP}`],
  claudeMd: { text: `claudemdtext ${MARKUP}`, included: true },
};

const FAILED_NOTICE: SetupNotice = {
  kind: "check_failed",
  phase: "checks",
  name: `failedname ${MARKUP}`,
  run: `failedcommand ${MARKUP}`,
  outputTail: `failedoutput ${MARKUP}`,
};

function setupWith(
  draft: Draft,
  notice: SetupNotice | null,
  approved = false,
): RunSetup {
  return { version: 1, approved, draft, notice };
}

function render(setup: RunSetup) {
  return renderToStaticMarkup(<SetupDraftBody setup={setup} />);
}

// 画面に出る文字を、文書の順に並べる。タグは外し、実体参照は元の文字に戻す。
function textOf(html: string) {
  return html
    .replace(/<[^>]*>/g, "")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&#x27;", "'")
    .replaceAll("&amp;", "&");
}

// 文として出ることを確かめる、エージェントとリポジトリが書いた文字。
const AGENT_TEXTS = [
  `failedname ${MARKUP}`,
  `failedoutput ${MARKUP}`,
  `reviewpoint ${MARKUP}`,
  `setupreason ${MARKUP}`,
  `checkreason ${MARKUP}`,
  `excludedreason ${MARKUP}`,
  `templatepath ${MARKUP}`,
  `protectedpath ${MARKUP}`,
  `claudemdtext ${MARKUP}`,
];

describe("SetupDraftBody order", () => {
  const text = textOf(render(setupWith(FULL_DRAFT, FAILED_NOTICE)));

  test.each(AGENT_TEXTS)("puts the lead before %s", (agentText) => {
    expect(text.indexOf(LEAD)).toBeLessThan(text.indexOf(agentText));
  });

  test("finds the lead in the text", () => {
    expect(text.indexOf(LEAD)).toBeGreaterThanOrEqual(0);
  });

  test("puts the lead before the command that failed", () => {
    expect(text.indexOf(LEAD)).toBeLessThan(text.indexOf("failedcommand"));
  });

  test("puts the returned notice after the lead and before the review points", () => {
    expect(text.indexOf("failedname")).toBeLessThan(
      text.indexOf(REVIEW_POINTS_TITLE),
    );
  });

  test("puts the risk sentence before the returned notice", () => {
    expect(text.indexOf("承認すると、下のコマンドを")).toBeLessThan(
      text.indexOf("failedname"),
    );
  });
});

describe("SetupDraftBody plain text", () => {
  const html = render(setupWith(FULL_DRAFT, FAILED_NOTICE));

  test("makes no link out of the text the agent wrote", () => {
    expect(html).not.toMatch(/<a[\s>]/);
  });

  test("makes no bold out of the text the agent wrote", () => {
    expect(html).not.toMatch(/<(?:b|strong)[\s>]/);
  });

  test("shows the Markdown and HTML shapes as they were written", () => {
    expect(textOf(html)).toContain(`claudemdtext ${MARKUP}`);
  });

  test("shows the whole of a long command, with its spaces", () => {
    expect(textOf(html)).toContain(LONG_COMMAND);
  });

  test("shows the command that failed in full", () => {
    expect(textOf(html)).toContain(`failedcommand ${MARKUP}`);
  });
});

describe("SetupDraftBody without a returned notice", () => {
  test("leaves out the note", () => {
    expect(render(setupWith(FULL_DRAFT, null))).not.toContain('role="note"');
  });
});

describe("SetupDraftBody returned notice", () => {
  test("names the phase when no check was named", () => {
    const html = render(
      setupWith(EMPTY_DRAFT, {
        kind: "check_failed",
        phase: "setup",
        name: null,
        run: "bun install",
        outputTail: "boom",
      }),
    );

    expect(textOf(html)).toContain(
      "確かめで、setup のコマンドが通りませんでした。",
    );
  });

  test("says so when the command printed nothing", () => {
    const html = render(
      setupWith(EMPTY_DRAFT, { ...FAILED_NOTICE, outputTail: "  \n" }),
    );

    expect(textOf(html)).toContain(NOTICE_NO_OUTPUT_TEXT);
  });

  test("lists the paths that were left over", () => {
    const html = render(
      setupWith(EMPTY_DRAFT, {
        kind: "leftover",
        phase: "checks",
        paths: ["leftoverpath"],
        truncated: false,
      }),
    );

    expect(textOf(html)).toContain("leftoverpath");
  });

  test("says when the list of paths was cut short", () => {
    const html = render(
      setupWith(EMPTY_DRAFT, {
        kind: "changed",
        paths: ["changedpath", "otherpath"],
        truncated: true,
      }),
    );

    expect(textOf(html)).toContain(truncatedPathsText(2));
  });

  test("leaves out the cut-short sentence for a whole list", () => {
    const html = render(
      setupWith(EMPTY_DRAFT, {
        kind: "changed",
        paths: ["changedpath"],
        truncated: false,
      }),
    );

    expect(textOf(html)).not.toContain("だけを並べています");
  });

  test("shows no output box for a notice about paths", () => {
    const html = render(
      setupWith(EMPTY_DRAFT, {
        kind: "changed",
        paths: ["changedpath"],
        truncated: false,
      }),
    );

    expect(html).not.toContain("<pre");
  });
});

describe("SetupDraftBody draft", () => {
  test("says there is nothing where the draft has no value", () => {
    expect(textOf(render(setupWith(EMPTY_DRAFT, null)))).toContain("なし");
  });

  test("leaves out the review points when there are none", () => {
    expect(textOf(render(setupWith(EMPTY_DRAFT, null)))).not.toContain(
      REVIEW_POINTS_TITLE,
    );
  });

  test("leaves out the CLAUDE.md section when the draft has none", () => {
    expect(textOf(render(setupWith(EMPTY_DRAFT, null)))).not.toContain(
      "エージェントへの指示（全文）",
    );
  });

  test("lists the checks that a rebuild removed", () => {
    expect(textOf(render(setupWith(FULL_DRAFT, null)))).toContain(
      "消えた検証: removedcheck",
    );
  });

  test("lists the commands the factory left out", () => {
    expect(textOf(render(setupWith(FULL_DRAFT, null)))).toContain(
      "factoryexcluded",
    );
  });

  test("tells that CLAUDE.md was left out by the approval", () => {
    const draft: Draft = {
      ...FULL_DRAFT,
      claudeMd: { text: "text", included: false },
    };

    expect(textOf(render(setupWith(draft, null)))).toContain(
      "承認で、足さないと決めました。",
    );
  });
});
