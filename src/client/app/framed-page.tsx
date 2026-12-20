import { ExternalLinkIcon, FrameIcon } from "lucide-react";

import { StatusPage } from "@/client/components/status-page";
import { Button } from "@/client/components/ui/button";

/**
 * ほかのページの `<iframe>` に埋め込まれたときに、操作画面の代わりに出す画面。
 *
 * ルーターの外に出すので、リンクは普通の `<a>` で作る。
 */
export function FramedPage() {
  return (
    <div className="flex min-h-svh flex-col bg-background">
      <StatusPage
        icon={<FrameIcon />}
        label="埋め込み"
        tone="destructive"
        title="この画面は埋め込めません"
        description="ほかのページの中では、安全のため操作できないようにしています。"
        // 押させられても、新しいタブで開くだけで、何も変えない。
        actions={
          <Button asChild>
            <a href={window.location.href} target="_blank" rel="noreferrer">
              <ExternalLinkIcon />
              新しいタブで開く
            </a>
          </Button>
        }
      />
    </div>
  );
}
