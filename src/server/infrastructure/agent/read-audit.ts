import { realpathSync } from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";

import type { ReadAudit } from "@/server/application/ports/agent-runner";
import {
  AGENT_GITHUB_TOOLS,
  agentGithubToolName,
} from "@/server/domain/agent-github";
import {
  parseToolActivity,
  type ToolUse,
} from "@/server/infrastructure/agent/stream-json";

// ファイルを読む道具の名前。`READ_ONLY_TOOLS` と同じである。
const READ_TOOLS: ReadonlySet<string> = new Set(["Read", "Grep", "Glob"]);

// ファイルを読まないと分かっている道具の名前。ファクトリーが渡す GitHub を読む道具(名前は完全に一致するものだけ)と、
// `--json-schema` を渡すと claude が足す、構造化した出力の道具。ほかの名前の道具は、何をするか分からないので、確かめられなかったものとして数える。
const QUIET_TOOLS: ReadonlySet<string> = new Set([
  ...AGENT_GITHUB_TOOLS.map(agentGithubToolName),
  "StructuredOutput",
]);

// 結果が返らなくてよい道具。構造化した出力の道具は、答えを渡すだけで、最後の呼び出しに結果が続かないことがある。
const NO_RESULT_TOOLS: ReadonlySet<string> = new Set(["StructuredOutput"]);

