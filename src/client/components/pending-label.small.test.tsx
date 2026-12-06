import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { PendingLabel } from "@/client/components/pending-label";

const SR_ONLY = /<span class="sr-only">([^<]*)<\/span>/;

describe("PendingLabel", () => {
  test.each(["保存中", "読み込み中", "確かめ中"])(
    "announces the given text while pending: %s",
    (pendingText) => {
      const html = renderToStaticMarkup(
        <PendingLabel pending pendingText={pendingText}>
          ボタン
        </PendingLabel>,
      );
      expect(SR_ONLY.exec(html)?.[1]?.trim()).toBe(pendingText);
    },
  );

  test("announces nothing while not pending", () => {
    const html = renderToStaticMarkup(
      <PendingLabel pending={false} pendingText="読み込み中">
        ボタン
      </PendingLabel>,
    );
    expect(html).not.toContain("sr-only");
  });

  test("announces nothing once done", () => {
    const html = renderToStaticMarkup(
      <PendingLabel pending={false} done pendingText="保存中">
        ボタン
      </PendingLabel>,
    );
    expect(html).not.toContain("sr-only");
  });

  test("shows the spinner while pending", () => {
    const html = renderToStaticMarkup(
      <PendingLabel pending pendingText="保存中">
        ボタン
      </PendingLabel>,
    );
    expect(html).toContain("animate-spin");
  });

  test("shows the check mark once done", () => {
    const html = renderToStaticMarkup(
      <PendingLabel pending={false} done pendingText="保存中">
        ボタン
      </PendingLabel>,
    );
    expect(html).toContain("lucide-check");
  });

  test("prefers the spinner when both pending and done", () => {
    const html = renderToStaticMarkup(
      <PendingLabel pending done pendingText="保存中">
        ボタン
      </PendingLabel>,
    );
    expect(html).not.toContain("lucide-check");
  });

  test("shows no mark when idle", () => {
    const html = renderToStaticMarkup(
      <PendingLabel pending={false} pendingText="保存中">
        ボタン
      </PendingLabel>,
    );
    expect(html).not.toContain("<svg");
  });
});
