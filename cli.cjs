#!/usr/bin/env node
"use strict";

const { createReadStream } = require("node:fs");
const { stat } = require("node:fs/promises");
const { parse, issueReport, inspectAnswer, MAX_BYTES, MAX_EVENTS } = require("./tape.js");

const help = [
  "Stream Tape · Inspect one local SSE or JSONL capture",
  "",
  "  node cli.cjs [--plain-sse] [--json | --text [--segment N | --join] | --markdown [--lang en|zh]] [--] <file | ->",
  "  node cli.cjs [--plain-sse] --single-answer [--json | --text] [--] <file | ->",
  "  node cli.cjs --help",
  "",
  "  <file>     Read a local UTF-8 file. Use -- before a name starting with a dash.",
  "  -          Read stdin. A pipe or input redirection also works without a path.",
  "  --json     Print machine-readable diagnostics without transcript or raw events.",
  "  --plain-sse  Keep SSE data as text, including JSON bodies. Use only for plain streams.",
  "               Recognizes [DONE] and named controls. Only : t_ms= comments set timing.",
  "  --single-answer  Check for one usable answer. On review, exit 1 and withhold --text.",
  "  --text     Write only the recovered transcript to stdout, without an extra newline.",
  "  --segment N  With --text, select one text segment by number (starting at 1).",
  "  --join       With --text, concatenate all segments without a separator.",
  "  --markdown Print a redacted issue report. Choose --lang en (default) or --lang zh.",
  "",
  "Default output is a short summary. Non-recorded timing has no measured values.",
  "Limits: " + MAX_BYTES + " bytes and " + MAX_EVENTS + " events.",
  "Exit codes: 0 complete, 1 capture issues or answer review, 2 usage or input/output error."
].join("\n") + "\n";

const errors = {
  usage: "Expected one source and at most one output mode. Run node cli.cjs --help.",
  localOnly: "Use a local file or pipe its contents into stdin.",
  unreadable: "Cannot read this input. Choose a readable regular file or stdin.",
  encoding: "The capture must be valid UTF-8.",
  tooLarge: "Input exceeds 2 MiB.",
  tooMany: "Input exceeds 12,000 events.",
  empty: "The capture is empty.",
  noData: "No SSE data fields or JSONL events found.",
  plainSseOnly: "--plain-sse requires SSE data fields. Omit this flag for JSONL.",
  segment: "No such text segment. Check segmentCount in --json.",
  failed: "Could not inspect this capture."
};

function options(args) {
  let mode = "summary";
  let path;
  let positional = false;
  let lang;
  let segment;
  let join = false;
  let plainSSE = false;
  let singleAnswer = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (!positional && arg === "--") positional = true;
    else if (!positional && arg === "--plain-sse") {
      if (plainSSE) throw new Error("usage");
      plainSSE = true;
    } else if (!positional && arg === "--single-answer") {
      if (singleAnswer) throw new Error("usage");
      singleAnswer = true;
    } else if (!positional && arg === "--lang") {
      if (lang || !["en", "zh"].includes(args[i + 1])) throw new Error("usage");
      lang = args[++i];
    } else if (!positional && arg === "--segment") {
      if (segment || join || !/^[1-9]\d{0,4}$/.test(args[i + 1])) throw new Error("usage");
      segment = Number(args[++i]);
    } else if (!positional && arg === "--join") {
      if (join || segment) throw new Error("usage");
      join = true;
    } else if (!positional && ["--json", "--text", "--markdown"].includes(arg)) {
      if (mode !== "summary") throw new Error("usage");
      mode = arg.slice(2);
    } else if (!positional && arg !== "-" && arg.startsWith("-")) {
      throw new Error("usage");
    } else {
      if (path !== undefined || !arg) throw new Error("usage");
      path = arg;
    }
  }
  if (path === undefined && (positional || process.stdin.isTTY)) throw new Error("usage");
  if (lang && mode !== "markdown") throw new Error("usage");
  if ((segment || join) && mode !== "text") throw new Error("usage");
  if (singleAnswer && (segment || join || mode === "markdown")) throw new Error("usage");
  return { mode, path: path ?? "-", lang, segment, join, plainSSE, singleAnswer };
}

