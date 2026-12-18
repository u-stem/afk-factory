import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { renderPlist, SERVICE_LABEL } from "@/cli/service/plist";

// macOS の `plutil` は、Apple の plist の読み手である。書いた plist を、その読み手に通して確かめる。
// `plutil` は、一時フォルダのファイルを読むだけで、launchd にも、ホームフォルダにも触れない。
// macOS 以外には、`plutil` がないので、試さない。
const folders: string[] = [];

afterEach(async () => {
  await Promise.all(
    folders
      .splice(0)
      .map((folder) => rm(folder, { recursive: true, force: true })),
  );
});

const SPEC = {
  label: SERVICE_LABEL,
  programArguments: ["/Users/example/My Tools/b&b/bun", "src/server/main.ts"],
  workingDirectory: "/Users/example/<repo> & 'co' \"x\"/日本語 dir",
  environment: {
    NODE_ENV: "production",
    PATH: "/Users/example/a&b:/Users/example/<c>:/usr/bin",
    LANG: "ja_JP.UTF-8",
    EMPTY: "",
  },
  logPath: "/Users/example/Library/Logs/afk-factory/server.log",
};

async function written(): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "afkctl-plist-"));
  folders.push(folder);
  const path = join(folder, "afk-factory.server.plist");
  await writeFile(path, renderPlist(SPEC));
  return path;
}

describe.skipIf(process.platform !== "darwin")(
  "renderPlist with plutil",
  () => {
    test("passes plutil -lint", async () => {
      const path = await written();

      const result = Bun.spawnSync(["/usr/bin/plutil", "-lint", path]);

      expect(result.exitCode).toBe(0);
    });

    test("reads back as the same values", async () => {
      const path = await written();

      const result = Bun.spawnSync([
        "/usr/bin/plutil",
        "-convert",
        "json",
        "-o",
        "-",
        path,
      ]);

      expect(JSON.parse(result.stdout.toString())).toEqual({
        Label: SERVICE_LABEL,
        ProgramArguments: SPEC.programArguments,
        WorkingDirectory: SPEC.workingDirectory,
        EnvironmentVariables: SPEC.environment,
        RunAtLoad: true,
        KeepAlive: true,
        ThrottleInterval: 30,
        ProcessType: "Interactive",
        StandardOutPath: SPEC.logPath,
        StandardErrorPath: SPEC.logPath,
      });
    });
  },
);
