import type { PrText } from "@/server/application/ports/pr-text";
import type { RunContext } from "@/server/application/run-work-item-context";
import { findTemplate } from "@/server/application/run-work-item-publish";
import { setupPrTextPrompt } from "@/server/application/run-work-item-setup-prompts";
import { setupPrBody } from "@/server/domain/setup-pr";

/**
 * エージェントに、初期設定の項目の PR のタイトルと本文を書かせる。
 *
 * 本文の先頭に、決まった文と、エージェントが挙げた判断が要る点と、入れなかったコマンドの節を、ファクトリーが置き、区切り線の後に、エージェントの本文を置く(`setupPrBody`)。
 * エージェントの本文が、閉じていないコードの囲いや HTML を残しても、ファクトリーの節を巻き込まないため。
 * 形に沿った結果がなくても、PR は作る。題は作業項目のタイトル、本文はエージェントの最後の文にして、2つの節は「決まった形で返しませんでした」と書く。
 *
 * @param context 検証を通った初期設定の実行。同じセッションに頼む。
 * @returns PR の題と本文。`publish` の `writeText` に渡す。
 */
export async function writeSetupPrText(context: RunContext): Promise<PrText> {
  const { deps, item } = context;
  const outcome = await context.session.answer(
    setupPrTextPrompt(await findTemplate(context), () => deps.ids.generate()),
    deps.setupPrText.jsonSchema,
  );
  const parsed = deps.setupPrText.parse(outcome.structuredOutput);
  const text = parsed ?? { title: item.title, body: outcome.resultText };
  return {
    title: text.title,
    body: setupPrBody(parsed, text.body),
  };
}
