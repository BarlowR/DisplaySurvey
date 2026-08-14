/* =====================================================================
   ring-core.js — shared logic for the ring traffic display

   Loaded by ring-display-viewer.html and the trial page via <script src>,
   and require()-able from Node (build-scenarios.js, generate-fixture.js).

   Everything here is closed-form in t and side-effect free. Painting
   helpers (buildRing/paintRing/paintPlan) touch the DOM/canvas only
   when called, so requiring this file from Node is safe.

   MODE "cpa" — the source deck's encoding:
     WHITE  LED, steady    = where the traffic is right now
     COLOUR LED, flashing  = bearing to the Closest Point of Approach
     Colour = how close it gets. Flash rate = how soon.

   MODE "range" — no CPA maths at all:
     ONE colour LED, steady, at the traffic's current bearing.
     Colour = how far away it is right now. Nothing else is computed.
   ===================================================================== */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RingCore = factory();
}(typeof self !== 'undefined' ? self : this, function () {
'use strict';

const CONFIG = {
  ledCount:          36,   // 10° per LED
  /* cpa mode */
  slowFlashHz:      1.0,
  fastFlashHz:      4.0,
  fastFlashUnderMin: 1.0,  // fast flash inside this time-to-CPA
  redUnderNmi:       2.0,  // red when CPA distance is under this
  amberUnderNmi:     5.0,  // amber between red threshold and this
  divergingProxNmi:  5.0,  // cyan advisory only while a diverging target is this close
  alertHorizonMin:  10.0,  // nothing lights beyond this time-to-CPA
  /* range mode — pure distance bands, present range only */
  rangeRedNmi:       1.0,  // red   inside this
  rangeAmberNmi:     3.0,  // amber out to this
  rangeCyanNmi:      6.0   // cyan  out to this, dark beyond
};
const C = {white:'#FFFFFF', cyan:'#22E6E4', amber:'#EAEA1F', red:'#FF2A22', violet:'#A24BEE', off:'#1B252B'};

/* ---------- vectors: nmi, kt, hours ---------- */
const V=(x,y)=>({x,y});
const add=(a,b)=>V(a.x+b.x,a.y+b.y), sub=(a,b)=>V(a.x-b.x,a.y-b.y), mul=(a,k)=>V(a.x*k,a.y*k);
const dot=(a,b)=>a.x*b.x+a.y*b.y, len=a=>Math.hypot(a.x,a.y);
const hdgToVec=(d,s)=>V(Math.sin(d*Math.PI/180)*s, Math.cos(d*Math.PI/180)*s);
const wrap360=d=>((d%360)+360)%360;

function cpa(oP,oV,iP,iV){
  const R=sub(iP,oP), U=sub(iV,oV), u2=dot(U,U);
  if(u2<1e-9) return {t:Infinity,d:len(R),diverging:false};
  const t=-dot(R,U)/u2;
  if(t<=0) return {t,d:len(R),diverging:true};
  return {t,d:len(add(R,mul(U,t))),diverging:false};
}

function cpaState(own,intr){
  const R=sub(intr.p,own.p), range=len(R);
  const k=cpa(own.p,own.v,intr.p,intr.v);
  const nowB=wrap360(Math.atan2(R.x,R.y)*180/Math.PI - own.hdg);

  let color=null, flash='off', cpaB=null, showNow=false;
  if(k.diverging){
    if(range<=CONFIG.divergingProxNmi){ color=C.cyan; flash='solid'; cpaB=nowB; }
  }else if(k.t*60<=CONFIG.alertHorizonMin){
    if(k.d<CONFIG.redUnderNmi)        color=C.red;
    else if(k.d<CONFIG.amberUnderNmi)  color=C.amber;
    if(color){
      flash=(k.t*60<CONFIG.fastFlashUnderMin)?'fast':'slow';
      const oc=add(own.p,mul(own.v,k.t)), ic=add(intr.p,mul(intr.v,k.t)), Rc=sub(ic,oc);
      cpaB=wrap360(Math.atan2(Rc.x,Rc.y)*180/Math.PI - own.hdg);
      showNow=true;
    }
  }
  return {mode:'cpa',color,flash,nowB,cpaB,showNow,range,
          tCpaMin:k.diverging?null:k.t*60, dCpa:k.d, diverging:k.diverging};
}

/* No prediction. One LED, steady, at the current bearing, coloured by present range. */
function rangeState(own,intr){
  const R=sub(intr.p,own.p), range=len(R);
  const nowB=wrap360(Math.atan2(R.x,R.y)*180/Math.PI - own.hdg);
  let color=null;
  if(range<CONFIG.rangeRedNmi)        color=C.red;
  else if(range<CONFIG.rangeAmberNmi) color=C.amber;
  else if(range<CONFIG.rangeCyanNmi)  color=C.cyan;
  return {mode:'range', color, flash:color?'solid':'off',
          nowB, cpaB:color?nowB:null, showNow:false, range,
          tCpaMin:null, dCpa:range, diverging:false};
}

const displayState=(own,intr,mode)=> mode==='range' ? rangeState(own,intr) : cpaState(own,intr);

/* ---------- intruder kinematics ---------- */
/* One leg of constant-rate turn. dt in hours, turn in deg/min. */
function stepLeg(p,hdg,spd,turn,dt){
  if(!turn) return add(p, mul(hdgToVec(hdg,spd), dt));
  const wr=turn*60*Math.PI/180, h=hdg*Math.PI/180;      // rad/hour
  return V(p.x+(spd/wr)*(Math.cos(h)-Math.cos(h+wr*dt)),
           p.y+(spd/wr)*(Math.sin(h+wr*dt)-Math.sin(h)));
}
/* Intruder position and heading at elapsed time t (hours).
   legs: [{turn: deg/min, dur: min}, ...]. The last leg runs forever. */
function intrAt(i,t){
  let p=i.p, hdg=i.hdg, rem=t;
  for(let k=0;k<i.legs.length;k++){
    const L=i.legs[k], turn=L.turn||0;
    const span=(k===i.legs.length-1 || L.dur==null) ? Infinity : L.dur/60;
    const dt=Math.min(rem,span);
    p=stepLeg(p,hdg,i.spd,turn,dt); hdg+=turn*dt*60; rem-=dt;
    if(rem<=1e-12) break;
  }
  return {p, hdg:wrap360(hdg)};
}

/* ---------- scenario JSON: validate, inflate, mirror ----------
   Schema (see scenarios/*.json):
   { id, title, description?, tags?, agency?, duration_min, plan_scale_nmi,
     ownship: {speed_kt, heading_deg},
     intruders: [{ label?, position_nmi:{x,y}, heading_deg, speed_kt,
                   legs?: [{turn_deg_per_min, dur_min?}, ...] }] }
   A scenario with a typo'd key must fail loudly, not fly straight. */
function fail(id,msg){ throw new Error('scenario '+(id||'?')+': '+msg); }
function checkKeys(id,obj,allowed,where){
  for(const k of Object.keys(obj))
    if(!allowed.includes(k)) fail(id,'unknown key "'+k+'" in '+where);
}
function num(id,v,name){
  if(typeof v!=='number' || !isFinite(v)) fail(id,name+' must be a finite number, got '+JSON.stringify(v));
  return v;
}

function validateScenario(s){
  if(!s || typeof s!=='object') fail(null,'not an object');
  const id=s.id;
  if(typeof id!=='string' || !id) fail(null,'missing string "id"');
  checkKeys(id,s,['id','title','description','tags','agency',
                  'duration_min','plan_scale_nmi','ownship','intruders'],'scenario');
  if(typeof s.title!=='string' || !s.title) fail(id,'missing string "title"');
  if(num(id,s.duration_min,'duration_min')<=0) fail(id,'duration_min must be > 0');
  if(num(id,s.plan_scale_nmi,'plan_scale_nmi')<=0) fail(id,'plan_scale_nmi must be > 0');
  if(!s.ownship || typeof s.ownship!=='object') fail(id,'missing "ownship"');
  checkKeys(id,s.ownship,['speed_kt','heading_deg'],'ownship');
  num(id,s.ownship.speed_kt,'ownship.speed_kt');
  num(id,s.ownship.heading_deg,'ownship.heading_deg');
  if(!Array.isArray(s.intruders) || !s.intruders.length) fail(id,'"intruders" must be a non-empty array');
  s.intruders.forEach((i,k)=>{
    const w='intruders['+k+']';
    checkKeys(id,i,['label','position_nmi','heading_deg','speed_kt','legs'],w);
    if(!i.position_nmi || typeof i.position_nmi!=='object') fail(id,w+' missing "position_nmi"');
    checkKeys(id,i.position_nmi,['x','y'],w+'.position_nmi');
    num(id,i.position_nmi.x,w+'.position_nmi.x');
    num(id,i.position_nmi.y,w+'.position_nmi.y');
    num(id,i.heading_deg,w+'.heading_deg');
    num(id,i.speed_kt,w+'.speed_kt');
    if(i.legs!=null){
      if(!Array.isArray(i.legs) || !i.legs.length) fail(id,w+'.legs must be a non-empty array');
      i.legs.forEach((L,j)=>{
        const lw=w+'.legs['+j+']';
        checkKeys(id,L,['turn_deg_per_min','dur_min'],lw);
        num(id,L.turn_deg_per_min,lw+'.turn_deg_per_min');
        if(L.dur_min!=null && num(id,L.dur_min,lw+'.dur_min')<0) fail(id,lw+'.dur_min must be >= 0');
      });
    }
  });
  return s;
}

/* JSON schema -> the internal shape everything else runs on.
   Ownship starts at the origin; each scenario carries its own speed. */
function inflate(s){
  validateScenario(s);
  const own={p:V(0,0), hdg:s.ownship.heading_deg, spd:s.ownship.speed_kt};
  own.v=hdgToVec(own.hdg,own.spd);
  return {
    id:s.id, title:s.title, description:s.description||'',
    tags:s.tags||[], agency:s.agency||'normal',
    dur:s.duration_min, scale:s.plan_scale_nmi, own,
    intrs:s.intruders.map(i=>({
      label:i.label||'traffic',
      p:V(i.position_nmi.x,i.position_nmi.y),
      hdg:i.heading_deg, spd:i.speed_kt,
      legs:(i.legs||[{turn_deg_per_min:0}]).map(L=>{
        const g={turn:L.turn_deg_per_min||0};
        if(L.dur_min!=null) g.dur=L.dur_min;
        return g;
      })
    }))
  };
}

/* Left/right mirror of an inflated scenario: negate x, negate headings and
   turn rates. Doubles the trial pool and controls for handedness. */
function mirrorInflated(sc){
  return {
    ...sc, mirrored:true,
    own:{...sc.own, p:V(-sc.own.p.x,sc.own.p.y),
         hdg:wrap360(-sc.own.hdg), v:hdgToVec(wrap360(-sc.own.hdg),sc.own.spd)},
    intrs:sc.intrs.map(i=>({
      ...i, p:V(-i.p.x,i.p.y), hdg:wrap360(-i.hdg),
      legs:i.legs.map(L=>{
        const g={turn:-L.turn};
        if(L.dur!=null) g.dur=L.dur;
        return g;
      })
    }))
  };
}

/* ---------- trial simulation ----------
   Once the pilot steers, ownship's path depends on input history and is
   no longer closed-form. A run is a fixed-step integration through an
   input timeline: events = [{step, input}] with input -1 (left),
   0 (neutral) or +1 (right), applied before integrating that step.
   Replay, scrubbing and scoring all re-integrate from t=0 — a run is
   deterministic and fully described by (scenario, turn rate, events).
   Intruders stay closed-form via intrAt(). */
const TRIAL = {
  stepSec:  1/20,   // integration step, simulated seconds
  deltaNmi: 0.1,    // |Δ| under this counts as "no meaningful change"
  closeNmi: 0.5     // flag any pass inside this regardless of Δ
};

/* Integrate ownship through an input timeline. Returns the full track:
   track[n] = {p, hdg} at t = n·stepSec, n = 0..nSteps. */
function integrate(sc, rateDegSec, events){
  const STEP=TRIAL.stepSec;
  const nSteps=Math.round(sc.dur*60/STEP);
  let p={...sc.own.p}, hdg=sc.own.hdg;
  const track=[{p:{...p},hdg}];
  let cmd=0, ei=0;
  for(let n=0;n<nSteps;n++){
    while(ei<events.length && events[ei].step<=n){ cmd=events[ei].input; ei++; }
    hdg=wrap360(hdg+cmd*rateDegSec*STEP);
    p=add(p,mul(hdgToVec(hdg,sc.own.spd),STEP/3600));
    track.push({p:{...p},hdg});
  }
  return track;
}

/* Ownship + per-target display states at step n of a track. */
function statesAt(sc,mode,track,n){
  const t=n*TRIAL.stepSec/3600;
  const own={p:track[n].p, hdg:track[n].hdg, spd:sc.own.spd,
             v:hdgToVec(track[n].hdg,sc.own.spd)};
  const targets=sc.intrs.map(i=>{
    const q=intrAt(i,t);
    const intr={...i,p:q.p,hdg:q.hdg,v:hdgToVec(q.hdg,i.spd)};
    return {intr, st:displayState(own,intr,mode)};
  });
  return {own,targets};
}

/* Walk a track and pull out the scoring ingredients. */
function analyze(sc,mode,track){
  let minRange=Infinity, minRangeT=0, firstLitT=null;
  for(let n=0;n<track.length;n++){
    const {targets}=statesAt(sc,mode,track,n);
    for(const {st} of targets){
      if(st.range<minRange){ minRange=st.range; minRangeT=n*TRIAL.stepSec; }
      if(st.color && firstLitT==null) firstLitT=n*TRIAL.stepSec;
    }
  }
  const last=statesAt(sc,mode,track,track.length-1);
  const finalRange=Math.min(...last.targets.map(x=>x.st.range));
  return {minRange,minRangeT,firstLitT,finalRange};
}

/* Score one trial against its counterfactual baseline: the same
   encounter re-integrated with an empty input timeline. */
function scoreTrial(sc,mode,rate,events){
  const track   =integrate(sc,rate,events);
  const straight=integrate(sc,rate,[]);
  const actual  =analyze(sc,mode,track);
  const baseline=analyze(sc,mode,straight);
  const delta=actual.minRange-baseline.minRange;
  const verdict=delta>TRIAL.deltaNmi?'improved':delta<-TRIAL.deltaNmi?'worsened':'no change';

  const firstInput=events.find(e=>e.input!==0)||null;
  let reaction=null, dirCorrect=null;
  if(firstInput){
    const tIn=firstInput.step*TRIAL.stepSec;
    if(actual.firstLitT!=null && tIn>=actual.firstLitT) reaction=tIn-actual.firstLitT;
    /* direction read off what the display showed at the moment of first input */
    const {targets}=statesAt(sc,mode,track,firstInput.step);
    const lit=targets.filter(x=>x.st.color)
                     .sort((a,b)=> rank(b.st.color)-rank(a.st.color) || a.st.range-b.st.range)[0];
    if(lit){
      const b=(mode==='cpa' && lit.st.cpaB!=null)?lit.st.cpaB:lit.st.nowB;
      if(b>10&&b<170)       dirCorrect=firstInput.input===-1;  // threat right → away is left
      else if(b>190&&b<350) dirCorrect=firstInput.input===+1;  // threat left  → away is right
      /* within 10° of dead ahead/astern either way is defensible → leave null */
    }
  }
  let reversals=0, prev=0;
  for(const e of events){ if(e.input!==0){ if(prev!==0&&e.input!==prev) reversals++; prev=e.input; } }

  return {delta,verdict,reaction,dirCorrect,reversals,
          minRange:actual.minRange, baselineMin:baseline.minRange,
          finalRange:actual.finalRange, inside:actual.minRange<TRIAL.closeNmi,
          firstLitT:actual.firstLitT,
          firstInputT:firstInput?firstInput.step*TRIAL.stepSec:null};
}

/* ---------- browser scenario loading ----------
   fetch() the manifest + files when served over http; fall back to the
   prebuilt scenarios-bundle.js (window.SCENARIO_BUNDLE) on file://, where
   most browsers refuse sibling fetches. Regenerate the bundle with
   `node build-scenarios.js` after editing any scenario JSON. */
async function loadScenarios(base){
  base=base||'scenarios/';
  let raw;
  try{
    const idx=await fetch(base+'index.json').then(r=>{
      if(!r.ok) throw new Error('HTTP '+r.status+' for '+base+'index.json');
      return r.json();
    });
    if(!Array.isArray(idx.scenarios)||!idx.scenarios.length)
      throw new Error('index.json has no "scenarios" array');
    raw=await Promise.all(idx.scenarios.map(f=>
      fetch(base+f).then(r=>{
        if(!r.ok) throw new Error('HTTP '+r.status+' for '+base+f);
        return r.json();
      })));
  }catch(e){
    const bundle=(typeof window!=='undefined')&&window.SCENARIO_BUNDLE;
    if(!bundle) throw new Error('could not fetch scenarios ('+e.message+
      ') and no scenarios-bundle.js fallback is loaded');
    raw=bundle;
  }
  return raw.map(inflate);   // validates; throws loudly on a bad file
}

/* ---------- ring (browser only) ---------- */
const NS='http://www.w3.org/2000/svg';
const el=(n,a)=>{const e=document.createElementNS(NS,n);for(const k in a)e.setAttribute(k,a[k]);return e;};

function buildRing(svg){
  svg.innerHTML='';
  const defs=el('defs');
  defs.innerHTML='<filter id="glow" x="-150%" y="-150%" width="400%" height="400%">'+
    '<feGaussianBlur stdDeviation="4.5" result="b"/><feMerge>'+
    '<feMergeNode in="b"/><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>';
  svg.appendChild(defs);
  svg.appendChild(el('rect',{x:14,y:14,width:292,height:292,rx:34,fill:'#131B21',stroke:'#2A3941'}));
  svg.appendChild(el('circle',{cx:160,cy:160,r:104,fill:'#080C0F',stroke:'#202C33'}));
  svg.appendChild(el('path',{d:'M160 29 l7 13 h-14 z',fill:'#3A4C57'}));   // nose index

  const base=el('g'), glow=el('g',{filter:'url(#glow)'}), leds=[];
  for(let i=0;i<CONFIG.ledCount;i++){
    const a=i*(360/CONFIG.ledCount)*Math.PI/180;
    const x=160+Math.sin(a)*127, y=160-Math.cos(a)*127;
    base.appendChild(el('circle',{cx:x,cy:y,r:4.2,fill:C.off}));
    const lit=el('circle',{cx:x,cy:y,r:5.6,fill:C.off,opacity:0});
    glow.appendChild(lit); leds.push(lit);
  }
  svg.appendChild(base); svg.appendChild(glow);

  const g=el('g',{opacity:.7});
  g.appendChild(el('path',{d:'M160 140 l0 38 M144 163 l32 0 M152 178 l16 0',
    stroke:'#4C616D','stroke-width':3,fill:'none','stroke-linecap':'round'}));
  svg.appendChild(g);
  return leds;
}

/* Composite any number of targets onto the ring.
   When two targets land on the same LED the higher threat wins — that collision
   is real, and hiding it would flatter the design. */
const rank=c=> c===C.red?3 : c===C.amber?2 : c===C.cyan?1 : 0;

function paintRing(leds,states,wallSec){
  const per=360/CONFIG.ledCount, n=CONFIG.ledCount;
  const cell=new Array(n).fill(null);
  const put=(b,c)=>{
    const i=((Math.round(b/per)%n)+n)%n, r=rank(c);
    if(!cell[i] || r>=cell[i].r) cell[i]={c,r};
  };
  states.forEach(st=>{
    let lit=true;
    if(st.flash==='slow') lit=(wallSec*CONFIG.slowFlashHz)%1<0.5;
    if(st.flash==='fast') lit=(wallSec*CONFIG.fastFlashHz)%1<0.5;
    if(st.flash==='off')  lit=false;
    if(st.showNow)            put(st.nowB, C.white);
    if(lit && st.color!=null) put(st.cpaB, st.color);
  });
  leds.forEach((l,i)=>{
    l.setAttribute('opacity', cell[i]?1:0);
    l.setAttribute('fill',    cell[i]?cell[i].c:C.off);
  });
}

/* ---------- plan view (browser only) ---------- */
function paintPlan(cv,own,targets,scale,mode){
  const g=cv.getContext('2d'), S=cv.width;
  g.clearRect(0,0,S,S);
  g.save(); g.translate(S/2,S/2); g.rotate(-own.hdg*Math.PI/180);
  const px=n=>n*(S*0.44)/scale;
  g.lineWidth=2; g.font='500 19px "IBM Plex Mono", monospace';
  for(let r=1;r<=scale;r++){
    g.strokeStyle='#1E2A31'; g.beginPath(); g.arc(0,0,px(r),0,7); g.stroke();
    if(r===scale||r===Math.round(scale/2)){
      g.save(); g.rotate(own.hdg*Math.PI/180); g.fillStyle='#3E525D'; g.fillText(r+' nm',6,-px(r)-8); g.restore();
    }
  }
  const rel=p=>({x:px(p.x-own.p.x), y:-px(p.y-own.p.y)});

  targets.forEach(({intr,st})=>{
    if(mode==='cpa' && st.tCpaMin!=null && st.color && !st.diverging){
      const t=st.tCpaMin/60;
      const a=rel(add(own.p,mul(own.v,t))), b=rel(add(intr.p,mul(intr.v,t)));
      g.setLineDash([7,7]); g.strokeStyle='#33454F'; g.lineWidth=2;
      g.beginPath(); g.moveTo(a.x,a.y); g.lineTo(b.x,b.y); g.stroke(); g.setLineDash([]);
      g.strokeStyle=st.color; g.globalAlpha=.6; g.lineWidth=3;
      g.beginPath(); g.moveTo(b.x-9,b.y-9); g.lineTo(b.x+9,b.y+9);
      g.moveTo(b.x+9,b.y-9); g.lineTo(b.x-9,b.y+9); g.stroke(); g.globalAlpha=1;
    }
  });

  g.strokeStyle='#7C929E'; g.lineWidth=4; g.lineCap='round';
  g.beginPath(); g.moveTo(0,-16); g.lineTo(0,18); g.moveTo(-17,2); g.lineTo(17,2); g.moveTo(-8,17); g.lineTo(8,17); g.stroke();

  targets.forEach(({intr},k)=>{
    const p=rel(intr.p), v=mul(intr.v,1/60);
    g.strokeStyle=C.violet; g.globalAlpha=.55; g.lineWidth=3;
    g.beginPath(); g.moveTo(p.x,p.y); g.lineTo(p.x+px(v.x),p.y-px(v.y)); g.stroke(); g.globalAlpha=1;
    g.fillStyle=C.violet; g.beginPath();
    g.moveTo(p.x,p.y-12); g.lineTo(p.x+12,p.y); g.lineTo(p.x,p.y+12); g.lineTo(p.x-12,p.y); g.fill();
    if(targets.length>1){
      g.save(); g.rotate(own.hdg*Math.PI/180);
      g.fillStyle='#C9A3EE'; g.font='600 18px "IBM Plex Mono", monospace';
      g.fillText('T'+(k+1), p.x+16, p.y-13); g.restore();
    }
  });
  g.restore();
}

return { CONFIG, C,
         V, add, sub, mul, dot, len, hdgToVec, wrap360,
         cpa, cpaState, rangeState, displayState,
         stepLeg, intrAt,
         validateScenario, inflate, mirrorInflated, loadScenarios,
         TRIAL, integrate, statesAt, analyze, scoreTrial,
         rank, buildRing, paintRing, paintPlan };
}));