// パターンの中で、ファイルの名前を決めない部分が始まる文字。
const GLOB_CHARACTERS = /[*?[{]/;

// 文字列で、空でなく、`~` で始まらないもの。`~` は、シェルでは家のフォルダになる。道具が展開するかは分からないので、確かめられないものとして扱う。
function pathText(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" && !value.startsWith("~")
    ? value
    : undefined;
}

// 入力の項目を取り出す。入力がオブジェクトでなければ undefined。
function field(input: unknown, name: string): unknown {
  return typeof input === "object" && input !== null
    ? Object.getOwnPropertyDescriptor(input, name)?.value
    : undefined;
}

// パターンが、決まっている前の部分より外へ出られる形か。親のフォルダ(`..`)の部分と、`{` か `,` の直後の絶対パスと `~`。
// 前の部分だけを見る確かめは、これらを見落とす。パターンを解く道具が、外を探せるため。
const ESCAPING_PATTERN = /(?:^|[/{,])\.\.(?:[/},]|$)|[{,][/~]/;

// パターンの、名前が決まっている前の部分のフォルダ。`/etc/*.conf` なら `/etc/`、`src/**/*.ts` なら `src/`、`*.ts` なら空。
// 名前を決めない文字がなければ、パターンはファイルの名前なので、その親のフォルダである。
function staticDirectory(pattern: string): string {
  const wildcard = pattern.search(GLOB_CHARACTERS);
  if (wildcard === -1) return dirname(pattern);
  const fixed = pattern.slice(0, wildcard);
  return fixed.slice(0, fixed.lastIndexOf("/") + 1);
}

// `path` の項目が指すフォルダ。項目がなければ、作業のフォルダ。あっても使えなければ undefined。
function baseOf(input: unknown, cwd: string): string | undefined {
  const path = field(input, "path");
  return path === undefined || path === null ? cwd : pathText(path);
}

// 道具の呼び出しが読む場所を、入力から決める。決まらなければ undefined。
// - `Read`: `file_path`
// - `Grep`: `path`。なければ、作業のフォルダ
// - `Glob`: `pattern` の決まっている前の部分。`path` があれば、その下。なければ、作業のフォルダの下
function targetOf(use: ToolUse, cwd: string): string | undefined {
  switch (use.name) {
    case "Read": {
      const file = pathText(field(use.input, "file_path"));
      return file === undefined ? undefined : resolve(cwd, file);
    }
    case "Grep": {
      const base = baseOf(use.input, cwd);
      return base === undefined ? undefined : resolve(cwd, base);
    }
    default: {
      const pattern = pathText(field(use.input, "pattern"));
      const base = baseOf(use.input, cwd);
      if (
        pattern === undefined ||
        base === undefined ||
        ESCAPING_PATTERN.test(pattern)
      ) {
        return undefined;
      }
      return resolve(cwd, base, staticDirectory(pattern));
    }
  }
}

// 存在する一番近い親までを、リンクをたどって実際の場所にし、残りを足す。存在しない場所を、読む場所として確かめるため。
// 実際の場所を決められなければ(リンクの輪、権限がない、など) undefined。
function realLocation(path: string): string | undefined {
  let existing = resolve(path);
  const rest: string[] = [];
  for (;;) {
    try {
      return join(realpathSync(existing), ...rest.toReversed());
    } catch (error) {
      if (!isMissing(error)) return undefined;
      rest.push(basename(existing));
      existing = dirname(existing);
    }
  }
}

// 場所が存在しないことを表す誤りか。ファイルの下の名前も、存在しない場所である。
function isMissing(error: unknown): boolean {
  return (
    error instanceof Error &&
    "code" in error &&
    (error.code === "ENOENT" || error.code === "ENOTDIR")
  );
}

/**
 * 読むだけの起動が、作業のフォルダの外を読んでいないかを、出力の行から数える。
 *
 * 読む道具(`Read`、`Grep`、`Glob`)の呼び出しごとに、読む場所を、リンクをたどった実際の場所にして、作業のフォルダの中かを確かめる。
 * 作業のフォルダの中のリンクが、外を指していれば、外である。
 * 次のものは、外として数える。確かめられなかったものを、中とみなさないため。
 * - 読む場所が、入力から決まらない呼び出し
 * - `~` で始まる場所
 * - 実際の場所を決められない場所(権限がない、など)
 * - 形が読めない行と、知らない種類の行(呼び出しを見落としたかもしれない)
 * - 読む道具でも、ファイルを読まないと分かっている道具(`QUIET_TOOLS`)でもない道具の呼び出し
 * - 結果(`tool_result`)が返らなかった呼び出しと、呼び出しのない結果。呼び出しと結果の数が合わないのは、見落としがあるかもしれないため
 * 防ぐのではなく、読んだ後に確かめる。外を読ませないことは、この確かめにはできない。
 * 範囲は、ファイルを読む道具だけである。GitHub を読む道具が返す、同じリポジトリの別の PR と Issue は、含まない。
 *
 * @param cwd 作業のフォルダの絶対パス。読んでよい範囲である。
 * @returns 行を1つずつ渡す `observe` と、今までの数を返す `result`。
 */
export function createReadAuditor(cwd: string): {
  readonly observe: (line: string) => void;
  readonly result: () => ReadAudit;
} {
  const root = realLocation(cwd);
  let reads = 0;
  let unconfined = 0;
  // 呼び出しの印から、道具の名前。結果と結ぶ。
  const calls = new Map<string, string>();
  const answered = new Set<string>();
  const isInside = (path: string): boolean => {
    const real = realLocation(path);
    return (
      root !== undefined &&
      real !== undefined &&
      (real === root || real.startsWith(root + sep))
    );
  };
  return {
    observe(line) {
      const { uses, resultIds, unreadable } = parseToolActivity(line);
      if (unreadable) unconfined += 1;
      for (const use of uses) {
        // 同じ印の呼び出しが2つあると、結果と結べない。
        if (calls.has(use.id)) unconfined += 1;
        calls.set(use.id, use.name);
        if (READ_TOOLS.has(use.name)) {
          reads += 1;
          const target = targetOf(use, cwd);
          if (target === undefined || !isInside(target)) unconfined += 1;
        } else if (!QUIET_TOOLS.has(use.name)) {
          unconfined += 1;
        }
      }
      for (const id of resultIds) answered.add(id);
    },
    result() {
      // 結果が返らなかった呼び出しと、呼び出しのない結果の数。
      const unanswered = [...calls].filter(
        ([id, name]) => !answered.has(id) && !NO_RESULT_TOOLS.has(name),
      ).length;
      const orphans = [...answered].filter((id) => !calls.has(id)).length;
      return { reads, unconfined: unconfined + unanswered + orphans };
    },
  };
}
