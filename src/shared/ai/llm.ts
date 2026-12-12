import Anthropic from '@anthropic-ai/sdk';
import type { AiSettings, GlobalContext, ParsedSegment, VisualConcept, VisualType } from '../types';
import { contentTerms, normalizeKey, uniq } from '../nlp/text';

/**
 * Optional AI scene planner. Only used when the user has enabled it, supplied their own key
 * and acknowledged that the script text is sent to the chosen provider. The free rule-based
 * planner always runs; AI concepts are added on top and every name the model returns is
 * checked against the script to avoid hallucinated subjects.
 */

export const DEFAULT_MODELS: Record<AiSettings['provider'], string> = {
  anthropic: 'claude-opus-5-5',
  openai: 'gpt-4o-mini',
  gemini: 'gemini-2.0-flash',
  compatible: '',
};

const VISUAL_TYPES: VisualType[] = ['portrait', 'photo', 'archival_photo', 'video', 'archival_video', 'location', 'building', 'document', 'illustration', 'map', 'contextual'];

export interface AiScene {
  index: number;
  visual_type: VisualType;
  subject: string;
  search_queries: string[];
  people: string[];
  places: string[];
  rationale: string;
}

const SCHEMA = {
  type: 'object',
  properties: {
    scenes: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          index: { type: 'integer' },
          visual_type: { type: 'string', enum: VISUAL_TYPES },
          subject: { type: 'string' },
          search_queries: { type: 'array', items: { type: 'string' } },
          people: { type: 'array', items: { type: 'string' } },
          places: { type: 'array', items: { type: 'string' } },
          rationale: { type: 'string' },
        },
        required: ['index', 'visual_type', 'subject', 'search_queries', 'people', 'places', 'rationale'],
        additionalProperties: false,
      },
    },
  },
  required: ['scenes'],
  additionalProperties: false,
} as const;

function buildPrompt(ctx: GlobalContext, batch: ParsedSegment[], neighbours: { before: string; after: string }): string {
  const lines = batch.map((s) => `[${s.index}] (${s.timestamp}) ${s.text.replace(/\s+/g, ' ')}`).join('\n');
  return `You plan B-roll for a faceless YouTube documentary.
Video title: ${ctx.title}
Main topic: ${ctx.mainTopic}
Niche: ${ctx.niche}
${ctx.topicSummary ? `Reference summary: ${ctx.topicSummary.slice(0, 800)}\n` : ''}
Each numbered line below is one timestamp; a timestamp can split a sentence, so read the lines as continuous narration and resolve pronouns (he, they, the city…) from context.
Narration before this batch: ${neighbours.before || '(start)'}
${lines}
Narration after this batch: ${neighbours.after || '(end)'}

For EVERY numbered line return one scene with:
- visual_type: the single most useful visual (a named person → portrait; a place → location or building; geography/movement → map; a document → document; an event → archival_photo or archival_video; otherwise contextual).
- subject: the concrete thing to show (never a sentence fragment like "own name").
- search_queries: 2-4 short queries (2-5 words) suited to Wikimedia Commons, the Library of Congress and the Internet Archive.
- people / places: only names that literally appear in the narration or title.
- rationale: one short sentence.
Adjacent lines about the same event should get complementary, not identical, subjects. Never suggest depicting private individuals as criminals.`;
}

async function callAnthropic(ai: AiSettings, prompt: string): Promise<string> {
  const client = new Anthropic({ apiKey: ai.apiKey, dangerouslyAllowBrowser: true });
  const res = await client.messages.create({
    model: ai.model || DEFAULT_MODELS.anthropic,
    max_tokens: 16000,
    messages: [{ role: 'user', content: prompt }],
    output_config: { format: { type: 'json_schema', schema: SCHEMA as any } },
  } as any);
  if (res.stop_reason === 'refusal') throw new Error('The AI provider declined this request.');
  const text = res.content.find((b) => b.type === 'text');
  if (!text || text.type !== 'text') throw new Error('Empty AI response.');
  return text.text;
}

async function callOpenAiCompatible(ai: AiSettings, prompt: string, baseUrl: string): Promise<string> {
  const res = await fetch(`${baseUrl.replace(/\/$/, '')}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ai.apiKey}` },
    body: JSON.stringify({
      model: ai.model || DEFAULT_MODELS.openai,
      messages: [
        { role: 'system', content: 'Reply with a single JSON object {"scenes":[...]} and nothing else.' },
        { role: 'user', content: prompt },
      ],
      response_format: { type: 'json_object' },
    }),
  });
  if (!res.ok) throw new Error(`AI request failed (${res.status}).`);
  const j = await res.json();
  return j.choices?.[0]?.message?.content ?? '';
}

