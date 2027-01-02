import {
  assistantQuestionPrompt,
  assistantSystemPrompt,
} from "@/server/application/assistant-prompts";
import { ciDiagnosisPrompt } from "@/server/application/ci-repair-prompts";
import { inputBriefPrompt } from "@/server/application/input-brief-prompts";
import { itemOverviewPrompt } from "@/server/application/item-overview-prompts";
import {
  mockupPlan,
  previousMockupLines,
} from "@/server/application/mockup-prompts";
import type { ReviewReply } from "@/server/application/ports/pull-request-review-store";
import type { ReviewBasis } from "@/server/application/review-basis-prompt";
import {
  type FailedCheckLog,
  hasFailedCheck,
  type ReviewCi,
} from "@/server/application/review-ci";
import {
  CLAIM_BODY_MAX,
  CLAIM_COMMANDS_MAX,
  CLAIM_FILES_MAX,
  claimJudgePrompt,
} from "@/server/application/run-work-item-claim-prompts";
import { conditionsPrompt } from "@/server/application/run-work-item-conditions-prompts";
import {
  coordinationPrompt,
  coordinationReportPrompt,
} from "@/server/application/run-work-item-coordination-prompts";
import {
  designPlan,
  designPrompt,
  designRefusalText,
  designReportPrompt,
} from "@/server/application/run-work-item-design-prompts";
import {
  findingAnswersPrompt,
  fixFindingsPrompt,
} from "@/server/application/run-work-item-fix-findings-prompts";
import type { PlannedDocument } from "@/server/application/run-work-item-gate-prompts";
import { runImagesPrompt } from "@/server/application/run-work-item-image-prompts";
import {
  INVESTIGATION_CONTINUE_PROMPT,
  investigationPrompt,
  reportPrompt,
} from "@/server/application/run-work-item-investigation-prompts";
import {
  mockupPrompt,
  mockupReportPrompt,
  mockupRevisionPrompt,
} from "@/server/application/run-work-item-mockup-prompts";
import { overviewPrompt } from "@/server/application/run-work-item-overview-prompts";
import {
  parentPlan,
  UNREADABLE_PARENT_PLAN,
} from "@/server/application/run-work-item-parent-prompts";
import {
  preReviewPrompt,
  preReviewReportPrompt,
} from "@/server/application/run-work-item-pre-review-prompts";
import {
  CONFLICT_LIST_MAX,
  type ConflictResolution,
  continuationPrompt,
  CONTINUE_PROMPT,
  type EntryDecline,
  entryRepliesPrompt,
  type FixProblem,
  fixPrompt,
  implementPrompt,
  MAX_CHANGED_TESTS_IN_PROMPT,
  MAX_COMMIT_SUBJECTS_IN_PROMPT,
  MAX_FILES_SINCE_BODY_IN_PROMPT,
  type PrBodyAsk,
  prBodyPrompt,
  type PrTemplate,
  prTextPrompt,
  revisionPrompt,
  withFailedPreparation,
} from "@/server/application/run-work-item-prompts";
import {
  type AnswerRefusal,
  objectionAnswersPrompt,
  objectionsDocument,
  objectionsPrompt,
  refutationPrompt,
  refutationReportPrompt,
} from "@/server/application/run-work-item-refutation-prompts";
import {
  requirementsForDesign,
  requirementsPlan,
  requirementsPrompt,
  requirementsReportPrompt,
} from "@/server/application/run-work-item-requirements-prompts";
import {
  CHANGED_FILES_MAX,
  HUMAN_REQUEST_BODY_MAX,
  HUMAN_REQUESTS_MAX,
  ORIGIN_DESCRIPTION_MAX,
  rereviewPrompt,
  REVIEW_CONTINUE_PROMPT,
  REVIEW_EXECUTE_CONTINUE_PROMPT,
  reviewExecutePrompt,
  reviewPrompt,
  reviewReportPrompt,
  triagePrompt,
} from "@/server/application/run-work-item-review-prompts";
import {
  lookAtScreensPrompt,
  unseenScreensPrompt,
} from "@/server/application/run-work-item-screen-look-prompts";
import {
  setupPrompt,
  setupPrTextPrompt,
} from "@/server/application/run-work-item-setup-prompts";
import type { CombinedChanges } from "@/server/application/run-work-item-siblings";
import { NO_MEASURE } from "@/server/application/split-parent-records";
import { patternRoutingPrompt } from "@/server/application/work-item-pattern-routing-prompts";
import { readinessPrompt } from "@/server/application/work-item-readiness-prompts";
import {
  CHANGE_REQUEST_ENTRY_KINDS,
  type ChangeRequestEntry,
  DIFF_HUNK_PROMPT_MAX_LENGTH,
  ENTRY_BODY_PROMPT_MAX_LENGTH,
  isCiEntryKind,
  isFindingEntryKind,
  isGithubEntryKind,
} from "@/server/domain/change-request";
import type { CiDeclineReason } from "@/server/domain/ci-repair";
import {
  DEPENDENCY_FACTS_MAX_CHARS,
  type DependencyUpdateCheck,
} from "@/server/domain/dependency-update-facts";
import type {
  Design,
  DesignProblem,
  ExceededDesignLimit,
} from "@/server/domain/design";
import { TURN_TIMINGS } from "@/server/domain/design-decision";
import type { DecidedObjection } from "@/server/domain/design-refutation";
import { DESIGN_SECTION_KINDS } from "@/server/domain/design-sections";
import type { FindingDeclineReason } from "@/server/domain/finding-fix-eligibility";
import type { InputRequestFacts } from "@/server/domain/input-request";
import type { Survivors } from "@/server/domain/mutation-test";
import type { NameUses } from "@/server/domain/name-uses";
import type { OriginRequest } from "@/server/domain/origin-request";
import type { NumberedFinding } from "@/server/domain/pre-pr-review-fix";
import {
  FINDING_LABELS,
  type ReviewFinding,
  type ReviewReport,
} from "@/server/domain/pull-request-review";
import type { ExceededLimit, Requirements } from "@/server/domain/requirements";
import {
  REVIEW_ASPECTS,
  type ReviewAspect,
} from "@/server/domain/review-aspect";
import { FAILURE_KINDS } from "@/server/domain/run";
import { designMethodsIn, METHOD_NAMES } from "@/server/domain/stage-methods";
import { WORK_ITEM_KINDS } from "@/server/domain/work-item";
import { FACTORY_STAGE } from "@/server/infrastructure/agent/extension-files";

import { longestOf, sampleNonce } from "./measure";
import { longerThan, type Sample, times } from "./sample";

// 同梱の手法のファイル。差し替えがない実行と同じものを渡す。
const METHODS = FACTORY_STAGE.methods ?? [];

/** 見本から、条件の組み合わせごとの頼みの文を作る関数。最も長いものが、対象の長さになる。 */
export type PromptSamples = (sample: Sample) => Iterable<string>;

