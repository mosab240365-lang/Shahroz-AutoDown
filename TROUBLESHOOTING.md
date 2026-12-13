# Troubleshooting

### A Save dialog opens for every file
Turn off **Ask where to save each file before downloading** in `chrome://settings/downloads`.

### Files have the wrong names, or are saved somewhere else
Another extension (download manager, "save as" helper) is changing downloads. Disable it for
the run. Shahroz Visual Hunter asks Chrome for the exact name `<timestamp>.<real extension>`.
It uses `overwrite`, so re-running a project replaces files instead of creating `0-05 (1).jpg`.

### "Rate limited by commons.wikimedia.org / api.openverse.org"
The free public APIs limit how fast one IP address can query them. The extension spaces its
requests per host and waits when a source asks it to. If a source stays limited, the run
continues with the other sources. Use **Retry missing** later; it searches one depth level
deeper. Shared networks (VPNs, offices, cloud machines) hit these limits sooner.

### Some timestamps are "Missing"
No eligible media matched well enough under your licence policy. For each one:
- open the row and use **Find alternatives** (searches every concept at maximum depth);
- use the Google Images / Bing / YouTube / Commons links for manual research;
- check `Reports/Missing_Visuals.csv` for the reason and the queries tried.
When **Generate maps and charts** is on (the default), a timestamp with nothing suitable gets a
text card built from the narration's own words instead of being left empty.

### A file is .webm, .gif-converted or .png instead of .jpg/.mp4
The extension never renames a file to an extension it is not.
- WebP, GIF, BMP and AVIF images are re-encoded for real (to JPEG, or to PNG when the image
  has transparency). The conversion is listed in the reports.
- WebM/Ogg video cannot be converted in the browser without FFmpeg, so it is kept as `.webm`.
  Turn off **Allow WebM/Ogg video** in Advanced settings to skip those files.
- TIFF and HEIC sources are skipped, because browsers cannot decode them.

### The run stopped when I closed the browser
It resumes by itself: a heartbeat alarm restarts unfinished projects about a minute after
the browser starts again. Finished timestamps are not downloaded again. You can also open
the dashboard and press **Resume**.

### "Open project folder" opens the Downloads folder
Chrome can only reveal a file that it downloaded and that still exists. If the first file
was moved or deleted, Chrome opens the default Downloads folder instead.

### AI planning does nothing
It needs all three: **Enable AI scene planning**, an API key, and the consent box. If the
provider call fails, the run continues with the free planner, and the reason is in the
activity log.

### Reset everything
Remove the extension and load it again. That deletes all projects, settings and keys stored
by the extension. Downloaded files stay on disk.

### A visual is wrong for its timestamp
Use the row's buttons. None of them restarts the project, and the file keeps its timestamp name:
- **Search again…**: searches this timestamp again. You can type what you want to see, for
  example "Brooklyn Bridge under construction 1878".
- **Reject & replace**: never uses that visual again, in any project, and finds another.
- **Choose**: picks one of the candidates already found.

A visual you chose or 👍'd is locked: Retry missing and gap recovery leave it alone.

### Too many portraits, maps, stock photos or text cards
Open **Advanced settings → Your preferences**:
- Mark the visual type as **Avoid**: it is used only when nothing else fits.
- Mark a source as **Avoid**: it is not searched at all.

👍/👎 on individual picks teach the same thing gradually.

### A photo is labelled "Modern view"
The narration describes an earlier period, but the only fitting licensed image of that place is
newer. The extension uses modern views only for places and context, never for historical events,
records or people, and labels them in the dashboard and in `Reports/Sources.csv`. Use
**Search again…** with a period description, or **Choose**, if you'd rather not use it.

### A named person got a text card instead of a photo
No licensed image could be verified as that exact person. The extension needs one of three things:
- the person's own Wikidata image;
- a caption naming them in full;
- a Commons category for them.

It refuses to guess from a surname or to show a relative. Add a photo manually, or use
**Search again…** with the person's full name.

### Reset what the extension has learned
**Advanced settings → Your preferences → Reset all preferences** (or *Clear learned feedback* /
*Forget rejected visuals*).
