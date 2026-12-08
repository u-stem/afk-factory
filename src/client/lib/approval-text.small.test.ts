import { describe, expect, test } from "bun:test";

import {
  APPROVAL_STALE_MESSAGE,
  approvalFailureMessage,
  approvalRowLabels,
} from "@/client/lib/approval-text";
import { connectionFailureMessage } from "@/client/lib/form-errors";

describe("approvalRowLabels", () => {
  test.each([
    [
      "a setup command",
      "setup",
      "",
      {
        field: "2 番目のコマンド",
        remove: "2 番目のコマンドを消す",
      },
    ],
    [
      "a protected path",
      "protectedPaths",
      "",
      {
        field: "2 番目のパス",
        remove: "2 番目のパスを消す",
      },
    ],
    [
      "a check without a name",
      "checks",
      " ",
      {
        field: "2 番目の検証のコマンド",
        name: "2 番目の検証の名前",
        remove: "2 番目の検証を消す",
      },
    ],
    [
      "a named check",
      "checks",
      "test",
      {
        field: "2 番目の検証 test のコマンド",
        name: "2 番目の検証の名前",
        remove: "2 番目の検証 test を消す",
      },
    ],
  ] as const)("names the fields of %s", (_case, list, name, expected) => {
    expect(approvalRowLabels(list, 1, name)).toEqual(expected);
  });
});

describe("approvalFailureMessage", () => {
  test.each([
    ["stale", APPROVAL_STALE_MESSAGE],
    ["not_found", "gone"],
    [
      "invalid",
      "送った値を、サーバーが受け付けませんでした。もう一度お試しください。",
    ],
    ["network", connectionFailureMessage("network")],
    ["server", connectionFailureMessage("server")],
  ] as const)("gives the text of a %s failure", (reason, message) => {
    expect(approvalFailureMessage(reason, "gone")).toBe(message);
  });
});
