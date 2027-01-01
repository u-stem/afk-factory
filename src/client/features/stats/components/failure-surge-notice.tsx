import { InfoIcon } from "lucide-react";

import { WrappedText } from "@/client/components/wrapped-text";
import {
  INTERNAL_ERROR_SURGE_TITLE,
  internalErrorSurgeSinceText,
} from "@/shared/attention-text";

/**
 * 統計の「失敗」のタブの先頭に出す、内部エラーの急増の知らせ。
 *
 * ファクトリーの知らせは1行だけなので、人が直す理由があると、急増は隠れる。ここには、急増が続く間いつも出す。
 * 内訳を見る場所は案内しない。すぐ下に、その内訳があるため。
 * 読み上げの領域にはしない。同じ題を、ファクトリーの知らせが読み上げるため。
 * `startedAt` は急増と決めた時刻(ISO 8601)、`now` は今の時刻である。
 */
export function FailureSurgeNotice({
  startedAt,
  now,
}: {
  startedAt: string;
  now: Date;
}) {
  return (
    <div className="mb-6 flex gap-2 rounded-lg border border-border bg-muted/50 px-4 py-3 text-note leading-5">
      <InfoIcon
        aria-hidden="true"
        className="mt-0.5 size-4 shrink-0 text-muted-foreground"
      />
      <div className="min-w-0">
        <p className="font-medium">
          <WrappedText text={INTERNAL_ERROR_SURGE_TITLE} />
        </p>
        <p className="text-muted-foreground">
          <WrappedText text={internalErrorSurgeSinceText(startedAt, now)} />
        </p>
      </div>
    </div>
  );
}
