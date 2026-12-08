import { type ReactNode, useId, useState } from "react";

import { BulletItem, BulletList } from "@/client/components/bullet-list";
import { PathText } from "@/client/components/path-text";
import { Phrases } from "@/client/components/phrases";
import { TextParts } from "@/client/components/text-parts";
import type { DraftSummary } from "@/client/features/products/api/products-api";
import { RowDisclosureButton } from "@/client/features/products/components/row-status-line";
import {
  CLAUDE_MD_EXCLUDED_TEXT,
  CLAUDE_MD_TITLE,
  commandNoteParts,
  excludedNoteParts,
  excludedSummaryText,
  preparationLead,
  removedChecksParts,
  REVIEW_POINTS_TITLE,
} from "@/client/features/products/lib/preparation-text";
import { code, type TextPart } from "@/client/lib/text-parts";

// 小見出しと、その下の中身。小見出しは 12px の控えめな文字にし、読み上げでは中身のまとまりの名前にする。
// `note` は、小見出しの横に添える短い文。読み上げでも、小見出しの後に続けて伝わる。
function DraftSection({
  title,
  note,
  children,
}: {
  title: string;
  note?: string | undefined;
  children: ReactNode;
}) {
  const titleId = useId();
  return (
    <div role="group" aria-labelledby={titleId} className="mt-3">
      <p
        id={titleId}
        className="flex flex-wrap gap-x-2 text-[12px] font-medium text-muted-foreground"
      >
        {title}
        {note !== undefined && <span className="font-normal">{note}</span>}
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
 * 入れなかったコマンドの、開閉する行(「入れなかったコマンド（2 件）」)。最初は閉じる。
 *
 * 開いた中は、コマンドの塊と、入れなかった理由を、黒丸の並びで出す。ファクトリーが外したものは、エージェントの理由の代わりに、外した理由を出す。
 * 中身は一度に出し入れし、高さは外の `HeightReveal` が動かす。
 * 中で高さを動かすと、外の箱が後から追い、二重に動くため(`RowStatusLine` と同じ)。
 */
export function ExcludedCommands({
  excluded,
  className,
}: {
  excluded: DraftSummary["excluded"];
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  return (
    <div className={className}>
      <RowDisclosureButton
        open={open}
        controls={listId}
        onToggle={() => setOpen((value) => !value)}
      >
        <Phrases text={excludedSummaryText(excluded.length)} />
      </RowDisclosureButton>
      {/* `aria-controls` の先は、閉じている間も残す。 */}
      <div id={listId}>
        {open && (
          <div className="pt-1.5">
            {/* 同じコマンドが並びうるので、位置を鍵にする。並びは読み直しでしか変わらない。 */}
            <BulletList>
              {excluded.map((command, index) => (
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
  );
}

/**
 * 承認待ちの帯の本文。設定の案と、コマンドごとの出どころと理由を、読むだけで出す。
 *
 * パス(`.afk-factory/config.json`)は、頭の文に1度だけ出す。
 * エージェントが挙げた、人に判断してほしい点があれば、頭の文の次に、小見出し「判断が要る点」と黒丸の並びで出す。なければ出さない。
 * 案がエージェントの確かめていない説明だと伝える頭の文より、エージェントの文を先に出さないため。
 * `setup` と `checks` は、黒丸の並びにし、コマンドを1行の塊で全文出し、その下に出どころと理由を出す。人が直したコマンドには、理由の代わりに「直したもの」と出す。
 * `prTemplate` と `protectedPaths` も出す。値がなければ「なし」と出す。消えた検証があれば、判断が要る点の次(なければ頭の文の次)に出す。
 * `CLAUDE.md` の案があれば、`protectedPaths` の次に、小見出し「`CLAUDE.md` の案」と、組み立てた文を出す。承認で足さないと決めていれば、小見出しの横に「足さない」と出す。
 * 入れなかったコマンドは、開閉する行にし、最初は閉じる(`ExcludedCommands`)。
 * 判断が要る点、コマンド、理由、出どころ、パス、`CLAUDE.md` の案は、エージェントの文なので、文として出す(リンクにも Markdown にもしない)。
 */
export function PreparationDraft({ draft }: { draft: DraftSummary }) {
  // 案の並びには同じ値が並びうるので、どの並びも位置を鍵にする。並びは読み直しでしか変わらない。
  return (
    <div>
      <p className="text-muted-foreground">
        <TextParts parts={preparationLead(draft.claudeMd !== null)} />
      </p>
      {draft.reviewPoints.length > 0 && (
        <DraftSection title={REVIEW_POINTS_TITLE}>
          <BulletList>
            {draft.reviewPoints.map((point, index) => (
              <BulletItem key={index}>
                <Phrases text={point} />
              </BulletItem>
            ))}
          </BulletList>
        </DraftSection>
      )}
      {draft.removedChecks.length > 0 && (
        // 頭の文のすぐ後なら、頭の文に続けて `mt-2` にする。判断が要る点の後なら、小見出しの節の間(`mt-3`)にする。
        <p className={draft.reviewPoints.length > 0 ? "mt-3" : "mt-2"}>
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
      {draft.claudeMd !== null && (
        <DraftSection
          title={CLAUDE_MD_TITLE}
          note={draft.claudeMd.included ? undefined : CLAUDE_MD_EXCLUDED_TEXT}
        >
          {/* 折り返さず、箱の中で横に流す。人が全文を読んで承認するので、高さの上限は付けない(長さは、案の形の上限が抑える)。 */}
          <pre className="overflow-x-auto rounded-md border border-border bg-background p-3 font-mono text-[12px] leading-5 text-foreground">
            <code>{draft.claudeMd.text}</code>
          </pre>
        </DraftSection>
      )}
      {draft.excluded.length > 0 && (
        <ExcludedCommands excluded={draft.excluded} className="mt-3" />
      )}
    </div>
  );
}