// 実行のフォルダに書いた、画面のモックアップの場所。
const MOCKUP = "/runs/run-1/mockup.html";
// 実行のフォルダに写した、撮った画面の画像。
const SCREENS = {
  images: [
    {
      path: "/runs/run-1/images/screens/1-wide.png",
      name: "一覧",
      width: "wide",
    },
  ],
} as const;

const BOTH = [false, true] as const;
const ANSWER_FORMS = ["structured", "text"] as const;
const REVIEW_MODES = ["read_only", "executing"] as const;
// 方式と、PR が許す方式の、ありうる組。
const REVIEW_MODE_PAIRS = [
  { mode: "read_only", allowedMode: "read_only" },
  { mode: "read_only", allowedMode: "executing" },
  { mode: "executing", allowedMode: "executing" },
] as const;

// 型の値をすべて並べた表から、値の並びを作る。値が増えると、表に足すまで型検査が通らない。
function allOf<T extends string>(table: { readonly [K in T]: K }): T[] {
  return Object.values<T>(table);
}

const DECLINE_REASONS = allOf<FindingDeclineReason>({
  finding_fix_off: "finding_fix_off",
  review_off: "review_off",
  label_unverified: "label_unverified",
  head_moved: "head_moved",
  approved: "approved",
  auto_merge: "auto_merge",
});

const CI_DECLINE_REASONS = allOf<CiDeclineReason>({
  auto_run_off: "auto_run_off",
  head_moved: "head_moved",
  approved: "approved",
  auto_merge: "auto_merge",
  log_unreadable: "log_unreadable",
  base_not_merged: "base_not_merged",
});

const DESIGN_PROBLEMS = allOf<DesignProblem>({
  no_impact: "no_impact",
  blank_section: "blank_section",
  repeated_section: "repeated_section",
  missing_section: "missing_section",
  no_reason: "no_reason",
  not_splittable: "not_splittable",
  single_child: "single_child",
  blank_child: "blank_child",
  out_of_range: "out_of_range",
  overlap: "overlap",
  gap: "gap",
  order: "order",
  forward_dependency: "forward_dependency",
  foreign_section: "foreign_section",
  unassigned_section: "unassigned_section",
  no_decision: "no_decision",
});

const itemOf = ({ word, body }: Sample) => ({ title: word, description: body });

const noneOrOne = (value: string): readonly (readonly string[])[] => [
  [],
  [value],
];

// 要件。空の欄と、承認と、人の注文の、すべての組み合わせ。
function requirementsOf({ word, body }: Sample) {
  return noneOrOne(word).flatMap((constraints) =>
    noneOrOne(word).flatMap((outOfScope) =>
      noneOrOne(word).flatMap((openQuestions) =>
        approvedNotesOf(body).flatMap((notes) =>
          BOTH.map((approved) => ({
            summary: word,
            acceptanceCriteria: [word],
            constraints,
            outOfScope,
            openQuestions,
            notes,
            approved,
          })),
        ),
      ),
    ),
  );
}

// 設計の、影響の範囲と節と、承認の判断に使うこと。欄のない設計と、すべて書いてある設計。
const detailsOf = ({ word, body }: Pick<Sample, "word" | "body">) => [
  {},
  {
    details: {
      impact: body,
      sections: DESIGN_SECTION_KINDS.map((kind) => ({ kind, text: word })),
    },
    decision: {
      irreversible: [word],
      personSteps: TURN_TIMINGS.map((at) => ({ at, text: word })),
      notDoing: [word],
      alternatives: [{ option: word, reason: word }],
    },
  },
];

// 設計。空の欄と、影響の範囲と節と、承認と、人の注文の、すべての組み合わせ。
function designsOf({ word, body }: Sample) {
  return noneOrOne(word).flatMap((files) =>
    noneOrOne(word).flatMap((openQuestions) =>
      approvedNotesOf(body).flatMap((notes) =>
        detailsOf({ word, body }).flatMap((details) =>
          BOTH.map((approved) => ({
            summary: word,
            approach: body,
            files,
            openQuestions,
            notes,
            approved,
            ...details,
          })),
        ),
      ),
    ),
  );
}

// 実装の頼みに渡す文書の、すべての組み合わせ。どちらも通らない実行、片方だけの実行、両方の実行と、分けたサブタスクの実行がある。
function plansOf(sample: Sample): readonly (readonly PlannedDocument[])[] {
  const requirements = [
    [],
    ...requirementsOf(sample).map((one) => [requirementsPlan(one)]),
  ];
  const designs = [
    [],
    ...designsOf(sample).map((one) => [
      designPlan(one),
      ...mockupPlan(MOCKUP, true),
    ]),
  ];
  return [
    ...requirements.flatMap((first) =>
      designs.map((second) => [...first, ...second]),
    ),
    [UNREADABLE_PARENT_PLAN],
    // 分けたサブタスクの実行。自分の文書は持たず、親の要件と設計を持つ。
    ...requirementsOf(sample).flatMap((parent) =>
      designsOf(sample).flatMap((design) => {
        // すべての節が当てはまるサブタスクと、どの節も当てはまらないサブタスク。
        return [DESIGN_SECTION_KINDS, []].flatMap((sections) => {
          const [plan] = parentPlan(parent, design, { sections });
          return plan === undefined ? [] : [[plan]];
        });
      }),
    ),
  ];
}

// 最後に着いたサブタスクに渡す、ほかのサブタスクの変更。最後に着いたサブタスクでない実行と、影響の範囲と使用箇所があるときと、ないとき。
const combinedChangesOf = (sample: Sample): (CombinedChanges | null)[] => {
  const { word, number, body } = sample;
  const siblings: CombinedChanges["siblings"] = [
    {
      order: number,
      title: word,
      file: word,
      lines: number,
      hiddenCharacters: 1,
    },
    { order: number, title: word, missing: "unreadable" },
  ];
  return [
    null,
    ...nameUsesOf(sample).map((nameUses) => ({
      siblings,
      criteria: nameUses === null ? [] : [{ text: body, order: number }],
      impact: nameUses === null ? "" : body,
      nameUses,
    })),
  ];
};

// 注文は、人のものと、利用者が判断を任せたエージェントのもので、渡し方が違う。
// 注文が多いほうが長くなるので、人の注文だけの組み合わせと、混ざる組み合わせだけを測る。組み合わせを増やすと、測る時間が延びる。
const personNote = (note: string) => ({ note, entry: "screen" }) as const;
const delegatedNote = (note: string) => ({ note, entry: "mcp" }) as const;
const approvedNotesOf = (body: string) => [
  [personNote(body)],
  [delegatedNote(body), personNote(body)],
];
// 人のやり直しの注文。前の注文があるものを測る。
const redoNotesOf = ({ body }: Sample) => [
  [personNote(body), personNote(body)],
  [delegatedNote(body), personNote(body), delegatedNote(body)],
];

