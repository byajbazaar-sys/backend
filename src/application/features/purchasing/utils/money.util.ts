/** Rupees rounded to paise (two decimals), without binary float drift (0.1 + 0.2). */
export const roundMoney = (value: number): number => Math.round((Number(value) || 0) * 100 + Number.EPSILON) / 100;

/** Grams rounded to milligrams. */
export const roundGrams = (value: number): number => Math.round((Number(value) || 0) * 1000 + Number.EPSILON) / 1000;

export const sumMoney = (values: number[]): number => roundMoney(values.reduce((sum, v) => sum + (Number(v) || 0), 0));
