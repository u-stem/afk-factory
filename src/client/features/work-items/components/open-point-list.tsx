import { WrappedText } from "@/client/components/wrapped-text";
import { cn } from "@/client/lib/utils";
import { ANSWER_LABEL, readOpenPoint } from "@/shared/open-point";

/**
 * 要件の、決まっていない点の並び。問いを太く、勧めと理由をその下に淡く出す。人の答えがあれば、最後に添える。
 *
 * 点は、エージェントが書いた文なので、Markdown としては読まず、文字のまま出す。
 * 問いと勧めに分けられない点は、書かれたとおりの文を、太くせずに出す。
 *
 * @param props `points` は、決まっていない点の文。
 */
export function OpenPointList({ points }: { points: readonly string[] }) {
  return (
    <ul className="divide-y rounded-xl border px-4">
      {points.map((point, index) => {
        const { question, advice, answer } = readOpenPoint(point);
        return (
          <li key={`${index}-${point}`} className="py-3">
            <p
              className={cn(
                "text-sm/6 text-pretty",
                advice !== null && "font-medium",
              )}
            >
              <WrappedText text={question} />
            </p>
            {advice !== null && (
              <p className="mt-0.5 text-note/relaxed text-pretty text-muted-foreground">
                <WrappedText text={advice} />
              </p>
            )}
            {answer !== null && (
              <p className="mt-1 text-note/relaxed text-pretty">
                <WrappedText text={`${ANSWER_LABEL}: ${answer}`} />
              </p>
            )}
          </li>
        );
      })}
    </ul>
  );
}
