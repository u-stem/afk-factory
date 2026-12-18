import type { RenderEnv } from "@/cli/context";
import type { Safe } from "@/cli/lib/safe";
import { toOneLine } from "@/cli/lib/text";
import { type Cell, formatPairs } from "@/cli/table";
import type { Factory } from "@/shared/api-types";
import { attentionText } from "@/shared/attention-text";
import { HOLD_TEXT, idleStatus } from "@/shared/idle-status";
import { loginSentence } from "@/shared/login";

/**
 * ファクトリーの状態を、読む形にする。
 *
 * 人の出番(ブラウザの通知と同じ文)は、下に並べる。
 * 着手しなかった理由が人の出番にも入っているときは、人の出番だけに書く。
 * 人の出番の題と文には、項目のタイトルが入る。サーバーの値は、洗った型(`Safe`)でだけ受ける。
 *
 * @param factory ファクトリーの状態。
 * @param env 端末の状態と時刻。
 * @returns 出力する行。
 */
export function renderStatus(factory: Safe<Factory>, env: RenderEnv): string[] {
  const { style } = env;
  const pairs: (readonly [Cell, Cell])[] = [];
  const add = (label: string, value: string | undefined) => {
    if (value !== undefined) {
      pairs.push([{ text: label, paint: style.dim }, { text: value }]);
    }
  };
  add("自動進行", factory.settings.autoRun ? "入" : "切");
  add("ログイン", loginSentence(factory.login, env.now, env.timeZone));
  add("ファクトリー", factory.running ? "動いています" : "動いていません");
  add("PR の確認待ち", `${factory.inReviewCount}件`);
  add("入力待ち", `${factory.awaitingInputCount}件`);
  // 設計の門を使う項目だけの数なので、0件のときは出さない。
  add(
    "要件と設計の確認待ち",
    factory.gateReviewCount === 0 ? undefined : `${factory.gateReviewCount}件`,
  );
  add("一時停止", `${factory.pausedCount}件`);
  const idle = idleStatus(factory, env.now, env.timeZone)?.text;
  const alreadyListed = factory.attention.some(
    (attention) => attention.key === `idle:${factory.idleReason}`,
  );
  // 止めているときは、画面のファクトリーの知らせと同じ文を、着手しない理由として出す。止めている間は、ほかの理由を確かめない。
  add(
    "着手しない理由",
    factory.hold !== null ? HOLD_TEXT : alreadyListed ? undefined : idle,
  );
  const lines = formatPairs(pairs);
  if (factory.attention.length > 0) {
    lines.push("", style.bold("人の出番"));
    for (const attention of factory.attention) {
      const { title, body } = attentionText(attention);
      lines.push(`  ${toOneLine(title)}`, `    ${style.dim(toOneLine(body))}`);
    }
  }
  return lines;
}
