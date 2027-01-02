import { Link } from "@tanstack/react-router";
import { AnimatePresence } from "motion/react";
import { type ReactNode, useId } from "react";

import { HeightReveal } from "@/client/components/height-reveal";
import { SettingGroup } from "@/client/components/setting-group";
import { SettingRow } from "@/client/components/setting-row";
import { LaunchSelect } from "@/client/features/factory/components/launch-select";
import {
  EFFORT_ROWS,
  effortOptions,
  type LaunchChoices,
  modelOptions,
  selectName,
  selectValue,
  shownRows,
} from "@/client/features/factory/lib/launch-choice";
import { TEXT_LINK_CLASS_NAME } from "@/client/lib/text-link";

type Props = {
  choices: LaunchChoices;
  onChoose: (key: keyof LaunchChoices, raw: string) => void;
};

/** 1つの選択欄の行。行の名前が、選択欄の名札になる。 */
function ChoiceRow({
  row,
  options,
  description,
  note,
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
  note?: ReactNode;
}) {
  const titleId = useId();
  const selectId = useId();
  return (
    <SettingRow
      labelId={titleId}
      title={selectName(row)}
      description={description}
      note={note}
      control={{ id: selectId, disabled: false }}
    >
      <LaunchSelect
        id={selectId}
        value={selectValue(choices, row.key)}
        options={options}
        onChoose={(raw) => onChoose(row.key, raw)}
      />
    </SettingRow>
  );
}

/** GPT のモデルを使う準備と、できないことの説明(ドキュメントの「モデル」)へのリンク。 */
function GptGuideLink() {
  return (
    <Link
      to="/docs/$page"
      params={{ page: "models" }}
      hash="gpt-のモデルを使う"
      className={TEXT_LINK_CLASS_NAME}
    >
      GPT のモデルの準備と制限を見る
    </Link>
  );
}

/**
 * 起動のモデルと effort のまとまり。選択欄を、1行に1つずつ並べる。
 *
 * 作業ごと(要件と設計、レビュー、PR の本文と回答、進め方の判断)のモデルの行は、基本を選んでいる間だけ、基本の下に足す。押せない見た目では並べない。
 * 基本は、多くの人が選ぶ1つの選択で、作業ごとの選び方は、その次の段である。
 * 足すときは、高さごと現れ(`HeightReveal`)、下の行を飛ばさない。ページを開いたときは動かさない(`initial={false}`)。
 */
export function LaunchChoiceGroup({ choices, onChoose }: Props) {
  const [base, ...overrides] = shownRows(choices);
  const [baseEffort, reviewEffort] = EFFORT_ROWS;

  return (
    <SettingGroup title="モデル">
      {base !== undefined && (
        <ChoiceRow
          row={base}
          options={modelOptions(base, choices.agentModel)}
          description="指定しないとアカウントの既定です。選ぶと作業ごとにも変えられます。"
          note={<GptGuideLink />}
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
                  options={modelOptions(row, choices.agentModel)}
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
        description="モデルが考える深さです。深くするほど時間と費用が増えます。"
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
