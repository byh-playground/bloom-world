const { chromium } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const NAME = process.env.SHOWCASE_GAME;
const GAMES = new Set(['squish-born','yarn-mayhem','meow-tumble','bloom-digmori','bloom-sketch-town','budmori-io','rally-frontier']);
if (!GAMES.has(NAME)) throw new Error('Invalid showcase game ' + NAME);
const PAGES='https://byh-playground.github.io/';
const URL_ROOT = PAGES + NAME + '/';
const DIR=path.resolve(process.env.SHOWCASE_ARTIFACTS || 'showcase-artifacts');
async function screenshot(page,viewport) {
  fs.mkdirSync(DIR,{recursive:true});
  try {await page.screenshot({path:path.join(DIR,NAME+'-'+viewport.width+'.png'),timeout:10000});}
  catch(error){console.log('SCREENSHOT_UNAVAILABLE',NAME,error.message.slice(0,200));}
}

// Rally's public manifest has no #/showcase. Its battle preview lives inside
// the Community hall. Open, close and resume the actual embedded game there.
async function rally(page,viewport){
 const response=await page.goto(PAGES+'bloom-community/?debug=1',{waitUntil:'domcontentloaded',timeout:90000});
 assert.equal(response.status(),200);
 const view=()=>page.evaluate(()=>JSON.parse(document.documentElement.dataset.renderStats));
 const room=key=>page.waitForFunction(key=>{
    const data=document.documentElement.dataset;
    const state=JSON.parse(data.renderStats||'{}');
    return data.scene==='village' && state.room===key && state.tick>0;
 },key,{timeout:100000});
 await room(null);
 const building=(await view()).buildings.find(b=>b.id==='rally');
 assert.ok(building,'Rally building is registered');
 const {x,y}=building.screen;
 assert.ok(x>=0&&x<=viewport.width&&y>=0&&y<=viewport.height,'Rally must be reachable');
 await page.mouse.click(x,y);
 await room('rally');
 const game=page.locator('#game');
 const standby=()=>page.locator('#game[hidden][data-bridge=standby] iframe').waitFor({state:'attached',timeout:90000});
 await standby();
 const clickPad=async id=>{
   const pad=(await view()).pads.find(p=>p.id===id);
   assert.ok(pad,'Missing hall pad '+id);
   await page.mouse.click(pad.screen.x,pad.screen.y);
   await page.locator('#game[data-action='+id+'][data-bridge=ready] iframe').waitFor({timeout:90000});
 };
 for(const action of ['open','resume']){
   await clickPad('showcase');
   const shell=game.frameLocator('iframe');
   const frame=shell.locator('[data-community-showcase] iframe[data-live]');
   await frame.waitFor({timeout:65000});
   const demo=await (await frame.elementHandle()).contentFrame();
   assert.equal(new URL(demo.url()).pathname,'/rally-frontier/');
   assert.equal(new URL(demo.url()).searchParams.get('showcaseDemo'),'1');
   await demo.waitForFunction(()=>document.documentElement.dataset.battlePreview==='playing'&&
       !document.documentElement.dataset.showcasePaused&&
       document.querySelector('#titleBattle canvas')?.width>0,{},{timeout:65000});
   assert.ok(await shell.locator('[data-community-showcase] h2').innerText());
   assert.ok(await shell.locator('[data-community-showcase] li').count()>0);
   const close=page.locator('#panelClose');
   for(const node of [frame,close]){
     const box=await node.boundingBox();
     assert.ok(box&&box.width>0&&box.height>0&&box.x>=-1&&box.y>=-1&&box.x+box.width<=viewport.width+1&&box.y+box.height<=viewport.height+1,'Visible preview and accessible controls');
   }
   if(action==='open')await screenshot(page,viewport);
   await close.click();
   await standby();
   await demo.waitForFunction(()=>document.documentElement.dataset.showcasePaused==='1');
   assert.equal((await view()).room,'rally');
 }
 // The current direct-play control is the AI pad. Verify a real match instead of a stale lobby class.
 await clickPad('ai');
 const match=game.frameLocator('iframe');
 await match.locator('#gameScreen').waitFor();
 await match.locator('#matchMenuBtnGame').click();
 page.once('dialog',dialog=>dialog.accept());
 await match.locator('#matchMenuSurrenderBtn').click();
 await match.locator('#resultTitle').waitFor();
 assert.equal((await match.locator('#resultTitle').innerText()).trim(),'패배');
 await match.locator('#resultTitleBtn').click();
 await room('rally');
 await standby();
 console.log('RALLY_PASS',viewport.width,'battle preview, pause, resume, AI match, return');
}
const probe = async page => page.evaluate(()=>{
  const overlay=document.getElementById('bloom-showcase'), frame=overlay?.querySelector('iframe'),win=frame?.contentWindow,doc=win?.document;
  let game={};
  try{
    if(win?.BloomHatchery?.inspect)game=win.BloomHatchery.inspect().simulation;
    else if(win?.__YARN_MAYHEM?.snapshot)game=win.__YARN_MAYHEM.snapshot();
    else game={bodyView:doc?.getElementById('app')?.dataset?.view,startHidden:doc?.getElementById('startScreen')?.hidden,
      menuHidden:doc?.getElementById('menu')?.hidden,lobbyHidden:doc?.getElementById('lobby')?.classList.contains('hidden'),
      field:doc?.querySelector('#field,#world,#gl,#game')?.getBoundingClientRect().width};
  }catch(error){game={error:String(error)};}
  return {title:doc?.title,hostCaption:overlay?.querySelector('[data-copy]')?.textContent,
    hostSubtitle:overlay?.querySelector('[data-sub]')?.textContent,hostTime:overlay?.querySelector('[data-time]')?.textContent,
    hostIframe:frame?.src,childError:doc?.getElementById('error')?.textContent?.slice(0,420),
    loading:doc?.getElementById('boot')?.textContent?.slice(0,150),game};
});
async function main(){
 const browser=await chromium.launch({headless:true,executablePath:process.env.SHOWCASE_CHROME||undefined,args:['--enable-webgl','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 try{
  for(const viewport of (NAME==='bloom-digmori'?[{width:1280,height:800}]:[{width:1280,height:800},{width:844,height:390}])){
   const page=await browser.newPage({viewport,locale:'ko-KR',serviceWorkers:'block'});
   page.setDefaultTimeout(20000);
   const errors=[];
   page.on('pageerror',error=>{errors.push(error.message);console.log('PAGEERROR',error.stack||error.message);});
   page.on('console',msg=>{if(['error','warning'].includes(msg.type()))console.log('BROWSER',msg.type(),msg.text().slice(0,220));});
   page.on('requestfailed',req=>console.log('NETWORK',req.url().slice(0,145),req.failure()?.errorText));
   let DIAGNOSTIC_TIMER=null;
   try{
    if(NAME==='rally-frontier'){
      await rally(page,viewport);
      assert.deepEqual(errors,[],'No browser page errors');
      console.log('SHOWCASE_PASS',NAME,viewport.width);
      continue;
    }
    const result=await page.goto(URL_ROOT+'#/showcase',{waitUntil:'domcontentloaded',timeout:90000});
    assert.equal(result.status(),200);
    await page.locator('meta[name=bloom-gamekit-release][content="1"]').waitFor({state:'attached'});
    await page.locator('#bloom-showcase:not([hidden])').waitFor({state:'visible',timeout:30000});
    await page.locator('#bloom-showcase iframe').waitFor({state:'attached',timeout:30000});
    if(NAME==='bloom-digmori'){
      const diagnose=()=>page.evaluate(()=>{
        const parent=document.querySelector('#bloom-showcase');
        const child=parent?.querySelector('iframe')?.contentDocument;
        return {
          caption:parent?.querySelector('[data-copy]')?.textContent,
          subtitle:parent?.querySelector('[data-sub]')?.textContent,
          player:parent?.querySelector('[data-time]')?.textContent,
          childReadyState:child?.readyState,
          status:child?.querySelector('#load-status')?.textContent,
          title:child?.querySelector('#load-title')?.textContent,
          retryVisible:child?.querySelector('#load-retry')?.hidden===false,
          gameReady:!!child?.defaultView?.Bloom?.app,
          diagnostics:child?.defaultView?.BloomDiagnostics?.snapshot?.counts,
        };
      }).then(state=>console.log('DIGMORI_BOOT_PROBE',JSON.stringify(state))).catch(e=>console.log('DIGMORI_PROBE_ERROR',String(e)));
      DIAGNOSTIC_TIMER=setInterval(diagnose,20000);
    }
    await page.waitForFunction(() => {
      const caption=document.querySelector('#bloom-showcase [data-copy]')?.textContent;
      return !!caption && caption!=='실제 플레이 소개' && caption!=='소개를 실행하지 못했습니다';
    }, null, {timeout:255000,polling:500});
    await page.waitForFunction((gameName) => {
      const iframe=document.querySelector('#bloom-showcase iframe');
      const win=iframe?.contentWindow,doc=win?.document;
      if (!win || !doc) return false;
      if (gameName==='squish-born') return win.BloomHatchery?.inspect?.().simulation?.state==='running';
      if (gameName==='yarn-mayhem') return win.__YARN_MAYHEM?.snapshot?.().phase==='PLAYING';
      if (gameName==='meow-tumble') return doc.querySelector('#app')?.dataset?.view==='play';
      if (gameName==='budmori-io') return doc.querySelector('#startScreen')?.hidden===true;
      if (gameName==='bloom-digmori') return doc.querySelector('#loading')?.hidden===true;
      if (gameName==='bloom-sketch-town') return win.BloomSketchShowcase?.ready()===true && !!doc.getElementById('field');
      throw Error('Missing game assertion: '+gameName);
    }, NAME, {timeout:90000,polling:500});
    await page.waitForFunction(()=>document.querySelector('#bloom-showcase [data-time]')?.textContent?.match(/^\s*[1-9]\d*\s*\//),null,{timeout:30000});
    const state=await probe(page);
    const layout=await page.evaluate(()=>{
      const host=document.querySelector('#bloom-showcase');
      const rect=selector=>{
        const r=host.querySelector(selector).getBoundingClientRect();
        return {left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height};
      };
      return {
        stage:rect('.bloom-showcase-stage'),
        frame:rect('iframe'),
        heading:rect('[data-copy]'),
        close:rect('[data-action=close]'),
        play:rect('[data-action=play]'),
        replay:rect('[data-action=replay]'),
        stageBorder:getComputedStyle(host.querySelector('.bloom-showcase-stage')).borderTopWidth,
      };
    });
    for(const selector of ['stage','frame']){
      const box=layout[selector];
      assert.ok(Math.abs(box.left)<1 && Math.abs(box.top)<1,selector+' starts at viewport origin');
      assert.ok(box.width>=viewport.width-1 && box.height>=viewport.height-1,selector+' fills viewport');
    }
    assert.equal(layout.stageBorder,'0px','Gameplay must not sit inside an inset preview card');
    for(const selector of ['close','play','replay']){
      const box=layout[selector];
      assert.ok(box.left>=0 && box.right<=viewport.width+1,selector+' remains horizontally accessible');
      assert.ok(box.top>=0 && box.bottom<=viewport.height+1,selector+' remains vertically accessible');
    }
    console.log('GAME_SHOWCASE_STATE',NAME,JSON.stringify(viewport),JSON.stringify(state).slice(0,1500));
    assert.ok(state.hostCaption && !['실제 플레이 소개','소개를 실행하지 못했습니다'].includes(state.hostCaption),'A real chapter must play');
    assert.ok(!state.hostSubtitle?.includes('시간이 초과'),'Demo must load');
    assert.ok(!state.game?.error,'Game inspect must not throw');
    if(NAME==='squish-born')assert.equal(state.game.state,'running','Hatch intro starts an actual run');
    if(NAME==='yarn-mayhem')assert.equal(state.game.phase,'PLAYING','Yarn intro starts solo play');
    if(NAME==='meow-tumble')assert.equal(state.game.bodyView,'play','Cat intro starts game');
    if(NAME==='budmori-io')assert.equal(state.game.startHidden,true,'Farm intro starts garden');
    if(NAME==='bloom-digmori')assert.equal(state.game.menuHidden,true,'Digmori intro starts world');
    await screenshot(page,viewport);
    await page.locator('#bloom-showcase [data-action=close]').click({timeout:12000});
    assert.equal(await page.locator('#bloom-showcase').isHidden(),true);
    assert.equal(new URL(page.url()).hash,'','Closing cleans route');
    assert.deepEqual(errors,[],'No browser page errors');
    console.log('SHOWCASE_PASS',NAME,viewport.width);
   }finally{if(DIAGNOSTIC_TIMER)clearInterval(DIAGNOSTIC_TIMER);await page.close();}
  }
 }finally{await browser.close();}
}
main().catch(error=>{console.error('SHOWCASE_FAIL',NAME,error.stack||error);process.exitCode=1;});
