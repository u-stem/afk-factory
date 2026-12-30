import { createHash } from "node:crypto";
import { basename, join } from "node:path";

import { z } from "zod";

import type { ServiceHost } from "@/cli/service/host";

/** アプリを起こす道具。名前ではなく、絶対パスで動かす。PATH 上の同名の実行ファイルを、動かさないため。 */
export const OPEN = "/usr/bin/open";

// アプリを組み立てる道具。どれも、絶対パスで動かす。
const OSACOMPILE = "/usr/bin/osacompile";
const ICONUTIL = "/usr/bin/iconutil";
const PLUTIL = "/usr/bin/plutil";
const CODESIGN = "/usr/bin/codesign";

// 道具に渡す PATH。システムの道具の場所だけにする。
const TOOL_PATH = "/usr/bin:/bin";

// 道具を待つ上限(ミリ秒)。組み立ての1つの道具の長さである。
const BUILD_TOOL_TIMEOUT_MS = 60_000;

// 組み立ての途中のものを置く、フォルダの名前の頭。終わりには消すが、途中で止まると残る。
const WORK_PREFIX = ".build-";

const BUNDLE_ID = "afk-factory.notifier";

/**
 * 通知の題。通知を出すアプリの名前でもある。
 *
 * 製品の前の名前のままにしている。macOS は、通知の許可をアプリごとに覚えるので、変えると、組み立てと許可のやり直しが要るためである。
 */
export const NOTICE_TITLE = "AFK Factory";

const APP_FILE = `${NOTICE_TITLE}.app`;

// `--request-permission` で起こしたアプリが、許可を求める画面を出したまま動き続ける長さ(秒)。
// macOS は、許可を求める画面を約30秒で消す。それより長く動かして、消えるまで待つ。
const PERMISSION_WAIT_SECONDS = 35;

// アプリのスクリプト。引数なしは、何もしない。`--request-permission` は、許可を求めて、画面が消えるまで動く。
// 題と本文を渡すと、通知を1つ出す。JXA は、返事のブロックが別のスレッドで動いて落ちるので、使わない。
const SCRIPT = [
  'use framework "Foundation"',
  'use framework "UserNotifications"',
  "use scripting additions",
  "on run",
  "\tset a to (current application's NSProcessInfo's processInfo()'s arguments()) as list",
  "\tif (count of a) < 2 then return",
  "\tset c to current application's UNUserNotificationCenter's currentNotificationCenter()",
  '\tif (item 2 of a) is "--request-permission" then',
  "\t\tc's requestAuthorizationWithOptions:4 completionHandler:(missing value)",
  `\t\tdelay ${PERMISSION_WAIT_SECONDS}`,
  "\t\treturn",
  "\tend if",
  "\tif (count of a) < 3 then return",
  "\tc's requestAuthorizationWithOptions:4 completionHandler:(missing value)",
  "\tdelay 1",
  "\tset n to current application's UNMutableNotificationContent's alloc()'s init()",
  "\tn's setTitle:(item 2 of a)",
  "\tn's setBody:(item 3 of a)",
  "\tset u to current application's NSUUID's UUID()'s UUIDString()",
  "\tset r to current application's UNNotificationRequest's requestWithIdentifier:u content:n trigger:(missing value)",
  "\tc's addNotificationRequest:r withCompletionHandler:(missing value)",
  "\tdelay 1",
  "end run",
  "",
].join("\n");

// Info.plist に書く値。`plutil -replace` の引数の並び(キー、型、値)である。
const PLIST_VALUES = [
  ["CFBundleIdentifier", "-string", BUNDLE_ID],
  ["CFBundleName", "-string", NOTICE_TITLE],
  ["LSUIElement", "-bool", "true"],
] as const;

// `osacompile` が付ける、Info.plist の中の、消すキー。
// 使い方の説明の文は、通知の許可と関係なく、要らない権限を求める画面の元になる。
// `CFBundleIconName` は、消した `Assets.car` の中の画像を指すので、消す。
function isRemovedKey(key: string): boolean {
  return /^NS.+UsageDescription$/.test(key) || key === "CFBundleIconName";
}

/** 印の形の版。形を変えるときに上げる。読み手は、知らない版を「印がない」とみなす。 */
const MARKER_FORMAT = 1;

const MarkerSchema = z.object({
  format: z.literal(MARKER_FORMAT),
  build: z.string().min(1),
});

/**
 * アプリと印の場所。ホームだけから決める。環境変数では動かさない。
 *
 * @param home ホームフォルダの絶対パス。
 * @returns `folder` は、アプリと印を置くフォルダ。`app` はアプリ、`marker` は印。
 */
export function notifierPaths(home: string): {
  readonly folder: string;
  readonly app: string;
  readonly marker: string;
} {
  const folder = join(home, "Library", "Application Support", "afk-factory");
  return {
    folder,
    app: join(folder, APP_FILE),
    marker: join(folder, "notifier.json"),
  };
}

