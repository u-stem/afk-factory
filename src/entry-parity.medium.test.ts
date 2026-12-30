import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import { z } from "zod";

import {
  type AfkApi,
  createClient,
  type ItemAction,
  type Transport,
} from "@/cli/client";
import { COMMANDS } from "@/cli/commands";
import { createApi } from "@/server/presentation/api";
import type { ApiUseCases } from "@/server/presentation/api-use-cases";
import { createMcp, type McpUseCases } from "@/server/presentation/mcp";
import { createPhoneApi } from "@/server/presentation/phone-api";
import { PHONE_ROUTES } from "@/server/presentation/phone-routes";

// 画面、CLI(CLI)、MCP の入口は、同じ API の上にある。API に操作を足したとき、
// CLI と MCP に出すかを決め忘れないよう、API のすべての操作を、ここで分類する。
// 決まりと基準は docs/development/entries.md にある。
//
// 行の書き方:
// - `both("<MCP のツール>")`: CLI も MCP の入口も持つ操作
// - `screenOnly("<理由>")`: 画面だけに残す操作。理由は `REASONS` から選ぶ
// - 入口ごとに違うときは、`{ cli: true | "<理由>", mcp: tool("<ツール>") | "<理由>" }` と書く
// 操作は、`routes/` に書いたパスから `/api` を除いたものと、HTTP のメソッドで指す。

// 画面だけに残す訳。
const REASONS = {
  catalog:
    "Products, repositories and the GitHub candidate list decide which GitHub permissions and repositories the factory uses.",
  run_limits:
    "The limits of time and money of one run decide how much of the money and the time of the user a run may spend. Like the same limits of the factory settings, no command of the CLI and no MCP entry changes them, so an agent cannot raise its own limits.",
  scheduled_checks:
    "Saving how a scheduled check runs is the approval of the user for one command that the factory will run by itself on the Mac of the user, with the login of gh when the user chose so. An agent that could save it would approve a command that it wrote in the repository. The CLI does not have it either, because an agent with a shell can run the CLI.",
  audit_defects:
    "The defects that the audits found are texts that an audit agent wrote, and the audits are a setting that the MCP entry does not show. Making a task from one is the choice of the user: an agent that could choose would make the factory work on something that nobody asked for. The CLI does not have it, because the user reads the evidence on the screen before choosing.",
  run_sandbox:
    "What runs in the VM of a run and how much memory it takes tells the user how the Mac is used. An agent decides nothing with it, and the names of the containers are texts of the repository.",
  docker_overview:
    "The settings page reads it, to show whether the Mac is ready to run the work that needs Docker, and which VMs take its memory and its disk. An agent decides nothing with it.",
  docker_state_cli:
    "Only afktory setup reads it, to learn how far the preparation of Docker has come before it offers the next step in the terminal. It talks to the port of the service directly through the host of the service commands, not through AfkApi, so no AfkApi method calls it. For the VMs, afktory show prints the one of an item, and sbx prints the rest.",
  push_gate:
    "Reading the changes to CI files and approving the push is the user's gate before a push.",
  document_gate:
    "Approving the requirements or the design, or sending it back with a note, is the user's gate before the implementation starts. An agent that could approve would pass its own document, and the user would never read it.",
  dialog_hint:
    "Only the add dialog reads it, to explain which kinds fit a repository. The start rules of the server decide, so no other entry needs it.",
  close_reason:
    "Why a pull request was closed is the user's judgement, and it feeds the numbers of the screen.",
  closes_pull_request:
    "Closing a pull request is an outward action on the GitHub account of the user. An agent must not do it, so only a human can choose it, on the screen or at the terminal.",
  human_request:
    "A change request counts as the work of a human in the headline numbers. An agent that could file it would count itself as a human.",
  human_input:
    "Giving the answer to go on to a stop that waits for input is the user's own judgement. An agent that could give it would answer its own stops, clear the cap of the review backlog by itself, and count itself as a human in the headline numbers.",
  human_completion:
    "Completing a stop that waits for input, without a change, is the user's own judgement that the conclusion of the agent is right. An agent that could do it would end its own stops, clear the cap of the review backlog by itself, and accept its own conclusion without a human reading it.",
  human_review_post:
    "Posting a review that the factory did not post publishes text under the GitHub account of the user. The press of the user is the consent for that one post, and an agent that could give it would write to GitHub without the setting of the posting.",
  human_rereview_request:
    "Asking for the re-review that the factory skipped starts one more run of the agent, which costs the money and the time of the user. The press of the user is the choice to spend it, and an agent that could ask would start reviews that the factory decided to be unnecessary.",
  human_audit_request:
    "Asking for an audit of a merged pull request starts one more run of the agent that the user did not otherwise start. The press of the user is the consent for that one run, and an agent that could ask would spend the money and the time of the user on audits that no setting allows, and could pick the pull requests that it wants looked at or not looked at.",
  human_issue_review:
    "The notice of a change in the source Issue exists to make a human look at text that someone else wrote and that an agent must not act on by itself. An agent that could clear it would hide that text from the human.",
  finished_works:
    "The same finished items as `GET /work-items/done`, with the sub-items folded into their parent for the rows of the history. the CLI and MCP clients read the items one by one, so that each of them can be pointed at.",
  filter_matches:
    "It returns only the ids of the items on the list of the screen that match its filter. The screen already holds the items and picks its rows by the ids. the CLI and MCP clients read the items themselves, and can pick by their fields.",
  saved_filters:
    "A saved filter is a name for the conditions that the lists of the screen use. No other entry has those lists, and the CLI and MCP clients read the items themselves.",
  leftover_issues:
    "Whether to close the source Issue that stayed open after the merge, or to leave it, is the user's own judgement, so the notice is for the screen and the terminal. It carries the parts that the agent left out of the pull request, which are text that an agent wrote, and no MCP entry hands such text to another agent.",
  human_issue_decision:
    "Closing the source Issue that stayed open after the merge is an outward action on the GitHub account of the user, and keeping it open clears a notice that exists to make a human read what the agent left out. An agent that could choose either would hide its own unfinished work from the user.",
  agent_output:
    "The work log is text that agents and repositories wrote, and it can hold secret values the agent read. No MCP entry hands such text to another agent, and an agent with a shell can run the CLI.",
  screen_recording:
    "The recording is a video of the screen that the code changed by an agent drew, and it can show secret values. The user watches it on the screen. A terminal cannot play it, an agent has no use for a video, and no entry hands the file out.",
  item_images:
    "The images are pictures that a person attached, and they can show secret values. Attaching them, looking at them and taking one out are for the screen for now. A terminal cannot show them, and the MCP entry does not take or return them.",
  design_mockup:
    "The mockup is HTML that an agent wrote, and only the screen draws it, inside a frame without scripts and without a network. A terminal cannot draw it, and no MCP entry hands such text to another agent.",
  human_confirmation:
    "Confirming a result is the user's own check: the result of an investigation or a review, or a merge whose CI failed or did not finish. An agent that could confirm would clear the cap of unread results (5) by itself and hide a broken default branch, and the user would never look at them.",
  human_audit_decision:
    "Whether to act on a proposal that the audit raised, or to let it go, is the user's own judgement. An agent that could decide would accept its own proposals, which then lead the next audit, or dismiss the ones that point at its own faults, and the user would never read them.",
  proposal_findings:
    "Only the page of one proposal reads it, to show the problems that the audits found. At the terminal, afktory audits <number> lists the audits that raised the proposal, and afktory show prints what each audit found.",
  proposal_draft:
    "Only the add dialog reads it, to start from a proposal when a person presses the button of its page. The CLI has no add from a proposal, and no MCP entry shows the proposals.",
  audit_proposals:
    "The proposals come from the audit of merged pull requests, a setting that no MCP entry shows or changes, and their titles are text that an audit agent wrote. An MCP entry that returned them would show that setting and pass the text to another agent.",
  update_hold_cli:
    "Only afktory update calls it, to hold new work while it waits for the server to be idle. It talks to the port of the service directly through the host of the service commands, not through AfkApi, so no AfkApi method calls it.",
  update_hold_mcp:
    "It is an operation for the update of the server, not a state that an agent is asked to use. It belongs to the same family as afktory service, which no MCP entry operates. The MCP entry offers an agent only what it is meant to use, and keeping it out is not a guard (an agent with a shell on the same Mac can call the loopback API).",
  update_from_screen:
    "Starting the update of the server stops the service, swaps the checkout of the factory and starts it again, on the Mac of the user. It is the user's own decision on the screen, the same as the local commands afktory service and afktory update, which no MCP entry operates. The CLI has its own commands for it, and the screen is the only entry that asks the server to do it after the running work ended. Keeping it out of the entries is not a guard (an agent with a shell on the same Mac can call the loopback API); the guard is the check of the request (the host, the origin and the content type) that every operation has.",
  away_curtain:
    "Going away and coming back belong to the curtain and the summary of the screen. Going away turns the auto-run on, which only the user may do (the MCP entry can only stop it), and the summary holds the titles of work items, which are text that others wrote. A terminal user turns the auto-run on and off with the settings commands, and no entry needs the pair that the screen keeps together.",
  local_paths:
    "It returns the absolute paths of the database and the workspace on the Mac of the user, with their sizes. They are for the user to move the data, and the place is shown by afktory service status. No MCP entry hands a local path to another agent.",
  setting_hint:
    "Only the settings page reads it, to show beside the effort setting which effort the recent runs used while none was chosen. No other entry changes that setting, and no MCP entry returns the effort that was used. At the terminal, afktory show prints the effort of each run.",
  stage_usage:
    "Only the settings page reads it, to show beside the limits of the stages how much the recent runs used and how often a limit stopped them. No other entry changes those limits, and no MCP entry returns the limits of money and time. At the terminal, afktory show prints the cost and the stop of each run.",
  settings_history:
    "The history of the settings holds the values of settings that no MCP entry shows or changes, such as the posting of reviews, the draft mode, the fix of findings, the review before a pull request, the audit of merged pull requests, the model and effort of the agent, the commit signature, and the limits of money and time. An MCP entry that returned it would show those settings.",
  screen_chat:
    "It is the chat of the screen, which answers a person who does not want to leave the screen. A terminal has afktory status and afktory show, and the other side of the MCP entry is an agent that can read the state and the documents by itself. Each question also starts an agent, which spends the usage and the money of the user.",
  sign_in:
    "Signing the screen in with the access key. A screen that has no key yet calls these two without it, so they sit outside the key check. the CLI and MCP clients already hold the key and have no use for them.",
  sign_in_code:
    "It mints a one-time code that becomes the access key. afktory open uses it to open a signed-in screen. No MCP entry hands an agent a way to open a signed-in screen on the Mac of the user.",
  phones:
    "Allowing a phone gives a device outside this Mac the power to add and approve work. The user compares the number on the phone with the number on the screen, so only the screen has it. An agent that could allow a phone would open a way in from outside.",
  phone_state_cli:
    "Only afktory setup reads it, to learn how far the connection of this Mac to phones has come before it offers the next step in the terminal. It talks to the port of the service directly through the host of the service commands, not through AfkApi, so no AfkApi method calls it. It cannot allow a phone: the user still does that on the screen.",
  screen_presence:
    "It says that a person is using the screen of the Mac right now, so that the phone stays quiet. Only the screen knows that. An agent or a command that said so would keep the notifications away from the user.",
} as const;

