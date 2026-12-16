"use strict";

// Optional integration check. Use an existing Playwright installation and Chrome.
const { chromium } = require("playwright");
const { resolve } = require("node:path");
const { pathToFileURL } = require("node:url");
const { readFile } = require("node:fs/promises");
const assert = require("node:assert/strict");

(async function verify() {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const page = await browser.newPage({ locale: "en-US", offline: true, acceptDownloads: true });
    const errors = [];
    const network = [];
    page.setDefaultTimeout(5000);
    page.on("pageerror", err => errors.push(err.message));
    page.on("console", msg => { if (msg.type() === "error") errors.push(msg.text()); });
    page.on("request", req => { if (!req.url().startsWith("file:") && !req.url().startsWith("blob:")) network.push(req.url()); });
    // Keep the machine clipboard untouched. Simulate success and denial.
    await page.addInitScript(() => {
      window.copied = [];
      Object.defineProperty(navigator, "clipboard", { value: {
        async writeText(text) {
          if (window.denyCopy) throw new Error("Copy disabled in test");
          window.copied.push(text);
        }
      } });
    });
    const home = pathToFileURL(process.argv[2] ? resolve(process.argv[2]) : resolve(__dirname, "..", "index.html")).href;
    await page.goto(home + "?lang=zh");
    assert.equal(await page.locator("html").getAttribute("lang"), "zh-CN");
    await page.goto(home + "?lang=zh#sample=orbit&event=20&lang=en");
    assert.equal(await page.locator("html").getAttribute("lang"), "en");
    assert.equal(await page.locator("#count").textContent(), "20 / 43");
    await page.goto(home + "?lang=en#sample=orbit&event=20&lang=zh");
    assert.equal(await page.locator("html").getAttribute("lang"), "zh-CN");
    assert.equal(await page.locator("#count").textContent(), "20 / 38");
    await page.goto(home + "?lang=unknown");
    assert.equal(await page.locator("html").getAttribute("lang"), "en");
    await page.goto(home);
    const copied = () => page.evaluate(() => window.copied.at(-1));
    const text = selector => page.locator(selector).textContent();
    const click = selector => page.locator(selector).click();
    const paste = async source => {
      await click("#import");
      await page.fill("#input", source);
      await click("#load");
    };

    assert.equal(await text("#state span"), "Complete");
    await click("#openIssue");
    assert.match(await page.inputValue("#markdown"), /Fictional demo[\s\S]*820 ms.*19 → 20/);
    await page.keyboard.press("Escape");
    await click("#gap");
    assert.equal(await text("#count"), "20 / 43");
    await click("#prev");
    assert.equal(await text("#count"), "19 / 43");
    await page.keyboard.press("ArrowRight");
    assert.equal(await text("#count"), "20 / 43");
    await click("#reset");
    await click("#toggle");
    await page.waitForFunction(() => document.querySelector("#count").textContent !== "0 / 43");
    await click("#toggle");
    assert.equal(await page.getAttribute("#toggle", "aria-label"), "Play");
    await page.selectOption("#speed", "8");
    await click("#toggle");
    await page.waitForSelector('#toggle[aria-label="Replay from start"]');
    assert.match(await text("#reader"), /the entire Pacific\.$/);
    await page.selectOption("#samples", "cut");
    assert.equal(await text("#state span"), "End missing");
    assert.equal(await text("#first"), "—");
    assert.equal(await text("#mode"), "Simulated demo");
    await click("#findIssue");
    assert.equal(await page.getAttribute("#rawTab", "aria-pressed"), "true");
    assert.match(await text("#reader"), /response\.output_text\.delta/);
    await click("#findIssue");
    assert.match(await text("#notice"), /truncated/);
    await page.selectOption("#samples", "error");
    assert.match(await text("#notice"), /Observation queue full/);
    console.log("Playback, stepping, gap navigation, malformed records and errors passed.");

    await page.goto(home + "#sample=orbit&event=20&lang=zh");
    await page.reload();
    assert.equal(await text("#count"), "20 / 38");
    assert.equal(await text("#textTab"), "还原文本");
    assert.equal(await text(".row[aria-current=true] span:first-child"), "20");
    await page.focus("#copyLink");
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("Enter");
    assert.equal(await copied(), "https://technology1521.github.io/stream-tape/#sample=orbit&event=19&lang=zh");
    await page.goto(home + "#sample=cut&event=10&lang=en");
    await page.waitForFunction(() => document.querySelector("#count").textContent === "10 / 10");
    assert.equal(await text("#state span"), "End missing");
    await click("#copyLink");
    assert.equal(await copied(), "https://technology1521.github.io/stream-tape/#sample=cut&event=10&lang=en");
    await page.goto(home + "#sample=error&event=0");
    await page.waitForFunction(() => document.querySelector("#count").textContent === "0 / 8");
    await click("#copyLink");
    assert.match(await copied(), /#sample=error&event=0&lang=en$/);
    await page.goto(home + "#sample=cut&event=11&lang=zh");
    await page.waitForFunction(() => document.querySelector("#copyNotice").textContent.includes("Invalid"));
    assert.equal(await text("#count"), "0 / 8");
    await page.reload();
    assert.equal(await text("#state span"), "Complete");
    assert.match(await text("#copyNotice"), /Invalid/);
    console.log("Deep links, keyboard copy, language choice and invalid positions passed.");

    const initialAddress = page.url();
    const sensitiveSource = 'data: {"model":"private model","delta":"private words","t_ms":70}\n\n' +
      'event: private event\ndata: {"error":{"message":"private details"}}\n\n';
    await click("#import");
    await page.setInputFiles("#file", {
      name: "private-filename.sse", mimeType: "text/plain", buffer: Buffer.from(sensitiveSource)
    });
    await page.waitForSelector("#editor", { state: "hidden" });
    assert.ok(await page.isHidden("#copyLink"));
    assert.match(await text("#notice"), /private details/);
    assert.match(await text("#reader"), /private words/);
    await click("#copyReport");
    const report = await copied();
    assert.doesNotMatch(report, /private/);
    assert.match(report, /Timing · simulated.*\nEvents · 2\nIssues · 1\n#2 · L3 · error$/);
    assert.equal(page.url(), initialAddress);
    async function saveReport(selector, filename) {
      const pending = page.waitForEvent("download");
      await click(selector);
      const file = await pending;
      assert.equal(file.suggestedFilename(), filename);
      const bytes = await readFile(await file.path());
      await file.delete();
      return bytes;
    }
    await click("#openIssue");
    const redacted = await page.inputValue("#markdown");
    assert.match(redacted, /Partial or unordered timestamps/);
    assert.doesNotMatch(redacted, /private|\d+ ms/);
    await click("#copyMarkdown");
    assert.equal(await copied(), redacted);
    assert.equal((await saveReport("#saveMarkdown", "stream-tape.md")).toString("utf8"), redacted);
    const untimed = await saveReport("#savePng", "stream-tape.png");
    assert.deepEqual([untimed.readUInt32BE(16), untimed.readUInt32BE(20)], [1600, 900]);
    await page.evaluate(() => { window.denyCopy = true; });
    await click("#copyMarkdown");
    await page.waitForFunction(() => document.activeElement.id === "markdown");
    assert.equal(await page.evaluate(() => document.activeElement.selectionEnd), redacted.length);
    await page.keyboard.press("ArrowLeft");
    assert.equal(await text("#count"), "2 / 2");
    await click("#closeIssue");
    await page.focus("#copyReport");
    await page.keyboard.press("Space");
    await page.waitForSelector("#manual[open]");
    assert.equal(await page.inputValue("#copyValue"), report);
    assert.equal(await page.evaluate(() => document.activeElement.selectionEnd), report.length);
    await page.keyboard.press("ArrowLeft");
    assert.equal(await text("#count"), "2 / 2");
    await page.keyboard.press("Escape");
    assert.ok(await page.isHidden("#manual"));
    await page.selectOption("#samples", "orbit");
    await click("#reset");
    await click("#copyLink");
    await page.waitForSelector("#manual[open]");
    assert.equal(await page.inputValue("#copyValue"), "https://technology1521.github.io/stream-tape/#sample=orbit&event=0&lang=en");
    await click("#doneCopy");
    await page.evaluate(() => { window.denyCopy = false; });
    console.log("Private file exclusion, safe report, blocked clipboard fallback and modal keys passed.");

    const first = "🌔<em>sample</em>";
    const second = "\n汉字";
    const source = 'data: ' + JSON.stringify({ delta: first, t_ms: 40 }) + "\n\n" +
      'data: ' + JSON.stringify({ delta: second, t_ms: 140 }) + "\n\n: t_ms=350\ndata: [DONE]\n\n";
    await paste(source);
    assert.equal(await text("#mode"), "Recorded");
    assert.equal(await text("#reader"), first + second);
    assert.equal(await page.locator("#reader em").count(), 0);
    await click("#reset");
    await click("#next");
    assert.equal(await text("#reader"), first);
    await click("#openIssue");
    const fullReport = await page.inputValue("#markdown");
    assert.match(fullReport, /Total duration \| 310 ms/);
    assert.doesNotMatch(fullReport, /🌔|汉字|<em>/);
    const png = await saveReport("#savePng", "stream-tape.png");
    assert.ok(!untimed.equals(png));
    await click("#closeIssue");
    const saved = page.waitForEvent("download");
    await click("#export");
    const download = await saved;
    assert.equal(download.suggestedFilename(), "stream-tape.txt");
    assert.equal(await readFile(await download.path(), "utf8"), first + second);
    await download.delete();
    await click("#lang");
    assert.equal(await text("#textTab"), "还原文本");
    assert.equal(await text("#reader"), first);
    await click("#openIssue");
    assert.match(await page.inputValue("#markdown"), /首段文本 \| 0 ms/);
    await click("#closeIssue");
    await click("#lang");
    await paste('data: {"t_ms":1000,"delta":"short"}\n\ndata: {"t_ms":1100,"delta":"other"}\n\n: t_ms=1310\ndata: [DONE]\n\n');
    await click("#openIssue");
    assert.ok(png.equals(await saveReport("#savePng", "stream-tape.png")));
    await click("#closeIssue");
    console.log("Paste, timestamp detection, literal markup, full UTF-8 download and language switching passed.");

    const quiet = [{ delta: "private-a" }, { type: "metadata" }, { delta: "\n" }, { delta: "" },
      { delta: "private-b" }, { done: true }].map((obj, i) =>
        JSON.stringify({ ...obj, t_ms: 1749999800000 + 250 * i })).join("\n");
    await paste(quiet);
    assert.equal(await text("#gapValue"), "250 ms");
    assert.equal(await text("#textPauseValue"), "1000 ms");
    await click("#pauseStart");
    assert.equal(await text("#count"), "1 / 6");
    assert.equal(await text("#reader"), "private-a");
    await click("#pauseEnd");
    assert.equal(await text("#count"), "5 / 6");
    assert.equal(await text("#reader"), "private-a\nprivate-b");
    await click("#copyReport");
    assert.match(await copied(), /1000 ms · #1 → #5/);
    assert.doesNotMatch(await copied(), /17499998|private/);
    await click("#lang");
    await click("#openIssue");
    assert.match(await page.inputValue("#markdown"), /最长文字停顿 \| 1000 ms \| 事件 1 → 5/);
    assert.doesNotMatch(await page.inputValue("#markdown"), /17499998|private/);
    await click("#closeIssue");
    await click("#lang");
    await paste("data: Blue pier.\n\ndata: [DONE]\n\ndata: Red bridge.\n\ndata: [DONE]\n\n");
    assert.ok(await page.isHidden("#pauseRange"));
    assert.equal(await text("#textPauseValue"), "—");
    assert.equal(await page.inputValue("#segment"), "2");
    assert.equal(await text("#reader"), "Red bridge.");
    assert.equal((await saveReport("#export", "stream-tape-2.txt")).toString(), "Red bridge.");
    await page.selectOption("#segment", "1");
    assert.equal(await text("#reader"), "Blue pier.");
    assert.equal(await text("#count"), "2 / 4");
    await click("#lang");
    assert.equal(await page.inputValue("#segment"), "1");
    assert.equal((await saveReport("#export", "stream-tape-1.txt")).toString(), "Blue pier.");
    await click("#next");
    assert.equal(await page.inputValue("#segment"), "2");
    assert.equal(await text("#reader"), "Red bridge.");
    await click("#lang");
    await page.setViewportSize({ width: 320, height: 850 });
    assert.ok(await page.locator("#segments").evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    await page.setViewportSize({ width: 1280, height: 850 });
    console.log("Text pause endpoints, redacted numbers and separate response downloads passed.");

    const citation = "data: See\n\ndata: [1]\n\ndata: .\n\ndata: [DONE]\n\n";
    const noOverflow = async selectors => {
      for (const selector of selectors) {
        assert.ok(await page.locator(selector).evaluate(el => el.scrollWidth <= el.clientWidth + 1),
          "Overflow at " + page.viewportSize().width + " on " + selector);
      }
    };
    await page.setViewportSize({ width: 320, height: 750 });
    await page.selectOption("#samples", "split");
    assert.equal(await text("#reader"), "AB");
    assert.ok(await page.isHidden("#issues"));
    assert.match(await text("#answerPlace"), /#2 · L3/);
    assert.match(await text("#answerReason"), /reply ID changed/);
    await click("#compareAnswer");
    assert.match(await text("#reader"), /example-1/);
    assert.equal(await text("#count"), "1 / 3");
    await page.locator("#inspectAnswer").focus();
    await page.keyboard.press("Enter");
    assert.equal(await text("#count"), "2 / 3");
    assert.match(await text("#reader"), /example-2/);
    assert.ok(await page.locator("#reader").evaluate(el => el === document.activeElement));
    await click("#copyLink");
    assert.match(await copied(), /#sample=split&event=2&lang=en$/);
    await click("#lang");
    assert.match(await text("#answerReason"), /回复 ID 变了/);
    await noOverflow(["html", "#answerNotice", ".answer-actions"]);
    await click("#lang");
    await paste('data: {"id":"example-private-a","choices":[{"delta":{"content":"secret-a"}}]}\n\n' +
      'data: {"id":"example-private-b","choices":[{"delta":{"content":"secret-b"}}]}\n\ndata: [DONE]\n\n');
    assert.ok(await page.isHidden("#copyLink"));
    assert.doesNotMatch(await text("#answerNotice"), /example-private|secret/);
    await click("#copyReport");
    assert.doesNotMatch(await copied(), /example-private|secret/);
    await noOverflow(["html", "#answerNotice", ".answer-actions"]);
    await paste('data: {"choices":[{"index":0,"delta":{"content":"A"}},{"index":1,"delta":{"content":"B"}}]}\n\ndata: [DONE]\n\n');
    assert.match(await text("#answerReason"), /several candidates/);
    assert.ok(await page.isHidden("#compareAnswer"));
    await page.selectOption("#samples", "orbit");
    assert.ok(await page.isHidden("#answerNotice"));
    console.log("Single-answer warning, comparison, privacy and mobile controls passed.");

    await paste(citation);
    assert.equal(await text("#reader"), "See.");
    assert.match(await text("#notice"), /#02.*L3.*array/);
    await noOverflow(["html", "#issues"]);
    await click("#findIssue");
    assert.equal(await text("#reader"), "data: [1]");
    await click("#tryPlain");
    assert.equal(await text("#reader"), "See[1].");
    assert.ok(await page.isVisible("#plainNotice"));
    assert.ok(await page.isHidden("#issues"));
    assert.equal((await saveReport("#export", "stream-tape.txt")).toString(), "See[1].");
    await click("#lang");
    await noOverflow(["html", "#plainNotice"]);
    await page.selectOption("#samples", "orbit");
    assert.ok(await page.isHidden("#plainNotice"));
    await page.selectOption("#samples", "local");
    assert.equal(await text("#reader"), "See[1].");
    await click("#import");
    assert.ok(!await page.isChecked("#plainSSE"));
    await click("#editCurrent");
    assert.ok(await page.isChecked("#plainSSE"));
    assert.equal(await page.inputValue("#input"), citation);
    await noOverflow(["#editor"]);
    await click("#cancel");
    await click("#useAuto");
    assert.equal(await text("#reader"), "See.");
    await noOverflow(["html", "#issues"]);
    await click("#lang");
    await click("#import");
    await page.check("#plainSSE");
    await page.fill("#input", '{"done":true,"response":"private"}');
    await click("#load");
    assert.match(await text("#problem"), /JSONL/);
    await noOverflow(["#editor"]);
    await page.setInputFiles("#file", {
      name: "plain.sse", mimeType: "text/plain", buffer: Buffer.from(citation)
    });
    await page.waitForSelector("#editor", { state: "hidden" });
    assert.equal(await text("#reader"), "See[1].");
    await click("#import");
    await page.check("#plainSSE");
    await page.fill("#input", "data:  A\ndata: [1]\n\ndata: [DONE]\n\n");
    await page.locator("#input").press("Control+Enter");
    assert.equal(await text("#reader"), " A\n[1]");
    await page.evaluate(body => {
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(new File([body], "new.sse", { type: "text/plain" }));
      document.body.dispatchEvent(new DragEvent("drop", { dataTransfer, bubbles: true, cancelable: true }));
    }, citation);
    await page.waitForSelector("#tryPlain");
    assert.equal(await text("#reader"), "See.");
    const clock = '{"t_ms":100,"delta":"private"}\n\n{"t_ms":90,"delta":"x"}\n{"t_ms":140,"done":true}';
    await paste(clock);
    assert.match(await text("#clockReason"), /went backward · #2 · L3/);
    assert.equal(await text("#first"), "—");
    assert.ok(await page.isHidden("#issues"));
    await noOverflow(["html", "#clockNotice"]);
    await click("#findClock");
    assert.equal(await text("#count"), "2 / 3");
    assert.equal(await text("#reader"), '{"t_ms":90,"delta":"x"}');
    await click("#lang");
    assert.match(await text("#clockReason"), /倒序 · #2 · L3/);
    await noOverflow(["html", "#clockNotice"]);
    await click("#openIssue");
    assert.match(await page.inputValue("#markdown"), /倒序 · #2 · L3/);
    assert.doesNotMatch(await page.inputValue("#markdown"), /private|100|90|140/);
    await click("#closeIssue");
    await click("#lang");
    await paste(clock.replace('"t_ms":90,', ""));
    assert.match(await text("#clockReason"), /Missing timestamp · #2 · L3/);
    await paste(clock.replace("90", "-1"));
    assert.match(await text("#clockReason"), /Invalid timestamp · #2 · L3/);
    await paste(clock.replace("90", "110"));
    assert.ok(await page.isHidden("#clockNotice"));
    assert.equal(await text("#mode"), "Recorded");
    await page.setViewportSize({ width: 1280, height: 850 });
    console.log("SSE mode changes, array recovery, timing location, raw navigation and mobile controls passed.");

    await paste("This is not a stream.");
    assert.match(await text("#problem"), /No SSE data/);
    await page.setInputFiles("#file", {
      name: "record.jsonl", mimeType: "text/plain",
      buffer: Buffer.from('{"delta":"file"}\n{"done":true}')
    });
    await page.waitForSelector("#editor", { state: "hidden" });
    assert.equal(await text("#reader"), "file");
    assert.ok(await page.isHidden("#segments"));
    assert.equal(await text("#mode"), "Simulated");
    assert.ok(await page.isDisabled("#gap"));
    await page.evaluate(() => {
      const dataTransfer = new DataTransfer();
      const body = "data: Z\n\n".repeat(11999) + "data: [DONE]\n\n";
      dataTransfer.items.add(new File([body], "dense.sse", { type: "text/plain" }));
      document.body.dispatchEvent(new DragEvent("drop", { dataTransfer, bubbles: true, cancelable: true }));
    });
    await page.waitForFunction(() => document.querySelector("#count").textContent === "12000 / 12000");
    assert.ok(await page.locator("#list .row").count() < 40);
    assert.equal(await text("#list .row[aria-current=true] span:first-child"), "12000");
    await page.setViewportSize({ width: 320, height: 850 });
    assert.ok(await page.locator("#list .row[aria-current=true] span:first-child")
      .evaluate(el => el.scrollWidth <= el.clientWidth + 1), "Five-digit event number must fit on a phone");
    await page.setViewportSize({ width: 1280, height: 850 });
    const track = await page.locator("#seek").boundingBox();
    await page.mouse.click(track.x + track.width / 2, track.y + 8);
    const position = parseInt(await text("#count"), 10);
    assert.ok(position > 5800 && position < 6200);
    await click(".row[aria-current=true]");
    assert.equal((await text("#reader")).length, position);
    console.log("File selection, drop, 12,000-event virtual list and timeline scrub passed.");

    for (const width of [320, 390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 850 });
      for (const id of ["local", "orbit", "cut", "error"]) {
        await page.selectOption("#samples", id);
        const overflow = await page.evaluate(() => {
          return ["html", ".deck", ".source", ".share-controls", ".transport", ".card-head", ".meter", ".scope"].filter(sel => {
            const el = document.querySelector(sel);
            return el.scrollWidth > el.clientWidth + 1;
          });
        });
        assert.deepEqual(overflow, [], "Layout overflow at " + width + "/" + id + " " + overflow.join(", "));
        if (id === "orbit") {
          await click("#openIssue");
          const fits = await page.locator("#issue").evaluate(el => el.scrollWidth <= el.clientWidth + 1);
          assert.ok(fits, "Report overflow at " + width);
          await click("#closeIssue");
        }
      }
    }
    assert.deepEqual(errors, []);
    assert.deepEqual(network, []);
    console.log("Responsive layouts, local file loading, zero external requests and clean browser console passed.");
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
