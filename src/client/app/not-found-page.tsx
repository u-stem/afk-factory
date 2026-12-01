import { Link } from "@tanstack/react-router";

/** 存在しないパスを開いたときの画面。 */
export function NotFoundPage() {
  return (
    <div className="px-5 pt-2 pb-12 md:px-12">
      <h1 className="text-[28px] leading-tight font-bold tracking-tight">
        ページが見つかりません
      </h1>
      <p className="mt-1.5 text-muted-foreground">
        <Link
          to="/"
          className="underline underline-offset-4 hover:text-foreground"
        >
          ホームへ戻る
        </Link>
      </p>
    </div>
  );
}
