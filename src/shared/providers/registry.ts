import type { MediaProvider, ProviderContext } from './types';
import { wikimediaProvider } from './wikimedia';
import { openverseProvider } from './openverse';
import { locProvider } from './loc';
import { internetArchiveProvider } from './internetArchive';
import { nasaProvider } from './nasa';
import { pexelsProvider, pixabayProvider } from './stock';

export const PROVIDERS: MediaProvider[] = [wikimediaProvider, locProvider, openverseProvider, internetArchiveProvider, nasaProvider, pexelsProvider, pixabayProvider];

export function providerById(id: string): MediaProvider | undefined {
  return PROVIDERS.find((p) => p.id === id);
}

export interface CapabilityRow {
  id: string;
  name: string;
  media: string;
  status: 'active (keyless)' | 'active (key supplied)' | 'needs free API key' | 'disabled in settings' | 'not implemented' | 'manual links only';
  notes: string;
}

/** Honest provider capability matrix shown in the dashboard and README. */
export function capabilityMatrix(enabled: Record<string, boolean>, ctx: ProviderContext): CapabilityRow[] {
  const rows: CapabilityRow[] = PROVIDERS.map((p) => ({
    id: p.id,
    name: p.name,
    media: p.kinds.join(' + '),
    status: enabled[p.id] === false ? 'disabled in settings' : p.keyless ? 'active (keyless)' : p.available(ctx) ? 'active (key supplied)' : 'needs free API key',
    notes: p.rightsSummary,
  }));
  rows.push(
    { id: 'wikidata', name: 'Wikidata + Wikipedia', media: 'knowledge', status: 'active (keyless)', notes: 'Entity disambiguation, verified portraits (P18), coordinates for maps.' },
    { id: 'natural-earth', name: 'Natural Earth (bundled)', media: 'map geometry', status: 'active (keyless)', notes: 'Public-domain country and US-state boundaries bundled offline for generated maps.' },
    { id: 'web-discovery', name: 'Google Images / Bing Images / YouTube', media: 'links', status: 'manual links only', notes: 'Search links are provided for manual review; nothing is scraped or auto-downloaded.' },
    { id: 'smithsonian', name: 'Smithsonian Open Access', media: 'image', status: 'not implemented', notes: 'Requires an api.data.gov key; partially covered through Openverse.' },
    { id: 'europeana', name: 'Europeana', media: 'image', status: 'not implemented', notes: 'Requires an API key; planned.' },
    { id: 'flickr', name: 'Flickr API', media: 'image', status: 'not implemented', notes: 'CC-licensed Flickr photos are reachable through Openverse.' },
    { id: 'unsplash', name: 'Unsplash API', media: 'image', status: 'not implemented', notes: 'Unsplash terms require hotlinking and download tracking; not implemented.' },
    { id: 'nara', name: 'US National Archives catalog', media: 'image', status: 'not implemented', notes: 'Catalog API v2 requires a key; many NARA images are on Wikimedia Commons.' },
    { id: 'worldbank', name: 'World Bank / Our World in Data', media: 'statistics', status: 'not implemented', notes: 'Charts are generated only from figures stated in the narration.' },
  );
  return rows;
}
