import type { ParseResult, ParseWarning, ParsedSegment } from '../types';

/**
 * Universal timestamp parser.
 *
 * Every timestamp token begins a new visual placement; the narration belonging to it
 * runs until the next timestamp token. Timestamps may appear anywhere, including the
 * middle of a sentence. Narration text is preserved exactly (only outer whitespace of
 * each segment is trimmed). Timestamps are never invented and valid ones never dropped.
 */

const TIME = String.raw`\d{1,3}(?::\d{1,2}){1,2}(?:[.,]\d{1,3})?`;

// (0:05) [00:05] (01:02:05) [00:00:05.120] [00:00 - 00:05] (0:05 --> 0:09)
const BRACKETED = new RegExp(
  String.raw`[\(\[]\s*(${TIME})\s*(?:(?:-->|->|–>|[-–—]|to)\s*${TIME}\s*)?[\)\]]`,
  'g',
);

// "00:05 - Narration", "00:01:25 – Narration", "0:05 Narration" at the start of a line.
const LINE_START = new RegExp(
  String.raw`(^|\n)([ \t]*)(${TIME})(?:\s*(?:-->|->|–>)\s*${TIME})?[ \t]*(?:[-–—:|][ \t]+|[ \t]+|(?=\n)|$)`,
  'g',
);

interface Token {
  start: number; // index of token start in source
  end: number; // index right after token (narration begins here)
  raw: string;
  time: string; // time text as written (fraction removed)
  seconds: number | null;
  invalidReason?: string;
}

export function parseTimeText(t: string): { seconds: number | null; normalized: string; reason?: string } {
  const noFrac = t.replace(/[.,]\d{1,3}$/, '');
  const parts = noFrac.split(':');
  if (parts.length < 2 || parts.length > 3) return { seconds: null, normalized: noFrac, reason: 'unsupported format' };
  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isFinite(n))) return { seconds: null, normalized: noFrac, reason: 'not a number' };
  const last = parts[parts.length - 1];
  if (last.length !== 2) return { seconds: null, normalized: noFrac, reason: 'seconds must have two digits' };
  if (nums[nums.length - 1] >= 60) return { seconds: null, normalized: noFrac, reason: 'seconds must be below 60' };
  if (parts.length === 3) {
    if (parts[1].length !== 2) return { seconds: null, normalized: noFrac, reason: 'minutes must have two digits' };
    if (nums[1] >= 60) return { seconds: null, normalized: noFrac, reason: 'minutes must be below 60' };
    if (parts[0].length > 2) return { seconds: null, normalized: noFrac, reason: 'hours too large' };
    return { seconds: nums[0] * 3600 + nums[1] * 60 + nums[2], normalized: noFrac };
  }
  return { seconds: nums[0] * 60 + nums[1], normalized: noFrac };
}

function findTokens(src: string): Token[] {
  const tokens: Token[] = [];
  const taken: [number, number][] = [];
  for (const m of src.matchAll(BRACKETED)) {
    const start = m.index ?? 0;
    const end = start + m[0].length;
    const { seconds, normalized, reason } = parseTimeText(m[1]);
    tokens.push({ start, end, raw: m[0], time: normalized, seconds, invalidReason: reason });
    taken.push([start, end]);
  }
  for (const m of src.matchAll(LINE_START)) {
    const lead = (m[1] ?? '').length + (m[2] ?? '').length;
    const start = (m.index ?? 0) + lead;
    const end = (m.index ?? 0) + m[0].length;
    if (taken.some(([a, b]) => start < b && end > a)) continue;
    // A bare time at line start that is immediately followed by more digits/colons is not a timestamp.
    const { seconds, normalized, reason } = parseTimeText(m[3]);
    if (reason && /seconds must have two digits/.test(reason)) continue; // e.g. "1:5 ratio" — not a timestamp line
    tokens.push({ start, end, raw: src.slice(start, end).trim(), time: normalized, seconds, invalidReason: reason });
  }
  tokens.sort((a, b) => a.start - b.start);
  return tokens;
}

export function countWords(text: string): number {
  const m = text.trim().match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu);
  return m ? m.length : 0;
}

export function exactFilenameBase(time: string): string {
  return time.replace(/:/g, '-');
}

/** Zero-padded filename (MM-SS, or HH-MM-SS when the project exceeds one hour). */
export function paddedFilenameBase(seconds: number, useHours: boolean): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  const p = (n: number) => String(n).padStart(2, '0');
  if (useHours) return `${p(h)}-${p(m)}-${p(s)}`;
  return `${p(Math.floor(seconds / 60))}-${p(s)}`;
}

export function formatSeconds(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}

