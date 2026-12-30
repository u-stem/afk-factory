import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createSbxTool } from "@/server/infrastructure/sandbox/sbx-tool";

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "sbx-tool-"));
});
afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

/** 渡した JSON を答える、偽の sbx を使う。JSON でない文も、そのまま答える。 */
function toolAnswering(answer: unknown) {
  const command = join(folder, "sbx");
  const text = typeof answer === "string" ? answer : JSON.stringify(answer);
  writeFileSync(join(folder, "answer"), text);
  writeFileSync(
    command,
    `#!/bin/sh
case "$*" in
  "--no-input version --json" | "--no-input df --json") exec cat '${folder}/answer' ;;
  *) exit 2 ;;
esac
`,
  );
  chmodSync(command, 0o755);
  return createSbxTool({ command, env: { PATH: "/usr/bin:/bin" } });
}

const missingTool = () =>
  createSbxTool({ command: join(folder, "sbx"), env: {} });

describe("version of createSbxTool", () => {
  test("reads the version without its mark", async () => {
    const tool = toolAnswering({ client: { version: "v0.57.0" } });

    expect(await tool.version()).toEqual({
      installed: true,
      version: "0.57.0",
    });
  });

  test("has none when the tool is not installed", async () => {
    expect(await missingTool().version()).toEqual({
      installed: false,
      version: null,
    });
  });

  // 画面に出すので、版の形をしていない文は通さない。
  test.each([
    ["is not a version", { client: { version: "development" } }],
    ["is not JSON", "hello"],
  ])(
    "is installed, without a version, when the answer %s",
    async (_case, answer) => {
      expect(await toolAnswering(answer).version()).toEqual({
        installed: true,
        version: null,
      });
    },
  );

  test("is installed, without a version, when it fails", async () => {
    const tool = toolAnswering("");
    writeFileSync(join(folder, "sbx"), "#!/bin/sh\nexit 1\n");

    expect(await tool.version()).toEqual({ installed: true, version: null });
  });
});

describe("disk of createSbxTool", () => {
  test("adds up everything, and what each VM takes", async () => {
    const tool = toolAnswering({
      summaries: [{ size: 5000 }, { size: 300 }, { size: 20 }],
      containers: [
        { name: "afk-1", size: 200 },
        { name: "afk-2", size: 100 },
      ],
      volumes: [{ name: "afk-1-docker", size: 20 }],
    });

    expect(await tool.disk()).toEqual({
      totalBytes: 5320,
      bytesByName: new Map([
        ["afk-1", 220],
        ["afk-2", 100],
      ]),
    });
  });

  test("is unknown when the tool does not answer", async () => {
    expect(await missingTool().disk()).toBeUndefined();
  });
});
