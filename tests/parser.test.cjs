"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { parse, countAt, MAX_BYTES, MAX_EVENTS } = require("../tape.js");
const sample = require("../samples.js");

const sse = (...payloads) => payloads.map(p =>
  "data: " + (typeof p === "string" ? p : JSON.stringify(p)) + "\n\n"
).join("");
const jsonl = (...payloads) => payloads.map(p => JSON.stringify(p)).join("\n");
const codes = tape => tape.issues.map(issue => issue.code);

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
    const cut = parse(sample("cut", lang).source);
    assert.equal(cut.status, "open");
    assert.equal(cut.timing, "simulated");
    assert.ok(codes(cut).includes("invalid"));
    assert.equal(parse(sample("error", lang).source).status, "error");
  }
});
