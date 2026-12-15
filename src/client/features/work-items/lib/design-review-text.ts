import { CI_FILES_WORKTREE_MISSING_MESSAGE } from "@/client/features/work-items/lib/ci-file-text";

/** 見せた設計が、読み直した設計と違うときの、エラーのトーストの文。 */
export const DESIGN_APPROVAL_STALE_MESSAGE =
  "設計が新しくなりました。もう一度確かめてください。";

/** 作業のフォルダがなくて承認できないときの、エラーのトーストの文。「承認して進める」と同じ文である。 */
export const DESIGN_APPROVAL_WORKTREE_MISSING_MESSAGE =
  CI_FILES_WORKTREE_MISSING_MESSAGE;
