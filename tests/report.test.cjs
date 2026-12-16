"use strict";
const assert = require("node:assert/strict");
const { test } = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const { parse, issueReport, MAX_EVENTS } = require("../tape.js");
const sample = require("../samples.js");

const fixture = name => fs.readFileSync(path.join(__dirname, "../examples", name), "utf8").replace(/\r\n/g, "\n");
const report = (source, options) => issueReport(parse(source), options);
const asLines = rows => rows.map(row => JSON.stringify(row)).join("\n");

// Capture every drawing operation. This runs without native canvas dependencies
// and catches differences in both displayed text and event marker positions.
function commands(result) {
  const ops = [];
  const ctx = {};
  for (const key of ["fillText", "fillRect", "beginPath", "arc", "fill", "stroke"]) {
    ctx[key] = (...args) => ops.push([key, ...args]);
  }
  const canvas = { getContext: () => ctx };
  result.draw(canvas);
  assert.deepEqual([canvas.width, canvas.height], [1600, 900]);
  return ops;
}

test("four-event capture starts at its first event and matches the public reports", () => {
  const input = fixture("pause.sse");
  const en = report(input);
  assert.equal(en.markdown, fixture("issue.md"));
  assert.equal(report(input, { lang: "zh" }).markdown, fixture("issue-zh.md"));
  assert.match(en.markdown, /First text \| 240 ms \| Event 2/);
  assert.match(en.markdown, /Longest gap \| 820 ms \| Event 2 → 3/);
  assert.match(en.markdown, /Total duration \| 1090 ms/);
  assert.match(en.markdown, /240 ms → 1060 ms/);
  const labels = commands(en).filter(op => op[0] === "fillText").map(op => op[1]);
  for (const value of ["240 ms", "820 ms", "1090 ms", "Event 2 → 3"]) assert.ok(labels.includes(value));
});

test("text pause marks both endpoints, skips metadata, and stays inside a segment", () => {
  const capture = (word, t) => asLines([
    { t_ms: t, delta: word }, { t_ms: t + 250, type: word }, { t_ms: t + 500, delta: " " },
    { t_ms: t + 750, done: true, response: word }, { t_ms: t + 9000, delta: word }
  ]);
  const a = report(capture("private-a", 1720000000000));
  const b = report(capture("long-private-b", 1830000000000));
  assert.equal(a.markdown, b.markdown);
  assert.deepEqual(commands(a), commands(b));
  assert.match(a.markdown, /Longest text pause \| 750 ms \| Event 1 → 4/);
  assert.match(a.markdown, /Text pause window · 0 ms → 750 ms/);
  assert.match(a.markdown, /Longest gap \| 8250 ms \| Event 4 → 5/);
  assert.doesNotMatch(a.markdown + JSON.stringify(commands(a)), /private|1720000|1830000/);
  const labels = commands(a).filter(op => op[0] === "fillText").map(op => op[1]);
  for (const value of ["750 ms", "8250 ms", "Event 1 → 4", "Event 4 → 5"]) assert.ok(labels.includes(value));
  const ties = report(asLines([{ t_ms: 1, delta: "a" }, { t_ms: 1, delta: "b" }]));
  assert.match(ties.markdown, /Longest text pause \| 0 ms \| Event 1 → 2/);
  const split = report(asLines([{ t_ms: 1, done: true, response: "a" }, { t_ms: 55, delta: "b" }]));
  assert.match(split.markdown, /Longest text pause \| — \| —/);
});

test("SSE contents, paths, error details and clock origins cannot change either artifact", () => {
  function stream(name, base) {
    return [
      ": t_ms=" + base + "\nevent: " + name + '\ndata: {"model":"' + name + '","request":{"url":"/' + name + '"}}',
      ": t_ms=" + (base + 100) + "\ndata: " + JSON.stringify({ delta: name, model: name }),
      ": t_ms=" + (base + 900) + "\nevent: error\ndata: " + JSON.stringify({ error: { message: name } })
    ].join("\n\n") + "\n\n";
  }
  for (const lang of ["en", "zh"]) {
    const a = report(stream("private-path-A", 1700000000000), { lang });
    const b = report(stream("private-path-B-with-many-characters", 8900000000000), { lang });
    assert.equal(a.markdown, b.markdown);
    assert.deepEqual(commands(a), commands(b));
    assert.match(a.markdown, /error \| 1 \| 3/);
    assert.doesNotMatch(a.markdown + JSON.stringify(commands(a)), /private|1700000|8900000|request/);
  }
});

