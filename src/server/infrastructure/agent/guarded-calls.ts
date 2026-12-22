import { parseToolActivity } from "@/server/infrastructure/agent/stream-json";

// 食い違いの文に書いてよい、道具の名前の形。名前はエージェントが書くので、改行や長い文字列は出さない。
const TOOL_NAME = /^[A-Za-z0-9_-]{1,100}$/;

/**
 * 呼び出しを断るフックが、本当に断っているかを、出力の行から見張る。
 *
 * フックが動かなかったときの、二重の守りである。防ぐのではなく、動いた後に見つける。
 * 許した道具のほかの呼び出しに、失敗でない結果が返れば、道具が動いたとみなす。
 * 動いて失敗した呼び出し(0 でない終了コードで終わった Bash など)は、断られた呼び出しと同じく失敗の結果なので、見分けられない。
 *
 * @param allowed 呼んでよい道具の名前。すべて断る起動は、空にする。
 * @returns 行を1つずつ渡す関数。動いてはならない道具が動いていれば、食い違いの短い英語の説明を返す。
 */
export function createGuardedCallWatcher(
  allowed: readonly string[],
): (line: string) => string | undefined {
  // 許していない呼び出しの印から、道具の名前。
  const refused = new Map<string, string>();
  return (line) => {
    const { uses, resultIds, failedIds } = parseToolActivity(line);
    for (const use of uses) {
      if (!allowed.includes(use.name)) refused.set(use.id, use.name);
    }
    const name = resultIds
      .filter((id) => !failedIds.includes(id))
      .map((id) => refused.get(id))
      .find((ran) => ran !== undefined);
    return name === undefined
      ? undefined
      : `a tool that this launch may not call ran: ${TOOL_NAME.test(name) ? name : "(unprintable)"}`;
  };
}