function findingOf(
  { word, body, number }: Sample,
  label: ReviewFinding["label"],
  depth: ReviewFinding["depth"] = null,
): ReviewFinding {
  return {
    path: word,
    line: number,
    label,
    depth,
    aspect: null,
    title: word,
    body,
    checked: [word],
  };
}

// 確かめた深さで足す行が入るように、`must` は推測にする。
const findingsOf = (sample: Sample): readonly ReviewFinding[] =>
  FINDING_LABELS.map((label) =>
    findingOf(sample, label, label === "must" ? "guessed" : null),
  );

// 見えない文字の印を引いた指摘。印の意味を伝える行も、入れて測るため。
const quotingFindingsOf = (sample: Sample): readonly ReviewFinding[] =>
  findingsOf(sample).map((finding) => ({
    ...finding,
    title: `${finding.title}<hidden U+200B>`,
  }));

// PR 前のレビューの、直していない指摘。ないときと、あるとき。
const openFindingsOf = (
  sample: Sample,
): readonly (readonly NumberedFinding[])[] => [
  [],
  findingsOf(sample).map((finding, index) => ({ number: index + 1, finding })),
];

const templatesOf = ({ body }: Sample): readonly PrTemplate[] =>
  noneOrOne(body).map((additions) => ({ base: body, additions }));

// 変えた既存のテスト。ないとき、あるとき、省いた件数を書き添えるとき。
const changedTestsOf = ({ word }: Sample) =>
  [0, 1, MAX_CHANGED_TESTS_IN_PROMPT + 1].map((count) => times(count, word));

const commitsOf = ({ body }: Sample) =>
  [0, 1, MAX_COMMIT_SUBJECTS_IN_PROMPT + 1].map((count) => times(count, body));

// 生き残った変異を1件渡し、上限を超えた件数を添えた、いちばん長い形。
function survivorsOf({ word, body, number }: Sample): Survivors {
  const position = { line: number, column: number };
  return {
    mutants: [
      {
        path: word,
        start: position,
        end: position,
        mutator: word,
        original: body,
        replacement: body,
      },
    ],
    omitted: number,
  };
}

// 変えた名前の使用箇所。ないときと、場所を省いた名前もある、いちばん長い形。
function nameUsesOf({ word, number }: Sample): readonly (NameUses | null)[] {
  return [
    null,
    {
      names: [
        { name: word, places: [{ path: word, line: number }], more: number },
      ],
      omitted: [word],
    },
  ];
}

// 録画の台本と、撮る画面を書く台本。画面だけを撮る実行と、録画も残す実行である。
// 画面を撮らない実行の文は、両方の実行の文から段落を除いただけで、必ず短いので、測る時間を延ばさないために省く。
const scriptsOf = (word: string) =>
  [
    [undefined, word],
    [word, word],
  ] as const;

// 続きの頼みに渡す補足の組。補足なしと、いちばん長くなる、人と任せたエージェントの両方が渡した組を測る。
// 組を増やすと、止まりの内容のすべてと掛け合わさって、測る時間が伸びる。
const continuationNotesOf = (body: string) =>
  [
    [],
    [
      { note: body, entry: "screen" },
      { note: body, entry: "mcp" },
    ],
  ] as const;

function* continuations(sample: Sample): Iterable<string> {
  const { word, body, number } = sample;
  const item = itemOf(sample);
  // 文書の分は、止まりの内容によらず同じ文なので、最も長い組だけを、止まりの内容のすべてと組み合わせる。
  const plans = longestOf(sample, plansOf(sample), (one) =>
    implementPrompt(item, sampleNonce, one),
  );
  const omissions = [0, number];
  const changes: readonly InputRequestFacts["changes"][] = [
    null,
    ...noneOrOne(word).flatMap((paths) =>
      omissions.map((omitted) => ({
        files: number,
        additions: number,
        deletions: number,
        paths,
        omitted,
      })),
    ),
  ];
  const uncommitted: readonly InputRequestFacts["uncommitted"][] = [
    null,
    ...omissions.map((omitted) => ({ paths: [word], omitted })),
  ];
  const facts: readonly (InputRequestFacts | null)[] = [
    null,
    ...changes.flatMap((committed) =>
      uncommitted.map((left) => ({
        failedCheck: word,
        fixCount: number,
        fixLimit: number,
        activeMs: number,
        costUsd: number,
        budgetUsd: null,
        budgetLow: false,
        fixNotStarted: false,
        headSha: word,
        changes: committed,
        uncommitted: left,
        reviewFlags: null,
      })),
    ),
  ];
  for (const failureKind of FAILURE_KINDS) {
    for (const notes of continuationNotesOf(body)) {
      for (const failedCheck of [null, { name: word, output: body }]) {
        for (const fact of facts) {
          for (const documents of [[], plans]) {
            for (const [script, screenshots] of scriptsOf(word)) {
              yield continuationPrompt(
                item,
                {
                  failureKind,
                  notes,
                  askedBy: notes[0]?.entry ?? "mcp",
                  failedCheck,
                  facts: fact,
                },
                sampleNonce,
                documents,
                script,
                METHODS,
                screenshots,
              );
            }
          }
        }
      }
    }
  }
}

type RevisionEntry = {
  readonly entry: Pick<ChangeRequestEntry, "kind" | "body" | "github"> & {
    readonly finding: NonNullable<ChangeRequestEntry["finding"]> | null;
    readonly ci?: ChangeRequestEntry["ci"];
  };
  readonly decline: EntryDecline | undefined;
};

// 1つの種別の修正依頼の、すべての形。
function entriesOf(
  sample: Sample,
  kind: ChangeRequestEntry["kind"],
): readonly RevisionEntry[] {
  const { word, body, number, date } = sample;
  const bodies = [body, longerThan(sample, ENTRY_BODY_PROMPT_MAX_LENGTH)];
  if (isFindingEntryKind(kind)) {
    return bodies.flatMap((text) =>
      [null, word].flatMap((path) =>
        [undefined, ...DECLINE_REASONS].map((decline) => ({
          entry: {
            kind,
            body: text,
            github: null,
            finding: {
              reviewRunId: null,
              index: 0,
              reviewedHeadSha: word,
              label: "must" as const,
              // 確かめた深さで足す行が入るように、推測にする。
              depth: "guessed" as const,
              aspect: null,
              path,
              line: null,
              title: word,
            },
          },
          decline:
            decline === undefined
              ? undefined
              : { kind: "finding" as const, reason: decline },
        })),
      ),
    );
  }
  if (isCiEntryKind(kind)) {
    return [undefined, ...CI_DECLINE_REASONS].map((reason) => ({
      entry: {
        kind,
        body,
        github: null,
        finding: null,
        // 取り込んだ実行で足す文が入るように、原因は、取り込み先との組み合わせにする。
        ci: { headSha: word, baseCombination: true },
      },
      decline:
        reason === undefined ? undefined : { kind: "ci" as const, reason },
    }));
  }
  if (!isGithubEntryKind(kind)) {
    return [
      {
        entry: { kind, body, github: null, finding: null },
        decline: undefined,
      },
    ];
  }
  const hunks = [null, body, longerThan(sample, DIFF_HUNK_PROMPT_MAX_LENGTH)];
  return bodies.flatMap((text) =>
    [null, word].flatMap((path) =>
      hunks.flatMap((diffHunk) =>
        BOTH.flatMap((outdated) =>
          BOTH.map((inForeignThread) => ({
            entry: {
              kind,
              body: text,
              github: {
                nodeId: word,
                databaseId: number,
                threadNodeId: null,
                path,
                line: number,
                originalLine: null,
                startLine: null,
                diffHunk,
                commitOid: null,
                outdated,
                inForeignThread,
                commentedAt: date,
              },
              finding: null,
            },
            decline: undefined,
          })),
        ),
      ),
    ),
  );
}

