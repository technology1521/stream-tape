/* Fictional records. Timing values are hand-authored for demonstration. */
(function (root) {
  "use strict";
  function sample(id, lang) {
    const zh = lang === "zh";
    const title = zh ? "月球失物招领处" : "Lunar lost & found";
    if (id === "orbit") {
      const text = zh ? [
        "月球上的", "失物招领处", "只在", "地球升起时", "营业。", "\n\n",
        "今天早晨，", "一位", "穿着", "旧宇航服的", "小女孩", "推开门，", "递来", "一只", "空玻璃瓶。", "\n\n",
        "“你丢了什么？”", "我问。", "\n\n", "“星期二", "那天的", "海浪声。”", "她说，", "“我想", "再听一遍。”", "\n\n",
        "我转身，", "在写着", "「地球」", "的架子上", "找了找。", "那儿", "还有", "一整片", "太平洋。"
      ] : [
        "The ", "lost ", "and ", "found ", "on the Moon ", "opens ", "at ", "Earthrise.", "\n\n",
        "This morning, ", "a girl ", "in an ", "old ", "flight suit ", "walked in ", "with an ", "empty jar.", "\n\n",
        "“What ", "did you ", "lose?” ", "I asked.", "\n\n",
        "“The ", "sound ", "of the sea ", "last Tuesday. ", "I’d ", "like ", "to hear it ", "again.”", "\n\n",
        "I checked ", "the shelf ", "marked ", "Earth. ", "We still ", "had ", "the entire ", "Pacific."
      ];
      let time = 0;
      const rows = [];
      function add(gap, delta, finish) {
        time += gap;
        const body = { model: "tape-fiction-1", choices: [{ index: 0, delta, finish_reason: finish }] };
        rows.push(": t_ms=" + time + "\ndata: " + JSON.stringify(body) + "\n\n");
      }
      add(0, { role: "assistant" }, null);
      text.forEach((content, i) => add(i === 0 ? 310 : i === 18 ? 820 :
        i === 32 ? 440 : 72 + (i * 59) % 125, { content }, null));
      add(170, {}, "stop");
      rows.push(": t_ms=" + (time + 32) + "\ndata: [DONE]\n\n");
      return { source: rows.join(""), title };
    }
    if (id === "split") {
      const source = ["A", "B"].map((content, i) => "data: " + JSON.stringify({
        id: "example-" + (i + 1), choices: [{ index: 0, delta: { content } }]
      }) + "\n\n").join("") + "data: [DONE]\n\n";
      return { title: zh ? "两条回复拼在了一起" : "Two replies joined", source };
    }
    if (id === "cut") {
      const text = zh ? ["海拔 ", "4200 米。", "\n", "云层之上，", "我收到", "一段", "来自山谷的", "信号", "……"] :
        ["Altitude ", "4,200 m.", "\n", "Above ", "the clouds, ", "I picked up ", "a signal ", "from ", "the valley"];
      const source = text.map(delta => "event: response.output_text.delta\ndata: " +
        JSON.stringify({ type: "response.output_text.delta", delta }) + "\n\n").join("");
      return { title: zh ? "信号中断" : "Signal cut short", source: source +
        'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"…' };
    }
    const text = zh ? ["保存", "观测结果", "中。", "\n", "已识别 ", "18 ", "颗新星。"] :
      ["Saving ", "observations.", "\n", "Found ", "18 ", "new ", "stars."];
    const lines = text.map((text, i) => JSON.stringify({
      type: "content_block_delta", t_ms: i * 180, delta: { type: "text_delta", text }
    }));
    lines.push(JSON.stringify({
      type: "error", t_ms: 1900, error: { type: "overloaded_error",
        message: zh ? "观测队列已满，请稍后重试。" : "Observation queue full. Try again later." }
    }));
    return { title: zh ? "观测队列已满" : "Observatory overload", source: lines.join("\n") };
  }

  if (typeof module === "object" && module.exports) module.exports = sample;
  else root.makeSample = sample;
})(globalThis);
