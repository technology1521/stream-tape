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
    await page.goto(pathToFileURL(resolve(__dirname, "..", "index.html")).href);
    const text = selector => page.locator(selector).textContent();
    const click = selector => page.locator(selector).click();
    const paste = async source => {
      await click("#import");
      await page.fill("#input", source);
      await click("#load");
    };

    assert.equal(await text("#state span"), "Complete");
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
    const saved = page.waitForEvent("download");
    await click("#export");
    const download = await saved;
    assert.equal(download.suggestedFilename(), "stream-tape.txt");
    assert.equal(await readFile(await download.path(), "utf8"), first + second);
    await download.delete();
    await click("#lang");
    assert.equal(await text("#textTab"), "还原文本");
    assert.equal(await text("#reader"), first);
    await click("#lang");
    console.log("Paste, timestamp detection, literal markup, full UTF-8 download and language switching passed.");

    await paste("This is not a stream.");
    assert.match(await text("#problem"), /No SSE data/);
    await page.setInputFiles("#file", {
      name: "record.jsonl", mimeType: "text/plain",
      buffer: Buffer.from('{"delta":"file"}\n{"done":true}')
    });
    await page.waitForSelector("#editor", { state: "hidden" });
    assert.equal(await text("#reader"), "file");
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
          return ["html", ".deck", ".source", ".transport", ".card-head", ".meter", ".scope"].filter(sel => {
            const el = document.querySelector(sel);
            return el.scrollWidth > el.clientWidth + 1;
          });
        });
        assert.deepEqual(overflow, [], "Layout overflow at " + width + "/" + id + " " + overflow.join(", "));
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