export function parseScript(input: string): ParseResult {
  const src = input.replace(/\r\n?/g, '\n').replace(/ /g, ' ');
  const tokens = findTokens(src);
  const warnings: ParseWarning[] = [];

  const valid = tokens.filter((t) => t.seconds !== null);
  for (const t of tokens) {
    if (t.seconds === null) {
      warnings.push({
        kind: 'invalid_timestamp',
        timestamp: t.raw,
        message: `Ignored invalid timestamp ${t.raw} (${t.invalidReason}). Its text stays in the previous segment.`,
      });
    }
  }

  if (valid.length === 0) {
    warnings.push({ kind: 'no_timestamps', message: 'No timestamps were detected in the script.' });
    return { segments: [], warnings, preamble: src.trim(), lastTimestamp: null, totalDuration: null, wordsPerSecond: 2.5 };
  }

  const preamble = src.slice(0, valid[0].start).trim();
  if (preamble) {
    warnings.push({
      kind: 'untimed_preamble',
      message: `Text before the first timestamp (${countWords(preamble)} words) has no timestamp; it is used for context only.`,
    });
  }

  const segments: ParsedSegment[] = valid.map((t, i) => {
    const next = valid[i + 1];
    // Narration runs to the next valid token; invalid tokens in-between remain part of the text.
    const text = src.slice(t.end, next ? next.start : src.length).replace(/^[ \t]*[-–—:|][ \t]+/, '').trim();
    return {
      index: i,
      rawLabel: t.raw,
      timestamp: t.time,
      seconds: t.seconds as number,
      endSeconds: null,
      duration: null,
      durationEstimated: false,
      text,
      filenameBase: exactFilenameBase(t.time),
      issues: [],
    };
  });

  // Duplicates and ordering
  const seenBySeconds = new Map<number, number>();
  const nameCount = new Map<string, number>();
  let maxSoFar = -1;
  for (const seg of segments) {
    if (seenBySeconds.has(seg.seconds)) {
      seg.issues.push('duplicate_timestamp');
      warnings.push({
        kind: 'duplicate_timestamp',
        timestamp: seg.timestamp,
        message: `Timestamp ${seg.timestamp} appears more than once; both segments are kept.`,
      });
    } else seenBySeconds.set(seg.seconds, seg.index);
    if (seg.seconds < maxSoFar) {
      seg.issues.push('out_of_order');
      warnings.push({ kind: 'out_of_order', timestamp: seg.timestamp, message: `Timestamp ${seg.timestamp} is earlier than a previous timestamp.` });
    }
    maxSoFar = Math.max(maxSoFar, seg.seconds);
    if (!seg.text) {
      seg.issues.push('empty_narration');
      warnings.push({ kind: 'empty_segment', timestamp: seg.timestamp, message: `Timestamp ${seg.timestamp} has no narration text.` });
    }
    // Deterministic, collision-free filenames: the first keeps the exact name.
    const n = (nameCount.get(seg.filenameBase) ?? 0) + 1;
    nameCount.set(seg.filenameBase, n);
    if (n > 1) seg.filenameBase = `${seg.filenameBase}_${n}`;
  }

  // Exact durations from consecutive timestamps
  let wordsTimed = 0;
  let secondsTimed = 0;
  for (let i = 0; i < segments.length - 1; i++) {
    const cur = segments[i];
    const next = segments[i + 1];
    if (next.seconds > cur.seconds) {
      cur.endSeconds = next.seconds;
      cur.duration = next.seconds - cur.seconds;
      const w = countWords(cur.text);
      if (w > 0 && cur.duration > 0 && cur.duration < 120) {
        wordsTimed += w;
        secondsTimed += cur.duration;
      }
    }
  }
  let wps = secondsTimed > 0 ? wordsTimed / secondsTimed : 2.5;
  wps = Math.min(4, Math.max(1.5, wps));

  // Final segment: estimate from remaining narration only.
  const last = segments[segments.length - 1];
  const lastWords = countWords(last.text);
  if (lastWords > 0) {
    last.duration = Math.max(1, Math.round(lastWords / wps));
    last.endSeconds = last.seconds + last.duration;
    last.durationEstimated = true;
    last.issues.push('final_duration_estimated');
    warnings.push({
      kind: 'final_duration_estimated',
      timestamp: last.timestamp,
      message: `Final segment duration (${last.duration}s) is estimated from ${lastWords} words at ${wps.toFixed(2)} words/second.`,
    });
  }

  const maxSeg = segments.reduce((a, b) => (b.seconds > a.seconds ? b : a), segments[0]);
  const totalDuration = maxSeg.endSeconds ?? maxSeg.seconds;
  return {
    segments,
    warnings,
    preamble,
    lastTimestamp: maxSeg.timestamp,
    totalDuration,
    wordsPerSecond: Number(wps.toFixed(3)),
  };
}

/** Filename base for a segment under the chosen naming mode. */
export function filenameFor(seg: ParsedSegment, mode: 'exact' | 'zero_padded', allSegments: ParsedSegment[]): string {
  if (mode === 'exact') return seg.filenameBase;
  const useHours = allSegments.some((s) => s.seconds >= 3600);
  const base = paddedFilenameBase(seg.seconds, useHours);
  const suffix = seg.filenameBase.match(/_(\d+)$/);
  return suffix ? `${base}_${suffix[1]}` : base;
}
