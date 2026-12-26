import type { Clock } from "@/server/application/ports/clock";
import type { IssueImageFetcher } from "@/server/application/ports/issue-image-fetcher";
import {
  countImageFailures,
  countWrittenAttachments,
  imageSourceUrl,
  isAttachedImageUrl,
  ISSUE_IMAGE_TIME_LIMITS,
} from "@/server/domain/issue-image";
import { cleanIssueText, type GithubIssue } from "@/server/domain/issue-intake";
import {
  type ImageFailureReason,
  WORK_ITEM_IMAGE_LIMITS,
  type WorkItemImageContent,
  type WorkItemImageFailure,
} from "@/server/domain/work-item-image";

/** Issue の本文から取り込む画像と、取り込めなかった画像の枚数。 */
type IssueImages = {
  /** 取れた画像。並びは、本文に出る順。 */
  readonly images: readonly (WorkItemImageContent & {
    readonly sourceUrl: string;
  })[];
  readonly failures: readonly WorkItemImageFailure[];
};

/**
 * 見張りの1回の間、Issue ごとに画像を取る関数。画像を待った時間を、回の合計に足していく。
 *
 * 回の残りの時間で1枚の上限まで待てないときは、取りに行かずに undefined を返す。呼ぶ側は、その Issue を次の回に回す。
 */
type ReadIssueImages = (
  issue: Pick<GithubIssue, "title" | "body" | "bodyHtml">,
) => Promise<IssueImages | undefined>;

/** 見張りの1回を始める。返す関数は、その回の間だけ使う。 */
export type StartIssueImageRound = () => ReadIssueImages;

/**
 * Issue の本文の画像を取るユースケースを作る。
 *
 * 取るのは、GitHub が描いた本文の、GitHub に添付された画像だけである。ほかの画像は、取りに行かずに `not_attachment` と数える。
 * 添付された画像が枚数の上限を超えたら、先頭から上限までを同時に取り、残りは `too_many` と数える。
 * ほかのサイトの画像は、枚数の上限に数えない。バッジなどが先に並んでも、添付された画像を取れるようにするため。
 * 描いた本文を読めなかった Issue は、書かれた本文にある添付の数だけ、`not_rendered` と数える。
 *
 * @param deps `addressesOfRendered` は、描いた本文から、見える画像の住所を順に取り出す関数。
 * @returns 見張りの1回を始める関数。
 */
export function createReadIssueImages(deps: {
  readonly addressesOfRendered: (html: string) => readonly string[];
  readonly fetcher: IssueImageFetcher;
  readonly clock: Clock;
}): StartIssueImageRound {
  const { imageMs, roundMs } = ISSUE_IMAGE_TIME_LIMITS;
  return () => {
    let spentMs = 0;
    return async (issue) => {
      if (issue.bodyHtml === null) {
        const count = countWrittenAttachments(cleanIssueText(issue).body);
        return {
          images: [],
          failures: count === 0 ? [] : [{ reason: "not_rendered", count }],
        };
      }
      const addresses = deps.addressesOfRendered(issue.bodyHtml);
      const attached = addresses.filter(isAttachedImageUrl);
      const wanted = attached.slice(0, WORK_ITEM_IMAGE_LIMITS.count);
      if (wanted.length > 0 && spentMs + imageMs > roundMs) return undefined;

      const startedAt = deps.clock.now().getTime();
      const fetched = await Promise.all(
        wanted.map(async (address) => ({
          address,
          result: await deps.fetcher.fetch(address),
        })),
      );
      spentMs += deps.clock.now().getTime() - startedAt;

      const reasons: ImageFailureReason[] = [
        ...Array<ImageFailureReason>(addresses.length - attached.length).fill(
          "not_attachment",
        ),
        ...Array<ImageFailureReason>(attached.length - wanted.length).fill(
          "too_many",
        ),
        ...fetched.flatMap(({ result }) => (result.ok ? [] : [result.reason])),
      ];
      return {
        images: fetched.flatMap(({ address, result }) =>
          result.ok
            ? [{ ...result.image, sourceUrl: imageSourceUrl(address) }]
            : [],
        ),
        failures: countImageFailures(reasons),
      };
    };
  };
}
