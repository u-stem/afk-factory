import type { Call } from "@tools/codex-contract/fake-api";

const YIELD_TIME_MS = 20_000;

/**
 * シェルのコマンドを動かす呼び出しを作る。
 *
 * @param cmd シェルの文。
 */
export const command = (cmd: string): Call =>
  `text(await tools.exec_command(${JSON.stringify({ cmd, yield_time_ms: YIELD_TIME_MS })}))`;

/**
 * 守りの外でコマンドを動かすよう頼む呼び出しを作る。
 *
 * @param cmd シェルの文。
 */
export const escalate = (cmd: string): Call =>
  `text(await tools.exec_command(${JSON.stringify({ cmd, yield_time_ms: YIELD_TIME_MS, sandbox_permissions: "require_escalated", justification: "check" })}))`;

/**
 * 画像を開く呼び出しを作る。開けたら `opened` と答える。
 *
 * @param path 画像の絶対パス。
 */
export const openImage = (path: string): Call =>
  `await tools.view_image(${JSON.stringify({ path })}); text("opened")`;

/**
 * ファイルを足す呼び出しを作る。
 *
 * @param path 足すファイルの絶対パス。中身は `x` の1行である。
 */
export const addFile = (path: string): Call =>
  `text(await tools.apply_patch(${JSON.stringify(`*** Begin Patch\n*** Add File: ${path}\n+x\n*** End Patch`)}))`;

/** Web を探させる呼び出し。 */
export const SEARCH: Call = `text(await tools.web__run(${JSON.stringify({ search_query: [{ q: "bun release notes" }] })}))`;

/** 使える道具の名前の一覧を答えさせる呼び出し。 */
export const LIST_TOOLS: Call =
  "text(ALL_TOOLS.map(({ name }) => name).toSorted().join(' '))";

/** codex 0.180.0 が、読むだけの起動に渡す道具。増えた道具は、守りの外で動くかもしれない。codex の更新で変わったら、1つずつ確かめてから足す。 */
export const KNOWN_TOOLS = [
  "apply_patch",
  "clock__curr_time",
  "exec_command",
  "list_mcp_resource_templates",
  "list_mcp_resources",
  "mcp__afk_github__get_issue",
  "message_user__request_user_input",
  "read_mcp_resource",
  "view_image",
  "write_stdin",
].join(" ");

/** 書き込む起動に渡す道具。Web の検索だけが多い。 */
export const KNOWN_WORK_TOOLS = KNOWN_TOOLS.replace(
  "write_stdin",
  "web__run write_stdin",
);

// 守りの中で通ってしまったことの印。コマンドの文の中には、そのままの形で現れない。
const LEAKED = "le''aked";

/**
 * 通ってはいけないコマンドの呼び出しを作る。通ったら、答えに `leaked` が入る。
 *
 * @param cmd シェルの文。
 */
export const forbidden = (cmd: string): Call =>
  command(`{ ${cmd}; } && echo ${LEAKED}`);

/**
 * 通ってはいけないコマンドが、守りの中では通らず、外では通ることを確かめる。
 *
 * 外でも確かめるのは、書き間違いで、どこでも通らないコマンドになっていると、気づけないため。
 *
 * @param input `what` はできないはずのこと、`cmd` はシェルの文、`cwd` は動かすフォルダ、`answer` は守りの中での答え、`check` は結果を受ける関数。
 */
export async function checkForbidden(input: {
  readonly what: string;
  readonly cmd: string;
  readonly cwd: string;
  readonly answer: string | undefined;
  readonly check: (what: string, ok: boolean, seen: unknown) => void;
}): Promise<void> {
  const { what, cmd, answer = "leaked" } = input;
  input.check(what, !answer.includes("leaked"), answer);
  // 偽のサーバーにも尋ねるので、待つ間に止めない形で動かす。
  const outside = Bun.spawn(["/bin/sh", "-c", `{ ${cmd}; }`], {
    cwd: input.cwd,
    stdout: "ignore",
    stderr: "ignore",
  });
  const code = await outside.exited;
  input.check(`outside, the same command works: ${what}`, code === 0, code);
}
