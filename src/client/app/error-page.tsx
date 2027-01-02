import {
  type ErrorComponentProps,
  getRouteApi,
  useRouter,
} from "@tanstack/react-router";
import {
  ChevronRightIcon,
  RotateCwIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useEffect } from "react";

import type { router as appRouter } from "@/client/app/router";
import { UpdateWaitPage } from "@/client/app/update-wait-page";
import { StatusPage } from "@/client/components/status-page";
import { Button } from "@/client/components/ui/button";
import { useUpdateOutage } from "@/client/features/factory/hooks/use-update-outage";
import type { LoadFailure } from "@/client/lib/load-failure";
import { focusMainHeading } from "@/client/lib/main-content";
import { isServerUnreachable } from "@/client/lib/request-failure";

// router.tsx がこのファイルを import しているので、rootRoute を import すると循環になる。ID で引く。
const rootApi = getRouteApi("__root__");

/** 例外でない値が投げられた場合と、メッセージが空の場合にも、何かを出す。 */
function describeError(error: unknown): string {
  return error instanceof Error ? error.message || error.name : String(error);
}

/**
 * 画面を出せなかったときの画面。ルーターの既定のエラー画面として、サイドバーの枠の中に出る。
 *
 * 更新でサーバーが止まっていてつながらなかったときは、故障ではないので、エラーの代わりに、待っていることを伝える。
 * 長く戻らなければ(`lost`)、エラーの画面に替える。上の知らせも、同じときに、戻らないことを伝える。
 */
export function ScreenErrorPage(props: ErrorComponentProps<unknown>) {
  // 型の引数を省くと any に崩れる(理由は router.tsx の冒頭)。
  const { factory } = rootApi.useLoaderData<typeof appRouter>();
  const kind = factory?.update.kind ?? null;
  const outage = useUpdateOutage(kind);
  const updating = kind === "waiting" || kind === "updating";
  return updating && outage !== "lost" && isServerUnreachable(props.error) ? (
    <UpdateWaitPage />
  ) : (
    <ErrorPage {...props} />
  );
}

/**
 * 読めなかったことを値で受け取った枠(`failureAsValue`)が描く、エラーの画面。見た目は、ルーターが出すものと同じである。
 *
 * 「再読み込み」を押したときだけ、`routeId` のルートを、初めて読む状態に戻す。押したことが分かるよう、骨組みを出して待つためである。
 * `failure` は、読めなかったこと、`routeId` は、それを返したルートである。
 */
export function LoadFailurePage({
  failure,
  routeId,
}: {
  failure: LoadFailure;
  routeId: string;
}) {
  const router = useRouter();
  // 読めなかったたびに、コンソールに残す。ルーターに投げたときは、受け止めた React が残すものである。
  useEffect(() => {
    console.error(failure.error);
  }, [failure]);
  return (
    <ScreenErrorPage
      error={failure.error}
      reset={() => {
        void router.invalidate({
          filter: (match) => match.routeId === routeId,
          forcePending: true,
        });
      }}
    />
  );
}

/**
 * 画面の表示中に例外が起きたときの画面。
 *
 * 枠そのもので例外が起きたときは `ShellErrorPage` が包んで、画面全体の中央に出す。
 */
function ErrorPage({ error, reset }: ErrorComponentProps<unknown>) {
  const router = useRouter();

  const retry = async () => {
    // 読み込みの結果を捨ててから描き直す。描画の例外は、境界を戻すだけでは再試行されないことがある。
    const reloaded = router.invalidate();
    reset();
    // 押したボタンは描き直しで消え、フォーカスが body に落ちる。
    // 読み込み直しが終わり、新しい画面が描かれてから見出しへ移す。
    await reloaded;
    requestAnimationFrame(focusMainHeading);
  };

  return (
    <StatusPage
      icon={<TriangleAlertIcon />}
      label="エラー"
      tone="destructive"
      title="問題が発生しました"
      description="画面の表示中にエラーが起きました。"
      // 移動はサイドバーにあり、枠ごと壊れたときはどこへ移っても直らない。この画面だけの操作の再試行を置く。
      actions={
        <Button onClick={() => void retry()}>
          <RotateCwIcon />
          再読み込み
        </Button>
      }
    >
      {/* ローカルで使う開発の道具なので、原因をすぐ調べられるよう内容を出す。普段はたたんでおく。 */}
      <details className="group mt-4 w-full text-left">
        <summary className="mx-auto flex w-fit list-none items-center gap-1 rounded-md px-2 py-1 text-sm text-muted-foreground outline-none select-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 [&::-webkit-details-marker]:hidden">
          <ChevronRightIcon className="size-4 transition-transform duration-200 group-open:rotate-90" />
          詳細
        </summary>
        <pre className="mt-3 max-h-60 overflow-auto rounded-lg border border-border/60 bg-muted/50 p-4 font-mono text-xs/relaxed whitespace-pre-wrap text-foreground">
          {describeError(error)}
        </pre>
      </details>
    </StatusPage>
  );
}

/** サイドバーの枠そのもので例外が起きたときのエラー画面。枠がないので、画面全体を使う。 */
export function ShellErrorPage(props: ErrorComponentProps) {
  return (
    <div className="flex min-h-svh flex-col bg-background">
      <ErrorPage {...props} />
    </div>
  );
}
