import { unzipSync, strFromU8 } from 'fflate';
import { formatSeconds } from './timestamps';

/**
 * Converts uploaded transcript files into the canonical "(m:ss) narration" script form.
 * Plain text keeps its original formatting; subtitle cues become inline timestamps.
 */

const CUE_TIME = /(\d{1,2}:)?(\d{1,2}):(\d{2})[.,](\d{1,3})\s*-->\s*(\d{1,2}:)?\d{1,2}:\d{2}[.,]\d{1,3}/;

function cueSeconds(m: RegExpMatchArray): number {
  const h = m[1] ? Number(m[1].slice(0, -1)) : 0;
  return h * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

function stripCueMarkup(line: string): string {
  return line
    .replace(/<[^>]+>/g, '')
    .replace(/\{\\[^}]+\}/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .trim();
}

export function subtitlesToScript(text: string): string {
  const lines = text.replace(/\r\n?/g, '\n').replace(/^﻿/, '').split('\n');
  const cues: { sec: number; text: string[] }[] = [];
  let cur: { sec: number; text: string[] } | null = null;
  for (const line of lines) {
    const m = line.match(CUE_TIME);
    if (m) {
      cur = { sec: cueSeconds(m), text: [] };
      cues.push(cur);
      continue;
    }
    if (!cur) continue; // WEBVTT header, NOTE blocks before first cue
    if (line.trim() === '') {
      cur = cur.text.length ? null : cur;
      continue;
    }
    if (/^\d+$/.test(line.trim()) && cur.text.length === 0) continue; // SRT index
    if (/^NOTE\b/.test(line)) continue;
    cur.text.push(stripCueMarkup(line));
  }
  return cues
    .filter((c) => c.text.join(' ').trim())
    .map((c) => `(${formatSeconds(c.sec)}) ${c.text.join(' ').trim()}`)
    .join('\n');
}

function decodeXmlEntities(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&amp;/g, '&');
}

/** Extracts paragraph text from a .docx (word/document.xml) without a DOM. */
export function docxToText(bytes: Uint8Array): string {
  const files = unzipSync(bytes, { filter: (f) => f.name === 'word/document.xml' });
  const xmlBytes = files['word/document.xml'];
  if (!xmlBytes) throw new Error('This DOCX file has no word/document.xml.');
  const xml = strFromU8(xmlBytes);
  const paragraphs: string[] = [];
  const body = xml.split(/<w:body[^>]*>/)[1] ?? xml;
  for (const p of body.split(/<\/w:p>/)) {
    let out = '';
    const re = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\/>|<w:br\/>|<w:cr\/>/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(p))) {
      if (m[1] !== undefined) out += decodeXmlEntities(m[1]);
      else if (m[0].startsWith('<w:tab')) out += '\t';
      else out += '\n';
    }
    paragraphs.push(out);
  }
  return paragraphs.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

export type ImportKind = 'txt' | 'srt' | 'vtt' | 'docx';

export function detectKind(fileName: string): ImportKind | null {
  const ext = fileName.toLowerCase().split('.').pop();
  if (ext === 'txt' || ext === 'md' || ext === 'text') return 'txt';
  if (ext === 'srt') return 'srt';
  if (ext === 'vtt') return 'vtt';
  if (ext === 'docx') return 'docx';
  return null;
}

export function importTranscript(fileName: string, bytes: Uint8Array): string {
  const kind = detectKind(fileName);
  if (!kind) throw new Error('Unsupported file type. Upload TXT, SRT, VTT or DOCX.');
  if (kind === 'docx') return docxToText(bytes);
  const text = new TextDecoder('utf-8').decode(bytes).replace(/^﻿/, '');
  if (kind === 'srt' || kind === 'vtt') return subtitlesToScript(text);
  // A .txt that actually holds SRT/VTT cues
  if (CUE_TIME.test(text) && /-->/.test(text)) return subtitlesToScript(text);
  return text;
}
