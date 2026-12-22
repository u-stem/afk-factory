import { afterEach, beforeEach } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createBetterleaksScanner } from "@/server/infrastructure/betterleaks/betterleaks-scanner";
import { resolveBetterleaks } from "@/server/infrastructure/betterleaks/resolve-command";
import { joinTexts } from "@/server/infrastructure/betterleaks/text-batch";
import { useSnapshots } from "@/server/infrastructure/git/test-git.test-support";

// `createBetterleaksScanner` の試験が共有する、作業の場所とコミットを作る道具。
// `let` の値は、ES モジュールの生きた束縛なので、読み込む側から、そのつどの値が見える。

// すぐ終わる走査が、負荷が高くても間に合う長さ。
export const TIMEOUT_MS = 30_000;
export const FULL_NAME = "acme/web";
const CHARS = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
// github-pat のルールに当たる値。ソースに続けて書くと、リポジトリ自身の betterleaks に当たるので、実行時に組み立てる。
export const TOKEN = [
  "ghp",
  Array.from({ length: 36 }, (_, i) => CHARS[(i * 7 + 3) % CHARS.length]).join(
    "",
  ),
].join("_");

// `TOKEN` を通すときに、除外のファイルに書く行。
export const TOKEN_FINGERPRINT = new Bun.CryptoHasher("sha256")
  .update(TOKEN)
  .digest("hex");

export function realBetterleaks(): string {
  return resolveBetterleaks(
    join(import.meta.dir, "..", "..", "..", ".."),
    process.env,
    TIMEOUT_MS,
  );
}

export let root: string;
export let source: string;
export let reposDir: string;
export let start: string;

export function git(cwd: string, ...args: string[]): string {
  const result = Bun.spawnSync(
    [
      "git",
      "-c",
      "user.name=t",
      "-c",
      "user.email=t@example.com",
      // コミットと取り込みのたびに、自動の保守のプロセスを起こさない。
      "-c",
      "gc.auto=0",
      "-c",
      "maintenance.auto=false",
      ...args,
    ],
    {
      cwd,
      env: {
        PATH: process.env.PATH ?? "",
        HOME: root,
        GIT_CONFIG_NOSYSTEM: "1",
      },
    },
  );
  if (result.exitCode !== 0) throw new Error(result.stderr.toString());
  return result.stdout.toString().trim();
}

// 元のリポジトリにファイルを書いてコミットし、複製に取り込んで、そのコミットの SHA を返す。
// `gitArgs` は、`commit` の前に git へ渡す設定(`-c` など)。
export function commit(
  files: Record<string, string>,
  message = "change",
  gitArgs: string[] = [],
): string {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(source, path, ".."), { recursive: true });
    writeFileSync(join(source, path), text);
  }
  git(source, "add", "-A");
  git(source, ...gitArgs, "commit", "-q", "--allow-empty", "-m", message);
  git(clone(), "fetch", "-q", source, "+main:main");
  return git(source, "rev-parse", "HEAD");
}

// 手で組んだ生のコミットのオブジェクトの、メッセージより前(ヘッダーと空の行)。親は着手のコミット。
export function rawHeader(): string {
  const tree = git(clone(), "rev-parse", `${start}^{tree}`);
  return `tree ${tree}\nparent ${start}\nauthor t <t@example.com> 0 +0000\ncommitter t <t@example.com> 0 +0000\n\n`;
}

// 生のコミットのオブジェクトを、複製に書き、その SHA を返す。`git commit` は作らない形も書ける。
export function writeRawCommit(text: string): string {
  const object = join(root, "commit-object");
  writeFileSync(object, text);
  return git(
    clone(),
    "hash-object",
    "-t",
    "commit",
    "--literally",
    "-w",
    object,
  );
}

// 1回の文の走査に収まらない文があるときの、失敗の詳細。
export const TOO_LARGE =
  "a text to scan is larger than 64 KiB, which the scan does not split safely";

// 文の走査の入力の、先頭の見張りの行の長さ(改行を含む)。
export const CANARY_LINE_BYTES = joinTexts([{ text: "x" }]).indexOf("\n") + 1;

export function clone(): string {
  return join(reposDir, `${FULL_NAME}.git`);
}

export function scanner(command = realBetterleaks(), timeoutMs = TIMEOUT_MS) {
  return createBetterleaksScanner({
    command,
    reposDir,
    env: { PATH: process.env.PATH, HOME: root },
    timeoutMs,
    checkTimeoutMs: TIMEOUT_MS,
  });
}

// tsconfig の exactOptionalPropertyTypes に合わせ、省いた欄に undefined を渡せる形にする。
export function scan(
  to: string,
  options: {
    from?: string | undefined;
    ignoreFrom?: string | undefined;
    signal?: AbortSignal | undefined;
    fullName?: string | undefined;
  } = {},
) {
  return scanner().scan({
    fullName: options.fullName ?? FULL_NAME,
    from: options.from ?? start,
    // 省くと、範囲の起点と同じコミットから除外を読む。
    ignoreFrom: options.ignoreFrom ?? options.from ?? start,
    to,
    signal: options.signal ?? new AbortController().signal,
  });
}

/**
 * 試験のたびに、使い捨ての作業の場所と、元のリポジトリと、その複製を作り、終わったら消す。試験のファイルが、先頭で1回呼ぶ。
 */
export function useScratch(): void {
  // 元のリポジトリと複製の写し。`value` は、着手のコミットの SHA。
  const snapshots = useSnapshots<string>();

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "betterleaks-scanner-"));
    source = join(root, "source");
    reposDir = join(root, "repos");
    const copied = snapshots.restore("start", root, [
      `repos/${FULL_NAME}.git/config`,
    ]);
    if (copied !== undefined) {
      start = copied;
      return;
    }
    mkdirSync(source);
    git(source, "init", "-q", "--object-format=sha1", "-b", "main");
    git(source, "commit", "-q", "--allow-empty", "-m", "init");
    mkdirSync(join(reposDir, "acme"), { recursive: true });
    git(root, "clone", "-q", "--bare", source, clone());
    start = git(source, "rev-parse", "HEAD");
    snapshots.take("start", root, ["source", "repos"], start);
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });
}
