"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { runInNewContext } = require("node:vm");
const { parse, inspectAnswer, MAX_EVENTS } = require("../tape.js");

const done = "[DONE]";
const sse = (...rows) => rows.map(row =>
  "data: " + (typeof row === "string" ? row : JSON.stringify(row)) + "\n\n").join("");
const jsonl = (...rows) => rows.map(row => JSON.stringify(row)).join("\n");
const chat = (id, content, finish_reason) => ({ id, choices: [{ index: 0, delta: { content }, finish_reason }] });
const delta = (delta, content_index = 0) => ({
  type: "response.output_text.delta", output_index: 1, item_id: "item-A", content_index, delta
});
const snap = (text, content_index = 0) => ({ type: "response.output_text.done", content_index, text });
const message = text => ({ type: "message", role: "assistant", content: [{ type: "output_text", text }] });
const complete = (...items) => ({ type: "response.completed", response: { output: items } });
const check = source => inspectAnswer(parse(source));

test("a matching transcript cannot hide a reply ID change, and inspection does not edit the replay", () => {
  const tape = parse(sse(chat("first-private", "A"), chat("next-private", "B"), done));
  assert.equal(tape.text, "AB");
  assert.equal(tape.status, "complete");
  assert.equal(tape.segments.length, 1);
  const before = structuredClone(tape);
  assert.deepEqual(inspectAnswer(tape), {
    code: "replyId", event: 2, line: 3, evidence: { field: "chat.id", priorEvent: 1 }
  });
  assert.deepEqual(tape, before);
});

test("candidate ambiguity includes reordered, implicit, malformed and separately delivered choices", () => {
  const first = { index: 1, delta: { content: "B" } };
  const second = { index: 0, delta: { content: "A" } };
  for (const choices of [[first, second], [{ delta: first.delta }, second]]) {
    assert.deepEqual(check(sse({ choices }, done)), { code: "choices", event: 1, line: 1, evidence: { count: 2 } });
  }
  for (const choice of [first, null, [], { index: "0" }, { index: null }]) {
    const result = check(sse({ choices: [second] }, { choices: [choice] }, done));
    assert.deepEqual(result, { code: "choiceIndex", event: 2, line: 3, evidence: { field: "choices[0].index" } });
  }
  assert.equal(check(sse({ choices: [{ delta: { content: "A" } }] }, done)), null);
});

test("multiline SSE uses block lines, disregards changing event IDs and stops on the earliest problem", () => {
  const prefix = '\uFEFF: heartbeat\n\nid: a\ndata: {"id":"one",\ndata: "choices":[{"delta":{"content":"A"}}]}\n\nid: b\n';
  assert.equal(check(prefix + sse(chat("one", "B"), done)), null);
  const input = prefix + sse(chat("two", "B"), { choices: [{}, {}] }, done);
  const result = check(input.replaceAll("\n", "\r\n"));
  assert.deepEqual([result.code, result.event, result.line, result.evidence.priorEvent], ["replyId", 2, 7, 1]);
  assert.equal(check("\n" + jsonl(chat("one", "A"), chat("two", "B"), { done: true })).line, 3);
});

test("plain SSE bypasses JSON inspections and keeps literal citations, whitespace and JSON bodies", () => {
  const value = '{"choices":[{},{}]}';
  const source = sse(value, "[1]", " [DONE] ", done);
  const plain = parse(source, { plainSSE: true });
  assert.equal(plain.text, value + "[1] [DONE] ");
  assert.equal(inspectAnswer(plain), null);
  assert.equal(check(source).code, "choices");
  assert.equal(check(sse("See ", "[1]", done)).evidence.parserCode, "ambiguousArray");
  assert.equal(check(sse("one", " two", done)), null);
  assert.equal(inspectAnswer(parse("data: A\n", { plainSSE: true })).code, "capture");
});

test("whitespace is preserved in an answer, but empty and whitespace-only streams are not answers", () => {
  for (const value of ["", " \n\t", "\u3000"]) {
    assert.deepEqual(check(sse(chat("a", value), done)), {
      code: "blank", event: 2, line: 3, evidence: { field: "transcript" }
    });
  }
  const tape = parse(sse(chat("a", ""), chat("a", " A"), chat("a", " "), chat("a", "B "), done));
  assert.equal(inspectAnswer(tape), null);
  assert.equal(tape.text, " A B ");
});

test("a role header can belong to an earlier event, and tool content never becomes an assistant answer", () => {
  const header = { choices: [{ delta: { role: "tool" } }] };
  assert.deepEqual(check(sse(header, chat("x", "private"), done)), {
    code: "role", event: 2, line: 3, evidence: { field: "choices[0].delta.role", priorEvent: 1 }
  });
  assert.equal(check(jsonl({ message: { role: "tool", content: "x" }, done: true })).code, "role");
  assert.equal(check(jsonl({ message: { role: "assistant", content: "x" }, done: true })), null);
  const mixed = [{ type: "text", text: "A" }, { type: "reasoning", text: "hidden" }];
  assert.deepEqual(check(sse(chat("x", mixed), done)).evidence, { field: "content", position: 2 });
  const block = { type: "content_block_delta", delta: { type: "thinking_delta", text: "hidden" } };
  assert.equal(check(sse(block, { type: "message_stop" })).code, "part");
});

