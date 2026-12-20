/**
 * 値が、決まった値の一覧のどれかであるかを答える。型ガードとして、値を一覧の要素の型に絞る。
 *
 * 一覧から型を導く(`(typeof LIST)[number]`)ときの、その型の型ガードに使う。
 * 一覧と型を1か所から作れば、値を足したときに、型ガードも合わせて変わる。
 *
 * @param values 許す値の一覧。
 * @param value 確かめる値。型は問わない。
 */
export function isOneOf<T extends string | number>(
  values: readonly T[],
  value: unknown,
): value is T {
  return values.some((candidate) => candidate === value);
}