type Reason = keyof typeof REASONS;

type McpTool = { readonly tool: string };

type Row = {
  /** `true` は、CLI が呼ぶ。理由は、画面だけに残す訳。 */
  readonly cli: true | Reason;
  /** ツールは、MCP の入口に登録した名前。理由は、画面だけに残す訳。 */
  readonly mcp: McpTool | Reason;
};

function tool(name: string): McpTool {
  return { tool: name };
}

function both(mcpTool: string): Row {
  return { cli: true, mcp: tool(mcpTool) };
}

function screenOnly(reason: Reason): Row {
  return { cli: reason, mcp: reason };
}

const OPERATIONS: Readonly<Record<string, Row>> = {
  // タスク
  "GET /work-items": both("list_work_items"),
  "GET /work-items/done": both("list_finished_work_items"),
  "GET /work-items/finished-works": screenOnly("finished_works"),
  "GET /work-items/open-matches": screenOnly("filter_matches"),
  "GET /saved-filters": screenOnly("saved_filters"),
  "POST /saved-filters": screenOnly("saved_filters"),
  "PATCH /saved-filters/:id": screenOnly("saved_filters"),
  "DELETE /saved-filters/:id": screenOnly("saved_filters"),
  // マージで完了した後に、元の Issue が残っているタスク。PR に入れなかった部分の、エージェントが書いた文を含むので、MCP の入口には出さない。
  "GET /work-items/leftover-issues": { cli: true, mcp: "leftover_issues" },
  "GET /work-items/:id": both("get_work_item"),
  // `get_work_item` は、タスクと実行の記録を、1つの結果で返す。
  "GET /work-items/:id/runs": both("get_work_item"),
  "POST /work-items": both("add_work_item"),
  // タスクを足す前の確かめ。何も足さず、何も変えないので、エージェントが自分の止まりを外すことにならない。CLI と MCP の入口に出す。
  "POST /work-items/readiness": both("check_work_item"),
  // タスクの画像。端末では見せられず、MCP の入口は画像を受け渡さないので、画面だけに出す。
  "POST /work-items/with-images": screenOnly("item_images"),
  "GET /work-items/:id/images/:imageId": screenOnly("item_images"),
  "DELETE /work-items/:id/images/:imageId": screenOnly("item_images"),
  "PATCH /work-items/:id": both("update_work_item"),
  "DELETE /work-items/:id": both("delete_work_item"),
  "POST /work-items/:id/restore": both("restore_work_item"),
  "POST /work-items/:id/move": both("move_work_item"),
  "POST /work-items/:id/retry": both("retry_work_item"),
  "POST /work-items/:id/hold": both("hold_work_item"),
  "POST /work-items/:id/release": both("release_work_item"),
  "POST /work-items/:id/pause": both("pause_work_item"),
  "POST /work-items/:id/resume": both("resume_work_item"),
  "POST /work-items/:id/cancel": both("cancel_work_item"),
  "POST /work-items/:id/uncancel": both("uncancel_work_item"),

  // 最新の実行が使う VM の様子
  "GET /work-items/:id/sandbox": { cli: true, mcp: "run_sandbox" },

  // 実行ごとの、人の判断
  "GET /work-items/:id/runs/:runId/ci-files": screenOnly("push_gate"),
  "GET /work-items/:id/runs/:runId/ci-files/content": screenOnly("push_gate"),
  "POST /work-items/:id/runs/:runId/push-approval": screenOnly("push_gate"),
  "POST /work-items/:id/runs/:runId/requirements-approval":
    screenOnly("document_gate"),
  "POST /work-items/:id/runs/:runId/requirements-redo":
    screenOnly("document_gate"),
  "POST /work-items/:id/runs/:runId/design-approval":
    screenOnly("document_gate"),
  "POST /work-items/:id/runs/:runId/design-redo": screenOnly("document_gate"),
  "PATCH /work-items/:id/runs/:runId": screenOnly("close_reason"),
  // 実行のエージェントの出力。エージェントが読んだ秘密の値を含みうるので、画面だけに出す。
  "GET /work-items/:id/runs/:runId/log": screenOnly("agent_output"),
  // 実行の操作の録画。画面に出た秘密の値が写りうるので、画面だけに出す。
  "GET /work-items/:id/runs/:runId/recording": screenOnly("screen_recording"),
  // 設計に添えた、画面のモックアップの HTML。隔離した枠でだけ描くので、画面だけに出す。
  "GET /work-items/:id/runs/:runId/mockup": screenOnly("design_mockup"),

  // PR を閉じてやり直す。CLI は、画面と同じ立場で出す。MCP の入口には出さない。
  "POST /work-items/:id/close-and-retry": {
    cli: true,
    mcp: "closes_pull_request",
  },
  // PR を閉じて中止にする。分類は、PR を閉じてやり直すのと同じである。
  "POST /work-items/:id/close-and-cancel": {
    cli: true,
    mcp: "closes_pull_request",
  },

  // 調査とレビューの結果と、CI が失敗したか終わらないマージを、人が確かめて完了にする。CLI は、画面と同じ立場で出す。MCP の入口には出さない。
  "POST /work-items/:id/confirm": { cli: true, mcp: "human_confirmation" },

  // 入力待ちのタスクに、補足を渡して続ける。CLI は、画面と同じ立場で出す。MCP の入口には出さない。
  "POST /work-items/:id/continue": { cli: true, mcp: "human_input" },

  // 入力待ちのタスクを、変更不要で完了にする。CLI は、画面と同じ立場で出す。MCP の入口には出さない。
  "POST /work-items/:id/complete-no-change": {
    cli: true,
    mcp: "human_completion",
  },

  // マージの後に残った元の Issue を、閉じるか残すかを選ぶ。CLI は、人が選ぶ入口として出す。MCP の入口には出さない。
  "POST /work-items/:id/leftover-issue": {
    cli: true,
    mcp: "human_issue_decision",
  },

  // 投稿していないレビューを、人が押して、あとから GitHub に投稿する。CLI は、画面と同じ立場で出す。MCP の入口には出さない。
  "POST /work-items/:id/review-post": { cli: true, mcp: "human_review_post" },

  // 細かい指摘だけで省いた再レビューを、人が選んで始める。CLI は、画面と同じ立場で出す。MCP の入口には出さない。
  "POST /work-items/:id/rereview": {
    cli: true,
    mcp: "human_rereview_request",
  },

  // マージした PR の監査を、人が押して頼む。CLI は、画面と同じ立場で出す。MCP の入口には出さない。
  "POST /work-items/:id/audit": { cli: true, mcp: "human_audit_request" },

  // 元の Issue の変更の知らせを、確認済みにする。CLI は、画面と同じ立場で出す。MCP の入口には出さない。
  "POST /work-items/:id/issue-changes/ack": {
    cli: true,
    mcp: "human_issue_review",
  },

  // 修正依頼。CLI は、画面と同じ立場で出す。MCP の入口には出さない。
  "POST /work-items/:id/change-request": { cli: true, mcp: "human_request" },
  "DELETE /work-items/:id/change-request": { cli: true, mcp: "human_request" },
  // 衝突の解消の依頼は、修正依頼の1つである。エージェントが自分で作業を始められないよう、MCP の入口には出さない。
  "POST /work-items/:id/conflict-resolution": {
    cli: true,
    mcp: "human_request",
  },

  // ラベルを付けた Issue と PR を、次の間隔を待たずに読むよう頼む。読むのは、間隔ごとに読むものと同じで、設定が切れた種類は読まない。
  // ラベルを付けた直後に着手させたい監督のセッションが使うので、CLI と MCP の入口に出す。
  "POST /github-intake": both("read_github_now"),

  // プロダクトとリポジトリ。一覧(`GET /products`)だけが、外に出る。
  "GET /products": both("list_products"),
  "GET /repository-setups": screenOnly("dialog_hint"),
  "POST /products": screenOnly("catalog"),
  "GET /products/:id": screenOnly("catalog"),
  "PATCH /products/:id": screenOnly("catalog"),
  "PUT /products/:id/issue-label": screenOnly("catalog"),
  "PUT /products/:id/run-limits": screenOnly("run_limits"),
  "DELETE /products/:id": screenOnly("catalog"),
  "POST /products/:id/restore": screenOnly("catalog"),
  "POST /products/:id/repositories": screenOnly("catalog"),
  "DELETE /products/:id/repositories/:repositoryId": screenOnly("catalog"),
  "POST /products/:id/repositories/restore": screenOnly("catalog"),
  "PUT /products/:id/extension": screenOnly("catalog"),
  "POST /products/:id/extension/repository": screenOnly("catalog"),
  "DELETE /products/:id/extension": screenOnly("catalog"),
  "POST /products/:id/extension/check": screenOnly("catalog"),
  "GET /github/repositories": screenOnly("catalog"),
  "POST /products/:id/repositories/:repositoryId/repository-check":
    screenOnly("catalog"),
  "GET /scheduled-checks": screenOnly("scheduled_checks"),
  "GET /products/:id/scheduled-checks": screenOnly("scheduled_checks"),
  "POST /products/:id/scheduled-checks/refresh": screenOnly("scheduled_checks"),
  "PUT /products/:id/scheduled-checks": screenOnly("scheduled_checks"),
  "DELETE /products/:id/scheduled-checks/:checkId":
    screenOnly("scheduled_checks"),
  "POST /products/:id/scheduled-checks/:checkId/run":
    screenOnly("scheduled_checks"),

  // ファクトリー
  "GET /factory": both("get_factory_status"),
  "GET /metrics": both("get_metrics"),
  "GET /metrics/series": both("get_metrics_series"),
  // 失敗の繰り返しの報告。読むだけで、何も書かず、タスクも作らない。CLI と MCP の入口に出す。
  "GET /repeated-failures": both("get_repeated_failures"),
  // 監査の提案の一覧。読むだけだが、MCP の入口が見せない設定(マージした PR の監査)の結果で、題は監査のエージェントが書いた文なので、CLI にだけ出す。
  "GET /audit-proposals": { cli: true, mcp: "audit_proposals" },
  // 案1つと、案を挙げた指摘の文。画面の詳細だけが読む。CLI は、案を挙げた監査を `audits <番号>` で並べ、指摘の文は `show` で読む。
  "GET /audit-proposals/:number": {
    cli: "proposal_findings",
    mcp: "audit_proposals",
  },
  // 案から足すタスクの下書き。画面の「タスクにする」だけが読む。CLI には、案から足す入口がないので出さない。案は MCP の入口にも出さない。
  "GET /audit-proposals/:number/draft": {
    cli: "proposal_draft",
    mcp: "audit_proposals",
  },
  // 監査の提案の扱いを選ぶ。人の判断なので、CLI は画面と同じ立場で出し、MCP の入口には出さない。
  "PATCH /audit-proposals/:number": {
    cli: true,
    mcp: "human_audit_decision",
  },
  // 監査が見つけた不具合を読み、扱いを人が選ぶ。
  "GET /audit-defects": screenOnly("audit_defects"),
  "GET /audit-defects/:number": screenOnly("audit_defects"),
  "PATCH /audit-defects/:number": screenOnly("audit_defects"),
  // 設定の履歴。読むだけだが、MCP の入口が見せない設定の値(レビューの投稿、金額と時間の上限など)を含むので、CLI にだけ出す。
  "GET /setting-changes": { cli: true, mcp: "settings_history" },
  // 設定のうち、CLI が送るのは `autoRun` だけで、MCP の入口は止める(`stop_auto_run`)だけである。
  // 金額と時間の上限などの設定と、自動進行を入れる操作(MCP の入口だけ)は、画面に残す。
  "PATCH /factory/settings": { cli: true, mcp: tool("stop_auto_run") },
  // 更新の準備のために、新しい作業の開始を、期限つきで止める。使うのは `afktory update` だけで、サービスのポートへ直に呼ぶ(`AfkApi` は通らない)。
  // 進行中の実行は止めない。期限が来れば、自分で解ける。
  "PUT /factory/hold": { cli: "update_hold_cli", mcp: "update_hold_mcp" },
  "DELETE /factory/hold": { cli: "update_hold_cli", mcp: "update_hold_mcp" },
  // 画面の「更新する」。予約と取り消し。端末では `afktory update` が同じ更新を行う。どちらの入口にも出さない。
  "POST /factory/update": screenOnly("update_from_screen"),
  "DELETE /factory/update": screenOnly("update_from_screen"),
  "POST /away": screenOnly("away_curtain"),
  "POST /away/return": screenOnly("away_curtain"),
  "GET /away/last": screenOnly("away_curtain"),
  // 設定の「全般」の「データの場所」。絶対パスを返すので、画面だけに出す。
  "GET /data-location": screenOnly("local_paths"),
  "GET /data-location/usage": screenOnly("local_paths"),
  // 設定の「Docker」のページ。`afktory setup` も読むが、サービスのポートへ直に呼ぶ(`AfkApi` は通らない)。
  "GET /docker": { cli: "docker_state_cli", mcp: "docker_overview" },
  // 設定の「作業」の「effort」の行に添える、最近の実行で使われた値。
  "GET /recent-efforts": screenOnly("setting_hint"),
  // 設定の「上限」の「工程ごとの上限」に添える、最近の実績。
  "GET /stage-usage": screenOnly("stage_usage"),
  // アシスタント。答えは、1行に1つの JSON の流れで返す。
  "POST /assistant/questions": screenOnly("screen_chat"),
  // サインイン。はじめの2つは、アクセスキーの確かめの外にある。
  "POST /sign-in/open": screenOnly("sign_in"),
  "POST /sign-in/key": screenOnly("sign_in"),
  "POST /sign-in/codes": { cli: true, mcp: "sign_in_code" },

  // 登録したデバイス。許可すると、この Mac の外から操作できる端末が増えるので、画面だけに出す。
  "GET /phones": { cli: "phone_state_cli", mcp: "phones" },
  "POST /phones/registration": screenOnly("phones"),
  "DELETE /phones/registration": screenOnly("phones"),
  "POST /phones/registration/requests/:id/allow": screenOnly("phones"),
  "DELETE /phones/registration/requests/:id": screenOnly("phones"),
  "DELETE /phones/:id": screenOnly("phones"),
  "POST /presence": screenOnly("screen_presence"),
};

