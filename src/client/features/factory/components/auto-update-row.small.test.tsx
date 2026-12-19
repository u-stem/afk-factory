import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import type { Factory } from "@/client/features/factory/api/factory-api";
import { AutoUpdateRow } from "@/client/features/factory/components/auto-update-row";

// 文だけを取り出す。改行の切れ目(`<wbr>`)と、包みの要素を除く。
function textOf(html: string): string {
  return html.replaceAll("<wbr/>", "").replaceAll(/<[^>]+>/g, "");
}

function render(checked: boolean, update: Factory["update"]): string {
  return renderToStaticMarkup(
    <AutoUpdateRow
      checked={checked}
      update={update}
      onCheckedChange={() => {}}
    />,
  );
}

describe("AutoUpdateRow", () => {
  test("names the row 自動で更新する", () => {
    expect(render(false, { kind: "current" })).toContain(
      ">自動で更新する</label>",
    );
  });

  test("says what happens when it is on", () => {
    expect(textOf(render(false, { kind: "current" }))).toContain(
      "新しい版が出たら、作業の合間に更新します。更新の間、サーバーは数秒から数分止まります。",
    );
  });

  test("shows the switch as on when it is on", () => {
    expect(render(true, { kind: "current" })).toContain('aria-checked="true"');
  });

  test("shows the switch as off when it is off", () => {
    expect(render(false, { kind: "current" })).toContain(
      'aria-checked="false"',
    );
  });

  test("can be changed when the server runs as the service", () => {
    expect(render(false, { kind: "current" })).not.toContain(
      'aria-disabled="true"',
    );
  });

  test("cannot be changed when the server does not run as the service", () => {
    expect(render(false, { kind: "not-service" })).toContain(
      'aria-disabled="true"',
    );
  });

  test("says why it cannot be changed", () => {
    expect(textOf(render(false, { kind: "not-service" }))).toContain(
      "サービスとして動かしていないため、更新を始められません。",
    );
  });

  test("keeps the value that was saved when it cannot be changed", () => {
    expect(render(true, { kind: "not-service" })).toContain(
      'aria-checked="true"',
    );
  });
});
