import { m, useIsPresent } from "motion/react";
import { useId, useState } from "react";

import { PendingLabel } from "@/client/components/pending-label";
import { Button } from "@/client/components/ui/button";
import { WrappedText } from "@/client/components/wrapped-text";
import {
  DecisionActions,
  DecisionBar,
} from "@/client/features/work-items/components/decision-bar";
import { DesignMockup } from "@/client/features/work-items/components/design-mockup-view";
import { GateDocumentContent } from "@/client/features/work-items/components/gate-document-view";
import { QuestionList } from "@/client/features/work-items/components/question-list";
import { useDesignDisclosure } from "@/client/features/work-items/hooks/use-design-disclosure";
import { useGateApproval } from "@/client/features/work-items/hooks/use-gate-approval";
import { useQuestionAnswers } from "@/client/features/work-items/hooks/use-question-answers";
import {
  approvalEffectOf,
  type MockupDisplay,
  mockupRedoTargetOf,
  type MockupState,
  mockupStateOf,
} from "@/client/features/work-items/lib/gate-review";
import { gateAnswersDraftKey } from "@/client/features/work-items/lib/question-answers";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { MOTION_BUTTON_TRANSITION, tapMotion } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";
import { MOCKUP_HOLD_TEXTS } from "@/shared/design-mockup-text";
import {
  approveLabelOf,
  COMBINED_GATE_TEXTS,
  type DesignView,
  GATE_DOCUMENT_TEXTS,
  QUESTION_TEXTS,
  REDO_FROM_REQUIREMENTS_TEXTS,
} from "@/shared/gate-document-text";
import type {
  Gate,
  GateContent,
  UnapprovedRequirements,
} from "@/shared/gate-review";
import {
  MOCKUP_REDO_TEXTS,
  mockupRevisionNoticeOf,
  type MockupRevisionView,
} from "@/shared/mockup-revision-text";
import {
  answersOutsideDesign,
  answersToSend,
  choiceBeyondDesign,
  type SaidAnswer,
  unansweredOf,
} from "@/shared/question-answers";

type GateQuestion = NonNullable<DesignView["overview"]>["questions"][number];

// 問いのないときの並び。描くたびに作り直さない。
const NONE: readonly GateQuestion[] = [];

// 確認を待つ文書の、要点の問い。
const questionsOf = (gate: GateContent): readonly GateQuestion[] =>
  (gate.document === "design" && gate.content.overview?.questions) || NONE;

// 要点のある設計か。一緒に承認する要件の全文も、要点の下に畳む。
const isOverviewed = (gate: GateContent): boolean =>
  gate.document === "design" && gate.content.overview !== null;

// 全文を見せた後に要点が届いても、開き直すまでは全文のままにする。読んでいる文が、下へ動いて畳まれないようにするため(`ItemDescription` と同じ)。
// 設計が替わったら、新しい設計の要点を出す。
function useSteadyGate<T extends GateContent>(gate: T, version: string): T {
  const [readInFull, setReadInFull] = useState<string>();
  if (gate.document !== "design") return gate;
  if (gate.content.overview === null) {
    if (readInFull !== version) setReadInFull(version);
    return gate;
  }
  return readInFull === version
    ? { ...gate, content: { ...gate.content, overview: null } }
    : gate;
}

/** 文書のやり直しのダイアログを開く関数。注文と一緒に伝える答えを受け取る。 */
export type OpensRedo = (answers: readonly SaidAnswer[]) => void;

type RedoHandlers = {
  onRedo: OpensRedo;
  onRedoMockup: () => void;
  onRedoFromRequirements: OpensRedo | undefined;
};

