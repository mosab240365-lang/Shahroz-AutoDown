import { describe, it, expect } from 'vitest';
import { parseScript, filenameFor } from '../../src/shared/parser/timestamps';
import { subtitlesToScript, docxToText } from '../../src/shared/parser/fileImport';
import { zipSync, strToU8 } from 'fflate';
import { UBN_SCRIPT } from '../fixtures/ubn';

describe('acceptance script', () => {
  const r = parseScript(UBN_SCRIPT);
  it('detects exactly 10 segments', () => {
    expect(r.segments.length).toBe(10);
  });
  it('has the expected timestamps and filenames', () => {
    expect(r.segments.map((s) => s.timestamp)).toEqual(['0:00', '0:05', '0:10', '0:15', '0:20', '0:24', '0:30', '0:34', '0:39', '0:44']);
    expect(r.segments.map((s) => s.filenameBase)).toEqual(['0-00', '0-05', '0-10', '0-15', '0-20', '0-24', '0-30', '0-34', '0-39', '0-44']);
  });
  it('preserves narration exactly', () => {
    const rebuilt = r.segments.map((s) => `${s.rawLabel} ${s.text}`).join(' ');
    const norm = (x: string) => x.replace(/\s+/g, ' ').trim();
    expect(norm(rebuilt)).toBe(norm(UBN_SCRIPT));
    expect(r.segments[0].text.replace(/\s+/g, ' ')).toBe('In May 2001, federal prosecutors in Manhattan announced a 31-count racketeering');
    expect(r.segments[9].text).toBe('both call themselves blood.');
  });
  it('computes durations and estimates only the final one', () => {
    expect(r.segments.slice(0, 9).map((s) => s.duration)).toEqual([5, 5, 5, 5, 4, 6, 4, 5, 5]);
    expect(r.segments.slice(0, 9).every((s) => !s.durationEstimated)).toBe(true);
    expect(r.segments[9].durationEstimated).toBe(true);
    expect(r.lastTimestamp).toBe('0:44');
  });
});

describe('formats', () => {
  it('supports brackets, hours and line-start timestamps', () => {
    const r = parseScript('[00:05] Alpha beta.\n[01:25] Gamma.\n00:01:30 - Delta here\n1:02:05 Epsilon (59:59) zeta (1:02:06) eta');
    expect(r.segments.map((s) => s.timestamp)).toEqual(['00:05', '01:25', '00:01:30', '1:02:05', '59:59', '1:02:06']);
    expect(r.segments.map((s) => s.filenameBase)).toEqual(['00-05', '01-25', '00-01-30', '1-02-05', '59-59', '1-02-06']);
    expect(r.segments[2].text).toBe('Delta here');
    expect(r.segments[4].issues).toContain('out_of_order');
  });
  it('handles duplicates deterministically', () => {
    const r = parseScript('(0:05) a (0:05) b (0:10) c');
    expect(r.segments.map((s) => s.filenameBase)).toEqual(['0-05', '0-05_2', '0-10']);
    expect(r.warnings.some((w) => w.kind === 'duplicate_timestamp')).toBe(true);
  });
  it('reports invalid timestamps and keeps their text', () => {
    const r = parseScript('(0:00) one (0:75) two (0:10) three');
    expect(r.segments.length).toBe(2);
    expect(r.segments[0].text).toBe('one (0:75) two');
    expect(r.warnings.some((w) => w.kind === 'invalid_timestamp')).toBe(true);
  });
  it('does not treat ratios or clock times inside sentences as timestamps', () => {
    const r = parseScript('(0:00) The meeting at 10:30 ended with a 3:2 vote. (0:05) Done.');
    expect(r.segments.length).toBe(2);
  });
  it('handles unicode narration', () => {
    const r = parseScript('(0:00) Ἐν ἀρχῇ ἦν ὁ λόγος — في البدء (0:04) 東京 São Paulo Zürich');
    expect(r.segments[1].text).toBe('東京 São Paulo Zürich');
  });
  it('supports scripts longer than an hour and zero padded names', () => {
    const parts: string[] = [];
    for (let s = 0; s <= 3700; s += 5) {
      const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
      const t = h ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`;
      parts.push(`(${t}) segment number ${s / 5} words here`);
    }
    const r = parseScript(parts.join(' '));
    expect(r.segments.length).toBe(741);
    expect(r.segments[740].filenameBase).toBe('1-01-40');
    expect(filenameFor(r.segments[1], 'zero_padded', r.segments)).toBe('00-00-05');
  });
  it('parses 1,200 timestamps (1h20m) quickly and in order', () => {
    const parts: string[] = [];
    for (let i = 0; i < 1200; i++) {
      const s = i * 4;
      const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
      parts.push(`[${h ? `${String(h).padStart(2, '0')}:` : ''}${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}] Line ${i} of the narration.`);
    }
    const t0 = performance.now();
    const r = parseScript(parts.join('\n'));
    expect(performance.now() - t0).toBeLessThan(2000);
    expect(r.segments).toHaveLength(1200);
    expect(r.segments[1199].timestamp).toBe('01:19:56');
    expect(r.segments[1199].filenameBase).toBe('01-19-56');
    expect(r.warnings.filter((w) => w.kind !== 'final_duration_estimated')).toHaveLength(0);
  });
});

describe('imports', () => {
  it('converts SRT and VTT', () => {
    const srt = '1\n00:00:00,000 --> 00:00:04,000\nHello <i>world</i>\n\n2\n00:00:04,500 --> 00:00:09,000\nSecond line\ncontinues\n';
    expect(subtitlesToScript(srt)).toBe('(0:00) Hello world\n(0:04) Second line continues');
    const vtt = 'WEBVTT\n\n00:01:05.000 --> 00:01:09.000\nA\n\n01:00:00.000 --> 01:00:02.000\nB\n';
    expect(subtitlesToScript(vtt)).toBe('(1:05) A\n(1:00:00) B');
  });
  it('extracts DOCX text', () => {
    const xml = '<?xml version="1.0"?><w:document><w:body><w:p><w:r><w:t>(0:00) Hello &amp; </w:t></w:r><w:r><w:t xml:space="preserve">world</w:t></w:r></w:p><w:p><w:r><w:t>(0:05) Next</w:t></w:r></w:p></w:body></w:document>';
    const zip = zipSync({ 'word/document.xml': strToU8(xml) });
    expect(docxToText(zip)).toBe('(0:00) Hello & world\n(0:05) Next');
  });
});
