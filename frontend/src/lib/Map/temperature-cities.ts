import type { Feature, FeatureCollection, Point } from 'geojson';
import type {
	ExpressionSpecification,
	GeoJSONSource,
	Map as MapLibreMap,
	StyleSpecification,
	SymbolLayerSpecification
} from 'maplibre-gl';
import type { MapFrame } from './map-frames';

const BASEMAP = 'v3-openmaptiles';
const CITY_NAMES = 'temperature-city-names';
const CITY_VALUES = 'temperature-city-values';
const POINTS_PER_REQUEST = 12;
const MAX_CACHED_VALUES = 512;
const cityRank: ExpressionSpecification = ['coalesce', ['get', 'rank'], 1000];

export interface TemperatureCity {
	id: string;
	coordinates: [number, number];
	point: string;
	rank: number;
}

type TemperatureLabel = Feature<Point, { cityId: string; label: string }>;

function samePosition(a: readonly number[], b: readonly number[]) {
	return a[0] === b[0] && a[1] === b[1];
}

function labelLayer(id: string, offset: number): SymbolLayerSpecification {
	return {
		id,
		type: 'symbol',
		source: id,
		layout: {
			'text-field': ['get', 'label'],
			'text-font': ['Noto Sans Regular'],
			'text-size': 14,
			'text-anchor': 'top',
			// Keep city names on one line so the temperature can sit at a fixed offset.
			'text-max-width': 64,
			'text-offset': [0, offset]
		},
		paint: {
			'text-color': '#fff',
			'text-halo-color': '#222',
			'text-halo-width': 1.25
		}
	};
}

export function withTemperatureCities(style: StyleSpecification): StyleSpecification {
	const names = labelLayer(CITY_NAMES, 0);
	return {
		...style,
		layers: [
			...style.layers,
			{
				...names,
				source: BASEMAP,
				'source-layer': 'place',
				filter: [
					'all',
					['==', ['get', 'class'], 'city'],
					['has', 'name'],
					['<=', cityRank, ['step', ['zoom'], 3, 5, 8, 6, 16, 8, 40, 10, 1000]]
				],
				layout: {
					...names.layout,
					'text-field': ['get', 'name'],
					'text-padding': 9,
					'symbol-sort-key': cityRank
				}
			}
		]
	};
}

export function watchTemperatureCities(
	map: MapLibreMap,
	onVisible: (cities: TemperatureCity[]) => void,
	onSettled: (cities: TemperatureCity[] | undefined) => void
) {
	let visible: TemperatureCity[] | undefined;
	let settled: TemperatureCity[] | undefined;

	function invalidate() {
		if (!settled) return;
		settled = undefined;
		onSettled(undefined);
	}

	function refresh() {
		const cities = map.style && map.getLayer(CITY_NAMES) ? visibleCities(map) : [];
		if (
			visible?.length === cities.length &&
			visible.every(
				(city, index) =>
					city.id === cities[index].id && samePosition(city.coordinates, cities[index].coordinates)
			)
		)
			return visible;
		invalidate();
		visible = cities;
		onVisible(cities);
		return cities;
	}

	function settle() {
		const cities = refresh();
		if (settled === cities) return;
		settled = cities;
		onSettled(cities);
	}

	// The first render after movement can still use the previous symbol placement.
	const move = map.on('movestart', invalidate);
	const render = map.on('render', refresh);
	const idle = map.on('idle', settle);
	map.triggerRepaint();
	return () => {
		move.unsubscribe();
		render.unsubscribe();
		idle.unsubscribe();
	};
}

function visibleCities(map: MapLibreMap): TemperatureCity[] {
	const cities = new Map<string, TemperatureCity>();
	for (const { id, geometry, properties } of map.queryRenderedFeatures({ layers: [CITY_NAMES] })) {
		if (geometry.type !== 'Point') continue;
		const [lng, lat] = geometry.coordinates;
		const wrapped = lng - Math.floor((lng + 180) / 360) * 360;
		const point = `${lat.toFixed(4)},${wrapped.toFixed(4)}`;
		// A tile can round the same place's coordinates differently at each zoom.
		const cityId = id === undefined ? point : `place:${id}`;
		cities.set(cityId, {
			id: cityId,
			coordinates: [wrapped, lat],
			point,
			rank: typeof properties.rank === 'number' ? properties.rank : 1000
		});
	}
	return [...cities.values()].sort((a, b) => a.rank - b.rank || a.id.localeCompare(b.id));
}

