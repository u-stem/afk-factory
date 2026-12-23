import { BanIcon, FileXIcon, RotateCwIcon } from "lucide-react";
import { AnimatePresence } from "motion/react";

import { BulletItem, BulletList } from "@/client/components/bullet-list";
import { ExternalLink } from "@/client/components/external-link";
import { HeightReveal } from "@/client/components/height-reveal";
import { StateSwap } from "@/client/components/state-swap";
import { TextParts } from "@/client/components/text-parts";
import type { ExtensionSummary } from "@/client/features/products/api/products-api";
import { RowActionButton } from "@/client/features/products/components/row-action-button";
import {
  RowAlert,
  RowNotice,
} from "@/client/features/products/components/row-notice";
import { RowPresence } from "@/client/features/products/components/row-presence";
import { useExtensionCheck } from "@/client/features/products/hooks/use-extension-check";
import {
  extensionBlockerGuidance,
  extensionBlockerTitle,
  extensionRecheckLabel,
} from "@/client/features/products/lib/extension-blocker-text";
import { REPOSITORY_RECHECK_TEXT } from "@/client/features/products/lib/repository-blocker-text";
import { omittedConfigIssuesText } from "@/client/lib/config-issue-text";
import { extensionIssueText } from "@/client/lib/extension-issue-text";
import { githubUrl } from "@/client/lib/github-repository";

type Blocker = NonNullable<ExtensionSummary["blocker"]>;

// 帯の本文。使ってはいけないときと、取り込めないときは案内の1文、中身が正しくないときは悪いファイルの並びと、案内と、直す場所へのリンクを出す。
function BlockerBody({
  fullName,
  blocker,
}: {
  fullName: string;
  blocker: Blocker;
}) {
  const guidance = (
    <p className="text-muted-foreground">
      <TextParts parts={extensionBlockerGuidance(blocker)} />
      {blocker.kind === "invalid" && (
        <>
          {" "}
          <ExternalLink href={githubUrl(fullName)}>GitHub で開く</ExternalLink>
        </>
      )}
    </p>
  );
  if (blocker.kind === "unavailable") return guidance;
  const omitted = omittedConfigIssuesText(blocker.issues.omitted);
  return (
    <>
      <BulletList>
        {blocker.issues.items.map((issue, index) => (
          // 同じ場所の並びからは、いつも同じ並びになるので、位置を key にしてよい。
          <BulletItem key={index}>
            <TextParts parts={extensionIssueText(issue)} />
          </BulletItem>
        ))}
        {omitted !== undefined && (
          // 悪いファイルではなく、並びの続きの数なので、場所の行と色で分ける。
          <BulletItem>
            <span className="text-muted-foreground">{omitted}</span>
          </BulletItem>
        )}
      </BulletList>
      <div className="mt-3">{guidance}</div>
    </>
  );
}

/**
 * 拡張リポジトリの行の下に出す、そのプロダクトの作業項目のすべてを着手できなくしている理由。
 *
 * 帯(`RowNotice`)に、何が悪いか(作業項目の側の文と同じ)、直し方、「再確認」を出す。
 * 使ってはいけないときと、取り込めないときは、案内の1文を出す。中身が正しくないときは、悪いファイルを並べ、直し方と、GitHub で開くリンクを出す。
 * 「再確認」は、拡張リポジトリを取り込み直して、中身をその場で読み直す。直っていれば、帯が消える。確かめ直せなかったときは、理由の文を添える。
 * 出入りと高さの変化は、高さごと動かす(`HeightReveal`)。理由が替わったら、前の表示を一度に置き換え、新しい表示がその場で現れる。
 * 画面を開いたときと読み直したときは、変わっていない表示を動かさない。
 */
export function ExtensionBlockerStatus({
  productId,
  extension,
}: {
  productId: string;
  extension: ExtensionSummary;
}) {
  const check = useExtensionCheck(productId, extension);
  const { fullName, blocker } = extension;
  return (
    <AnimatePresence initial={false}>
      {blocker !== null && (
        <HeightReveal key="blocker">
          <RowPresence>
            <StateSwap
              swapKey={
                blocker.kind === "unavailable"
                  ? `unavailable:${blocker.cause}`
                  : blocker.kind
              }
            >
              <RowNotice
                icon={blocker.kind === "unavailable" ? BanIcon : FileXIcon}
                subject={fullName}
                title={extensionBlockerTitle(blocker)}
                actions={
                  <RowActionButton
                    size="sm"
                    icon={RotateCwIcon}
                    pending={check.pending}
                    pendingText="確かめ中"
                    onClick={check.recheck}
                    aria-label={extensionRecheckLabel(fullName)}
                    aria-busy={check.checking || undefined}
                  >
                    {REPOSITORY_RECHECK_TEXT}
                  </RowActionButton>
                }
              >
                <BlockerBody fullName={fullName} blocker={blocker} />
              </RowNotice>
            </StateSwap>
            {/* 表示が替わっても残るよう、置き換える箱の外に置く。 */}
            <RowAlert message={check.failure} afterNotice />
          </RowPresence>
        </HeightReveal>
      )}
    </AnimatePresence>
  );
}
