import { describe, expect, test } from "bun:test";

import {
  canRetryGithubOwnerRestore,
  githubOwnerAddedMessage,
  githubOwnerRemovedMessage,
  githubOwnerRestoreFailureMessage,
} from "@/client/features/settings/lib/github-owner-messages";

describe("githubOwnerAddedMessage", () => {
  test("names the owner", () => {
    const message = githubOwnerAddedMessage("acme");

    expect(message).toBe("acme を追加しました。");
  });

  test("adds the limit note when the add reaches the limit", () => {
    const message = githubOwnerAddedMessage("acme", 10);

    expect(message).toBe(
      "acme を追加しました。上限の10件に達しました。追加するには、どれかを外してください。",
    );
  });
});

describe("githubOwnerRemovedMessage", () => {
  test("names the owner", () => {
    const message = githubOwnerRemovedMessage("acme");

    expect(message).toBe("acme を外しました。");
  });
});

describe("githubOwnerRestoreFailureMessage", () => {
  test("describes why the server refused the restore", () => {
    const message = githubOwnerRestoreFailureMessage({
      ok: false,
      reason: "invalid",
      errors: [{ field: "name", code: "limit_reached", max: 10 }],
    });

    expect(message).toBe("登録できるのは10件までです。");
  });

  test("falls back to the general message for a refusal without a reason", () => {
    const message = githubOwnerRestoreFailureMessage({
      ok: false,
      reason: "invalid",
      errors: [],
    });

    expect(message).toBe("元に戻せませんでした。もう一度お試しください。");
  });

  test.each(["network", "server"] as const)(
    "describes a failure that may pass next time (%s)",
    (reason) => {
      const message = githubOwnerRestoreFailureMessage({ ok: false, reason });

      expect(message).toBe("元に戻せませんでした。もう一度お試しください。");
    },
  );
});

describe("canRetryGithubOwnerRestore", () => {
  test.each(["network", "server"] as const)(
    "offers a retry for a failure that may pass next time (%s)",
    (reason) => {
      const retry = canRetryGithubOwnerRestore(reason);

      expect(retry).toBe(true);
    },
  );

  test("offers no retry for a refusal that repeats", () => {
    const retry = canRetryGithubOwnerRestore("invalid");

    expect(retry).toBe(false);
  });
});