test("tool stops require follow-up, but reasoning, usage and tool metadata alone do not disqualify an answer", () => {
  for (const reason of ["function_call", "tool_calls"]) {
    assert.equal(check(sse(chat("x", "waiting", reason), done)).code, "toolFinish");
  }
  const end = { type: "message_stop" };
  const stop = reason => ({ type: "message_delta", delta: { stop_reason: reason } });
  assert.equal(check(sse("A", stop("tool_use"), end)).code, "toolFinish");
  assert.equal(check(sse("A", stop("end_turn"), end)), null);
  const metadata = { choices: [{ index: 0, delta: {
    role: "assistant", reasoning_content: "private", tool_calls: [{ function: { arguments: "private" } }]
  } }] };
  assert.equal(check(sse(metadata, chat("x", "answer", "stop"), { choices: [], usage: { total_tokens: 4 } }, done)), null);
  assert.equal(check(sse({ type: "response.function_call_arguments.delta", delta: "private" },
    { type: "response.reasoning_summary_text.delta", delta: "private" }, delta("A"), complete())), null);
});

test("truncation, framing errors and missing markers are independent of the recovered prefix", () => {
  for (const [source, parserCode] of [
    [sse("A"), "missingEnd"], [sse(chat("x", "A", "stop")), "finishOnly"],
    [sse(chat("x", "A", "length"), done), "incomplete"], [sse("A", '{"delta":', done), "invalid"],
    [sse("A") + "data: [DONE]\n", "framing"], [sse("A", { error: { message: "private" } }), "error"]
  ]) {
    const result = check(source);
    assert.equal(result.code, "capture");
    assert.deepEqual(result.evidence, { parserCode });
  }
});

test("a last delta on a stop is legal, but later text and replies stay separate", () => {
  const last = chat("same", "A", "stop");
  assert.equal(check(sse(last, { choices: [] }, done)), null);
  assert.equal(check(sse(last, chat("same", "B"), done)).code, "afterFinish");
  assert.equal(check(sse("A", done, done)), null);
  assert.deepEqual(check(sse("A", done, "B", done)), {
    code: "afterEnd", event: 3, line: 5, evidence: { priorEvent: 2 }
  });
  assert.equal(check(jsonl({ response: "A", done: true }, { done: true, response: "B" })).code, "afterEnd");
});

test("a generic final response may repeat a prefix, or intentionally be another delta", () => {
  const source = jsonl({ response: "ha", done: false }, { response: "ha", done: true });
  const replay = parse(source);
  assert.equal(replay.text, "haha");
  assert.deepEqual(inspectAnswer(replay), {
    code: "repeatedPrefix", event: 2, line: 2, evidence: { field: "response", priorEvent: 1 }
  });
  assert.equal(inspectAnswer(replay, { finalResponse: "delta" }), null);
  assert.equal(check(jsonl({ response: "A" , done: false }, { response: "AB", done: true })).code, "repeatedPrefix");
  assert.equal(check(jsonl({ response: "A", done: false }, { response: "B", done: true })), null);
  assert.equal(check(jsonl({ response: "A", done: true })), null);
});

test("text identity follows output items and response IDs, not the event sequence number", () => {
  for (const field of ["output_index", "item_id"]) {
    const other = { ...delta("B"), [field]: field === "output_index" ? 2 : "item-B" };
    assert.deepEqual(check(sse(delta("A"), other, complete())), {
      code: "outputItem", event: 2, line: 3, evidence: { field, priorEvent: 1 }
    });
  }
  const source = sse({ ...delta("A"), response_id: "first" }, { ...delta("B"), response_id: "second" }, complete());
  assert.equal(check(source).code, "replyId");
  assert.equal(check(sse(delta("A"), complete(message("A"), message("B")))).code, "outputItem");
});

test("one message can have separate content parts, duplicate snapshots and a final aggregate", () => {
  const finished = complete({ type: "reasoning" }, message("AB"));
  assert.equal(check(sse(delta("A"), snap("A"), snap("A"), delta("B", 1), snap("B", 1), finished, done)), null);
  assert.equal(check(sse(delta("A"), snap("A"), delta("B"), finished)).code, "afterFinish");
  assert.equal(check(sse(delta("A"), snap("B"), finished)).code, "snapshot");
  assert.equal(check(sse(delta("A"), finished)).code, "snapshot");
  assert.equal(check(sse(finished)).code, "snapshotOnly");
  assert.equal(check(sse(snap("A"), complete())).code, "snapshotOnly");
});

test("many tiny deltas can be verified against a single full snapshot within the event limit", () => {
  const n = MAX_EVENTS - 2;
  const capture = sse(delta("a")).repeat(n) + sse(snap("a".repeat(n)), complete());
  assert.equal(check(capture), null);
});

test("the browser global and CommonJS agree without disclosing reply IDs or text in evidence", () => {
  const scope = { TextEncoder };
  runInNewContext(readFileSync(require.resolve("../tape.js"), "utf8"), scope);
  const web = scope.StreamTape;
  const input = sse(chat("private-id-a", "private-text"), chat("private-id-b", "private-end"), done);
  const result = JSON.stringify(web.inspectAnswer(web.parse(input)));
  assert.equal(result, JSON.stringify(check(input)));
  assert.doesNotMatch(result, /private/);
});
