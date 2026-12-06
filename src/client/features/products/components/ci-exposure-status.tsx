import { TriangleAlertIcon } from "lucide-react";
import { AnimatePresence, useIsPresent } from "motion/react";
import { type ReactNode, useState } from "react";

import { ExternalLink } from "@/client/components/external-link";
import { PendingLabel } from "@/client/components/form-feedback";
import { HeightReveal } from "@/client/components/height-reveal";
import { Phrases } from "@/client/components/phrases";
import { StateSwap } from "@/client/components/state-swap";
import type {
  CiChoice,
  CiFinding,
  RepositorySummary,
} from "@/client/features/products/api/products-api";
import { AcceptCiExposureDialog } from "@/client/features/products/components/accept-ci-exposure-dialog";
import {
  CiFindingList,
  CiText,
} from "@/client/features/products/components/ci-finding-list";
import {
  RowNotice,
  RowNoticeButton,
} from "@/client/features/products/components/row-notice";
import { RowStatusLine } from "@/client/features/products/components/row-status-line";
import { RowTextButton } from "@/client/features/products/components/row-text-button";
import { useCiExposure } from "@/client/features/products/hooks/use-ci-exposure";
import {
  CI_ACCEPTED_TEXT,
  CI_CHANGE_CHOICE_TEXT,
  CI_EXPOSURE_GUIDANCE,
  CI_EXPOSURE_TITLE,
  CI_HELD_TEXT,
  CI_UNCHECKED_TEXT,
  ciAcceptedAtText,
  ciAcceptLabel,
  ciChangeChoiceLabel,
  ciRecheckLabel,
} from "@/client/features/products/lib/ci-exposure-text";
import { githubUrl } from "@/client/lib/github-repository";
import { cn } from "@/client/lib/utils";

// 出ていく間の表示は、触れなくする。押したボタンが消える前に、フォーカスが行き場を失ったと分かるようにするため(`isFocusLost`)。
function CiPresence({ children }: { children: ReactNode }) {
  const present = useIsPresent();
  return (
    <div aria-hidden={present ? undefined : true} inert={!present}>
      {children}
    </div>
  );
}

/**
 * 登録済みのリポジトリの行の下に出す、CI の状態。
 *
 * 判断が要るときは、帯(`RowNotice`)に、見つかったもの、直し方、「分かったうえで進める」と「確かめ直す」を出す。
 * 受け入れ済みと止めて進めているときは小さな文(`RowStatusLine`)を出し、押すと、受け入れたもの、日時、「確かめ直す」、「進め方を変える」が開く。
 * 「進め方を変える」は、同じダイアログを、今の進め方を選んだ状態で開く。同じ進め方のまま「進める」を押したら、何も送らずに閉じる。
 * まだ調べていないときは、そのことと「確かめ直す」を出す。安全なら何も出さない。
 * 確かめ直せなかったときは、理由の文を添える。
 * 出入りと高さの変化は、高さごと動かす(`HeightReveal`)。状態が替わったら、前の表示を一度に置き換え、新しい表示がその場で現れる。
 * 画面を開いたときと読み直したときは、変わっていない表示を動かさない。
 */
