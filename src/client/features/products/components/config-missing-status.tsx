import { AnimatePresence } from "motion/react";

import { HeightReveal } from "@/client/components/height-reveal";
import type { RepositorySummary } from "@/client/features/products/api/products-api";
import { RowPresence } from "@/client/features/products/components/row-presence";
import { RowStatusLine } from "@/client/features/products/components/row-status-line";
import { CONFIG_MISSING_TEXT } from "@/client/features/products/lib/row-state";

/**
 * 登録済みのリポジトリの行の下に、設定のファイルがないと分かっているときだけ出す、1行の小さな文。
 *
 * 操作は置かない。足すのは、初期設定の作業項目である。
 * 出入りは高さごと動かす(`HeightReveal`)。画面を開いたときと読み直したときは、変わっていない表示を動かさない。
 */
export function ConfigMissingStatus({
  repository,
}: {
  repository: Pick<RepositorySummary, "configMissing">;
}) {
  return (
    <AnimatePresence initial={false}>
      {repository.configMissing && (
        <HeightReveal key="config-missing">
          <RowPresence>
            <RowStatusLine text={CONFIG_MISSING_TEXT} />
          </RowPresence>
        </HeightReveal>
      )}
    </AnimatePresence>
  );
}
