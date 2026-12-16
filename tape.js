/* Stream Tape • Same parser in Node and the browser. */
(function (root) {
  "use strict";

  const MAX_BYTES = 2 * 1024 * 1024;
  const MAX_EVENTS = 12000;

  function validTime(value) {
    return Number.isSafeInteger(value) && value >= 0 ? value : null;
  }

  function asString(value) {
    return typeof value === "string" ? value : "";
  }

  function asText(content) {
    if (!Array.isArray(content)) return asString(content);
    return content.map(part => asString(part?.text)).join("");
  }

  // Deliberately do not render tool arguments, reasoning, or final snapshots
  // as assistant deltas. Snapshots commonly repeat text already streamed.
  function unpack(payload, eventName, format) {
    const data = payload.trim();
    if (data === "[DONE]" && eventName !== "error") return { kind: "done" };
    let json;
    try {
      json = JSON.parse(data);
    } catch {
      if (eventName === "error") return { kind: "error", detail: payload };
      if (/^[{\[]/.test(data) || format === "jsonl") return { kind: "invalid" };
      if (["done", "message_stop", "response.completed"].includes(eventName)) {
        return { kind: "done" };
      }
      return { kind: "text", text: payload };
    }
    const type = asString(json?.type) || eventName;
    const result = {
      type,
      t: validTime(json?.t_ms),
      model: asString(json?.model) || asString(json?.response?.model) || asString(json?.message?.model)
    };
    const error = json?.error || json?.response?.error;
    if (error || eventName === "error" || type === "error" || type === "response.failed") {
      result.kind = "error";
      result.detail = asString(error?.message) || asString(error) || asString(json?.message);
    } else if (["response.incomplete", "response.cancelled"].includes(type)) {
      result.kind = "incomplete";
      result.detail = asString(json?.response?.incomplete_details?.reason);
    } else if (["response.completed", "message_stop", "done"].includes(type)) {
      result.kind = "done";
    } else if (typeof json !== "object" || json === null) {
      result.kind = "text";
      result.text = typeof json === "string" ? json : payload;
    } else {
      const choice = Array.isArray(json.choices) ?
        json.choices.find(c => c && (c.index === 0 || c.index == null)) : null;
      let text = "";
      if (choice) text = asText(choice.delta?.content) || asString(choice.text);
      else if (["response.output_text.delta", "content_block_delta", "delta", "message", ""].includes(type)) {
        text = asString(json.delta) || asString(json.delta?.text) ||
          asText(json.delta?.content) || asString(json.text) || asText(json.content);
      }
      if (type === "content_block_start") text = asString(json.content_block?.text);
      if (json.done !== undefined || json.message?.role === "assistant") {
        text ||= asText(json.message?.content) || asString(json.response);
      }
      result.text = text;
      result.detail = asString(choice?.finish_reason) || asString(json.delta?.stop_reason);
      if (result.detail) result.kind = "finish";
      else result.kind = text ? "delta" : "meta";
      if (json.done === true) result.kind = "done";
    }
    return result;
  }

  function parse(input) {
    if (typeof input !== "string" || !input.trim()) throw new Error("empty");
    if (input.length > MAX_BYTES || new TextEncoder().encode(input).length > MAX_BYTES)
      throw new Error("tooLarge");
    const source = input.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
    const format = /^\s*[{\[]/.test(source) ? "jsonl" : "sse";
    const events = [];
    const issues = [];
    const output = [];
    let model = "";
    let length = 0;
    let terminal = false;
    let error = false;
    let incomplete = false;
    let finish = false;
    let firstTextIndex = -1;

    function report(code, index, detail = "") {
      issues.push({ code, index, detail });
    }

    function dispatch(raw, payload, name, line, time, partial) {
      const index = events.length;
      if (index >= MAX_EVENTS) throw new Error("tooMany");
      const info = unpack(payload, name, format);
      const text = info.text || "";
      if (text && firstTextIndex === -1) firstTextIndex = index;
      output.push(text);
      length += text.length;
      model ||= info.model || "";
      if (terminal) report("afterEnd", index);
      if (partial) report("framing", index);
      if (info.kind === "invalid") report("invalid", index);
      if (info.kind === "error") {
        error = true;
        report("error", index, info.detail);
      }
      if (info.kind === "incomplete" || (info.kind === "finish" &&
          ["length", "max_tokens", "content_filter"].includes(info.detail))) {
        incomplete = true;
        report("incomplete", index, info.detail);
      }
      if (info.kind === "finish") finish = true;
      if (info.kind === "done") terminal = true;
      events.push({
        line, raw, kind: info.kind, type: info.type || name, text, end: length,
        detail: info.detail || "", timestamp: time ?? info.t ?? null
      });
    }

    if (format === "jsonl") {
      let line = 0;
      for (const raw of source.split("\n")) {
        line++;
        if (raw.trim()) dispatch(raw, raw, "", line, null, false);
      }
    } else {
      let lines = [];
      let data = [];
      let name = "";
      let time = null;
      let start = 1;
      let line = 0;
      function flush(partial) {
        if (data.length) dispatch(lines.join("\n"), data.join("\n"), name, start, time, partial);
        lines = [];
        data = [];
        name = "";
        time = null;
        start = line + 1;
      }
      // Treat the empty split suffix as EOF, not a blank line. Retain an
      // unterminated final event for inspection and explicitly flag recovery.
      const all = source.split("\n");
      if (all.at(-1) === "") all.pop();
      for (const raw of all) {
        line++;
        if (!raw) {
          flush(false);
          continue;
        }
        lines.push(raw);
        const colon = raw.indexOf(":");
        const field = colon < 0 ? raw : raw.slice(0, colon);
        const value = colon < 0 ? "" : raw.slice(colon + 1).replace(/^ /, "");
        if (field === "data") data.push(value);
        else if (field === "event") name = value;
        else if (field === "" && /^t_ms=\d+$/.test(value)) time = validTime(Number(value.slice(5)));
      }
      flush(true);
    }

    if (!events.length) throw new Error("noData");
    const last = events.length - 1;
    if (!terminal && !error && !incomplete) report(finish ? "finishOnly" : "missingEnd", last);
    if (firstTextIndex < 0 && !error && !incomplete) report("noText", last);
    const hasTime = events.some(event => event.timestamp !== null);
    const recorded = events.every((event, i) => event.timestamp !== null &&
      (!i || event.timestamp >= events[i - 1].timestamp));
    let elapsed = 0;
    let longest = 0;
    let gapIndex = -1;
    for (const [i, event] of events.entries()) {
      if (recorded) elapsed = event.timestamp - events[0].timestamp;
      else if (i) elapsed += Math.min(600, 95 + 11 * event.text.length);
      event.at = elapsed;
      event.gap = i ? elapsed - events[i - 1].at : 0;
      if (event.gap > longest) {
        longest = event.gap;
        gapIndex = i;
      }
    }
    const status = error ? "error" : incomplete ? "incomplete" : !terminal ?
      (finish ? "finishOnly" : "open") : issues.length ? "review" : "complete";
    return {
      events, issues, model, status, format,
      text: output.join(""),
      timing: recorded ? "recorded" : hasTime ? "mixed" : "simulated",
      duration: elapsed,
      firstText: recorded && firstTextIndex >= 0 ? events[firstTextIndex].at : null,
      gapIndex: recorded ? gapIndex : -1
    };
  }

  // Return the number of events visible by a particular replay time.
  function countAt(events, ms) {
    let lo = 0;
    let hi = events.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (events[mid].at <= ms) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  // Public links carry only a built-in example, a cursor and a locale.
  // Never serialize the current location, a file path or event data.
  const sampleIds = Object.freeze(["orbit", "cut", "error"]);
  function readPosition(hash) {
    if (typeof hash !== "string" || hash.length > 96 || !hash.startsWith("#")) return null;
    const params = new URLSearchParams(hash.slice(1));
    for (const key of params.keys()) {
      if (!["sample", "event", "lang"].includes(key) || params.getAll(key).length !== 1) return null;
    }
    const sample = params.get("sample");
    const event = params.get("event");
    const lang = params.get("lang");
    if (!sampleIds.includes(sample) || !/^(0|[1-9]\d{0,4})$/.test(event) ||
        Number(event) > MAX_EVENTS || (lang !== null && !["en", "zh"].includes(lang))) return null;
    return { sample, event: Number(event), lang };
  }

  function publicLink(sample, event, lang) {
    if (!sampleIds.includes(sample) || !Number.isSafeInteger(event) || event < 0 ||
        event > MAX_EVENTS || !["en", "zh"].includes(lang)) return null;
    return "https://technology1521.github.io/stream-tape/#" +
      new URLSearchParams({ sample, event, lang }).toString();
  }

  // Start with a small allowlist. No original fields or free-form strings
  // from the capture are included, even if the parser grows new features.
  function diagnosis(tape, isDemo = false, lang = "en") {
    const zh = lang === "zh";
    const timing = isDemo ? (tape.timing === "recorded" ? ["fictional demo", "示例时序"] :
      ["simulated demo", "模拟示例"]) : tape.timing === "recorded" ? ["recorded", "记录时序"] :
      tape.timing === "mixed" ? ["simulated (partial or unordered timestamps)", "模拟时序（时间戳不全或倒序）"] :
      ["simulated (no timestamps)", "模拟时序（无时间戳）"];
    const lines = [
      zh ? "Stream Tape · 诊断摘要" : "Stream Tape · Diagnostics",
      (zh ? "时序来源 · " : "Timing · ") + timing[zh ? 1 : 0],
      (zh ? "事件数 · " : "Events · ") + tape.events.length,
      (zh ? "异常数 · " : "Issues · ") + tape.issues.length
    ];
    const codes = ["afterEnd", "framing", "invalid", "error", "incomplete", "finishOnly", "missingEnd", "noText"];
    for (const { code, index } of tape.issues) {
      const line = tape.events[index]?.line;
      if (Number.isSafeInteger(index) && Number.isSafeInteger(line)) {
        lines.push("#" + (index + 1) + " · L" + line + " · " + (codes.includes(code) ? code : "unknown"));
      }
    }
    return lines.join("\n");
  }

  const api = { parse, countAt, MAX_BYTES, MAX_EVENTS, sampleIds, readPosition, publicLink, diagnosis };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.StreamTape = api;
})(globalThis);
