import { type ErrorComponentProps, useRouter } from "@tanstack/react-router";
import {
  ChevronRightIcon,
  RotateCwIcon,
  TriangleAlertIcon,
} from "lucide-react";

import { StatusPage } from "@/client/components/status-page";
import { Button } from "@/client/components/ui/button";
import { focusMainHeading } from "@/client/hooks/use-main-heading-focus";

/** 例外でない値が投げられた場合と、メッセージが空の場合にも、何かを出す。 */
function describeError(error: unknown): string {
  return error instanceof Error ? error.message || error.name : String(error);
}

/**
 * 画面の表示中に例外が起きたときの画面。ルーターの既定のエラー画面として、サイドバーの枠の中に出る。
 *
 * 枠そのもので例外が起きたときは `ShellErrorPage` が包んで、画面全体の中央に出す。
 */
export function ErrorPage({ error, reset }: ErrorComponentProps) {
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
          もう一度試す
        </Button>
      }
    >
      {/* ローカルで使う開発の道具なので、原因をすぐ調べられるよう内容を出す。普段はたたんでおく。 */}
      <details className="group mt-4 w-full text-left">
        <summary className="mx-auto flex w-fit cursor-pointer list-none items-center gap-1 rounded-md px-2 py-1 text-sm text-muted-foreground outline-none select-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 [&::-webkit-details-marker]:hidden">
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
