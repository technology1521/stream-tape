# Stream Tape

**[Replay the demo](https://technology1521.github.io/stream-tape/?lang=en)** · [简体中文](README.zh-CN.md) · [Offline HTML](https://github.com/technology1521/stream-tape/releases/latest/download/stream-tape.html) · [Download ZIP](https://github.com/technology1521/stream-tape/archive/refs/heads/main.zip) · [Example capture](examples/pause.sse) · [MIT](LICENSE)

**Replay an AI response one event at a time.** Drop in SSE or JSONL, compare event gaps with pauses in visible text and attach a redacted timeline to a GitHub issue.

**[Try the offline pause lab · 502 KiB](https://technology1521.github.io/data/stream-tape-pauses/stream-tape-pauses-60140296ec.zip)** · [SHA-256](https://technology1521.github.io/data/stream-tape-pauses/SHA256SUMS.txt)

Extract the ZIP, open `START.html` and choose English. Both fictional streams deliver an event at least every 250 ms. One goes a whole second without adding a word. Compare the two samples using the included HTML, CLI and reference reports.

![Stream Tape replaying a story, with an 820 ms pause in the event log](docs/preview.png)

[Watch the 12-second replay and follow the four-event example](https://technology1521.github.io/notes/sse-timing/) to see which intervals a capture can measure.

[How four SSE events became five](https://technology1521.github.io/notes/sse-byte-split/) Split an 83-byte sample at any byte boundary. Try cut 52 to see how one line ending can turn into two. Stream Tape checks the saved file.

### Try it in 30 seconds

1. Download the repository ZIP, extract it, and open **index.html** in a modern browser. Keep the files together. No install, server, API key or internet connection is required.
2. Press **Play**. Select **Longest gap** to reach event 20, after an 820 ms gap. Under **Longest text pause**, select **#18** or **#20**. Event 19 contains only whitespace, so visible text paused for 895 ms in the English demo. Open **Raw event** to inspect the source.
3. Open the title menu and choose **Signal cut short**. The inspector keeps the readable prefix when the final JSON object breaks. **Observatory overload** shows a server error instead.
4. Drag in your own file or choose **Import stream** to paste a capture. **Save .txt** exports the full current text segment, even while paused. If more text follows an end marker, use the **Text segment** menu to inspect and save each segment separately. Playback updates the selection.

Use **←** and **→** to step through events, or drag the time cursor to seek. **Space** toggles playback when the page background has focus. Adjust playback speed from 0.25× to 8×.

### Could two answers pass as one?

[Replay two replies](https://technology1521.github.io/stream-tape/#sample=split&event=2&lang=en). The recovered text says `AB`. Choose **Compare #1** and **Inspect #2**. The first reply sent `A`, the second sent `B`. Neither sent `AB`. The stream ended cleanly, but an exact match on the joined text would give a false pass.

To check [the same recording](examples/two-replies.sse) before scoring, use these commands from the repository root.

```sh
node cli.cjs --single-answer --json examples/two-replies.sse
node cli.cjs --single-answer --text examples/two-replies.sse
```

Both exit with code 1. The JSON report keeps the parser status `complete` and adds `singleAnswer.review` and `singleAnswer.finding`. Here the finding is `replyId` at event 2, line 3, with `priorEvent` 1 in `evidence`. It includes positions and fixed labels without the IDs or reply text. Text mode leaves stdout empty on review and sends a hint to stderr. Check the exit code before feeding text to another program.

The check looks for capture issues, blank replies, candidate or message changes, tool turns, text after a stop and conflicting final snapshots. The browser shows the first concern alongside playback. **Save text** and the ordinary `--text` command are still for recovery. The stricter option works with `--plain-sse` for literal text. It cannot be combined with `--join`, `--segment` or `--markdown`.

A clean check only covers the recorded fields. Missing or reused IDs can hide a join. A repeated final prefix may also be a legitimate chunk. Code that knows the sender always appends `response` can use `StreamTape.inspectAnswer(tape, { finalResponse: "delta" })` to skip that heuristic. Explicit final snapshots are still checked. For programmatic scoring, require a complete parse with no issues and one nonblank segment as well as a null finding.

### Keep a citation like [1] in a plain SSE reply

Paste these four events into **Import stream**. Leave a blank line after the final marker.

```text
data: See

data: [1]

data: .

data: [DONE]

```

Automatic parsing treats `[1]` as a JSON array, shows `See.` and flags event 2, line 3 with `ambiguousArray`. Choose **Inspect** to check the event. If every data field carries plain text, choose **Try plain text** to recover `See[1].` and save it. **Use automatic parsing** restores the original interpretation.

Was the footnote sent in the first place? [Compare three short recordings](https://technology1521.github.io/notes/missing-citation/). Then use [Prompt Race](https://technology1521.github.io/prompt-race/#checks) to see when a partial match can give a wrong answer full credit.

For a new capture, select **Read SSE data as plain text** before opening a file, pasting or dropping it in the import dialog. Dropping onto the main page uses automatic parsing. The choice follows the loaded capture across language and sample changes. Each new import starts in automatic mode.

From the repository root, run `node cli.cjs --plain-sse --text examples/citation.sse` on the [included file](examples/citation.sse). Without the flag this example exits with code 1 and text mode warns on stderr. The flag also works with reports and segment selection. JSONL requires automatic parsing.

Plain mode keeps **entire JSON bodies**, including metadata, if present. Check the text before sharing. Use automatic parsing for structured deltas such as `{"delta":"[1]"}`. Within an SSE block, the parser removes one optional space after each `data:` and joins its lines with a newline. Consecutive blocks add no separator.

The exact payload `[DONE]` and named end events (`done`, `message_stop`, `response.completed`) still end a segment. Extra spaces or newlines around `[DONE]` make it ordinary text. Named errors and incomplete events stay out of the transcript. Only SSE timestamp comments set timing in this mode.

### Share the pause in a GitHub issue

Open [the 820 ms pause](https://technology1521.github.io/stream-tape/#sample=orbit&event=20&lang=en) and choose **Issue report**. Review the timeline and Markdown, click **Copy Markdown** to paste the table into an issue, then attach the image from **Save timeline PNG**. **Save .md** downloads the same Markdown. The report covers the entire capture at any playback position. If clipboard access fails, the app selects the Markdown for manual copying.

![Fictional stream with first text at 310 ms and an 820 ms gap between events 19 and 20](docs/issue.png)

The green dot marks the first event containing text. The orange bracket spans the longest wait between consecutive events of any kind. The blue bracket spans the longest pause between consecutive updates containing non-whitespace text in the same segment. Metadata, empty updates and whitespace can arrive during a pause. Saved text preserves whitespace. At least two qualifying updates are needed. Ties use the earliest pair.

For example, imagine text at 0 and 1000 ms, with metadata at 250, 500 and 750 ms. The longest event gap is **250 ms**. The text pause is **1000 ms**, from event 1 to event 5. The first captured event sets time zero. Earlier waiting is unknown. Missing or out-of-order timestamps leave measurements blank. Tied timestamps can give a measured **0 ms**.

The report includes relative timing, event positions, counts and fixed labels. Markdown groups diagnostics by code and first occurrence. It excludes requests, text, model names, file paths, error details and absolute timestamps. PNG ticks have equal height regardless of text length. Review timing patterns before sharing.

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

If a capture has multiple text segments, `--text` alone exits with code 1, leaves stdout empty and explains the choices on stderr. Use `node cli.cjs --text --segment 2 capture.sse` to recover the second segment, or `--text --join` to concatenate all segments without a separator. Both keep exit code 1 for the `afterEnd` issues. An invalid segment number exits with code 2.

To read a pipe, pass `-` or omit the path. For example, in a POSIX shell use `cat examples/pause.sse | node cli.cjs --json -`. In PowerShell use `Get-Content -Raw -Encoding utf8 examples/pause.sse | node cli.cjs --json -`. Supplying the file directly avoids shell encoding or line-ending conversions. Pass `--` before a filename starting with a dash.

| Exit | Meaning | Output |
| --- | --- | --- |
| `0` | Complete capture or help | Summary, Markdown, JSON, text or help on stdout |
| `1` | Capture issues or a `--single-answer` finding | Ordinary text recovery requires a clear segment choice. With `--single-answer`, text is withheld and a hint goes to stderr |
| `2` | Bad arguments, unreadable input, invalid UTF-8, no usable input, exceeded limits or output failure | For input and usage errors stdout stays empty. With `--json`, stderr contains a single error object |

Default output and `--json` exclude paths, model names, raw text, absolute timestamps and server error details. The summary shows up to 10 issues. JSON schema version 1 includes every issue as `{code, event, line}` with one-based positions. For recorded timing, `durationMs` and `firstTextMs` start at the first event. `longestGapEvent` is the event immediately after the longest gap. When timestamps are missing, partial or out of order, `timing.mode` is `simulated` and the measured fields are `null`.

`segmentCount` counts segments with recovered text. `textBytes` covers all segments. The `timing` fields `longestTextGapMs`, `longestTextGapStartEvent` and `longestTextGapEndEvent` give the duration and both one-based endpoints, or `null` when unavailable.

Only `--text` emits the recovered transcript. Treat this output as private, including in automated logs. The CLI reads one local file or buffers stdin until EOF, up to 2 MiB and 12,000 events. It never contacts a service. Run `node cli.cjs --help` for syntax.

### Share a reproducible example

Open the [820 ms pause](https://technology1521.github.io/stream-tape/#sample=orbit&event=20&lang=en), [broken final event](https://technology1521.github.io/stream-tape/#sample=cut&event=10&lang=en) or [server error](https://technology1521.github.io/stream-tape/#sample=error&event=8&lang=en). Step to any event and choose **Copy demo link**. The recipient opens that example paused at the same event. Even offline, the button copies a public demo address.

For a local file, append `#sample=orbit&event=20&lang=en` to the address of `index.html`. Use `orbit`, `cut`, `error` or `split` with a one-based event number. Event 0 means the start before the first event. Language is optional. Use `en` or `zh` to pin the sample text and event numbering. The two translations can have different event counts. Invalid links show a notice and leave the current view in place, or open the default example on a fresh load.

**Copy diagnostics** works on both demos and imported captures. It copies the timing source, event and issue counts, the longest text pause and its endpoints when available, and one entry per issue. For example, `#2 · L3 · error` means event 2 begins on line 3 and reports a stream error. The summary excludes the file name, model name, original text and server error details. Imported captures never get a share link. The app sends no capture data to a URL or network. If clipboard access is unavailable, select the text in the dialog and copy it manually.

### Give a capture its timing

An ordinary SSE body contains the event sequence but often loses the arrival times. In that case the player labels the timeline **Simulated** and leaves first text, event gap and text pause blank.

If any event supplies a timestamp but the clock cannot be used, choose **Inspect timestamp** to open the first affected event. For example, times of `100`, `170`, `140` and `300` on four JSONL lines produce `Timestamp went backward · #3 · L3`. The CLI summary, diagnostics and issue report identify the same position. No absolute time is included.

`--json` adds `timing.firstProblem` with `code` (`missing`, `invalid` or `backward`), `event` and `line`. Positions start at 1. The line points to the timestamp comment if one supplied the value, otherwise to the start of the event. A malformed `: t_ms=` value also takes precedence over an embedded time. Equal timestamps are valid. This timing notice alone leaves the exit code unchanged. If no event supplies a timestamp, there is no specific problem to locate.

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

An explicit end marker such as `[DONE]`, `response.completed`, `message_stop` or `done: true` ends a segment. Final text on that event stays in the segment. Later events stay in the log with `afterEnd` warnings, including a trailing unfinished reply. Repeated markers alone add no text segment. A finish reason alone does not split the text.

For generic JSONL with a `response` field, each value adds text, including the value on a `done: true` line. If your recorder repeats the full answer there, the export can repeat it too. Check the last raw event and the format used by your recorder before removing a repetition.

Use UTF-8, up to **2 MiB and 12,000 events** per capture. A screenshot, HAR, JSON array or whole terminal transcript needs to be converted to SSE or one JSON object per line first. Stream Tape reads existing captures. It never calls a model. Input stays in the current page's memory and the app includes no analytics, remote fonts or storage.

### Development

[Report a playback problem with invented events](CONTRIBUTING.md). The guide covers a missing citation and a clock that went backward.

The root folder is a static site suitable for GitHub Pages. The same parser runs in Node and the browser. Run the unit tests with Node.js 20 or newer.

```sh
node --test tests/parser.test.cjs tests/cli.test.cjs tests/report.test.cjs tests/answer.test.cjs
```

For the optional offline integration check, install Chrome and make the `playwright` package available to Node. The check covers both languages, transport controls, file input, drag and drop, a UTF-8 download and screen widths from 320 to 1440 pixels.

```sh
npm install --no-save --package-lock=false playwright
node tests/browser.cjs
```

If you find a capture we misread, a short fictional example and the expected transcript make a useful bug report. Please remove private inputs before sharing.

[Report a playback problem](https://github.com/technology1521/stream-tape/issues/new) with the sample name, event number and expected timing. Use fictional events and omit private responses or keys.

[technology1521](https://github.com/technology1521) · [More offline tools](https://technology1521.github.io/)

Have a final usage record too? [Check which numbers belong in the total](https://technology1521.github.io/notes/token-math/). The exercise starts from saved JSON and uses fictional rates.
