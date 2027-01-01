import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { LogRunBar } from "@/client/features/work-items/components/log-run-bar";

function runOf(attempt: number) {
  return {
    id: `run-${attempt}`,
    attempt,
    result: "succeeded",
    pauseReason: null,
    inputRequest: null,
    requirementsRedone: false,
    designRedone: false,
  } as const;
}

// 上の行を描く。`attempts` は回の数、`versions` は見せている回が使った版、`hasEntries` はログに件があるか。
function render(input: {
  readonly attempts: 1 | 2;
  readonly versions?: readonly string[];
  readonly hasEntries?: boolean;
}): string {
  const { attempts, versions = ["2.1.348"], hasEntries = true } = input;
  return renderToStaticMarkup(
    <LogRunBar
      runs={attempts === 1 ? [runOf(1)] : [runOf(2), runOf(1)]}
      run={{ id: `run-${attempts}`, claudeCodeVersions: versions }}
      hasEntries={hasEntries}
      onSelectRun={() => {}}
    />,
  );
}

const PICKER = 'data-slot="select-trigger"';

describe("LogRunBar", () => {
  test("puts the version of the run after the picker", () => {
    expect(render({ attempts: 2 })).toMatch(
      /data-slot="select-trigger".*Claude Code 2\.1\.348/,
    );
  });

  test("shows only the version when there is a single run to pick", () => {
    const html = render({ attempts: 1 });
    expect([
      html.includes(PICKER),
      html.includes("Claude Code 2.1.348"),
    ]).toEqual([false, true]);
  });

  test.each([
    ["the log has nothing to show", { hasEntries: false }],
    ["the run told no version", { versions: [] }],
  ])("shows only the picker when %s", (_case, given) => {
    const html = render({ attempts: 2, ...given });
    expect([html.includes(PICKER), html.includes("Claude Code")]).toEqual([
      true,
      false,
    ]);
  });

  test("draws nothing when there is neither a run to pick nor a version", () => {
    expect(render({ attempts: 1, versions: [] })).toBe("");
  });
});
