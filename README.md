# Shahroz Visual Hunter

A Chromium extension (Manifest V3) that turns a timestamped documentary script into **one
licensed visual per timestamp**. Each file is named exactly after its timestamp
(`0-05.jpg`, `1-02-05.mp4`) and saved to one flat project folder, with full source and
licence reports.

You give it two things: the **video title or topic** and the **timestamped script**. Then you
press **FIND & DOWNLOAD VISUALS**. Everything else happens automatically.

- Free by default: no API keys, Python, Node.js, FFmpeg or GPU needed.
- Works in Chrome, Edge, Brave, Opera and Vivaldi (Chromium 116+).
- Installation: see [INSTALL.md](INSTALL.md). Problems: see [TROUBLESHOOTING.md](TROUBLESHOOTING.md).

## What it does

1. **Parses the script.** It accepts `(0:00)`, `[00:05]`, `(1:02:05)`, `00:05 - text`, timestamps
   in the middle of sentences, and TurboScribe/LocalScribe exports. You can upload TXT, SRT, VTT
   or DOCX.
   - The narration is kept exactly as written.
   - Invalid, duplicate and out-of-order timestamps are reported, never silently dropped.
   - The final segment's duration is estimated from the script's speaking rate and marked as
     estimated.
2. **Reads the whole script first.** It extracts people, places, organisations, years and
   events, and disambiguates them with Wikidata (for example, *Manhattan* → the New York borough,
   with coordinates). It gets a Wikipedia summary of the topic and detects the niche and tone.
   - Pronouns and phrases like "the gang" or "the city" are resolved across timestamp
     boundaries.
   - A timestamp that splits a sentence is understood through the complete sentence. The
     fragment `(0:05) indictment` is searched as *United Blood Nation indictment*, not as
     "indictment".
3. **Plans one visual concept per timestamp.** Examples are a portrait of a named person, the
   courthouse for a legal scene, a comparison map when two regions are contrasted, a timeline
   when dated events are listed, or the organisation or place itself.
   - Adjacent timestamps get complementary visuals instead of repeating a subject.
4. **Searches in passes:**
   1. direct: the image Wikidata verifies for the entity
   2. exact
   3. expanded
   4. archival
   5. contextual
   6. generated graphic
   7. text card built from the narration
   8. unresolved

   Searching stops as soon as a candidate clears the bar for that pass. Results are cached in
   IndexedDB, and every host is rate-limited politely.
5. **Ranks** candidates with weighted factors: semantic 30, entity 20, historical 15,
   location 10, quality 10, credibility 10, diversity 5.
   - Licence eligibility is a **separate, mandatory filter**. A high score never overrides it.
   - Relevance is scored from **metadata** (titles, descriptions, categories, dates, places).
     The extension does not analyse pixels and never claims it did.
6. **Downloads and verifies.**
   - The real format is read from the file's first bytes. WebP, GIF, BMP and AVIF are really
     re-encoded to JPEG (or PNG when transparent). WebM is kept as `.webm`, never renamed.
   - Duplicates are rejected by URL, asset ID, SHA-256 and perceptual hash.
   - Videos stream straight to disk, with size limits and preference for clips that cover the
     segment's duration.
7. **Writes reports** to `Reports/`: Sources.csv, Visual_Timeline.csv, Attributions.txt,
   Missing_Visuals.csv, Project.json and Research_Report.html.

## How it chooses visuals: thinking like an editor

- **Whole story first.** The script is split into scenes (runs of timestamps about the same subject).
  Every timestamp knows its historical period, even when the narration doesn't restate it: "In May
  2001…" carries forward until a new date appears. It also knows the active place and the people it
  refers back to ("He", "the gang").
- **Complementary shots.** Within a scene, consecutive timestamps move through an editor's sequence
  as far as the narration allows: establishing shot of the place → the person → a historical record →
  geographic context (map) → event footage. The same subject or role is not repeated back to back,
  and project-wide quotas stop portraits, maps, documents, stock or text cards from dominating.
- **Right period.** For a passage about the 1870s, a 2016 photo can't stand in for a historical
  event or record. A modern photo of a place that still exists may be used, but it is labelled
  "Modern view" in the dashboard and reports.
- **Right person.** A portrait is used only when there is evidence it shows that exact person: the
  person's own Wikidata image, a caption naming them in full, or a Commons category for them.
  - A surname alone is not enough, and relatives who share it are never substituted.
  - "Grave of…", "statue of…" and "son of…" captions are rejected, as are photos dated before the
    person was born.
  - Pictures of people who are not in the story are never used.
- **No gaps if avoidable.** After the main pass, timestamps left with a text card or nothing are
  searched again. That search uses images from the Wikipedia articles of the story's own people,
  places and organisations (with their captions), ideas from neighbouring timestamps, and
  period-specific views.