// デバイスの入口に出さない訳。
const PHONE_REASONS = {
  safeguard:
    "It changes how much a run may spend, what a run may do, or what it may push. A phone is easier to lose than the Mac, so loosening a safeguard stays on the Mac.",
  catalog:
    "It decides which repositories and commands the factory uses on the Mac.",
  this_mac: "It shows or changes the Mac itself.",
  key: "It hands out the key of the Mac, or lets another phone in. A phone that could call it would get out of its own limits.",
  no_screen:
    "No screen calls it, only the CLI and MCP do. Each call starts an agent, so it stays out of reach of a phone.",
} as const;

// デバイスの入口に出さない操作と、その訳。出す操作は `PHONE_ROUTES`(`src/server/presentation/phone-routes.ts`)にある。
const KEPT_FROM_PHONES: Readonly<Record<string, keyof typeof PHONE_REASONS>> = {
  "POST /work-items/:id/runs/:runId/push-approval": "safeguard",
  // 自動進行の入切だけは、デバイスの入口が本文を狭めて出す(`phone-api.ts`)。
  "PATCH /factory/settings": "safeguard",
  "PUT /products/:id/run-limits": "safeguard",
  "PUT /products/:id/scheduled-checks": "safeguard",
  "DELETE /products/:id/scheduled-checks/:checkId": "safeguard",
  "POST /products/:id/scheduled-checks/:checkId/run": "safeguard",
  "POST /products/:id/scheduled-checks/refresh": "catalog",
  "POST /products": "catalog",
  "PATCH /products/:id": "catalog",
  "DELETE /products/:id": "catalog",
  "POST /products/:id/restore": "catalog",
  "PUT /products/:id/issue-label": "catalog",
  "POST /products/:id/repositories": "catalog",
  "DELETE /products/:id/repositories/:repositoryId": "catalog",
  "POST /products/:id/repositories/restore": "catalog",
  "POST /products/:id/repositories/:repositoryId/repository-check": "catalog",
  "PUT /products/:id/extension": "catalog",
  "POST /products/:id/extension/repository": "catalog",
  "DELETE /products/:id/extension": "catalog",
  "POST /products/:id/extension/check": "catalog",
  "GET /github/repositories": "catalog",
  "PUT /factory/hold": "this_mac",
  "DELETE /factory/hold": "this_mac",
  "POST /factory/update": "this_mac",
  "DELETE /factory/update": "this_mac",
  "GET /data-location": "this_mac",
  "GET /data-location/usage": "this_mac",
  "GET /docker": "this_mac",
  "POST /sign-in/open": "key",
  "POST /sign-in/key": "key",
  "POST /sign-in/codes": "key",
  "GET /phones": "key",
  "POST /phones/registration": "key",
  "DELETE /phones/registration": "key",
  "POST /phones/registration/requests/:id/allow": "key",
  "DELETE /phones/registration/requests/:id": "key",
  "DELETE /phones/:id": "key",
  "POST /presence": "this_mac",
  "POST /work-items/readiness": "no_screen",
};

