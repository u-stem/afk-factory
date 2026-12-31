import { ChevronRightIcon, CircleHelpIcon } from "lucide-react";
import { m } from "motion/react";
import { useId, useState } from "react";

import { DisclosureBody } from "@/client/components/disclosure";
import { Phrases } from "@/client/components/phrases";
import { RadioGroup, RadioGroupItem } from "@/client/components/ui/radio-group";
import { Textarea } from "@/client/components/ui/textarea";
import {
  type AnswerChoice,
  answerTextOf,
  type Question,
} from "@/client/features/work-items/lib/question-answers";
import { SIDEBAR_LABEL_TRANSITION } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";
import { QUESTION_TEXTS } from "@/shared/gate-document-text";
import { GATE_ANSWER_MAX_LENGTH } from "@/shared/server-limits";

const OWN = "own";

const isOwn = (value: string): value is typeof OWN => value === OWN;

// 勧める選択肢の横に添える印。
function RecommendedMark() {
  return (
    <span className="ml-2 text-xs text-muted-foreground">
      {QUESTION_TEXTS.recommended}
    </span>
  );
}

// 選択肢の1つ。勧める選択肢には、その理由を添える。
function Choice({
  value,
  label,
  reason,
}: {
  value: string;
  label: string;
  reason?: string | undefined;
}) {
  return (
    <RadioGroupItem
      value={value}
      className="group/choice flex w-full items-start gap-2.5 rounded-md px-2 py-1.5 text-left transition-[background-color] outline-none hover:bg-accent/60 focus-visible:ring-[3px] focus-visible:ring-ring/50 active:bg-accent"
    >
      <span
        aria-hidden="true"
        className="mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border border-switch-off group-data-[state=checked]/choice:border-primary group-data-[state=checked]/choice:bg-primary"
      >
        <span className="size-1.5 rounded-full bg-primary-foreground opacity-0 group-data-[state=checked]/choice:opacity-100" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm/5 wrap-anywhere">
          {label}
          {reason !== undefined && <RecommendedMark />}
        </span>
        {reason !== undefined && reason !== "" && (
          <span className="mt-0.5 block text-xs/5 text-pretty wrap-anywhere text-muted-foreground">
            {reason}
          </span>
        )}
      </span>
    </RadioGroupItem>
  );
}

// 問いの1件。閉じた行に、問いと今の答えを出す。押すと、選択肢と、自分で書く欄を開く。
// 答えのない問いは、初めから開いておく。
function Question({
  asked,
  choice,
  onChoose,
}: {
  asked: Question;
  choice: AnswerChoice;
  onChoose: (choice: AnswerChoice) => void;
}) {
  const { text, options, recommended, reason } = asked;
  const answer = answerTextOf(asked, choice);
  // 選んでいる選択肢の番号。1から数える。
  const chosen =
    typeof choice.choice === "number" ? choice.choice + 1 : undefined;
  const [open, setOpen] = useState(answer === "");
  const bodyId = useId();
  const questionId = useId();
  const listed = options.length > 0;
  return (
    <li className="px-4">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={() => setOpen(!open)}
        className="-mx-2 flex w-[calc(100%+1rem)] items-start gap-3 rounded-md px-2 py-3 text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset"
      >
        <span className="min-w-0 flex-1">
          <span
            id={questionId}
            className="block text-sm/5 font-medium text-pretty"
          >
            <Phrases text={text} />
          </span>
          <span
            className={cn(
              "mt-1 flex items-center gap-1.5 text-note",
              answer === "" ? "text-primary-text" : "text-muted-foreground",
            )}
          >
            {answer === "" && (
              <CircleHelpIcon aria-hidden="true" className="size-3.5" />
            )}
            <span className="min-w-0 wrap-anywhere">
              {answer === "" ? QUESTION_TEXTS.unanswered : answer}
              {/* 開くと、選択肢の横に同じ印があるので、閉じている間だけ出す。 */}
              {!open && asked.recommended === chosen && <RecommendedMark />}
            </span>
          </span>
        </span>
        <m.span
          aria-hidden="true"
          className="inline-flex h-5 shrink-0 items-center text-muted-foreground"
          initial={false}
          animate={{ rotate: open ? 90 : 0 }}
          transition={SIDEBAR_LABEL_TRANSITION}
        >
          <ChevronRightIcon className="size-4" />
        </m.span>
      </button>
      <DisclosureBody bodyId={bodyId} show={open}>
        <div className="-mx-2 pb-3">
          {recommended === null && reason !== "" && (
            <p className="mb-2 px-2 text-xs/5 text-pretty wrap-anywhere text-muted-foreground">
              {reason}
            </p>
          )}
          {listed && (
            <RadioGroup
              value={choice.choice === null ? "" : `${choice.choice}`}
              onValueChange={(value) =>
                onChoose({
                  ...choice,
                  choice: isOwn(value) ? OWN : Number(value),
                })
              }
              aria-labelledby={questionId}
            >
              {options.map((option, index) => (
                <Choice
                  key={`${index}-${option}`}
                  value={`${index}`}
                  label={option}
                  reason={index + 1 === recommended ? reason : undefined}
                />
              ))}
              <Choice value={OWN} label={QUESTION_TEXTS.own} />
            </RadioGroup>
          )}
          {choice.choice === OWN && (
            <div className={listed ? "mt-1 pr-2 pl-8.5" : "px-2"}>
              <Textarea
                aria-labelledby={questionId}
                value={choice.own}
                maxLength={GATE_ANSWER_MAX_LENGTH}
                onChange={(event) =>
                  onChoose({ ...choice, own: event.target.value })
                }
                className="min-h-16"
              />
            </div>
          )}
        </div>
      </DisclosureBody>
    </li>
  );
}

/**
 * 人が決めること。エージェントが作った問いを、今の答えと一緒に並べる。設計の確認と、入力待ちのカードが使う。
 *
 * 勧める選択肢を、初めから選んでおくかは、`choices` を持つ側が決める。設計の確認は選んでおき、入力待ちのカードは印だけを見せる。
 * 問い、選択肢、理由は、エージェントが書いた文なので、書かれたとおりの文字で出す。
 *
 * @param props `questions` は問い。`choices` は、同じ順の選び(`useQuestionAnswers`)。`onChoose` は、問いの位置と選びを受け取る。
 */
export function QuestionList({
  questions,
  choices,
  onChoose,
}: {
  questions: readonly Question[];
  choices: readonly AnswerChoice[];
  onChoose: (index: number, choice: AnswerChoice) => void;
}) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId}>
      <h3 id={headingId} className="text-sm font-medium">
        {QUESTION_TEXTS.heading}
      </h3>
      <ul className="mt-2.5 divide-y rounded-xl border bg-card">
        {questions.map((asked, index) => {
          const choice = choices[index];
          return choice === undefined ? null : (
            <Question
              key={`${index}-${asked.text}`}
              asked={asked}
              choice={choice}
              onChoose={(next) => onChoose(index, next)}
            />
          );
        })}
      </ul>
    </section>
  );
}
