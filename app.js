(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const label = key => window.tapeLabels[key][lang === "zh" ? 1 : 0];
  const { sampleIds } = StreamTape;
  const manual = $("manual");
  const issueDialog = $("issue");
  const timeline = $("timeline");
  const markdown = $("markdown");
  const issueStatus = $("issueStatus");
  let noticeTimer;
  let copyAttempt = 0;
  let reportRevision = 0;
  const rowHeight = 38;
  const list = $("list");
  const reader = $("reader");
  const graph = $("graph");
  const editor = $("editor");
  const field = $("input");
  const plainOption = $("plainSSE");
  const seek = $("seek");
  const segmentPicker = $("segment");
  const space = document.createElement("div");
  space.className = "log-space";
  list.append(space);

  const requestedLang = new URLSearchParams(location.search).get("lang");
  let lang = ["zh", "en"].includes(requestedLang) ? requestedLang :
    /^zh/i.test(navigator.language) ? "zh" : "en";
  let id = "orbit";
  let local = null;
  let record;
  let tape;
  let count = 0;
  let ms = 0;
  let playing = false;
  let frame = 0;
  let lastTick = 0;
  let raw = false;
  let issueIndex = 0;
  let cursor;
  let progress;
  let readVersion = 0;
  const rows = new Map();

  const pad = (n, len = 2) => String(n).padStart(len, "0");
  const time = n => pad(Math.floor(n / 60000)) + ":" + pad(Math.floor(n / 1000) % 60) + "." + pad(Math.floor(n % 1000), 3);
  const interval = n => n === null ? "—" : n < 1000 ? n + " ms" :
    n < 60000 ? (n / 1000).toFixed(2) + " s" : (n / 60000).toPrecision(3) + " min";
  const chars = s => {
    let n = 0;
    for (const char of s) n++;
    return n;
  };
  const atEnd = () => count === tape.events.length;
  const current = () => tape.events[count - 1];
  const segmentIndex = () => current()?.segment ?? 0;
  function caption(node, key) {
    node.title = label(key);
    node.setAttribute("aria-label", label(key));
  }
  function setIcon(node, name) {
    node.querySelector("use").setAttribute("href", "#" + name);
  }
  function translate() {
    document.documentElement.lang = lang === "zh" ? "zh-CN" : "en";
    document.title = lang === "zh" ? "Stream Tape · AI 流式回放" : "Stream Tape · AI stream replay";
    for (const el of document.querySelectorAll("[data-word]")) el.textContent = label(el.dataset.word);
    for (const el of document.querySelectorAll("[data-label]")) caption(el, el.dataset.label);
    $("copyReport").title = label("copyHint");
    $("lang").textContent = lang === "zh" ? "EN" : "中文";
    $("lang").lang = lang === "zh" ? "en" : "zh-CN";
    field.placeholder = 'data: {"delta":"Hello"}\n\ndata: [DONE]\n\n';
  }

  function part(type, attributes, parent = graph) {
    const el = document.createElementNS("http://www.w3.org/2000/svg", type);
    for (const [key, value] of Object.entries(attributes)) el.setAttribute(key, value);
    parent.append(el);
    return el;
  }

  function fraction() {
    return tape.duration ? ms / tape.duration : count / tape.events.length;
  }

  function drawGraph() {
    const width = Math.max(1, graph.clientWidth);
    const height = Math.max(1, graph.clientHeight);
    graph.replaceChildren();
    const ticks = Math.min(width < 470 ? 4 : 6, tape.duration || tape.events.length);
    const ruler = $("ruler");
    ruler.replaceChildren();
    for (let i = 0; i <= ticks; i++) {
      const tag = document.createElement("span");
      const value = tape.duration * i / ticks;
      tag.textContent = !tape.duration ? "#" + Math.round(i * tape.events.length / ticks) :
        tape.duration < 1000 ? Math.round(value) + "ms" :
        value < 60000 ? (value / 1000).toFixed(1) + "s" : (value / 60000).toPrecision(2) + "m";
      ruler.append(tag);
      const x = i / ticks * width;
      part("path", { d: "M" + x + " 0V" + height, stroke: "#38534c", "stroke-dasharray": "2 5" });
    }
    for (const y of [1, height / 2, height - 1]) {
      part("path", { d: "M0 " + y + "H" + width, stroke: y === height / 2 ? "#57766c" : "#2e4941" });
    }

    // Bin dense traces in display pixels. Keep the tallest mark per bin.
    const points = new Map();
    let peak = 1;
    for (const [i, event] of tape.events.entries()) {
      const pct = tape.duration ? event.at / tape.duration : (i + 1) / tape.events.length;
      const x = Math.round(pct * width / 4) * 4;
      const size = event.chars;
      peak = Math.max(peak, size);
      const warning = ["error", "invalid", "incomplete"].includes(event.kind);
      const bin = points.get(x);
      if (!bin) points.set(x, { size, warning });
      else {
        bin.warning ||= warning;
        bin.size = Math.max(size, bin.size);
      }
    }
    const thickness = Math.min(10, Math.max(2, width / points.size * .48));
    let normal = "";
    let warning = "";
    for (const [px, point] of points) {
      const x = Math.max(thickness / 2, Math.min(width - thickness / 2, px));
      const h = 5 + (height * .44 - 5) * Math.sqrt(point.size / peak);
      const segment = "M" + x + " " + (height / 2 - h) + "v" + 2 * h;
      if (point.warning) warning += segment;
      else normal += segment;
    }
    part("path", { d: normal, stroke: "#507669", "stroke-width": thickness, "stroke-linecap": "round" });
    const clip = part("clipPath", { id: "played" });
    progress = part("rect", { x: -1, y: 0, height }, clip);
    part("path", { d: normal, stroke: "#b1f58b", "stroke-width": thickness, "clip-path": "url(#played)" });
    part("path", { d: warning, stroke: "#ff815f", "stroke-width": thickness });
    cursor = part("g", {});
    part("path", { d: "M0 1V" + (height - 1), stroke: "#ff6b37", "stroke-width": 2 }, cursor);
    part("path", { d: "M-5 0h10v6l-5 5-5-5Z", stroke: "none", fill: "#ff6b37" }, cursor);
    updateCursor();
  }

  function updateCursor() {
    const x = fraction() * graph.clientWidth;
    cursor.setAttribute("transform", "translate(" + x + ",0)");
    progress.setAttribute("width", Math.max(0, x + 1));
  }

  function renderRows() {
    const lower = Math.max(0, Math.floor(list.scrollTop / rowHeight) - 4);
    const upper = Math.min(tape.events.length, Math.ceil((list.scrollTop + list.clientHeight) / rowHeight) + 4);
    for (const [index, el] of rows) {
      if ((index < lower || index >= upper) && document.activeElement !== el) {
        el.remove();
        rows.delete(index);
      }
    }
    for (let index = lower; index < upper; index++) {
      if (rows.has(index)) continue;
      const event = tape.events[index];
      const el = document.createElement("button");
      el.className = "row " + event.kind + (index === tape.gapIndex ? " longest" : "");
      el.style.top = index * rowHeight + "px";
      el.tabIndex = -1;
      el.title = label("line") + " " + event.line + " · " + time(event.at) + " · " + (event.type || event.kind);
      const summary = (event.text || event.detail || (event.kind === "done" ? "[DONE]" : event.type) || "—")
        .slice(0, 160).replace(/\n/g, "↵").replace(/\t/g, "⇥");
      const fields = [pad(index + 1), label("types")[event.kind], summary, index ? interval(event.gap) : "—"];
      for (const value of fields) {
        const child = document.createElement("span");
        child.textContent = value;
        el.append(child);
      }
      el.addEventListener("click", () => {
        pause();
        jump(index + 1);
      });
      space.append(el);
      rows.set(index, el);
    }
    for (const [index, el] of rows) el.setAttribute("aria-current", String(index + 1 === count));
  }

  function renderReader() {
    reader.classList.toggle("raw", raw);
    $("rawTab").setAttribute("aria-pressed", String(raw));
    $("textTab").setAttribute("aria-pressed", String(!raw));
    const event = current();
    const index = segmentIndex();
    const start = tape.segments[index]?.start || 0;
    const before = tape.events[start - 1];
    if (tape.segments.length > 1 && segmentPicker.selectedIndex !== index)
      segmentPicker.selectedIndex = index;
    const end = event?.end || 0;
    const chunk = event?.text || "";
    $("previous").textContent = raw ? event?.raw || "" : tape.text.slice(before?.end || 0, end - chunk.length);
    $("added").textContent = raw ? "" : chunk;
    $("empty").textContent = !event ? label(raw ? "waitRaw" : "start") :
      !raw && end === (before?.end || 0) ? label("waiting") : "";
    $("sourceInfo").textContent = [tape.format.toUpperCase(), tape.model].filter(Boolean).join("  /  ");
    $("characters").textContent = raw && event ? label("line") + " " + event.line :
      ((event?.total || 0) - (before?.total || 0)).toLocaleString(lang) + " " + label("chars");
    reader.scrollTop = raw ? 0 : reader.scrollHeight;
  }

  function renderButtons() {
    caption($("toggle"), playing ? "pause" : atEnd() ? "replay" : "play");
    setIcon($("toggle"), playing ? "pause" : "play");
    $("prev").disabled = count === 0;
    $("next").disabled = atEnd();
    $("end").disabled = atEnd();
  }
  function updatePosition(newCount, newTime, force = false) {
    ms = Math.min(tape.duration, Math.max(0, newTime));
    const clock = time(ms);
    $("clock").textContent = clock.split(".")[0];
    $("clock").parentElement.classList.toggle("compact", clock.length > 9);
    $("ms").textContent = "." + clock.split(".")[1];
    const changed = force || count !== newCount;
    count = newCount;
    seek.value = fraction();
    seek.setAttribute("aria-valuetext", clock + " · " + count + "/" + tape.events.length);
    updateCursor();
    if (!changed) return;
    $("count").textContent = count + " / " + tape.events.length;
    $("hoverInfo").textContent = count ? "#" + pad(count) + "  ·  +" + current().chars + " " + label("chars") : "";
    const top = Math.max(0, count - 1) * rowHeight;
    if (force || top < list.scrollTop || top + rowHeight > list.scrollTop + list.clientHeight) {
      list.scrollTop = Math.max(0, top - Math.floor(list.clientHeight / rowHeight / 2) * rowHeight);
    }
    renderRows();
    renderReader();
    renderButtons();
  }
  function jump(to, force = false) {
    const n = Math.max(0, Math.min(tape.events.length, to));
    updatePosition(n, tape.events[n - 1]?.at || 0, force);
  }
  function pause() {
    playing = false;
    cancelAnimationFrame(frame);
    if (tape) renderButtons();
  }
  function tick(now) {
    if (!playing) return;
    const nextMs = ms + Math.max(0, now - lastTick) * Number($("speed").value);
    lastTick = now;
    updatePosition(StreamTape.countAt(tape.events, nextMs), nextMs);
    if (atEnd()) pause();
    else frame = requestAnimationFrame(tick);
  }
  function toggle() {
    if (playing) return pause();
    if (atEnd()) jump(0);
    lastTick = performance.now();
    playing = true;
    renderButtons();
    frame = requestAnimationFrame(tick);
  }

  function showAnswerReview() {
    const finding = StreamTape.inspectAnswer(tape);
    // The capture banner already handles framing problems and separate segments.
    const panel = $("answerNotice");
    panel.hidden = !finding || (tape.issues.length > 0 &&
      ["capture", "afterEnd", "blank"].includes(finding.code));
    if (panel.hidden) return;
    const { event, line, evidence } = finding;
    const key = "review_" + finding.code;
    $("answerReason").textContent = label(Object.hasOwn(window.tapeLabels, key) ? key : "review_capture");
    $("answerPlace").textContent = " · #" + event + " · L" + line;
    function inspect(number) {
      pause();
      raw = true;
      jump(number, true);
      reader.focus();
    }
    const earlier = evidence.priorEvent;
    $("compareAnswer").hidden = !(earlier && earlier < event);
    $("compareAnswer").textContent = earlier ? label("earlierReply") + earlier : "";
    $("compareAnswer").onclick = earlier ? () => inspect(earlier) : null;
    $("inspectAnswer").textContent = label("inspectReply") + event;
    $("inspectAnswer").onclick = () => inspect(event);
  }

  function showIssue() {
    const issue = tape.issues[issueIndex];
    $("issues").hidden = !issue;
    if (!issue) return;
    const key = window.tapeLabels[issue.code + "Issue"] ? issue.code + "Issue" : issue.code;
    $("notice").textContent = "#" + pad(issue.index + 1) + "  ·  L" + tape.events[issue.index].line + "  ·  " + label(key) +
      (issue.detail ? "  " + issue.detail.slice(0, 300) : "");
    $("tryPlain").hidden = id !== "local" || tape.format !== "sse" || tape.plainSSE ||
      issue.code !== "ambiguousArray";
    $("issueNumber").textContent = label("goIssue") +
      (tape.issues.length > 1 ? " " + (issueIndex + 1) + "/" + tape.issues.length : "");
  }

  function load(nextId, position, parsed) {
    pause();
    copyAttempt++;
    notice("");
    if (manual.open) manual.close();
    if (issueDialog.open) issueDialog.close();
    id = nextId;
    $("copyLink").hidden = !sampleIds.includes(id);
    $("localOnly").hidden = sampleIds.includes(id);
    record = id === "local" ? local : makeSample(id, lang);
    tape = parsed || StreamTape.parse(record.source, { plainSSE: record.plainSSE });
    showAnswerReview();
    $("plainNotice").hidden = !tape.plainSSE;
    $("clockNotice").hidden = !tape.timingProblem;
    $("clockReason").textContent = StreamTape.timingLocation(tape, lang === "zh");
    let total = 0;
    let segment = 0;
    for (const [i, event] of tape.events.entries()) {
      if (tape.segments[segment + 1]?.start === i) segment++;
      event.segment = segment;
      event.chars = chars(event.text);
      total += event.chars;
      event.total = total;
    }
    const multiple = tape.segments.length > 1;
    $("segments").hidden = !multiple;
    caption($("export"), multiple ? "downloadSegment" : "download");
    segmentPicker.replaceChildren();
    if (multiple) {
      const options = document.createDocumentFragment();
      tape.segments.forEach((_, i) => {
        options.append(new Option(label("segment") + " " + (i + 1) + " / " + tape.segments.length, i + 1));
      });
      segmentPicker.append(options);
    }
    raw = false;
    issueIndex = 0;
    rows.clear();
    space.replaceChildren();
    space.style.height = tape.events.length * rowHeight + "px";
    $("samples").replaceChildren();
    for (const value of sampleIds) {
      $("samples").add(new Option(label("sample") + "  /  " + makeSample(value, lang).title, value));
    }
    if (local) $("samples").add(new Option(local.title || label("pasted"), "local"));
    $("samples").value = id;
    $("sourceLabel").textContent = label(id === "local" ? "custom" : "sample");
    $("tapeName").textContent = record.title || label("pasted");
    $("state").lastElementChild.textContent = label(tape.status);
    $("state").className = tape.status === "complete" ? "" : tape.status === "error" ? "error" : "review";
    setIcon($("state"), tape.status === "complete" ? "tick" : "warn");
    const timed = tape.timing === "recorded";
    $("mode").textContent = label(id === "local" ? tape.timing : timed ? "demoTime" : "demoSim");
    $("mode").classList.toggle("synthetic", !timed);
    const note = timed ? (id === "local" ? "fromFirst" : "demoNote") : tape.timing + "Note";
    $("mode").title = label(note);
    $("scaleLabel").textContent = label("height");
    $("duration").textContent = time(tape.duration);
    $("first").textContent = interval(tape.firstText);
    $("first").parentElement.title = label(timed ? "fromFirst" : "noTime");
    $("gapValue").textContent = interval(timed && tape.events.length > 1 ?
      tape.events[tape.gapIndex]?.gap ?? 0 : null);
    $("gap").disabled = tape.gapIndex < 0;
    $("gap").title = label(timed ? "jumpGap" : "noTime");
    const textGap = tape.textGap;
    $("textPauseValue").textContent = textGap && textGap.ms < 10000 ? textGap.ms + " ms" : interval(textGap?.ms ?? null);
    $("textPause").title = label(!timed ? "noTime" : textGap ? "textPauseHint" : "needText");
    $("pauseRange").hidden = !textGap;
    for (const side of ["start", "end"]) {
      const key = side === "start" ? "pauseStart" : "pauseEnd";
      const button = $(key);
      button.textContent = textGap ? "#" + (textGap[side] + 1) : "";
      button.title = label(key);
      button.setAttribute("aria-label", label(key) + " " + button.textContent);
    }
    $("deltaLabel").textContent = label(timed ? "actualGap" : "simulatedGap");
    $("export").disabled = !tape.text;
    showIssue();
    drawGraph();
    jump(position ?? tape.events.length, true);
  }

  function notice(message) {
    clearTimeout(noticeTimer);
    $("copyNotice").textContent = message;
    if (message) noticeTimer = setTimeout(() => notice(""), 4200);
  }

  function selectCopy() {
    $("copyValue").focus();
    $("copyValue").select();
  }

  async function copy(value, confirmation, inReport = false) {
    const attempt = ++copyAttempt;
    try {
      await navigator.clipboard.writeText(value);
      if (attempt !== copyAttempt) return;
      if (inReport) issueStatus.textContent = confirmation;
      else notice(confirmation);
    } catch {
      if (attempt !== copyAttempt || editor.open) return;
      if (inReport) {
        issueStatus.textContent = label("manualHint");
        markdown.focus();
        markdown.select();
        return;
      }
      notice("");
      $("copyValue").value = value;
      manual.showModal();
      selectCopy();
    }
  }

  function openPosition() {
    if (!location.hash) return false;
    const next = StreamTape.readPosition(location.hash);
    if (!next) return false;
    const locale = next.lang || lang;
    const parsed = StreamTape.parse(makeSample(next.sample, locale).source);
    if (next.event > parsed.events.length) return false;
    lang = locale;
    translate();
    load(next.sample, next.event, parsed);
    return true;
  }

  function openEditor() {
    pause();
    copyAttempt++;
    notice("");
    $("problem").textContent = "";
    plainOption.checked = false;
    field.value = "";
    if (!editor.open) editor.showModal();
    field.focus();
  }
  function problem(key) {
    if (!editor.open) openEditor();
    $("problem").textContent = label(key);
  }
  function importSource(source, title, plainSSE) {
    let parsed;
    try {
      parsed = StreamTape.parse(source, { plainSSE });
    } catch (err) {
      problem(window.tapeLabels[err.message] ? err.message : "fileError");
      return;
    }
    local = { source, title, plainSSE };
    if (editor.open) editor.close();
    field.value = "";
    load("local", undefined, parsed);
  }
  async function importFiles(files) {
    const version = ++readVersion;
    const plainSSE = editor.open && plainOption.checked;
    if (files.length !== 1) return problem("oneFile");
    const file = files[0];
    if (file.size > StreamTape.MAX_BYTES) return problem("tooLarge");
    let text;
    try {
      const buffer = await file.arrayBuffer();
      text = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
    } catch {
      if (readVersion === version) problem("fileError");
      return;
    }
    if (readVersion === version) importSource(text, file.name, plainSSE);
  }

  $("lang").onclick = () => {
    lang = lang === "zh" ? "en" : "zh";
    const target = atEnd() ? undefined : count;
    const showRaw = raw;
    translate();
    load(id, target);
    raw = showRaw;
    renderReader();
  };
  $("samples").onchange = e => load(e.target.value);
  $("copyLink").onclick = () => {
    const link = StreamTape.publicLink(id, count, lang);
    if (link) copy(link, label("copiedLink") + count);
  };
  $("copyReport").onclick = () => copy(StreamTape.diagnosis(tape, id !== "local", lang), label("copiedReport"));
  $("openIssue").onclick = () => {
    pause();
    reportRevision++;
    copyAttempt++;
    notice("");
    const report = StreamTape.issueReport(tape, { demo: id !== "local", lang });
    markdown.value = report.markdown;
    issueStatus.textContent = "";
    timeline.hidden = $("savePng").disabled = false;
    try {
      report.draw(timeline);
    } catch {
      timeline.hidden = $("savePng").disabled = true;
      issueStatus.textContent = label("pngFailed");
    }
    issueDialog.showModal();
    issueDialog.scrollTop = markdown.scrollTop = 0;
  };
  $("closeIssue").onclick = () => issueDialog.close();
  issueDialog.addEventListener("close", () => {
    if (issueDialog.open) return;
    copyAttempt++;
    markdown.value = "";
    timeline.width = 0;
  });
  $("copyMarkdown").onclick = () => copy(markdown.value, label("copiedMarkdown"), true);
  $("saveMarkdown").onclick = () => saveFile(new Blob([markdown.value], { type: "text/markdown;charset=utf-8" }), "stream-tape.md");
  $("savePng").onclick = () => {
    const revision = reportRevision;
    try {
      timeline.toBlob(blob => {
        if (!issueDialog.open || revision !== reportRevision) return;
        if (blob) saveFile(blob, "stream-tape.png");
        else issueStatus.textContent = label("pngFailed");
      }, "image/png");
    } catch {
      issueStatus.textContent = label("pngFailed");
    }
  };
  $("selectValue").onclick = selectCopy;
  $("closeManual").onclick = $("doneCopy").onclick = () => manual.close();
  manual.addEventListener("close", () => { $("copyValue").value = ""; });
  window.addEventListener("hashchange", () => {
    if (!editor.open && location.hash && !openPosition()) notice(label("badLink"));
  });
  $("import").onclick = openEditor;
  $("cancel").onclick = () => editor.close();
  editor.addEventListener("close", () => {
    readVersion++;
    field.value = "";
  });
  $("editCurrent").onclick = () => {
    field.value = record.source;
    plainOption.checked = tape.plainSSE;
    $("problem").textContent = "";
    field.focus();
  };
  $("choose").onclick = () => $("file").click();
  $("file").onchange = e => {
    if (e.target.files.length) importFiles(e.target.files);
    e.target.value = "";
  };
  $("load").onclick = () => importSource(field.value, "", plainOption.checked);
  $("tryPlain").onclick = () => importSource(local.source, local.title, true);
  $("useAuto").onclick = () => importSource(local.source, local.title, false);
  $("findClock").onclick = () => {
    pause();
    raw = true;
    jump(tape.timingProblem.event, true);
    reader.focus();
  };
  field.addEventListener("keydown", e => {
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      $("load").click();
    }
  });
  window.addEventListener("dragover", e => {
    if (!e.dataTransfer.types.includes("Files")) return;
    e.preventDefault();
    $("drop").hidden = editor.open || manual.open || issueDialog.open;
  });
  window.addEventListener("dragleave", e => {
    if (!e.relatedTarget) $("drop").hidden = true;
  });
  window.addEventListener("drop", e => {
    $("drop").hidden = true;
    if (!e.dataTransfer.types.includes("Files")) return;
    e.preventDefault();
    if (!issueDialog.open && !manual.open) importFiles(e.dataTransfer.files);
  });
  $("toggle").onclick = toggle;
  $("speed").onchange = e => { $("rate").textContent = Number(e.target.value) + "×"; };
  $("reset").onclick = () => { pause(); jump(0); };
  $("prev").onclick = () => { pause(); jump(count - 1); };
  $("next").onclick = () => { pause(); jump(count + 1); };
  $("gap").onclick = () => { pause(); jump(tape.gapIndex + 1, true); };
  $("pauseStart").onclick = () => { pause(); jump(tape.textGap.start + 1, true); };
  $("pauseEnd").onclick = () => { pause(); jump(tape.textGap.end + 1, true); };
  $("end").onclick = () => { pause(); jump(tape.events.length); };
  $("findIssue").onclick = () => {
    pause();
    if (raw && count === tape.issues[issueIndex].index + 1)
      issueIndex = (issueIndex + 1) % tape.issues.length;
    raw = true;
    jump(tape.issues[issueIndex].index + 1, true);
    showIssue();
  };
  $("rawTab").onclick = () => { raw = true; renderReader(); };
  $("textTab").onclick = () => { raw = false; renderReader(); };
  segmentPicker.onchange = () => {
    pause();
    raw = false;
    jump(tape.segments[segmentPicker.selectedIndex].end + 1, true);
  };
  $("export").onclick = () => {
    const index = segmentIndex();
    const name = tape.segments.length > 1 ? "stream-tape-" + (index + 1) + ".txt" : "stream-tape.txt";
    saveFile(new Blob([tape.segments[index].text], { type: "text/plain;charset=utf-8" }), name);
  };
  function saveFile(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }
  seek.addEventListener("pointerdown", pause);
  seek.addEventListener("input", () => {
    pause();
    const target = +seek.value;
    if (target <= 0) return jump(0);
    if (!tape.duration) return jump(Math.round(target * tape.events.length));
    const nextMs = target * tape.duration;
    updatePosition(StreamTape.countAt(tape.events, nextMs), nextMs);
  });
  window.addEventListener("keydown", e => {
    if (editor.open || manual.open || issueDialog.open || e.altKey || e.ctrlKey || e.metaKey || e.target.matches("textarea,select")) return;
    if (e.code === "Space" && !e.target.matches("button")) {
      e.preventDefault();
      if (!e.repeat) toggle();
    } else if (["ArrowLeft", "ArrowRight"].includes(e.key)) {
      e.preventDefault();
      pause();
      jump(count + (e.key === "ArrowLeft" ? -1 : 1));
    }
  });
  list.addEventListener("scroll", renderRows);
  if (!openPosition()) {
    translate();
    const compact = window.matchMedia("(max-width: 1040px), (max-height: 830px)").matches;
    load("orbit", lang === "zh" ? compact ? 16 : 19 : compact ? 18 : 23);
    if (location.hash) notice(label("badLink"));
  }
  new ResizeObserver(() => { drawGraph(); renderRows(); }).observe(graph);
  new ResizeObserver(renderRows).observe(list);
})();
