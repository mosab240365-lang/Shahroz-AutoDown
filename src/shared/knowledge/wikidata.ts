import { getJson, qs } from '../http';
import type { EntityKind } from '../types';
import { contentTerms, normalizeKey } from '../nlp/text';

export interface WikidataHit {
  id: string;
  label: string;
  description: string;
  aliases: string[];
  kind: EntityKind;
  imageFile?: string;
  coords?: { lat: number; lon: number };
  countryId?: string;
  year?: number;
  deathYear?: number;
  enwiki?: string;
  confidence: number;
}

const API = 'https://www.wikidata.org/w/api.php';

const PERSON = new Set(['Q5']);
const PLACE = new Set([
  'Q515', 'Q1549591', 'Q486972', 'Q6256', 'Q3624078', 'Q35657', 'Q1093829', 'Q5119', 'Q82794', 'Q2221906', 'Q23397', 'Q8502', 'Q4022',
  'Q408804', 'Q1637706', 'Q3957', 'Q532', 'Q123705', 'Q1907114', 'Q15284', 'Q7930989', 'Q200250', 'Q1620908', 'Q839954', 'Q41176', 'Q12280',
  'Q47521', 'Q107425', 'Q46831', 'Q34763', 'Q23442', 'Q165', 'Q5107', 'Q39816', 'Q1048835', 'Q1250464', 'Q3918', 'Q16970', 'Q33506', 'Q483110',
]);
const ORG = new Set([
  'Q43229', 'Q4830453', 'Q891723', 'Q783794', 'Q7210356', 'Q2659904', 'Q327333', 'Q6881511', 'Q15911314', 'Q48204', 'Q215380', 'Q2088357',
  'Q1150070', 'Q17149090', 'Q163740', 'Q31855', 'Q3918', 'Q13226383', 'Q875538', 'Q7278', 'Q1331793', 'Q161726', 'Q1616075', 'Q5341295',
]);
const EVENT = new Set(['Q1190554', 'Q198', 'Q178561', 'Q1656682', 'Q645883', 'Q3839081', 'Q8065', 'Q124734', 'Q750215', 'Q2001676', 'Q11483816']);
const WORK = new Set(['Q482994', 'Q7366', 'Q11424', 'Q571', 'Q134556', 'Q5398426', 'Q105543609']);

function kindFrom(p31: string[], description: string, hasCoords: boolean): EntityKind {
  if (p31.some((q) => PERSON.has(q))) return 'person';
  if (p31.some((q) => ORG.has(q))) return 'organization';
  if (p31.some((q) => EVENT.has(q))) return 'event';
  if (p31.some((q) => WORK.has(q))) return 'work';
  if (p31.some((q) => PLACE.has(q))) return 'place';
  const d = description.toLowerCase();
  if (/\b(gang|organi[sz]ation|agency|company|corporation|band|group|party|association|department|bureau|cartel|syndicate|club|team|university|church)\b/.test(d)) return 'organization';
  if (/\b(city|town|village|borough|state|country|county|province|region|island|river|mountain|neighbou?rhood|district|capital|desert|sea|lake|valley)\b/.test(d)) return 'place';
  if (/\b(born|died|american|british|singer|rapper|actor|politician|criminal|gangster|businessman|businesswoman|writer|king|queen|prophet|apostle|scientist|engineer|player)\b/.test(d)) return 'person';
  if (/\b(war|battle|riot|massacre|attack|election|trial|disaster|incident|revolution)\b/.test(d)) return 'event';
  if (hasCoords) return 'place';
  return 'thing';
}

function claimIds(entity: any, prop: string): string[] {
  return (entity.claims?.[prop] ?? []).map((c: any) => c.mainsnak?.datavalue?.value?.id).filter(Boolean);
}

function claimYear(entity: any, props: string[]): number | undefined {
  for (const p of props) {
    const t = entity.claims?.[p]?.[0]?.mainsnak?.datavalue?.value?.time as string | undefined;
    if (t) {
      const m = t.match(/^([+-])(\d+)-/);
      if (m) return (m[1] === '-' ? -1 : 1) * Number(m[2]);
    }
  }
  return undefined;
}