function* revisions(sample: Sample): Iterable<string> {
  const { word } = sample;
  const item = itemOf(sample);
  const render = (
    entries: readonly RevisionEntry[],
    resolution?: ConflictResolution,
    openFindings: readonly NumberedFinding[] = [],
  ) =>
    revisionPrompt(
      item,
      // 見えない文字の印を引いた文があるときだけ足す行も、入れて測る。
      {
        entries: entries.map(({ entry }) => ({
          ...entry,
          body: `${entry.body}<hidden U+200B>`,
        })),
      },
      word,
      sampleNonce,
      resolution,
      entries.map(({ decline }) => decline),
      openFindings,
      // 材料の文は、ほかの文によらず同じだけ足すので、いつもあるものとして測る。
      {
        nameUses: nameUsesOf(sample).at(-1) ?? null,
        constraints: [word],
        inherited: true,
        delegatedChanges: true,
        ciLogs: failedLogsOf(sample),
        // 変わったファイルがあるときの文が、最も長い。
        earlierBody: {
          current: sample.body,
          since: { head: word, paths: [word] },
        },
        // 画像だけを撮るときの文が、最も長い。
        screenScript: { path: word, records: false, screens: true },
      },
    );
  const byKind = CHANGE_REQUEST_ENTRY_KINDS.map((kind) =>
    entriesOf(sample, kind),
  );
  // 依頼ごとに添える文は、ほかの依頼によらず同じなので、種別ごとに最も長い形を先に決める。落ちた CI の修正だけは、取り込みで文が増えるが、最も長い形(見送らせないもの)は変わらない。
  const longest = byKind.map((entries) =>
    longestOf(sample, entries, (entry) => render([entry])),
  );
  const resolutions: readonly (ConflictResolution | undefined)[] = [
    undefined,
    { state: "gone" },
    { state: "merged_cleanly", base: word },
    ...[1, CONFLICT_LIST_MAX + 1].map((count) => ({
      state: "merged" as const,
      base: word,
      conflicts: times(count, { kind: "content" as const, paths: [word] }),
    })),
  ];
  for (const entries of [longest, ...longest.map((entry) => [entry])]) {
    for (const resolution of resolutions) {
      for (const openFindings of openFindingsOf(sample)) {
        yield render(entries, resolution, openFindings);
      }
    }
  }
}

// 本文を書き直させる頼みの、すべての組み合わせ。
function bodyAsksOf(
  sample: Sample,
): readonly Extract<PrBodyAsk, { kind: "revise" }>[] {
  return templatesOf(sample).flatMap((template) =>
    changedTestsOf(sample).flatMap((changedTests) =>
      openFindingsOf(sample).flatMap((openFindings) =>
        BOTH.map((merged) => ({
          kind: "revise" as const,
          since: {
            head: sample.word,
            paths: times(MAX_FILES_SINCE_BODY_IN_PROMPT, sample.word),
          },
          current: sample.body,
          template,
          nextNonce: sampleNonce,
          changedTests,
          openFindings,
          merged,
        })),
      ),
    ),
  );
}

// 直させる問題の、種類ごとに1件の、すべての部分集合。
// 問題の文(`detail`)は、頼みを呼ぶ側が渡す値なので、見本の値にする。
function* fixes({ word, body }: Sample): Iterable<string> {
  const labels = [
    "changed-paths",
    "instruction-file",
    "left-paths",
    "conflict-markers",
  ] as const;
  const problems: readonly FixProblem[] = [
    { detail: word, currentBranch: word },
    ...labels.map((label) => ({
      detail: word,
      paths: { label, list: [word] },
    })),
    { check: { name: word, output: body } },
  ];
  for (let bits = 1; bits < 2 ** problems.length; bits += 1) {
    yield fixPrompt(
      problems.filter((_problem, index) => (bits & (2 ** index)) !== 0),
      sampleNonce,
      true,
    );
  }
}

// 要件の、上限を超えた欄。欄ごとに1件。
function exceededRequirements({ number }: Sample): ExceededLimit[] {
  const one = { limit: number };
  const item = { limit: number, position: number };
  return Object.values({
    summary: { field: "summary", ...one },
    acceptanceCriterion: { field: "acceptanceCriterion", ...item },
    acceptanceCriteria: { field: "acceptanceCriteria", ...one },
    constraint: { field: "constraint", ...item },
    constraints: { field: "constraints", ...one },
    outOfScopeItem: { field: "outOfScopeItem", ...item },
    outOfScope: { field: "outOfScope", ...one },
    openQuestion: { field: "openQuestion", ...item },
    openQuestions: { field: "openQuestions", ...one },
  } satisfies Record<ExceededLimit["field"], ExceededLimit>);
}

// 設計の、上限を超えた欄。欄ごとに1件。
function exceededDesign({ number }: Sample): ExceededDesignLimit[] {
  const one = { limit: number };
  const item = { limit: number, position: number };
  return Object.values({
    summary: { field: "summary", ...one },
    approach: { field: "approach", ...one },
    impact: { field: "impact", ...one },
    section: { field: "section", ...item },
    file: { field: "file", ...item },
    files: { field: "files", ...one },
    openQuestion: { field: "openQuestion", ...item },
    openQuestions: { field: "openQuestions", ...one },
    children: { field: "children", ...one },
    childTitle: { field: "childTitle", ...item },
    childDescription: { field: "childDescription", ...item },
    childItemDescription: { field: "childItemDescription", ...item },
    noSplitReason: { field: "noSplitReason", ...one },
    irreversible: { field: "irreversible", ...item },
    personSteps: { field: "personSteps", ...item },
    notDoing: { field: "notDoing", ...item },
    alternatives: { field: "alternatives", ...item },
  } satisfies Record<ExceededDesignLimit["field"], ExceededDesignLimit>);
}