async function readCapture(path) {
  let input;
  if (path === "-") input = process.stdin;
  else {
    // Only literal local file paths. Do not hand URLs or UNC paths to the OS.
    if (/^(?:[\\/]{2}|[a-z][a-z0-9+.-]+:)/i.test(path)) throw new Error("localOnly");
    const info = await stat(path).catch(() => null);
    if (!info?.isFile()) throw new Error("unreadable");
    if (info.size > MAX_BYTES) throw new Error("tooLarge");
    input = createReadStream(path);
  }
  const chunks = [];
  let size = 0;
  try {
    for await (const chunk of input) {
      size += chunk.length;
      if (size > MAX_BYTES) throw new Error("tooLarge");
      chunks.push(chunk);
    }
  } catch (err) {
    throw new Error(err.message === "tooLarge" ? "tooLarge" : "unreadable");
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks, size));
  } catch {
    throw new Error("encoding");
  }
}

// Project only parser-owned codes and numeric counters. Never copy raw events,
// paths, event names, model identifiers, error detail or transcript into reports.
function diagnostics(tape) {
  const recorded = tape.timing === "recorded";
  const gap = recorded && tape.events.length > 1 ? tape.events[Math.max(1, tape.gapIndex)] : null;
  return {
    schemaVersion: 1,
    format: tape.format,
    ...(tape.plainSSE ? { plainSSE: true } : {}),
    status: tape.status,
    eventCount: tape.events.length,
    segmentCount: tape.segments.length,
    textBytes: Buffer.byteLength(tape.text, "utf8"),
    timing: {
      mode: recorded ? "recorded" : "simulated",
      reason: recorded ? null : tape.timing === "mixed" ? "partial_or_unordered" : "no_timestamps",
      ...(tape.timingProblem ? { firstProblem: tape.timingProblem } : {}),
      durationMs: recorded ? tape.duration : null,
      firstTextMs: recorded ? tape.firstText : null,
      longestGapMs: gap?.gap ?? null,
      longestGapEvent: gap ? Math.max(1, tape.gapIndex) + 1 : null,
      longestTextGapMs: tape.textGap?.ms ?? null,
      longestTextGapStartEvent: tape.textGap ? tape.textGap.start + 1 : null,
      longestTextGapEndEvent: tape.textGap ? tape.textGap.end + 1 : null
    },
    issueCount: tape.issues.length,
    issues: tape.issues.map(({ code, index }) => ({ code, event: index + 1, line: tape.events[index].line }))
  };
}

function arrayHint(issues) {
  const item = issues.find(issue => issue.code === "ambiguousArray");
  if (!item) return "";
  return "Skipped an SSE array at #" + item.event + " L" + item.line +
    ". If all data is plain text, retry with --plain-sse (includes JSON bodies).\n";
}

function answerMessage(problem) {
  const reason = {
    choices: "Multiple candidates in one event. Select a single candidate at the source.",
    choiceIndex: "The candidate index is not zero. Check which candidate supplied the text.",
    replyId: "The reply ID changed. Separate the replies before scoring.",
    outputItem: "The output item changed. Check the boundary before combining the text.",
    role: "Text came from a role other than assistant. Check who supplied it.",
    part: "A non-text block contributed text. Review the block type.",
    toolFinish: "The model requested a tool. Check for a final assistant reply.",
    afterFinish: "More text arrived after a stop signal.",
    afterEnd: "More events arrived after the end marker.",
    snapshot: "The final text differs from the streamed text.",
    snapshotOnly: "The final text has no corresponding deltas.",
    repeatedPrefix: "The last response repeats the prefix. Check whether this is a full snapshot.",
    blank: "No nonblank text was recovered.",
    capture: "Review capture issues before scoring."
  };
  const earlier = problem.evidence?.priorEvent;
  return "Review   #" + problem.event + "  L" + problem.line +
    (earlier ? "  (compare #" + earlier + ")" : "") + "  " +
    (reason[problem.code] || "Review this capture before scoring.") + "\n";
}

