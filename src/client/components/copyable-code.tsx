import { CheckIcon, CopyIcon } from "lucide-react";
import { m } from "motion/react";
import { type ReactNode, useRef } from "react";

import { Button } from "@/client/components/ui/button";
import { useBriefConfirmation } from "@/client/hooks/use-brief-confirmation";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import {
  MOTION_BUTTON_TRANSITION,
  SELECTION_FADE,
  tapMotion,
} from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

/** コードをコピーするボタン。押したら少しの間だけ「コピーしました」に替える。 */
function CopyButton({
  onCopy,
  copied,
}: {
  onCopy: () => void;
  copied: boolean;
}) {
  const reduceMotion = usePrefersReducedMotion();

  return (
    <Button
      variant="outline"
      asChild
      className={cn("shrink-0", MOTION_BUTTON_TRANSITION)}
    >
      <m.button type="button" onClick={onCopy} {...tapMotion(reduceMotion)}>
        {/* 2つの文を重ねて、長いほうの幅を保つ。入れ替わっても、左のコードの箱の幅が変わらないため。 */}
        {/* 読み上げの名前は「コピー」のままにし、済んだことは下の読み上げの領域で伝える。 */}
        <span className="grid">
          <m.span
            className="col-start-1 row-start-1 inline-flex items-center justify-center gap-2"
            initial={false}
            animate={{ opacity: copied ? 0 : 1 }}
            transition={SELECTION_FADE}
          >
            <CopyIcon aria-hidden="true" />
            コピー
          </m.span>
          <m.span
            aria-hidden="true"
            className="col-start-1 row-start-1 inline-flex items-center justify-center gap-2"
            initial={false}
            animate={{ opacity: copied ? 1 : 0 }}
            transition={SELECTION_FADE}
          >
            <CheckIcon />
            コピーしました
          </m.span>
        </span>
      </m.button>
    </Button>
  );
}

/**
 * コードの箱と「コピー」のボタン。コマンドや設定の断片を、貼れるように見せる。
 *
 * 1行のコードは、空白の位置で折り返す。横に流すと、長いコマンドの終わり(URL)が見えないため。
 * 折り返しは見た目だけで、コピーする文字列に改行は入らない。
 * 複数行のコード(設定のファイルの断片)は、行を崩さず、箱の中で横に流す。折り返すと、字下げが崩れて読めないため。
 * `caption` がなければ、箱の右にボタンを並べる。箱には最小の幅を持たせ、狭すぎる幅では、ボタンを次の行へ送る。
 * `caption` があれば、その右にボタンを置き、箱は下に幅いっぱいで置く。ボタンが箱の幅を削らないため。
 * 内容を替えるときは、呼ぶ側が `key` を替える。「コピーしました」の印を、前の内容のまま残さないため。
 *
 * @param code 見せて、コピーする文字列。改行を含んでよい。
 * @param caption 箱の上に置く説明。ボタンは、その右に置く。
 * @param className 全体の外側の余白など。
 */
export function CopyableCode({
  code,
  caption,
  className,
}: {
  code: string;
  caption?: ReactNode;
  className?: string;
}) {
  const codeRef = useRef<HTMLElement>(null);
  const copied = useBriefConfirmation();
  const multiline = code.includes("\n");

  const copy = () => {
    // 安全でない接続などでは `navigator.clipboard` がなく、呼ぶとその場で投げる。
    // then の中で呼び、投げても書き込めなかったときと同じ扱いにする。
    void Promise.resolve()
      .then(() => navigator.clipboard.writeText(code))
      .then(copied.show, () => {
        // 書き込めなかったら、コードを選んでおく。⌘C で写せるようにするため。
        const element = codeRef.current;
        if (element !== null) {
          window.getSelection()?.selectAllChildren(element);
        }
      });
  };

  const button = <CopyButton onCopy={copy} copied={copied.shown} />;
  const box = (
    <div
      className={cn(
        "flex min-h-9 min-w-0 items-center rounded-md border border-border bg-muted px-3 py-2",
        multiline && "overflow-x-auto",
        caption === undefined ? "flex-1 basis-60" : "mt-3",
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
        {code}
      </code>
    </div>
  );

  return (
    <div className={className}>
      {caption === undefined ? (
        <div className="flex flex-wrap items-start gap-2">
          {box}
          {button}
        </div>
      ) : (
        <>
          {/* 説明の最小の幅を小さくして、スマホの幅でも、ボタンを説明と同じ行に置く。 */}
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <p className="min-w-0 flex-1 basis-40 text-[13px] text-pretty text-muted-foreground">
              {caption}
            </p>
            {button}
          </div>
          {box}
        </>
      )}
      <p aria-live="polite" className="sr-only">
        {copied.shown ? "コピーしました。" : ""}
      </p>
    </div>
  );
}
