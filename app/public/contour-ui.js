(()=>{
  'use strict';
  const $=(selector,root=document)=>root.querySelector(selector);
  const $$=(selector,root=document)=>[...root.querySelectorAll(selector)];
  const areas={
    beats:{label:'BEATS',state:'STACK READY',match:'92%',verb:'LOCK IN',sub:'FIND / STACK'},
    music:{label:'MUSIC',state:'PLAY READY',match:'86%',verb:'PLAY',sub:'PLAY / BUILD'},
    gvng:{label:'GVNG',state:'4 ONLINE',match:'LIVE',verb:'TALK BACK',sub:'CHAT / BOOP'}
  };
  let current='music';
  function click(selector){const node=$(selector);if(node)node.click();return node}
  function activateArea(area){
    if(!areas[area])return;
    current=area;
    if(area==='beats'){
      click('.nav-item[data-view="records"]');
      setTimeout(()=>click('[data-collection-mode="beats"]'),0);
    }else if(area==='music'){
      click('.nav-item[data-view="records"]');
      setTimeout(()=>click('[data-collection-mode="records"]'),0);
    }else{
      click('.nav-item[data-view="octo"]');
    }
    document.body.dataset.octoArea=area;
    $$('.octo-leg').forEach(button=>{
      const active=button.dataset.area===area;
      button.classList.toggle('active',active);
      button.setAttribute('aria-pressed',String(active));
    });
    const state=areas[area];
    const title=$('#contour-screen-label');
    const mode=$('#contour-mode');
    const modeState=$('#contour-state');
    const match=$('#contour-match');
    const verb=$('#contour-verb');
    if(title)title.textContent=state.label;
    if(mode)mode.textContent=state.label;
    if(modeState)modeState.textContent=state.state;
    if(match)match.textContent=state.match;
    if(verb)verb.textContent=state.verb;
  }
  function sessionIsActive(){
    const source=$('#session-workspace-button');
    return Boolean(source&&(source.classList.contains('active-session')||/active/i.test(source.textContent||'')));
  }
  function syncSessionToggle(){
    const toggle=$('#contour-session-toggle');
    if(!toggle)return;
    const active=sessionIsActive();
    toggle.classList.toggle('active',active);
    if(active)toggle.classList.remove('armed');
    toggle.setAttribute('aria-pressed',String(active));
    toggle.setAttribute('aria-label',active?'Flip down to review and end session':'Flip up to start a session');
    const status=$('#contour-session-state');
    if(status)status.textContent=active?'SESSION LIVE':'SESSION IDLE';
  }
  function toggleSession(){
    const toggle=$('#contour-session-toggle');
    if(sessionIsActive()){
      toggle?.classList.remove('armed');
      const end=$('#end-session');
      if(end){click('.nav-item[data-view="records"]');end.click();}
      else click('#session-workspace-button');
    }else{
      toggle?.classList.add('armed');
      click('#session-workspace-button');
    }
    setTimeout(syncSessionToggle,50);
  }
  function init(){
    $$('.octo-leg').forEach(button=>button.addEventListener('click',()=>activateArea(button.dataset.area)));
    $('#contour-session-toggle')?.addEventListener('click',toggleSession);
    const source=$('#session-workspace-button');
    if(source)new MutationObserver(syncSessionToggle).observe(source,{attributes:true,childList:true,subtree:true,characterData:true});
    const octoTitle=$('#octo-view .window-bar span:first-child');
    if(octoTitle)octoTitle.textContent='OCTOGVNG // LIVE CHAT';
    const recordsTitle=$('#records-console .library-toolbar>span:first-child');
    const beatsTitle=$('#beats-console .library-toolbar>span:first-child');
    if(recordsTitle)recordsTitle.textContent='MUSIC // CATALOG';
    if(beatsTitle)beatsTitle.textContent='BEATS // INTAKE';
    const clear=$('#library-clear-filter');
    const takes=$('#session-history-button');
    const refresh=$('#refresh-intake');
    if(clear)clear.textContent='RUN IT BACK';
    if(takes)takes.textContent='TAKES';
    if(refresh)refresh.textContent='RUN IT BACK';
    $$('.start-context-session').forEach(button=>button.textContent='LOCK IN');
    activateArea('music');
    syncSessionToggle();
    setInterval(syncSessionToggle,1200);
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
})();