// 本番のコードは動かさない。ルートの一覧を読むためだけに、アプリを作る。
function unused(): never {
  throw new Error("This use case must not run in the entry parity test.");
}

const API_USE_CASES: ApiUseCases = {
  addWorkItem: unused,
  addWorkItemWithImages: unused,
  readWorkItemImage: unused,
  getDockerOverview: unused,
  removeWorkItemImage: unused,
  answerQuestion: unused,
  checkWorkItemReadiness: unused,
  listWorkItems: unused,
  listFinishedWorkItems: unused,
  listFinishedWorks: unused,
  listOpenMatches: unused,
  savedFilters: { list: unused, add: unused, update: unused, remove: unused },
  listLeftoverIssues: unused,
  getWorkItem: unused,
  updateWorkItem: unused,
  deleteWorkItem: unused,
  restoreWorkItem: unused,
  moveWorkItem: unused,
  addProduct: unused,
  listProducts: unused,
  listRepositorySetups: unused,
  getProduct: unused,
  renameProduct: unused,
  setProductIssueLabel: unused,
  setProductRunLimits: unused,
  deleteProduct: unused,
  restoreProduct: unused,
  addRepository: unused,
  removeRepository: unused,
  restoreRepository: unused,
  setProductExtension: unused,
  createExtensionRepository: unused,
  clearProductExtension: unused,
  recheckProductExtension: unused,
  recheckRepository: unused,
  listAllScheduledChecks: unused,
  listScheduledChecks: unused,
  refreshScheduledChecks: unused,
  saveScheduledCheck: unused,
  deleteScheduledCheck: unused,
  requestScheduledCheck: unused,
  listRepositoryCandidates: unused,
  getFactory: unused,
  getMetrics: unused,
  getMetricsSeries: unused,
  getRepeatedFailures: unused,
  getAuditProposals: unused,
  getAuditProposal: unused,
  getAuditProposalDraft: unused,
  setAuditProposalTreatment: unused,
  getAuditDefects: unused,
  getAuditDefect: unused,
  setAuditDefectTreatment: unused,
  listSettingChanges: unused,
  updateFactorySettings: unused,
  setFactoryHold: unused,
  clearFactoryHold: unused,
  reserveUpdate: unused,
  cancelUpdate: unused,
  signIn: {
    openScreen: unused,
    issueCode: unused,
    exchange: unused,
  },
  phones: {
    view: unused,
    start: unused,
    stop: unused,
    allow: unused,
    refuse: unused,
    remove: unused,
    tunnelCommand: unused,
  },
  readGithubNow: unused,
  startAway: unused,
  noteScreenUse: unused,
  returnFromAway: unused,
  getLastAway: unused,
  getDataLocation: unused,
  getWorkspaceUsage: unused,
  getRecentEfforts: unused,
  getStageUsage: unused,
  listRuns: unused,
  retryWorkItem: unused,
  closeAndRetryWorkItem: unused,
  closeAndCancelWorkItem: unused,
  confirmWorkItem: unused,
  requestReviewPost: unused,
  requestRereview: unused,
  requestMergedAudit: unused,
  acknowledgeIssueChanges: unused,
  continueWorkItem: unused,
  completeNoChange: unused,
  decideLeftoverIssue: unused,
  pauseWorkItem: unused,
  holdWorkItem: unused,
  releaseWorkItem: unused,
  resumeWorkItem: unused,
  cancelWorkItem: unused,
  uncancelWorkItem: unused,
  listCiFiles: unused,
  readCiFile: unused,
  readWorkLog: unused,
  getRunSandbox: unused,
  readRecording: unused,
  readDesignMockup: unused,
  approvePush: unused,
  approveGateDocument: unused,
  redoGateDocument: unused,
  recordCloseReason: unused,
  requestChanges: unused,
  requestConflictResolution: unused,
  withdrawChangeRequest: unused,
};

