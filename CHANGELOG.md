# Changelog

All notable changes to this project are documented here. Versions follow semantic versioning.

## [1.0.0] - 2026-12-12

### Added
- Manifest V3 Chromium extension with a dark dashboard. Inputs are a title and a timestamped
  script (paste, or upload TXT, SRT, VTT or DOCX); one button starts the run.
- Timestamp parser: `(0:00)`, `[00:05]`, `(1:02:05)`, line-start `00:05 -` styles, and
  timestamps mid-sentence. It preserves the narration exactly; reports invalid, duplicate and
  out-of-order timestamps; and estimates the final segment's duration (marked as estimated).
  Handles scripts over one hour and 1,000+ timestamps.
- Whole-script understanding before search: entity extraction, Wikidata disambiguation and
  coordinates, Wikipedia topic summary, niche and tone detection, coreference across timestamp
  boundaries, and complete-sentence context for fragments.
- One primary visual per timestamp, with concept rotation so adjacent timestamps get
  complementary visuals.
- Multi-pass search: direct (verified Wikidata image), exact, expanded, archival, contextual,
  generated graphic, then unresolved. Results are cached in IndexedDB and rate-limited per host.
- Keyless sources: Wikimedia Commons, Library of Congress, Openverse, Internet Archive and NASA.
  Pexels and Pixabay work with free API keys.
- Weighted ranking (semantic 30, entity 20, historical 15, location 10, quality 10,
  credibility 10, diversity 5) plus a separate, mandatory licence-eligibility filter
  (commercial / non-commercial / public-domain-only).
- Duplicate protection by URL, asset ID, SHA-256 and perceptual hash (dHash).
- Real format verification from file signatures. Genuine WebP/GIF/BMP/AVIF → JPEG/PNG
  conversion; WebM is never renamed.
- Exact timestamp filenames (`0-05.jpg`, `1-02-05.mp4`), with an optional zero-padded mode and
  deterministic suffixes for duplicate timestamps.
- Generated 1920×1080 (optional 4K) graphics: locator and comparison maps from bundled Natural
  Earth data, timelines, bar charts and stat cards from figures stated in the narration, and a
  narration text card as the last resort.
- Reports: Sources.csv, Visual_Timeline.csv, Attributions.txt, Missing_Visuals.csv,
  Project.json and Research_Report.html (plus Research_Links.csv in research-links mode).
  Streaming ZIP export.
- Durable queue in IndexedDB. Work survives the tab closing, service-worker suspension and
  browser restarts, and resumes without downloading again.
- Optional AI scene planning (Anthropic, OpenAI, Gemini, OpenAI-compatible). It needs explicit
  consent before any narration is sent.
- Unit tests, live integration tests, a Playwright end-to-end acceptance test, and CI and
  release workflows.