export function createTemperatureValues() {
	const values = new Map<string, number>();
	const key = (frame: MapFrame, city: TemperatureCity) =>
		`${frame.modelRun}/${frame.time}/${city.id}`;

	return {
		get(frame: MapFrame, city: TemperatureCity) {
			return values.get(key(frame, city));
		},
		async load(
			frame: MapFrame,
			cities: TemperatureCity[],
			signal: AbortSignal,
			onUpdate: () => void
		) {
			if (!frame.modelRun || frame.time === null) return;
			const missing = cities.filter((city) => !values.has(key(frame, city)));
			const time = new Date(frame.time * 1000).toISOString();
			for (let start = 0; start < missing.length && !signal.aborted; start += POINTS_PER_REQUEST) {
				const batch = missing.slice(start, start + POINTS_PER_REQUEST);
				const query = new URLSearchParams({ run: frame.modelRun, time });
				for (const city of batch) query.append('point', city.point);

				try {
					const response = await fetch(`/api/temperature-map/labels?${query}`, { signal });
					if (!response.ok || signal.aborted) continue;
					const { celsius } = (await response.json()) as { celsius?: unknown };
					if (signal.aborted || !Array.isArray(celsius) || celsius.length !== batch.length)
						continue;
					let changed = false;
					for (const [index, city] of batch.entries()) {
						const value = celsius[index];
						if (typeof value !== 'number' || !Number.isFinite(value)) continue;
						values.set(key(frame, city), value);
						changed = true;
					}
					while (values.size > MAX_CACHED_VALUES) {
						const oldest = values.keys().next();
						if (oldest.done) break;
						values.delete(oldest.value);
					}
					if (changed) onUpdate();
				} catch {
					// Other batches can still supply values when this request fails.
				}
			}
		}
	};
}

export function createTemperatureLabels(map: MapLibreMap) {
	let lastFrame: MapFrame | undefined;
	let previousLabels = new Map<string, TemperatureLabel>();

	function clearHidden() {
		if (map.style && map.getSource(CITY_VALUES)) map.removeFeatureState({ source: CITY_VALUES });
	}

	return (
		cities: TemperatureCity[],
		frame: MapFrame | undefined,
		getCelsius: (frame: MapFrame, city: TemperatureCity) => number | undefined
	) => {
		if (!map.style || !map.getLayer(CITY_NAMES)) return;

		let numbers = map.getSource<GeoJSONSource>(CITY_VALUES);
		if (numbers && lastFrame !== frame) {
			// The worker may keep drawing old GeoJSON tiles while setData prepares new ones.
			// Removing the numbers layer immediately leaves the city names in place.
			map.removeLayer(CITY_VALUES);
			map.removeSource(CITY_VALUES);
			numbers = undefined;
		}
		lastFrame = frame;
		if (!frame?.modelRun) return;
		const labels = new Map<string, TemperatureLabel>();
		for (const city of cities) {
			const value = getCelsius(frame, city);
			if (value === undefined) continue;
			labels.set(city.id, {
				type: 'Feature',
				geometry: { type: 'Point', coordinates: city.coordinates },
				properties: { cityId: city.id, label: `${Math.round(value * 1.8 + 32)}°` }
			});
		}
		const data: FeatureCollection<Point, TemperatureLabel['properties']> = {
			type: 'FeatureCollection',
			features: [...labels.values()]
		};
		if (numbers) {
			if (
				labels.size === previousLabels.size &&
				data.features.every(({ geometry, properties }) => {
					const previous = previousLabels.get(properties.cityId);
					return (
						previous?.properties.label === properties.label &&
						samePosition(previous.geometry.coordinates, geometry.coordinates)
					);
				})
			)
				return;
			// Hide departing features while the worker replaces their tiles.
			for (const id of previousLabels.keys()) {
				if (labels.has(id)) continue;
				map.setFeatureState({ source: CITY_VALUES, id }, { hidden: true });
				map.once('idle', clearHidden);
			}
			for (const id of labels.keys()) {
				if (!previousLabels.has(id)) map.removeFeatureState({ source: CITY_VALUES, id });
			}
			numbers.setData(data);
		} else if (data.features.length > 0) {
			map.addSource(CITY_VALUES, { type: 'geojson', data, promoteId: 'cityId' });
			const layer = labelLayer(CITY_VALUES, 1.25);
			map.addLayer({
				...layer,
				layout: { ...layer.layout, 'text-allow-overlap': true, 'text-ignore-placement': true },
				paint: {
					...layer.paint,
					'text-opacity': ['case', ['boolean', ['feature-state', 'hidden'], false], 0, 1],
					'text-opacity-transition': { duration: 0 }
				}
			});
		}
		previousLabels = labels;
	};
}