// サブタスクに分けられないタスクと、分けられるタスク。
const splitsOf = ({ number }: Sample) => [
  { criteriaCount: undefined, splittable: false },
  { criteriaCount: number, splittable: true },
];

function* designs(sample: Sample): Iterable<string> {
  const { word } = sample;
  const requirements = [
    undefined,
    ...requirementsOf(sample).map(requirementsForDesign),
  ];
  const previous: readonly Design[] = designsOf(sample).flatMap((design) => [
    design,
    { ...design, split: { children: [], noSplitReason: word } },
  ]);
  const redos = [
    undefined,
    ...previous.flatMap((one) =>
      redoNotesOf(sample).map((notes) => ({ previous: one, notes })),
    ),
  ];
  for (const one of requirements) {
    for (const redo of redos) {
      for (const split of splitsOf(sample)) {
        yield designPrompt(
          itemOf(sample),
          sampleNonce,
          redo,
          one,
          split,
          designMethodsIn(
            word,
            METHOD_NAMES.map((name) => ({ name, content: word })),
          ),
          redo === undefined
            ? undefined
            : objectionsDocument(
                objectionsOf(sample),
                redo.notes.some(({ entry }) => entry === "mcp"),
              ),
          METHODS,
        );
      }
    }
  }
}

// 反論。証拠の書き方を、すべて持つ。
function objectionsOf({ word, body, number }: Sample): DecidedObjection[] {
  return [
    {
      label: "must",
      about: "approach",
      title: word,
      body,
      evidence: [
        { kind: "code", path: word, line: number },
        { kind: "criterion", number },
        { kind: "constraint", number },
      ],
      answer: { status: "declined", reason: word },
    },
  ];
}

// 足した読み手の頼み。守る条件だけを持つ変更も含める。
function extraReaderPrompts(sample: Sample): string[] {
  return noneOrOne(sample.word).flatMap((criteria) =>
    noneOrOne(sample.word).map((constraints) =>
      preReviewPrompt(
        {
          methods: METHODS,
          item: itemOf(sample),
          patchPath: sample.word,
          hiddenCharacters: 1,
          headSha: sample.word,
          criteria,
          constraints,
          inherited: false,
          basis: basisOf(sample, false),
          aspects: ["design"],
          verifiedChecks: [],
          survivors: undefined,
          nameUses: null,
          extra: true,
        },
        sampleNonce,
      ),
    ),
  );
}

function* refutations(sample: Sample): Iterable<string> {
  const { word } = sample;
  const child = {
    title: word,
    description: word,
    criteria: [1],
    order: 1,
    dependsOn: [],
  };
  const written: readonly Design[] = designsOf(sample).flatMap((design) => [
    design,
    { ...design, split: { children: [child], noSplitReason: "" } },
  ]);
  for (const requirements of [undefined, ...requirementsOf(sample)]) {
    for (const design of written) {
      for (const notes of [[], ...redoNotesOf(sample)]) {
        yield refutationPrompt(
          { item: itemOf(sample), design, requirements, notes },
          sampleNonce,
        );
      }
    }
  }
}

function refutationReports(sample: Sample): string[] {
  const refused = objectionsOf(sample).flatMap((objection) => [
    { objection, reason: "no_evidence" as const },
    { objection, reason: "evidence_not_found" as const },
  ]);
  return ANSWER_FORMS.flatMap((form) =>
    [undefined, ...requirementsOf(sample)].flatMap((requirements) =>
      [undefined, [], refused].map((previous) =>
        refutationReportPrompt(form, requirements, previous),
      ),
    ),
  );
}

function objectionAnswers(sample: Sample): string[] {
  const refusals: readonly (AnswerRefusal | undefined)[] = [
    undefined,
    { kind: "shape" },
    { kind: "numbers" },
    { kind: "unchanged" },
    ...DESIGN_PROBLEMS.map((problem) => ({
      kind: "design" as const,
      text: designRefusalText({
        exceeded: [],
        problem,
        kinds: DESIGN_SECTION_KINDS,
      }),
    })),
    {
      kind: "design",
      text: designRefusalText({ exceeded: exceededDesign(sample) }),
    },
  ];
  return ANSWER_FORMS.flatMap((form) =>
    refusals.map((refusal) =>
      objectionAnswersPrompt(sample.number, form, refusal),
    ),
  );
}

function* designReports(sample: Sample): Iterable<string> {
  for (const split of splitsOf(sample)) {
    for (const answer of ANSWER_FORMS) {
      yield designReportPrompt(split, false, [], answer);
      yield designReportPrompt(split, true, exceededDesign(sample), answer);
      for (const problem of [undefined, ...DESIGN_PROBLEMS]) {
        yield designReportPrompt(
          split,
          true,
          [],
          answer,
          problem,
          DESIGN_SECTION_KINDS,
        );
      }
    }
  }
}

// CI の結果。ないとき、渡せないとき、終わったか、失敗があるか、件数を省いたか。
function ciOf(sample: Sample): readonly ReviewCi[] {
  const { word, number } = sample;
  return [
    { kind: "none" },
    { kind: "unavailable" },
    ...BOTH.flatMap((running) =>
      (["success", "failure"] as const).flatMap((outcome) =>
        [0, number].map((omitted) => ({
          kind: "reported" as const,
          running,
          checks: [{ name: word, outcome }],
          omitted,
        })),
      ),
    ),
    // 失敗したジョブのログが、切らずに入ったもの、切ったもの、渡せなかったもの。
    ...BOTH.map((running) => ({
      kind: "reported" as const,
      running,
      checks: [{ name: word, outcome: "failure" as const }],
      omitted: number,
      logs: failedLogsOf(sample),
    })),
  ];
}

// 失敗したチェックのログ。渡せたログと、渡せなかったログ。
function failedLogsOf({ word, body }: Sample): readonly FailedCheckLog[] {
  return [
    ...BOTH.map((cut) => ({
      kind: "read" as const,
      name: word,
      steps: [word],
      text: body,
      cut,
      clipped: cut,
    })),
    { kind: "unread", name: word, reason: "refused" },
  ];
}

// 版を変えた依存の事実。ないとき、あるとき、長さの上限で行を省いたとき。事実の行は区切りの中なので、中身の種類は変えない。
function dependencyUpdatesOf(
  sample: Sample,
): readonly (DependencyUpdateCheck | null)[] {
  const { word } = sample;
  return [
    null,
    { updates: [], unread: [word], uncheckedPeers: [] },
    {
      updates: [],
      unread: [word],
      uncheckedPeers: [
        { name: word, reason: longerThan(sample, DEPENDENCY_FACTS_MAX_CHARS) },
      ],
    },
  ];
}

// いつも見る観点だけのときと、すべての観点が当てはまるとき。
const ASPECT_SETS: readonly (readonly ReviewAspect[])[] = [
  ["acceptance", "impact"],
  REVIEW_ASPECTS,
];