function summary(report) {
  const t = report.timing;
  const lines = [
    "Stream Tape  |  " + report.format.toUpperCase() + (report.plainSSE ? " (plain text)" : "") + "  |  " + report.status,
    "Events   " + report.eventCount + "  ·  " + report.textBytes + " recovered UTF-8 bytes" +
      "  ·  " + report.segmentCount + " text segment" + (report.segmentCount === 1 ? "" : "s")
  ];
  if (t.mode === "recorded") {
    const ms = value => value === null ? "n/a" : value + " ms";
    lines.push("Timing   recorded from first event  ·  " + ms(t.durationMs) + " total",
      "         first text " + ms(t.firstTextMs) + "  ·  longest gap " + ms(t.longestGapMs) +
      (t.longestGapEvent ? " before #" + t.longestGapEvent : ""),
      "         longest text pause " + ms(t.longestTextGapMs) +
      (t.longestTextGapStartEvent ? "  #" + t.longestTextGapStartEvent + " → #" + t.longestTextGapEndEvent : ""));
  } else {
    const reason = t.reason === "no_timestamps" ? "no timestamps" : "partial or unordered timestamps";
    lines.push("Timing   simulated (" + reason + ")  ·  no measured timings");
    if (t.firstProblem) {
      const p = t.firstProblem;
      lines.push("         #" + p.event + "  L" + p.line + "  " + p.code + " timestamp");
    }
  }
  lines.push("Issues   " + report.issueCount);
  for (const item of report.issues.slice(0, 10)) {
    lines.push("         #" + item.event + "  L" + item.line + "  " + item.code);
  }
  if (report.issueCount > 10) lines.push("         See --json for all " + report.issueCount + " issues.");
  if (report.singleAnswer) {
    lines.push(report.singleAnswer.finding ? answerMessage(report.singleAnswer.finding).trimEnd() :
      "Answer   No warning found in the recorded fields.");
  }
  return lines.join("\n") + "\n" + arrayHint(report.issues);
}

async function main(args) {
  if (args.length === 1 && (args[0] === "--help" || args[0] === "-h")) {
    process.stdout.write(help);
    return;
  }
  let mode;
  try {
    const config = options(args);
    mode = config.mode;
    const tape = parse(await readCapture(config.path), { plainSSE: config.plainSSE });
    let finding = config.singleAnswer ? inspectAnswer(tape) : null;
    // The inspector tolerates repeated empty terminators. The CLI still
    // requires a clean recording, with a location for every withheld answer.
    if (config.singleAnswer && !finding && tape.issues.length) {
      const { index, code } = tape.issues[0];
      finding = { code: "capture", event: index + 1, line: tape.events[index].line, evidence: { parserCode: code } };
    }
    process.exitCode = tape.issues.length || finding ? 1 : 0;
    if (mode === "markdown") {
      process.stdout.write(issueReport(tape, { lang: config.lang }).markdown);
      return;
    }
    if (mode === "text") {
      if (config.segment && config.segment > tape.segments.length) throw new Error("segment");
      const hint = arrayHint(diagnostics(tape).issues);
      if (hint) process.stderr.write(hint);
      if (config.singleAnswer && process.exitCode) {
        process.stderr.write((finding ? answerMessage(finding) : "Capture has issues.\n") +
          "No text written. Check --single-answer --json for details.\n");
        return;
      }
      if (tape.segments.length > 1 && !config.segment && !config.join) {
        process.stderr.write("Found " + tape.segments.length + " text segments. No text written. " +
          "Use --text --segment N (1–" + tape.segments.length + ") or --text --join to concatenate them.\n");
        process.exitCode = 1;
        return;
      }
      process.stdout.write(config.segment ? tape.segments[config.segment - 1].text : tape.text);
      if (tape.issues.length) process.stderr.write("Capture has issues. Check --json before using recovered text.\n");
      return;
    }
    const report = diagnostics(tape);
    if (config.singleAnswer) report.singleAnswer = { review: process.exitCode === 1, finding };
    process.stdout.write(mode === "json" ? JSON.stringify(report) + "\n" : summary(report));
  } catch (err) {
    process.exitCode = 2;
    const code = Object.hasOwn(errors, err.message) ? err.message : "failed";
    const message = errors[code];
    const jsonError = mode === "json" || (!mode && args.includes("--json"));
    process.stderr.write(jsonError ? JSON.stringify({ schemaVersion: 1, error: code }) + "\n" :
      "Stream Tape  |  " + message + "\n");
  }
}

for (const pipe of [process.stdout, process.stderr]) {
  pipe.on("error", () => { process.exitCode = 2; });
}
main(process.argv.slice(2));
