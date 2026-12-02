import { Link } from "@tanstack/react-router";
import { FileQuestionIcon } from "lucide-react";

import { StatusPage } from "@/client/components/status-page";
import { Button } from "@/client/components/ui/button";

/** 存在しないパスを開いたときの画面。 */
export function NotFoundPage() {
  return (
    <StatusPage
      icon={<FileQuestionIcon />}
      label="404"
      tone="accent"
      title="ページが見つかりません"
      description="お探しのページは、移動または削除された可能性があります。"
      // 移動や検索はサイドバーにある。ここには、スマホでサイドバーが隠れていても戻れる 1 つだけを置く。
      actions={
        <Button asChild>
          <Link to="/">作業項目の一覧へ</Link>
        </Button>
      }
    />
  );
}
