import { Link } from "@tanstack/react-router";
import { Page } from "@/client/components/page";

/** 存在しないパスを開いたときの画面。 */
export function NotFoundPage() {
  return (
    <Page
      title="ページが見つかりません"
      description={
        <Link
          to="/"
          className="underline underline-offset-4 hover:text-foreground"
        >
          ホームへ戻る
        </Link>
      }
    />
  );
}
