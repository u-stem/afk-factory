import {
  AGENT_GITHUB_SERVER_NAME,
  AGENT_GITHUB_TOOLS,
  agentGithubToolName,
} from "@/server/domain/agent-github";
import { TOOL_SEARCH_TOOL } from "@/server/domain/agent-tools";
import {
  type ExpectedInit,
  type MergedExtensions,
  READ_ONLY_TOOLS,
} from "@/server/domain/extension";

/**
 * `ext/` の、読む道具のほかの呼び出しを断る設定のファイル。
 *
 * `SETTINGS_FILE` と同じ中身に、`PreToolUse` のフックを1つ足したもの。フックは、`GUARDED_READ_TOOLS` だけを通す。
 * コードを動かすレビューの、読む起動が使う。動かす起動と同じ道具の一覧のまま読ませ、続けるセッションのキャッシュを読むため。
 */
export const SETTINGS_READ_GUARD_FILE = "settings.read-guard.json";

/** `ext/` の、読む道具だけを通すフックのスクリプト。本体が同梱したファイルの写しである。 */
export const READ_GUARD_SCRIPT_FILE = "read-guard.ts";

/**
 * 読む起動が、道具の一覧に動かす道具を持つときに、呼んでよい道具の名前。
 *
 * 断る道具ではなく、許す道具を並べる。claude が道具を足しても、断る側に倒れるため。
 * GitHub を読む道具は、サーバーの名前の前方一致ではなく、1つずつ並べる。サーバーに書く道具を足しても、通さないため。
 * 道具の説明を読み込む道具も通す。断ると、エージェントが GitHub を読む前に、毎回1往復をむだにするため。読み込んだ道具を呼ぶときも、このフックが見るので、呼べる道具は増えない。
 */
export const GUARDED_READ_TOOLS: readonly string[] = [
  ...READ_ONLY_TOOLS,
  TOOL_SEARCH_TOOL,
  ...AGENT_GITHUB_TOOLS.map(agentGithubToolName),
];

/** フックの失敗を、呼び出しを止める側に倒す設定(`onFailure`)がある、最初の claude の版。 */
export const READ_GUARD_MINIMUM_VERSION = "2.1.295";

/**
 * claude の版が、読む道具だけを通すフックを、安全に使えるかを答える。
 *
 * 古い版は、知らない項目(`onFailure`)のある設定をまるごと黙って無視しうる。そのとき、deny の規則まで消える。
 *
 * @param version claude の版。分からなければ null。
 * @returns `2.1.295` 以降なら true。分からない版と、3つの数だけでない版(先行の版など)は false。
 */
export function supportsReadGuard(version: string | null): boolean {
  if (version === null || !/^\d+\.\d+\.\d+$/.test(version)) return false;
  // 数の並びを、文字ではなく数として比べる(`2.1.1000` は `2.1.295` より新しい)。
  return (
    version.localeCompare(READ_GUARD_MINIMUM_VERSION, "en", {
      numeric: true,
    }) >= 0
  );
}

/**
 * 読む起動と動かす起動に、同じ道具の一覧を渡してよい拡張かを答える。
 *
 * - プロダクトの拡張がフックを持てば、偽。読む起動はフックをすべて切るが、断るフックを動かすには、切れないため
 * - GitHub を読むサーバーのほかの MCP サーバーがあれば、偽。サーバーは、つなぐだけでホストのコマンドを動かす。作業のフォルダには PR のコードがあり、動かしてよいと決める前に動いてしまうため
 *
 * @param extensions 書いた拡張の、起動時に現れるはずの値と、渡した拡張の記録。
 */
export function canShareTools(extensions: {
  readonly expected: Pick<ExpectedInit, "mcpServers">;
  readonly record: MergedExtensions["record"];
}): boolean {
  return (
    extensions.record.every((part) => part.kind !== "hooks") &&
    extensions.expected.mcpServers.every(
      (name) => name === AGENT_GITHUB_SERVER_NAME,
    )
  );
}

/**
 * 読む起動と動かす起動で同じにする、起動時に現れるはずの値を決める。
 *
 * 作業の道具に、足りない読む道具(Grep と Glob)を足す。足さないと、読む起動から探す手段が消える。
 *
 * @param expected 作業の起動の、現れるはずの値。
 */
export function sharedExpected(expected: ExpectedInit): ExpectedInit {
  return {
    ...expected,
    tools: [
      ...expected.tools,
      ...READ_ONLY_TOOLS.filter((name) => !expected.tools.includes(name)),
    ],
  };
}