const MCP_USE_CASES: McpUseCases = {
  ...API_USE_CASES,
  addWorkItem: unused,
  // 道具の一覧を作るときに読まれるので、答える。
  openItemLimit: () => 20,
  getRepeatedFailuresByKind: unused,
  stopAutoRun: unused,
  findWorkItemIdByNumber: unused,
  isAlreadyDone: unused,
};

const ROW_FILE = "src/entry-parity.medium.test.ts";

// ルートは `METHOD /path` で指す。`/api` は、すべてのルートに付くので除く。
function routeKey(method: string, path: string): string {
  return `${method} ${path.replace(/^\/api(?=\/)/, "")}`;
}

// `createApi` が持つ、すべてのルート。middleware(`ALL`)は除き、検証の middleware が重ねる同じ行は1つにする。
function apiRoutes(): Set<string> {
  const keys = createApi(API_USE_CASES)
    .routes.filter((route) => route.method !== "ALL")
    .map((route) => routeKey(route.method, route.path));
  return new Set(keys);
}

const HOST = { Host: "127.0.0.1:23500" };

const toolList = z.object({
  result: z.object({
    tools: z.array(
      z.object({
        name: z.string(),
        annotations: z.object({
          readOnlyHint: z.boolean().optional(),
          destructiveHint: z.boolean().optional(),
          openWorldHint: z.boolean().optional(),
        }),
      }),
    ),
  }),
});

