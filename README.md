# Stream Tape

**[Replay the demo](https://technology1521.github.io/stream-tape/?lang=en)** · [简体中文](README.zh-CN.md) · [Offline HTML](https://github.com/technology1521/stream-tape/releases/latest/download/stream-tape.html) · [Download ZIP](https://github.com/technology1521/stream-tape/archive/refs/heads/main.zip) · [Example capture](examples/pause.sse) · [MIT](LICENSE)

**Replay an AI response one event at a time.** Drop in SSE or JSONL, find the longest pause and attach a redacted timeline to a GitHub issue.

![Stream Tape replaying a story, with an 820 ms pause in the event log](docs/preview.png)

[Watch the 12-second replay and follow the four-event example](https://technology1521.github.io/notes/sse-timing/) to see which intervals a capture can measure.

[How four SSE events became five](https://technology1521.github.io/notes/sse-byte-split/) Split an 83-byte sample at any byte boundary. Try cut 52 to see how one line ending can turn into two. Stream Tape checks the saved file.

### Try it in 30 seconds

1. Download the repository ZIP, extract it, and open **index.html** in a modern browser. Keep the files together. No install, server, API key or internet connection is required.
2. Press **Play**. Select **Longest gap** to land on the event immediately after the 820 ms pause. Click **Raw event** to see the corresponding source.
3. Open the title menu and choose **Signal cut short**. The inspector keeps the readable prefix when the final JSON object breaks. **Observatory overload** shows a server error instead.
4. Drag in your own file or choose **Import stream** to paste a capture. **Save .txt** always exports the entire recovered transcript, even while paused.

Use **←** and **→** to step through events, or drag the time cursor to seek. **Space** toggles playback when the page background has focus. Adjust playback speed from 0.25× to 8×.

### Share the pause in a GitHub issue

Open [the 820 ms pause](https://technology1521.github.io/stream-tape/#sample=orbit&event=20&lang=en) and choose **Issue report**. Review the timeline and Markdown, click **Copy Markdown** to paste the table into an issue, then attach the image from **Save timeline PNG**. **Save .md** downloads the same Markdown. The report covers the entire capture at any playback position. If clipboard access fails, the app selects the Markdown for manual copying.

![Fictional stream with first text at 310 ms and an 820 ms gap between events 19 and 20](docs/issue.png)

The green dot marks the first event containing text. The orange bracket spans the longest wait between consecutive events, including non-text events. Both use the first captured event as time zero. Waiting before that event is unknown. Untimed or out-of-order captures show event order and leave measurements blank. Tied timestamps can give a measured **0 ms**.

The report includes relative timing, event positions, counts and fixed labels. Markdown groups diagnostics by code and first occurrence. It excludes requests, text, model names, file paths, error details and absolute timestamps. PNG ticks have equal height regardless of text length. Review timing patterns before sharing. The full transcript is available separately from **Save .txt**.

For an exact four-event reproduction, import [pause.sse](examples/pause.sse) and compare the [Markdown output](examples/issue.md). You can also generate it offline from the source ZIP.

```sh
node cli.cjs --markdown examples/pause.sse
node cli.cjs --markdown --lang zh examples/pause.sse > issue-zh.md
```

### Check saved streams in a terminal

Extract the source ZIP and run the commands below from its root with Node.js 20 or newer. The [CLI](cli.cjs) uses the browser parser in [tape.js](tape.js), with no packages to install. The standalone browser HTML is separate.

```sh
node cli.cjs examples/pause.sse
node cli.cjs --json examples/incomplete.jsonl
node cli.cjs --text examples/pause.sse > recovered.txt
```

The first command reports **4 events**, first text at **240 ms** and an **820 ms** gap before event 3. The second command intentionally exits with code 1. Its [sample JSONL](examples/incomplete.jsonl) ends early at event 3, line 3. The third command writes exactly `Hello world` to stdout with no added newline. Use a new destination file when redirecting output.

To read a pipe, pass `-` or omit the path. For example, in a POSIX shell use `cat examples/pause.sse | node cli.cjs --json -`. In PowerShell use `Get-Content -Raw -Encoding utf8 examples/pause.sse | node cli.cjs --json -`. Supplying the file directly avoids shell encoding or line-ending conversions. Pass `--` before a filename starting with a dash.

| Exit | Meaning | Output |
| --- | --- | --- |
| `0` | Complete capture or help | Summary, Markdown, JSON, text or help on stdout |
| `1` | Parsed with issues, including a missing end marker or server error | Usable report on stdout. In `--text` mode, recovered text goes to stdout and a warning to stderr |
| `2` | Bad arguments, unreadable input, invalid UTF-8, no usable input, exceeded limits or output failure | For input and usage errors stdout stays empty. With `--json`, stderr contains a single error object |

Default output and `--json` exclude paths, model names, raw text, absolute timestamps and server error details. The summary shows up to 10 issues. JSON schema version 1 includes every issue as `{code, event, line}` with one-based positions. For recorded timing, `durationMs` and `firstTextMs` start at the first event. `longestGapEvent` is the event immediately after the longest gap. When timestamps are missing, partial or out of order, `timing.mode` is `simulated` and the measured fields are `null`.

Only `--text` emits the recovered transcript. Treat this output as private, including in automated logs. The CLI reads one local file or buffers stdin until EOF, up to 2 MiB and 12,000 events. It never contacts a service. Run `node cli.cjs --help` for syntax.

### Share a reproducible example

Open the [820 ms pause](https://technology1521.github.io/stream-tape/#sample=orbit&event=20&lang=en), [broken final event](https://technology1521.github.io/stream-tape/#sample=cut&event=10&lang=en) or [server error](https://technology1521.github.io/stream-tape/#sample=error&event=8&lang=en). Step to any event and choose **Copy demo link**. The recipient opens that example paused at the same event. Even offline, the button copies a public demo address.

For a local file, append `#sample=orbit&event=20&lang=en` to the address of `index.html`. Use `orbit`, `cut` or `error` with a one-based event number. Event 0 means the start before the first event. Language is optional. Use `en` or `zh` to pin the sample text and event numbering. The two translations can have different event counts. Invalid links show a notice and leave the current view in place, or open the default example on a fresh load.

**Copy diagnostics** works on both demos and imported captures. It copies the timing source, event count, issue count and one entry per issue. For example, `#2 · L3 · error` means event 2 begins on line 3 and reports a stream error. The summary excludes the file name, model name, original text and server error details. Imported captures never get a share link. The app sends no capture data to a URL or network. If clipboard access is unavailable, select the text in the dialog and copy it manually. **Save .txt** still saves the full transcript.

### Give a capture its timing

An ordinary SSE body contains the event sequence but often loses the arrival times. In that case the player labels the timeline **Simulated** and leaves the first-text and longest-gap measurements blank.

To retain timing in a capture you control, add an integer `t_ms` to each JSON object, or put a `: t_ms=…` comment **inside every SSE block**, including the final marker. The comment takes precedence. Use nonnegative, nondecreasing arrival times in milliseconds. A blank line ends each block.

```text
: t_ms=100
data: {"choices":[{"delta":{"role":"assistant"}}]}

: t_ms=340
data: {"choices":[{"delta":{"content":"Hello"}}]}

: t_ms=1160
data: {"choices":[{"delta":{"content":" world"}}]}

: t_ms=1190
data: [DONE]

```

This [sample file](examples/pause.sse) yields **Hello world**, first text at **240 ms**, longest gap **820 ms**, and duration **1.090 s**. The clock starts at the first captured event. It excludes any delay before that event. The demos use fictional times.

The chart shows text volume in Unicode code points. Height is square-root scaled for legibility. Dense positions share the tallest mark. The log preserves individual events, including ties. Missing or backwards timestamps switch the whole trace to simulated timing. Fields such as `created` are ignored.

### What the inspector understands

| Capture | Transcript |
| --- | --- |
| Chat chunks | Choice 0, `delta.content` or `text`, including text parts |
| Responses | `response.output_text.delta` events without duplicating the final text snapshot |
| Content blocks | Initial block text and `content_block_delta` text |
| Other captures | Plain SSE data, simple JSON deltas and JSONL messages with a `done` flag |

A finish reason, a missing end marker, early termination, malformed JSON and a server error have distinct diagnostics. The inspector attempts to recover an unterminated final SSE block and flags it for review. Inspect the original event for unsupported fields such as tool arguments. Raw view normalizes line endings.

Use one response at a time, in UTF-8, up to **2 MiB and 12,000 events**. A screenshot, HAR, JSON array or whole terminal transcript needs to be converted to SSE or one JSON object per line first. Stream Tape reads existing captures. It never calls a model. Input stays in the current page's memory and the app includes no analytics, remote fonts or storage.

### Development

The root folder is a static site suitable for GitHub Pages. The same parser runs in Node and the browser. Run the unit tests with Node.js 20 or newer.

```sh
node --test tests/parser.test.cjs tests/cli.test.cjs tests/report.test.cjs
```

For the optional offline integration check, install Chrome and make the `playwright` package available to Node. The check covers both languages, transport controls, file input, drag and drop, a UTF-8 download and screen widths from 320 to 1440 pixels.

```sh
npm install --no-save --package-lock=false playwright
node tests/browser.cjs
```

If you find a capture we misread, a short fictional example and the expected transcript make a useful bug report. Please remove private inputs before sharing.

[Report a playback problem](https://github.com/technology1521/stream-tape/issues/new) with the sample name, event number and expected timing. Use fictional events and omit private responses or keys.
