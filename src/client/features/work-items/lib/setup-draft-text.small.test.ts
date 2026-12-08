import { describe, expect, test } from "bun:test";

import {
  claudeMdNote,
  setupApprovalFailureMessage,
  setupNoticeGuidance,
  setupNoticeOutput,
} from "@/client/features/work-items/lib/setup-draft-text";
import { code, plain, quotedLabel } from "@/client/lib/text-parts";

const APPROVE = quotedLabel("承認…");

describe("claudeMdNote", () => {
  test("says the switch is chosen when approving while it is included", () => {
    expect(claudeMdNote(true)).toBe(
      "実装のエージェントが従う指示になります。足すかは、承認のときに選べます。",
    );
  });

  test("says it was decided not to add it", () => {
    expect(claudeMdNote(false)).toBe("承認で、足さないと決めました。");
  });
});

describe("setupNoticeGuidance", () => {
  test("tells to fix the command with the approval for a failed check", () => {
    expect(
      setupNoticeGuidance({
        kind: "check_failed",
        phase: "checks",
        name: "test",
        run: "bun test",
        outputTail: "x",
      }),
    ).toEqual([
      APPROVE,
      plain("でコマンドを直して、もう一度確かめてください。"),
    ]);
  });

  test("tells to ignore the leftover paths first", () => {
    expect(
      setupNoticeGuidance({
        kind: "leftover",
        phase: "setup",
        paths: ["dist"],
        truncated: false,
      }),
    ).toEqual([
      plain("残ったパスを、既定のブランチの "),
      code(".gitignore"),
      plain(" に足してから、"),
      APPROVE,
      plain("でもう一度確かめてください。"),
    ]);
  });

  test("tells to cancel and redo when the default branch moved", () => {
    expect(
      setupNoticeGuidance({
        kind: "changed",
        paths: ["package.json"],
        truncated: false,
      }),
    ).toEqual([
      plain("古い中身から作った案なので、中止してから"),
      quotedLabel("やり直す"),
      plain("で、作り直してください。"),
    ]);
  });
});

describe("setupNoticeOutput", () => {
  test("gives the output tail of a failed command", () => {
    expect(
      setupNoticeOutput({
        kind: "check_failed",
        phase: "checks",
        name: "test",
        run: "bun test",
        outputTail: "1 fail",
      }),
    ).toEqual({ output: "1 fail" });
  });

  test("says there was no output when the failed command printed nothing", () => {
    expect(
      setupNoticeOutput({
        kind: "check_failed",
        phase: "checks",
        name: null,
        run: "bun test",
        outputTail: "  ",
      }),
    ).toBe("no_output");
  });

  test("gives nothing for a notice about leftover files", () => {
    expect(
      setupNoticeOutput({
        kind: "leftover",
        phase: "checks",
        paths: ["a"],
        truncated: false,
      }),
    ).toBeNull();
  });
});

describe("setupApprovalFailureMessage", () => {
  test("says the work item is gone", () => {
    expect(setupApprovalFailureMessage("not_found")).toBe(
      "この作業項目は、もうありません。",
    );
  });

  test("tells that the shown draft changed", () => {
    expect(setupApprovalFailureMessage("stale")).toBe(
      "設定の案の状態が変わりました。もう一度確かめてください。",
    );
  });
});