type ListedTool = z.infer<typeof toolList>["result"]["tools"][number];

// 本物の MCP の入口に `tools/list` を送って得た、ツールの名前と合図。
async function mcpToolEntries(): Promise<ListedTool[]> {
  const response = await createMcp(MCP_USE_CASES).request("/mcp", {
    method: "POST",
    headers: {
      ...HOST,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/list",
      params: {},
    }),
  });
  return toolList.parse(await response.json()).result.tools;
}

// 本物の MCP の入口に `tools/list` を送って得た、ツールの名前。
async function mcpTools(): Promise<Set<string>> {
  return new Set((await mcpToolEntries()).map((entry) => entry.name));
}

const ID = "0192ce07-8c4f-7d66-afec-2482b5c9b03c";

// 提案の番号。送った要求のパスから、ルートの `:number` に戻すのに使う。
const PROPOSAL_NUMBER = 3;

// `act` が取る操作は、すべて呼ぶ。操作を足すと、型の検査がここの不足を知らせる。
const ACTS: Readonly<Record<ItemAction, (api: AfkApi) => Promise<unknown>>> = {
  retry: (api) => api.act("retry", ID),
  hold: (api) => api.act("hold", ID),
  release: (api) => api.act("release", ID),
  pause: (api) => api.act("pause", ID),
  resume: (api) => api.act("resume", ID),
  cancel: (api) => api.act("cancel", ID),
  uncancel: (api) => api.act("uncancel", ID),
};

// `AfkApi` のすべてのメソッドを呼ぶ。メソッドを足すと、型の検査がここの不足を知らせる。
// 呼んだ結果は見ない。送った要求だけを見る。
const CALLS: Readonly<{
  [Method in keyof AfkApi]: (api: AfkApi) => Promise<unknown>;
}> = {
  listWorkItems: (api) => api.listWorkItems(),
  listFinishedWorkItems: (api) =>
    api.listFinishedWorkItems({ limit: 50, productId: undefined }),
  listLeftoverIssues: (api) => api.listLeftoverIssues(),
  getWorkItem: (api) => api.getWorkItem(ID),
  listRuns: (api) => api.listRuns(ID),
  getRunSandbox: (api) => api.getRunSandbox(ID),
  addWorkItem: (api) =>
    api.addWorkItem(
      {
        title: "t",
        kind: "feature",
        description: "",
        productId: null,
        repository: null,
      },
      false,
    ),
  checkWorkItemReadiness: (api) =>
    api.checkWorkItemReadiness({
      title: "t",
      kind: "feature",
      description: "",
      productId: null,
      repository: null,
    }),
  updateWorkItem: (api) => api.updateWorkItem(ID, { title: "t" }),
  moveWorkItem: (api) => api.moveWorkItem(ID, null),
  deleteWorkItem: (api) => api.deleteWorkItem(ID),
  restoreWorkItem: (api) => api.restoreWorkItem(ID),
  act: (api) =>
    Promise.all(Object.values(ACTS).map((call) => ignoreFailure(call(api)))),
  closeAndRetry: (api) => api.closeAndRetry(ID, "approach", 7),
  closeAndCancel: (api) => api.closeAndCancel(ID, "approach", 7),
  confirm: (api) => api.confirm(ID, ID),
  requestAudit: (api) => api.requestAudit(ID),
  requestReviewPost: (api) => api.requestReviewPost(ID, ID),
  requestRereview: (api) => api.requestRereview(ID),
  continueWorkItem: (api) => api.continueWorkItem(ID, ID, "Use the second."),
  completeNoChange: (api) => api.completeNoChange(ID, ID, true),
  decideLeftoverIssue: (api) => api.decideLeftoverIssue(ID, "close"),
  requestChanges: (api) => api.requestChanges(ID, "Rename the helper."),
  acknowledgeIssueChanges: (api) =>
    api.acknowledgeIssueChanges(ID, "2026-12-10T10:00:00.000Z"),
  withdrawChangeRequest: (api) => api.withdrawChangeRequest(ID),
  resolveConflict: (api) => api.resolveConflict(ID),
  listProducts: (api) => api.listProducts(),
  getFactory: (api) => api.getFactory(),
  getMetrics: (api) => api.getMetrics({ since: undefined, until: undefined }),
  getMetricsSeries: (api) =>
    api.getMetricsSeries({ since: "2026-12-01", until: undefined, by: "day" }),
  getRepeatedFailures: (api) =>
    api.getRepeatedFailures({
      since: undefined,
      until: undefined,
      claudeCodeVersion: undefined,
    }),
  getAuditProposals: (api) =>
    api.getAuditProposals({ since: undefined, until: undefined }),
  setAuditProposalTreatment: (api) =>
    api.setAuditProposalTreatment(PROPOSAL_NUMBER, "accepted"),
  listSettingChanges: (api) =>
    api.listSettingChanges({ since: undefined, until: undefined, limit: 50 }),
  setAutoRun: (api) => api.setAutoRun(true),
  readGithubNow: (api) => api.readGithubNow(),
  createSignInCode: (api) => api.createSignInCode(),
};

