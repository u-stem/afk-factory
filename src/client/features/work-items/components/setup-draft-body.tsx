import { type ReactNode, useId } from "react";

import { BulletItem, BulletList } from "@/client/components/bullet-list";
import {
  CommandBlock,
  CommandNote,
  NameText,
} from "@/client/components/command-block";
import { Phrases } from "@/client/components/phrases";
import { TextParts } from "@/client/components/text-parts";
import {
  AGENT_EXPLANATION_TEXT,
  claudeMdNote,
  NO_VALUE_TEXT,
  SETUP_RISK_TEXT,
  setupNoticeGuidance,
  setupNoticeOutput,
} from "@/client/features/work-items/lib/setup-draft-text";
import {
  CHECKS_COLUMN_HEADINGS,
  commandNoteParts,
  DRAFT_SECTIONS,
  excludedNoteParts,
  NOTICE_NO_OUTPUT_TEXT,
  preparationLead,
  removedChecksParts,
  returnedNoticeSummary,
  REVIEW_POINTS_TITLE,
  truncatedPathsText,
} from "@/client/lib/draft-text";
import { code } from "@/client/lib/text-parts";
import type { RunSetup, SetupNotice } from "@/shared/api-types";

// 節の中の1つのまとまり。日本語の見出しを左に、設定のファイルのキーを右にコードの字体で置く。
// 見出しは、読み上げでまとまりの名前になる。`note` は、見出しの下の1行(いつ流すか)。
function Part({
  title,
  keyName,
  trailing,
  note,
  divided = true,
  children,
}: {
  title: string;
  keyName?: string | undefined;
  /** 見出しの右に添える文字(キーの代わり)。エージェントが書いた文だと示すために使う。 */
  trailing?: string | undefined;
  note?: string | undefined;
  divided?: boolean;
  children: ReactNode;
}) {
  const titleId = useId();
  return (
    <div
      role="group"
      aria-labelledby={titleId}
      className={divided ? "border-t border-border pt-4" : undefined}
    >
      <div className="flex items-baseline justify-between gap-3">
        <h3 id={titleId} className="text-sm font-medium text-pretty">
          {title}
        </h3>
        {keyName !== undefined && (
          <span className="shrink-0">
            <TextParts parts={[code(keyName)]} />
          </span>
        )}
        {trailing !== undefined && (
          <span className="shrink-0 text-muted-foreground">{trailing}</span>
        )}
      </div>
      {note !== undefined && (
        <p className="mt-0.5 text-pretty text-muted-foreground">
          <Phrases text={note} />
        </p>
      )}
      <div className="mt-2">{children}</div>
    </div>
  );
}

function NoValue() {
  return <p className="text-muted-foreground">{NO_VALUE_TEXT}</p>;
}

// 確かめが通らずに承認待ちへ戻った理由。頭の文の次に、本文の文字の色で出す。
// 何が起きたかの文に続けて、落ちたコマンド、残ったパス、出力の末尾を出し、最後に次にすることの案内を出す。
// コマンド、出力、パスは、リポジトリが書いた文なので、文として出す(リンクにも Markdown にもしない)。
function ReturnedNotice({ notice }: { notice: SetupNotice }) {
  const output = setupNoticeOutput(notice);
  return (
    <div
      role="note"
      aria-label="確かめが通らなかった理由"
      className="mt-3 rounded-lg border border-border bg-muted/40 px-4 py-3 text-sm"
    >
      <p className="text-pretty">
        <TextParts parts={returnedNoticeSummary(notice)} />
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
        // 出力は折り返し、長ければ高さに上限を付けて縦に流す(実行のタブの出力と同じ)。
        <pre className="mt-2 max-h-64 overflow-y-auto rounded-md border border-border bg-background p-3 font-mono text-[12px] leading-5 wrap-anywhere whitespace-pre-wrap">
          <code>{output.output}</code>
        </pre>
      )}
      <p className="mt-3 text-pretty text-muted-foreground">
        <TextParts parts={setupNoticeGuidance(notice)} />
      </p>
    </div>
  );
}

