import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { placeFakeCommand } from "@tools/test-support/fake-command.test-support";
import { z } from "zod";

const WORKFLOW = join(
  import.meta.dir,
  "..",
  "..",
  ".github",
  "workflows",
  "ci.yml",
);

const SHA = "a".repeat(40);
const OTHER = "b".repeat(40);

// 本物の gh が、タグの参照がないときにする答え。本文は標準出力に、失敗の文は標準エラーに出て、終了コードは 1 になる。
const NOT_FOUND = {
  STUB_API_OUT: '{"message":"Not Found","status":"404"}',
  STUB_API_ERR: "gh: Not Found (HTTP 404)",
  STUB_API_CODE: "1",
};

const Workflow = z.object({
  permissions: z.object({ contents: z.literal("read") }),
  jobs: z.object({
    plan: z.object({
      if: z.string(),
      permissions: z.never().optional(),
      outputs: z.record(z.string(), z.string()),
      steps: z.array(
        z.object({ id: z.string().optional(), uses: z.string().optional() }),
      ),
    }),
    release: z.object({
      needs: z.array(z.string()),
      if: z.string(),
      permissions: z.object({ contents: z.literal("write") }),
      steps: z.array(
        z.object({ uses: z.string().optional(), run: z.string().optional() }),
      ),
    }),
  }),
});

const workflow = Workflow.parse(Bun.YAML.parse(readFileSync(WORKFLOW, "utf8")));

let folder: string;

// 偽の gh。呼ばれた引数を `calls` に残し、`api` と `view` の答えは、環境変数で決める。
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "release-workflow-"));
  mkdirSync(join(folder, "bin"));
  placeFakeCommand(
    join(folder, "bin", "gh"),
    `echo "$*" >> "${folder}/calls"
case "$1" in
  api) echo "$STUB_API_OUT"; [ -z "$STUB_API_ERR" ] || echo "$STUB_API_ERR" >&2; exit "\${STUB_API_CODE:-0}" ;;
  release)
    case "$2" in
      view) exit "\${STUB_VIEW_CODE:-1}" ;;
      create) exit 0 ;;
    esac ;;
esac
exit 99`,
  );
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

function runStep(env: Record<string, string>) {
  const script = workflow.jobs.release.steps[0]?.run ?? "";
  const result = Bun.spawnSync(["bash", "-e", "-c", script], {
    env: {
      PATH: `${join(folder, "bin")}:${process.env.PATH ?? ""}`,
      GH_REPO: "owner/repo",
      TAG: "v0.2.0",
      SHA,
      ...env,
    },
  });
  let calls = "";
  try {
    calls = readFileSync(join(folder, "calls"), "utf8");
  } catch {
    calls = "";
  }
  return {
    code: result.exitCode,
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
    calls: calls.split("\n").filter((line) => line !== ""),
  };
}

describe("the shape of the workflow", () => {
  test("keeps the read permission as the default of the workflow", () => {
    expect(workflow.permissions.contents).toBe("read");
  });

  test("runs the release only after the check, the e2e and the plan", () => {
    expect(workflow.jobs.release.needs).toEqual(["check", "e2e", "plan"]);
  });

  test("uses no action in the job that can write", () => {
    expect(workflow.jobs.release.steps.map((step) => step.uses)).toEqual([
      undefined,
    ]);
  });

  test("gives the plan job no permission of its own", () => {
    expect(workflow.jobs.plan.permissions).toBeUndefined();
  });

  test("keeps both jobs from running for anything but a push to main, and the release from running when the plan says so", () => {
    expect(workflow.jobs.release.if).toBe(
      `${workflow.jobs.plan.if} && needs.plan.outputs.skip != 'true'`,
    );
  });

  test("hands on both outputs of the plan", () => {
    expect([
      workflow.jobs.plan.outputs,
      workflow.jobs.plan.steps.some((step) => step.id === "plan"),
    ]).toEqual([
      {
        tag: "${{ steps.plan.outputs.tag }}",
        skip: "${{ steps.plan.outputs.skip }}",
      },
      true,
    ]);
  });
});

