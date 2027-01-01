import { BulletItem, BulletList } from "@/client/components/bullet-list";
import { ExternalLink } from "@/client/components/external-link";
import { WrappedText } from "@/client/components/wrapped-text";
import type { IssueLeftover } from "@/shared/api-types";
import { OMISSION_DECIDER_TEXTS } from "@/shared/issue-leftover-text";

const LABEL = "PR に入れなかった部分";

/**
 * マージした PR に入れなかった部分の並び。部分ごとに、理由と、誰が外したかを添える。
 *
 * 部分と理由は、エージェントが書いた信頼しない文なので、Markdown にせず、文字のまま出す。
 * 確かめられないときは、「なし」とは言わず、本文を読む PR へのリンクを出す。
 *
 * @param props `omissions` は、入れなかった部分。`pullRequestUrl` は、マージした PR の URL。記録がなければ null で、リンクを置かない。
 */
export function IssueOmissions({
  omissions,
  pullRequestUrl,
}: Pick<IssueLeftover, "omissions" | "pullRequestUrl">) {
  if (omissions.kind === "unknown") {
    return (
      <div className="space-y-1">
        <p className="text-pretty">
          <WrappedText text={`${LABEL}は確認できません。`} />
        </p>
        {pullRequestUrl !== null && (
          <ExternalLink href={pullRequestUrl}>PR を開いて確認</ExternalLink>
        )}
      </div>
    );
  }
  if (omissions.parts.length === 0) return <p>{LABEL}: なし</p>;
  return (
    <>
      <p className="mb-1.5">{LABEL}</p>
      <BulletList>
        {omissions.parts.map(({ part, reason, decidedBy }, index) => (
          // 同じ文の部分がありうる。マージした PR の本文は変わらないので、位置を key にしてよい。
          <BulletItem key={index}>
            <WrappedText text={part} />
            <BulletList nested>
              {reason !== null && (
                <BulletItem>
                  <WrappedText text={`理由: ${reason}`} />
                </BulletItem>
              )}
              <BulletItem>{OMISSION_DECIDER_TEXTS[decidedBy]}</BulletItem>
            </BulletList>
          </BulletItem>
        ))}
      </BulletList>
    </>
  );
}
