# Reproduce a stream problem
[简体中文](CONTRIBUTING.zh-CN.md) · [Open a report](https://github.com/technology1521/stream-tape/issues/new?template=capture.md)

**Start with an invented capture.** Keep the actual conversation and raw event data on your machine. Replace each chunk with a short word and preserve the blank lines, field names and relative timing that matter.

**If a citation disappeared**, import [citation.sse](examples/citation.sse) into the viewer. Event 2 contains `[1]`. This can be a JSON array or a footnote. Automatic parsing should flag event 2 on line 3. Select **Try plain text** to recover `See[1].` in this example. Use automatic parsing for structured responses because plain text includes entire JSON bodies.

With Node.js 20 or newer, run each command separately from the project root.

```sh
node cli.cjs --json examples/citation.sse
node cli.cjs --plain-sse --text examples/citation.sse
```

The first command exits 1 and reports `ambiguousArray`. The second writes seven bytes, including the brackets, and exits 0.

**If the clock switched to simulated timing**, try [pause.sse](examples/pause.sse). The longest gap is 820 ms. On a copy, change `1160` to `300` in the third timestamp comment. This places the event before its predecessor at 340 ms. The text remains `Hello world`. The inspector should identify event 3, line 7 as the first backward timestamp.

**When filing an issue**, include your tool version, browser or Node.js version, input format, parsing mode and the expected and observed values. Paste only your invented example. A timing report can still reveal the size and rhythm of a conversation.

**For a fix**, include a regression test and run the suite below. Check both languages if the change affects the viewer.

```sh
node --test tests/parser.test.cjs tests/cli.test.cjs tests/report.test.cjs
```
