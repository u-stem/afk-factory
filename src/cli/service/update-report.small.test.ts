import { describe, expect, test } from "bun:test";

import {
  formatReport,
  notServiceReport,
  UPDATE_BLOCKERS,
  UPDATE_REPORT_FORMAT,
  type UpdateReport,
} from "@/cli/service/update-report";
import { UPDATE_BLOCKERS as SERVER_BLOCKERS } from "@/server/domain/update-status";
import { parseUpdateReport } from "@/server/infrastructure/afkctl/afkctl-updater";

// サーバーは CLI を import できないので、報告の形はサーバー側にも書いてある。
// CLI が出す報告を、サーバーの読み方に通して、食い違いを見つける。

const COMMIT = "cd".repeat(20);

function report(overrides: Partial<UpdateReport> = {}): UpdateReport {
  return {
    format: UPDATE_REPORT_FORMAT,
    service: { port: 23500 },
    head: { tag: "v0.21.0", commit: COMMIT },
    latest: { tag: "v0.22.0", commit: COMMIT },
    update: true,
    blocker: null,
    ...overrides,
  };
}

describe("the report of the update check", () => {
  test("has the same blockers as the server", () => {
    expect([...UPDATE_BLOCKERS]).toEqual([...SERVER_BLOCKERS]);
  });

  test("is read by the server when a new release can be installed", () => {
    expect(parseUpdateReport(formatReport(report()))).toEqual({
      kind: "available",
      tag: "v0.22.0",
      blocker: null,
    });
  });

  test.each(UPDATE_BLOCKERS)(
    "is read by the server with the blocker %s",
    (blocker) => {
      expect(parseUpdateReport(formatReport(report({ blocker })))).toEqual({
        kind: "available",
        tag: "v0.22.0",
        blocker,
      });
    },
  );

  test("is read by the server when the checkout is current", () => {
    expect(parseUpdateReport(formatReport(report({ update: false })))).toEqual({
      kind: "current",
      head: { tag: "v0.21.0", commit: COMMIT },
    });
  });

  test("is read by the server when the checkout has no release tag", () => {
    expect(
      parseUpdateReport(
        formatReport(report({ head: { tag: null, commit: COMMIT } })),
      ),
    ).toEqual({ kind: "available", tag: "v0.22.0", blocker: null });
  });

  test("is read by the server when the server is not the service", () => {
    expect(parseUpdateReport(formatReport(notServiceReport()))).toEqual({
      kind: "not-service",
    });
  });

  test("is one line", () => {
    expect(formatReport(report())).not.toContain("\n");
  });
});
