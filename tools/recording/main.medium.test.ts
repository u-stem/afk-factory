import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// 録れたときと、見本を起こした後の失敗は、ブラウザが要るので `e2e/tools/recording.e2e.ts` が確かめる。

const MAIN = join(import.meta.dir, "main.ts");
const SCRIPT = "export default async () => {};\n";

let folder: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "afk-recording-"));
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

// ブラウザの置き場を空にして流す。一時フォルダに残ったものと、録画の有無も返す。
async function run(script: string, env: Record<string, string> = {}) {
  const temporary = join(folder, "tmp");
  const browsers = join(folder, "browsers");
  mkdirSync(temporary);
  mkdirSync(browsers);
  const scriptPath = join(folder, "script.ts");
  await Bun.write(scriptPath, script);
  const child = Bun.spawn([process.execPath, "--no-install", MAIN], {
    env: {
      ...process.env,
      TMPDIR: temporary,
      PLAYWRIGHT_BROWSERS_PATH: browsers,
      AFK_RECORDING_SCRIPT: scriptPath,
      AFK_RECORDING_OUTPUT: join(folder, "recording.webm"),
      ...env,
    },
    stdio: ["ignore", "ignore", "pipe"],
  });
  const [errors, exitCode] = await Promise.all([
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return {
    errors,
    exitCode,
    installed: readdirSync(browsers),
    previews: readdirSync(temporary).filter((name) => name.startsWith("afk-")),
  };
}

test("fails without installing a browser or starting the preview when there is no browser", async () => {
  const { errors, ...rest } = await run(SCRIPT);

  expect(rest).toEqual({ exitCode: 1, installed: [], previews: [] });
  expect(errors).toContain("Executable doesn't exist");
});

test.each([
  ["does not export a function", "export default 1;\n", "must be a function"],
  [
    "has a path that is not under the preview",
    `export const path = "https://example.com/";\n${SCRIPT}`,
    "path",
  ],
])("fails when the script %s", async (_case, script, message) => {
  const { errors, exitCode } = await run(script);

  expect(exitCode).toBe(1);
  expect(errors).toContain("The recording script is not valid");
  expect(errors).toContain(message);
});

test.each([["AFK_RECORDING_SCRIPT"], ["AFK_RECORDING_OUTPUT"]])(
  "fails when %s is empty",
  async (name) => {
    const { errors, exitCode } = await run(SCRIPT, { [name]: "" });

    expect([exitCode, errors]).toEqual([1, `${name} is not set.\n`]);
  },
);
