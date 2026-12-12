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
