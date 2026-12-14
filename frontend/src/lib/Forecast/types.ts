export interface WeatherAlert {
	title: string;
	regions?: string[] | null;
	severity?: string | null;
	time?: number | null;
	expires: number;
	description?: string | null;
	uri?: string | null;
}

export interface Forecast {
	alerts?: WeatherAlert[] | null;
	latitude?: number;
	longitude?: number;
	timezone: string;
	offset?: number;
	elevation?: number;
	currently: {
		time: number;
		summary: string;
		icon: string;
		nearestStormDistance?: number | null;
		nearestStormBearing?: number | null;
		precipIntensity?: number | null;
		precipProbability?: number | null;
		precipIntensityError?: number | null;
		precipType?: 'rain' | 'snow' | 'sleet' | 'none';
		temperature: number;
		apparentTemperature?: number | null;
		dewPoint?: number | null;
		humidity?: number | null;
		pressure?: number | null;
		windSpeed?: number | null;
		windGust?: number | null;
		windBearing?: number | null;
		cloudCover?: number | null;
		uvIndex?: number | null;
		visibility?: number | null;
		ozone?: number | null;
		smoke?: number | null;
		fireIndex?: number | null;
		feelsLike?: number | null;
		currentDayIce?: number | null;
		currentDayLiquid?: number | null;
		currentDaySnow?: number | null;
	};
	minutely: {
		summary: string;
		icon?: string;
		data: {
			time: number;
			precipIntensity: number;
			precipProbability?: number | null;
			precipIntensityError?: number | null;
			precipType?: 'rain' | 'snow' | 'sleet' | 'none';
		}[];
	};
	hourly: {
		summary: string;
		icon?: string;
		data: {
			time: number;
			summary?: string;
			icon?: string;
			precipIntensity: number;
			precipProbability?: number | null;
			precipIntensityError?: number | null;
			precipAccumulation?: number | null;
			precipType: 'rain' | 'snow' | 'sleet' | 'none';
			temperature: number;
			apparentTemperature?: number | null;
			dewPoint?: number | null;
			humidity?: number | null;
			pressure?: number | null;
			windSpeed?: number | null;
			windGust?: number | null;
			windBearing?: number | null;
			cloudCover: number;
			uvIndex?: number | null;
			visibility?: number | null;
			ozone?: number | null;
			smoke?: number | null;
			liquidAccumulation?: number | null;
			snowAccumulation?: number | null;
			iceAccumulation?: number | null;
			nearestStormDistance?: number | null;
			nearestStormBearing?: number | null;
			fireIndex?: number | null;
			feelsLike?: number | null;
		}[];
	};
	// Flat hourly series anchored at today's local midnight (today's elapsed hours are
	// backfilled by the backend via the Time Machine API). Select per-day stripes by
	// local date with groupHoursByDate; backfill may be absent and DST days vary in length.
	hourlyFromMidnight: Forecast['hourly']['data'];
	daily: {
		summary: string;
		icon?: string;
		data: {
			time: number;
			summary: string;
			icon: string;
			dawnTime?: number | null;
			sunriseTime: number;
			sunsetTime: number;
			duskTime?: number | null;
			moonPhase?: number | null;
			precipIntensity?: number | null;
			precipIntensityMax?: number | null;
			precipIntensityMaxTime?: number | null;
			precipProbability?: number | null;
			precipAccumulation?: number | null;
			precipType?: 'rain' | 'snow' | 'sleet' | 'none';
			temperatureHigh?: number | null;
			temperatureHighTime?: number | null;
			temperatureLow?: number | null;
			temperatureLowTime?: number | null;
			apparentTemperatureHigh?: number | null;
			apparentTemperatureHighTime?: number | null;
			apparentTemperatureLow?: number | null;
			apparentTemperatureLowTime?: number | null;
			dewPoint?: number | null;
			humidity?: number | null;
			pressure?: number | null;
			windSpeed?: number | null;
			windGust?: number | null;
			windGustTime?: number | null;
			windBearing?: number | null;
			cloudCover?: number | null;
			uvIndex?: number | null;
			uvIndexTime?: number | null;
			visibility?: number | null;
			temperatureMin: number;
			temperatureMinTime: number;
			temperatureMax: number;
			temperatureMaxTime: number;
			apparentTemperatureMin?: number | null;
			apparentTemperatureMinTime?: number | null;
			apparentTemperatureMax?: number | null;
			apparentTemperatureMaxTime?: number | null;
			smokeMax?: number | null;
			smokeMaxTime?: number | null;
			liquidAccumulation?: number | null;
			snowAccumulation?: number | null;
			iceAccumulation?: number | null;
			fireIndexMax?: number | null;
			fireIndexMaxTime?: number | null;
		}[];
	};
	flags?: {
		sources: string[];
		sourceTimes: {
			'hrrr_0-18': string;
			hrrr_subh: string;
			nbm: string;
			nbm_fire: string;
			'hrrr_18-48': string;
			gfs: string;
			gefs: string;
		};
		'nearest-station': number;
		units: string;
		version: string;
		processTime?: number;
	};
}

export type DailyDatum = Forecast['daily']['data'][number];
