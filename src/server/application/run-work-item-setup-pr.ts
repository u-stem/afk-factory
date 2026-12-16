import type { PrText } from "@/server/application/ports/pr-text";
import type { RunContext } from "@/server/application/run-work-item-context";
import { findTemplate } from "@/server/application/run-work-item-publish";
import { setupPrTextPrompt } from "@/server/application/run-work-item-setup-prompts";
import { judgeCiExposure } from "@/server/domain/ci-exposure";
import type { TreeChange } from "@/server/domain/ci-files";
import { ciSection } from "@/server/domain/ci-section";
import { CLAUDE_MD_PATH } from "@/server/domain/claude-md";
import { limitBody, setupPrBody } from "@/server/domain/setup-pr";

/**
 * エージェントに、初期設定の項目の PR のタイトルと本文を書かせる。
 *
 * 本文の先頭に、決まった文と、エージェントが挙げた判断が要る点と、入れなかったコマンドと、CI の節を、ファクトリーが置き、区切り線の後に、エージェントの本文を置く(`setupPrBody`)。
 * CI の節は、書く時点の GitHub の設定を読んで作る(`ciSection`)。読めなくても、読めなかったと書くだけで、実行は止めない。
 * エージェントの本文が、閉じていないコードの囲いや HTML を残しても、ファクトリーの節を巻き込まないため。
 * 形に沿った結果がなくても、PR は作る。題は作業項目のタイトル、本文はエージェントの最後の文にして、2つの節は「決まった形で返しませんでした」と書く。
 *
 * @param context 検証を通った初期設定の実行。同じセッションに頼む。
 * @param changes 着手のコミットから検証した HEAD までの変更。`CLAUDE.md` を足したかを、決まった文に反映する。
 * @returns PR の題と本文。`publish` の `writeText` に渡す。
 */
export async function writeSetupPrText(
  context: RunContext,
  changes: readonly TreeChange[],
): Promise<PrText> {
  const { deps, item } = context;
  const outcome = await context.session.answer(
    setupPrTextPrompt(await findTemplate(context), () => deps.ids.generate()),
    deps.setupPrText.jsonSchema,
    "text",
  );
  const parsed = deps.setupPrText.parse(outcome.structuredOutput);
  const text = parsed ?? {
    title: item.title,
    body: limitBody(outcome.resultText),
  };
  const read = await deps.ciExposure.read(context.run.repository);
  // 読む間に、一時停止か中止を頼まれていれば、ここで受ける。
  context.stop.check();
  const ci = ciSection(read.ok ? judgeCiExposure(read.value) : null);
  const addedClaudeMd = changes.some(
    (change) => change.path === CLAUDE_MD_PATH && change.status !== "D",
  );
  return {
    title: text.title,
    body: setupPrBody(parsed, text.body, ci, addedClaudeMd),
  };
}
