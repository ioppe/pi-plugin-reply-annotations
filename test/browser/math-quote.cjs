/** Run with the development Chromium, puppeteer-core, React and esbuild toolchain. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createRequire } = require("node:module");
const { pathToFileURL } = require("node:url");
const root = path.resolve(process.argv[2] || path.join(__dirname, "../.."));
const deps = createRequire(path.join(process.env.REPLY_TEST_DEPS || root, "package.json"));
const load = name => deps(name);

async function run() {
  const katex = (await import(pathToFileURL(path.join(root, "renderer/vendor/katex.mjs")))).default;
  const formulas = ["O_i", "5,4,2,1", "r_i=2", String.raw`Q=\max(5,4)+\max(2,1)=7`];
  const prose = ["举个例子，假设 A、B、C、D 的 ", " 依次为 ", "，即 ", "。可选预算为 ", "。"];
  const paragraph = formulas.map((formula, i) => prose[i] + katex.renderToString(formula)).join("") + prose.at(-1);
  const source = formulas.map((formula, i) => `${prose[i]}\\(${formula}\\)`).join("") + prose.at(-1);
  const display = String.raw`\frac{Q}{2}`;
  const styles = fs.readFileSync(process.env.REPLY_TEST_KATEX_CSS || deps.resolve("katex/dist/katex.min.css"), "utf8");
  const bundle = await load("esbuild").build({
    stdin: { contents: `import {onLoad} from './renderer/index.mjs';window.mountQuotePlugin=onLoad;`, resolveDir: root },
    format: "iife", platform: "browser", bundle: true, write: false,
    alias: { react: deps.resolve("react"), "react-dom/client": deps.resolve("react-dom/client") },
    define: { "process.env.NODE_ENV": '"production"' }, logLevel: "silent",
  });
  const profile = fs.mkdtempSync(path.join(process.env.PI_SCRATCH_DIR || os.tmpdir(), "reply-math-chrome-"));
  let browser;
  try {
    browser = await load("puppeteer-core").launch({ executablePath: process.env.CHROME_BIN,
      headless: true, userDataDir: profile, args: ["--disable-extensions", "--disable-sync", "--disable-background-networking", "--no-first-run"] });
    const page = await browser.newPage();
    page.setDefaultTimeout(4000);
    const errors = [];
    page.on("pageerror", e => errors.push(String(e)));
    await page.setRequestInterception(true);
    page.on("request", r => /^https?:/.test(r.url()) ? r.abort() : r.continue());
    await page.setViewport({ width: 1000, height: 720, deviceScaleFactor: 1 });
    await page.setContent(`<!doctype html><meta charset="utf-8"><style>${styles}\nbody{background:#141414;color:#eee;font:16px/1.6 system-ui,sans-serif;margin:32px}\n*{box-sizing:border-box}.ra-pick{z-index:10}</style>
      <article class="message-row" data-message-id="fixture"><p id="prose">${paragraph}</p><div id="block">${katex.renderToString(display,{displayMode:true})}</div><p id="ordinary">普通正文，带有 $5 的价格。</p><div id="mixed"><p>首段 ${katex.renderToString('x_i')}。</p>
      <p>次段<span hidden>内部文字</span><br>换行</p></div><table><tbody><tr id="cells"><td>任务</td><td>${katex.renderToString('O_i')}</td><td>5</td></tr></tbody></table></article>
      <div id="chips"></div><div id="layer"></div>`);
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    await page.evaluate(() => {
      const id = "ioppe.reply-annotations";
      let state = { generation: 1, text: "", marks: [] }, listener;
      window.writes = [];
      window.mountQuotePlugin({ plugin: { id }, ui: {
        injectStyle(css) { const el = document.createElement("style"); el.textContent=css; document.head.append(el); },
        openLayer() { return {element: document.getElementById("layer")}; },
      }, composer: { subscribeDraft(fn) { listener=fn; listener(state); return () => {}; } },
      async dispatch(action, value) {
        if (action === "composer.readDraft") return state;
        if (action !== "composer.replaceDraft" || state.generation !== value.expectedGeneration) throw Error("unexpected draft write");
        window.writes.push(value);
        state = { generation: state.generation+1, text: value.text,
          marks: value.marks.map((m,i) => ({...m,id:`m${i}`,kind:"plugin",pluginId:id})) };
        const holder = document.querySelector("#chips"); holder.replaceChildren();
        for (const m of state.marks) { const chip=document.createElement("button"); chip.className="composer-chip"; chip.setAttribute("aria-label", `${m.label} — ${id}`); chip.textContent=m.label; holder.append(chip); }
        listener(state); return {ok:true,generation:state.generation};
      }});
    });
    async function open(selector, inside = false) {
      await page.evaluate((selector, inside) => {
        const el = document.querySelector(selector); const range = document.createRange();
        range.selectNodeContents(el);
        if (inside) {const walker = document.createTreeWalker(el,NodeFilter.SHOW_TEXT); const text=walker.nextNode(); range.setStart(text,0); range.setEnd(text,1);}
        const selection = getSelection(); selection.removeAllRanges(); selection.addRange(range);
        document.dispatchEvent(new Event("selectionchange"));
      }, selector, inside);
      await page.waitForSelector("[data-reply-pick]", {visible:true}); await page.click("[data-reply-pick]");
      await page.waitForSelector("[data-reply-dialog]", {visible:true});
    }
    async function readSource() {
      await page.click("[data-reply-quote-toggle]");
      return page.$eval("[data-reply-quote-input]", n => n.value);
    }
    const close = async () => { await page.click('[data-reply-dialog] .ra-close'); await page.waitForSelector('[data-reply-dialog]', {hidden:true}); };
    await open("#prose");
    const preview = "[data-reply-quote-preview]";
    await page.waitForSelector(`${preview} math msub`, {visible:true});
    assert.deepEqual(await page.$$eval(`${preview} math annotation`, ns=>ns.map(n=>n.textContent)), formulas);
    const onOneLine=await page.$eval(`${preview} math`, n=>n.getBoundingClientRect().height>5 && n.getBoundingClientRect().height<65);
    assert.ok(onOneLine, 'inline subscript has normal displayed height');
    if(process.env.REPLY_TEST_SCREENSHOT) await (await page.$('.ra-dialog')).screenshot({path:process.env.REPLY_TEST_SCREENSHOT});
    assert.equal(await readSource(), source);
    const newFormula = String.raw`\frac{Q}{3}`;
    await page.$eval('[data-reply-quote-input]', (el,txt) => { const set=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set; set.call(el,txt); el.dispatchEvent(new Event('input',{bubbles:true})); },source.replace('O_i',newFormula));
    await page.click('[data-reply-quote-toggle]'); await page.waitForSelector(`${preview} mfrac`, {visible:true});
    await page.type('[data-reply-field]', 'QA'); await page.click('[data-reply-insert]');
    await page.waitForSelector('[data-reply-dialog]', {hidden:true});
    assert.equal(await page.evaluate(()=>writes.at(-1).marks[0].send), "> "+source.replace('O_i',newFormula)+"\n\nQA\n");
    await page.click('.composer-chip'); await page.waitForSelector('[data-reply-peek] mfrac',{visible:true});
    await page.click('[data-reply-edit]'); await page.waitForSelector(`${preview} mfrac`,{visible:true});
    assert.equal(await readSource(),source.replace('O_i',newFormula)); await close();
    console.log('PASS real selection → four inline formulas → editable TeX → fraction preview → exact draft payload → reopen');
    await open('#prose .katex-html .mord.mathnormal', true); await page.waitForSelector(`${preview} msub`,{visible:true});
    assert.equal(await readSource(), String.raw`\(O_i\)`); await close();
    await open('#block'); await page.waitForSelector(`${preview} mfrac`,{visible:true});
    assert.equal((await readSource()).trim(),`\\[${display}\\]`); await close();
    await open('#mixed'); await page.waitForSelector(`${preview} msub`,{visible:true});
    assert.equal(await readSource(),"首段 \\(x_i\\)。\n\n次段\n换行"); await close();
    await open('#cells'); await page.waitForSelector(`${preview} msub`,{visible:true});
    assert.equal(await readSource(),"任务\t\\(O_i\\)\t5"); await close();
    await open('#ordinary');assert.equal(await page.$eval('[data-reply-quote-input]',n=>n.value),'普通正文，带有 $5 的价格。');
    await close();assert.deepEqual(errors,[]);console.log('PASS partial formula, display fraction, ordinary editable text and private-browser console');
  } finally { if(browser) await browser.close(); fs.rmSync(profile,{recursive:true,force:true}); }
}
run().catch(e => { console.error(e); process.exitCode=1; });
