// Core domain types shared by the dashboard, background service worker and offscreen engine.

export type VisualType =
  | 'portrait'
  | 'photo'
  | 'archival_photo'
  | 'video'
  | 'archival_video'
  | 'location'
  | 'building'
  | 'document'
  | 'illustration'
  | 'map'
  | 'comparison_map'
  | 'timeline'
  | 'chart'
  | 'comparison'
  | 'stat_card'
  | 'title_card'
  | 'contextual';

export type MediaKind = 'image' | 'video' | 'graphic';

/** The editorial job a visual does in a scene (used for continuity across timestamps). */
export type VisualRole = 'establishing' | 'person' | 'record' | 'geography' | 'event' | 'data' | 'context' | 'card';

/** Coarse category used for variety control and user preferences. */
export type VisualCategory =
  | 'portrait'
  | 'place'
  | 'map'
  | 'document'
  | 'archival'
  | 'event'
  | 'graphic'
  | 'title_card'
  | 'contextual'
  | 'video'
  | 'stock';

/** The historical period a timestamp is about. */
export interface StoryPeriod {
  year?: number;
  from?: number;
  to?: number;
  /** Where the period came from: the timestamp itself, its sentence, carried forward, or the whole story. */
  source: 'segment' | 'sentence' | 'inherited' | 'topic' | 'present' | 'none';
  label?: string;
}

/** Where a timestamp sits in the story. */
export interface StoryPosition {
  sceneId: number;
  scenePos: number;
  sceneLength: number;
  focus?: string; // entity key the scene is about
  focusName?: string;
  period: StoryPeriod;
  place?: string; // active place (explicit or carried forward)
  people: string[]; // people active in this timestamp (explicit or referred back to)
}

export interface ParsedSegment {
  index: number;
  /** Exact timestamp token as written, including brackets, e.g. "(0:05)". */
  rawLabel: string;
  /** Timestamp text without brackets as written, e.g. "0:05" or "01:02:05". */
  timestamp: string;
  seconds: number;
  /** Start of the next segment (when known and later than this one). */
  endSeconds: number | null;
  duration: number | null;
  durationEstimated: boolean;
  /** Exact narration belonging to this placement (only outer whitespace trimmed). */
  text: string;
  /** Filename without extension, e.g. "0-05". */
  filenameBase: string;
  issues: SegmentIssue[];
}

export type SegmentIssue = 'duplicate_timestamp' | 'out_of_order' | 'empty_narration' | 'final_duration_estimated';

export interface ParseWarning {
  kind:
    | 'invalid_timestamp'
    | 'duplicate_timestamp'
    | 'out_of_order'
    | 'untimed_preamble'
    | 'empty_segment'
    | 'no_timestamps'
    | 'final_duration_estimated';
  message: string;
  timestamp?: string;
}

export interface ParseResult {
  segments: ParsedSegment[];
  warnings: ParseWarning[];
  preamble: string;
  lastTimestamp: string | null;
  /** Seconds covered including the (possibly estimated) final segment. */
  totalDuration: number | null;
  wordsPerSecond: number;
}

// ---------------------------------------------------------------- Knowledge

export type EntityKind = 'person' | 'place' | 'organization' | 'event' | 'work' | 'thing' | 'date' | 'unknown';

export interface Entity {
  key: string; // normalized lower-case key
  name: string; // display name as found in script
  kind: EntityKind;
  mentions: number;
  firstSegment: number;
  segments: number[];
  aliases: string[];
  wikidataId?: string;
  description?: string;
  wikipediaTitle?: string;
  imageFile?: string; // Commons file name (P18)
  coords?: { lat: number; lon: number };
  countryId?: string;
  year?: number; // birth/inception/point in time year for period context
  /** Confidence the Wikidata match is the right entity (0-1). */
  matchConfidence?: number;
  deathYear?: number;
}

export interface GlobalContext {
  title: string;
  mainTopic: string;
  niche: NicheId;
  nicheScores: Record<string, number>;
  tone: string;
  entities: Entity[];
  years: number[];
  period: { from: number | null; to: number | null };
  keywords: string[];
  topicSummary?: string;
  topicWikipedia?: string;
  aiAssisted: boolean;
}

export type NicheId =
  | 'true_crime'
  | 'biblical'
  | 'history'
  | 'hiphop'
  | 'business'
  | 'science'
  | 'travel'
  | 'general';

export interface VisualConcept {
  type: VisualType;
  subject: string; // human-readable visual subject, e.g. "Manhattan federal courthouse"
  subjectKey: string;
  rationale: string;
  entities: string[]; // entity keys this concept depends on
  requiredTerms: string[]; // terms that MUST be present in metadata (e.g. person name)
  requiredAny?: string[]; // at least one of these phrases must be present (e.g. organisation name or alias)
  headTerms?: string[]; // the visual noun (courthouse, indictment…); missing → strong penalty
  terms: string[]; // weighted descriptive terms for relevance scoring
  place?: string;
  year?: number;
  queries: { exact: string[]; expanded: string[]; archival: string[]; contextual: string[] };
  graphic?: GraphicSpec;
  score: number;
  /** Editorial role in the scene (establishing, person, record, geography, event...). */
  role?: VisualRole;
  /** Score after continuity/variety adjustments in the plan. */
  adjusted?: number;
  /** Historical period the visual should match. */
  period?: StoryPeriod;
  source: 'rules' | 'ai';
}