export function CiExposureStatus({
  productId,
  repository,
}: {
  productId: string;
  repository: RepositorySummary;
}) {
  const ci = useCiExposure(productId, repository);
  const { fullName } = repository;
  const { state, findings, findingsKey, acceptedAt } = repository.ci;
  // ダイアログが見せる見つかったもの、送る鍵、選び方は、開いた時点のものに固定する。開いている間に状態が替わっても、見せたものだけを受け入れるため。
  // `current` は開いた時点の進め方。新しく受け入れるときは null。同じ進め方のまま「進める」を押したら、何も送らずに閉じる。
  const [shown, setShown] = useState<{
    readonly findings: readonly CiFinding[];
    readonly findingsKey: string;
    readonly choice: CiChoice;
    readonly current: CiChoice | null;
  }>({ findings, findingsKey, choice: "hold_ci_files", current: null });
  // 開閉の状態は、ここで持つ。進め方を変えて、受け入れ済みと止めて進めているの間で替わっても、開いたまま残すため。
  const [decidedOpen, setDecidedOpen] = useState(false);
  // 開いたまま残すのは、受け入れ済みと止めて進めているの間で替わるときだけである。
  // ほかの状態を通ったら閉じる。次に受け入れたとき、閉じた行から始め、フォーカスが行のリンクへ移るため。
  const decided = state === "accepted" || state === "held";
  if (!decided && decidedOpen) setDecidedOpen(false);
  const openDialog = (current: CiChoice | null) => {
    setShown({
      findings,
      findingsKey,
      choice: current ?? "hold_ci_files",
      current,
    });
    ci.dialog.setOpen(true);
  };
  // 確かめ直している表示は、待ちが少し続いたときだけ出す(`pending`)。
  const recheck = (
    <RowTextButton
      key="recheck"
      onClick={ci.recheck}
      aria-label={ciRecheckLabel(fullName)}
      aria-busy={ci.checking || undefined}
    >
      <PendingLabel pending={ci.pending}>確かめ直す</PendingLabel>
    </RowTextButton>
  );
  // 読み上げの領域は、理由の前から置いておく。文がないときは、場所を取らない。
  const failure = (
    <p
      role="alert"
      className={cn(
        "text-pretty text-destructive",
        ci.failure !== undefined &&
          (state === "needs_decision" ? "pt-2" : "pt-1.5"),
      )}
    >
      {ci.failure !== undefined && <Phrases text={ci.failure} />}
    </p>
  );
  return (
    <>
      <AnimatePresence initial={false}>
        {state !== "safe" && (
          <HeightReveal key="ci">
            <CiPresence>
              {/* 受け入れ済みと止めて進めているの間では、置き換えない。替わるのは文だけで、RowStatusLine が文だけを置き換えるため。 */}
              <StateSwap swapKey={state === "held" ? "accepted" : state}>
                {state === "needs_decision" && (
                  <RowNotice
                    icon={TriangleAlertIcon}
                    title={CI_EXPOSURE_TITLE}
                    actions={
                      <>
                        <RowNoticeButton
                          aria-label={ciAcceptLabel(fullName)}
                          data-ci-accept={fullName}
                          onClick={() => openDialog(null)}
                        >
                          分かったうえで進める
                        </RowNoticeButton>
                        {recheck}
                      </>
                    }
                    message={failure}
                  >
                    <CiFindingList findings={findings} bullets={false} />
                    <p className="mt-2 text-muted-foreground">
                      <CiText parts={CI_EXPOSURE_GUIDANCE} />{" "}
                      <ExternalLink
                        href={`${githubUrl(fullName)}/settings/actions`}
                      >
                        Actions の設定
                      </ExternalLink>
                    </p>
                  </RowNotice>
                )}
                {decided && (
                  <RowStatusLine
                    text={state === "held" ? CI_HELD_TEXT : CI_ACCEPTED_TEXT}
                    details={{
                      open: decidedOpen,
                      onOpenChange: setDecidedOpen,
                      body: (
                        <CiFindingList findings={findings} bullets={false} />
                      ),
                      parts: [
                        acceptedAt === null
                          ? null
                          : ciAcceptedAtText(acceptedAt),
                        recheck,
                        // ダイアログを閉じた後のフォーカスの目印(`data-ci-accept`)を持つ。
                        <RowTextButton
                          key="change-choice"
                          onClick={() =>
                            openDialog(
                              state === "held" ? "hold_ci_files" : "accept",
                            )
                          }
                          aria-label={ciChangeChoiceLabel(fullName)}
                          data-ci-accept={fullName}
                        >
                          {CI_CHANGE_CHOICE_TEXT}
                        </RowTextButton>,
                      ],
                    }}
                    message={failure}
                  />
                )}
                {state === "unchecked" && (
                  <RowStatusLine
                    text={CI_UNCHECKED_TEXT}
                    actions={[recheck]}
                    message={failure}
                  />
                )}
              </StateSwap>
            </CiPresence>
          </HeightReveal>
        )}
      </AnimatePresence>
      {/* 開いている間に状態が替わっても、ダイアログを途中で外さないよう、いつも置く。 */}
      <AcceptCiExposureDialog
        findings={shown.findings}
        choice={shown.choice}
        onChoiceChange={(choice) =>
          setShown((current) => ({ ...current, choice }))
        }
        dialog={ci.dialog}
        onConfirm={() => {
          if (shown.choice !== shown.current) {
            ci.accept(shown.findingsKey, shown.choice);
          }
        }}
        onConfirmedClose={ci.focusAfterAccept}
      />
    </>
  );
}