// 要件の残りの欄と、設計。どれもないときと、すべてあるとき。
const basisOf = (sample: Sample, given: boolean): ReviewBasis => {
  const { word } = sample;
  const design = designsOf(sample).at(-1);
  return given && design !== undefined
    ? {
        summary: word,
        outOfScope: [word],
        openQuestions: [word],
        design: { design, sections: DESIGN_SECTION_KINDS, shared: true },
        mockupFile: MOCKUP,
      }
    : { summary: "", outOfScope: [], openQuestions: [], design: null };
};

// PR を作ったタスクの、元の依頼。ないとき、いちばん短いとき、要件と修正依頼を持ち、上限で切ったとき。
function originRequestsOf(sample: Sample): readonly (OriginRequest | null)[] {
  const { word, date } = sample;
  return [
    null,
    {
      ...itemOf(sample),
      acceptanceCriteria: [],
      constraints: [],
      ...basisOf(sample, false),
      requests: [],
    },
    {
      title: word,
      description: longerThan(sample, ORIGIN_DESCRIPTION_MAX),
      acceptanceCriteria: [word],
      constraints: [word],
      inherited: true,
      ...basisOf(sample, true),
      requests: times(HUMAN_REQUESTS_MAX + 1, {
        kind: "review_comment",
        body: longerThan(sample, HUMAN_REQUEST_BODY_MAX),
        location: word,
        inForeignThread: true,
        requestedAt: date,
        answer: {
          kind: "decline",
          body: longerThan(sample, HUMAN_REQUEST_BODY_MAX),
        },
      }),
    },
  ];
}

function* executions(sample: Sample): Iterable<string> {
  const { word, number } = sample;
  const check = { name: word, run: word };
  // 改行を含む検証は、渡さずに、件数だけを書き添える。
  const withheld = { name: word, run: `${word}\n${word}` };
  for (const checks of [[], [check], [withheld], [check, withheld]]) {
    for (const ci of ciOf(sample)) {
      for (const previousFindings of [null, number]) {
        for (const previousHeadSha of [null, word]) {
          for (const hasSetup of BOTH) {
            yield reviewExecutePrompt(
              {
                hasSetup,
                previousHeadSha,
                checks,
                ci,
                report: { previousFindings, aspects: REVIEW_ASPECTS },
              },
              sampleNonce,
            );
          }
        }
      }
    }
  }
}

function* reviewReports(sample: Sample): Iterable<string> {
  const { word, number } = sample;
  // 再開で読み直し、まだどの頼みにも入れていない CI の結果。失敗があるときだけ渡り、頼み直しには渡らない。
  const failedCi = ciOf(sample).filter(hasFailedCheck);
  for (const answer of ANSWER_FORMS) {
    for (const retry of BOTH) {
      for (const ciFailed of BOTH) {
        for (const previousFindings of [null, number]) {
          const common = {
            answer,
            retry,
            ciFailed,
            previousFindings,
            aspects: REVIEW_ASPECTS,
          };
          for (const state of [
            { mode: "read_only", executed: false, stopReason: null },
            { mode: "executing", executed: false, stopReason: word },
            { mode: "executing", executed: true, stopReason: word },
            { mode: "executing", executed: true, stopReason: null },
          ] as const) {
            for (const unseenCi of ciFailed && !retry
              ? [null, ...failedCi]
              : [null]) {
              yield reviewReportPrompt(
                { ...common, ...state, unseenCi },
                sampleNonce,
              );
            }
          }
        }
      }
    }
  }
}

function* rereviews(sample: Sample): Iterable<string> {
  const { word, body, number, date } = sample;
  const report: ReviewReport = {
    outcome: "reviewed",
    stopReason: null,
    summary: word,
    findings: findingsOf(sample),
    unverified: [],
    checked: [],
    ciFailed: false,
    aspects: null,
    headSha: word,
    mode: "executing",
    executed: true,
    ranPrCode: null,
    previous: null,
    unstructured: false,
    truncated: false,
  };
  const answers = [
    new Map(),
    new Map(
      (["fix", "answer", "decline"] as const).map((kind, index) => [
        index,
        { kind, body },
      ]),
    ),
  ];
  const previous = [
    null,
    ...BOTH.flatMap((trusted) =>
      answers.map((one) => ({
        reviewId: word,
        headSha: word,
        report,
        answers: one,
        trusted,
        ranCode: true,
        changes: null,
      })),
    ),
  ];
  const reply = (
    authorIsViewer: boolean,
    authorLogin: string | null,
  ): ReviewReply => ({
    id: word,
    reviewCommentId: word,
    authorLogin,
    authorIsViewer,
    body,
    path: word,
    line: number,
    createdAt: date,
  });
  const replies = [
    [],
    // 書いた人の名前が分からなければ、代わりの語を書かせる。
    ...[word, null].flatMap((login) => [
      [reply(true, login)],
      [reply(false, login)],
      [reply(true, login), reply(false, login)],
    ]),
  ];
  for (const trigger of ["relabel", "reply", "fix"] as const) {
    for (const mode of REVIEW_MODES) {
      for (const one of previous) {
        for (const shown of replies) {
          // 上限を超える数も渡し、件数を省かせる。省いた件数は、区切りの中に書かれる。
          for (const changedFiles of [
            null,
            [word],
            times(CHANGED_FILES_MAX + 1, word),
          ]) {
            yield rereviewPrompt(
              { trigger, mode, previous: one, replies: shown, changedFiles },
              sampleNonce,
            );
          }
        }
      }
    }
  }
}

// 上限を超える長さと件数も渡し、切ったか省いたと書き添えさせる。
function* claimJudgements(sample: Sample): Iterable<string> {
  const { word, body, number } = sample;
  const long = longerThan(sample, CLAIM_BODY_MAX);
  const file = { status: "M", path: word, added: 1, deleted: 1 } as const;
  const command = {
    command: word,
    count: number,
    outcome: "passed",
    current: true,
  } as const;
  const reviews = [
    undefined,
    ...noneOrOne(word).flatMap((mustTitles) =>
      BOTH.map((otherCommit) => ({ summary: body, mustTitles, otherCommit })),
    ),
  ];
  // 閉じていない HTML のコメントは、後ろを除いたと書き添えさせる。
  for (const text of [body, long, `${body}<!--`, `${long}<!--`]) {
    for (const checks of [[], [{ name: word, run: word }]]) {
      for (const files of [
        undefined,
        [],
        [file],
        times(CLAIM_FILES_MAX + 1, file),
      ]) {
        for (const criteria of noneOrOne(word)) {
          for (const review of reviews) {
            for (const commands of [
              undefined,
              [],
              [command],
              times(CLAIM_COMMANDS_MAX + 1, command),
            ]) {
              yield claimJudgePrompt(
                {
                  body: text,
                  checks,
                  fixCount: number,
                  files,
                  criteria,
                  review,
                  commands,
                },
                sampleNonce,
              );
            }
          }
        }
      }
    }
  }
}

