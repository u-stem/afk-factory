import { ChevronRightIcon, CircleHelpIcon } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { useId, useState } from "react";

import { DisclosureBody } from "@/client/components/disclosure";
import { RadioGroup, RadioGroupItem } from "@/client/components/ui/radio-group";
import { Textarea } from "@/client/components/ui/textarea";
import { WrappedText } from "@/client/components/wrapped-text";
import { OverviewHeading } from "@/client/features/work-items/components/overview-heading";
import {
  type AnswerChoice,
  answerTextOf,
  type Question,
  questionsInPlay,
  restingQuestions,
} from "@/client/features/work-items/lib/question-answers";
import { HEIGHT_REVEAL, SIDEBAR_LABEL_TRANSITION } from "@/client/lib/motion";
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

// 選択肢の1つ。勧める選択肢には、その理由を添える。`needsRedo` は、今の設計ではできない選択肢か。
function Choice({
  value,
  label,
  reason,
  needsRedo = false,
}: {
  value: string;
  label: string;
  reason?: string | undefined;
  needsRedo?: boolean;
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
        {needsRedo && (
          <span className="mt-0.5 block text-xs/5 text-muted-foreground">
            {QUESTION_TEXTS.needsRedo}
          </span>
        )}
      </span>
    </RadioGroupItem>
  );
}

/**
 * 問いの行の見せ方。
 *
 * - `plain`: 入力待ちのカード
 * - `leading`: 設計の確認の、初めの問い。開かずに決められるよう、勧める理由も出す
 * - `resting`: 設計の確認の、変えなければ設計のとおりに進む問い。見渡せるよう、1行に詰める
 */
const LOOKS = {
  plain: {
    row: "py-3",
    layout: "",
    question: "font-medium",
    answer: "mt-1 text-muted-foreground",
    unanswered: "mt-1 text-primary-text",
  },
  leading: {
    row: "py-3",
    layout: "",
    question: "font-medium",
    answer: "mt-1",
    unanswered: "mt-1 text-tone-person",
  },
  resting: {
    row: "py-2",
    layout:
      "md:grid md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] md:items-baseline md:gap-4",
    question: "",
    answer: "mt-1 text-muted-foreground md:mt-0",
    unanswered: "mt-1 text-tone-person md:mt-0",
  },
} as const;

type Look = keyof typeof LOOKS;

// 閉じた行の、答えの横の印。勧めのままなら「おすすめ」を添える。後ろに詰めた並びでは、逆に、替えた答えにだけ印を添える。すべての行に同じ印が並ばないようにするため。
function AnswerMark({ kept, look }: { kept: boolean; look: Look }) {
  if (look !== "resting") return kept && <RecommendedMark />;
  return (
    !kept && (
      <span className="ml-2 text-xs text-tone-person">
        {QUESTION_TEXTS.changed}
      </span>
    )
  );
}

// 閉じた行に出す、問いと今の答え。答えの横の印は、開くと選択肢の横で分かるので、閉じている間だけ出す。
function QuestionSummary({
  id,
  asked: { text, recommended, reason },
  answer,
  chosen,
  open,
  look,
}: {
  id: string;
  asked: Question;
  answer: string;
  chosen: number | undefined;
  open: boolean;
  look: Look;
}) {
  const styles = LOOKS[look];
  return (
    <span className={cn("min-w-0 flex-1", styles.layout)}>
      <span
        id={id}
        className={cn("block text-sm/5 text-pretty", styles.question)}
      >
        <WrappedText text={text} />
      </span>
      <span
        className={cn(
          "flex items-center gap-1.5 text-note",
          answer === "" ? styles.unanswered : styles.answer,
        )}
      >
        {answer === "" && (
          <CircleHelpIcon aria-hidden="true" className="size-3.5" />
        )}
        <span className="min-w-0 wrap-anywhere">
          {answer === "" ? QUESTION_TEXTS.unanswered : answer}
          {!open && answer !== "" && (
            <AnswerMark kept={recommended === chosen} look={look} />
          )}
        </span>
      </span>
      {look === "leading" && !open && reason !== "" && (
        <span className="mt-1 block text-xs/5 text-pretty text-muted-foreground">
          <WrappedText text={reason} />
        </span>
      )}
    </span>
  );
}