async function callGemini(ai: AiSettings, prompt: string): Promise<string> {
  const model = ai.model || DEFAULT_MODELS.gemini;
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': ai.apiKey ?? '' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: `${prompt}\nReply with a JSON object {"scenes":[...]}.` }] }],
      generationConfig: { responseMimeType: 'application/json' },
    }),
  });
  if (!res.ok) throw new Error(`AI request failed (${res.status}).`);
  const j = await res.json();
  return j.candidates?.[0]?.content?.parts?.map((p: any) => p.text).join('') ?? '';
}

export function parseScenes(raw: string): AiScene[] {
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end < 0) return [];
  try {
    const j = JSON.parse(raw.slice(start, end + 1));
    return (Array.isArray(j.scenes) ? j.scenes : [])
      .filter((s: any) => Number.isInteger(s.index) && typeof s.subject === 'string')
      .map((s: any) => ({
        index: s.index,
        visual_type: VISUAL_TYPES.includes(s.visual_type) ? s.visual_type : 'contextual',
        subject: String(s.subject).slice(0, 120),
        search_queries: (Array.isArray(s.search_queries) ? s.search_queries : []).map(String).filter((q: string) => q.trim().length > 1).slice(0, 5),
        people: (Array.isArray(s.people) ? s.people : []).map(String),
        places: (Array.isArray(s.places) ? s.places : []).map(String),
        rationale: String(s.rationale ?? '').slice(0, 300),
      }));
  } catch {
    return [];
  }
}

export async function planWithAi(ai: AiSettings, ctx: GlobalContext, segments: ParsedSegment[], onProgress?: (m: string) => void, batchSize = 30): Promise<Map<number, AiScene>> {
  if (!ai.enabled || !ai.consent || !ai.apiKey) return new Map();
  const out = new Map<number, AiScene>();
  for (let i = 0; i < segments.length; i += batchSize) {
    const batch = segments.slice(i, i + batchSize);
    onProgress?.(`AI planning timestamps ${batch[0].timestamp}–${batch[batch.length - 1].timestamp}`);
    const before = segments.slice(Math.max(0, i - 3), i).map((s) => s.text).join(' ');
    const after = segments.slice(i + batchSize, i + batchSize + 3).map((s) => s.text).join(' ');
    const prompt = buildPrompt(ctx, batch, { before, after });
    let raw = '';
    if (ai.provider === 'anthropic') raw = await callAnthropic(ai, prompt);
    else if (ai.provider === 'openai') raw = await callOpenAiCompatible(ai, prompt, 'https://api.openai.com/v1');
    else if (ai.provider === 'gemini') raw = await callGemini(ai, prompt);
    else raw = await callOpenAiCompatible(ai, prompt, ai.baseUrl ?? '');
    for (const s of parseScenes(raw)) if (s.index >= batch[0].index && s.index <= batch[batch.length - 1].index) out.set(s.index, s);
  }
  return out;
}

/** Convert a verified AI scene into a planner concept (names not present in the script are dropped). */
export function aiSceneToConcept(scene: AiScene, scriptText: string, ctx: GlobalContext): VisualConcept | null {
  const hay = ` ${normalizeKey(`${ctx.title} ${scriptText}`)} `;
  const inScript = (n: string) => hay.includes(` ${normalizeKey(n)} `);
  const people = scene.people.filter(inScript);
  const places = scene.places.filter(inScript);
  let type = scene.visual_type;
  if (type === 'portrait' && !people.length) type = 'contextual';
  const queries = uniq(scene.search_queries.map((q) => q.trim()).filter((q) => q.split(/\s+/).length <= 8));
  if (!queries.length) return null;
  const entities = ctx.entities.filter((e) => [...people, ...places].some((n) => normalizeKey(n) === e.key)).map((e) => e.key);
  const personParts = type === 'portrait' ? people[0].split(/\s+/) : [];
  return {
    type,
    subject: type === 'portrait' ? people[0] : scene.subject,
    subjectKey: normalizeKey(type === 'portrait' ? people[0] : scene.subject),
    rationale: `AI: ${scene.rationale}`,
    entities,
    requiredTerms: personParts.length > 1 ? [personParts[0], personParts[personParts.length - 1]] : personParts,
    terms: contentTerms(`${scene.subject} ${queries.join(' ')}`),
    place: places[0],
    queries: { exact: queries.slice(0, 2), expanded: queries.slice(2), archival: queries.slice(0, 1), contextual: [] },
    score: 1.05,
    source: 'ai',
  };
}