describe("the step that creates the release", () => {
  test("creates the release on the commit when nothing exists yet", () => {
    const result = runStep(NOT_FOUND);

    expect(result.calls.at(-1)).toBe(
      `release create v0.2.0 --target ${SHA} --title v0.2.0 --generate-notes`,
    );
  });

  test("changes nothing when the release exists on the commit", () => {
    const result = runStep({ STUB_API_OUT: SHA, STUB_VIEW_CODE: "0" });

    expect([result.code, result.stdout, result.calls.length]).toEqual([
      0,
      "The release v0.2.0 already exists.\n",
      2,
    ]);
  });

  test("creates the release for a tag that is on the commit but has no release", () => {
    const result = runStep({ STUB_API_OUT: SHA });

    expect(result.calls.at(-1)).toContain("release create v0.2.0");
  });

  test("fails when the tag is on another commit and a release exists", () => {
    const result = runStep({ STUB_API_OUT: OTHER, STUB_VIEW_CODE: "0" });

    expect([result.code, result.stderr]).toEqual([
      1,
      `The tag v0.2.0 points at ${OTHER}, not at ${SHA}.\n`,
    ]);
  });

  test("fails before creating anything when the tag is on another commit and has no release", () => {
    const result = runStep({ STUB_API_OUT: OTHER });

    expect(result.calls.some((call) => call.startsWith("release"))).toBe(false);
  });

  test("still succeeds when a successful lookup also writes a warning to the error output", () => {
    const result = runStep({
      STUB_API_OUT: SHA,
      STUB_API_ERR: "gh: a new release of gh is available (HTTP 200 is fine)",
    });

    expect([result.code, result.calls.at(-1)]).toEqual([
      0,
      `release create v0.2.0 --target ${SHA} --title v0.2.0 --generate-notes`,
    ]);
  });

  test("does not mix the error output into the commit it compares", () => {
    const result = runStep({ STUB_API_OUT: OTHER, STUB_API_ERR: "warning" });

    expect(result.stderr).toBe(
      `The tag v0.2.0 points at ${OTHER}, not at ${SHA}.\n`,
    );
  });

  test.each([
    ["a bad gateway", "gh: Bad Gateway (HTTP 502)"],
    ["an unprocessable name", "gh: Unprocessable Entity (HTTP 422)"],
    ["a rate limit", "gh: API rate limit exceeded (HTTP 403)"],
    ["a failure without a status", "error connecting to api.github.com"],
    [
      "a phrase that only looks like a status",
      "gh: HTTP 404 was not the answer",
    ],
  ])("fails for %s instead of reading it as not found", (_name, message) => {
    const result = runStep({
      STUB_API_OUT: "",
      STUB_API_ERR: message,
      STUB_API_CODE: "1",
    });

    expect([result.code, result.calls.length, result.stderr]).toEqual([
      1,
      1,
      `Could not look up the tag v0.2.0:\n${message}\n`,
    ]);
  });

  test("reads only the number of the status as not found", () => {
    const result = runStep({
      ...NOT_FOUND,
      STUB_API_ERR: "gh: Gone (HTTP 410)",
    });

    expect(result.code).toBe(1);
  });

  test.each([
    ["a tag without the patch", "v0.2"],
    ["a tag with an option in it", "--target"],
    ["a tag with a leading zero", "v01.2.3"],
    ["a tag with a command in it", "v0.2.0; echo x"],
    ["an empty tag", ""],
  ])("refuses %s before calling gh", (_name, tag) => {
    const result = runStep({ TAG: tag });

    expect([result.code, result.calls]).toEqual([1, []]);
  });

  test.each([
    ["a short commit", "abc1234"],
    ["an upper case commit", "A".repeat(40)],
    ["an empty commit", ""],
  ])("refuses %s before calling gh", (_name, sha) => {
    const result = runStep({ SHA: sha });

    expect([result.code, result.calls]).toEqual([1, []]);
  });
});
