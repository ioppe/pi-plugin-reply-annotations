/** Exercise the plugin against the stock editor paint/read/mark functions in isolated Chromium. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createRequire } = require("node:module");
const root = path.resolve(process.argv[2] || path.join(__dirname, "../.."));
const deps = createRequire(path.join(process.env.REPLY_TEST_DEPS || root, "package.json"));

async function run() {
  const profile = fs.mkdtempSync(path.join(process.env.PI_SCRATCH_DIR || os.tmpdir(), "reply-caret-browser-"));
  let browser;
  try {
    const bundle = await deps("esbuild").build({ stdin: {contents: "export * from './renderer/index.mjs'",resolveDir:root},
      globalName:"Replies",platform:"browser",format:"iife",bundle:true,write:false,
      alias:{react:deps.resolve("react"),"react-dom/client":deps.resolve("react-dom/client")},define:{"process.env.NODE_ENV":'"production"'} });
    browser = await deps("puppeteer-core").launch({headless:true,userDataDir:profile,executablePath:process.env.CHROME_BIN,
      args:["--disable-sync","--disable-extensions","--disable-background-networking","--no-first-run"]});
    const page = await browser.newPage();
    page.setDefaultTimeout(4500);
    const errors=[];page.on('pageerror',e=>errors.push(String(e)));
    await page.setRequestInterception(true); page.on('request',r=>/^https?:/.test(r.url())?r.abort():r.continue());
    await page.setViewport({width:980,height:740});
    const hostRoot = path.resolve(process.env.REPLY_TEST_DEPS, "../..");
    const chipSheet = fs.readFileSync(process.env.REPLY_TEST_COMPOSER_CSS || path.join(hostRoot,"apps/desktop/src/styles/composer.css"),"utf8");
    await page.setContent(`<!doctype html><meta charset="utf-8"><style>${chipSheet}
      :root{--ds-accent:#ddd;--ds-tile-deep:#333;--ds-text-primary:#eee;--ds-text-muted:#bbb;--text-xs-plus:13px;--leading-compact:1.2;--radius-md:10px;--radius-full:999px}
      :root[data-theme="light"]{--ds-accent:#343434;--ds-tile-deep:#f2f2f2;--ds-text-primary:#111;--ds-text-muted:#555}
      button{font-family:inherit}
      *{box-sizing:border-box}body{background:#181818;color:#eee;font:16px/24px system-ui;margin:26px}
      #thread{height:300px;overflow:auto;border:1px solid #555}.message-row{padding:18px 24px}p{margin:12px 0 24px}
      .composer-input{min-height:130px;padding:12px;white-space:pre-wrap;border:1px solid #777;margin-top:22px}
      </style><div id="thread" class="chat-transcript"><article class="message-row assistant assistant-turn" data-row-role="assistant"><div class="message-bubble assistant-turn-fragment" data-message-id="source-a"><div class="prose-chat">
      <p>第一处 <span id="one">同一段原文</span>。</p><p>第二处 <span id="two">同一段原文</span>。</p><p>开头新增 <span id="three">第三段原文</span>。</p>
      </div></div></article><div style="height:650px"></div></div>
      <form class="composer" data-composer-dock><div class="composer-input-wrap"><div class="composer-input" contenteditable="true" role="textbox"></div></div></form><div id="plugin-layer"></div>`);
    const composer = path.join(hostRoot,"apps/desktop/src/features/chat/composer");
    const exports = [[composer+"/editor.ts",["readEditorValue","setEditorCaret","paintEditorValue"]],
      [composer+"/plugins/draft-bridge.ts",["ComposerDraftBridge"]],
      [hostRoot+"/packages/shared/src/composer-trigger.ts",["serializeComposerFileReferences"]]];
    const host = await deps('esbuild').build({stdin:{contents:exports.map(([file,names])=>
      `export {${names.join(',')}} from ${JSON.stringify(file)}`).join("\n"),resolveDir:hostRoot},bundle:true,write:false,
      format:'iife',globalName:'Host',platform:'browser',alias:{'@pi-desktop/shared':hostRoot+'/packages/shared/src/composer-trigger.ts',
        '@pi-desktop/plugin-sdk':hostRoot+'/packages/plugin-sdk/src/renderer-composer.ts'},
      plugins:[{name:'erase-type-only-reexport',setup(b){b.onLoad({filter:/\/composer\/editor\.ts$/},({path:file})=>({
        contents:fs.readFileSync(file,'utf8').replace('export { type ComposerFileReference } from "./model";',''),loader:'ts',resolveDir:path.dirname(file),
      }))}}]});
    await page.addScriptTag({content:host.outputFiles[0].text});
    await page.addScriptTag({content:bundle.outputFiles[0].text});
    await page.evaluate(()=>{
      const id='ioppe.reply-annotations', ed=document.querySelector('.composer-input');
      const bridge = new Host.ComposerDraftBridge();
      let state={sessionId:'fixture',draftKey:'fixture',text:'1.后缀一\n2.独立\n3.后文😀',references:[]};
      const snap = () => bridge.readDraft(id);
      const handle = {read:()=>state, focused:()=>document.activeElement===ed, selection:()=>({start:0,end:0}),
        write(text,references){state={...state,text,references};requestAnimationFrame(()=>{paint();bridge.publish(handle)})}};
      const notify=()=>bridge.publish(handle);
      const remove=token=>{state={...state,text:Host.readEditorValue(ed).replace(token,''),references:state.references.filter(r=>r.token!==token)};paint();notify()};
      const paint=()=>Host.paintEditorValue(ed,state.text,new Map(state.references.map(r=>[r.token,r])),()=> 'Remove',remove,()=>{},()=>{},()=>{});
      ed.addEventListener('input',()=>{state.text=Host.readEditorValue(ed);notify()});
      window.fixture={snap,caret(i){ed.focus();Host.setEditorCaret(ed,i)},clear(){state={...state,text:'',references:[]};paint();notify()},
        text(){return Host.readEditorValue(ed)}, wire(){return Host.serializeComposerFileReferences(state.text,state.references)}};
      paint();bridge.register(handle);Replies.onLoad({plugin:{id},ui:{injectStyle(css){const node=document.createElement('style');node.textContent=css;document.head.append(node)},openLayer(){return{element:document.getElementById('plugin-layer')}}},
        composer:{subscribeDraft(fn){return bridge.subscribe(id,fn)}},
        async dispatch(action,payload){if(action==='composer.readDraft')return snap();
          if(action!=='composer.replaceDraft')throw Error('unexpected action');
          return bridge.replaceDraft(id,payload,true);}
      });
    });
    const mark=n=>`[data-reply-source-mark="引用 ${n}"]`;
    async function openSource(n) {
      const selector = mark(n);
      await page.waitForSelector(selector,{visible:true});
      const hits = await page.$eval(selector, el => {
        const b = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2));
      });
      assert.ok(hits, `Source button ${n} must be hit-testable at its painted position`);
      await page.click(selector);
      await page.waitForSelector('[data-reply-field]', {visible:true});
    }

    const snapshot=()=>page.evaluate(()=>fixture.snap());
    const frames=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    const setCaret=async at=>{await page.evaluate(i=>fixture.caret(i),at);await frames()};
    async function choose(selector) {
      const ends=await page.$eval(selector,el=>{const n=el.firstChild; const pick=i=>{const r=document.createRange();r.setStart(n,i);r.collapse(true);const b=r.getBoundingClientRect();return{x:b.x,y:b.top+b.height/2}};return [pick(0),pick(n.length)]});
      await page.mouse.move(ends[0].x+.3,ends[0].y);await page.mouse.down();await page.mouse.move(ends[1].x+.2,ends[1].y,{steps:10});await page.mouse.up();
      await page.waitForSelector('[data-reply-pick]',{visible:true});await page.click('[data-reply-pick]');await page.waitForSelector('[data-reply-dialog]',{visible:true});
    }
    async function answer(value){await page.$eval('[data-reply-field]', n => {n.focus();n.select()});await page.keyboard.type(value)}
    async function save(){await page.click('[data-reply-insert]');await page.waitForSelector('[data-reply-dialog]',{hidden:true});await frames()}
    async function checkEditor(){await page.waitForFunction(()=>document.activeElement?.matches('.composer-input'))}
    function expectLabels(s,n){assert.deepEqual(s.marks.map(m=>m.label),Array.from({length:n},(_,i)=>`引用 ${i+1}`))}
    const M='\uFFFC';
    await setCaret(2);await choose('#one');await answer('A');await save();await checkEditor();
    let s=await snapshot();expectLabels(s,1);assert.equal(s.text,`1.${M}\n后缀一\n2.独立\n3.后文😀`);
    await page.waitForSelector(mark(1),{visible:true});
    const appearance = await page.evaluate(() => {
      const source = document.querySelector('[data-reply-source-mark="引用 1"]');
      const draft = document.querySelector('.composer-input .composer-chip[data-plugin-mark]');
      function sample(chip) {
        const style = getComputedStyle(chip);
        const svg = chip.querySelector('.composer-chip-icon svg');
        const label = chip.querySelector('.composer-chip-name');
        return { label: label?.textContent ?? chip.textContent, path: svg?.querySelector('path')?.getAttribute('d'),
          iconSize: svg ? [svg.getBoundingClientRect().width, svg.getBoundingClientRect().height] : [],
          iconColor: svg ? getComputedStyle(svg).color : null,
          surface: ['height','backgroundColor','color','borderRadius','borderTopWidth','boxShadow','fontFamily','fontSize','fontWeight',
            'lineHeight','columnGap','paddingLeft','paddingRight'].map(key => style[key]) };
      }
      const themes = ['dark','light'].map(theme => {
        document.documentElement.dataset.theme = theme;
        return {theme, source: sample(source), draft: sample(draft)};
      });
      document.documentElement.dataset.theme = 'dark';
      return themes;
    });
    for (const pair of appearance) {
      assert.equal(pair.source.label,'引用 1', `source label in ${pair.theme}`);
      assert.ok(pair.draft.path, 'the reference includes the host puzzle icon');
      assert.deepEqual(pair.source,pair.draft, `source and composer chip appearance in ${pair.theme}`);
    }
    assert.notEqual(appearance[0].source.surface[1], appearance[1].source.surface[1]);
    console.log('PASS source and composer chip label, puzzle icon and computed surface in light and dark themes');
    await page.keyboard.sendCharacter('续');s=await snapshot();assert.equal(s.text,`1.${M}\n续后缀一\n2.独立\n3.后文😀`);
    await setCaret(s.text.indexOf('3.')+2);await choose('#two');await answer('B');await save();s=await snapshot();expectLabels(s,2);
    assert.equal(s.text,`1.${M}\n续后缀一\n2.独立\n3.${M}\n后文😀`);await page.waitForSelector(mark(2),{visible:true});
    await openSource(2);assert.equal(await page.$eval('[data-reply-field]',n=>n.value),'B');await answer('B-edited');await save();
    let updated=await snapshot();assert.equal(updated.text,s.text);assert.deepEqual(updated.marks.map(m=>m.send),['> 同一段原文\n\nA\n','> 同一段原文\n\nB-edited\n']);
    console.log('PASS first chip at the caret, continued Chinese typing, second after 3., duplicate passages edit independently');
    await setCaret(0);await choose('#three');await answer('C');await save();s=await snapshot();expectLabels(s,3);assert.equal(s.text,`${M}\n1.${M}\n续后缀一\n2.独立\n3.${M}\n后文😀`);
    await page.waitForSelector(mark(3),{visible:true});
    const centers=await page.evaluate(()=>[2,3,1].map(i=>document.querySelector(`[data-reply-source-mark="引用 ${i}"]`).getBoundingClientRect().y));
    assert.ok(centers[0]<centers[1]&&centers[1]<centers[2], 'renumbered markers are beside their original passages');
    await openSource(2);assert.equal(await page.$eval('[data-reply-field]',n=>n.value),'A');await page.click('.ra-close');
    const editorChip=await page.$$('.composer-input .composer-chip');await editorChip[2].click();await page.click('[data-reply-edit]');await answer('B-final');await save();
    await openSource(3);assert.equal(await page.$eval('[data-reply-field]',n=>n.value),'B-final');await page.click('.ra-close');
    assert.equal(await page.$eval('#two',n=>n.textContent),'同一段原文');
    await page.evaluate(()=>{
      const row = document.querySelector('.message-row');
      row.replaceWith(row.cloneNode(true));
    });
    await frames();
    await openSource(3);assert.equal(await page.$eval('[data-reply-field]',n=>n.value),'B-final');await page.click('.ra-close');

    assert.equal(await page.evaluate(()=>fixture.wire()).then(w=>w.includes('B-final')),true);
    await page.evaluate(()=>{document.getElementById('thread').scrollTop=500});await page.waitForFunction(()=>![...document.querySelectorAll('[data-reply-source-mark]')].some(n=>n.getClientRects().length));
    await page.evaluate(()=>{document.getElementById('thread').scrollTop=0});await page.waitForSelector(mark(3),{visible:true});
    if(process.env.REPLY_TEST_SCREENSHOT)await page.screenshot({path:process.env.REPLY_TEST_SCREENSHOT});
    const controls=await page.$$('.composer-input .composer-chip-remove');await controls[1].click();await frames();await page.waitForFunction(()=>document.querySelectorAll('[data-reply-source-mark]').length===2);
    await page.evaluate(()=>fixture.clear());await page.waitForFunction(()=>document.querySelectorAll('[data-reply-source-mark]').length===0);
    console.log('PASS insertion before earlier quotes, matching renumbered source markers, bidirectional edit, scroll, chip deletion and draft clearing');
    await choose('#one');await answer('stale');
    await page.evaluate(()=>{
      const editor=document.querySelector('.composer-input');
      editor.textContent='新草稿';editor.dispatchEvent(new InputEvent('input',{bubbles:true,data:'新草稿'}));
    });
    await page.click('[data-reply-insert]');await page.waitForSelector('[role="alert"]');
    assert.equal((await snapshot()).text,'新草稿');assert.equal((await snapshot()).marks.length,0);
    await page.click('.ra-close');await page.waitForSelector('[data-reply-dialog]',{hidden:true});
    console.log('PASS stale dialog leaves the new draft intact');
    assert.deepEqual(errors,[]);
  } finally { if(browser)await browser.close(); fs.rmSync(profile,{recursive:true,force:true}) }
}
run().catch(e=>{console.error(e);process.exitCode=1});
