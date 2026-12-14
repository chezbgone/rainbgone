export const number = (value: number | null | undefined, digits = 0, unit = '') =>
	value === null || value === undefined || !Number.isFinite(value)
		? 'N/A'
		: value.toFixed(digits) + unit;

export const percent = (value: number | null | undefined) =>
	value === null || value === undefined || !Number.isFinite(value)
		? 'N/A'
		: `${Math.round(value * 100)}%`;
