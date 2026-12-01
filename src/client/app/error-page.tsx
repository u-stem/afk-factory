import {
  type ErrorComponentProps,
  Link,
  useRouter,
} from "@tanstack/react-router";
import { Page } from "@/client/components/page";
import { Button } from "@/client/components/ui/button";
import { focusMainHeading } from "@/client/hooks/use-main-heading-focus";

/** 例外でない値が投げられた場合と、メッセージが空の場合にも、何かを出す。 */
function describeError(error: unknown): string {
  return error instanceof Error ? error.message || error.name : String(error);
}

/** 画面の表示中に例外が起きたときの画面。ルーターの既定のエラー画面として、サイドバーの枠の中に出る。 */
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
    <Page
      title="問題が発生しました"
      description="画面の表示中にエラーが起きました。"
    >
      <div className="mt-6 flex flex-wrap items-center gap-4">
        <Button onClick={() => void retry()}>もう一度試す</Button>
        <Link
          to="/"
          className="text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground"
        >
          ホームへ戻る
        </Link>
      </div>
      {/* ローカルで使う開発の道具なので、原因をすぐ調べられるよう内容を出す。普段はたたんでおく。 */}
      <details className="mt-8 text-sm text-muted-foreground">
        <summary className="cursor-pointer select-none">詳細</summary>
        <pre className="mt-3 overflow-x-auto rounded-md bg-muted p-4 font-mono text-xs whitespace-pre-wrap text-foreground">
          {describeError(error)}
        </pre>
      </details>
    </Page>
  );
}