// 問いの1件。閉じた行に、問いと今の答えを出す。押すと、選択肢と、自分で書く欄を開く。
// 答えのない問いは、初めから開いておく。
function Question({
  asked,
  choice,
  onChoose,
  look,
}: {
  asked: Question;
  choice: AnswerChoice;
  onChoose: (choice: AnswerChoice) => void;
  look: Look;
}) {
  const { options, recommended, reason, redoOptions = [] } = asked;
  const answer = answerTextOf(asked, choice);
  // 選んでいる選択肢の番号。1から数える。
  const chosen =
    typeof choice.choice === "number" ? choice.choice + 1 : undefined;
  const [open, setOpen] = useState(answer === "");
  const bodyId = useId();
  const questionId = useId();
  const listed = options.length > 0;
  return (
    // 前の問いの答えで、要らなくなるか要るようになった問いは、高さごと出入りする。
    <m.li
      className="overflow-clip [overflow-clip-margin:4px]"
      initial={{ height: 0, opacity: 0 }}
      animate={{ height: "auto", opacity: 1 }}
      exit={{ height: 0, opacity: 0 }}
      transition={HEIGHT_REVEAL}
    >
      <div className="px-4">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => setOpen(!open)}
          className={cn(
            "-mx-2 flex w-[calc(100%+1rem)] items-start gap-3 rounded-md px-2 text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset",
            LOOKS[look].row,
          )}
        >
          <QuestionSummary
            id={questionId}
            asked={asked}
            answer={answer}
            chosen={chosen}
            open={open}
            look={look}
          />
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
                    needsRedo={redoOptions.includes(index + 1)}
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
      </div>
    </m.li>
  );
}

type ListProps = {
  questions: readonly Question[];
  choices: readonly AnswerChoice[];
  onChoose: (index: number, choice: AnswerChoice) => void;
};

// 問いの並び。`shows` が真の位置の問いだけを出す。位置は、もとの並びのまま使う。
function Rows({
  questions,
  choices,
  onChoose,
  shows,
  look,
}: ListProps & {
  shows: (index: number) => boolean;
  look: Look;
}) {
  return (
    <ul className="divide-y rounded-xl border bg-card">
      <AnimatePresence initial={false}>
        {questions.map((asked, index) => {
          const choice = choices[index];
          return choice === undefined || !shows(index) ? null : (
            <Question
              key={`${index}-${asked.text}`}
              asked={asked}
              choice={choice}
              onChoose={(next) => onChoose(index, next)}
              look={look}
            />
          );
        })}
      </AnimatePresence>
    </ul>
  );
}

/**
 * 人が決めること。エージェントが作った問いを、今の答えと一緒に並べる。設計の確認と、入力待ちのカードが使う。
 *
 * 勧める選択肢を、初めから選んでおくかは、`choices` を持つ側が決める。設計の確認は選んでおき、入力待ちのカードは印だけを見せる。
 * 今の選びでは答える意味のない問いは、出さない(`questionsInPlay`)。
 * 設計の確認では、変えなければ設計のとおりに進む問い(`restingQuestions`)を、後ろに1行ずつまとめる。
 * 問い、選択肢、理由は、エージェントが書いた文なので、書かれたとおりの文字で出す。
 *
 * @param props `questions` は問い。`choices` は、同じ順の選び(`useQuestionAnswers`)。`onChoose` は、問いの位置と選びを受け取る。`atGate` は、設計の確認の並びか。
 */
export function QuestionList({
  atGate = false,
  ...list
}: ListProps & { atGate?: boolean }) {
  const { questions, choices } = list;
  const headingId = useId();
  const inPlay = questionsInPlay(questions, choices);
  if (!atGate) {
    return (
      <section aria-labelledby={headingId} className="space-y-2.5">
        <h3 id={headingId} className="text-sm font-medium">
          {QUESTION_TEXTS.heading}
        </h3>
        <Rows
          {...list}
          shows={(index) => inPlay[index] === true}
          look="plain"
        />
      </section>
    );
  }
  const rests = restingQuestions(questions);
  const leading = inPlay.map((shown, index) => shown && !rests[index]);
  const resting = inPlay.filter((shown, index) => shown && rests[index]).length;
  return (
    <section aria-labelledby={headingId} className="space-y-2.5">
      <OverviewHeading id={headingId} yours>
        {QUESTION_TEXTS.yours}
      </OverviewHeading>
      {leading.includes(true) && (
        <Rows
          {...list}
          shows={(index) => leading[index] === true}
          look="leading"
        />
      )}
      {resting > 0 && (
        <div className="space-y-1.5 pt-1">
          <p className="text-xs text-muted-foreground">
            {QUESTION_TEXTS.resting(resting, leading.includes(true))}
          </p>
          <Rows
            {...list}
            shows={(index) => inPlay[index] === true && rests[index] === true}
            look="resting"
          />
        </div>
      )}
    </section>
  );
}
