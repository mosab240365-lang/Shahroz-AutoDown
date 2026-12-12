# Installing Shahroz Visual Hunter

The extension works in Chrome, Edge, Brave, Opera, Vivaldi and other Chromium browsers (version 116 or newer).
You do not need Python, Node.js, FFmpeg, a GPU or any API key.

## Option A: install the ready-made ZIP

1. Download `Shahroz-Visual-Hunter.zip` from the latest GitHub Release, or from the
   `Shahroz-Visual-Hunter` artifact of a CI run.
2. Unzip it into a folder you will keep, for example `Documents/Shahroz-Visual-Hunter`.
   `manifest.json` must be directly inside that folder.
3. Open `chrome://extensions` (Edge: `edge://extensions`, Brave: `brave://extensions`).
4. Turn on **Developer mode** (top right).
5. Click **Load unpacked** and select the unzipped folder.
6. Pin the extension and click its icon. The dashboard opens in a tab.

To update, replace the folder's contents with the new ZIP's contents, then click the reload
icon on the extension's card. Your projects and settings are kept.

## Option B: build from source

```bash
git clone https://github.com/mosab240365-lang/Shahroz-AutoDown.git
```

```bash
cd Shahroz-AutoDown && npm ci && npm run build && npm run package
```

Load the `dist/` folder with **Load unpacked**, or use `release/Shahroz-Visual-Hunter.zip`.

## Browser settings that matter

- **Ask where to save each file before downloading** must be **off**
  (`chrome://settings/downloads`). If it is on, Chrome shows a Save dialog for every file.
- Other download-manager extensions can rename or intercept downloads. The extension
  re-asserts its own file names, but turn those extensions off if names come out wrong.
- Files go to your normal Downloads folder:
  `Downloads/Shahroz Visual Hunter/<Project title>/`.

## First run

1. Enter the video title or topic.
2. Paste the timestamped script, or upload a TXT, SRT, VTT or DOCX file.
3. Check the timestamp count and the warnings shown under the script.
4. Click **FIND & DOWNLOAD VISUALS**.

You can close the dashboard tab. The engine keeps working, and the dashboard shows the live
state again when you reopen it.
