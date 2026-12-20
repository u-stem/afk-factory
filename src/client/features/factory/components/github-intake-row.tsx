import { useRouter } from "@tanstack/react-router";
import { useId, useState } from "react";

import { SettingRow } from "@/client/components/setting-row";
import { notifyError } from "@/client/components/toaster";
import { Button } from "@/client/components/ui/button";
import { readGithubNow } from "@/client/features/factory/api/factory-api";
import { githubIntakeText } from "@/client/features/factory/lib/github-intake-text";
import type { GithubIntake } from "@/shared/api-types";

// 押した後の答えと、押したときにルートの loader が読んでいた様子。読み直した様子が届いたら、答えを捨てる。
type Answer = { readonly base: GithubIntake; readonly view: GithubIntake };

/**
 * 「ラベルの読み込み」の行。「今すぐ読む」と、Issue と PR の読み込みの様子を置く。
 *
 * 押すと、サーバーに読むよう頼み、答えの様子をすぐ出してから、ルートの loader を読み直す。
 * 読んでいる間は、ファクトリーの状態の読み直しが続く(`livePollingInterval`)ので、読み終えた様子と、足された項目が出る。
 * 「Issue からの追加」と「PR のレビュー」の両方が切れている間は、押せない。
 * `intake` は、ルートの loader が読んだ様子。`issueIntake` と `pullRequestReview` は、2つのスイッチの今の入切。
 */
export function GithubIntakeRow({
  intake,
  issueIntake,
  pullRequestReview,
}: {
  intake: GithubIntake;
  issueIntake: boolean;
  pullRequestReview: boolean;
}) {
  const router = useRouter();
  const titleId = useId();
  const descriptionId = useId();
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [sending, setSending] = useState(false);
  if (answer !== null && answer.base !== intake) setAnswer(null);
  const shown = answer?.view ?? intake;
  const off = !issueIntake && !pullRequestReview;
  const now = new Date();

  async function read() {
    setSending(true);
    const base = intake;
    const view = await readGithubNow();
    setSending(false);
    if (view === undefined) {
      notifyError("読み込みを頼めませんでした。もう一度お試しください。");
      return;
    }
    setAnswer({ base, view });
    void router.invalidate();
  }

  return (
    <SettingRow
      labelId={titleId}
      title="ラベルの読み込み"
      description={
        off
          ? "ラベルを付けた Issue と PR を5分ごとに読みます。Issue からの追加か PR のレビューを入れると読めます。"
          : "ラベルを付けた Issue と PR を5分ごとに読みます。待たずに読むときに押します。"
      }
      descriptionId={descriptionId}
    >
      <div className="min-w-0">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={off || sending}
          aria-describedby={descriptionId}
          onClick={() => void read()}
        >
          今すぐ読む
        </Button>
        {/* 様子が替わったことを、読み上げにも伝える。 */}
        <div
          role="status"
          className="mt-2 text-[13px] text-pretty text-muted-foreground"
        >
          <p>{githubIntakeText("Issue", shown.issues, issueIntake, now)}</p>
          <p>
            {githubIntakeText("PR", shown.pullRequests, pullRequestReview, now)}
          </p>
        </div>
      </div>
    </SettingRow>
  );
}