// 承認の隣に並べる、文書とモックアップを直させる操作。頼めないものは出さない。
// `leads` は、文書のやり直しが、人が次にすることか。塗りのボタンにする。
function RedoActions({
  gate,
  approving,
  leads,
  onRedo,
  onRedoMockup,
  onRedoFromRequirements,
}: {
  onRedo: () => void;
  onRedoMockup: () => void;
  onRedoFromRequirements: (() => void) | undefined;
  gate: Gate<{ readonly id: string }>;
  approving: boolean;
  leads: boolean;
}) {
  const reduceMotion = usePrefersReducedMotion();
  return (
    <>
      {gate.content.redoable && (
        <Button
          asChild
          variant={leads ? "default" : "outline"}
          className={cn("relative", MOTION_BUTTON_TRANSITION)}
        >
          <m.button
            type="button"
            // 承認を送っている間は、やり直しを開かない。承認の結果で節が消えるため。
            aria-disabled={approving || undefined}
            onClick={() => {
              if (!approving) onRedo();
            }}
            {...tapMotion(reduceMotion)}
          >
            {GATE_DOCUMENT_TEXTS[gate.document].redoLabel}
          </m.button>
        </Button>
      )}
      {mockupRedoTargetOf(gate) !== undefined && (
        <Button
          asChild
          variant="outline"
          className={cn("relative", MOTION_BUTTON_TRANSITION)}
        >
          <m.button
            type="button"
            aria-disabled={approving || undefined}
            onClick={() => {
              if (!approving) onRedoMockup();
            }}
            {...tapMotion(reduceMotion)}
          >
            {MOCKUP_REDO_TEXTS.label}
          </m.button>
        </Button>
      )}
      {onRedoFromRequirements !== undefined && (
        <Button
          asChild
          variant="ghost"
          className={cn(
            "relative text-muted-foreground",
            MOTION_BUTTON_TRANSITION,
          )}
        >
          <m.button
            type="button"
            aria-disabled={approving || undefined}
            onClick={() => {
              if (!approving) onRedoFromRequirements();
            }}
            {...tapMotion(reduceMotion)}
          >
            {REDO_FROM_REQUIREMENTS_TEXTS.label}
          </m.button>
        </Button>
      )}
    </>
  );
}

// 見本が枠に出ていないので、承認できない理由。出た後も、行の場所と読み上げの領域を残す。
// 場所を残すのは、承認のボタンの位置を動かさないため。領域を残すのは、途中で入った文が読み上げられるようにするため。
function MockupHold({ id, state }: { id: string; state: MockupState }) {
  return (
    <div className="mb-3 grid text-sm text-pretty text-muted-foreground *:[grid-area:1/1]">
      <p aria-hidden="true" className="invisible">
        <WrappedText text={MOCKUP_HOLD_TEXTS.loading} />
      </p>
      <p role="status" id={id}>
        {state !== "shown" && <WrappedText text={MOCKUP_HOLD_TEXTS[state]} />}
      </p>
    </div>
  );
}

// 節の最後の、押す前に読む文と、承認と、文書とモックアップを直させる操作。
// 今の設計ではできない答え(`beyond`)を選んだら、人が次にすることは、やり直しになるので、塗りのボタンを替える。
// 見本を待つ確認(`mockupState` がある)では、見本が枠に出るまで、承認だけを止める。押したことは覚えない。
// 見ていない見本を承認させないため。フォーカスを失わないよう、`disabled` は使わない。
function GateDecision({
  gate,
  approval,
  beyond,
  effect,
  mockupState,
  ...redo
}: Omit<Parameters<typeof RedoActions>[0], "approving" | "leads"> & {
  approval: ReturnType<typeof useGateApproval>;
  beyond: string | undefined;
  effect: string | undefined;
  mockupState: MockupState | undefined;
}) {
  const reduceMotion = usePrefersReducedMotion();
  const holdId = useId();
  const held = mockupState !== undefined && mockupState !== "shown";
  const redoLeads = beyond !== undefined && gate.content.redoable;
  return (
    <DecisionBar>
      {beyond !== undefined && (
        <p className="mb-3 text-sm text-pretty">
          {QUESTION_TEXTS.beyondDesign(beyond, gate.content.redoable)}
        </p>
      )}
      {effect !== undefined && (
        <p className="mb-3 text-sm text-pretty text-muted-foreground">
          {effect}
        </p>
      )}
      {mockupState !== undefined && (
        <MockupHold id={holdId} state={mockupState} />
      )}
      <DecisionActions>
        <Button
          asChild
          variant={redoLeads ? "outline" : "default"}
          className={cn(
            "relative aria-disabled:cursor-not-allowed aria-disabled:opacity-50",
            redoLeads
              ? "aria-disabled:hover:bg-background dark:aria-disabled:hover:bg-input/30"
              : "aria-disabled:hover:bg-primary",
            MOTION_BUTTON_TRANSITION,
          )}
        >
          <m.button
            type="button"
            onClick={held ? undefined : approval.approve}
            aria-disabled={held || undefined}
            aria-describedby={held ? holdId : undefined}
            aria-busy={approval.approving || undefined}
            {...tapMotion(reduceMotion || held)}
          >
            <PendingLabel pending={approval.pending} pendingText="承認中">
              {approveLabelOf(gate)}
            </PendingLabel>
          </m.button>
        </Button>
        <RedoActions
          gate={gate}
          approving={approval.approving}
          leads={redoLeads}
          {...redo}
        />
      </DecisionActions>
    </DecisionBar>
  );
}

