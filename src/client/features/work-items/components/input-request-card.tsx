import { AnimatePresence, useIsPresent } from "motion/react";
import {
  type ReactNode,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { AgentMarkdown } from "@/client/components/agent-markdown";
import {
  FieldError,
  FormAlert,
  SaveButton,
} from "@/client/components/form-feedback";
import { HeightReveal } from "@/client/components/height-reveal";
import { PathText } from "@/client/components/path-text";
import { Phrases } from "@/client/components/phrases";
import { StateSwap } from "@/client/components/state-swap";
import { Checkbox } from "@/client/components/ui/checkbox";
import { Label } from "@/client/components/ui/label";
import { Textarea } from "@/client/components/ui/textarea";
import type {
  WorkItemDetail,
  WorkItemStatus,
} from "@/client/features/work-items/api/work-items-api";
import { CompleteNoChangeButton } from "@/client/features/work-items/components/complete-no-change-button";
import { DisclosedList } from "@/client/features/work-items/components/disclosed-list";
import { FoldRow } from "@/client/features/work-items/components/fold-row";
import { QuestionList } from "@/client/features/work-items/components/question-list";
import { useFormShortcuts } from "@/client/features/work-items/hooks/use-form-shortcuts";
import { useInputRequestForm } from "@/client/features/work-items/hooks/use-input-request-form";
import { useQuestionAnswers } from "@/client/features/work-items/hooks/use-question-answers";
import {
  answeredText,
  noteWithAnswers,
  questionsOfStop,
  shownInputRequest,
  withoutDefaults,
} from "@/client/features/work-items/lib/input-request";
import { inputAnswersDraftKey } from "@/client/features/work-items/lib/question-answers";
import { reopenCutFence } from "@/client/lib/cut-fence";
import { focusMainHeadingIfLost, isFocusLost } from "@/client/lib/main-content";
import { cn } from "@/client/lib/utils";
import {
  INPUT_REQUEST_TEXTS,
  type InputFactRow,
  inputFactRows,
} from "@/shared/input-request-text";
import { unansweredOf } from "@/shared/question-answers";

/** 詳細の応答の、入力待ちの止まり。 */
type InputRequest = NonNullable<WorkItemDetail["inputRequest"]>;

type InputRequestForm = ReturnType<typeof useInputRequestForm>;

// カードの中身が替わったかを見分ける値。止まりが替わったときと、要点が届いたときに替わる。
const versionOf = ({ id, brief }: InputRequest) =>
  `${id} ${brief === null ? "message" : "brief"}`;

// 事実の値に出す、コードの字体の小片。検証の名前とパスは、リポジトリが書いた文なので、文字として出す。
// パスは `/` の後でだけ折り、枠より長い1つの塊だけを途中で折る(`PathText`)。
function Code({ children }: { children: string }) {
  return (
    <code className="font-mono text-note wrap-anywhere">
      <PathText text={children} />
    </code>
  );
}

// パスが、この数以下なら、一覧を開かずに、そのまま出す。数件のために、押す手間を足さないため。
const INLINE_PATHS_MAX = 3;

// パスの並びと、省いた分の「ほか N 件」。
function PathList({
  paths,
  more,
}: {
  paths: readonly string[];
  more: string | undefined;
}) {
  return (
    <>
      <ul className="grid gap-0.5">
        {paths.map((path) => (
          <li key={path}>
            <Code>{path}</Code>
          </li>
        ))}
      </ul>
      {more !== undefined && (
        <span className="mt-1 block text-muted-foreground text-pretty">
          <Phrases text={more} />
        </span>
      )}
    </>
  );
}

// 注意が必要な変更の、理由1つ分。パスが多いときは、理由に件数を添え、一覧を開く形にする。
function FlagItem({
  flag,
}: {
  flag: NonNullable<InputFactRow["flags"]>[number];
}) {
  const reasonId = useId();
  const reason = (text: string) => (
    <span id={reasonId} className="text-pretty">
      <Phrases text={text} />
    </span>
  );
  if (flag.paths.length <= INLINE_PATHS_MAX) {
    return (
      <>
        {reason(flag.reason)}
        <div className="mt-0.5">
          <PathList paths={flag.paths} more={undefined} />
        </div>
      </>
    );
  }
  return (
    <DisclosedList
      lead={reason(`${flag.reason}（${flag.count}件）`)}
      labelId={reasonId}
    >
      <PathList paths={flag.paths} more={flag.more} />
    </DisclosedList>
  );
}

// 事実の1行の値。値の文、コードの字体の名前、パスの並び、注意が必要な変更の理由ごとの並び、のうち、持つものを出す。
// パスが多い並びは、件数の文の後ろに、一覧を開くボタンを置いて畳む(`DisclosedList`)。
// `labelId` は、行の見出し(`dt`)の `id`で、一覧を開くボタンの名前に足す。
function FactValue({ row, labelId }: { row: InputFactRow; labelId: string }) {
  const text = row.text !== "" && <Phrases text={row.text} />;
  const folded = row.paths !== undefined && row.paths.length > INLINE_PATHS_MAX;
  return (
    <>
      {folded ? (
        <DisclosedList lead={text} labelId={labelId}>
          <PathList paths={row.paths ?? []} more={row.more} />
        </DisclosedList>
      ) : (
        <>
          {text}
          {row.paths !== undefined && row.paths.length > 0 && (
            <div className="mt-1">
              <PathList paths={row.paths} more={row.more} />
            </div>
          )}
        </>
      )}
      {row.code !== undefined && <Code>{row.code}</Code>}
      {row.flags !== undefined && (
        <ul className="grid gap-1">
          {row.flags.map((flag) => (
            <li key={flag.reason}>
              <FlagItem flag={flag} />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

// ファクトリーが確かめたこと。検証、直した回数、変えたファイル、コミットしていない変更、注意が必要な変更の並び。
// 最後の文の後ろに置き、細い線で分ける。枠は重ねない。要点があるときは(`folded`)、決めることが先に見えるよう、押すと開く行に畳む。
function Facts({
  stop,
  bandSaysFixLimit,
  folded,
}: {
  stop: InputRequest;
  bandSaysFixLimit: boolean;
  folded: boolean;
}) {
  const headingId = useId();
  const [open, setOpen] = useState(false);
  const rows = inputFactRows(
    stop.failureKind,
    stop.factsUnreadable ? null : stop.facts,
    // 止まった理由と、直しの上限に達したことは、同じ画面の知らせの帯が言う。時間と費用は、すぐ下の回の行が言う。ここでは重ねない。
    { withReason: false, informativeOnly: true, bandSaysFixLimit },
  );
  // 言うことが残らなければ、見出しごと出さない。
  if (rows.length === 0) return null;
  const list = (
    <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-note max-sm:grid-cols-1 max-sm:gap-y-0">
      {rows.map((row, index) => (
        <div key={row.label} className="contents">
          <dt
            id={`${headingId}-row-${index}`}
            className="text-muted-foreground max-sm:mt-1.5"
          >
            {row.label}
          </dt>
          <dd className="min-w-0">
            <FactValue row={row} labelId={`${headingId}-row-${index}`} />
          </dd>
        </div>
      ))}
    </dl>
  );
  return folded ? (
    <FoldRow
      text={INPUT_REQUEST_TEXTS.factsHeading}
      open={open}
      bodyId={headingId}
      onToggle={() => setOpen(!open)}
    >
      <div className="pb-2">{list}</div>
    </FoldRow>
  ) : (
    <section
      aria-labelledby={headingId}
      className="mt-5 border-t border-border pt-4"
    >
      <h3 id={headingId} className="text-note font-medium">
        {INPUT_REQUEST_TEXTS.factsHeading}
      </h3>
      {list}
    </section>
  );
}

// エージェントが最後に書いた文。カードの主な中身で、先頭に置く。エージェントが書いたもので、ファクトリーは確かめていない。
// Markdown として描くが、リンクは押せない文字にし、画像と生の HTML は出さない(`AgentMarkdown`)。
// 枠で囲まない。カードが枠である。大きさは、作業ログの文と同じ読む大きさにする。
// 見出しは、カードの h2 と小見出しの h3 の下に収める。前を省いた文は、囲みコードの途中から始まりうるので、開きの印を足す。
// 要点の下に畳むときは(`folded`)、押す行が同じ名前を言うので、小見出しは読み上げにだけ残す。
function LastMessage({
  stop,
  folded = false,
}: {
  stop: InputRequest;
  folded?: boolean;
}) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId}>
      <h3
        id={headingId}
        className={folded ? "sr-only" : "text-note font-medium"}
      >
        {INPUT_REQUEST_TEXTS.messageHeading}
      </h3>
      <p className="mt-0.5 text-xs text-muted-foreground text-pretty">
        <Phrases text={INPUT_REQUEST_TEXTS.messageNote} />
      </p>
      {stop.agentMessage === null ? (
        <p className="mt-2 text-note text-muted-foreground text-pretty">
          <Phrases text={INPUT_REQUEST_TEXTS.messageGone} />
        </p>
      ) : (
        <>
          {stop.agentMessageTruncated && (
            <p className="mt-2 text-xs text-muted-foreground text-pretty">
              <Phrases text={INPUT_REQUEST_TEXTS.messageTruncated} />
            </p>
          )}
          <div className="mt-3">
            <AgentMarkdown
              source={
                stop.agentMessageTruncated
                  ? reopenCutFence(stop.agentMessage)
                  : stop.agentMessage
              }
              headingBase={4}
              size="body"
            />
          </div>
        </>
      )}
    </section>
  );
}

// 最後の文の要点。結論、判断の材料の順に出し、最後の文は、押すと開く形に畳む。
// 要点も、エージェントの文から別のエージェントが書いたもので、ファクトリーは確かめていない。
function Brief({
  brief,
  stop,
}: {
  brief: NonNullable<InputRequest["brief"]>;
  stop: InputRequest;
}) {
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  return (
    <>
      <p className="text-base/6 font-medium text-pretty wrap-anywhere">
        <Phrases text={brief.headline} />
      </p>
      {brief.facts.length > 0 && (
        <ul className="mt-2 grid list-disc gap-1 pl-5 text-sm/5 text-pretty wrap-anywhere marker:text-muted-foreground">
          {brief.facts.map((fact, index) => (
            <li key={`${index}-${fact}`}>
              <Phrases text={fact} />
            </li>
          ))}
        </ul>
      )}
      <p className="mt-2 text-xs text-muted-foreground text-pretty">
        <Phrases text={INPUT_REQUEST_TEXTS.briefNote} />
      </p>
      <div className="mt-3">
        <FoldRow
          text={INPUT_REQUEST_TEXTS.messageHeading}
          open={open}
          bodyId={bodyId}
          onToggle={() => setOpen(!open)}
        >
          <div className="pt-1 pb-3">
            <LastMessage stop={stop} folded />
          </div>
        </FoldRow>
      </div>
    </>
  );
}

// 「元の Issue も閉じる」のチェックボックス。送っている間は、押せない見た目と読み上げ(aria-disabled)にし、フォーカスは受けたまま残す。
function CloseIssueCheckbox({
  checked,
  busy,
  onCheckedChange,
}: {
  checked: boolean;
  busy: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex items-center gap-2">
      <Checkbox
        id={id}
        checked={checked}
        aria-disabled={busy || undefined}
        onCheckedChange={(next) => {
          if (!busy) onCheckedChange(next === true);
        }}
      />
      <Label
        htmlFor={id}
        className={cn("font-normal", busy && "cursor-not-allowed opacity-50")}
      >
        {INPUT_REQUEST_TEXTS.closeIssue}
      </Label>
    </div>
  );
}

// 補足の欄と、何を書くと何が起きるかの1行。欄とは aria-describedby で結ぶ。
function NoteField({ form }: { form: InputRequestForm }) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const error = form.errors.fields.note;
  return (
    <>
      <div className="grid gap-2">
        <div className="grid gap-0.5">
          <Label htmlFor={id}>
            <span>
              {INPUT_REQUEST_TEXTS.noteHeading}
              <span className="font-normal text-muted-foreground">
                （任意）
              </span>
            </span>
          </Label>
          <p id={hintId} className="text-xs text-muted-foreground text-pretty">
            <Phrases text={INPUT_REQUEST_TEXTS.noteHint} />
          </p>
        </div>
        <Textarea
          id={id}
          ref={form.textarea}
          value={form.note}
          onChange={(event) => form.setNote(event.target.value)}
          aria-invalid={error !== undefined || undefined}
          aria-describedby={
            error === undefined ? hintId : `${hintId} ${errorId}`
          }
          className="max-h-[min(24rem,45dvh)] min-h-24"
        />
      </div>
      <FieldError id={errorId} message={error} />
    </>
  );
}

// 完了にする側の組。選びは、押すと一緒に送る「変更不要で完了にする」の組に入れる。「続ける」には関わらないので、「続ける」とは離す。
// 組に名前(role="group" と aria-label)は付けない。名前が、中のボタンの名前と重なり、読み上げが二度言うため。
// チェックボックスの名前(「元の Issue も閉じる」)が、何を選ぶかを言い、ボタンの直前にある。
function CompleteGroup({
  form,
  fromIssue,
  closeIssue,
  onCloseIssueChange,
  primary,
}: {
  form: InputRequestForm;
  fromIssue: boolean;
  closeIssue: boolean;
  onCloseIssueChange: (closeIssue: boolean) => void;
  primary: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-2">
      {fromIssue && (
        <CloseIssueCheckbox
          checked={closeIssue}
          busy={form.busy}
          onCheckedChange={onCloseIssueChange}
        />
      )}
      <CompleteNoChangeButton
        busy={form.busy}
        completing={form.completing}
        pending={form.completePending}
        primary={primary}
        onComplete={() => {
          void form.complete(fromIssue && closeIssue);
        }}
      />
    </div>
  );
}

// 「続ける」の行。何をするかの文を、ボタンの左に、狭い幅ではボタンの上に置く。ボタンとは aria-describedby で結ぶ。
// `children` は、「続ける」の左に並べる操作。狭い幅で折り返しても、右に寄せたまま、順を保つ。「続ける」の位置は、左の組の出入りで動かない。
function ContinueRow({
  form,
  hint,
  outline = false,
  children,
}: {
  form: InputRequestForm;
  hint: readonly string[];
  outline?: boolean;
  children?: ReactNode;
}) {
  const hintId = useId();
  return (
    <div className="mt-3 flex flex-wrap items-center justify-end gap-x-4 gap-y-2">
      <div className="min-w-0 flex-1 text-sm max-sm:basis-full">
        <p id={hintId} className="text-xs text-muted-foreground text-pretty">
          <Phrases text={hint.join("")} />
        </p>
        <FormAlert message={form.errors.form} failures={form.failures} />
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2">
        {children}
        <SaveButton
          label="続ける"
          pendingText="送信中"
          saving={form.saving}
          pending={form.pending}
          disabled={form.completing}
          outline={outline}
          describedBy={hintId}
        />
      </div>
    </div>
  );
}

// 頼まれたことがもう済んでいたときの操作。完了にするのが、進める操作になる。補足は、続けたいときだけ、行を押して開く。
// 書きかけの補足があれば、初めから開いておく。
// 送る打鍵(`onKeyDown`)は、開いた中だけで受ける。完了にするボタンにいるときの ⌘ + Enter で、続けてしまわないためである。
// `children` は、完了にする側の組。
function SettledActions({
  form,
  onKeyDown,
  children,
}: {
  form: InputRequestForm;
  onKeyDown: ReturnType<typeof useFormShortcuts>;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(form.note !== "");
  const bodyId = useId();
  return (
    <>
      {children}
      <div className="mt-4 border-t border-border pt-2">
        <FoldRow
          text={INPUT_REQUEST_TEXTS.continueAnyway}
          open={open}
          bodyId={bodyId}
          onToggle={() => setOpen(!open)}
        >
          <div className="pt-2" onKeyDown={onKeyDown}>
            <NoteField form={form} />
            <ContinueRow
              form={form}
              hint={INPUT_REQUEST_TEXTS.continueHint}
              outline
            />
          </div>
        </FoldRow>
        {!open && (
          <FormAlert message={form.errors.form} failures={form.failures} />
        )}
      </div>
    </>
  );
}

// この止まりを、要点のないまま見せた後に、要点が届いたか。
// 届いたときに操作の並びを替えると、書きかけの欄が作り直され、押そうとしたボタンも動く。並びは、開き直すまで替えない。
function useBriefArrivedLate({ id, brief }: InputRequest): boolean {
  const [shownBare, setShownBare] = useState<string | null>(null);
  if (brief === null && shownBare !== id) setShownBare(id);
  return brief !== null && shownBare === id;
}

// 決めることに答え、補足を入れて「続ける」を押すフォーム。補足は任意で、上限は書かない。
function NoteForm({
  itemId,
  stop,
  fromIssue,
}: {
  itemId: string;
  stop: InputRequest;
  fromIssue: boolean;
}) {
  const questions = questionsOfStop(stop);
  const undecided = withoutDefaults(questions);
  const version = versionOf(stop);
  const { choices, choose, discard } = useQuestionAnswers({
    key: inputAnswersDraftKey(itemId),
    scope: stop.id,
    version,
    questions: undecided,
  });
  // 「元の Issue も閉じる」の選び。既定は閉じる。止まりが替わっても、フォームと一緒に残す。
  const [closeIssue, setCloseIssue] = useState(true);
  const arrivedLate = useBriefArrivedLate(stop);
  const form = useInputRequestForm(itemId, stop, {
    toSend: (note) => noteWithAnswers(undecided, choices, note),
    discard,
  });
  const unanswered = unansweredOf(undecided, choices).open;
  // 修正依頼のダイアログと同じく、⌘ + Enter(Apple 以外は Ctrl + Enter)で送る。変換中の Enter は、送らない。
  const handleKeyDown = useFormShortcuts(undefined, () => {
    void form.submit();
  });
  // 上限に達して途中で止まった止まりも、手つかずのことがある。コミットがいらないと決めて終えた止まりだけを、済んでいたとみなす。
  const settled =
    stop.brief?.kind === "settled" &&
    stop.failureKind === "no_commits" &&
    stop.completable &&
    !arrivedLate;
  const completeGroup = (
    <CompleteGroup
      form={form}
      fromIssue={fromIssue}
      closeIssue={closeIssue}
      onCloseIssueChange={setCloseIssue}
      primary={settled}
    />
  );
  return (
    <form
      className="mt-6"
      onSubmit={(event) => {
        event.preventDefault();
        void form.submit();
      }}
      onKeyDown={settled ? undefined : handleKeyDown}
    >
      {settled ? (
        <SettledActions form={form} onKeyDown={handleKeyDown}>
          {completeGroup}
        </SettledActions>
      ) : (
        <>
          {questions.length > 0 && (
            <div className="mb-6">
              <QuestionList
                key={version}
                questions={questions}
                choices={choices}
                onChoose={choose}
              />
            </div>
          )}
          <NoteField form={form} />
          <ContinueRow
            form={form}
            hint={[
              ...(unanswered === 0
                ? []
                : [INPUT_REQUEST_TEXTS.unanswered(unanswered)]),
              ...INPUT_REQUEST_TEXTS.continueHint,
            ]}
          >
            {stop.completable && completeGroup}
          </ContinueRow>
        </>
      )}
    </form>
  );
}

// 答えた後の表示。受け取ったことと、送った補足を、読み取りだけで出す。
function Answered({ stop }: { stop: InputRequest }) {
  const hasNote = stop.note !== null && stop.note.trim() !== "";
  return (
    <div className="mt-6">
      <p className="text-note text-pretty">
        <Phrases text={answeredText(stop.note)} />
      </p>
      {hasNote && (
        <div className="mt-2 border-l-2 border-border pl-3 dark:border-muted-foreground/30">
          <p className="text-xs text-muted-foreground">
            {INPUT_REQUEST_TEXTS.noteHeading}
          </p>
          <p className="mt-0.5 text-note leading-relaxed text-pretty whitespace-pre-wrap">
            <Phrases text={stop.note ?? ""} />
          </p>
        </div>
      )}
    </div>
  );
}

// カードの中身。止まりが替わったら、最後の文と事実をまとめて置き換える。
function CardBody({
  itemId,
  stop,
  fromIssue,
  bandSaysFixLimit,
}: {
  itemId: string;
  stop: InputRequest;
  fromIssue: boolean;
  bandSaysFixLimit: boolean;
}) {
  const headingId = useId();
  const present = useIsPresent();
  const sectionRef = useRef<HTMLElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const lastState = useRef(stop.state);
  // 答えて、フォームが「受け取りました」に替わったら、押したボタンが消えている。フォーカスが行き場を失っていれば、カードの先頭へ移す。
  // 置き換えた描画の直後に調べる。前の中身は、置き換えた時点で外れているため。
  useLayoutEffect(() => {
    if (lastState.current === stop.state) return;
    lastState.current = stop.state;
    const active = document.activeElement;
    if (isFocusLost(active) || sectionRef.current?.contains(active) === true) {
      headingRef.current?.focus();
    }
  }, [stop.state]);
  return (
    // 回の並びとの間(pb-9)は、高さが動く箱の外に持たせる。知らせの帯と同じにする。
    <div className="pb-9">
      <section
        ref={sectionRef}
        aria-labelledby={headingId}
        aria-hidden={present ? undefined : true}
        inert={!present}
        className="rounded-lg border border-border bg-muted/40 px-4 py-4 text-sm"
      >
        {/* 見出しは目には出さない。同じ「入力待ち」を、見出しの上の状態のラベルが言うため。領域の名前と、読み上げの見出しの段としては残す。 */}
        {/* 答えた後にフォーカスを受けるので、Tab では止まらないフォーカスの先にする。 */}
        <h2
          ref={headingRef}
          id={headingId}
          tabIndex={-1}
          className="sr-only outline-none"
        >
          入力待ち
        </h2>
        {/* 最後の文と事実は、止まりが替わったときと、要点が届いたときに置き換える。読む順は、エージェントの言うこと、ファクトリーが確かめたこと、人の答えである。 */}
        <StateSwap swapKey={versionOf(stop)}>
          {stop.brief === null ? (
            <LastMessage stop={stop} />
          ) : (
            <Brief brief={stop.brief} stop={stop} />
          )}
          <Facts
            stop={stop}
            bandSaysFixLimit={bandSaysFixLimit}
            folded={stop.brief !== null}
          />
        </StateSwap>
        {/* フォームは、止まりが替わっても作り直さない。打った文を、新しい止まりの下書きとして残すため。 */}
        {/* 答えたかで、フォームと答えた後の表示を、その場で置き換える。高さは外の `HeightReveal` が動かす。 */}
        <StateSwap swapKey={stop.state}>
          {stop.state === "unanswered" ? (
            <NoteForm itemId={itemId} stop={stop} fromIssue={fromIssue} />
          ) : (
            <Answered stop={stop} />
          )}
        </StateSwap>
      </section>
    </div>
  );
}

/**
 * 状況のタブの、入力待ちのカード。止まったタスクに、エージェントが最後に書いた文と、ファクトリーが確かめたことを見せ、補足を受けて「続ける」。
 *
 * 知らせの帯の下、回の並びの上に置く。入力待ちのタスクだけに出し、読み直しで止まりが消えたときは、高さごと消える。
 * 最後の文の要点(`brief`)があれば、結論と材料を先に出し、最後の文は畳む。決めることがあれば、補足の前に、選んで答える形で出す(`QuestionList`)。答えは、補足と一緒に渡す(`noteWithAnswers`)。
 * 要点がなければ、3つの欄を、この順に並べる。エージェントが最後に書いた文(Markdown。リンクは押せない。ファクトリーは確かめていない)、確かめたこと(`inputFactRows`。言うことがなければ出さない)、補足(任意)である。
 * 答えた後は、フォームを「受け取りました」と、送った補足の読み取りに替える。トーストは出さない。押したボタンが消えるので、フォーカスをカードの先頭へ移す。
 * 画面を開いたときと読み直したときは、変わっていないカードを動かさない。
 * 消え終わったときに、フォーカスが行き場を失っていれば、本文の見出しへ移す。
 * 読み上げの領域(`aria-live`)にはしない。知らせの帯と同じく、戻ったときに見れば足りるため。
 *
 * @param itemId タスクの ID。
 * @param status タスクの状態。入力待ちでなければ、カードを出さない。
 * @param stop 開いた止まり。なければ、カードを出さない。
 * @param fromIssue タスクが GitHub の Issue から来たか。そうで、完了にできる止まりのときだけ、「元の Issue も閉じる」を出す。
 * @param bandSaysFixLimit 知らせの帯が、直しの上限に達したことを言っているか。言っていれば、「直した回数」の行を出さない。
 */
export function InputRequestCard({
  itemId,
  status,
  stop,
  fromIssue,
  bandSaysFixLimit,
}: {
  itemId: string;
  status: WorkItemStatus;
  stop: InputRequest | null;
  fromIssue: boolean;
  bandSaysFixLimit: boolean;
}) {
  // 作業ログのタブも、同じ条件(`shownInputRequest`)で、カードに文があるかを決める。
  const shown = shownInputRequest(status, stop);
  return (
    // カードが消え終わったときにも、フォーカスが行き場を失っていないかを調べる。
    // 消えていく間、カードは文書に残るので、読み直しの直後には、押したボタンがまだフォーカスを持っていることがある。
    // 退場が終わって外れた後に、フォーカスが body へ落ちたままにしないため(詳細の上の帯の操作の組と同じ形)。
    <AnimatePresence initial={false} onExitComplete={focusMainHeadingIfLost}>
      {shown !== null && (
        <HeightReveal key="input-request">
          <CardBody
            itemId={itemId}
            stop={shown}
            fromIssue={fromIssue}
            bandSaysFixLimit={bandSaysFixLimit}
          />
        </HeightReveal>
      )}
    </AnimatePresence>
  );
}