/**
 * 道具に渡す環境変数。
 *
 * PATH は、システムの道具の場所だけにする。LANG は、あれば渡す。日本語の引数を、正しく読ませるため(更新の job が運ぶ)。
 *
 * @param host 環境。
 */
export function toolEnv(host: ServiceHost): Record<string, string> {
  const lang = host.env["LANG"];
  return {
    PATH: TOOL_PATH,
    HOME: host.home,
    ...(lang === undefined ? {} : { LANG: lang }),
  };
}

// 道具を動かす。終わりが 0 でなければ、投げる。
async function run(
  host: ServiceHost,
  command: readonly [string, ...string[]],
  timeoutMs: number,
): Promise<string> {
  const name = basename(command[0]);
  const result = await host.runTool(command, {
    env: toolEnv(host),
    timeoutMs,
  });
  if (result === undefined) {
    throw new Error(`${name} を起動できないか、時間内に終わりませんでした`);
  }
  if (result.code !== 0) {
    throw new Error(`${name} の終了コードは ${result.code} です`);
  }
  return result.stdout;
}

// 途中で止まった組み立てが残した、作業のフォルダ。ほかのものは、数えない。
async function leftovers(host: ServiceHost, folder: string): Promise<string[]> {
  return ((await host.files.listDirectory(folder)) ?? [])
    .filter((name) => name.startsWith(WORK_PREFIX))
    .map((name) => join(folder, name));
}

// アイコンの元の画像。チェックアウトにある。
async function readIcon(host: ServiceHost): Promise<Uint8Array> {
  const path = join(host.root, "src/client/pwa/icons/blue/icon-512.png");
  const icon = await host.files.readBytes(path);
  if (icon === undefined) {
    throw new Error(`アイコンの画像がありません: ${path}`);
  }
  return icon;
}

// 組み立ての元の指紋。スクリプト、Info.plist の値、アイコンの中身から作る。
function fingerprintOf(icon: Uint8Array): string {
  const iconHash = createHash("sha256").update(icon).digest("hex");
  return createHash("sha256")
    .update(JSON.stringify([SCRIPT, PLIST_VALUES, iconHash]))
    .digest("hex");
}

/**
 * 今のチェックアウトから組み立てたときの、元の指紋。
 *
 * @param host 環境。
 * @throws {Error} アイコンの画像を読めないとき。
 */
export async function currentBuild(host: ServiceHost): Promise<string> {
  return fingerprintOf(await readIcon(host));
}

// Info.plist の、キーの一覧を読む。
function keysOf(json: string): string[] {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    value = undefined;
  }
  const parsed = z.record(z.string(), z.unknown()).safeParse(value);
  if (!parsed.success) throw new Error("Info.plist を読めませんでした");
  return Object.keys(parsed.data);
}

/**
 * 通知のアプリを、組み立てて、置き換える。印は書かない。
 *
 * 同じフォルダの一時のフォルダで、全部組み立ててから、置き換える。
 * 置き換えは、前のアプリを一時のフォルダへ移し、新しいアプリを置く。置けなければ、前のアプリを戻す。
 * 失敗したら、一時のフォルダを消して、前のアプリを残す。
 * 始める前に、前の組み立てが途中で止まって残した、作業のフォルダ(`.build-` で始まるもの)を、すべて消す。
 * 組み立ては、`osacompile` でアプリを作り、Info.plist を直し、アイコンを置き、署名する。
 * 署名は、アドホックである。同じ bundle id なら、組み立て直して署名し直しても、通知の許可は残る。
 *
 * @param host 環境。
 * @returns 組み立ての元の指紋。印に書く。
 * @throws {Error} 道具が失敗したとき、アイコンの画像がないとき、ファイルを書けないとき。
 */
