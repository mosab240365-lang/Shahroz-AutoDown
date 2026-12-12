import type { ApiKeys, Candidate, NicheId, SearchPass } from '../types';

export interface SearchRequest {
  query: string;
  kind: 'image' | 'video';
  limit: number;
  pass: SearchPass;
  targetWidth: number;
  signal?: AbortSignal;
}

export interface ResolvedMedia {
  url: string;
  mime?: string;
  bytes?: number;
  width?: number;
  height?: number;
  durationSec?: number;
}

export interface ProviderContext {
  keys: ApiKeys;
  niche: NicheId;
}

export type ProviderStatus = 'active' | 'requires_key' | 'disabled';

export interface MediaProvider {
  id: string;
  name: string;
  kinds: ('image' | 'video')[];
  keyless: boolean;
  archival: boolean;
  homepage: string;
  rightsSummary: string;
  /** Whether the provider can be used with the supplied keys. */
  available(ctx: ProviderContext): boolean;
  /** Optional relevance gate (e.g. NASA only for science/space queries). */
  relevant?(query: string, ctx: ProviderContext): boolean;
  search(req: SearchRequest, ctx: ProviderContext): Promise<Candidate[]>;
  /** Resolve the final downloadable file (best rendition) for a candidate. */
  resolve(c: Candidate, ctx: ProviderContext, opts: { maxBytes: number; targetWidth: number; allowWebm: boolean }): Promise<ResolvedMedia>;
  /** Verify rights in detail for a short-listed candidate (may update c.rights). */
  verifyRights?(c: Candidate, ctx: ProviderContext): Promise<void>;
}
