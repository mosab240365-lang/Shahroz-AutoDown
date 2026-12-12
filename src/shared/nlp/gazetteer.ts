// Small offline gazetteer: US states and common geographic regions.
// Coordinates are approximate representative points (state/region centroids) from Natural Earth / USGS;
// they are only used to place labels on generated locator maps, never presented as statistics.

export interface GazetteerEntry {
  name: string;
  aliases: string[];
  lat: number;
  lon: number;
  kind: 'us_state' | 'us_region' | 'region';
  states?: string[]; // US states highlighted for a region
}

const S = (name: string, lat: number, lon: number, aliases: string[] = []): GazetteerEntry => ({ name, aliases, lat, lon, kind: 'us_state', states: [name] });

export const US_STATES: GazetteerEntry[] = [
  S('Alabama', 32.8, -86.8), S('Alaska', 64.7, -152.0), S('Arizona', 34.3, -111.7), S('Arkansas', 34.9, -92.4),
  S('California', 37.2, -119.5, ['Cali']), S('Colorado', 39.0, -105.5), S('Connecticut', 41.6, -72.7), S('Delaware', 39.0, -75.5),
  S('Florida', 28.6, -82.4), S('Georgia', 32.7, -83.4), S('Hawaii', 20.8, -156.3), S('Idaho', 44.4, -114.6),
  S('Illinois', 40.0, -89.2), S('Indiana', 39.9, -86.3), S('Iowa', 42.1, -93.5), S('Kansas', 38.5, -98.4),
  S('Kentucky', 37.5, -85.3), S('Louisiana', 31.1, -92.0), S('Maine', 45.4, -69.2), S('Maryland', 39.0, -76.8),
  S('Massachusetts', 42.3, -71.8), S('Michigan', 44.3, -85.4), S('Minnesota', 46.3, -94.3), S('Mississippi', 32.7, -89.7),
  S('Missouri', 38.4, -92.5), S('Montana', 47.0, -109.6), S('Nebraska', 41.5, -99.8), S('Nevada', 39.3, -116.6),
  S('New Hampshire', 43.7, -71.6), S('New Jersey', 40.2, -74.7), S('New Mexico', 34.4, -106.1), S('New York', 42.9, -75.5, ['New York State']),
  S('North Carolina', 35.6, -79.4), S('North Dakota', 47.5, -100.5), S('Ohio', 40.3, -82.8), S('Oklahoma', 35.6, -97.5),
  S('Oregon', 43.9, -120.6), S('Pennsylvania', 40.9, -77.8), S('Rhode Island', 41.7, -71.5), S('South Carolina', 33.9, -80.9),
  S('South Dakota', 44.4, -100.2), S('Tennessee', 35.9, -86.4), S('Texas', 31.5, -99.3), S('Utah', 39.3, -111.7),
  S('Vermont', 44.1, -72.7), S('Virginia', 37.5, -78.9), S('Washington', 47.4, -120.5, ['Washington State']), S('West Virginia', 38.6, -80.6),
  S('Wisconsin', 44.6, -89.9), S('Wyoming', 43.0, -107.6),
];

export const REGIONS: GazetteerEntry[] = [
  { name: 'West Coast', aliases: ['West Coast of the United States', 'Pacific Coast'], lat: 39.5, lon: -121.5, kind: 'us_region', states: ['California', 'Oregon', 'Washington'] },
  { name: 'East Coast', aliases: ['East Coast of the United States', 'Eastern Seaboard', 'Atlantic Coast'], lat: 39.5, lon: -76.0, kind: 'us_region', states: ['Maine', 'New Hampshire', 'Massachusetts', 'Rhode Island', 'Connecticut', 'New York', 'New Jersey', 'Delaware', 'Maryland', 'Virginia', 'North Carolina', 'South Carolina', 'Georgia', 'Florida'] },
  { name: 'Midwest', aliases: ['Midwestern United States'], lat: 42.0, lon: -90.0, kind: 'us_region', states: ['Ohio', 'Indiana', 'Illinois', 'Michigan', 'Wisconsin', 'Minnesota', 'Iowa', 'Missouri', 'Kansas', 'Nebraska', 'North Dakota', 'South Dakota'] },
  { name: 'Deep South', aliases: ['American South', 'Southern United States', 'the South'], lat: 32.5, lon: -88.0, kind: 'us_region', states: ['Louisiana', 'Mississippi', 'Alabama', 'Georgia', 'South Carolina'] },
  { name: 'New England', aliases: [], lat: 43.5, lon: -71.5, kind: 'us_region', states: ['Maine', 'New Hampshire', 'Vermont', 'Massachusetts', 'Rhode Island', 'Connecticut'] },
  { name: 'Middle East', aliases: [], lat: 29.0, lon: 41.0, kind: 'region' },
  { name: 'Holy Land', aliases: ['Levant'], lat: 31.8, lon: 35.2, kind: 'region' },
];

export function lookupGazetteer(name: string): GazetteerEntry | undefined {
  const n = name.toLowerCase().replace(/^the\s+/, '').trim();
  return [...REGIONS, ...US_STATES].find((e) => e.name.toLowerCase() === n || e.aliases.some((a) => a.toLowerCase() === n));
}

export const US_BOUNDS = { minLat: 18, maxLat: 72, minLon: -170, maxLon: -65 };

export function inContinentalUS(lat: number, lon: number): boolean {
  return lat > 24 && lat < 50 && lon > -125 && lon < -66;
}