- **Quality control.** Broken, truncated, blank, black or empty-page files are rejected, along with
  logos, icons, placeholders, banner-shaped strips and photos taken far from the named place.
- **You stay in charge of every timestamp.** Each row in the timeline has these actions:
  - **Search again…**: optionally type what you want to see.
  - **Reject & replace**: never use this visual again, and find another.
  - **Choose**: pick from the candidates already found.
  - **👍/👎**: rate the pick.

  The file keeps its timestamp name, and a visual you chose is never overwritten by automatic
  retries.
- **It learns your taste.** Under **Advanced settings → Your preferences**, mark visual types (portraits,
  maps, stock, text cards…) and sources as *Favourite* or *Avoid*. Your 👍/👎 votes adjust future
  rankings, and visuals you rejected are never picked again. All of this stays in your browser.

## Measured results (1.1.0 vs 1.0.0)

Four real scripts (44 timestamps): the United Blood Nation acceptance script, the building of the
Brooklyn Bridge, Thurgood Marshall and Apollo 11. They ran live on GitHub Actions through both
versions and were scored with the same yardsticks. Full per-timestamp picks are in
[eval/REPORT.md](eval/REPORT.md).

| Metric | 1.0.0 | 1.1.0 |
|---|---:|---:|
| Licensed media (real photos/footage) | 39 | 40 |
| Text cards (no licensed match) | 3 | 1 |
| Period violations (image from the wrong era for a record/event) | 5 | 0 |
| Portraits without identity evidence | 8 | 0 |
| Unrelated people shown | 5 | 0 |
| Portraits with identity evidence (Wikidata / full-name caption / category) | 0 | 14 |
| Modern views clearly labelled | 0 | 7 |
| Back-to-back timestamps with the same kind of visual | 10 | 4 |
| Same work used twice | 1 | 0 |

Every violation count is measured by the 1.1.0 checks, applied identically to both versions'
picks, so they show what 1.1.0 prevents rather than independent ground truth.

## Output layout

```
Downloads/
└── Shahroz Visual Hunter/
    └── <Project title>/
        ├── 0-00.jpg
        ├── 0-05.png
        ├── 0-10.jpg
        ├── …
        ├── Alternatives/          (only if alternatives > 0)
        │   └── 0-05_alt1.jpg
        └── Reports/
            ├── Sources.csv
            ├── Visual_Timeline.csv
            ├── Attributions.txt
            ├── Missing_Visuals.csv
            ├── Project.json
            └── Research_Report.html
```

- Filenames are the timestamp with `:` replaced by `-`. An optional zero-padded mode gives
  `00-05`.
- When a script repeats a timestamp, the repeats get deterministic suffixes: `0-05`, `0-05_2`.
- **Export ZIP** builds `Shahroz Visual Hunter/<Project title>.zip` as a stream.

## Sources

| Source | Media | Key | Status |
|---|---|---|---|
| Wikimedia Commons | images, video | none | active |
| Library of Congress | photos | none | active (rights advisory checked per item) |
| Openverse | CC images | none (optional client credentials for higher quota) | active |
| Internet Archive | public video | none | active (MP4 only; size-limited) |
| NASA Image and Video Library | images, video | none | active for science/space topics |
| Pexels | stock photos and video | free key | active when a key is entered |
| Pixabay | stock photos and video | free key | active when a key is entered |
| Wikidata + Wikipedia | knowledge (entities, verified portraits, coordinates) | none | active |
| Natural Earth (bundled) | map geometry | none | active, offline |
| Google Images, Bing Images, YouTube | — | — | **manual research links only**: nothing is scraped or auto-downloaded |
| Smithsonian, Europeana, Flickr API, Unsplash, US National Archives, World Bank/OWID | — | — | **not implemented** (shown as such in the dashboard) |

The dashboard's *Provider status* table shows the live status from your own settings.

## Licences and responsibility

- The default policy is **commercial reuse**. It allows Public Domain, CC0, CC BY, CC BY-SA,
  US-government works, Library of Congress items marked "no known restrictions", and
  stock-licence sources.
  - NC and ND licences are excluded, because documentary editing modifies the work.
  - **Unknown rights are never auto-downloaded.**
- Media that matches well but whose rights are unclear is listed as *review only* with a link.
  It is not downloaded.
- Licences are reported exactly as each source publishes them. Publicly available is not the
  same as free to reuse: check `Attributions.txt` and the source pages before publishing.
- For crime topics, photos whose metadata suggests private individuals in a criminal or gang
  context (mugshots, people flashing hand signs, "gang members") are never auto-selected.
  Appearance is never treated as evidence of involvement.
- The extension does not bypass logins, paywalls, CAPTCHAs, DRM or any site's access
  restrictions.

## Optional AI scene planning

