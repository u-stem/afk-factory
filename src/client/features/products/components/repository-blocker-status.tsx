import { BanIcon, FileXIcon, RotateCwIcon } from "lucide-react";
import { AnimatePresence } from "motion/react";

import { BulletItem, BulletList } from "@/client/components/bullet-list";
import { ExternalLink } from "@/client/components/external-link";
import { HeightReveal } from "@/client/components/height-reveal";
import { StateSwap } from "@/client/components/state-swap";
import { TextParts } from "@/client/components/text-parts";
import type { RepositorySummary } from "@/client/features/products/api/products-api";
import { RowActionButton } from "@/client/features/products/components/row-action-button";
import {
  RowAlert,
  RowNotice,
} from "@/client/features/products/components/row-notice";
import { RowPresence } from "@/client/features/products/components/row-presence";
import { useRepositoryCheck } from "@/client/features/products/hooks/use-repository-check";
import {
  configFileUrl,
  REPOSITORY_RECHECK_TEXT,
  repositoryBlockerGuidance,
  repositoryBlockerTitle,
  repositoryCheckedAtText,
  repositoryRecheckLabel,
} from "@/client/features/products/lib/repository-blocker-text";
import { useMinuteClock } from "@/client/hooks/use-minute-clock";
import {
  configIssueText,
  omittedConfigIssuesText,
} from "@/client/lib/config-issue-text";

type Blocker = NonNullable<RepositorySummary["blocker"]>;

// 帯の本文。使えないときは案内の1文、設定のファイルの形が正しくないときは誤りの場所の並びと、案内と、直す場所へのリンクを出す。
function BlockerBody({
  fullName,
  blocker,
  now,
}: {
  fullName: string;
  blocker: Blocker;
  now: Date;
}) {
  const guidance = (
    <p className="text-muted-foreground">
      <TextParts parts={repositoryBlockerGuidance(blocker)} />
      {blocker.kind === "invalid_config" && (
        <>
          {" "}
          <ExternalLink href={configFileUrl(fullName)}>
            GitHub で開く
          </ExternalLink>
        </>
      )}
    </p>
  );
  if (blocker.kind === "access") {
    return (
      <>
        {guidance}
        {/* 使えない結果は使い回さないので、古いことがある。確かめた時刻を、控えめに添える。 */}
        <p className="mt-1 text-muted-foreground tabular-nums">
          {repositoryCheckedAtText(blocker.checkedAt, now)}
        </p>
      </>
    );
  }
  const omitted = omittedConfigIssuesText(blocker.issues.omitted);
  return (
    <>
      <BulletList>
        {blocker.issues.items.map((issue, index) => (
          // 同じ場所の並びからは、いつも同じ並びになるので、位置を key にしてよい。
          <BulletItem key={index}>
            <TextParts parts={configIssueText(issue)} />
          </BulletItem>
        ))}
        {omitted !== undefined && (
          // 誤りの場所ではなく、並びの続きの数なので、場所の行と色で分ける。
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
 * 登録済みのリポジトリの行の下に出す、そのリポジトリを使う作業項目のすべてを着手できなくしている理由。
 *
 * 帯(`RowNotice`)に、何が悪いか(作業項目の側の文と同じ)、直し方、「確かめ直す」を出す。
 * リポジトリを使えないとき(見つからない、owner が違う、push できない、アーカイブ)は、案作りが失敗したときと同じ案内を出し、その結果を確かめた時刻を添える。
 * 設定のファイルの形が正しくないときは、誤りの場所を並べ、リポジトリの側で直すことと、ファイルを GitHub で開くリンクを出す。案は作らない。
 * 「確かめ直す」は、GitHub と設定のファイルをその場で確かめる。直っていれば、帯が消える。確かめ直せなかったときは、理由の文を添える。
 * 出入りと高さの変化は、高さごと動かす(`HeightReveal`)。理由が替わったら、前の表示を一度に置き換え、新しい表示がその場で現れる。
 * 画面を開いたときと読み直したときは、変わっていない表示を動かさない。
 */
export function RepositoryBlockerStatus({
  productId,
  repository,
}: {
  productId: string;
  repository: RepositorySummary;
}) {
  const check = useRepositoryCheck(productId, repository);
  // 確かめた日時の年を省くかは、描いた時刻で決める。時計は動かさない(分ごとに変わる文がないため)。
  const now = useMinuteClock(false);
  const { fullName, blocker } = repository;
  return (
    <AnimatePresence initial={false}>
      {blocker !== null && (
        <HeightReveal key="blocker">
          <RowPresence>
            <StateSwap
              swapKey={
                blocker.kind === "access"
                  ? `access ${blocker.reason}`
                  : "invalid_config"
              }
            >
              <RowNotice
                icon={blocker.kind === "access" ? BanIcon : FileXIcon}
                subject={fullName}
                title={repositoryBlockerTitle(blocker)}
                actions={
                  <RowActionButton
                    size="sm"
                    icon={RotateCwIcon}
                    pending={check.pending}
                    pendingText="確かめ中"
                    onClick={check.recheck}
                    aria-label={repositoryRecheckLabel(fullName, blocker.kind)}
                    aria-busy={check.checking || undefined}
                  >
                    {REPOSITORY_RECHECK_TEXT}
                  </RowActionButton>
                }
              >
                <BlockerBody
                  fullName={fullName}
                  blocker={blocker}
                  now={new Date(now)}
                />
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