export async function searchWikidata(name: string, limit = 7): Promise<{ id: string; label: string; description: string }[]> {
  const url = `${API}?${qs({ action: 'wbsearchentities', search: name, language: 'en', uselang: 'en', type: 'item', limit, format: 'json', origin: '*' })}`;
  const data = await getJson(url);
  return (data.search ?? [])
    .filter((h: any) => !/disambiguation page/i.test(h.description ?? ''))
    .map((h: any) => ({ id: h.id, label: h.label ?? h.match?.text ?? name, description: h.description ?? '' }));
}

export async function getEntities(ids: string[]): Promise<Record<string, any>> {
  if (!ids.length) return {};
  const url = `${API}?${qs({ action: 'wbgetentities', ids: ids.join('|'), props: 'labels|descriptions|aliases|claims|sitelinks', languages: 'en', sitefilter: 'enwiki', format: 'json', origin: '*' })}`;
  const data = await getJson(url);
  return data.entities ?? {};
}

/**
 * Resolves a script entity to a Wikidata item, disambiguating with the topic context.
 * Returns undefined when no candidate is a convincing match (better no match than a wrong person).
 */
export async function resolveEntity(name: string, hintKind: EntityKind, topicText: string): Promise<WikidataHit | undefined> {
  const hits = await searchWikidata(name);
  if (!hits.length) return undefined;
  const entities = await getEntities(hits.slice(0, 5).map((h) => h.id));
  const topicTerms = new Set(contentTerms(topicText));
  const nk = normalizeKey(name);
  let best: WikidataHit | undefined;
  for (const [rank, h] of hits.slice(0, 5).entries()) {
    const e = entities[h.id];
    if (!e) continue;
    const label = e.labels?.en?.value ?? h.label;
    const description = e.descriptions?.en?.value ?? h.description ?? '';
    const aliases: string[] = (e.aliases?.en ?? []).map((a: any) => String(a.value)).filter((a: string) => a.length <= 40 && !/[:()\[\]"]/.test(a) && !/^[A-Z]{2}-[A-Z]{2}$/.test(a));
    const coordsV = e.claims?.P625?.[0]?.mainsnak?.datavalue?.value;
    const coords = coordsV ? { lat: coordsV.latitude, lon: coordsV.longitude } : undefined;
    const p31 = claimIds(e, 'P31');
    const kind = kindFrom(p31, description, !!coords);
    const labelMatch = normalizeKey(label) === nk || aliases.some((a) => normalizeKey(a) === nk);
    const nameTerms = new Set(contentTerms(`${name} ${label}`));
    const descTerms = contentTerms(description).filter((t) => !nameTerms.has(t));
    const overlap = new Set(descTerms.filter((t) => topicTerms.has(t))).size;
    let conf = 0;
    conf += labelMatch ? 0.45 : normalizeKey(label).includes(nk) || nk.includes(normalizeKey(label)) ? 0.2 : 0;
    conf += Math.min(0.35, overlap * 0.12);
    conf += hintKind !== 'unknown' && hintKind === kind ? 0.15 : 0;
    conf += rank === 0 ? 0.1 : 0;
    if (kind === 'person' && overlap === 0) conf -= 0.25; // people with shared names: demand topical evidence
    else if (overlap === 0) conf -= 0.1;
    if (kind === 'thing' && hintKind !== 'unknown') conf -= 0.1;
    const imageFile = e.claims?.P18?.[0]?.mainsnak?.datavalue?.value as string | undefined;
    const hit: WikidataHit = {
      id: h.id,
      label,
      description,
      aliases,
      kind,
      imageFile,
      coords,
      countryId: claimIds(e, 'P17')[0],
      year: claimYear(e, ['P569', 'P571', 'P585', 'P580']),
      deathYear: claimYear(e, ['P570']),
      enwiki: e.sitelinks?.enwiki?.title,
      confidence: Number(Math.max(0, Math.min(1, conf)).toFixed(2)),
    };
    if (!best || hit.confidence > best.confidence) best = hit;
  }
  if (!best || best.confidence < 0.5) return undefined;
  return best;
}
