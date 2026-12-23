import type { CommandGroup, CommandSpec } from "@/cli/command";
import {
  actionCommands,
  deleteCommand,
  moveCommand,
  restoreCommand,
} from "@/cli/commands/actions";
import { addCommand } from "@/cli/commands/add";
import { auditsCommand } from "@/cli/commands/audits";
import {
  requestChangesCommand,
  resolveConflictCommand,
  withdrawChangeRequestCommand,
} from "@/cli/commands/change-request";
import { checkCommand } from "@/cli/commands/check";
import { closeAndCancelCommand } from "@/cli/commands/close-and-cancel";
import { closeAndRetryCommand } from "@/cli/commands/close-and-retry";
import { completeNoChangeCommand } from "@/cli/commands/complete-no-change";
import { createCompletionCommand } from "@/cli/commands/completion";
import { confirmCommand } from "@/cli/commands/confirm";
import { continueCommand } from "@/cli/commands/continue";
import { editCommand } from "@/cli/commands/edit";
import {
  autoCommand,
  productsCommand,
  statusCommand,
} from "@/cli/commands/factory";
import { failuresCommand } from "@/cli/commands/failures";
import { historyCommand } from "@/cli/commands/history";
import { intakeCommand } from "@/cli/commands/intake";
import {
  closeIssueCommand,
  keepIssueCommand,
} from "@/cli/commands/leftover-issue-decision";
import { leftoverIssuesCommand } from "@/cli/commands/leftover-issues";
import { listCommand } from "@/cli/commands/list";
import { markIssueSeenCommand } from "@/cli/commands/mark-issue-seen";
import { metricsCommand } from "@/cli/commands/metrics";
import { openCommand } from "@/cli/commands/open";
import { postReviewCommand } from "@/cli/commands/post-review";
import { requestAuditCommand } from "@/cli/commands/request-audit";
import { requestRereviewCommand } from "@/cli/commands/request-rereview";
import { serviceCommand } from "@/cli/commands/service";
import { setupCommand } from "@/cli/commands/setup";
import { showCommand } from "@/cli/commands/show";
import { updateCommand } from "@/cli/commands/update";
import { versionCommand } from "@/cli/commands/version";
import { waitCommand } from "@/cli/commands/wait";

/** コマンドの一覧。ヘルプに出る順である。 */
export const COMMANDS: readonly CommandSpec[] = [
  listCommand,
  showCommand,
  waitCommand,
  leftoverIssuesCommand,
  openCommand,
  productsCommand,
  addCommand,
  checkCommand,
  editCommand,
  moveCommand,
  ...actionCommands,
  requestChangesCommand,
  resolveConflictCommand,
  withdrawChangeRequestCommand,
  closeAndRetryCommand,
  closeAndCancelCommand,
  confirmCommand,
  postReviewCommand,
  requestRereviewCommand,
  requestAuditCommand,
  continueCommand,
  completeNoChangeCommand,
  markIssueSeenCommand,
  closeIssueCommand,
  keepIssueCommand,
  deleteCommand,
  restoreCommand,
  statusCommand,
  autoCommand,
  intakeCommand,
  setupCommand,
  serviceCommand,
  updateCommand,
  metricsCommand,
  failuresCommand,
  auditsCommand,
  historyCommand,
  createCompletionCommand(() => COMMANDS),
  versionCommand,
];

/** ヘルプの区切りの並び。 */
export const GROUP_ORDER: readonly CommandGroup[] = [
  "見る",
  "足す・直す",
  "状態を変える",
  "ファクトリー",
  "そのほか",
];