export type GraphicSpec =
  | { kind: 'locator_map'; places: GeoPoint[]; title: string }
  | { kind: 'comparison_map'; places: GeoPoint[]; title: string }
  | { kind: 'timeline'; events: { year: number; label: string }[]; title: string }
  | { kind: 'bar_chart'; bars: { label: string; value: number }[]; title: string; unit?: string }
  | { kind: 'comparison'; left: string; right: string; caption: string; title: string }
  | { kind: 'stat_card'; value: string; caption: string; title: string }
  /** Last-resort typographic card: the subject plus the narration's own words. Contains no data. */
  | { kind: 'title_card'; heading: string; subject: string; quote: string };

export interface GeoPoint {
  name: string;
  lat: number;
  lon: number;
  source: string; // e.g. "Wikidata Q11299"
  region?: string; // US state name for highlighting
  highlight?: string[]; // US states / countries to shade
}

export interface SegmentPlan {
  segmentIndex: number;
  contextText: string; // full sentence(s) covering the segment
  resolvedText: string; // context with pronouns annotated
  entities: string[]; // entity keys explicitly in segment
  resolvedEntities: string[]; // via coreference / sentence context
  years: number[];
  concepts: VisualConcept[]; // ranked; [0] is the chosen one after rotation
  chosen: number;
  story?: StoryPosition;
}

// ---------------------------------------------------------------- Rights

export type RightsStatus =
  | 'public_domain'
  | 'cc0'
  | 'cc_by'
  | 'cc_by_sa'
  | 'cc_by_nc'
  | 'cc_by_nd'
  | 'cc_by_nc_nd'
  | 'cc_by_nc_sa'
  | 'no_known_restrictions'
  | 'us_government'
  | 'stock_license'
  | 'generated'
  | 'unknown';

export interface Rights {
  status: RightsStatus;
  license: string;
  licenseUrl?: string;
  commercialUse: 'yes' | 'no' | 'unknown';
  modification: 'yes' | 'no' | 'unknown';
  attributionRequired: boolean;
  attributionText: string;
  notes?: string;
}

export type RightsPolicy = 'commercial' | 'noncommercial' | 'public_domain_only';

// ---------------------------------------------------------------- Candidates

export interface Candidate {
  id: string; // provider:assetId
  provider: string;
  assetId: string;
  kind: 'image' | 'video';
  title: string;
  description: string;
  tags: string[];
  creator: string;
  date?: string;
  year?: number;
  sourcePageUrl: string;
  thumbnailUrl: string;
  /** Direct media URL if known at search time; otherwise resolved later. */
  mediaUrl?: string;
  mime?: string;
  width?: number;
  height?: number;
  durationSec?: number;
  fileSize?: number;
  coords?: { lat: number; lon: number };
  rights: Rights;
  credibility: number; // 0-1 base credibility of the source
  query: string;
  pass: SearchPass;
  // scoring
  score?: number;
  scoreBreakdown?: Record<string, number>;
  eligible?: boolean;
  rejectReason?: string;
  dhash?: string;
  /** How the identity of a pictured person was verified (portraits only). */
  verification?: { level: 'wikidata' | 'caption' | 'category'; detail: string };
  /** Set when a modern image is used for an earlier period (clearly labelled as modern context). */
  periodNote?: string;
  /** Quality-control findings (e.g. converted, upscaled thumbnail). */
  qualityNotes?: string[];
  /** Where the candidate came from beyond a plain search (e.g. "Wikipedia article: Brooklyn Bridge"). */
  origin?: string;
  /** The source file is a vector drawing (SVG): icons, emblems, flags, diagrams. */
  drawing?: boolean;
}

export type SearchPass = 'direct' | 'exact' | 'expanded' | 'archival' | 'contextual' | 'generated';

// ---------------------------------------------------------------- Project state

export type SegmentStatus =
  | 'pending'
  | 'researching'
  | 'selected'
  | 'downloading'
  | 'done'
  | 'missing'
  | 'error'
  | 'awaiting_download';

export interface DownloadRecord {
  downloadId?: number;
  filename: string; // relative path under Downloads
  savedName: string; // e.g. 0-05.jpg
  mime: string;
  ext: string;
  bytes: number;
  sha256?: string;
  dhash?: string;
  sourceUrl: string; // the URL bytes were fetched from
  downloadedAt: string;
  converted?: string; // e.g. "webp→jpg"
  candidateId: string;
}