/**
 * 状況のタブの「要件の確認」「設計の確認」の節。要件か設計の門で止めた実行の文書を、開いて出し、最後に「この要件で進める」「この設計で進める」を置く。
 * サブタスクに分ける案のある設計は、承認のボタンを「分けて進める」にする(`approveLabelOf`)。押すと、サブタスクを足して、タスクはサブタスクの完了を待つ。
 *
 * 知らせの帯の下、回の並びの上に置く。知らせの帯には操作を置かない(docs/ui/detail.md の「知らせの帯」)。
 * 承認のボタンは、文書を読んでから押す順にするため、節の最後に置く。節を読んでいる間は、窓の下端に留める(`DecisionBar`)。
 * 送るのは、画面が見せている文書の指紋である。
 * 押すと、承認して再開を求める。節は、読み直しで消え、回の「要件」「設計」の行に、承認した時刻が出る。
 * 要点の問いには、人がここで答え、答えは承認と一緒に送る(`QuestionList`)。答えない問いがあっても承認できる。
 * 今の設計ではできない答えを選ぶと、塗りのボタンが、承認から「設計をやり直す」に替わる。位置は替えない。
 * 問いに入っていない、決まっていない点があるときは、ボタンの上に、承認が文書の勧めを受け入れることになる1行を添える(`approvalEffectOf`)。
 * 直してほしい点があるときは、承認の隣の「要件をやり直す」「設計をやり直す」で、注文を添えて、文書を書き直させる(`GateRedoDialog`)。今の設計に入っていない答えは、注文と一緒に伝える。
 * このボタンは、やり直しの上限に達していれば(`content.redoable` が偽)、出さない。ボタンは、承認が主で、やり直しは副である。上の、今の設計ではできない答えを選んだときだけ、逆にする。
 * 画面のモックアップがある設計の確認には、設計の文を変えずに見本だけを直させる「モックアップを直す」を添える(`MockupRedoDialog`)。
 * このボタンは、頼めないとき(`mockupRedoTargetOf` が undefined)は、出さない。
 * 描けた見本がある設計の確認では、今の版の見本が枠に出るまで承認できない(`mockupStateOf`)。やり直しの操作は、その間も使える。
 * 直しを終えて戻ったときに、見本が替わっていなければ、見本の枠の下に、その理由を出す(`mockupRevisionNoticeOf`)。
 * 設計の確認には、要件が間違っていたときのために、いちばん控えめな「要件からやり直す」を添える。要件と設計を、続けて書き直させる。
 * このボタンは、頼めないとき(`onRedoFromRequirements` が undefined)は、出さない。
 * 要点のある設計の確認は、要点と判断に要る節を先に出し、全文を畳む(`GateDocumentContent`)。
 * 承認のない要件がある設計の確認(要件と設計の門をまとめた流れ)は、要件と設計を、この順に開いて出し、文書の名前を小見出しにする。
 * 承認のボタンは1つで、両方を承認する。
 * 文書を退けるときは、タスクを中止する。
 * 出ていく間は、触れなくする(`inert`)。押したボタンが消える前に、フォーカスが行き場を失ったと分かるようにするため。
 *
 * @param props `itemId` はタスクの ID。`gate` は、止めた実行と、その文書(`gateOf`)。`requirements` は、設計と一緒に承認する要件(`unapprovedRequirementsOf`)で、なければ undefined。`judgedHardToUndo` は、着手の前の判断が戻しにくい変更としたか。`acceptanceCriteria` は、設計が前提にした要件の受け入れ条件(`criteriaOfDesign`)。`onRedo` は、「要件をやり直す」「設計をやり直す」を押したときに、ダイアログを開く関数。`onRedoMockup` は、「モックアップを直す」を押したときに、ダイアログを開く関数。`onRedoFromRequirements` は、「要件からやり直す」を押したときに、ダイアログを開く関数。undefined のときは、その操作を出さない。
 */
