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
  function unpack(payload, eventName, format, plainSSE) {
    if (plainSSE) {
      // This is an explicit opt-in. Never infer the meaning of JSON-looking
      // data or reuse a number inside the transcript as an arrival timestamp.
      if (eventName === "error" || eventName === "response.failed") return { kind: "error", detail: payload };
      if (["response.incomplete", "response.cancelled"].includes(eventName)) return { kind: "incomplete" };
      if (payload === "[DONE]" || ["done", "message_stop", "response.completed"].includes(eventName))
        return { kind: "done" };
      return { kind: "text", text: payload };
    }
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
      hasTime: json != null && Object.hasOwn(json, "t_ms"),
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
    } else if (format === "sse" && Array.isArray(json)) {
      result.kind = "meta";
      result.ambiguousArray = true;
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

  function parse(input, { plainSSE = false } = {}) {
    if (typeof input !== "string" || !input.trim()) throw new Error("empty");
    if (input.length > MAX_BYTES || new TextEncoder().encode(input).length > MAX_BYTES)
      throw new Error("tooLarge");
    const source = input.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
    const format = /^\s*[{\[]/.test(source) ? "jsonl" : "sse";
    if (plainSSE && format !== "sse") throw new Error("plainSseOnly");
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
    let hasTime = false;
    let firstProblem = null;

    function report(code, index, detail = "") {
      issues.push({ code, index, detail });
    }

    function dispatch(raw, payload, name, line, time, partial, timeLine = 0) {
      const index = events.length;
      if (index >= MAX_EVENTS) throw new Error("tooMany");
      const info = unpack(payload, name, format, plainSSE);
      const timestamp = timeLine ? time : info.t ?? null;
      const supplied = Boolean(timeLine || info.hasTime);
      hasTime ||= supplied;
      if (!firstProblem) {
        const code = timestamp === null ? (supplied ? "invalid" : "missing") :
          index && timestamp < events[index - 1].timestamp ? "backward" : null;
        if (code) firstProblem = { code, event: index + 1, line: timeLine || line };
      }
      const text = info.text || "";
      if (text && firstTextIndex === -1) firstTextIndex = index;
      output.push(text);
      length += text.length;
      model ||= info.model || "";
      if (terminal) report("afterEnd", index);
      if (partial) report("framing", index);
      if (info.ambiguousArray) report("ambiguousArray", index);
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
        detail: info.detail || "", timestamp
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
      let timeLine = 0;
      let start = 1;
      let line = 0;
      function flush(partial) {
        if (data.length) dispatch(lines.join("\n"), data.join("\n"), name, start, time, partial, timeLine);
        lines = [];
        data = [];
        name = "";
        time = null;
        timeLine = 0;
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
        else if (field === "" && value.startsWith("t_ms=")) {
          timeLine = line;
          time = /^t_ms=\d+$/.test(value) ? validTime(Number(value.slice(5))) : null;
        }
      }
      flush(true);
    }

    if (!events.length) throw new Error("noData");
    const last = events.length - 1;
    if (!terminal && !error && !incomplete) report(finish ? "finishOnly" : "missingEnd", last);
    if (firstTextIndex < 0 && !error && !incomplete) report("noText", last);
    // No t_ms anywhere is a normal untimed capture, not a missing first stamp.
    const recorded = firstProblem === null;
    let elapsed = 0;
    let longest = 0;
    let gapIndex = -1;
    let textGap = null;
    let previousText = -1;
    const text = output.join("");
    const segments = [];
    let start = 0;
    let offset = 0;
    for (const [i, event] of events.entries()) {
      if (recorded) elapsed = event.timestamp - events[0].timestamp;
      else if (i) elapsed += Math.min(600, 95 + 11 * event.text.length);
      event.at = elapsed;
      event.gap = i ? elapsed - events[i - 1].at : 0;
      if (event.gap > longest) {
        longest = event.gap;
        gapIndex = i;
      }
      // Control events and whitespace do not resume visible output. Count
      // any final delta before resetting at the response boundary.
      if (recorded && /\S/u.test(event.text)) {
        if (previousText >= 0) {
          const ms = elapsed - events[previousText].at;
          if (!textGap || ms > textGap.ms) textGap = { start: previousText, end: i, ms };
        }
        previousText = i;
      }
      if (event.kind === "done" || i === last) {
        if (event.end > offset) segments.push({ start, end: i, text: text.slice(offset, event.end) });
        start = i + 1;
        offset = event.end;
        previousText = -1;
      }
    }
    const status = error ? "error" : incomplete ? "incomplete" : !terminal ?
      (finish ? "finishOnly" : "open") : issues.length ? "review" : "complete";
    return {
      events, issues, model, status, format, plainSSE,
      timingProblem: hasTime ? firstProblem : null,
      text, segments, textGap,
      timing: recorded ? "recorded" : hasTime ? "mixed" : "simulated",
      duration: elapsed,
      firstText: recorded && firstTextIndex >= 0 ? events[firstTextIndex].at : null,
      gapIndex: recorded ? gapIndex : -1
    };
  }

  // Read just one event at a time. Use the parser's event boundaries, not
  // the SSE id field (which identifies an event, not a model reply).
  function answerObject(event, format) {
    let body = event.raw;
    if (format === "sse") {
      const data = [];
      for (const line of body.split("\n")) {
        if (line === "data") data.push("");
        else if (line.startsWith("data:")) data.push(line.slice(line[5] === " " ? 6 : 5));
      }
      body = data.join("\n");
    }
    if (!body.trimStart().startsWith("{")) return null;
    try {
      return JSON.parse(body.trim());
    } catch {
      return null; // Invalid JSON is already covered by the capture issues.
    }
  }

  // Optional single-answer check. Never alter replay text or expose raw
  // strings in findings. Event and line numbers are one-based.
  function inspectAnswer(tape, { finalResponse = "auto" } = {}) {
    const ids = new Map();
    const parts = new Map();
    const capture = tape.issues.find(issue => !["noText", "afterEnd"].includes(issue.code));
    let firstText = 0, roleAt = 0, stopped = 0, ended = 0;
    const finding = (event, code, evidence = {}) =>
      ({ code, event, line: tape.events[event - 1].line, evidence });
    const present = value => typeof value === "string" && value.length > 0;

    function compare(event, field, value, code) {
      if (!present(value) && !Number.isSafeInteger(value)) return null;
      const prior = ids.get(field);
      if (!prior) ids.set(field, { value, event });
      else if (prior.value !== value) return finding(event, code, { field, priorEvent: prior.event });
      return null;
    }

    for (const [index, event] of tape.events.entries()) {
      const n = index + 1;
      const { text, kind, type } = event;
      if (capture?.index === index) {
        return finding(n, "capture", { parserCode: codes.includes(capture.code) ? capture.code : "unknown" });
      }
      // A second empty end marker adds no answer. Any further data needs review.
      if (ended && (kind !== "done" || text)) return finding(n, "afterEnd", { priorEvent: ended });
      if (stopped && /\S/u.test(text)) return finding(n, "afterFinish", { priorEvent: stopped });
      const row = tape.plainSSE ? null : answerObject(event, tape.format);
      if (row) {
        const choices = Array.isArray(row.choices) ? row.choices : [];
        if (choices.length > 1) return finding(n, "choices", { count: choices.length });
        const choice = choices[0];
        if (choices.length) {
          if (!choice || typeof choice !== "object" || Array.isArray(choice) ||
              (Object.hasOwn(choice, "index") && choice.index !== 0)) {
            return finding(n, "choiceIndex", { field: "choices[0].index" });
          }
          const other = compare(n, "chat.id", row.id, "replyId");
          if (other) return other;
          const role = choice.delta?.role;
          if (present(role)) roleAt = role === "assistant" ? 0 : n;
        }

        if (text) {
          const role = row.message?.role ?? row.delta?.role ?? row.role;
          if (choice ? roleAt : present(role) && role !== "assistant") {
            return finding(n, "role", { field: choice ? "choices[0].delta.role" : "role", priorEvent: choice ? roleAt : n });
          }
          const content = choice ? choice.delta?.content : row.delta?.content ?? row.content ?? row.message?.content;
          if (Array.isArray(content)) {
            const pos = content.findIndex(c => present(c?.text) && present(c.type) && !["text", "output_text"].includes(c.type));
            if (pos >= 0) return finding(n, "part", { field: "content", position: pos + 1 });
          }
          const block = type === "content_block_delta" ? row.delta :
            type === "content_block_start" ? row.content_block : null;
          if (present(block?.text) && present(block.type) && !["text", "text_delta"].includes(block.type)) {
            return finding(n, "part", { field: "content_block" });
          }
        }
        if ((kind === "finish" || kind === "done") && ["tool_calls", "function_call", "tool_use"].includes(event.detail)) {
          return finding(n, "toolFinish", { field: choice ? "finish_reason" : "stop_reason" });
        }
        if (type.startsWith("response.")) {
          const other = compare(n, "response.id", row.response_id ?? row.response?.id, "replyId");
          if (other) return other;
        }
        if (type === "response.output_text.delta" || type === "response.output_text.done") {
          const snapshot = type === "response.output_text.done";
          if (text || (snapshot && present(row.text))) {
            const other = compare(n, "output_index", row.output_index, "outputItem") ||
              compare(n, "item_id", row.item_id, "outputItem");
            if (other) return other;
          }
          // Content parts in one message have independent end snapshots.
          // Join each part once even if the provider repeats that snapshot.
          const key = row.content_index ?? 0;
          const part = parts.get(key) || { start: n, chunks: [] };
          if (snapshot) {
            if (!part.closed) {
              part.full = part.chunks.join("");
              part.chunks = null;
              part.closed = n;
            }
            if (typeof row.text === "string" && part.full !== row.text) {
              const field = "output_text.done.text";
              return part.full ? finding(n, "snapshot", { field, priorEvent: part.start }) :
                finding(n, "snapshotOnly", { field });
            }
          } else if (text) {
            if (part.closed) return finding(n, "afterFinish", { priorEvent: part.closed });
            part.chunks.push(text);
          }
          if (text || snapshot) parts.set(key, part);
        }
        if (type === "response.completed" && Array.isArray(row.response?.output)) {
          const field = "response.output";
          const chunks = [];
          let count = 0;
          for (const item of row.response.output) {
            if (item?.type !== "message" || item.role !== "assistant" || !Array.isArray(item.content)) continue;
            const before = chunks.length;
            for (const c of item.content) {
              if (c?.type === "output_text" && typeof c.text === "string") chunks.push(c.text);
            }
            if (chunks.length !== before) count++;
          }
          if (count > 1) return finding(n, "outputItem", { field, count });
          if (count && chunks.join("") !== tape.text.slice(0, event.end)) {
            return firstText ? finding(n, "snapshot", { field, priorEvent: firstText }) :
              finding(n, "snapshotOnly", { field });
          }
        }
        if (finalResponse !== "delta" && row.done === true && firstText && text && text === row.response) {
          const prefix = tape.text.slice(0, event.end - text.length);
          if (/\S/u.test(prefix) && text.startsWith(prefix)) {
            return finding(n, "repeatedPrefix", { field: "response", priorEvent: firstText });
          }
        }
      }
      if (kind === "finish") stopped ||= n;
      if (kind === "done") ended ||= n;
      if (text) firstText ||= n;
    }
    if (!/\S/u.test(tape.text)) return finding(tape.events.length, "blank", { field: "transcript" });
    return null;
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
  const sampleIds = Object.freeze(["orbit", "cut", "error", "split"]);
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
  const codes = ["afterEnd", "framing", "invalid", "error", "incomplete", "finishOnly", "missingEnd", "noText", "ambiguousArray"];
  function timingLocation(tape, zh) {
    const p = tape.timingProblem;
    if (!p || tape.timing !== "mixed" || !Number.isSafeInteger(p.event) ||
        p.event < 1 || p.event > tape.events.length || !Number.isSafeInteger(p.line) || p.line < 1) return "";
    const kind = ["missing", "invalid", "backward"].indexOf(p.code);
    if (kind < 0) return "";
    const labels = zh ? ["缺少时间戳", "时间戳无效", "时间戳倒序"] :
      ["Missing timestamp", "Invalid timestamp", "Timestamp went backward"];
    return labels[kind] + " · #" + p.event + " · L" + p.line;
  }
  function measuredTextGap(tape) {
    const gap = tape.textGap;
    if (tape.timing !== "recorded" || !gap) return null;
    const { start, end } = gap;
    if (!Number.isInteger(start) || !Number.isInteger(end) ||
        start < 0 || end <= start || end >= tape.events.length) return null;
    return { start, end, ms: tape.events[end].at - tape.events[start].at };
  }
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
    const location = timingLocation(tape, zh);
    if (location) lines[1] += " · " + location;
    if (tape.plainSSE) lines.push(zh ? "SSE 纯文本" : "Plain-text SSE");
    const gap = measuredTextGap(tape);
    if (gap) lines.push((zh ? "最长文字停顿" : "Longest text pause") + " · " +
      gap.ms + " ms · #" + (gap.start + 1) + " → #" + (gap.end + 1));
    for (const { code, index } of tape.issues) {
      const line = tape.events[index]?.line;
      if (Number.isSafeInteger(index) && Number.isSafeInteger(line)) {
        lines.push("#" + (index + 1) + " · L" + line + " · " + (codes.includes(code) ? code : "unknown"));
      }
    }
    return lines.join("\n");
  }


  // Build a small independent model for both exports. Copy no source strings,
  // wall-clock timestamps, per-event text sizes, or simulated intervals.
  function issueStats(tape, demo) {
    const count = tape.events.length;
    const timed = tape.timing === "recorded";
    const times = timed ? tape.events.map(event => event.at) : [];
    const first = tape.events.findIndex(event => event.text.length > 0);
    const next = timed && count > 1 ? Math.max(1, tape.gapIndex) : -1;
    const groups = new Map();
    for (const issue of tape.issues) {
      const key = codes.includes(issue.code) ? issue.code : "unknown";
      if (!groups.has(key)) groups.set(key, { count: 0, first: issue.index + 1 });
      groups.get(key).count++;
    }
    return {
      count, first, timed, times, next, groups, demo: Boolean(demo),
      format: tape.format === "jsonl" ? "JSONL" : "SSE", plainSSE: Boolean(tape.plainSSE),
      location: [timingLocation(tape, false), timingLocation(tape, true)],
      partial: tape.timing === "mixed",
      duration: timed ? times.at(-1) : null,
      gap: next >= 0 ? times[next] - times[next - 1] : null,
      textGap: measuredTextGap(tape),
      issues: tape.issues.length
    };
  }

  function issueReport(tape, { demo = false, lang = "en" } = {}) {
    return describeReport(issueStats(tape, demo), lang === "zh");
  }

  // From here on only the numerical summary and a fixed vocabulary exist.
  function describeReport(r, zh) {
    const t = (en, cn) => zh ? cn : en;
    const ms = n => n == null ? "—" : n + " ms";
    const event = i => t("Event ", "事件 ") + (i + 1);
    const pair = r.next < 0 ? "—" : event(r.next - 1) + " → " + (r.next + 1);
    const first = r.first < 0 ? t("No text", "无文本") : event(r.first);
    const timing = r.timed ? (r.demo ? t("Fictional demo", "虚构示例") : t("Recorded timing", "记录时序")) :
      (r.partial ? t("Partial or unordered timestamps", "时间戳不全或倒序") : t("No timestamps", "无时间戳"));
    const source = (r.plainSSE ? t("Plain text", "纯文本") + " · " :
      r.demo && !r.timed ? t("Demo", "示例") + " · " : "") + timing;
    const count = t("Events", "事件数") + " " + r.count + "   ·   " + t("Issues", "异常数") + " " + r.issues;
    const location = r.location[zh ? 1 : 0];
    const note = (location ? location + "  ·  " : "") + (r.timed ?
      t("Time starts at event 1. Any earlier wait is unknown.", "从第 1 个事件起算。此前等待时间未知。") :
      t("Event order only. No measured times are available.", "仅展示事件顺序，无法计算实测时间。"));
    const pause = r.textGap;
    const labels = [t("First text", "首段文本"), t("Longest gap", "最长事件间隔"),
      t("Longest text pause", "最长文字停顿"), t("Total duration", "总时长")];
    const values = [ms(r.times[r.first]), ms(r.gap), ms(pause?.ms), ms(r.duration)];
    const details = [first, pair, pause ? event(pause.start) + " → " + (pause.end + 1) : "—",
      event(0) + (r.count > 1 ? " → " + r.count : "")];
    const lines = [
      t("### Stream Tape · Stream timing", "### Stream Tape · 流式时序"),
      "", "**" + r.format + " · " + source + "**", "", count, "",
      t("| Metric | Time | Event |", "| 指标 | 时间 | 事件 |"), "| --- | ---: | --- |"
    ];
    labels.forEach((label, i) => lines.push("| " + [label, values[i], details[i]].join(" | ") + " |"));
    if (r.next >= 0) lines.push("", t("Event gap window", "事件间隔区间") + " · " +
      ms(r.times[r.next - 1]) + " → " + ms(r.times[r.next]));
    if (pause) lines.push("", t("Text pause window", "文字停顿区间") + " · " +
      ms(r.times[pause.start]) + " → " + ms(r.times[pause.end]));
    if (r.issues) {
      lines.push("", t("| Issue code | Count | First event |", "| 异常代码 | 次数 | 首次出现的事件 |"), "| --- | ---: | ---: |");
      for (const [code, group] of r.groups) {
        lines.push("| " + [code, group.count, group.first].join(" | ") + " |");
      }
    }
    lines.push("", "> " + note, "");
    const markdown = lines.join("\n");
    const draw = canvas => drawTimeline(canvas, r, { t, ms, source, count, note, labels, values, details });
    return { markdown, draw };
  }

  // Equal-height ticks mark event arrivals. Never use the replay graph here.
  // Its waveform includes information about the content of individual chunks.
  function drawTimeline(canvas, r, { t, ms, source, count, note, labels, values, details }) {
    canvas.width = 1600;
    canvas.height = 900;
    const g = canvas.getContext("2d", { alpha: false });
    if (!g) throw new Error("canvas");
    const ink = "#102b25", dark = "#0b201c", paper = "#fffbed";
    const quiet = "#b2c9bf", mint = "#b4f492", orange = "#ff925c";
    const sans = '"Segoe UI", "Microsoft YaHei", sans-serif';
    const mono = 'Consolas, "Liberation Mono", "Microsoft YaHei", monospace';
    function text(value, x, y, size, color, width, align = "left", font = sans) {
      g.font = "bold " + size + "px " + font;
      g.textAlign = align;
      g.textBaseline = "middle";
      g.fillStyle = color;
      g.fillText(value, x, y, width);
    }
    function rect(x, y, w, h, color) {
      g.fillStyle = color;
      g.fillRect(x, y, w, h);
    }
    rect(0, 0, 1600, 900, ink);
    for (const [i, h] of [24, 52, 34, 66, 36].entries()) rect(74 + i * 13, 81 - h / 2, 7, h, mint);
    text("Stream Tape", 157, 82, 48, paper, 373);
    text(r.format + "   /   " + source, 1528, 84, 31, mint, 955, "right");
    rect(72, 145, 1456, 2, "#395a51");
    const blue = "#8edbff";
    const colors = [mint, orange, blue, paper];
    for (let i = 0; i < labels.length; i++) {
      const x = 74 + i * 369;
      text(labels[i], x, 209, 30, quiet, 335);
      text(values[i], x - 3, 301, 69, colors[i], 344, "left", mono);
      text(details[i], x, 379, 28, paper, 336);
    }
    rect(72, 442, 1456, 290, dark);
    const left = 116, span = 1368;
    const pos = i => left + (r.duration ? r.times[i] / r.duration : i / Math.max(1, r.count - 1)) * span;
    const proportional = r.duration > 0;
    const axis = proportional ? t("EVENT ARRIVALS", "事件到达时间") : t("EVENT ORDER", "事件顺序");
    text(axis, left, 491, 26, quiet, 480);
    text(count, left + span, 491, 27, paper, 820, "right");
    const y = 601;
    rect(left, y - 1, span, 2, "#547568");
    for (let i = 0; i < r.count; i++) rect(Math.round(pos(i)) - 3, y - 34, 6, 68, "#739f8f");
    if (r.gap > 0) {
      const a = pos(r.next - 1), b = pos(r.next);
      rect(a, y - 50, b - a, 100, "#ff925c28");
      rect(a, y - 52, b - a, 4, orange);
      for (const edge of [a, b]) rect(edge - 3, y - 52, 6, 102, orange);
      if (b - a >= 165) {
        rect((a + b) / 2 - 77, y - 23, 154, 46, "#332e20");
        text(ms(r.gap), (a + b) / 2, y, 27, orange, 145, "center", mono);
      }
    }
    if (r.textGap?.ms > 0) {
      const a = pos(r.textGap.start), b = pos(r.textGap.end);
      rect(a, y + 53, b - a, 5, blue);
      for (const edge of [a, b]) rect(edge - 3, y + 38, 6, 20, blue);
    }
    if (r.first >= 0) {
      const x = pos(r.first);
      g.beginPath();
      g.arc(x, y, 15, 0, Math.PI * 2);
      g.fillStyle = mint;
      g.fill();
      g.lineWidth = 4;
      g.strokeStyle = dark;
      g.stroke();
    }
    text(proportional ? "0 ms" : "1", left, 685, 28, quiet, 625, "left", mono);
    if (r.count > 1) text(proportional ? ms(r.duration) : String(r.count), left + span, 685, 28, quiet, 625, "right", mono);
    text(note, 74, 810, 31, paper, 1452);
  }

  const api = { parse, inspectAnswer, countAt, MAX_BYTES, MAX_EVENTS, sampleIds, readPosition, publicLink, diagnosis, issueReport, timingLocation };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.StreamTape = api;
})(globalThis);
