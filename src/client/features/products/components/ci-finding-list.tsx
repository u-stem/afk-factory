import { PathText } from "@/client/components/path-text";
import type { CiFinding } from "@/client/features/products/api/products-api";
import {
  ciFindingParts,
  type TextPart,
} from "@/client/features/products/lib/ci-exposure-text";

/**
 * 文の片を並べる。名前の片は、コードの字体で出す。
 *
 * 名前の片は途中で折らない。パスは `/` の後でだけ折る(`PathText`)。名前の片に接するかっこは、字の空きを詰める(`halt`)。
 */
export function CiText({ parts }: { parts: readonly TextPart[] }) {
  // 片の並びは描くたびに同じなので、位置を鍵にする。
  return parts.map((part, index) =>
    part.code ? (
      <code
        key={index}
        className="rounded-sm bg-foreground/5 px-1 font-mono text-[12px] wrap-anywhere"
      >
        <PathText text={part.text} />
      </code>
    ) : (
      <span
        key={index}
        className={part.tight ? "[font-feature-settings:'halt']" : undefined}
      >
        {part.text}
      </span>
    ),
  );
}

/** 見つかったものを、1行ずつ並べる。 */
export function CiFindingList({
  findings,
}: {
  findings: readonly CiFinding[];
}) {
  return (
    <ul className="mt-1.5 list-disc space-y-0.5 pl-5">
      {findings.map((finding) => {
        const parts = ciFindingParts(finding);
        // 同じ見つかったものは並ばないので、文を鍵にする。
        return (
          <li key={parts.map((part) => part.text).join("\u0000")}>
            <CiText parts={parts} />
          </li>
        );
      })}
    </ul>
  );
}
