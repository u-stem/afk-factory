import { existsSync, readFileSync } from "node:fs";

// 子のプロセスが pid を書き終えるまで待つ長さの既定。負荷が高くても、シェルが1行を書くのに十分な長さにする。
const DEFAULT_WAIT_MS = 5000;

// 前後の空白(`echo` の改行)を除いた、0 で始まらない数字の列だけを pid として読む。
const PID = /^[1-9]\d*$/;

function contentOf(path: string): string {
  return existsSync(path) ? readFileSync(path, "utf8").trim() : "";
}

function parsePid(content: string): number | undefined {
  return PID.test(content) ? Number(content) : undefined;
}

/**
 * シェルが書いた pid のファイルを、正の整数の pid として読む。
 *
 * テストが、子のプロセスの残した背景のプロセスを止めたり、消えたかを確かめたりするのに使う。
 * 0 や負の値を `process.kill` に渡すと、自分のプロセスグループや、ほかのプロセスにシグナルが届く。
 * そのため、正の整数でないものは、pid として返さない。
 *
 * @param path pid を書いたファイルのパス。
 * @returns pid。ファイルがないか、正の整数でなければ undefined。
 */
export function readPid(path: string): number | undefined {
  return parsePid(contentOf(path));
}

/**
 * pid のファイルが、正の整数の pid を持つまで待つ。
 *
 * シェルの `echo $! > file` は、書く前にファイルを作るので、作られただけでは中身が空のことがある。
 * ファイルがないか空の間は待ち、それ以外の中身なら、すぐに投げる。
 *
 * @param path pid を書くファイルのパス。
 * @param timeoutMs 待つ長さの上限。ミリ秒。
 * @returns pid。
 * @throws 正の整数でない中身を読んだか、上限までに pid が書かれなかったとき。
 */
export async function waitForPid(
  path: string,
  timeoutMs = DEFAULT_WAIT_MS,
): Promise<number> {
  const giveUpAt = Date.now() + timeoutMs;
  for (;;) {
    const content = contentOf(path);
    if (content !== "") {
      const pid = parsePid(content);
      if (pid === undefined) {
        throw new Error(`Invalid pid in ${path}: ${JSON.stringify(content)}`);
      }
      return pid;
    }
    if (Date.now() >= giveUpAt) {
      throw new Error(`No pid in ${path} within ${timeoutMs} ms`);
    }
    await Bun.sleep(10);
  }
}

/**
 * 時間切れで止めたコマンドの、pid を読む。
 *
 * 混み合うと、短い上限では、コマンドが pid を書く前に時間切れになる。
 * 止める相手がいる時間切れになるまで、上限を延ばして、動かし直す。
 *
 * @param path pid を書くファイルのパス。
 * @param timeoutMs 初めの上限。ミリ秒。
 * @param runFor 渡した上限(ミリ秒)で時間切れになるまで、コマンドを動かす関数。
 * @returns 止めたコマンドが書いた pid。
 */
export async function pidOfTimedOut(
  path: string,
  timeoutMs: number,
  runFor: (timeoutMs: number) => Promise<unknown>,
): Promise<number> {
  for (let limit = timeoutMs; ; limit *= 2) {
    await runFor(limit);
    const pid = readPid(path);
    if (pid !== undefined) return pid;
  }
}