export async function buildNotifier(host: ServiceHost): Promise<string> {
  const { files } = host;
  const icon = await readIcon(host);
  const { folder, app } = notifierPaths(host.home);
  const work = join(folder, `${WORK_PREFIX}${host.pid}`);
  const previous = join(work, "previous.app");
  const built = join(work, APP_FILE);
  const iconset = join(work, "icon.iconset");
  const source = join(work, "notifier.applescript");
  const plist = join(built, "Contents", "Info.plist");
  const resources = join(built, "Contents", "Resources");
  await files.makeDir(folder, 0o700);
  for (const left of await leftovers(host, folder)) {
    await files.removeTree(left);
  }
  try {
    await files.makeDir(iconset, 0o700);
    await files.writeText(source, SCRIPT, 0o600);
    await files.writeBytes(join(iconset, "icon_512x512.png"), icon, 0o600);
    await run(host, [OSACOMPILE, "-o", built, source], BUILD_TOOL_TIMEOUT_MS);
    const keys = keysOf(
      await run(
        host,
        [PLUTIL, "-convert", "json", "-o", "-", plist],
        BUILD_TOOL_TIMEOUT_MS,
      ),
    );
    for (const [key, type, value] of PLIST_VALUES) {
      await run(
        host,
        [PLUTIL, "-replace", key, type, value, plist],
        BUILD_TOOL_TIMEOUT_MS,
      );
    }
    for (const key of keys.filter(isRemovedKey)) {
      await run(host, [PLUTIL, "-remove", key, plist], BUILD_TOOL_TIMEOUT_MS);
    }
    await files.remove(join(resources, "Assets.car"));
    await run(
      host,
      [ICONUTIL, "-c", "icns", "-o", join(resources, "applet.icns"), iconset],
      BUILD_TOOL_TIMEOUT_MS,
    );
    await run(
      host,
      [CODESIGN, "--force", "-s", "-", built],
      BUILD_TOOL_TIMEOUT_MS,
    );
    await run(
      host,
      [CODESIGN, "--verify", "--strict", built],
      BUILD_TOOL_TIMEOUT_MS,
    );
    // 前のアプリは、新しいアプリを置けるまで、消さない。
    const replaced = await files.isDirectory(app);
    if (replaced) await files.rename(app, previous);
    try {
      await files.rename(built, app);
    } catch (error) {
      if (replaced) await files.rename(previous, app);
      throw error;
    }
  } finally {
    await files.removeTree(work);
  }
  return fingerprintOf(icon);
}

/**
 * 印を書く。印があることが、アプリを使ってよいことを表す。
 *
 * @param host 環境。
 * @param build 組み立ての元の指紋。
 */
export async function writeMarker(
  host: ServiceHost,
  build: string,
): Promise<void> {
  await host.files.writeText(
    notifierPaths(host.home).marker,
    `${JSON.stringify({ format: MARKER_FORMAT, build })}\n`,
    0o600,
  );
}

/**
 * 印を消す。印がなければ、何もしない。
 *
 * アプリを作り直す前に消す。見えたと答えるまで、前の印が、新しいアプリを使ってよいと言わないため。
 *
 * @param host 環境。
 */
export async function removeMarker(host: ServiceHost): Promise<void> {
  await host.files.remove(notifierPaths(host.home).marker);
}

/**
 * 使ってよいアプリの、組み立ての元の指紋を読む。
 *
 * 印があり、形が合い、アプリのフォルダもあるときだけ、使ってよい。
 * 印を読めない、形が違うときは、印がないとみなす。
 *
 * @param host 環境。
 * @returns 印に書いた指紋。使ってよいアプリがなければ undefined。
 * @throws {Error} ファイルを調べられなかったとき。
 */
export async function readNotifier(
  host: ServiceHost,
): Promise<string | undefined> {
  const { marker, app } = notifierPaths(host.home);
  const text = await host.files.readText(marker);
  if (text === undefined) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  const parsed = MarkerSchema.safeParse(value);
  if (!parsed.success) return undefined;
  return (await host.files.isDirectory(app)) ? parsed.data.build : undefined;
}

/**
 * アプリを起こして、引数を渡す。起こしたら、終わりを待たない。
 *
 * @param host 環境。
 * @param args アプリに渡す引数。`--request-permission` か、題と本文。
 * @param timeoutMs `open` を待つ上限(ミリ秒)。
 * @throws {Error} `open` を起動できないとき、時間内に終わらないとき、0 以外で終わったとき。
 */
export async function launchNotifier(
  host: ServiceHost,
  args: readonly string[],
  timeoutMs: number,
): Promise<void> {
  await run(
    host,
    [OPEN, "-n", "-g", notifierPaths(host.home).app, "--args", ...args],
    timeoutMs,
  );
}

/**
 * アプリと印を消す。印を先に消すので、アプリが残っても、使われない。
 *
 * 途中で止まった組み立てが残した、作業のフォルダ(`.build-` で始まるもの)も消す。
 * 後に残ったフォルダが空なら、それも消す。ほかのものは、触らない。
 *
 * @param host 環境。
 * @returns 何かを消したか。何もなければ false。
 * @throws {Error} 消せなかったとき。
 */
export async function removeNotifier(host: ServiceHost): Promise<boolean> {
  const { files } = host;
  const { folder, app, marker } = notifierPaths(host.home);
  const hasMarker = (await files.entryKind(marker)) !== undefined;
  const hasApp = (await files.entryKind(app)) !== undefined;
  const left = await leftovers(host, folder);
  if (!hasMarker && !hasApp && left.length === 0) return false;
  await files.remove(marker);
  await files.removeTree(app);
  for (const path of left) await files.removeTree(path);
  if ((await files.listDirectory(folder))?.length === 0) {
    await files.removeTree(folder);
  }
  return true;
}