// 検証の表。名前をコマンドの箱の外に、ふつうの字で出し、コマンドの一部と読めないようにする。
// コマンドは折り返して全文を出すので、狭い幅でも、表の中で横に流れない。
function ChecksTable({ checks }: { checks: RunSetup["draft"]["checks"] }) {
  return (
    <table className="w-full table-fixed border-collapse">
      <thead>
        <tr>
          <th
            scope="col"
            className="w-24 pr-3 pb-1 text-left text-xs font-normal text-muted-foreground sm:w-36"
          >
            {CHECKS_COLUMN_HEADINGS.name}
          </th>
          <th
            scope="col"
            className="pb-1 text-left text-xs font-normal text-muted-foreground"
          >
            {CHECKS_COLUMN_HEADINGS.run}
          </th>
        </tr>
      </thead>
      <tbody>
        {/* 案の並びには同じ値が並びうるので、位置を鍵にする。並びは読み直しでしか変わらない。 */}
        {checks.map((check, index) => (
          <tr key={index}>
            <th
              scope="row"
              className="py-1.5 pr-3 text-left align-top leading-5 font-medium wrap-anywhere"
            >
              {check.name}
            </th>
            <td className="min-w-0 py-1.5 align-top">
              <CommandBlock run={check.run} />
              <CommandNote parts={commandNoteParts(check)} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// 頭の文。案がエージェントの確かめていない説明であることと、承認が決めること(この Mac で、あなたのユーザーとして流す)を伝える。
// 文は、工場が書いた固定の文。エージェントの文より先に読ませるため、節の先頭に置く(`SetupDraftBody`)。
function DraftLead({ withClaudeMd }: { withClaudeMd: boolean }) {
  return (
    <div className="mt-3 text-sm text-pretty">
      <p>
        <TextParts parts={preparationLead(withClaudeMd)} />
      </p>
      <p className="mt-1 font-semibold">
        <Phrases text={SETUP_RISK_TEXT} />
      </p>
    </div>
  );
}

// 承認の前に読む、設定の案の本体。承認するものは、1つも省かない。頭の文と戻った理由は含まない(`SetupDraftBody`)。
function Draft({ draft }: { draft: RunSetup["draft"] }) {
  const sections = DRAFT_SECTIONS;
  return (
    // 先頭のまとまりは、箱の縁と重ねないよう、上の罫線と余白を持たせない。
    <div className="mt-3 flex flex-col gap-4 rounded-lg border border-border px-5 py-4 text-[13px] leading-relaxed [&>:first-child]:border-t-0 [&>:first-child]:pt-0">
      {/* エージェントが挙げた、人に判断してほしい点。プレーンな文として出す。 */}
      {draft.reviewPoints.length > 0 && (
        <Part title={REVIEW_POINTS_TITLE} trailing={AGENT_EXPLANATION_TEXT}>
          <BulletList>
            {draft.reviewPoints.map((point, index) => (
              <BulletItem key={index}>
                <Phrases text={point} />
              </BulletItem>
            ))}
          </BulletList>
        </Part>
      )}

      {draft.removedChecks.length > 0 && (
        <p className="text-pretty">
          <TextParts parts={removedChecksParts(draft.removedChecks)} />
        </p>
      )}

      <Part
        title={sections.setup.title}
        keyName={sections.setup.key}
        note={sections.setup.note}
      >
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
      </Part>

      <Part
        title={sections.checks.title}
        keyName={sections.checks.key}
        note={sections.checks.note}
      >
        {draft.checks.length === 0 ? (
          <NoValue />
        ) : (
          <ChecksTable checks={draft.checks} />
        )}
      </Part>

      {draft.excluded.length > 0 && (
        <Part title={sections.excluded.title}>
          <BulletList>
            {draft.excluded.map((command, index) => (
              <BulletItem key={index}>
                <CommandBlock run={command.run} />
                <CommandNote parts={excludedNoteParts(command)} />
              </BulletItem>
            ))}
          </BulletList>
        </Part>
      )}

      <div className="flex flex-col gap-3 border-t border-border pt-4">
        <Part
          title={sections.prTemplate.title}
          keyName={sections.prTemplate.key}
          divided={false}
        >
          {draft.prTemplate === null ? (
            <NoValue />
          ) : (
            <p>
              <NameText text={draft.prTemplate} />
            </p>
          )}
        </Part>
        <Part
          title={sections.protectedPaths.title}
          keyName={sections.protectedPaths.key}
          divided={false}
        >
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
        </Part>
      </div>

      {draft.claudeMd !== null && (
        <Part
          title={sections.claudeMd.title}
          keyName={sections.claudeMd.key}
          note={claudeMdNote(draft.claudeMd.included)}
        >
          {/* 全文を、畳まず、高さの上限もなしで出す。折り返し、横にも縦にも流さない。人が全文を読んで承認する(長さは、案の形の上限が抑える)。 */}
          <pre className="rounded-md bg-foreground/5 px-3.5 py-3 font-mono text-[12px] leading-5 wrap-anywhere whitespace-pre-wrap">
            <code>{draft.claudeMd.text}</code>
          </pre>
        </Part>
      )}
    </div>
  );
}

/**
 * 「設定の案」の節の、見出しの行の下の並び。頭の文、戻った理由、案の本体の順に、ここだけで決める。
 *
 * 頭の文は工場が書いた文で、承認が何を決めるかを伝える。
 * エージェントが書いた文(戻った理由のコマンドと出力、案の本体)より先に読ませるため、順をこの1か所に置く。
 * 動きとボタンを持つ節(`SetupDraftSection`)から切り離してあるのは、並びと、文としての描き方を、部品のテストで守るため。
 *
 * @param setup 実行の、設定の案の記録。
 */
export function SetupDraftBody({ setup }: { setup: RunSetup }) {
  return (
    <>
      <DraftLead withClaudeMd={setup.draft.claudeMd !== null} />
      {setup.notice !== null && <ReturnedNotice notice={setup.notice} />}
      <Draft draft={setup.draft} />
    </>
  );
}
