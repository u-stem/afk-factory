import { BulletItem, BulletList } from "@/client/components/bullet-list";
import { CommandBlock, NameText } from "@/client/components/command-block";
import { Phrases } from "@/client/components/phrases";
import { TextParts } from "@/client/components/text-parts";
import type { PreparationNotice as Notice } from "@/client/features/products/api/products-api";
import {
  noticeOutput,
  preparationNoticeText,
} from "@/client/features/products/lib/preparation-text";
import {
  NOTICE_NO_OUTPUT_TEXT,
  truncatedPathsText,
} from "@/client/lib/draft-text";
import { cn } from "@/client/lib/utils";

/**
 * 承認待ちの帯の本文の先頭に出す、承認待ちに戻った理由。
 *
 * 何が起きたかの文を、本文の文字の色で出し、続く案の頭の文(控えめな色)と分ける。
 * コマンドが落ちたときは、そのコマンドを案と同じ塊で出し、出力の末尾を枠付きの箱に出す。
 * PR にできなかったときは、サーバーが添えた詳細を、同じ箱に出す。
 * 残ったパスと変わっていたパスは、黒丸の並びにする。サーバーが上限で切ったときは、そのことを並びの後に出す。
 * 最後に、次にすることの案内を、控えめな色で出す。上にコマンド、並び、出力があれば、間は帯の本文の並びと案内の間と揃える。
 * コマンド、出力、パスは、リポジトリが書いた文なので、文として出す(リンクにも Markdown にもしない)。
 */
export function PreparationNotice({ notice }: { notice: Notice }) {
  const { summary, guidance } = preparationNoticeText(notice);
  const output = noticeOutput(notice);
  // 何が起きたかの文の下に、コマンド、パスの並び、出力のどれかがあるか。あれば、案内との間を並びと案内の間(`mt-3`)にする。
  const detailed =
    notice.kind === "check_failed" ||
    notice.kind === "leftover" ||
    notice.kind === "changed" ||
    output !== null;
  return (
    <div className="mb-3">
      <p>
        <TextParts parts={summary} />
      </p>
      {notice.kind === "check_failed" && (
        <div className="mt-2">
          <CommandBlock run={notice.run} />
        </div>
      )}
      {(notice.kind === "leftover" || notice.kind === "changed") && (
        <div className="mt-1.5">
          {/* パスの並びには同じ値が来ないが、ほかの並びと同じく位置を鍵にする。並びは読み直しでしか変わらない。 */}
          <BulletList>
            {notice.paths.map((path, index) => (
              <BulletItem key={index}>
                <NameText text={path} />
              </BulletItem>
            ))}
          </BulletList>
          {notice.truncated && (
            <p className="mt-1.5 text-muted-foreground">
              <Phrases text={truncatedPathsText(notice.paths.length)} />
            </p>
          )}
        </div>
      )}
      {output === "no_output" && (
        <p className="mt-1 text-muted-foreground">
          <Phrases text={NOTICE_NO_OUTPUT_TEXT} />
        </p>
      )}
      {output !== null && output !== "no_output" && (
        // 出力は折り返さず、箱の中で横に流す。高さにも上限を付け、超えた分は縦に流す(実行のタブの出力と同じ)。
        // 帯の地の上で箱と分かるよう、地は本文の地にする。
        <pre className="mt-2 max-h-64 overflow-auto rounded-md border border-border bg-background p-3 font-mono text-[12px] leading-5">
          <code>{output.output}</code>
        </pre>
      )}
      {guidance !== null && (
        <p className={cn("text-muted-foreground", detailed ? "mt-3" : "mt-2")}>
          <TextParts parts={guidance} />
        </p>
      )}
    </div>
  );
}
