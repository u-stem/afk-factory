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

/** 描いた本文にある、見える画像。 */
export type RenderedImage = {
  /** 画像の住所(`src`)。期限のある鍵が付いていることがある。 */
  readonly address: string;
  /** 見る環境によって、別の画像に替わるか、隠れうるか(`source` か `srcset` があるか、片方の配色でだけ見えるリンクの中にある)。 */
  readonly replaceable: boolean;
};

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
 * 回の残りの時間で1枚の上限まで待てないときと、新しい作業の開始を止めている間は、取りに行かずに undefined を返す。呼ぶ側は、その Issue を次の回に回す。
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
 * 別の画像に替わりうる添付は、取りに行かずに `fetch_failed` と数える。ラベルを付けた人が見た画像かが、分からないため。
 * 描いた本文を読めなかった Issue は、書かれた本文にある添付の数だけ、`not_rendered` と数える。
 *
 * @param deps `addressesOfRendered` は、描いた本文から、見える画像を順に取り出す関数。
 *   `held` は、新しい作業の開始を止めているか。始まっていた回が画像を待ち続けると、サーバーを止める前の待ち(`service.ts` の `DRAIN_WAIT_MS`)を超えうるので、Issue ごとに見る。
 * @returns 見張りの1回を始める関数。
 */
export function createReadIssueImages(deps: {
  readonly addressesOfRendered: (html: string) => readonly RenderedImage[];
  readonly fetcher: IssueImageFetcher;
  readonly clock: Clock;
  readonly held: () => boolean;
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
      const rendered = deps.addressesOfRendered(issue.bodyHtml);
      const attached = rendered.filter(({ address }) =>
        isAttachedImageUrl(address),
      );
      const certain = attached.filter(({ replaceable }) => !replaceable);
      const wanted = certain.slice(0, WORK_ITEM_IMAGE_LIMITS.count);
      if (wanted.length > 0 && (deps.held() || spentMs + imageMs > roundMs)) {
        return undefined;
      }

      const startedAt = deps.clock.now().getTime();
      const fetched = await Promise.all(
        wanted.map(async ({ address }) => ({
          address,
          result: await deps.fetcher.fetch(address),
        })),
      );
      spentMs += deps.clock.now().getTime() - startedAt;

      const reasons: ImageFailureReason[] = [
        ...Array<ImageFailureReason>(rendered.length - attached.length).fill(
          "not_attachment",
        ),
        ...Array<ImageFailureReason>(certain.length - wanted.length).fill(
          "too_many",
        ),
        ...Array<ImageFailureReason>(attached.length - certain.length).fill(
          "fetch_failed",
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
