/**
 * ui-check が PATH の先頭に置く、偽の gh。GitHub には出ない。
 *
 * `fakes.ts` が書き出すシェルの包みから、`bun fake-gh.ts <置き場> <gh の引数>` で動く。
 * 置き場には、PR の番号の数(`counter`)と、PR の状態(`pr-<番号>` の中身が `MERGED` か `CLOSED`)を置く。
 * サーバーの `infrastructure/gh/` が渡す引数だけをまねる。ほかの呼び出しは、気づけるように標準エラーに出して 2 で終わる。
 */

import { existsSync } from "node:fs";
import { join } from "node:path";

type GhCall =
  | { readonly kind: "auth_status" }
  | { readonly kind: "repo_view"; readonly reference: string }
  | { readonly kind: "pr_create"; readonly repository: string }
  | { readonly kind: "pr_view"; readonly number: number }
  | { readonly kind: "unsupported" };

const UNSUPPORTED: GhCall = { kind: "unsupported" };

// `-R` の値。なければ undefined。
function repositoryOption(args: readonly string[]): string | undefined {
  const index = args.indexOf("-R");
  return index === -1 ? undefined : args[index + 1];
}

/**
 * gh の引数を読む。
 *
 * @param args コマンドの名前を除いた引数。
 * @returns まねる呼び出し。`repo view` は最後の引数を、`pr create` は `-R` の値を、`pr view` は番号を持つ。
 *   まねない呼び出し(`pr list` など)は `unsupported`。
 */
export function parseGhCall(args: readonly string[]): GhCall {
  const [command, subcommand, first] = args;
  const pair = `${command ?? ""} ${subcommand ?? ""}`;
  if (pair === "auth status") return { kind: "auth_status" };
  if (pair === "repo view") {
    const reference = args.at(-1);
    return args.length > 2 && reference !== undefined
      ? { kind: "repo_view", reference }
      : UNSUPPORTED;
  }
  if (pair === "pr create") {
    const repository = repositoryOption(args);
    return repository === undefined
      ? UNSUPPORTED
      : { kind: "pr_create", repository };
  }
  if (pair === "pr view" && first !== undefined && /^\d+$/.test(first)) {
    return { kind: "pr_view", number: Number.parseInt(first, 10) };
  }
  return UNSUPPORTED;
}

/**
 * PR の URL を作る。`gh-pull-requests.ts` が標準出力から読む形。
 *
 * @param repository `owner/name`。
 * @param number PR の番号。
 */
export function pullRequestUrl(repository: string, number: number): string {
  return `https://github.com/${repository}/pull/${number}`;
}

/**
 * `gh pr view --json state` の出力を作る。
 *
 * @param saved 置き場の `pr-<番号>` の中身。なければ undefined。
 * @returns `MERGED` か `CLOSED` が書かれていればその状態、ほかは `OPEN`。
 */
export function stateJson(saved: string | undefined): string {
  const word = saved?.trim();
  const state = word === "MERGED" || word === "CLOSED" ? word : "OPEN";
  return JSON.stringify({ state });
}

async function readText(path: string): Promise<string | undefined> {
  return existsSync(path) ? Bun.file(path).text() : undefined;
}

async function main(): Promise<number> {
  const [stateDir = "", ...args] = Bun.argv.slice(2);
  const call = parseGhCall(args);
  switch (call.kind) {
    case "auth_status":
      return 0;
    case "repo_view":
      // フォークではないものとして、受け取った表記をそのまま正式な表記として返す。
      console.log(
        JSON.stringify({
          isFork: false,
          nameWithOwner: call.reference,
          parent: null,
        }),
      );
      return 0;
    case "pr_create": {
      // 実行は1つずつ進むので、数を読んで書く間に、ほかの呼び出しは割り込まない。
      const counter = join(stateDir, "counter");
      const number = Number.parseInt((await readText(counter)) ?? "0", 10) + 1;
      await Bun.write(counter, String(number));
      console.log(pullRequestUrl(call.repository, number));
      return 0;
    }
    case "pr_view":
      console.log(
        stateJson(await readText(join(stateDir, `pr-${call.number}`))),
      );
      return 0;
    case "unsupported":
      console.error(`fake gh: unsupported call: ${args.join(" ")}`);
      return 2;
  }
}

if (import.meta.main) process.exit(await main());