export interface SegmentState extends ParsedSegment {
  projectId: string;
  status: SegmentStatus;
  plan?: SegmentPlan;
  concept?: VisualConcept;
  candidates: Candidate[]; // top candidates kept (metadata only)
  reviewLinks: Candidate[]; // relevant but not eligible for auto download
  selectedId?: string;
  selected?: Candidate;
  download?: DownloadRecord;
  alternatives: DownloadRecord[];
  attempts: number;
  passesRun: SearchPass[];
  error?: string;
  missingReason?: string;
  reuseNote?: string;
  startedAt?: number;
  finishedAt?: number;
  historicalConfidence?: 'high' | 'medium' | 'low';
  /** The user picked or confirmed this visual: automatic retries and gap recovery leave it alone. */
  userLocked?: boolean;
  /** Candidates the user rejected for this timestamp. */
  rejectedIds?: string[];
  /** Filled by automatic gap recovery after the main pass. */
  recovered?: boolean;
  feedback?: 'up' | 'down';
  /** Category of the final visual (for variety statistics). */
  category?: VisualCategory;
}

export type ProjectStatus = 'draft' | 'running' | 'paused' | 'completed' | 'cancelled' | 'error';

export interface ProjectStats {
  total: number;
  researched: number;
  found: number;
  downloaded: number;
  missing: number;
  duplicatesRejected: number;
  images: number;
  videos: number;
  maps: number;
  charts: number;
  bytes: number;
  currentTimestamp?: string;
  currentSubject?: string;
  avgSecondsPerSegment?: number;
  titleCards?: number;
  recovered?: number;
}

export interface Project {
  id: string;
  title: string;
  folderName: string;
  createdAt: string;
  updatedAt: string;
  status: ProjectStatus;
  settings: Settings;
  parse: Omit<ParseResult, 'segments'>;
  context?: GlobalContext;
  stats: ProjectStats;
  log: { t: string; level: 'info' | 'warn' | 'error'; msg: string }[];
  reportsWrittenAt?: string;
  firstDownloadId?: number;
}

// ---------------------------------------------------------------- Settings

export interface Settings {
  visualPreference: 'automatic' | 'images_only' | 'videos_only' | 'prefer_images' | 'prefer_videos' | 'archives_first';
  searchDepth: 'fast' | 'balanced' | 'deep' | 'maximum';
  imageQuality: 'best' | 'hd' | 'fullhd' | '4k';
  aspectRatio: 'automatic' | '16:9' | '9:16' | '1:1';
  duplicateProtection: 'standard' | 'strict';
  downloadMode: 'automatic' | 'preview' | 'research_links';
  alternatives: 0 | 2 | 5;
  rightsPolicy: RightsPolicy;
  filenameMode: 'exact' | 'zero_padded';
  graphicResolution: '1080p' | '4k';
  generateGraphics: boolean;
  maxVideoMB: number;
  storageLimitMB: number; // 0 = unlimited
  allowWebm: boolean;
  weights: ScoreWeights;
  providers: Record<string, boolean>;
  keys: ApiKeys;
  ai: AiSettings;
}

export interface ScoreWeights {
  semantic: number;
  entity: number;
  historical: number;
  location: number;
  quality: number;
  credibility: number;
  diversity: number;
}

export interface ApiKeys {
  pexels?: string;
  pixabay?: string;
  openverseClientId?: string;
  openverseClientSecret?: string;
}

export interface AiSettings {
  enabled: boolean;
  consent: boolean;
  provider: 'anthropic' | 'openai' | 'gemini' | 'compatible';
  apiKey?: string;
  model?: string;
  baseUrl?: string;
}

// ---------------------------------------------------------------- Messages

export type EngineCommand =
  | { type: 'engine:start'; projectId: string; secrets: SecretsPayload }
  | { type: 'engine:resume'; projectId: string; secrets: SecretsPayload }
  | { type: 'engine:pause'; projectId: string }
  | { type: 'engine:cancel'; projectId: string }
  | { type: 'engine:retryMissing'; projectId: string; secrets: SecretsPayload }
  | { type: 'engine:replace'; projectId: string; segmentIndex: number; candidateId: string; secrets: SecretsPayload }
  | { type: 'engine:findAlternatives'; projectId: string; segmentIndex: number; secrets: SecretsPayload }
  | { type: 'engine:downloadSelected'; projectId: string; segmentIndexes?: number[]; secrets: SecretsPayload }
  | { type: 'engine:researchOne'; projectId: string; segmentIndex: number; query?: string; excludeIds?: string[]; secrets: SecretsPayload }
  | { type: 'engine:exportReports'; projectId: string }
  | { type: 'engine:exportZip'; projectId: string }
  | { type: 'engine:ping' };

export interface SecretsPayload {
  keys: ApiKeys;
  ai: AiSettings;
  /** Local user preferences (not secret, but delivered with the same payload). */
  prefs?: UserPrefs;
}

export type PrefChoice = 'favorite' | 'neutral' | 'rejected';

/** Preferences learned from the user, stored locally (chrome.storage.local). */
export interface UserPrefs {
  types: Partial<Record<VisualCategory, PrefChoice>>;
  sources: Record<string, PrefChoice>;
  feedback: { types: Partial<Record<VisualCategory, { up: number; down: number }>>; sources: Record<string, { up: number; down: number }> };
  rejectedAssets: string[];
  favoriteAssets: string[];
}

export interface ProgressEvent {
  type: 'progress';
  projectId: string;
  status: ProjectStatus;
  stats: ProjectStats;
  segmentIndex?: number;
  message?: string;
}
