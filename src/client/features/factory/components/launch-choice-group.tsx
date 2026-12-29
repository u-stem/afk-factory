import { AnimatePresence } from "motion/react";
import { type ReactNode, useId } from "react";

import { BelowFieldReveal } from "@/client/components/form-feedback";
import { HeightReveal } from "@/client/components/height-reveal";
import { Phrases } from "@/client/components/phrases";
import { SettingGroup } from "@/client/components/setting-group";
import { SETTING_ROW_BELOW, SettingRow } from "@/client/components/setting-row";
import type { RecentEfforts } from "@/client/features/factory/api/recent-efforts-api";
import { LaunchSelect } from "@/client/features/factory/components/launch-select";
import {
  BASE_NOTE,
  EFFORT_ROWS,
  effortOptions,
  type LaunchChoices,
  modelOptions,
  recentEffortsNote,
  selectName,
  selectValue,
  shownRows,
} from "@/client/features/factory/lib/launch-choice";

type Props = {
  choices: LaunchChoices;
  onChoose: (key: keyof LaunchChoices, raw: string) => void;
};

/** 1つの選択欄の行。行の名前が、選択欄の名札になる。 */
function ChoiceRow({
  row,
  options,
  description,
  below,
  choices,
  onChoose,
}: Props & {
  row: {
    readonly key: keyof LaunchChoices;
    readonly label: string;
    readonly nameSuffix: string;
  };
  options: readonly { readonly value: string; readonly label: string }[];
  description?: string;
  below?: ReactNode;
}) {
  const titleId = useId();
  const selectId = useId();
  return (
    <SettingRow
      labelId={titleId}
      title={selectName(row)}
      description={description}
      control={{ id: selectId, disabled: false }}
    >
      <LaunchSelect
        id={selectId}
        value={selectValue(choices, row.key)}
        options={options}
        onChoose={(raw) => onChoose(row.key, raw)}
      />
      {below !== undefined && <div className={SETTING_ROW_BELOW}>{below}</div>}
    </SettingRow>
  );
}

/** 選択欄の下に、高さごと出入りする添え書き。 */
function BelowNote({ text }: { text: string | undefined }) {
  return (
    <BelowFieldReveal show={text !== undefined}>
      <p className="pt-2 text-note text-pretty text-muted-foreground">
        {text !== undefined && <Phrases text={text} />}
      </p>
    </BelowFieldReveal>
  );
}

/**
 * 起動のモデルと effort のまとまり。選択欄を、1行に1つずつ並べる。
 *
 * 作業ごと(要件と設計、レビュー、PR の本文と回答、進め方の判断)のモデルの行は、基本を選んでいる間だけ、基本の下に足す。押せない見た目では並べない。
 * 基本は、多くの人が選ぶ1つの選択で、作業ごとの選び方は、その次の段である。
 * 足すときは、高さごと現れ(`HeightReveal`)、下の行を飛ばさない。ページを開いたときは動かさない(`initial={false}`)。
 * 基本が「指定しない」の間だけ、最近の実行で使われた effort を、基本の行に添える。レビューの値を言っていると読ませないため、レビューの行には置かない。
 * モデルと effort の名前は、記録の送り手が書くので、文字としてだけ出す。
 * `recentEfforts` は、effort を指定していない最近の実行で使われた値。一度も読めていなければ null。
 */
export function LaunchChoiceGroup({
  choices,
  onChoose,
  recentEfforts,
}: Props & { recentEfforts: RecentEfforts | null }) {
  const [base, ...overrides] = shownRows(choices);
  const [baseEffort, reviewEffort] = EFFORT_ROWS;

  return (
    <SettingGroup title="モデル">
      {base !== undefined && (
        <ChoiceRow
          row={base}
          options={modelOptions(base.override)}
          description="指定しないときは、ログインしているアカウントの既定のモデルを使います。選ぶと、作業ごとにも選べます。実行は、始めたときの選びのまま動きます。"
          below={
            <BelowNote text={overrides.length > 0 ? BASE_NOTE : undefined} />
          }
          choices={choices}
          onChoose={onChoose}
        />
      )}
      <AnimatePresence initial={false}>
        {overrides.length > 0 && (
          <HeightReveal key="overrides">
            {/* 行どうしの線(最初の行の上の線を引かない決まり)が、この箱の中でも続くよう、箱の上の線は、中の箱が引く。 */}
            <div className="border-t border-border">
              {overrides.map((row) => (
                <ChoiceRow
                  key={row.key}
                  row={row}
                  options={modelOptions(row.override)}
                  choices={choices}
                  onChoose={onChoose}
                />
              ))}
            </div>
          </HeightReveal>
        )}
      </AnimatePresence>
      <ChoiceRow
        row={baseEffort}
        options={effortOptions(baseEffort.override)}
        description="モデルが考える深さです。指定しないときは、ローカルの設定ではなく Claude Code の既定で動きます。深くするほど時間と費用が増えます。"
        below={<BelowNote text={recentEffortsNote(choices, recentEfforts)} />}
        choices={choices}
        onChoose={onChoose}
      />
      <ChoiceRow
        row={reviewEffort}
        options={effortOptions(reviewEffort.override)}
        choices={choices}
        onChoose={onChoose}
      />
    </SettingGroup>
  );
}