// 偽の応答は 500 で、メソッドは想定外の応答として投げる。送った要求は記録済みなので、投げた失敗は捨てる。
async function ignoreFailure(call: Promise<unknown>): Promise<void> {
  await call.catch(() => undefined);
}

// `AfkApi` の、すべてのメソッドが送る要求。本物の `createClient` を、要求を記録する偽の HTTP で動かす。
async function afkApiRequests(): Promise<Set<string>> {
  const seen = new Set<string>();
  const transport: Transport = async (input, init) => {
    const request = new Request(input, init);
    const { pathname } = new URL(request.url);
    seen.add(
      routeKey(
        request.method,
        pathname
          .replaceAll(ID, ":id")
          .replace(
            `/audit-proposals/${PROPOSAL_NUMBER}`,
            "/audit-proposals/:number",
          ),
      ),
    );
    return new Response(null, { status: 500 });
  };
  const api = createClient("http://127.0.0.1:23500", transport, {
    read: 1000,
    write: 1000,
    slow: 1000,
  });
  for (const call of Object.values(CALLS)) {
    await ignoreFailure(call(api));
  }
  return seen;
}

// `wanted` のうち、`have` にないもの。
function absent(wanted: Iterable<string>, have: ReadonlySet<string>): string[] {
  return [...wanted].filter((item) => !have.has(item)).toSorted();
}

function rowsWhere(wanted: (row: Row) => boolean): Set<string> {
  return new Set(
    Object.entries(OPERATIONS)
      .filter(([, row]) => wanted(row))
      .map(([key]) => key),
  );
}

function mcpToolOf(row: Row): string | undefined {
  return typeof row.mcp === "object" ? row.mcp.tool : undefined;
}

function toolsOfRows(): Set<string> {
  const names = Object.values(OPERATIONS).flatMap((row) => {
    const name = mcpToolOf(row);
    return name === undefined ? [] : [name];
  });
  return new Set(names);
}

const SEE = "See docs/development/entries.md.";

describe("absent", () => {
  test("lists what is wanted but not had, in order", () => {
    expect(absent(["b", "a", "c"], new Set(["c"]))).toEqual(["a", "b"]);
  });
});

describe("the three entries (screen, the CLI, MCP)", () => {
  test("every route of the API is classified in OPERATIONS", () => {
    const problems = absent(apiRoutes(), new Set(Object.keys(OPERATIONS))).map(
      (route) =>
        `The API has the route "${route}", but OPERATIONS has no row for it. Add the row to OPERATIONS in ${ROW_FILE}: both("<MCP tool>") if the CLI and the MCP entry expose it, or screenOnly("<reason>") if only the screen has it. ${SEE}`,
    );

    expect(problems).toEqual([]);
  });

  test("OPERATIONS has no row for a route that the API lacks", () => {
    const problems = absent(Object.keys(OPERATIONS), apiRoutes()).map(
      (route) =>
        `OPERATIONS has a row for "${route}", but the API has no such route. Remove or rename the row in ${ROW_FILE}. ${SEE}`,
    );

    expect(problems).toEqual([]);
  });

  test("every tool of the MCP entry belongs to a row of OPERATIONS", async () => {
    const problems = absent(await mcpTools(), toolsOfRows()).map(
      (name) =>
        `The MCP entry has the tool "${name}", but no row of OPERATIONS names it. Put mcp: tool("${name}") in the row of the operation that the tool performs in ${ROW_FILE}. ${SEE}`,
    );

    expect(problems).toEqual([]);
  });

  test("every tool that OPERATIONS names exists in the MCP entry", async () => {
    const problems = absent(toolsOfRows(), await mcpTools()).map(
      (name) =>
        `OPERATIONS says that the MCP entry has the tool "${name}", but it has no such tool. Register the tool in src/server/presentation/mcp.ts, or give the row a reason in ${ROW_FILE}. ${SEE}`,
    );

    expect(problems).toEqual([]);
  });

  test("the CLI calls only the routes that OPERATIONS gives to the CLI", async () => {
    const problems = absent(
      await afkApiRequests(),
      rowsWhere((row) => row.cli === true),
    ).map(
      (route) =>
        `AfkApi (src/cli/client.ts) calls "${route}", but OPERATIONS keeps that route from the CLI. Remove the call, or set cli: true in the row in ${ROW_FILE} (and mcp, if agents need it too). ${SEE}`,
    );

    expect(problems).toEqual([]);
  });

  test("the CLI calls every route that OPERATIONS gives to the CLI", async () => {
    const problems = absent(
      rowsWhere((row) => row.cli === true),
      await afkApiRequests(),
    ).map(
      (route) =>
        `OPERATIONS says that the CLI exposes "${route}", but AfkApi (src/cli/client.ts) never calls it. Add a method to AfkApi and to CALLS in ${ROW_FILE}, or give the row a reason. ${SEE}`,
    );

    expect(problems).toEqual([]);
  });
});

const REPOSITORY_ROOT = join(import.meta.dir, "..");

const TOOL_ROW = /^\| `([a-z_]+)`/gm;

// docs/reference/mcp.md の「ツール」の下の、`###` の見出し。
const TOOL_HEADINGS = {
  readOnly: "読むだけのツール",
  outward: "実行や GitHub に届くツール",
  write: "書き込むツール",
  destructive: "消すか、止めるツール",
} as const;

// 利用者向けの文書の、`heading` の見出しから `stop` の見出しの手前まで。どちらかの見出しがなければ、例外で止める(表が空のまま、検査が通るのを防ぐ)。
async function guideSection(
  file: string,
  heading: string,
  stop: string,
): Promise<string> {
  const text = await Bun.file(join(REPOSITORY_ROOT, file)).text();
  const start = text.indexOf(`\n${heading}\n`);
  const end = text.indexOf(`\n${stop}\n`, start + 1);
  if (start < 0 || end < 0) {
    throw new Error(
      `${file} must have the headings "${heading}" and "${stop}" in this order. The tests of the guides read the tables between them.`,
    );
  }
  return text.slice(start, end);
}