AI planning is off by default; the free rule-based planner always runs. You can enable
Anthropic Claude, OpenAI, Google Gemini or any OpenAI-compatible endpoint under
**Advanced settings → Optional AI scene planning**.

- The narration is sent to the provider only after you tick the consent box.
- AI suggestions are added as extra concepts. Names the AI mentions that are not in your
  script are discarded.
- If the call fails, the run continues without AI.

API keys are stored only in `chrome.storage.local` in your browser. They are never written to
project files, reports, logs or the package.

## Reliability

- The engine runs in an offscreen document. Its state is saved to IndexedDB after every
  timestamp.
- You can close the dashboard. If the browser or service worker restarts, a one-minute
  heartbeat alarm resumes unfinished projects. Finished timestamps are not downloaded again.
- Concurrency is bounded per host, and failing sources are dropped by a circuit breaker so one
  broken API cannot stall a run.
- Unit-tested with 1,000+ timestamps (parsing and planning) and with scripts over one hour long.

## Known limitations

- **Editorial judgement is rule-based.** Scenes, roles, periods and identity checks come from the text
  and the sources' metadata. They follow consistent rules but can't match a human editor's taste
  in every case; use 👍/👎, Search again and Choose to correct picks.
- **Stricter checks cost time and some coverage.** Rejecting unverifiable people, wrong periods and
  look-alike names means more candidates are tried, and gap recovery runs a second search. Expect a
  project to take longer than in 1.0. When nothing trustworthy is found, a timestamp gets a
  narration text card rather than a doubtful photo.
- **Gap recovery may choose general B-roll.** When nothing specific exists (for example, no free
  photo of a private individual), recovery can pick a view of the story's place or period. Check
  recovered rows (tagged *recovered automatically*).
- **Undated images can't be period-checked.** When a source gives no date and the title has no year,
  the image is judged on its other metadata. Commons dates are sometimes upload or scan dates.
- **Relevance is judged from metadata, not image content.** There is no CLIP or vision model,
  so a mislabelled file can still be chosen. Each row shows its source and score so you can
  replace it with one click.
- **No video trimming or transcoding.** The extension prefers clips long enough for the
  segment, but it cannot cut or convert video without FFmpeg. WebM/Ogg stays `.webm`/`.ogv`.
- TIFF and HEIC sources are skipped, because browsers cannot decode them.
- Public APIs rate-limit by IP address. Large projects on shared networks run slower. Openverse's
  anonymous quota is small; free client credentials raise it.
- Generated graphics use only data the narration states, or verified coordinates. They never
  invent numbers.
- Chrome's "Ask where to save each file" setting, and download-manager extensions, can
  interfere with automatic saving.

## Development

```bash
npm ci
```

```bash
npm run typecheck && npm test
```

```bash
npm run build && npm run package
```

```bash
npm run test:integration
```

```bash
npm run test:e2e
```

```bash
NODE_USE_ENV_PROXY=1 EVAL_LABEL=new npm run eval
```

`npm run eval` runs four real scripts (the acceptance script plus Brooklyn Bridge, Thurgood Marshall
and Apollo 11, in `tests/fixtures`) through the live pipeline and scores the result:
- licensed media vs text cards vs gaps;
- period violations, unverified portraits and unrelated people;
- category variety and duplicates.

Point `EVAL_ROOT` at another checkout to compare versions with the same yardsticks.

- `npm test` runs offline unit tests: the parser (including the acceptance script), licences,
  ranking and ethics filters, duplicate detection, format sniffing, planning and reports.
- `npm run test:integration` runs live calls to the real sources. Behind a proxy in Node, set
  `NODE_USE_ENV_PROXY=1`.
- `npm run test:e2e` loads `dist/` into Chromium with Playwright, runs the United Blood Nation
  acceptance script through the real dashboard, and checks the files written to disk. It
  needs Playwright with Chromium.

Project structure:

```
src/background/sw.ts        service worker: dashboard tab, offscreen lifecycle, downloads API, resume heartbeat
src/offscreen/engine.ts     engine: plan → research → verify → convert → dedupe → save → reports/ZIP
src/dashboard/              React dashboard
src/shared/parser/          timestamp parser, SRT/VTT/DOCX import
src/shared/nlp/             entities, context, niche, planner
src/shared/knowledge/       Wikidata and Wikipedia
src/shared/providers/       media sources and licence parsing
src/shared/rank/            scoring
src/shared/graphics/        maps and charts (d3-geo + Natural Earth)
src/shared/reports/         CSV/TXT/JSON/HTML reports
```

Releases: push a tag `vX.Y.Z` that matches `manifest.json`. The release workflow builds, tests
and publishes `Shahroz-Visual-Hunter.zip`.

## License

MIT. See [LICENSE](LICENSE). Downloaded media keeps its own licence, recorded in the reports.
