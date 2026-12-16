"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { parse, countAt, MAX_BYTES, MAX_EVENTS, publicLink, readPosition, diagnosis } = require("../tape.js");
const sample = require("../samples.js");

const sse = (...payloads) => payloads.map(p =>
  "data: " + (typeof p === "string" ? p : JSON.stringify(p)) + "\n\n"
).join("");
const jsonl = (...payloads) => payloads.map(p => JSON.stringify(p)).join("\n");
const codes = tape => tape.issues.map(issue => issue.code);

test("demo links round trip through the public host for both languages", () => {
  for (const id of ["orbit", "cut", "error", "split"]) {
    for (const lang of ["en", "zh"]) {
      const last = parse(sample(id, lang).source).events.length;
      for (const event of [0, 1, last]) {
        const url = new URL(publicLink(id, event, lang));
        assert.equal(url.origin + url.pathname, "https://technology1521.github.io/stream-tape/");
        assert.equal(url.search, "");
        assert.deepEqual(readPosition(url.hash), { sample: id, event, lang });
      }
    }
  }
  assert.deepEqual(readPosition("#event=3&sample=cut"), { sample: "cut", event: 3, lang: null });
});

test("only valid public parameters can be serialized or loaded", () => {
  for (const args of [["local", 1, "en"], ["cut", -1, "zh"], ["orbit", 2.1, "zh"],
    ["orbit", "1", "zh"], ["error", 2, "de"], ["private-file", 1, "en"]]) {
    assert.equal(publicLink(...args), null);
  }
  for (const hash of ["#sample=local&event=4", "#sample=orbit&event=-1",
    "#sample=error&event=100000", "#sample=error&event=2.5", "#sample=cut",
    "#sample=orbit&event=03", "#event=1", "#sample=orbit&event=2&event=3",
    "#sample=orbit&event=1&source=extra", "#sample=cut&event=3&lang=de",
    "#sample=%ZZ&event=5", "#sample=error&event=2&lang=zh&lang=en"]) {
    assert.equal(readPosition(hash), null);
  }
});

