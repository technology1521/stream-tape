"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const { parse, MAX_BYTES, MAX_EVENTS } = require("../tape.js");

const root = resolve(__dirname, "..");
const cli = resolve(root, "cli.cjs");

function run(args, input = "") {
  const proc = spawnSync(process.execPath, [cli, ...args], {
    cwd: root, windowsHide: true, timeout: 15000, input, maxBuffer: 5 * MAX_BYTES
  });
  assert.ifError(proc.error);
  assert.equal(proc.signal, null);
  return { status: proc.status, out: proc.stdout.toString("utf8"), err: proc.stderr.toString("utf8") };
}

test("one segment from two reply IDs is inspectable but held back from scoring", () => {
  const name = "examples/two-replies.sse";
  const raw = readFileSync(resolve(root, name), "utf8");
  assert.deepEqual(run(["--text", name]), { status: 0, out: "AB", err: "" });
  const mode = "--single-answer";
  const held = run([mode, "--text", name]);
  assert.equal(held.status, 1);
  assert.equal(held.out, "");
  assert.match(held.err, /#2 +L3 .*#1.*reply ID/);
  const json = run(["--json", mode, "-"], raw);
  assert.equal(json.status, 1);
  assert.equal(json.err, "");
  assert.doesNotMatch(json.out + held.err, /example-[12]|two-replies|AB\b/);
  const report = JSON.parse(json.out);
  assert.equal(report.status, "complete");
  assert.equal(report.issueCount, 0);
  assert.equal(report.singleAnswer.review, true);
  const { code, event, line, evidence } = report.singleAnswer.finding;
  assert.deepEqual([code, event, line, evidence.priorEvent], ["replyId", 2, 3, 1]);
  const fixed = raw.replace("example-2", "example-1");
  assert.deepEqual(run([mode, "--text"], fixed), { status: 0, out: "AB", err: "" });
  assert.deepEqual(JSON.parse(run([mode, "--json"], fixed).out).singleAnswer,
    { review: false, finding: null });
  assert.ok(!Object.hasOwn(JSON.parse(run(["--json", name]).out), "singleAnswer"));
});

test("answer review cannot be bypassed by recovery flags or partial text", () => {
  const mode = "--single-answer";
  for (const flags of [[mode], ["--markdown"], ["--text", "--join"], ["--text", "--segment", "1"]]) {
    const result = run([mode, ...flags], "data: ok\n\ndata: [DONE]\n\n");
    assert.equal(result.status, 2);
    assert.equal(result.out, "");
  }
  for (const fragment of ["data: hello\n\n", "data:   \n\ndata: [DONE]\n\n",
    "data: one\n\ndata: [DONE]\n\ndata: two\n\ndata: [DONE]\n\n",
    "data: See\n\ndata: [1]\n\ndata: .\n\ndata: [DONE]\n\n"]) {
    const result = run([mode, "--text"], fragment);
    assert.equal(result.status, 1);
    assert.equal(result.out, "");
    assert.match(result.err, /No text written/);
  }
  const repeated = run([mode, "--json"], "data: ok\n\ndata: [DONE]\n\ndata: [DONE]\n\n");
  assert.equal(repeated.status, 1);
  assert.equal(JSON.parse(repeated.out).singleAnswer.finding.evidence.parserCode, "afterEnd");
  assert.deepEqual(run([mode, "--plain-sse", "--text", "examples/citation.sse"]),
    { status: 0, out: "See[1].", err: "" });
});

test("real file, stdin and redirection yield identical diagnostics", () => {
  const capture = readFileSync(resolve(root, "examples", "pause.sse"));
  const fromFile = run(["--json", "examples/pause.sse"]);
  assert.equal(fromFile.status, 0);
  assert.equal(fromFile.err, "");
  assert.deepEqual(run(["--json", "-"], capture), fromFile);
  assert.deepEqual(run(["--json"], capture), fromFile);
  assert.deepEqual(JSON.parse(fromFile.out), {
    schemaVersion: 1, format: "sse", status: "complete", eventCount: 4, segmentCount: 1, textBytes: 11,
    timing: { mode: "recorded", reason: null, durationMs: 1090, firstTextMs: 240,
      longestGapMs: 820, longestGapEvent: 3,
      longestTextGapMs: 820, longestTextGapStartEvent: 2, longestTextGapEndEvent: 3 },
    issueCount: 0, issues: []
  });
  const summary = run(["--", "examples/pause.sse"]);
  assert.match(summary.out, /longest gap 820 ms before #3/);
  assert.doesNotMatch(summary.out, /Hello|world|pause\.sse/);
  assert.deepEqual(run(["--text", "examples/pause.sse"]), { status: 0, out: "Hello world", err: "" });
});

test("summary and machine reports exclude all raw fields, error detail and absolute times", () => {
  const source = [
    ': t_ms=1727733450000\nevent: private-type\ndata: {"model":"private-model","choices":[{"delta":{"content":"private-text"}}]}',
    ': t_ms=1727733450010\nevent: error\ndata: {"message":"private-error"}'
  ].join("\n\n") + "\n\n";
  for (const args of [[], ["--json"]]) {
    const result = run(args, source);
    assert.equal(result.status, 1);
    assert.equal(result.err, "");
    assert.doesNotMatch(result.out, /private|1727733450/);
    if (args.length) {
      const report = JSON.parse(result.out);
      assert.equal(report.status, "error");
      assert.deepEqual(report.issues, [{ code: "error", event: 2, line: 5 }]);
      assert.equal(report.timing.durationMs, 10);
    } else assert.match(result.out, /#2  L5  error/);
  }
});

test("recovered text is explicit, exact, and separated from warnings", () => {
  const expected = "  茶 🌔\r\n  ";
  const source = "\uFEFF" + JSON.stringify({ delta: expected }) + '\r\n{"delta":"lost';
  const text = run(["--text", "-"], source);
  assert.equal(text.status, 1);
  assert.equal(text.out, expected);
  assert.match(text.err, /issues/);
  assert.doesNotMatch(text.err, /茶|lost/);
  const issue = run(["--json", "examples/incomplete.jsonl"]);
  assert.equal(issue.status, 1);
  assert.equal(JSON.parse(issue.out).textBytes, Buffer.byteLength("The tide turned 🌊"));
  assert.deepEqual(JSON.parse(issue.out).issues, [{ code: "incomplete", event: 3, line: 3 }]);
});

test("event arrivals can continue through a text pause without disclosing content", () => {
  const source = [
    { delta: "private-a" }, { model: "private-b" }, { delta: "\n" }, { delta: "" },
    { delta: "private-c" }, { done: true }
  ].map((obj, i) => JSON.stringify({ ...obj, t_ms: 1737001000000 + i * 250 })).join("\n");
  const json = run(["--json"], source);
  const t = JSON.parse(json.out).timing;
  assert.equal(t.longestGapMs, 250);
  assert.equal(t.longestTextGapMs, 1000);
  assert.deepEqual([t.longestTextGapStartEvent, t.longestTextGapEndEvent], [1, 5]);
  const simple = run([], source);
  assert.match(simple.out, /longest text pause 1000 ms +#1 → #5/);
  assert.doesNotMatch(json.out + simple.out, /private|1737001/);
});

test("multiple text segments require an explicit choice and preserve bytes and issue status", () => {
  const source = 'data: {"delta":"茶\\n"}\n\ndata: [DONE]\n\ndata: [DONE]\n\ndata:  🌊\n\n';
  const result = run(["--text"], source);
  assert.equal(result.status, 1);
  assert.equal(result.out, "");
  assert.match(result.err, /2 text segments.*--segment.*--join/);
  const json = run(["--json"], source);
  assert.equal(JSON.parse(json.out).segmentCount, 2);
  assert.doesNotMatch(json.out + result.err, /茶|🌊/);
  for (const [flags, expected] of [[["--segment", "1"], "茶\n"], [["--segment", "2"], " 🌊"], [["--join"], "茶\n 🌊"]]) {
    const text = run(["--text", ...flags], source);
    assert.equal(text.out, expected);
    assert.equal(text.status, 1);
    assert.match(text.err, /issues/);
  }
  for (const flags of [["--segment"], ["--segment", "0"], ["--segment", "1.5"], ["--segment", "3"],
    ["--segment", "1", "--join"], ["--join", "--segment", "2"], ["--segment", "1", "--segment", "2"], ["--join", "--join"]]) {
    const bad = run(["--text", ...flags], source);
    assert.equal(bad.status, 2);
    assert.equal(bad.out, "");
    assert.doesNotMatch(bad.err, /茶|🌊/);
  }
  assert.equal(run(["--json", "--segment", "1"], source).status, 2);
  assert.equal(run(["--join"], source).status, 2);
});

test("partial clocks and plain captures suppress all simulated measurement fields", () => {
  for (const [source, reason, code] of [
    ['{"delta":"x","t_ms":20}\n{"done":true}', "partial_or_unordered", "missing"],
    ['{"delta":"x","t_ms":20}\n{"done":true,"t_ms":10}', "partial_or_unordered", "backward"],
    ['{"delta":"x","t_ms":20}\n{"done":true,"t_ms":"not-a-time"}', "partial_or_unordered", "invalid"],
    ["data: hello\n\ndata: [DONE]\n\n", "no_timestamps"]
  ]) {
    const result = run(["--json"], source);
    assert.equal(result.status, 0);
    assert.deepEqual(JSON.parse(result.out).timing, {
      mode: "simulated", reason, ...(code ? { firstProblem: { code, event: 2, line: 2 } } : {}),
      durationMs: null, firstTextMs: null, longestGapMs: null, longestGapEvent: null,
      longestTextGapMs: null, longestTextGapStartEvent: null, longestTextGapEndEvent: null
    });
    const summary = run(["-"], source).out;
    assert.doesNotMatch(summary + result.out, /\d+ ms|not-a-time/);
    if (code) assert.ok(summary.includes("#2  L2  " + code + " timestamp"));
  }
});

test("only explicit --plain-sse recovers array-shaped text and keeps warnings off stdout", () => {
  const capture = 'data: private\n\ndata: [1]\n\ndata: .\n\ndata: [DONE]\n\n';
  const auto = run(["--json"], capture);
  assert.equal(auto.status, 1);
  assert.deepEqual(JSON.parse(auto.out).issues, [{ code: "ambiguousArray", event: 2, line: 3 }]);
  const warning = run(["--text"], capture);
  assert.equal(warning.out, "private.");
  assert.equal(warning.status, 1);
  assert.match(warning.err, /#2 L3.*--plain-sse/);
  assert.doesNotMatch(warning.err + auto.out, /private/);
  assert.match(run([], capture).out, /--plain-sse/);
  assert.deepEqual(run(["--plain-sse", "--text", "-"], capture), { status: 0, out: "private[1].", err: "" });
  assert.equal(JSON.parse(run(["--plain-sse", "--json"], capture).out).plainSSE, true);
  assert.match(run(["--markdown", "--plain-sse", "--lang", "zh"], capture).out, /纯文本/);
  assert.equal(run(["--plain-sse", "--plain-sse"], capture).status, 2);
  const bad = run(["--json", "--plain-sse"], '{"delta":"private"}');
  assert.equal(bad.status, 2);
  assert.deepEqual(JSON.parse(bad.err), { schemaVersion: 1, error: "plainSseOnly" });
  const split = run(["--plain-sse", "--text", "--segment", "2"], capture + "data: [2]\n\ndata: [DONE]\n\n");
  assert.equal(split.out, "[2]");
  assert.equal(split.status, 1);
});

test("distinguishes a zero gap from an unavailable one and retains every issue in JSON", () => {
  const one = run(["--json"], '{"t_ms":2,"done":true,"response":"ok"}');
  assert.equal(JSON.parse(one.out).timing.longestGapMs, null);
  const ties = run(["--json"], '{"t_ms":17,"delta":"A"}\n{"t_ms":17,"done":true}');
  assert.deepEqual(JSON.parse(ties.out).timing, {
    mode: "recorded", reason: null, durationMs: 0, firstTextMs: 0, longestGapMs: 0, longestGapEvent: 2,
    longestTextGapMs: null, longestTextGapStartEvent: null, longestTextGapEndEvent: null
  });
  const source = "data: [DONE]\n\n" + "data: other\n\n".repeat(13);
  const summary = run([], source);
  assert.match(summary.out, /See --json for all 13 issues/);
  assert.equal(JSON.parse(run(["--json"], source).out).issues.length, 13);
});

test("invalid input fails with exit 2, a stable code on stderr and no stdout", () => {
  for (const [args, input, error] of [
    [["--json"], "", "empty"],
    [["--json"], ": heartbeat\n\n", "noData"],
    [["--json"], Buffer.from([0xc3, 0x28]), "encoding"],
    [["--json", "missing-private-example.sse"], "", "unreadable"],
    [["--json", "."], "", "unreadable"],
    [["--json", "file://example.invalid/capture"], "", "localOnly"],
    [["--json", "//example.invalid/capture"], "", "localOnly"],
    [["--json", "--text"], "private", "usage"],
    [["--json", "--unknown"], "private", "usage"],
    [["--json", "capture-1", "capture-2"], "", "usage"],
    [["--json"], "data: x\n\n".repeat(MAX_EVENTS + 1), "tooMany"],
    [["--json"], Buffer.alloc(MAX_BYTES + 1, 65), "tooLarge"]
  ]) {
    const result = run(args, input);
    assert.equal(result.status, 2, error);
    assert.equal(result.out, "");
    assert.deepEqual(JSON.parse(result.err), { schemaVersion: 1, error });
  }
  const missing = run(["missing-private-example.sse"]);
  assert.equal(missing.status, 2);
  assert.doesNotMatch(missing.err, /private|\.sse|ENOENT/);
});

test("maximum allowed input and non-ASCII output survive real process pipes", () => {
  const end = "\n\ndata: [DONE]\n\n";
  const body = "🌊".repeat(Math.floor((MAX_BYTES - "data: ".length - end.length) / 4));
  const extra = MAX_BYTES - Buffer.byteLength("data: " + body + end);
  const source = "data: " + body + " ".repeat(extra) + end;
  assert.equal(Buffer.byteLength(source), MAX_BYTES);
  const result = run(["--text"], source);
  assert.equal(result.status, 0);
  assert.equal(result.err, "");
  assert.ok(result.out === parse(source).text);
});

test("help exits cleanly without reading input", () => {
  const help = run(["--help"], "private");
  assert.equal(help.status, 0);
  assert.match(help.out, /--json.*--text/);
  assert.doesNotMatch(help.out, /private/);
});

test("Markdown pipes carry only timing, counts and fixed labels in either language", () => {
  const capture = '{"t_ms":400,"model":"private-model"}\n{"t_ms":450,"delta":"private-text"}\n' +
    '{"t_ms":1200,"error":{"message":"private-detail"}}\n';
  for (const lang of ["en", "zh"]) {
    const result = run(["--markdown", "--lang", lang, "-"], capture);
    assert.equal(result.status, 1);
    assert.equal(result.err, "");
    assert.match(result.out, lang === "zh" ? /首段文本 \| 50 ms/ : /First text \| 50 ms/);
    assert.match(result.out, /750 ms.*2 → 3/);
    assert.match(result.out, /error \| 1 \| 3/);
    assert.doesNotMatch(result.out, /private/);
  }
  const good = run(["--markdown", "examples/pause.sse"]);
  assert.equal(good.status, 0);
  assert.match(good.out, /Longest gap \| 820 ms/);
  assert.doesNotMatch(good.out, /Hello|world|pause\.sse/);
  for (const args of [["--markdown", "--json"], ["--text", "--markdown"], ["--lang", "en"],
    ["--markdown", "--lang"], ["--markdown", "--lang", "bad"], ["--markdown", "--lang", "zh", "--lang", "en"]]) {
    const result = run(args, capture);
    assert.equal(result.status, 2);
    assert.equal(result.out, "");
  }
});
