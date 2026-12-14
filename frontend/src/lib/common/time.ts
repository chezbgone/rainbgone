// Keep one formatter per display format, even across requests for different locations.
function formatterForZone(locale: string | undefined, options: Intl.DateTimeFormatOptions) {
	let zone: string | undefined;
	let formatter: Intl.DateTimeFormat | undefined;
	return (timeZone?: string) => {
		if (!formatter || zone !== timeZone) {
			formatter = new Intl.DateTimeFormat(locale, { ...options, timeZone });
			zone = timeZone;
		}
		return formatter;
	};
}

const unixTime = formatterForZone('en-US', { hour: 'numeric', hour12: true });
const weekdayDate = formatterForZone(undefined, {
	weekday: 'long',
	month: 'long',
	day: 'numeric',
	year: 'numeric'
});
const hourMinute = formatterForZone(undefined, { hour: 'numeric', minute: '2-digit' });
const dateKey = formatterForZone('en-US', {
	year: 'numeric',
	month: '2-digit',
	day: '2-digit'
});

export const formatUnixTime = (time: number, timeZone?: string) =>
	unixTime(timeZone)
		.format(time * 1000)
		.replace(' ', '')
		.toLowerCase();

export const formatWeekdayDate = (time: number, timeZone?: string) =>
	weekdayDate(timeZone).format(time * 1000);

export const formatHourMinute = (time: number, timeZone?: string) =>
	hourMinute(timeZone).format(time * 1000);

export const formatDateKey = (time: number, timeZone?: string) => {
	const parts = dateKey(timeZone).formatToParts(time * 1000);
	const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
	return `${values.year}-${values.month}-${values.day}`;
};
