# Changelog

All notable changes to this project are documented here. Versions follow semantic versioning.

## [1.1.0] - 2026-12-13

Documentary visual intelligence: the extension now selects visuals the way an editor would.

### Added
- **Story model.** The whole script is read first and split into scenes (runs of timestamps about the
  same subject). Each timestamp carries its historical period (years, decades such as "the late
  seventies" or "the '90s", centuries, "today"), carried forward from earlier narration when not
  restated, plus its active place and people.
- **Visual continuity.** Each visual idea has an editorial role. Within a scene, timestamps move through
  establishing shot → person → record → geography → event, as far as the narration supports it.
  Consecutive timestamps never repeat a subject or role without a reason.
- **Variety control.** Category quotas across the project (portraits, places, maps, documents,
  graphics, stock, text cards) are enforced on what was actually picked, not only on the plan.
- **Historical period accuracy.** Images dated after the narrated period are rejected for records and
  events. For places and context they are allowed only with a visible "modern view" label in the
  dashboard and reports. Undated stock is rejected for stories before 1950.
- **Exact person verification.** A portrait is used only with evidence that it shows the named person:
  the person's Wikidata image, a caption naming them in full, or a Commons category named after them.
  Surname-only matches, relatives sharing a surname, "grave/statue/house/son of X" captions and photos
  older than the person are rejected. Images of people not in the story are rejected everywhere.
- **Automatic gap recovery.** After the main pass, timestamps that ended with a text card or nothing get
  a second search: images used in the Wikipedia articles of the story's people, places and
  organisations (with the articles' own captions), ideas from neighbouring timestamps in the same
  scene, and period-specific views ("New York 1880s").
- **Quality control.** Truncated files, files the browser cannot decode, blank, black or empty-page
  frames, logos/icons/placeholders, extreme banner shapes and photos taken far from the named place
  are rejected.
- **Timestamp-level replacement.** Each row has **Search again…** (optionally with your own
  description of the shot), **Reject & replace**, **Choose** from the candidates, and 👍/👎 feedback.
  The file keeps its timestamp name; a file whose extension changes replaces the old one. Your choices
  are locked against automatic retries and gap recovery.
- **Learning preferences.** Favourite or avoid visual types and sources (Advanced settings → Your
  preferences). 👍/👎 votes are learned per type and source, and rejected visuals are never picked
  again. Preferences are stored only in this browser.
- Reports show scene, role, story period, identity evidence, period notes, how each visual was found,
  and which timestamps were recovered or chosen by you. The dashboard shows text cards and recovered
  gaps as separate counts.
- Live evaluation harness (`npm run eval`) measuring editorial quality on real scripts.

### Changed
- Entity extraction understands initials ("John A. Roebling", "P. T. Barnum"), titles ("President
  Chester A. Arthur", "Chief Justice Earl Warren"), court cases ("Brown v. Board of Education") and
  institution/place names ("Howard University", "Brooklyn Heights"). A bare surname is no longer
  attached to one person when several people share it.
- Pronouns ("he", "she") resolve to the most salient recent person, not just the last name mentioned.
- The main topic is taken from the title's real subject ("How the Brooklyn Bridge Was Built" →
  Brooklyn Bridge, "Apollo 11: The First Moon Landing" → Apollo 11).
- Legal biographies are no longer classified as true crime unless the script is actually about crime.
- Event visuals are searched as archives name them ("Apollo 11 launch 1969", "Brooklyn Bridge
  opening 1883"). Generated data cards wait while a comparably strong real visual is untried.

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
