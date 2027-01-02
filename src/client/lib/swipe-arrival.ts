// 本文を払って着くタブを、下の帯へ知らせる。着いた瞬間に、帯の大きさを変えさせないため。

let expected: string | undefined;

/**
 * 払って着くタブの画面のパスを覚える。移り始める前に呼ぶ。
 *
 * @param path 移る先のパス。
 * @returns 覚えを消す関数。移り終えたら呼ぶ。着けなかったときの覚えが、後の移動に効かないようにするため。
 */
export function expectSwipeTo(path: string): () => void {
  expected = path;
  return () => {
    expected = undefined;
  };
}

/**
 * 着いた画面が、払って着いたタブか。1回の移動に1回だけ答え、どちらでも覚えを消す。
 *
 * @param path 着いた画面のパス。
 */
export function arrivesBySwipe(path: string): boolean {
  const swiped = expected === path;
  expected = undefined;
  return swiped;
}