test("mixed timing and missing timestamps never disclose playback durations or chunk lengths", () => {
  for (const timestamps of [[null, null, null], [1, null, 3], [2, 1, 3]]) {
    const make = value => report(asLines([
      { delta: value, t_ms: timestamps[0] }, { delta: value, t_ms: timestamps[1] }, { done: true, t_ms: timestamps[2] }
    ]));
    const short = make("a");
    const long = make("### http://private.invalid/ <tag> ".repeat(400));
    assert.equal(short.markdown, long.markdown);
    assert.deepEqual(commands(short), commands(long));
    assert.doesNotMatch(short.markdown + JSON.stringify(commands(short)), /\d+ ms|private/);
    assert.match(short.markdown, /Event order only/);
  }
  assert.match(report(fixture("incomplete.jsonl")).markdown, /incomplete \| 1 \| 3/);
});

test("ties, absent text and a single event have distinct semantics", () => {
  const single = report('{"done":true,"t_ms":10,"response":"A"}');
  assert.match(single.markdown, /First text \| 0 ms \| Event 1/);
  assert.match(single.markdown, /Longest gap \| — \| —/);
  const ties = report('{"t_ms":22,"delta":"A"}\n{"t_ms":22,"done":true}');
  assert.match(ties.markdown, /Longest gap \| 0 ms \| Event 1 → 2/);
  const empty = report('{"t_ms":0,"done":true}');
  assert.match(empty.markdown, /First text \| — \| No text/);
  assert.equal(commands(empty).filter(op => op[0] === "arc").length, 0);
  const equal = report(asLines([{ t_ms: 20 }, { t_ms: 70, delta: "a" }, { t_ms: 120, done: true }]));
  assert.match(equal.markdown, /50 ms \| Event 1 → 2/);
});

test("plain text and the first clock problem are labelled without input or original timestamps", () => {
  const source = 'data: ["private"]\n: t_ms=1720000000000\n\nevent: done\n: t_ms=1710000000000\ndata: {}\n\n';
  for (const lang of ["en", "zh"]) {
    const tape = parse(source, { plainSSE: true });
    const r = issueReport(tape, { lang });
    const drawing = JSON.stringify(commands(r));
    for (const value of [r.markdown, drawing]) {
      assert.match(value, /#2 · L5/);
      assert.match(value, /backward|倒序/);
      assert.match(value, /Plain text|纯文本/);
      assert.doesNotMatch(value, /private|172000000|171000000|\d+ ms/);
    }
    tape.timingProblem.code = "private-code";
    assert.doesNotMatch(issueReport(tape, { lang }).markdown, /private/);
    assert.match(report(source, { lang }).markdown, /ambiguousArray \| 1 \| 1/);
  }
});

test("diagnostic groups are bounded and unknown codes or free-form details stay private", () => {
  const tape = parse("data: [DONE]\n\n" + "data: private\n\n".repeat(MAX_EVENTS - 1));
  tape.issues.push({ index: 4, code: "private-object", detail: "private-detail" });
  const { markdown } = issueReport(tape);
  assert.match(markdown, /afterEnd \| 11999 \| 2/);
  assert.match(markdown, /unknown \| 1 \| 5/);
  assert.doesNotMatch(markdown, /private/);
  assert.ok(markdown.length < 800);
});

test("fictional examples stay labelled across languages and share the same longest gap", () => {
  for (const lang of ["en", "zh"]) {
    const result = report(sample("orbit", lang).source, { demo: true, lang });
    assert.match(result.markdown, /820 ms.*19 → 20/);
    assert.match(result.markdown, /Fictional demo|虚构示例/);
    assert.match(report(sample("cut", lang).source, { demo: true, lang }).markdown, /Demo|示例/);
    assert.doesNotMatch(JSON.stringify(commands(result)), /tape-fiction|Moon|月球/);
  }
});
