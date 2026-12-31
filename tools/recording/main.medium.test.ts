import { afterEach, beforeEach, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// 録れたときと、見本を起こした後の失敗は、ブラウザが要るので、`e2e/tools/` のテストが確かめる。

const MAIN = join(import.meta.dir, "main.ts");
const SCRIPT = "export default async () => {};\n";

let folder: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "afk-recording-"));
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

// ブラウザの置き場を空にして流す。一時フォルダとブラウザの置き場に残ったものも返す。
// `stopAt` を渡すと、台本がそのファイルを書いたときに、SIGTERM で止める。
async function run(
  script: string,
  env: Record<string, string> = {},
  stopAt?: string,
) {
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
  if (stopAt !== undefined) {
    while (child.exitCode === null && !(await Bun.file(stopAt).exists())) {
      await Bun.sleep(20);
    }
    child.kill("SIGTERM");
  }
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

test("stops on SIGTERM while the script never finishes loading", async () => {
  const started = join(folder, "started");
  const { errors, exitCode } = await run(
    `await Bun.write(${JSON.stringify(started)}, "started");
    await new Promise(() => {});
    ${SCRIPT}`,
    {},
    started,
  );

  expect([exitCode, errors]).toEqual([1, "Stopped by SIGTERM.\n"]);
});

test.each([["AFK_RECORDING_SCRIPT"], ["AFK_RECORDING_OUTPUT"]])(
  "fails when %s is empty",
  async (name) => {
    const { errors, exitCode } = await run(SCRIPT, { [name]: "" });

    expect([exitCode, errors]).toEqual([1, `${name} is not set.\n`]);
  },
);

// `screens` だけの台本を、撮影として流す。録画の操作(`default`)は、なくてよい。
function runScreens(screens: string) {
  return run(`export const screens = ${screens};\n`, {
    AFK_SCREENSHOTS_DIR: join(folder, "shots"),
  });
}

const screensNamed = (names: readonly string[]) =>
  JSON.stringify(names.map((name) => ({ name, path: "/" })));

test("writes the list of the screens before it needs the browser", async () => {
  const names = ["1", "2", "3", "4", "5", "あ".repeat(40)];
  const { errors, ...rest } = await runScreens(screensNamed(names));

  expect(rest).toEqual({ exitCode: 1, installed: [], previews: [] });
  expect(errors).toContain("Executable doesn't exist");
  expect(readdirSync(join(folder, "shots"))).toEqual(["screens.json"]);
  expect(await Bun.file(join(folder, "shots", "screens.json")).json()).toEqual({
    screens: names.map((name) => ({ name })),
  });
});

test.each([
  ["there are none", "undefined", "screens"],
  ["the list is empty", "[]", "screens"],
  [
    "there are seven",
    screensNamed(["1", "2", "3", "4", "5", "6", "7"]),
    "must have at most 6 screens",
  ],
  [
    "two have the same name",
    screensNamed(["設定", "一覧", " 設定 "]),
    '"設定" is used by more than one screen',
  ],
  ["a name is blank", screensNamed([" "]), "screens[0].name"],
  ["a name is too long", screensNamed(["a".repeat(41)]), "screens[0].name"],
  [
    "a path is not under the preview",
    '[{ name: "a", path: "https://example.com/" }]',
    "screens[0].path",
  ],
  [
    "open is not a function",
    '[{ name: "a", path: "/", open: 1 }]',
    "must be a function",
  ],
  [
    "open is misspelled",
    '[{ name: "a", path: "/", opne: () => {} }]',
    'Unrecognized key: "opne"',
  ],
  [
    "fullPage is misspelled",
    '[{ name: "a", path: "/", fullpage: false }]',
    'Unrecognized key: "fullpage"',
  ],
  [
    "a key is not known",
    '[{ name: "a", path: "/", url: "/" }]',
    'Unrecognized key: "url"',
  ],
])("refuses the screens when %s", async (_case, screens, message) => {
  const { errors, exitCode } = await runScreens(screens);

  expect(exitCode).toBe(1);
  expect(errors).toContain("The recording script is not valid");
  expect(errors).toContain(message);
  expect(existsSync(join(folder, "shots"))).toBe(false);
});

test("fails when AFK_SCREENSHOTS_DIR is empty, instead of recording", async () => {
  const { errors, exitCode } = await run(SCRIPT, { AFK_SCREENSHOTS_DIR: "" });

  expect([exitCode, errors]).toEqual([1, "AFK_SCREENSHOTS_DIR is not set.\n"]);
});

test("records a script without looking at its screens", async () => {
  const { errors } = await run(`export const screens = 1;\n${SCRIPT}`);

  // 台本の形では断られず、ブラウザを起こす所まで進む。
  expect(errors).toContain("Executable doesn't exist");
});
