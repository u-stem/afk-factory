import type { WrittenPrText } from "@/server/application/ports/pr-text";
import type { RunContext } from "@/server/application/run-work-item-context";
import {
  askPrText,
  commitMessagesOf,
  findTemplate,
  standInBody,
  unreadBody,
} from "@/server/application/run-work-item-publish";
import { setupPrTextPrompt } from "@/server/application/run-work-item-setup-prompts";
import { judgeCiExposure } from "@/server/domain/ci-exposure";
import type { TreeChange } from "@/server/domain/ci-files";
import { ciSection } from "@/server/domain/ci-section";
import { CLAUDE_MD_PATH } from "@/server/domain/claude-md";
import {
  setupNoteSources,
  setupPrBody,
  type SetupPrFacts,
} from "@/server/domain/setup-pr";
import { setsUpDocker } from "@/server/domain/work-item";

/**
 * エージェントに、初期設定のタスクの PR のタイトルと本文を書かせる。
 *
 * 本文の先頭に、決まった文と、エージェントが挙げた、人が決める点と、入れなかったコマンドと、CI の節を、ファクトリーが置き、区切り線の後に、エージェントの本文を置く(`setupPrBody`)。
 * CI の節は、書く時点の GitHub の設定を読んで作る(`ciSection`)。読めなくても、読めなかったと書くだけで、実行は止めない。
 * エージェントの本文が、閉じていないコードの囲いや HTML を残しても、ファクトリーの節を巻き込まないため。
 * 形に沿った結果がなくても、PR は作る。題はタスクのタイトル、本文はエージェントの最後の文にして、2つの節は「決まった形で返しませんでした」と書く。
 * 書かせる起動が、実行の金額か時間の上限に達したときも、同じ形で PR を作る。本文は、作業の最後の文を、先頭に代わりの文であることを添えて置く(`standInBody`)。2つの節には、決まった形で返さなかったとは書かず、上限に達したため書いていないと書く。
 * 設定を足した作業を、文が書けないことで失わないため。
 *
 * @param context 検証を通った初期設定の実行。同じセッションに頼む。
 * @param changes 着手のコミットから検証した HEAD までの変更。`CLAUDE.md` を足したかを、決まった文に反映する。
 * @param head 検証した先頭。題の手本にする、この作業のコミットを読む(`commitMessagesOf`)。
 * @returns PR の題と本文。`publish` の `writeText` に渡す。上限に達したときは、達した上限を `limit` に持つ。
 */
export async function writeSetupPrText(
  context: RunContext,
  changes: readonly TreeChange[],
  head: string,
): Promise<WrittenPrText> {
  const { deps, item } = context;
  const asked = await askPrText(
    context,
    async (answer) =>
      setupPrTextPrompt(
        await findTemplate(context),
        () => deps.ids.generate(),
        answer,
        await commitMessagesOf(context, head),
      ),
    deps.setupPrText,
  );
  const parsed = asked.kind === "answered" ? asked.parsed : undefined;
  const text = parsed ?? {
    title: item.title,
    body:
      asked.kind === "limited"
        ? standInBody(context, asked.limit, false)
        : // 読めなかった答えは、JSON の囲みを含む。作業の最後の文がなければ、本文は空にする。
          unreadBody(context, asked, () => ""),
  };
  const read = await deps.ciExposure.read(context.run.repository);
  // 読む間に、一時停止か中止を頼まれていれば、ここで受ける。
  context.stop.check();
  const ci = ciSection(read.ok ? judgeCiExposure(read.value) : null);
  const facts: SetupPrFacts = {
    addedClaudeMd: changes.some(
      (change) => change.path === CLAUDE_MD_PATH && change.status !== "D",
    ),
    usesDocker: setsUpDocker(context.item),
  };
  const limited = asked.kind === "limited";
  return {
    title: text.title,
    body: setupPrBody(parsed, text.body, ci, facts, limited),
    claimText: text.body,
    proseSources: setupNoteSources(parsed),
    ...(asked.kind === "limited"
      ? {
          limit: asked.limit,
          bodyWithoutMessage: setupPrBody(
            undefined,
            standInBody(context, asked.limit, true),
            ci,
            facts,
            true,
          ),
        }
      : {}),
  };
}