/** 測る頼み。鍵は、`*-prompts.ts` が export する名前である。 */
export const PROMPT_TARGETS = {
  *implementPrompt(sample) {
    for (const plans of plansOf(sample)) {
      for (const [script, screenshots] of scriptsOf(sample.word)) {
        yield implementPrompt(
          itemOf(sample),
          sampleNonce,
          plans,
          script,
          METHODS,
          screenshots,
        );
      }
    }
  },
  CONTINUE_PROMPT: () => [CONTINUE_PROMPT],
  // 添える分だけを測る。もとの頼みの文は、それぞれの対象で測っている。
  withFailedPreparation: ({ word, body }) =>
    (["change", "investigation"] as const).map((work) =>
      withFailedPreparation(
        "",
        [{ command: word, output: body }],
        sampleNonce,
        work,
      ),
    ),
  continuationPrompt: continuations,
  revisionPrompt: revisions,
  *entryRepliesPrompt(sample) {
    for (const ask of [
      undefined,
      { kind: "keep" } as const,
      ...bodyAsksOf(sample),
    ]) {
      for (const retry of BOTH) {
        for (const answer of ANSWER_FORMS) {
          // 頼まれていない解消を載せた実行と、落ちた CI の修正のために取り込んだ実行は、重ならない。
          for (const merged of ["none", "joined", "for_ci"] as const) {
            yield entryRepliesPrompt(
              sample.number,
              retry,
              ask,
              answer,
              merged === "joined",
              merged === "for_ci",
            );
          }
        }
      }
    }
  },
  prBodyPrompt: (sample) =>
    bodyAsksOf(sample).flatMap((ask) =>
      ANSWER_FORMS.map((answer) => prBodyPrompt(ask, answer)),
    ),
  fixPrompt: fixes,
  *prTextPrompt(sample) {
    for (const template of templatesOf(sample)) {
      for (const changedTests of changedTestsOf(sample)) {
        for (const answer of ANSWER_FORMS) {
          for (const commits of commitsOf(sample)) {
            for (const nameUses of nameUsesOf(sample)) {
              yield prTextPrompt(
                template,
                sampleNonce,
                changedTests,
                answer,
                commits,
                nameUses,
                true,
              );
            }
          }
        }
      }
    }
  },
  requirementsPrompt: (sample) => [
    requirementsPrompt(itemOf(sample), sampleNonce, undefined, METHODS),
    ...requirementsOf(sample).flatMap((previous: Requirements) =>
      redoNotesOf(sample).map((notes) =>
        requirementsPrompt(
          itemOf(sample),
          sampleNonce,
          { previous, notes },
          METHODS,
        ),
      ),
    ),
  ],
  requirementsReportPrompt: (sample) =>
    ANSWER_FORMS.flatMap((answer) => [
      requirementsReportPrompt(false, [], answer),
      requirementsReportPrompt(true, [], answer),
      requirementsReportPrompt(true, exceededRequirements(sample), answer),
    ]),
  designPrompt: designs,
  previousMockupLines: () =>
    BOTH.flatMap((delegated) => previousMockupLines(MOCKUP, delegated)),
  designReportPrompt: designReports,
  refutationPrompt: refutations,
  refutationReportPrompt: refutationReports,
  objectionsPrompt: (sample) => [
    objectionsPrompt(objectionsOf(sample), sampleNonce),
  ],
  objectionAnswersPrompt: objectionAnswers,
  mockupPrompt: (sample) =>
    ["/runs/run-1/ext/methods/afk-design-screen.md", undefined].map((method) =>
      mockupPrompt(sample.body, sampleNonce, method),
    ),
  mockupReportPrompt: () =>
    ANSWER_FORMS.flatMap((form) =>
      ([undefined, "shape", "too_long", "nothing"] as const).flatMap(
        (refusal) =>
          BOTH.map((revising) => mockupReportPrompt(form, refusal, revising)),
      ),
    ),
  mockupRevisionPrompt: (sample) => {
    const instruction = {
      ...personNote(sample.body),
      places: [
        {
          number: 1,
          label: sample.body,
          heading: null,
          tag: "p",
          nth: 1,
          html: sample.body,
        },
      ],
    };
    const ofAgent = { ...instruction, entry: "mcp" } as const;
    return [[], [instruction], [ofAgent], [instruction, ofAgent]].flatMap(
      (earlier) =>
        [instruction, ofAgent, { ...instruction, places: null }].flatMap(
          (current) =>
            ["/runs/run-1/ext/methods/afk-design-screen.md", undefined].map(
              (method) =>
                mockupRevisionPrompt(
                  {
                    screen: sample.body,
                    file: MOCKUP,
                    openPoints: [sample.body],
                    earlier,
                    current,
                  },
                  sampleNonce,
                  method,
                ),
            ),
        ),
    );
  },
  investigationPrompt: (sample) =>
    nameUsesOf(sample).map((uses) =>
      investigationPrompt(itemOf(sample), sampleNonce, uses),
    ),
  INVESTIGATION_CONTINUE_PROMPT: () => [INVESTIGATION_CONTINUE_PROMPT],
  reportPrompt: () =>
    BOTH.flatMap((retry) =>
      ANSWER_FORMS.map((answer) => reportPrompt(retry, answer)),
    ),
  setupPrompt: (sample) =>
    BOTH.map((docker) =>
      setupPrompt({ ...itemOf(sample), kind: "setup", docker }, sampleNonce),
    ),
  setupPrTextPrompt: (sample) =>
    templatesOf(sample).flatMap((template) =>
      ANSWER_FORMS.flatMap((answer) =>
        commitsOf(sample).map((commits) =>
          setupPrTextPrompt(template, sampleNonce, answer, commits),
        ),
      ),
    ),
  coordinationPrompt: (sample) =>
    noneOrOne(sample.word).map((criteria) =>
      coordinationPrompt(
        {
          item: itemOf(sample),
          patchPath: sample.word,
          hiddenCharacters: 1,
          headSha: sample.word,
          criteria,
          constraints: criteria,
          reports: [],
          findings: quotingFindingsOf(sample),
        },
        sampleNonce,
      ),
    ),
  coordinationReportPrompt: () =>
    BOTH.flatMap((retry) =>
      BOTH.flatMap((withCriteria) =>
        ANSWER_FORMS.map((answer) =>
          coordinationReportPrompt(retry, withCriteria, answer),
        ),
      ),
    ),
  preReviewPrompt: (sample) => [
    ...extraReaderPrompts(sample),
    ...noneOrOne(sample.word).flatMap((criteria) =>
      [[], [{ name: sample.word }]].flatMap((verifiedChecks) =>
        [undefined, survivorsOf(sample)].flatMap((survivors) =>
          nameUsesOf(sample).flatMap((nameUses) =>
            combinedChangesOf(sample).map((combined) =>
              preReviewPrompt(
                {
                  methods: METHODS,
                  item: itemOf(sample),
                  patchPath: sample.word,
                  hiddenCharacters: 1,
                  headSha: sample.word,
                  criteria,
                  constraints: criteria,
                  inherited: combined !== null,
                  basis: basisOf(sample, combined !== null),
                  aspects:
                    combined === null
                      ? ["acceptance", "impact"]
                      : REVIEW_ASPECTS,
                  // 1人で全部を読む頼みと、足した読み手に分ける頼みを測る。
                  others:
                    combined === null
                      ? ["design", "ui", "security", "interface"]
                      : [],
                  verifiedChecks,
                  survivors,
                  nameUses,
                  combined,
                },
                sampleNonce,
              ),
            ),
          ),
        ),
      ),
    ),
  ],
  preReviewReportPrompt: () =>
    BOTH.flatMap((retry) =>
      BOTH.flatMap((withCriteria) =>
        BOTH.flatMap((withVerified) =>
          ANSWER_FORMS.map((answer) =>
            preReviewReportPrompt(
              retry,
              withCriteria,
              withVerified,
              answer,
              REVIEW_ASPECTS,
            ),
          ),
        ),
      ),
    ),
  fixFindingsPrompt: (sample) => [
    fixFindingsPrompt(quotingFindingsOf(sample), sampleNonce),
  ],
  findingAnswersPrompt: (sample) =>
    BOTH.flatMap((retry) =>
      ANSWER_FORMS.map((answer) =>
        findingAnswersPrompt(sample.number, retry, answer, true),
      ),
    ),
  unseenScreensPrompt: () => ANSWER_FORMS.map(unseenScreensPrompt),
  lookAtScreensPrompt: (sample) => [
    lookAtScreensPrompt([sample.word], sampleNonce),
  ],
  claimJudgePrompt: claimJudgements,
  overviewPrompt: (sample) =>
    designsOf(sample).flatMap((design) =>
      [undefined, ...requirementsOf(sample)].flatMap((requirements) =>
        noneOrOne(sample.word).flatMap((open) =>
          BOTH.map((drawn) =>
            overviewPrompt(
              {
                title: sample.word,
                description: sample.word,
                design,
                requirements,
                open,
                drawn,
              },
              sampleNonce,
            ),
          ),
        ),
      ),
    ),
  itemOverviewPrompt: (sample) => [
    itemOverviewPrompt(
      {
        id: sample.word,
        kind: "investigation",
        source: "ui",
        title: sample.word,
        description: sample.word,
      },
      sampleNonce,
    ),
  ],
  inputBriefPrompt: (sample) => [
    inputBriefPrompt({ title: sample.word, message: sample.word }, sampleNonce),
  ],
  reviewPrompt: (sample) =>
    REVIEW_MODE_PAIRS.flatMap((modes) =>
      ASPECT_SETS.flatMap((aspects) =>
        ciOf(sample).flatMap((ci) =>
          dependencyUpdatesOf(sample).flatMap((dependencyUpdates) =>
            originRequestsOf(sample).flatMap((originRequest) =>
              nameUsesOf(sample).map((nameUses) =>
                reviewPrompt(
                  {
                    methods: METHODS,
                    pullRequestNumber: sample.number,
                    headSha: sample.word,
                    ...modes,
                    ci,
                    aspects,
                    dependencyUpdates,
                    originRequest,
                    mockupFile: originRequest === null ? undefined : MOCKUP,
                    screens: originRequest === null ? undefined : SCREENS,
                    nameUses,
                  },
                  sampleNonce,
                ),
              ),
            ),
          ),
        ),
      ),
    ),
  REVIEW_CONTINUE_PROMPT: () => [REVIEW_CONTINUE_PROMPT],
  rereviewPrompt: rereviews,
  triagePrompt: (sample) =>
    BOTH.flatMap((retry) =>
      ANSWER_FORMS.flatMap((answer) =>
        [null, sample.word].map((base) => triagePrompt(retry, answer, base)),
      ),
    ),
  reviewExecutePrompt: executions,
  REVIEW_EXECUTE_CONTINUE_PROMPT: () => [REVIEW_EXECUTE_CONTINUE_PROMPT],
  reviewReportPrompt: reviewReports,
  readinessPrompt: (sample) =>
    WORK_ITEM_KINDS.flatMap((kind) =>
      [null, { name: sample.word, repositories: [sample.word] }].map(
        (product) =>
          readinessPrompt({ ...itemOf(sample), kind, product }, sampleNonce),
      ),
    ),
  patternRoutingPrompt: (sample) => [
    patternRoutingPrompt(
      { ...itemOf(sample), imageCount: sample.number },
      sampleNonce,
    ),
  ],
  // 要件のないタスクと、自分か親の要件を持つタスクの、実装と修正。
  conditionsPrompt: (sample) => [
    conditionsPrompt(itemOf(sample), NO_MEASURE, sampleNonce),
    ...[true, false].flatMap((inherited) =>
      [true, false].map((revision) =>
        conditionsPrompt(
          itemOf(sample),
          {
            summary: sample.word,
            acceptanceCriteria: [sample.word],
            constraints: [sample.word],
            outOfScope: [sample.word],
            openQuestions: [sample.word],
            inherited,
          },
          sampleNonce,
          revision,
          // 修正の実行だけが、任せたエージェントにも条件を変えさせる。言い方が長いほうを測る。
          revision,
        ),
      ),
    ),
  ],
  // 親のタスクの、Issue から取り込んだ画像1枚と、渡せなかった画像。
  runImagesPrompt: ({ word, number }) => [
    runImagesPrompt({
      files: [
        {
          number,
          path: word,
          sourceUrl:
            "https://github.com/user-attachments/assets/01234567-89ab-4cde-8f01-23456789abcd",
          fromParent: true,
        },
      ],
      missing: [{ reason: "not_attachment", count: number }],
    }) ?? "",
  ],
  ciDiagnosisPrompt: (sample) => [
    ciDiagnosisPrompt(
      {
        logs: [
          {
            kind: "read",
            name: sample.body,
            steps: [sample.body],
            text: sample.body,
            cut: true,
            clipped: true,
          },
        ],
        changedPaths: [sample.body],
        diff: `${sample.body}\u200b`,
        basePaths: [sample.body],
      },
      sampleNonce,
    ),
  ],
  // 使い方のページは、文書であって指示ではないので、長さに入れない。
  assistantSystemPrompt: () => [assistantSystemPrompt([])],
  assistantQuestionPrompt: (sample) => [
    assistantQuestionPrompt(
      {
        status: [{ label: "factory-status", text: sample.body }],
        turns: [{ question: sample.body, answer: sample.body }],
        question: sample.body,
      },
      sampleNonce,
    ),
  ],
} as const satisfies Record<string, PromptSamples>;
