import { AnimatePresence } from "motion/react";

import { HeightReveal } from "@/client/components/height-reveal";
import type { RepositorySummary } from "@/client/features/products/api/products-api";
import { RowPresence } from "@/client/features/products/components/row-presence";
import { RowStatusLine } from "@/client/features/products/components/row-status-line";
import { configMissingText } from "@/client/features/products/lib/row-state";

/**
 * 登録済みのリポジトリの行の下に、設定のファイルがないと分かっているときだけ出す、1行の小さな文。
 *
 * 操作は置かない。足すのは、初期設定の作業項目である。
 * 文は、終わっていない初期設定の項目があるかで替わる(`configMissingText`)。
 * 出入りは高さごと動かす(`HeightReveal`)。画面を開いたときと読み直したときは、変わっていない表示を動かさない。
 */
export function ConfigMissingStatus({
  repository,
}: {
  repository: Pick<RepositorySummary, "configMissing" | "setupInProgress">;
}) {
  const text = configMissingText(repository);
  return (
    <AnimatePresence initial={false}>
      {text !== undefined && (
        <HeightReveal key="config-missing">
          <RowPresence>
            <RowStatusLine text={text} />
          </RowPresence>
        </HeightReveal>
      )}
    </AnimatePresence>
  );
}
