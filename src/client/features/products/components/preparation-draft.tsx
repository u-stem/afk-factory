import { type ReactNode, useId, useState } from "react";

import { BulletItem, BulletList } from "@/client/components/bullet-list";
import { PathText } from "@/client/components/path-text";
import { Phrases } from "@/client/components/phrases";
import { TextParts } from "@/client/components/text-parts";
import type { DraftSummary } from "@/client/features/products/api/products-api";
import { RowDisclosureButton } from "@/client/features/products/components/row-status-line";
import {
  commandNoteParts,
  excludedNoteParts,
  excludedSummaryText,
  PREPARATION_LEAD,
  removedChecksParts,
} from "@/client/features/products/lib/preparation-text";
import { code, type TextPart } from "@/client/lib/text-parts";

// 小見出しと、その下の中身。小見出しは 12px の控えめな文字にし、読み上げでは中身のまとまりの名前にする。
function DraftSection({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  const titleId = useId();
  return (
    <div role="group" aria-labelledby={titleId} className="mt-3">
      <p id={titleId} className="text-[12px] font-medium text-muted-foreground">
        {title}
      </p>
      <div className="mt-1">{children}</div>
    </div>
  );
}

// 値がないことを示す文。
function NoValue() {
  return <p className="text-muted-foreground">なし</p>;
}

/**
 * 承認待ちの帯に出す、コマンドの塊。承認するものなので、出どころと理由から離して、コードの字体の名前と同じ地の箱で出す。
 *
 * 全文を出し、省略しない。長ければ、空白と `/` の後で折り返し、ハイフンの後では折らない(`PathText`)。`--flag` を割らないため。
 * 1行に収まらない語だけは、途中で折る。
 * 上下の余白は付けない。1行目の高さ(20px)を文と揃え、黒丸の位置を変えないため。
 * エージェントやリポジトリの文なので、文として出す(リンクにも Markdown にもしない)。
 */
export function CommandBlock({ run }: { run: string }) {
  return (
    <code className="mb-1 block w-fit max-w-full rounded-sm bg-foreground/5 px-1.5 font-mono text-[12px] leading-5 wrap-anywhere">
      <PathText text={run} />
    </code>
  );
}

// コマンドの下の、出どころと理由。13px の控えめな文で出す。
function CommandNote({ parts }: { parts: readonly TextPart[] }) {
  return (
    <p className="text-muted-foreground">
      <TextParts parts={parts} />
    </p>
  );
}

/** 名前かパスを、コードの字体で1つ出す。 */
export function NameText({ text }: { text: string }) {
  return <TextParts parts={[code(text)]} />;
}

/**
 * 承認待ちの帯の本文。設定の案と、コマンドごとの出どころと理由を、読むだけで出す。
 *
 * パス(`.afk-factory/config.json`)は、頭の文に1度だけ出す。
 * `setup` と `checks` は、黒丸の並びにし、コマンドを1行の塊で全文出し、その下に出どころと理由を出す。人が直したコマンドには、理由の代わりに「直したもの」と出す。
 * `prTemplate` と `protectedPaths` も出す。値がなければ「なし」と出す。消えた検証があれば、頭の文の次に出す。
 * 入れなかったコマンドは、開閉する行にし、最初は閉じる。中身は一度に出し入れし、高さは外の `HeightReveal` が動かす。
 * 中で高さを動かすと、外の箱が後から追い、二重に動くため(`RowStatusLine` と同じ)。
 */
export function PreparationDraft({ draft }: { draft: DraftSummary }) {
  const [excludedOpen, setExcludedOpen] = useState(false);
  const excludedId = useId();
  // 案の並びには同じ値が並びうるので、どの並びも位置を鍵にする。並びは読み直しでしか変わらない。
  return (
    <div>
      <p className="text-muted-foreground">
        <TextParts parts={PREPARATION_LEAD} />
      </p>
      {draft.removedChecks.length > 0 && (
        <p className="mt-2">
          <TextParts parts={removedChecksParts(draft.removedChecks)} />
        </p>
      )}
      <DraftSection title="setup">
        {draft.setup.length === 0 ? (
          <NoValue />
        ) : (
          <BulletList>
            {draft.setup.map((command, index) => (
              <BulletItem key={index}>
                <CommandBlock run={command.run} />
                <CommandNote parts={commandNoteParts(command)} />
              </BulletItem>
            ))}
          </BulletList>
        )}
      </DraftSection>
      <DraftSection title="checks">
        {draft.checks.length === 0 ? (
          <NoValue />
        ) : (
          <BulletList>
            {draft.checks.map((check, index) => (
              <BulletItem key={index}>
                <p className="mb-1 font-medium">
                  <NameText text={check.name} />
                </p>
                <CommandBlock run={check.run} />
                <CommandNote parts={commandNoteParts(check)} />
              </BulletItem>
            ))}
          </BulletList>
        )}
      </DraftSection>
      <DraftSection title="prTemplate">
        {draft.prTemplate === null ? (
          <NoValue />
        ) : (
          <p>
            <NameText text={draft.prTemplate} />
          </p>
        )}
      </DraftSection>
      <DraftSection title="protectedPaths">
        {draft.protectedPaths.length === 0 ? (
          <NoValue />
        ) : (
          <BulletList>
            {draft.protectedPaths.map((path, index) => (
              <BulletItem key={index}>
                <NameText text={path} />
              </BulletItem>
            ))}
          </BulletList>
        )}
      </DraftSection>
      {draft.excluded.length > 0 && (
        <div className="mt-3">
          <RowDisclosureButton
            open={excludedOpen}
            controls={excludedId}
            onToggle={() => setExcludedOpen((open) => !open)}
          >
            <Phrases text={excludedSummaryText(draft.excluded.length)} />
          </RowDisclosureButton>
          {/* `aria-controls` の先は、閉じている間も残す。 */}
          <div id={excludedId}>
            {excludedOpen && (
              <div className="pt-1.5">
                <BulletList>
                  {draft.excluded.map((command, index) => (
                    <BulletItem key={index}>
                      <CommandBlock run={command.run} />
                      <CommandNote parts={excludedNoteParts(command)} />
                    </BulletItem>
                  ))}
                </BulletList>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
