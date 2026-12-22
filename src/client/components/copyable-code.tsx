import { CheckIcon, CopyIcon } from "lucide-react";
import { m } from "motion/react";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/client/components/ui/button";
import { useBriefConfirmation } from "@/client/hooks/use-brief-confirmation";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import {
  MOTION_BUTTON_TRANSITION,
  SELECTION_FADE,
  tapMotion,
} from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

/**
 * コードの箱の右上に貼り付く、アイコンだけの「コピー」のボタン。押したら少しの間だけ、チェックの印に替える。
 *
 * 読み上げの名前は「コピー」のままにし、済んだことは `CopyableCode` の読み上げの領域で伝える。
 * 地は、ボタンではなく外側の要素に持たせる。ボタンの地(ホバー)は透けるので、流れたコードが下から見えてしまうため。
 */
function CopyButton({
  onCopy,
  copied,
}: {
  onCopy: () => void;
  copied: boolean;
}) {
  const reduceMotion = usePrefersReducedMotion();

  return (
    <span className="absolute top-1 right-1 rounded-md bg-muted">
      <Button
        variant="ghost"
        size="icon-sm"
        asChild
        className={cn("text-muted-foreground", MOTION_BUTTON_TRANSITION)}
      >
        <m.button
          type="button"
          aria-label="コピー"
          onClick={onCopy}
          {...tapMotion(reduceMotion)}
        >
          {/* 2つの印を重ねて、不透明度で入れ替える。 */}
          <span className="grid">
            <m.span
              aria-hidden="true"
              className="col-start-1 row-start-1"
              initial={false}
              animate={{ opacity: copied ? 0 : 1 }}
              transition={SELECTION_FADE}
            >
              <CopyIcon />
            </m.span>
            <m.span
              aria-hidden="true"
              className="col-start-1 row-start-1"
              initial={false}
              animate={{ opacity: copied ? 1 : 0 }}
              transition={SELECTION_FADE}
            >
              <CheckIcon />
            </m.span>
          </span>
        </m.button>
      </Button>
    </span>
  );
}

/**
 * コードの箱。コマンドや設定の断片を、貼れるように見せる。右上に、アイコンだけの「コピー」のボタンを貼り付ける。
 *
 * 1行のコードは、空白の位置で折り返す。横に流すと、長いコマンドの終わり(URL)が見えないため。
 * 折り返しは見た目だけで、コピーする文字列に改行は入らない。
 * 複数行のコード(設定のファイルの断片)は、行を崩さず、箱の中で横に流す。折り返すと、字下げが崩れて読めないため。
 * ボタンは、流れる中身の外に置いて動かさない。コードがボタンの下に潜らないよう、右に余白を空ける。
 * 内容を替えるときは、呼ぶ側が `key` を替える。「コピーしました」の読み上げを、前の内容のまま残さないため。
 *
 * @param code 見せて、コピーする文字列。改行を含んでよい。
 * @param copyText 見せる文字列と違うものを写すときに渡す(伏せた鍵の入る形など)。
 *   写せなかったときは、こちらを見せて選ぶ。
 * @param className 全体の外側の余白など。ボタンの位置の基準になる内側の要素とは分けてある。
 */
export function CopyableCode({
  code,
  copyText,
  className,
}: {
  code: string;
  copyText?: string;
  className?: string;
}) {
  const codeRef = useRef<HTMLElement>(null);
  const copied = useBriefConfirmation();
  const multiline = code.includes("\n");
  // 写せなかった回の数。0 でない間は、写す文字列を見せる。回ごとに選び直すため、数にする。
  const [failures, setFailures] = useState(0);
  const shown = failures > 0 ? (copyText ?? code) : code;

  // 書き込めなかったら、コードを選んでおく。⌘C で写せるようにするため。見せる文字列を替えた描画の後に選ぶ。
  useEffect(() => {
    const element = codeRef.current;
    if (failures > 0 && element !== null) {
      window.getSelection()?.selectAllChildren(element);
    }
  }, [failures]);

  const copy = () => {
    // 安全でない接続などでは `navigator.clipboard` がなく、呼ぶとその場で投げる。
    // then の中で呼び、投げても書き込めなかったときと同じ扱いにする。
    void Promise.resolve()
      .then(() => navigator.clipboard.writeText(copyText ?? code))
      .then(copied.show, () => setFailures((count) => count + 1));
  };

  return (
    <div className={className}>
      <div className="relative">
        <div
          className={cn(
            "flex min-h-10 min-w-0 items-center rounded-md border border-border bg-muted py-2 pr-12 pl-3",
            multiline && "overflow-x-auto",
          )}
        >
          <code
            ref={codeRef}
            className={cn(
              "font-mono text-[13px]",
              multiline
                ? "whitespace-pre"
                : "whitespace-pre-wrap [overflow-wrap:anywhere]",
            )}
          >
            {shown}
          </code>
        </div>
        <CopyButton onCopy={copy} copied={copied.shown} />
      </div>
      <p aria-live="polite" className="sr-only">
        {copied.shown ? "コピーしました。" : ""}
      </p>
    </div>
  );
}