// 文書の `###` の見出しごとに、見出しの文を表の1列目のツールの名前へ対応させる。見出しの前の文は除く。
function toolsByHeading(section: string): Map<string, Set<string>> {
  const groups = new Map<string, Set<string>>();
  for (const part of section.split(/^### /m).slice(1)) {
    const [heading = "", ...body] = part.split("\n");
    groups.set(heading.trim(), namesInTable(body.join("\n"), TOOL_ROW));
  }
  return groups;
}

// 合図が決める、ツールを載せる見出し。読むだけ、消す、外に出る、のどれでもなければ、書き込む。
function headingOf(annotations: ListedTool["annotations"]): string {
  if (annotations.readOnlyHint === true) return TOOL_HEADINGS.readOnly;
  if (annotations.destructiveHint === true) return TOOL_HEADINGS.destructive;
  if (annotations.openWorldHint === true) return TOOL_HEADINGS.outward;
  return TOOL_HEADINGS.write;
}

// 文書の表の1列目から、`pattern` が取り出す名前を集める。
function namesInTable(section: string, pattern: RegExp): Set<string> {
  const names = Array.from(section.matchAll(pattern)).flatMap((match) =>
    match[1] === undefined ? [] : [match[1]],
  );
  return new Set(names);
}

describe("the guides list what the entries have", () => {
  test("docs/reference/mcp.md lists every tool of the MCP entry", async () => {
    const section = await guideSection(
      "docs/reference/mcp.md",
      "## ツール",
      "## 入力と結果の決まり",
    );

    const problems = absent(
      await mcpTools(),
      namesInTable(section, TOOL_ROW),
    ).map(
      (name) =>
        `The MCP entry has the tool "${name}", but the tables of "ツール" in docs/reference/mcp.md do not list it. Add a row.`,
    );

    expect(problems).toEqual([]);
  });

  test("docs/reference/mcp.md lists no tool that the MCP entry lacks", async () => {
    const section = await guideSection(
      "docs/reference/mcp.md",
      "## ツール",
      "## 入力と結果の決まり",
    );

    const problems = absent(
      namesInTable(section, TOOL_ROW),
      await mcpTools(),
    ).map(
      (name) =>
        `docs/reference/mcp.md lists the tool "${name}", but the MCP entry has no such tool. Remove or rename the row.`,
    );

    expect(problems).toEqual([]);
  });

  test("docs/reference/mcp.md puts every tool under the heading that its annotations give", async () => {
    const section = await guideSection(
      "docs/reference/mcp.md",
      "## ツール",
      "## 入力と結果の決まり",
    );
    const groups = toolsByHeading(section);

    const problems = (await mcpToolEntries()).flatMap((tool) => {
      const wanted = headingOf(tool.annotations);
      const found = [...groups]
        .filter(([, names]) => names.has(tool.name))
        .map(([heading]) => heading);
      return found.length === 1 && found[0] === wanted
        ? []
        : [
            `The annotations of the tool "${tool.name}" put it under "### ${wanted}" in docs/reference/mcp.md, but it sits under ${found.map((heading) => `"### ${heading}"`).join(", ") || "no heading"}. Move the row, or fix the annotations in src/server/presentation/mcp.ts.`,
          ];
    });

    expect(problems).toEqual([]);
  });

  test("docs/reference/cli.md lists every command of the CLI", async () => {
    const section = await guideSection(
      "docs/reference/cli.md",
      "## コマンド",
      "### オプションの短い名前",
    );

    const problems = absent(
      COMMANDS.map((command) => command.name),
      namesInTable(section, /^\| `afktory ([a-z-]+)/gm),
    ).map(
      (name) =>
        `afktory has the command "${name}", but the tables of "コマンド" in docs/reference/cli.md do not list it. Add a row.`,
    );

    expect(problems).toEqual([]);
  });

  test("docs/reference/cli.md lists no command that the CLI lacks", async () => {
    const section = await guideSection(
      "docs/reference/cli.md",
      "## コマンド",
      "### オプションの短い名前",
    );

    const problems = absent(
      namesInTable(section, /^\| `afktory ([a-z-]+)/gm),
      new Set(COMMANDS.map((command) => command.name)),
    ).map(
      (name) =>
        `docs/reference/cli.md lists the command "${name}", but the CLI has no such command. Remove or rename the row.`,
    );

    expect(problems).toEqual([]);
  });
});

describe("the entry for phones", () => {
  const FILE = "src/server/presentation/phone-routes.ts";

  test("every route of the API is either given to phones or kept from them", () => {
    const decided = new Set([
      ...PHONE_ROUTES,
      ...Object.keys(KEPT_FROM_PHONES),
    ]);
    const problems = absent(apiRoutes(), decided).map(
      (route) =>
        `The API has the route "${route}", and phones do not reach it yet. Add it to PHONE_ROUTES in ${FILE}, or to KEPT_FROM_PHONES in ${ROW_FILE} with a reason. ${SEE}`,
    );

    expect(problems).toEqual([]);
  });

  test("no route is both given and kept, and none is left over", () => {
    const both = Object.keys(KEPT_FROM_PHONES).filter((route) =>
      PHONE_ROUTES.has(route),
    );
    const gone = absent(
      [...PHONE_ROUTES, ...Object.keys(KEPT_FROM_PHONES)],
      apiRoutes(),
    );

    expect({ both, gone }).toEqual({ both: [], gone: [] });
  });

  // 表だけでなく、組み上がった入口に、鍵を持つデバイスとして実際に要求を送る。
  test("a registered phone reaches exactly the given routes", async () => {
    const id = "0192ce07-8c4f-7d66-afec-2482b5c9b03c";
    const phoneApi = createPhoneApi(API_USE_CASES, {
      entry: () => ({ host: "mac.example.ts.net", login: "owner" }),
      access: () => "phone",
      registration: { ask: unused, collect: unused },
      remove: unused,
      push: { publicKey: unused, subscribe: unused, unsubscribe: unused },
      streams: { follow: (_id, response) => response },
      // 届いた操作は、`unused` が投げて 500 になる。
      logError: () => undefined,
    });
    const reached: string[] = [];
    for (const route of apiRoutes()) {
      const [method = "", path = ""] = route.split(" ");
      const response = await phoneApi.request(
        `/api${path.replace(":number", "1").replaceAll(/:[A-Za-z]+/g, id)}`,
        {
          method,
          headers: {
            "X-Forwarded-Host": "mac.example.ts.net",
            "Tailscale-User-Login": "owner",
            Origin: "https://mac.example.ts.net",
            Authorization: "Bearer key",
            "Content-Type": path.endsWith("/with-images")
              ? "multipart/form-data; boundary=x"
              : "application/json",
          },
          ...(method !== "GET" && { body: "{}" }),
        },
      );
      if (response.status !== 404) reached.push(route);
    }

    // 自動進行の入切だけは、本文を狭めて届く。空の本文は、400 で断る。
    const given = [...PHONE_ROUTES, "PATCH /factory/settings"];
    expect(reached.toSorted()).toEqual(given.toSorted());
  });
});
