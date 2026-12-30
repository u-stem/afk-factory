// 測る対象にしない名前と、その理由。

const COUNTED = "使う頼みの長さに入る";
const LIMIT = "件数か長さの上限で、文ではない";
const FENCED = "区切りに入れるデータを作るだけで、指示の文を作らない";
const MATERIAL = "頼みに渡す材料を選ぶだけで、文を作らない";

/**
 * `*-prompts.ts` が export する、頼みの部品。それだけでは、エージェントに渡らない。
 *
 * 鍵は export の名前、値は、測らなくてよい理由である。
 */
export const PROMPT_PARTS: Readonly<Record<string, string>> = {
  AFTER_FIX_CHECK: COUNTED,
  CHANGED_FILES_MAX: LIMIT,
  CLAIM_BODY_MAX: LIMIT,
  CLAIM_COMMANDS_MAX: LIMIT,
  CLAIM_FILES_MAX: LIMIT,
  CLAIM_JUDGE_OPENING: COUNTED,
  CONFLICT_LIST_MAX: LIMIT,
  COORDINATION_OPENING: COUNTED,
  ENTRY_SOURCE_TEXTS: COUNTED,
  FINDING_LABEL_MEANINGS: COUNTED,
  FIX_FINDINGS_OPENING: COUNTED,
  HUMAN_REQUESTS_MAX: LIMIT,
  HUMAN_REQUEST_BODY_MAX: LIMIT,
  JSON_BLOCK_ONLY_LINE: COUNTED,
  JSON_LINE_BREAK_LINE: COUNTED,
  KEEP_EARLIER_FIXES: COUNTED,
  LARGE_FIX_EXCEPTIONS: COUNTED,
  LARGE_FIX_PREFIX: COUNTED,
  LEFTOVER_SPACE_ANSWER: COUNTED,
  LEFTOVER_SPACE_CHECK: COUNTED,
  MAX_CHANGED_TESTS_IN_PROMPT: LIMIT,
  MAX_FILES_SINCE_BODY_IN_PROMPT: LIMIT,
  MAX_COMMIT_SUBJECTS_IN_PROMPT: LIMIT,
  NO_TOOL_CALLS_LINE: COUNTED,
  ORIGIN_DESCRIPTION_MAX: LIMIT,
  PRE_REVIEW_OPENING: COUNTED,
  READINESS_CRITERIA: COUNTED,
  REQUIREMENTS_FIELD_LABELS: FENCED,
  REVIEW_COPIES_LINE: COUNTED,
  REVIEW_SCOPE_LINE: COUNTED,
  REVIEW_GENERAL_LINE: COUNTED,
  REVIEW_NO_TASTE_SENTENCE: COUNTED,
  REVIEW_OUTSIDE_FAILURES_LINE: COUNTED,
  REVIEW_REMEMBER_LINE: COUNTED,
  REVIEW_TAMPERING_LINE: COUNTED,
  SAME_FLAW_ANSWER: COUNTED,
  SAME_FLAW_CHECK: COUNTED,
  SMALLEST_FIX_CHECK: COUNTED,
  UNREADABLE_PARENT_PLAN: COUNTED,
  acceptanceCriteriaLines: COUNTED,
  approvedNoteLines: COUNTED,
  approvedNoteParts: COUNTED,
  carriedPrevious: MATERIAL,
  commitSubjects: MATERIAL,
  commitSubjectsPart: FENCED,
  commitTitleLines: COUNTED,
  combinedChangesLines: COUNTED,
  combinedChangesParts: FENCED,
  constraintLines: COUNTED,
  designLines: COUNTED,
  designParts: FENCED,
  designPlan: COUNTED,
  designRefusalText: COUNTED,
  designSectionsText: FENCED,
  detailsPlaceText: COUNTED,
  largeFixLine: COUNTED,
  mockupPlan: COUNTED,
  mockupReviewLines: COUNTED,
  mustDepthLines: COUNTED,
  objectionsDocument: COUNTED,
  parentPlan: COUNTED,
  prTemplateLines: COUNTED,
  prTemplateParts: FENCED,
  redoLines: COUNTED,
  redoNoteParts: COUNTED,
  requirementsForDesign: COUNTED,
  requirementsLines: COUNTED,
  requirementsParts: FENCED,
  requirementsPlan: COUNTED,
  reviewExecuteReportLines: COUNTED,
  reviewReportFieldLines: COUNTED,
  reviewReportFormatLines: COUNTED,
  reviewReportTotalLine: COUNTED,
  shownPreviousFindings: MATERIAL,
  workItemRequestParts: FENCED,
};

/** 名前が `Prompt` で終わるが、頼みの文を返さない export。値は、その理由である。 */
export const NOT_PROMPTS: Readonly<Record<string, string>> = {
  selectProposalsForPrompt: "監査の頼みに載せる提案を選ぶだけで、文を作らない",
};
