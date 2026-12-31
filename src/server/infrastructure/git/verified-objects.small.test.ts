import { describe, expect, test } from "bun:test";

import {
  BrokenCloneError,
  createVerifiedObjects,
} from "@/server/infrastructure/git/verified-objects";

const SHA = "a".repeat(40);

// いつも同じ結果を返す git で読んだときの失敗を返す。
async function failureOf(
  outcome: { exitCode: number; stdout: string; stderr: string } | undefined,
): Promise<unknown> {
  const objects = createVerifiedObjects(async () => outcome, "cat-file");
  return objects.blob(SHA).then(
    () => undefined,
    (error: unknown) => error,
  );
}

describe("createVerifiedObjects", () => {
  test("does not call the clone broken when git could not run", async () => {
    expect(await failureOf(undefined)).toEqual(
      new Error("git cat-file could not run or did not finish"),
    );
  });

  test("does not call the clone broken when git was stopped", async () => {
    expect(
      await failureOf({ exitCode: 143, stdout: "", stderr: "stopped\n" }),
    ).toEqual(new Error("git cat-file failed: stopped"));
  });

  test.each([
    ["nothing", 128, ""],
    ["a header that was cut", 128, `${SHA} blob`],
    ["a content that was cut", 128, `${SHA} blob 9\nab`],
    ["that the object is missing", 0, `${SHA} missing\n`],
    ["another content", 0, `${SHA} blob 2\nab\n`],
  ])(
    "calls the clone broken when git answers %s",
    async (_case, exitCode, stdout) => {
      expect(await failureOf({ exitCode, stdout, stderr: "" })).toBeInstanceOf(
        BrokenCloneError,
      );
    },
  );
});
