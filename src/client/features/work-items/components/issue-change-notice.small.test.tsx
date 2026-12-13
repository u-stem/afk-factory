import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { IssueChangeNotice } from "@/client/features/work-items/components/issue-change-notice";
import type { ActionControl } from "@/client/features/work-items/hooks/use-item-action";

const CONTROL: ActionControl = {
  start: () => Promise.resolve(),
  pending: false,
  saving: false,
};

const URL = "https://github.com/acme/blog/issues/12";

function render(
  changes: { bodyEditedAt: string | null; newComments: number } | null,
  takeIn: "edit" | "request" | "redo" = "edit",
): string {
  return renderToStaticMarkup(
    <IssueChangeNotice
      changes={changes}
      takeIn={takeIn}
      issueUrl={URL}
      ack={CONTROL}
    />,
  );
}

const BOTH = { bodyEditedAt: "2026-12-10T09:00:00.000Z", newComments: 2 };

// 文は、折り返しの印(`Phrases`)で区切るので、タグを除いて、続けた文字を調べる。
function textOf(html: string): string {
  return html.replace(/<[^>]*>/g, "");
}

describe("IssueChangeNotice", () => {
  test("renders nothing when nothing changed", () => {
    expect(render(null)).toBe("");
  });

  test("names the change in the title", () => {
    expect(textOf(render(BOTH))).toContain(
      "元の Issue の本文が編集され、新しいコメントが 2 件あります",
    );
  });

  test("tells how to take the change in", () => {
    expect(textOf(render(BOTH, "request"))).toContain(
      "「修正依頼・質問」で伝えてください",
    );
  });

  test("links the Issue on GitHub in a new tab", () => {
    expect(render(BOTH)).toContain(`href="${URL}" target="_blank"`);
  });

  test("names the link", () => {
    expect(textOf(render(BOTH))).toContain("GitHub で開く");
  });

  test("puts the button that acknowledges the change", () => {
    expect(textOf(render(BOTH))).toContain("確認済みにする");
  });

  test("is a note that is named after the Issue", () => {
    expect(render(BOTH)).toContain('aria-label="元の Issue の変更"');
  });

  test("is not a live region", () => {
    expect(render(BOTH)).not.toContain("aria-live");
  });

  test("marks the button as busy while it sends", () => {
    const html = renderToStaticMarkup(
      <IssueChangeNotice
        changes={BOTH}
        takeIn="edit"
        issueUrl={URL}
        ack={{ ...CONTROL, saving: true, pending: true }}
      />,
    );

    expect(html).toContain('aria-busy="true"');
  });
});
