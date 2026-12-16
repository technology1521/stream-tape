# Stream Tape

**[Replay the demo](https://technology1521.github.io/stream-tape/)** · [简体中文](README.zh-CN.md) · [Offline HTML](https://github.com/technology1521/stream-tape/releases/latest/download/stream-tape.html) · [Download ZIP](https://github.com/technology1521/stream-tape/archive/refs/heads/main.zip) · [Example capture](examples/pause.sse) · [MIT](LICENSE)

**Replay an AI response one event at a time.** Drop in an SSE or JSONL capture, jump to the longest pause, and see exactly which event added each piece of text.

![Stream Tape replaying a story, with an 820 ms pause in the event log](docs/preview.png)

### Try it in 30 seconds

1. Download the repository ZIP, extract it, and open **index.html** in a modern browser. Keep the files together. No install, server, API key or internet connection is required.
2. Press **Play**. Select **Longest gap** to land on the event immediately after the 820 ms pause. Click **Raw event** to see the corresponding source.
3. Open the title menu and choose **Signal cut short**. The inspector keeps the readable prefix when the final JSON object breaks. **Observatory overload** shows a server error instead.
4. Drag in your own file or choose **Import stream** to paste a capture. **Save .txt** always exports the entire recovered transcript, even while paused.

Use **←** and **→** to step through events, or drag the time cursor to seek. **Space** toggles playback when the page background has focus. Adjust playback speed from 0.25× to 8×.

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
node --test tests/parser.test.cjs
```

For the optional offline integration check, install Chrome and make the `playwright` package available to Node. The check covers both languages, transport controls, file input, drag and drop, a UTF-8 download and screen widths from 320 to 1440 pixels.

```sh
npm install --no-save --package-lock=false playwright
node tests/browser.cjs
```

If you find a capture we misread, a short fictional example and the expected transcript make a useful bug report. Please remove private inputs before sharing.