test("diagnostics are built only from safe counters, codes and lines", () => {
  const tape = parse('data: {"model":"private-model","delta":"private-text","t_ms":130}\n\n' +
    'event: private-event\ndata: {"error":{"message":"private-detail"}}\n\n' +
    'data: {"partial":"private-data');
  assert.match(tape.text, /private-text/);
  assert.match(tape.issues[0].detail, /private-detail/);
  assert.equal(diagnosis(tape), [
    "Stream Tape · Diagnostics", "Timing · simulated (partial or unordered timestamps) · Missing timestamp · #2 · L3",
    "Events · 3", "Issues · 3", "#2 · L3 · error", "#3 · L6 · framing", "#3 · L6 · invalid"
  ].join("\n"));
  tape.issues.push({ code: "private-code", index: 0 });
  assert.doesNotMatch(diagnosis(tape), /private/);
  assert.doesNotMatch(diagnosis(tape, false, "zh"), /private/);
  assert.match(diagnosis(tape, false, "zh"), /时序来源 · 模拟时序/);
  const clean = parse(sample("orbit", "en").source);
  assert.match(diagnosis(clean, true), /fictional demo\nEvents · 43\nIssues · 0\nLongest text pause · 895 ms · #18 → #20$/);
  assert.match(diagnosis(clean), /Timing · recorded/);
  assert.match(diagnosis(parse(sse("hi", "[DONE]"))), /simulated \(no timestamps\)/);
});

test("SSE fields, comments, BOM, CRLF and multiple data lines", () => {
  const source = [
    "\uFEFF: keepalive", "", "id: 99", "event: hello", "data:  A", "data:B ", "",
    "data", "", "data: [DONE]", "", ""
  ].join("\r\n");
  const tape = parse(source);
  assert.equal(tape.text, " A\nB ");
  assert.equal(tape.events[0].line, 3);
  assert.equal(tape.events[0].type, "hello");
  assert.equal(tape.events.length, 3);
  assert.equal(tape.status, "complete");
  assert.deepEqual(tape.issues, []);
});

test("pretty-printed JSON in one SSE block with CR line breaks", () => {
  const tape = parse('data: {\rdata:   "delta": "go"\rdata: }\r\rdata: [DONE]\r\r');
  assert.equal(tape.text, "go");
  assert.equal(tape.events[0].raw, 'data: {\ndata:   "delta": "go"\ndata: }');
});

test("an SSE array is reviewable while explicit plain text keeps exact data values", () => {
  const source = "data: See\n\ndata: [1]\n\ndata: .\n\ndata: [DONE]\n\n";
  const auto = parse(source);
  assert.equal(auto.text, "See.");
  assert.equal(auto.status, "review");
  assert.deepEqual(codes(auto), ["ambiguousArray"]);
  assert.match(diagnosis(auto), /#2 · L3 · ambiguousArray/);
  const plain = parse(source, { plainSSE: true });
  assert.equal(plain.text, "See[1].");
  assert.equal(plain.status, "complete");
  assert.deepEqual(plain.issues, []);
  assert.equal(parse(sse({ delta: "[1]" }, "[DONE]")).text, "[1]");
  assert.equal(parse(sse({ choices: [], usage: {} }, { delta: "ok" }, "[DONE]")).status, "complete");
  assert.throws(() => parse('{"delta":"ok"}', { plainSSE: true }), /plainSseOnly/);
});

test("plain SSE handles comments, whitespace, multiple lines, framing and named controls", () => {
  const source = [
    "\uFEFF: keep-alive", "", ": t_ms=200", "data:  x ", "data", "data:[1]", "",
    ": t_ms=240", 'data: "quoted"', "", ": t_ms=260", 'data: {"t_ms":1,"delta":"OK"}', "",
    ": t_ms=280", "data: [DONE]", "", ": t_ms=300", "data: {", "",
    ": t_ms=340", "event: message_stop", "data: {}"
  ].join("\r\n");
  const plain = parse(source, { plainSSE: true });
  assert.equal(plain.duration, 140);
  assert.equal(plain.timing, "recorded");
  assert.deepEqual(plain.segments.map(s => s.text), [' x \n\n[1]"quoted"{"t_ms":1,"delta":"OK"}', "{"]);
  assert.deepEqual(codes(plain), ["afterEnd", "afterEnd", "framing"]);
  assert.equal(parse('data: {"t_ms":100}\n\ndata: [DONE]\n\n', { plainSSE: true }).timing, "simulated");
  const error = parse("data: hi\n\nevent: error\ndata: error detail\n\n", { plainSSE: true });
  assert.equal(error.text, "hi");
  assert.equal(error.status, "error");
  assert.equal(parse("data: [DONE]\ndata: more\n\ndata: [DONE]\n\n", { plainSSE: true }).text, "[DONE]\nmore");
  assert.equal(parse("data: [DONE]\ndata:\n\ndata:  [DONE] \n\ndata: [DONE]\n\n",
    { plainSSE: true }).text, "[DONE]\n [DONE] ");
  assert.equal(parse("event: response.failed\ndata: [DONE]\n\n", { plainSSE: true }).status, "error");
});

test("chat choices use index zero and retain the final text before a finish reason", () => {
  const tape = parse(sse(
    { model: "example", choices: [{ delta: { role: "assistant" } }] },
    { choices: [{ index: 1, delta: { content: "skip" } }, { index: 0, delta: { content: "夜" } }] },
    { choices: [{ delta: { content: [{ text: "空" }, { text: " 🌌" }] }, finish_reason: "stop" }] },
    { choices: [], usage: { total_tokens: 3 } },
    "[DONE]"
  ));
  assert.equal(tape.text, "夜空 🌌");
  assert.equal(tape.model, "example");
  assert.equal(tape.events[2].kind, "finish");
  assert.equal(tape.events[2].end, tape.text.length);
  assert.equal(tape.status, "complete");
});

test("tool arguments and reasoning stay out of the transcript", () => {
  const tape = parse(sse(
    { choices: [{ delta: { reasoning_content: "hidden", tool_calls: [{ arguments: "foo" }] } }] },
    { type: "response.function_call_arguments.delta", delta: "bar" },
    { type: "response.reasoning_summary_text.delta", delta: "other" },
    { type: "content_block_delta", delta: { type: "input_json_delta", partial_json: "{}" } },
    { type: "response.output_text.delta", delta: "visible" },
    { type: "response.completed" }
  ));
  assert.equal(tape.text, "visible");
});

test("Responses events use the SSE event name and ignore repeated text snapshots", () => {
  const tape = parse('event: response.output_text.delta\ndata: {"delta":"A"}\n\n' +
    'event: response.output_text.done\ndata: {"text":"A"}\n\n' +
    'event: response.completed\ndata: {"response":{"model":"demo"}}\n\n');
  assert.equal(tape.text, "A");
  assert.equal(tape.status, "complete");
  assert.equal(tape.model, "demo");
});

test("finish only and incomplete are distinct, including a terminal server marker", () => {
  const finish = parse(sse({ choices: [{ text: "a", finish_reason: "stop" }] }));
  assert.equal(finish.status, "finishOnly");
  assert.deepEqual(codes(finish), ["finishOnly"]);
  const cutoff = parse(sse({ choices: [{ text: "b", finish_reason: "length" }] }, "[DONE]"));
  assert.equal(cutoff.status, "incomplete");
  assert.equal(cutoff.issues[0].detail, "length");
  const response = parse(sse({ type: "response.incomplete", response: {
    incomplete_details: { reason: "max_output_tokens" }
  } }));
  assert.equal(response.status, "incomplete");
  assert.equal(response.issues[0].detail, "max_output_tokens");
});

test("JSONL content blocks stop once and preserve the original line numbers", () => {
  const tape = parse("\n" + jsonl(
    { type: "message_start", message: { model: "demo" } },
    { type: "content_block_start", content_block: { type: "text", text: "你" } },
    { type: "content_block_delta", delta: { type: "text_delta", text: "好" } },
    { type: "message_delta", delta: { stop_reason: "end_turn" } },
    { type: "message_stop" }
  ));
  assert.equal(tape.text, "你好");
  assert.equal(tape.events.at(-1).line, 6);
  assert.equal(tape.status, "complete");
});

test("JSONL assistant messages work with done flags and final content", () => {
  const tape = parse(jsonl(
    { done: false, message: { role: "assistant", content: "phase" } },
    { done: true, response: " two" }
  ));
  assert.equal(tape.text, "phase two");
  assert.equal(tape.status, "complete");
});

test("stream errors preserve earlier text and server details", () => {
  for (const tail of [
    'event: error\ndata: retry\n\n',
    sse({ error: { message: "retry" } }),
    sse({ type: "response.failed", response: { error: { message: "retry" } } })
  ]) {
    const tape = parse(sse("ready") + tail);
    assert.equal(tape.status, "error");
    assert.equal(tape.text, "ready");
    assert.equal(tape.issues[0].detail, "retry");
    assert.equal(tape.issues[0].index, 1);
  }
});

test("EOF recovery exposes missing framing and malformed JSON independently", () => {
  for (const end of ["", "\n"]) {
    const tape = parse(sse("start") + 'data: {"delta": "broken' + end);
    assert.equal(tape.text, "start");
    assert.equal(tape.status, "open");
    assert.deepEqual(codes(tape), ["framing", "invalid", "missingEnd"]);
  }
  const recovered = parse('data: {"delta":"ok"}');
  assert.equal(recovered.text, "ok");
  assert.deepEqual(codes(recovered), ["framing", "missingEnd"]);
  assert.deepEqual(codes(parse(sse("ok") + "data: [DONE]\n")), ["framing"]);
});

test("data after a terminal marker is visible and flagged", () => {
  const tape = parse(sse("ok", "[DONE]", "surprise"));
  assert.equal(tape.status, "review");
  assert.equal(tape.text, "oksurprise");
  assert.deepEqual(codes(tape), ["afterEnd"]);
});

test("timing starts at the first event and preserves simultaneous arrivals", () => {
  const tape = parse(': t_ms=710\ndata: {"t_ms":123,"role":"assistant"}\n\n' +
    sse({ t_ms: 740, delta: "x" }, { t_ms: 740, delta: "y" }) +
    ': t_ms=810\ndata: [DONE]\n\n');
  assert.equal(tape.timing, "recorded");
  assert.equal(tape.duration, 100);
  assert.equal(tape.firstText, 30);
  assert.equal(tape.gapIndex, 3);
  assert.deepEqual(tape.events.map(e => e.gap), [0, 30, 0, 70]);
  assert.deepEqual([-1, 0, 29.9, 30, 99, 100, 110].map(t => countAt(tape.events, t)),
    [0, 1, 1, 3, 3, 4, 4]);
});

test("partial timestamps, backwards clocks and creation times never produce latency claims", () => {
  for (const value of [undefined, -1, "300", 49, 60.5, Number.MAX_SAFE_INTEGER + 1]) {
    const tape = parse(jsonl({ t_ms: 50, delta: "x" }, { t_ms: value, done: true }));
    assert.equal(tape.timing, "mixed");
    assert.equal(tape.firstText, null);
    assert.equal(tape.gapIndex, -1);
  }
  const tape = parse(sse({ created: 1727200, delta: "ok" }, "[DONE]"));
  assert.equal(tape.timing, "simulated");
  assert.equal(tape.firstText, null);
});

test("timing locates the earliest problem, including blank lines and an invalid clock comment", () => {
  const cases = [
    ['\n{"delta":"x"}\n\n{"done":true,"t_ms":1}', "missing", 1, 2],
    ['{"delta":"x","t_ms":9}\n\n{"t_ms":8}\n{"done":true}', "backward", 2, 3],
    ['{"t_ms":null,"delta":"x"}\n{"done":true}', "invalid", 1, 1],
    [': t_ms=0\ndata: x\n\nevent: message\n: t_ms=-2\ndata: {"delta":"ok","t_ms":7}\n\n', "invalid", 2, 5],
    [': t_ms=0\ndata: x\n\ndata: [DONE]\n\n', "missing", 2, 4],
    ['data: hello\n\n: t_ms=4\ndata: [DONE]\n\n', "missing", 1, 1]
  ];
  for (const [input, code, event, line] of cases) {
    const tape = parse(input);
    assert.deepEqual(tape.timingProblem, { code, event, line });
    assert.equal(tape.timing, "mixed");
    assert.equal(tape.firstText, null);
  }
  assert.equal(parse(sse("hello", "[DONE]")).timingProblem, null);
  assert.equal(parse(jsonl({ t_ms: 8, delta: "x" }, { t_ms: 8, done: true })).timingProblem, null);
});

test("limits are checked in UTF-8 bytes and decoded event count", () => {
  assert.throws(() => parse("   "), /empty/);
  assert.throws(() => parse(": comment\n\n"), /noData/);
  assert.throws(() => parse("声".repeat(Math.ceil(MAX_BYTES / 3))), /tooLarge/);
  assert.throws(() => parse("data: x\n\n".repeat(MAX_EVENTS + 1)), /tooMany/);
  const tape = parse("data: x\n\n".repeat(MAX_EVENTS - 1) + "data: [DONE]\n\n");
  assert.equal(tape.events.length, MAX_EVENTS);
  assert.equal(tape.status, "complete");
});

test("both languages exercise the promised sample outcomes", () => {
  for (const lang of ["en", "zh"]) {
    const clean = parse(sample("orbit", lang).source);
    assert.equal(clean.status, "complete");
    assert.equal(clean.firstText, 310);
    assert.equal(clean.events[clean.gapIndex].gap, 820);
    assert.equal(clean.textGap.ms, lang === "zh" ? 1013 : 895);
    const cut = parse(sample("cut", lang).source);
    assert.equal(cut.status, "open");
    assert.equal(cut.timing, "simulated");
    assert.ok(codes(cut).includes("invalid"));
    assert.equal(parse(sample("error", lang).source).status, "error");
  }
});

test("visible text can pause through metadata, blank and empty deltas", () => {
  const source = jsonl({ t_ms: 0, delta: "Blue" }, { t_ms: 250, type: "metadata" },
    { t_ms: 500, delta: " \n" }, { t_ms: 750, delta: "" },
    { t_ms: 1000, delta: " pier" }, { t_ms: 1050, done: true });
  const tape = parse(source);
  assert.equal(tape.events[tape.gapIndex].gap, 250);
  assert.deepEqual(tape.textGap, { start: 0, end: 4, ms: 1000 });
  assert.equal(tape.text, "Blue \n pier");
  assert.equal(parse(jsonl({ delta: "a" }, { delta: "b" })).textGap, null);
  assert.equal(parse(jsonl({ delta: "a", t_ms: 20 }, { delta: "b", t_ms: 15 })).textGap, null);
  assert.equal(parse(jsonl({ delta: "a", t_ms: 20 }, { delta: "b", t_ms: 25 }, { done: true })).textGap, null);
  assert.equal(parse(jsonl({ delta: "a", t_ms: 0 }, { t_ms: 4, done: true })).textGap, null);
  const same = parse(jsonl(...["a", "b", "c"].map(delta => ({ delta, t_ms: 9 }))));
  assert.deepEqual(same.textGap, { start: 0, end: 1, ms: 0 });
});

test("response boundaries keep final text and prevent pauses across completed replies", () => {
  const tape = parse(jsonl({ delta: "🧊", t_ms: 0 }, { done: true, response: "A", t_ms: 8 },
    { done: true, t_ms: 9 }, { delta: "B", t_ms: 9000 }, { done: true, response: "C", t_ms: 9012 }));
  assert.equal(tape.text, "🧊ABC");
  assert.deepEqual(tape.textGap, { start: 3, end: 4, ms: 12 });
  assert.deepEqual(tape.segments.map(s => [s.start, s.end, s.text]), [[0, 1, "🧊A"], [3, 4, "BC"]]);
  assert.equal(parse(jsonl({ done: true, response: "A", t_ms: 0 }, { delta: "B", t_ms: 400 })).textGap, null);
  assert.equal(parse('data: a\n\ndata: [DONE]\n\ndata: [DONE]\n\n').segments.length, 1);
});