export function GateReviewSection({
  itemId,
  gate: latest,
  requirements,
  judgedHardToUndo,
  acceptanceCriteria,
  onRedo,
  onRedoMockup,
  onRedoFromRequirements,
}: RedoHandlers & {
  itemId: string;
  gate: Gate<{
    readonly id: string;
    readonly mockupRevisions: readonly MockupRevisionView[];
  }>;
  requirements: UnapprovedRequirements | undefined;
  judgedHardToUndo: boolean;
  acceptanceCriteria: readonly string[];
}) {
  const headingId = useId();
  const present = useIsPresent();
  const version = `${latest.run.id} ${latest.content.digest}`;
  const gate = useSteadyGate(latest, version);
  const texts = GATE_DOCUMENT_TEXTS[gate.document];
  const questions = questionsOf(gate);
  const { choices, choose, discard } = useQuestionAnswers({
    key: gateAnswersDraftKey(itemId),
    scope: gate.run.id,
    version,
    questions,
  });
  const disclosure = useDesignDisclosure();
  const [display, setDisplay] = useState<MockupDisplay>();
  const overviewed = isOverviewed(gate);
  const titled =
    gate.document === "design" && requirements === undefined && !overviewed;
  const headed = requirements !== undefined && !overviewed;
  const approval = useGateApproval(
    itemId,
    gate.run.id,
    gate.document,
    gate.content.digest,
    present,
    {
      requirementsDigest: requirements?.content.digest,
      answers: answersToSend(questions, choices),
    },
    discard,
  );
  return (
    // 回の並びとの間(pb-9)は、高さが動く箱の中に持たせる。知らせの帯と同じ。
    <section
      aria-labelledby={headingId}
      aria-hidden={present ? undefined : true}
      inert={!present}
      className="pb-9"
    >
      {/* 要件と設計を続けて出すときは、すぐ下の「要件」「設計」が見出しになるので、読み上げにだけ残す。要点を出すときと、要件だけを確かめるときは、上の知らせの帯が同じことを言うので、同じ。 */}
      <h2 id={headingId} className={titled ? "text-sm font-medium" : "sr-only"}>
        {requirements === undefined
          ? texts.heading
          : COMBINED_GATE_TEXTS.heading}
      </h2>
      {headed && (
        <div>
          <h3 className="text-sm font-medium">
            {GATE_DOCUMENT_TEXTS.requirements.label}
          </h3>
          <GateDocumentContent
            document="requirements"
            content={requirements.content}
            acceptanceCriteria={acceptanceCriteria}
            disclosure={disclosure}
          />
        </div>
      )}
      <div className={cn(titled && "mt-2", headed && "mt-2 border-t pt-3")}>
        {headed && <h3 className="text-sm font-medium">{texts.label}</h3>}
        <GateDocumentContent
          {...gate}
          atGate
          requirements={requirements?.content}
          questions={
            questions.length === 0 ? undefined : (
              <QuestionList
                // 設計が替わったら、行の開閉も、新しい問いの初めの形に戻す。
                key={version}
                questions={questions}
                choices={choices}
                onChoose={choose}
                atGate
              />
            )
          }
          mockup={
            <DesignMockup
              gate={gate}
              itemId={itemId}
              runId={gate.run.id}
              notice={mockupRevisionNoticeOf(
                gate.run.mockupRevisions,
                gate.content.redoable,
              )}
              onDisplay={setDisplay}
            />
          }
          acceptanceCriteria={acceptanceCriteria}
          disclosure={disclosure}
        />
      </div>
      <GateDecision
        gate={gate}
        approval={approval}
        mockupState={mockupStateOf(gate, display)}
        beyond={choiceBeyondDesign(questions, choices)}
        effect={approvalEffectOf(gate, requirements, judgedHardToUndo, {
          questions,
          unanswered: unansweredOf(questions, choices),
        })}
        onRedo={() => onRedo(answersOutsideDesign(questions, choices))}
        onRedoMockup={onRedoMockup}
        onRedoFromRequirements={
          onRedoFromRequirements &&
          (() =>
            onRedoFromRequirements(answersOutsideDesign(questions, choices)))
        }
      />
    </section>
  );
}
