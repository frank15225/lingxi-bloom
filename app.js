(() => {
'use strict';
const clamp = (value, low = 0, high = 1) => Math.min(high, Math.max(low, value));

// Use pixel dimensions before normalising by the outer eye span; a portrait
// recording and a landscape webcam should not assign different vertical scales.
function eyeMouthMotion(p,w,h) {
  if(!w||!h||![33,263,159,145,386,374,133,107,362,336,61,291,13,14].every(i=>p[i]))return {};
  const dx=(i,j)=>(p[i].x-p[j].x)*w, dy=(i,j)=>(p[i].y-p[j].y)*h;
  const dist=(i,j)=>Math.hypot(dx(i,j),dy(i,j));
  const span=dist(33,263);
  if(!(span>1))return {};
  const vertical=(i,j)=>(dy(i,j)*dx(263,33)-dx(i,j)*dy(263,33))/(span*span);
  return {
    eyeOpen:(dist(159,145)+dist(386,374))/span,
    eyegap:(dist(133,107)+dist(362,336))/span,
    mouthDrop:(vertical(61,13)+vertical(291,13)+vertical(61,14)+vertical(291,14))/4
  };
}
// Extra evidence is measured relative to this session's relaxed face.
// A partial eyelid closure alone or an open mouth alone is not sufficient.
function relativeExpression(s, ref, noise={}, sensitivity=82, scores=null) {
  if (!ref || !ref.eyeOpen || !ref.eyegap || !s.eyeOpen || !s.eyegap || sensitivity<=66) return null;
  const delta=k=>(s[k]||0)-(ref[k]||0);
  const scale=1.3-.006*sensitivity;
  const signal=(k,threshold,n=2.4)=>delta(k)>Math.max(threshold*scale,n*(noise[k]||0));
  const drop=(k,threshold,n=2.4)=>-delta(k)>Math.max(threshold*scale,n*(noise[k]||0));
  if (delta('smile')>.09 || (scores && scores[3]>.50)) return null;
  const open=signal('jaw',.073), wide=signal('eyeWide',.072);
  const browLower=drop('eyegap',.058*ref.eyegap);
  const tighter=signal('browDown',.012) || signal('browGather',.012) || signal('eyeSquint',.060);
  const compressed=browLower && tighter && (drop('browUp',.055) || signal('browDown',.034));
  const drawnTogether=signal('browGather',.016) && drop('browUp',.078) && drop('browOuterUp',.045);
  if ((drawnTogether || compressed) && !wide && !signal('blinkL',.4) && !signal('blinkR',.4) && (open || signal('browGather',.013) || signal('browDown',.029))) return 'angry';
  if (compressed && !wide && open) return 'angry';
  if(open || wide || browLower || signal('browDown',.05))return null;
  const smaller=drop('eyeOpen',.128*ref.eyeOpen,2);
  const both=signal('blinkL',.052,1.65)&&signal('blinkR',.052,1.65);
  const sadEvidence = scores && scores[5] > (ref.openCvSad||0)+Math.max(.016,1.8*(noise.openCvSad||0));
  const lifted=signal('browUp',.036,1.7);
  const slightLift=signal('browUp',.015,.65);
  const softEyes=s.eyeOpen>ref.eyeOpen*.32 && s.eyeOpen<ref.eyeOpen*.86;
  if(softEyes && smaller && both && slightLift && sadEvidence && !signal('browOuterUp',.14))return 'sadHint';
  const downturn=signal('mouthDrop',.019,3) && delta('jaw')<.038;
  if(downturn && !drop('browUp',.065) && (lifted || sadEvidence || signal('frown',.015)))return 'sadHint';
  if(s.eyeOpen>ref.eyeOpen*.3 && smaller && both && lifted && !signal('browOuterUp',.17) && 
    (sadEvidence || delta('browUp')-delta('browOuterUp')>.012 || signal('browUp',.075)))return 'sadHint';
  return null;
}

function readSignals(categories, points = [], width=0, height=0) {
  const values = Object.fromEntries(categories.map(item => [item.categoryName, Number.isFinite(item.score) ? clamp(item.score) : 0]));
  const average = (left, right) => ((values[left] || 0) + (values[right] || 0)) / 2;
  return {
    smile: average('mouthSmileLeft', 'mouthSmileRight'),
    frown: average('mouthFrownLeft', 'mouthFrownRight'),
    brow: Math.max(average('browDownLeft', 'browDownRight'), values.browInnerUp || 0),
    blinkL: values.eyeBlinkLeft || 0, blinkR: values.eyeBlinkRight || 0,
    browDown: average('browDownLeft', 'browDownRight'),
    browUp: values.browInnerUp || 0,
    smileL: values.mouthSmileLeft || 0, smileR: values.mouthSmileRight || 0,
    press: average('mouthPressLeft', 'mouthPressRight'),
    jaw: values.jawOpen || 0,
    browOuterUp: average('browOuterUpLeft','browOuterUpRight'),
    eyeWide: average('eyeWideLeft','eyeWideRight'),
    eyeSquint: average('eyeSquintLeft','eyeSquintRight'),
    ...readBrowGeometry(points),
    ...eyeMouthMotion(points,width,height),
  };
}

function readBrowGeometry(p) {
  const missing={browEight:0,browGather:0,browSlopeL:0,browSlopeR:0,browGeometry:0};
  if(![33,133,263,362,70,107,300,336].every(i=>p[i]&&Number.isFinite(p[i].x)&&Number.isFinite(p[i].y)))return missing;
  const a={x:(p[33].x+p[133].x)/2,y:(p[33].y+p[133].y)/2},b={x:(p[263].x+p[362].x)/2,y:(p[263].y+p[362].y)/2};
  const d=Math.hypot(b.x-a.x,b.y-a.y);if(d<.03)return missing;
  const tx=(b.x-a.x)/d,ty=(b.y-a.y)/d;
  const slope=(inner,outer)=>((p[inner].x-p[outer].x)*ty-(p[inner].y-p[outer].y)*tx)/d;
  const l=slope(107,70),r=slope(336,300);
  return {browEight:(l+r)/2,browGather:1-Math.abs((p[336].x-p[107].x)*tx+(p[336].y-p[107].y)*ty)/d,browSlopeL:l,browSlopeR:r,browGeometry:1};
}

function browGesture(signals, baseline = {}, sensitivity = 50, noise = {}) {
  const delta=k=>Math.max(0,(signals[k]||0)-(baseline[k]||0));
  const threshold=(k,t)=>Math.max(t*(1.3-clamp(sensitivity/100)*.6),(sensitivity>66?2.8:4)*(noise[k]||0));
  const inner=delta('browUp'),outer=delta('browOuterUp'),down=delta('browDown'),wide=delta('eyeWide');
  const geometry=signals.browGeometry>=.8&&baseline.browGeometry>=.8;
  const tilted=geometry&&delta('browEight')>threshold('browEight',.018)&&delta('browSlopeL')>.008&&delta('browSlopeR')>.008;
  const gathered=geometry&&delta('browGather')>threshold('browGather',sensitivity>66?.011:.018);
  const innerDominant=inner-outer>threshold('browUp',.060);
  const eight=(innerDominant&&(down>threshold('browDown',.04)||gathered))||(tilted&&(inner>.04||down>.04||gathered));
  const furrow=down>threshold('browDown',.075);
  const sadnessCue = !furrow && innerDominant && delta('frown') > threshold('frown', .035)
    && delta('jaw') < .14;
  const subtleSad = delta('smile')<.10 && delta('jaw')<.15 && (
    (delta('frown')>threshold('frown',sensitivity>66?.045:.08) && down<.08) ||
    (inner-outer>threshold('browUp',sensitivity>66?.026:.035) && (gathered || tilted || delta('frown')>threshold('frown',.024))));
  const knit = gathered && (down>threshold('browDown',sensitivity>66?.021:.033) || delta('browGather')>threshold('browGather',sensitivity>66?.021:.034));
  const raised=!eight&&((outer>threshold('browOuterUp',.10)&&outer>=inner*.6)||(wide>threshold('eyeWide',.13)&&(outer>.04||inner>.06))||!sadnessCue&&inner>threshold('browUp',.11));
  const tightEyes = delta('eyeSquint') > threshold('eyeSquint', .085)
    && delta('blinkL') < .25 && delta('blinkR') < .25;
  const pressed = delta('press') > threshold('press', .065);
  const tenseBrow = down > threshold('browDown', .065);
  const openMouthFurrow = delta('jaw') > threshold('jaw', .12)
    && (down > threshold('browDown', .09) || (gathered && down > threshold('browDown', .04)));
  const angerCue = !eight && !raised && delta('smile') < .12
    && (openMouthFurrow || (knit && !subtleSad && !tilted && !innerDominant) || (tenseBrow && (pressed || tightEyes)));
  return {eight,raised,furrow,angerCue,sadnessCue,subtleSad};
}

// These are deliberately conservative interaction rules, not an emotion model.
function actionEvidence(signals, baseline = {}, noise = {}, sensitivity = 50) {
  return ACTIONS.map(action => {
    // Old three-channel callers remain supported; browUp and browDown must
    // otherwise keep separate personal baselines instead of max(up,down).
    const legacy = action.key === 'browDown' && signals.browDown === undefined;
    const key = legacy ? 'brow' : action.key;
    const raw = signals[key] || 0;
    const delta = Math.max(0, raw-(baseline[key] || 0));
    const threshold = Math.max(action.threshold*(1.3-clamp(sensitivity/100)*.6), 4*(noise[key] || 0));
    return { ...action, raw, delta, threshold, active: delta >= threshold };
  });
}

function classify(signals, baseline = {}, sensitivity = 50, noise = {}) {
  const channels = actionEvidence(signals, baseline, noise, sensitivity);
  const active = key => channels.find(c=>c.key===key).active;
  const smileDelta = Math.max(0, signals.smile-(baseline.smile || 0));
  const smiling = smileDelta > .27-clamp(sensitivity/100)*.15;
  if (smiling) return 'happy';
  const extra=relativeExpression(signals,baseline,noise,sensitivity);if(extra)return extra;
  const gesture=browGesture(signals,baseline,sensitivity,noise);
  if(gesture.raised)return 'raised';
  if (gesture.angerCue) return 'angry';
  if (gesture.eight || gesture.sadnessCue || active('frown')) return 'sad';
  if(gesture.furrow)return 'furrow';
  return 'neutral';
}

// HSEmotion B2 class order: anger, disgust, fear, joy, neutral, sadness, surprise.
const OPEN_CV_LABELS = ['angry', 'unknown', 'unknown', 'happy', 'neutral', 'sad', 'raised'];
const OPEN_CV_ANGRY_INDEX = OPEN_CV_LABELS.indexOf('angry');
const isComfortMood = mood => mood === 'sad' || mood === 'angry';
const isComfortCue = mood => isComfortMood(mood) || mood === 'sadHint';
const CALM_CONFIRM_MS = 1500;
const OPEN_CV_SAD_INDEX = OPEN_CV_LABELS.indexOf('sad');


function classifyOpenCv(scores, signals, baseline, sensitivity, noise) {
  const extra=relativeExpression(signals,baseline,noise,sensitivity,scores);if(extra)return extra;
  const best = scores.indexOf(Math.max(...scores));
  const label = OPEN_CV_LABELS[best];
  const gesture = browGesture(signals, baseline, sensitivity, noise);
  if(sensitivity>66 && !gesture.raised && (signals.smile||0)-(baseline.smile||0)<.10){
    if(gesture.sadnessCue)return 'sad';
    if(gesture.subtleSad && (label!=='happy'||scores[3]<.55))return 'sadHint';
    if(gesture.angerCue)return 'angry';
    const diff=k=>(signals[k]||0)-(baseline[k]||0);
    const above=(k,t)=>diff(k)>Math.max(t*(1.3-.006*sensitivity),3*(noise[k]||0));
    if(!gesture.eight && !above('browUp',.05) && above('browDown',.09) && !above('blinkL',.35)&&!above('blinkR',.35) && (scores[0]>(baseline.openCvAngry||0)+.055 || above('browDown',.16)))return 'angry';
    if(above('frown',.022)&&!above('jaw',.16)&&scores[5]>(baseline.openCvSad||0)+.055)return 'sadHint';
  }
  if (gesture.raised || (label === 'raised' && !gesture.angerCue)) return 'raised';
  if (label === 'happy' && (scores[best] >= .55 || !gesture.angerCue && !gesture.sadnessCue)) return 'happy';

  const tune = clamp(sensitivity / 100);
  const changed = (key, threshold) =>
    signals[key] - (baseline[key] || 0) >= Math.max(threshold * (1.3 - .6 * tune), 4 * (noise[key] || 0));
  const frown = changed('frown', .05);
  const mouthMoving = changed('jaw', .18) || changed('press', .14);
  const smiling = changed('smile', .18);
  if (!smiling && gesture.angerCue) return 'angry';
  if (label === 'angry') {
    const score = scores[OPEN_CV_ANGRY_INDEX];
    const lead = score - Math.max(...scores.filter((_, i) => i !== OPEN_CV_ANGRY_INDEX));
    const aboveBaseline = score - (baseline.openCvAngry || 0) >= Math.max(.10 - .04 * tune, 3 * (noise.openCvAngry || 0));
    const strong = score >= .62 - .14 * tune && lead >= .16 - .12 * tune;
    const withFurrow = gesture.furrow && !gesture.eight && score >= .47 - .14 * tune && lead >= .10 - .08 * tune;
    if (!smiling && aboveBaseline && (strong || withFurrow)) return 'angry';
  }
  const sadScore = scores[OPEN_CV_SAD_INDEX];
  const otherScore = Math.max(...scores.filter((_, i) => i !== OPEN_CV_SAD_INDEX));
  const sadLead = sadScore - otherScore;
  const aboveBaseline = sadScore - (baseline.openCvSad || 0) >= Math.max(.06 - .035 * tune, 3 * (noise.openCvSad || 0));
  const clearModel = sadScore >= .38 - .12 * tune && sadLead >= .045 - .04 * tune && aboveBaseline;
  const browSupported = gesture.eight && sadScore >= .22 - .12 * tune && sadLead >= -.12 - .20 * tune;

  // A clear classification can survive speech; single mouth movements cannot promote a weak score.
  if (clearModel && sadScore >= .72 && !gesture.furrow) return 'sad';
  const borderline = label === 'neutral' && sadScore >= .365 - .12 * tune && sadLead >= -.03 - .16 * tune;
  if (!smiling && (!mouthMoving || gesture.eight)) {
    if (gesture.sadnessCue || browSupported || (clearModel && (!gesture.furrow || (frown && aboveBaseline)))) return 'sad';
  if (gesture.subtleSad && !gesture.raised && !gesture.angerCue && (label==='neutral'||label==='sad'||label==='unknown')) return 'sadHint';
    if (gesture.eight || (frown && aboveBaseline && sadScore >= .25 - .12 * tune && sadLead >= -.12 - .20 * tune) ||
        ((label === 'sad' || borderline) && aboveBaseline && !gesture.furrow)) return 'sadHint';
  }
  if (gesture.furrow) return 'furrow';
  if (label === 'angry') return 'unknown';
  return label === 'sad' ? 'neutral' : label;
}

class Calibrator {
  constructor() { this.reset(); }
  reset() {
    this.elapsed = 0;
    this.frames = 0;
    this.last = null;
    this.sums = { smile: 0, frown: 0, brow: 0 };
    this.baseline = null;
    this.samples = [];
    this.noise = {};
  }
  add(signals, now) {
    if (!signals) { this.last = null; return false; }
    const dt = this.last === null ? 0 : Math.min(450, Math.max(0, now - this.last));
    this.last = now;
    this.elapsed += dt;
    this.frames++;
    this.samples.push({ ...signals });
    for (const key of Object.keys(signals)) this.sums[key] = (this.sums[key] || 0) + signals[key];
    if (this.elapsed >= 3000 && this.frames >= 8) {
      this.baseline = Object.fromEntries(Object.entries(this.sums).map(([key, sum]) => [key, sum / this.frames]));
      for (const key of Object.keys(this.baseline)) {
        const sorted = this.samples.map(s => s[key] || 0).sort((a,b) => a-b);
        // Trim tails, especially spontaneous blinks during neutral calibration.
        const trim = sorted.slice(Math.floor(sorted.length * .1), Math.ceil(sorted.length * .8));
        const mean = trim.reduce((a,b) => a+b, 0) / trim.length;
        this.baseline[key] = mean;
        this.noise[key] = Math.sqrt(trim.reduce((a,b) => a+(b-mean)**2, 0)/trim.length);
      }
      return true;
    }
    return false;
  }
  get progress() { return Math.min(clamp(this.elapsed / 3000),this.frames/8); }
}

class ExpressionTracker {
  constructor() { this.reset(); }
  reset() {
    this.candidate = null;
    this.since = 0;
    this.candidateFrames = 0;

    this.stable = 'away';
    this.smooth = null;
    this.modelScores = null;
    this.last = null;
  }
  sample(signals, baseline, sensitivity, now, noise = {}, predictor = null, openCvScores = null) {
    if (this.last !== null && now - this.last > (openCvScores ? 900 : 600)) {
      this.candidate = null;
      this.smooth = null;
      this.modelScores = null;
    }
    const dt = this.last === null ? 100 : Math.max(0, now - this.last);
    this.last = now;
    let mood = 'away';
    if (signals) {
      if (!this.smooth) this.smooth = { ...signals };
      else {
        const alpha = 1 - Math.exp(-dt / (sensitivity>66?100:180));
        for (const key of Object.keys(signals)) this.smooth[key] += (signals[key] - this.smooth[key]) * alpha;
      }
      if (openCvScores) {
        const alpha = 1 - Math.exp(-dt / (sensitivity>66?130:240));
        this.modelScores = this.modelScores
          ? openCvScores.map((score, i) => this.modelScores[i] + (score - this.modelScores[i]) * alpha)
          : openCvScores;
        mood = classifyOpenCv(this.modelScores, this.smooth, baseline, sensitivity, noise);
        // A fading cue may support an already-confirmed low expression, never start one.
        if(sensitivity>66 && mood==='neutral' && (this.stable==='sad'||this.stable==='sadHint') &&
           this.smooth.eyeOpen>baseline.eyeOpen*.30 && this.smooth.eyeOpen<baseline.eyeOpen*.74 &&
           this.smooth.blinkL>baseline.blinkL+.10 && this.smooth.blinkR>baseline.blinkR+.10 &&
           this.modelScores[5]>baseline.openCvSad+.008)mood='sadHint';
        if (predictor && !isComfortMood(mood) && mood !== 'sadHint') mood = predictor(this.smooth);
      } else {
        this.modelScores = null;
        mood = classify(this.smooth, baseline, sensitivity, noise);
        if (predictor && !isComfortMood(mood)) mood = predictor(this.smooth);
      }
      if (!['sad','sadHint','angry','happy','neutral','unknown','raised','furrow'].includes(mood)) mood = 'unknown';
    } else {
      this.smooth = null;
      this.modelScores = null;
    }

    const comfortCue = isComfortCue(mood);
    const holdingComfort = isComfortCue(this.stable);

    const sameSad=['sad','sadHint'].includes(mood) && ['sad','sadHint'].includes(this.candidate);
    if(sameSad)this.candidate=mood;
    if (mood !== this.candidate) {
      this.candidate = mood;
      this.since = now;
      this.candidateFrames = 0;
    }
    this.candidateFrames++;
    const duration = {
      sad:800, sadHint:800, angry:800, happy:800,
      neutral: CALM_CONFIRM_MS,
      away: holdingComfort ? CALM_CONFIRM_MS : 1200, unknown: 300, raised: 300, furrow: 500,
    }[mood];
    const minFrames = comfortCue || mood==="happy" || mood==="neutral" ? 3 : 1;
    const observedUntil = now;
    const progress = Math.min(clamp((observedUntil - this.since) / duration), this.candidateFrames / minFrames);
    // Ambiguous actions interrupt the calm streak without ending the current response.
    const inconclusive = (holdingComfort || this.stable==="happy") && ["unknown","raised","furrow"].includes(mood);
    if (!inconclusive && progress === 1) this.stable = mood;
    return { mood: this.stable, candidate: mood, progress, channels: signals ? actionEvidence(this.smooth, baseline, noise, sensitivity) : [] };
  }
}

// Small supervised personal classifier. MediaPipe weights stay unchanged.
const PERSONAL_KEYS = ['browDown','browUp','frown','smileL','smileR','press','jaw','browOuterUp','eyeWide','browEight','browGather'];
const PERSONAL_LABELS = ['neutral','sad','happy','raised'];
function personalVector(signals, baseline) {
  return PERSONAL_KEYS.map(k => (signals[k] || 0)-(baseline[k] || 0));
}
const personalDistance = (a,b,scale) => Math.sqrt(a.reduce((sum,x,i)=>sum+((x-b[i])/scale[i])**2,0)/a.length);
function predictPersonal(model, vector) {
  const ranked = PERSONAL_LABELS.map(label=>({label,d:personalDistance(vector,model.centers[label],model.scale)})).sort((a,b)=>a.d-b.d);
  const margin = (ranked[1].d-ranked[0].d)/Math.max(.001,ranked[1].d);
  const accepted = ranked[0].d <= model.radii[ranked[0].label] && margin >= .15;
  return { label: accepted ? ranked[0].label : 'unknown', margin, distance:ranked[0].d };
}
function trainPersonal(rows) {
  // Entire third repetitions are held out; adjacent video frames are NOT
  // randomly split between training and evaluation.
  for(const label of PERSONAL_LABELS) for(let round=0;round<3;round++) {
    const group=rows.filter(r=>r.label===label&&r.round===round);
    if(group.length<20 || group.some(r=>r.vector.length!==PERSONAL_KEYS.length || r.vector.some(x=>!Number.isFinite(x)))) throw Error('每个动作每轮至少需要20个有效样本，请重新采集。');
  }
  const fit=rows.filter(r=>r.round<2),heldout=rows.filter(r=>r.round===2);
  const centers={};
  for(const label of PERSONAL_LABELS){const group=fit.filter(r=>r.label===label);centers[label]=PERSONAL_KEYS.map((_,i)=>group.reduce((sum,r)=>sum+r.vector[i],0)/group.length);}
  const scale=PERSONAL_KEYS.map((_,i)=>Math.max(.02,Math.sqrt(fit.reduce((sum,r)=>sum+(r.vector[i]-centers[r.label][i])**2,0)/fit.length)));
  for(let i=0;i<PERSONAL_LABELS.length;i++)for(let j=i+1;j<PERSONAL_LABELS.length;j++)if(personalDistance(centers[PERSONAL_LABELS[i]],centers[PERSONAL_LABELS[j]],scale)<1.2)throw Error('动作样本区分不够：请将八字眉与挑眉睁眼分开做，再重新采集。');
  const radii={};
  for(const label of PERSONAL_LABELS){const distances=fit.filter(r=>r.label===label).map(r=>personalDistance(r.vector,centers[label],scale)).sort((a,b)=>a-b);radii[label]=Math.max(.8,distances[Math.floor((distances.length-1)*.95)]*2);}
  const model={version:2,keys:[...PERSONAL_KEYS],centers,scale,radii};
  const confusion=Object.fromEntries(PERSONAL_LABELS.map(l=>[l,Object.fromEntries([...PERSONAL_LABELS,'unknown'].map(k=>[k,0]))]));
  for(const r of heldout)confusion[r.label][predictPersonal(model,r.vector).label]++;
  const recalls=PERSONAL_LABELS.map(l=>confusion[l][l]/heldout.filter(r=>r.label===l).length);
  const validation={confusion,recalls,balancedAccuracy:recalls.reduce((a,b)=>a+b,0)/PERSONAL_LABELS.length,heldoutCount:heldout.length};
  return {model,validation,passed:recalls.every(r=>r>=.8)};
}

const COMFORT_OPEN_HOLD_MS = 2000;
// The UNO ramps across 810 microseconds at 2 microseconds every 20 ms.
const UNO_SERVO_FULL_TRAVEL_MS = 8100;
const SERIAL_OPEN_MARGIN_MS = 300;

class BloomController {
  constructor(cycle = 6) {
    this.cycle = clamp(cycle, 4, 12);
    this.servo = null;
    this.reset();
  }
  reset() {
    this.mood = 'away';
    this.started = 0;
    this.origin = 0;
    this.target = 0;
    this.servoOpenAt = null;
  }
  connectServo(now) {
    this.servo = { position: 0, target: 0, time: now };
    this.servoOpenAt = null;
  }
  recordServoTarget(now, target) {
    const servo = this.servo;
    if (!servo) return;
    // The UNO stops moving after two seconds without an opening command.
    const step = clamp(now - servo.time, 0, 2000) / UNO_SERVO_FULL_TRAVEL_MS;
    servo.position += clamp(servo.target - servo.position, -step, step);
    servo.time = now;
    servo.target = target ?? servo.position;
    if (target === null && now < this.servoOpenAt) this.servoOpenAt = null;
    if (target === 1 && this.servoOpenAt === null) {
      this.servoOpenAt = now + (1 - servo.position) * UNO_SERVO_FULL_TRAVEL_MS + SERIAL_OPEN_MARGIN_MS;
    }
  }
  setCycle(seconds,now) {
    const next=clamp(seconds,4,12);if(next===this.cycle)return;
    this.origin=this.tick(now);this.started=now;this.cycle=next;
  }
  setMood(mood, now) {
    if (mood !== this.mood) {
      this.origin = this.tick(now);
      this.started = now;
      this.mood = mood;
      this.servoOpenAt = null;
    }
    return this.tick(now);
  }
  get openingMs() {
    const fullTravel = this.mood === 'happy' || this.mood === 'open' ? 4000 : 2000;
    return fullTravel * (1 - this.origin);
  }
  get openedAt() {
    // While connected, wait for the first full-open command and the estimated travel.
    const servoReady = this.servo ? (this.servoOpenAt ?? Infinity) : 0;
    return Math.max(this.started + this.openingMs, servoReady);
  }
  get comfortSwayStartsMs() {
    const hold = this.mood === 'angry' ? 0 : COMFORT_OPEN_HOLD_MS;
    return Math.max(this.openingMs + hold, this.openedAt - this.started);
  }
  tick(now) {
    const ease=x=>{x=clamp(x);return x*x*(3-2*x);};
    const elapsed=Math.max(0,now-this.started);
    if (isComfortMood(this.mood)) {
      const half = this.cycle * (this.mood === 'angry' ? 750 : 500);
      const lead = this.openingMs;
      const swayStarts = this.comfortSwayStartsMs;
      if (elapsed < lead) this.target = this.origin + (1 - this.origin) * ease(elapsed / lead);
      else if (elapsed < swayStarts) this.target = 1;
      else {
        const phase = (elapsed - swayStarts) % (half * 2);
        const minimum = this.mood === 'angry' ? .75 : .55;
        const range = 1 - minimum;
        this.target=phase<half?1-range*ease(phase/half):minimum+range*ease((phase-half)/half);
      }
    }else if(this.mood==='happy'||this.mood==='open'){
      this.target = this.openingMs > 0 ? this.origin + (1 - this.origin) * ease(elapsed / this.openingMs) : 1;
    }else this.target=this.origin*(1-ease(elapsed/2000));
    return this.target;
  }
}

const ACTIONS = [
  { key: 'blinkL', label: '左眼闭合', threshold: .42, min: 45, max: 900, color: '#7d98ad' },
  { key: 'blinkR', label: '右眼闭合', threshold: .42, min: 45, max: 900, color: '#91a9ba' },
  { key: 'browDown', label: '眉部压低／收紧', threshold: .075, min: 100, max: 3000, color: '#b89366' },
  { key: 'browUp', label: '内侧眉头抬起', threshold: .11, min: 100, max: 3000, color: '#a79b78' },
  { key: 'browOuterUp', label: '外侧眉尾上扬', threshold: .10, min:100,max:3000,color:'#91a18f'},
  { key: 'eyeWide', label: '睁大眼睛', threshold:.13,min:100,max:3000,color:'#80aabb'},
  { key: 'browEight', label: '八字眉形变化', threshold:.018,min:100,max:3000,color:'#ba909d'},
  { key: 'browGather', label: '眉头靠拢变化', threshold:.018,min:100,max:3000,color:'#a899b1'},
  { key: 'smileL', label: '左嘴角上扬', threshold: .16, min: 100, max: 3000, color: '#cd929b' },
  { key: 'smileR', label: '右嘴角上扬', threshold: .16, min: 100, max: 3000, color: '#d6a0a6' },
  { key: 'frown', label: '嘴角下压', threshold: .10, min: 100, max: 3000, color: '#a491b0' },
  { key: 'press', label: '抿嘴', threshold: .14, min: 100, max: 3000, color: '#829f90' },
  { key: 'jaw', label: '张口', threshold: .18, min: 100, max: 3000, color: '#c0a575' },
];

function frameQuality(points,width=0,height=0) {
  if (!points?.length || !points[454] || !points[234] || !points[1]) return { ok: false, label: '未检测到完整人脸' };
  const xs = points.map(p => p.x), ys = points.map(p => p.y);
  const w = Math.max(...xs)-Math.min(...xs), h = Math.max(...ys)-Math.min(...ys);
  const span=width && height && points[33] && points[263] ? Math.hypot((points[263].x-points[33].x)*width,(points[263].y-points[33].y)*height) : 0;
  const enoughPixels=span>=72 && w*width>=112 && h*height>=132;
  if ((w<.16||h<.20)&&!enoughPixels) return {ok:false,label:'请靠近一些'};
  if (Math.min(...xs) < .015 || Math.max(...xs) > .985 || Math.min(...ys) < .015 || Math.max(...ys) > .985) return { ok: false, label: '请让整张脸进入画面' };
  const a = points[234], b = points[454], nose = points[1];
  const roll = Math.abs(Math.atan2((b.y-a.y)*(height||1), Math.abs(b.x-a.x)*(width||1)))*180/Math.PI;
  const offset = Math.abs(nose.x-(a.x+b.x)/2)/Math.max(.01, Math.abs(b.x-a.x));
  if (roll > 20 || offset > .23) return { ok: false, label: '请回到正面，减少偏头' };
  return { ok: true, label: '正面采集 · 姿态通过' };
}

// Event segmentation uses a faster stream than the 180ms flower smoother.
// Thresholds describe blendshape deltas, not FACS intensities or probabilities.
class MicroTracker {
  constructor() { this.reset(); }
  reset() { this.states = {}; this.last = null; }
  sample(signals, baseline = {}, noise = {}, now, sensitivity = 50) {
    if (!signals || (this.last !== null && now-this.last > 250)) this.states = {};
    this.last = now;
    if (!signals) return { channels: [], events: [] };
    const events = [];
    const channels = actionEvidence(signals, baseline, noise, sensitivity).map(action => {
      const {delta,threshold} = action;
      let state = this.states[action.key];
      if (!state && delta >= threshold) state = this.states[action.key] = { start: now, peak: delta, threshold };
      if (state) {
        state.peak = Math.max(state.peak, delta);
        if (delta < threshold*.55) {
          const duration = now-state.start;
          if (duration >= action.min && duration <= action.max) events.push({ key: action.key, label: action.label, duration: Math.round(duration), peak: state.peak, threshold: state.threshold, time: now });
          delete this.states[action.key]; state = null;
        }
      }
      return { ...action, raw: signals[action.key] || 0, delta, threshold, active: !!state, duration: state ? now-state.start : 0 };
    });
    return { channels, events };
  }
}
// Orientation-independent finger geometry; ambiguous poses never issue commands.
function classifyHand(points) {
  if (points?.length !== 21 || !points.every(p => Number.isFinite(p.x) && Number.isFinite(p.y))) return null;
  const distance = (a,b) => Math.hypot(a.x-b.x,a.y-b.y,(a.z||0)-(b.z||0));
  const palm = distance(points[0],points[9]);
  if (palm < .045) return null;
  const extended=[], curled=[];
  for (const base of [5,9,13,17]) {
    const [mcp,pip,,tip]=points.slice(base,base+4);
    const a=distance(mcp,pip), b=distance(pip,tip), c=distance(mcp,tip);
    const angle=Math.acos(Math.max(-1,Math.min(1,(a*a+b*b-c*c)/(2*a*b))))*180/Math.PI;
    const ratio=distance(tip,points[0])/Math.max(.001,distance(pip,points[0]));
    extended.push(angle>155 && ratio>1.15);
    curled.push(angle<135 && ratio<1.15 && distance(tip,mcp)<palm*.85);
  }
  const thumb=points[4], joint=points[2];
  const thumbExtended=distance(thumb,points[5])>palm*.8 && distance(thumb,joint)>palm*.6;
  const thumbUp=thumbExtended && joint.y-thumb.y>palm*.6 && Math.abs(thumb.x-joint.x)<(joint.y-thumb.y)*.85;
  // V sign needs two straight, separated fingers, with ring/little folded.
  if(extended[0] && extended[1] && curled[2] && curled[3] && distance(points[8],points[12])>palm*.3) return 'happy';
  if(curled.every(Boolean)) return thumbUp ? 'open' : thumbExtended ? null : 'close';
  return null;
}

class GestureTracker {
  constructor() { this.reset(); }
  reset() { this.candidate=null; this.since=0; this.command=null; this.seen=-Infinity; this.last=null; this.frames=0; }
  sample(points, now) {
    if (this.last!==null && now-this.last>700) this.reset();
    this.last=now;
    const pose=classifyHand(points);
    if (pose!==this.candidate) { this.candidate=pose; this.since=now; this.frames=0; }
    if (pose) {
      this.frames++;
      if (now-this.since>=450 && this.frames>=3) { this.command=pose; this.seen=now; }
      else if (pose===this.command) this.seen=now;
    }
    return this.active(now);
  }
  active(now) { if(now-this.seen>900) this.command=null; return this.command; }
}
class EmotionMusic {
  constructor({audio, createURL, revokeURL, requestFrame, cancelFrame, resolveURL = url => url, notify = () => {}}) {
    Object.assign(this, {audio, createURL, revokeURL, requestFrame, cancelFrame, resolveURL, notify});
    this.tracks = new Map(); this.urls = new Set(); this.enabled = false;
    this.mood = null; this.preview = null; this.volume = .28; this.muted = false;
    this.key = null; this.frame = null; this.generation = 0; this.message = '选好歌曲后，开启情绪配乐。';
    audio.loop = true;
    audio.addEventListener('error', () => { this.message = '这首音频无法播放，请换一个文件。'; this.emit(); });
  }
  emit() { this.notify(this); }
  preset(mood, track) { this.tracks.set(mood,track); this.sync(); }
  select(mood, file) {
    if (!['happy','sad','neutral','angry'].includes(mood)) return;
    const url = this.createURL(file); this.urls.add(url);
    this.tracks.set(mood, {url, name:file.name}); this.sync(); this.emit();
  }
  clear(mood) { this.tracks.delete(mood); if(this.preview === mood) this.preview = null; this.sync(); this.emit(); }
  setMood(mood) { const next = ['happy','sad','neutral','angry'].includes(mood) ? mood : null; if(next === this.mood) return; this.mood = next; this.sync(); }
  setEnabled(value) { this.enabled = value; this.preview = null; this.sync(); }
  audition(mood) { if(!this.tracks.has(mood)) return; this.preview = mood; this.sync(); }
  endPreview() { this.preview = null; this.sync(); }
  setVolume(value) { this.volume = Math.max(0, Math.min(1, value)); this.audio.volume = this.muted ? 0 : this.volume; this.emit(); }
  setMuted(value) { this.muted = value; this.audio.muted = value; if(!value) this.audio.volume = this.volume; this.emit(); }
  fade(target, done) {
    const start = this.audio.volume, duration = 450; let beginning;
    const step = now => {
      beginning ??= now;
      const t = Math.min(1, (now-beginning)/duration);
      const end = target === 0 ? 0 : (this.muted ? 0 : this.volume);
      this.audio.volume = start+(end-start)*t;
      if(t < 1) this.frame = this.requestFrame(step);
      else { this.frame = null; done?.(); }
    };
    this.frame = this.requestFrame(step);
  }
  sync(force = false) {
    const mood = this.preview || (this.enabled ? (this.mood || 'neutral') : null);
    const track = this.tracks.get(mood), key = track?.url || null;
    if(key === this.key && !force) { this.describe(mood, track); return; }
    const token = ++this.generation;
    if(this.frame !== null) { this.cancelFrame(this.frame); this.frame = null; }
    this.key = key;
    const start = () => {
      if(token !== this.generation) return;
      this.audio.pause();
      if(!track) { this.audio.removeAttribute('src'); this.audio.load(); this.describe(mood, track); return; }
      const playbackURL=this.resolveURL(track.url);
      if(playbackURL!==track.url)this.urls.add(playbackURL);
      this.audio.src = playbackURL; this.audio.volume = 0; this.audio.muted = this.muted;
      Promise.resolve(this.audio.play()).then(() => {
        if(token !== this.generation) return;
        this.describe(mood, track); this.fade(this.muted ? 0 : this.volume);
      }).catch(error => {
        if(token !== this.generation) return;
        this.message = error?.name === 'NotAllowedError' ? '浏览器正在等待首次互动；开启摄像头或演示时将自动播放。' : '音频未能播放，请更换文件或重试。';
        this.emit();
      });
    };
    if(!this.enabled && !this.preview) { this.audio.pause(); start(); }
    else if(!this.audio.paused && this.audio.volume > 0) this.fade(0, start);
    else start();
    this.describe(mood, track);
  }
  describe(mood, track) {
    const names = {happy:'开心',sad:'低落',neutral:'平静',angry:'生气'};
    this.message = track ? `${this.preview ? '正在试听' : '当前配乐'}：${names[mood]} · ${track.name}`
      : !this.enabled ? '情绪配乐已关闭；仍可单独试听。'
      : mood ? `${names[mood]}还没有选歌，当前保持安静。` : '等待开心、低落、平静或生气的表情。';
    this.emit();
  }
  dispose() {
    ++this.generation; if(this.frame !== null) this.cancelFrame(this.frame);
    this.audio.pause(); this.audio.removeAttribute('src'); this.audio.load();
    for(const url of this.urls) this.revokeURL(url);
  }
}

function createStandaloneWorker() {
  return new Worker('vision-worker.js');
}
const $ = selector => document.querySelector(selector);
const embeddedMusicURLs=new Map();
function playableMusicURL(url) {
  if(!url.startsWith('data:audio/'))return url;
  if(!embeddedMusicURLs.has(url)) {
    const comma=url.indexOf(','),mime=url.slice(5,url.indexOf(';'));
    const binary=atob(url.slice(comma+1)),bytes=new Uint8Array(binary.length);
    for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);
    embeddedMusicURLs.set(url,URL.createObjectURL(new Blob([bytes],{type:mime})));
  }
  return embeddedMusicURLs.get(url);
}
const musicAudio = new Audio();
musicAudio.id='music-player'; musicAudio.hidden=true; document.body.append(musicAudio);
const music = new EmotionMusic({audio:musicAudio, resolveURL:playableMusicURL, createURL:file=>URL.createObjectURL(file), revokeURL:url=>URL.revokeObjectURL(url), requestFrame:fn=>requestAnimationFrame(fn), cancelFrame:id=>cancelAnimationFrame(id), notify:state=>{
  $('#music-status').textContent=state.message;
  $('#music-enabled').checked=state.enabled;
  $('#music-retry').hidden=!/暂停了播放|未能播放/.test(state.message);
  $('#music-end-preview').hidden=!state.preview;
  $('#music-mute').textContent=state.muted?'取消静音':'静音';
  $('#music-mute').setAttribute('aria-pressed',String(state.muted));
  for(const row of document.querySelectorAll('[data-music-row]')) {
    const track=state.tracks.get(row.dataset.musicRow);
    row.querySelector('.music-filename').textContent=track?.name || '尚未选歌';
    row.querySelector('[data-music-preview]').disabled=!track;
    row.querySelector('[data-music-clear]').disabled=!track;
  }
}});
let musicDefaults=[];
try { musicDefaults=JSON.parse($('#bloom-music-data').textContent); } catch { /* User-selected songs remain available. */ }
music.enabled=true;
for(const track of musicDefaults) music.preset(track.mood,{url:track.url || track.path,name:track.name});
// A denied autoplay attempt can resume during the first ordinary interaction.
// This uses browser-granted activation; no browser permission is bypassed.
function unlockMusic() { if(music.enabled && musicAudio.paused) music.sync(true); }
document.addEventListener('click',unlockMusic,{once:true});
document.addEventListener('keydown',unlockMusic,{once:true});
for(const input of document.querySelectorAll('[data-music-file]')) input.addEventListener('change',()=>{
  const file=input.files?.[0]; if(file) music.select(input.dataset.musicFile,file); input.value='';
});
for(const button of document.querySelectorAll('[data-music-preview]')) button.addEventListener('click',()=>music.audition(button.dataset.musicPreview));
for(const button of document.querySelectorAll('[data-music-clear]')) button.addEventListener('click',()=>music.clear(button.dataset.musicClear));
$('#music-enabled').addEventListener('change',event=>music.setEnabled(event.target.checked));
$('#music-volume').addEventListener('input',event=>{music.setVolume(Number(event.target.value)/100);$('#music-volume-value').textContent=`${event.target.value}%`;});
$('#music-mute').addEventListener('click',()=>music.setMuted(!music.muted));
$('#music-end-preview').addEventListener('click',()=>music.endPreview());
$('#music-retry').addEventListener('click',()=>music.sync(true));
$('#music-settings-button').addEventListener('click',()=>{$('#settings-dialog').showModal();$('#emotion-music').scrollIntoView({block:'start'});});
$('#music-done').addEventListener('click',()=>{$('#settings-dialog').close();$('#music-settings-button').focus();});
window.addEventListener('pagehide',()=>music.dispose(),{once:true});
const workbenchTabs = [...document.querySelectorAll('[data-panel]')];
function activateWorkbench(panelId, moveFocus = false) {
  if (!workbenchTabs.some(tab => tab.dataset.panel === panelId)) return;
  for (const tab of workbenchTabs) {
    const selected = tab.dataset.panel === panelId;
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
    $(`#${tab.dataset.panel}`).hidden = !selected;
    if (selected && moveFocus) tab.focus();
  }
}
for (const [index, tab] of workbenchTabs.entries()) {
  tab.addEventListener('click', () => activateWorkbench(tab.dataset.panel));
  tab.addEventListener('keydown', event => {
    const next = event.key === 'ArrowRight' ? (index + 1) % workbenchTabs.length
      : event.key === 'ArrowLeft' ? (index + workbenchTabs.length - 1) % workbenchTabs.length
      : event.key === 'Home' ? 0 : event.key === 'End' ? workbenchTabs.length - 1 : -1;
    if (next < 0) return;
    event.preventDefault();
    activateWorkbench(workbenchTabs[next].dataset.panel, true);
  });
}
for (const link of document.querySelectorAll('[data-open-panel]')) {
  link.addEventListener('click', () => activateWorkbench(link.dataset.openPanel));
}
function syncWorkbenchHash() {
  if (location.hash === '#lab' || location.hash === '#personal-training') activateWorkbench(location.hash.slice(1));
}
window.addEventListener('hashchange', syncWorkbenchHash);
syncWorkbenchHash();
const video = $('#camera');
const overlay = $('#face-overlay');
const overlayContext = overlay.getContext('2d');
const controller = new BloomController();
const tracker = new ExpressionTracker();
const gestureTracker = new GestureTracker();
let handsReady = false;
let openCvReady = false;
let gestureShowing = null;
function gestureAllowed() { return running && handsReady && $('#gesture-enabled').checked && !calibrating && !personalCapture && !autoPaused && !replayTimer; }
function clearGesture() { gestureTracker.reset(); gestureShowing=null; }
function updateGesture(points, now) {
  const command = gestureAllowed() ? gestureTracker.sample(points,now) : (clearGesture(),null);
  gestureShowing=command;
  if(command) {
    if (manualDemoActive) endManualDemo();
    controller.setMood(command==='happy'?'happy':command==='open'?'open':'neutral',now);
  }
  $('#gesture-status').textContent = !handsReady ? '手势识别暂不可用，表情识别仍可使用' : !$('#gesture-enabled').checked ? '手势已关闭，继续使用表情识别' : !gestureAllowed() ? '手势待命 · 校准、训练、算法回放或暂停期间不接管' : command==='happy' ? '比耶 · 开心开花' : command==='open' ? '竖大拇指 · 正在开花' : command==='close' ? '握拳 · 正在闭合' : gestureTracker.candidate ? '看见手势，保持约半秒…' : '等待手势 · 表情识别中';
}
$('#gesture-enabled').addEventListener('change',()=>{
  const wasActive=!!gestureShowing;
  clearGesture(); worker?.postMessage({type:'hands',enabled:$('#gesture-enabled').checked});
  if(wasActive) { controller.reset(); tracker.reset(); }
  $('#gesture-status').textContent=running?'手势设置已更新':'开启摄像头后即可使用手势';
});
const calibrator = new Calibrator();
let settings = { sensitivity: 82, cycle: 6, landmarks: true };
try {
  const saved = JSON.parse(localStorage.getItem('lingxi-public-settings') || '{}');
  if (Number.isFinite(saved.sensitivity)) settings.sensitivity = clamp(saved.sensitivity, 0, 100);
  if (Number.isFinite(saved.cycle)) settings.cycle = clamp(saved.cycle, 4, 12);
  if (typeof saved.landmarks === 'boolean') settings.landmarks = saved.landmarks;
} catch { /* Device storage is optional. */ }
controller.setCycle(settings.cycle,performance.now());

let stream = null;
let worker = null;
let starting = false;
let running = false;
let calibrating = false;
let busy = false;
let session = 0;
let bloom = 0;
let lastAnimation = performance.now();
let lastFrame = 0;
let lastResult = 0;
let lastValidFaceAt = null;
let lastVideoTime = -1;
let processingStarted = 0;
let lastDrawnBloom = -1;
let lastPercent = -1;
let toastTimer;
let currentPresentation = '';
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const svgNS = 'http://www.w3.org/2000/svg';
const petals = [];

// Six botanical petals: individual proportions and a gently curved surface.
// Shape follows the same controller opening, so interruption stays continuous.
const petalSpecs = [
  {degrees:-98,art:'a',length:.98,width:.84,delay:0,cup:.13,arch:12,drop:6,bend:-8},
  {degrees:-38,art:'b',length:.92,width:.87,delay:.035,cup:.19,arch:15,drop:12,bend:7},
  {degrees:25,art:'c',length:.97,width:.86,delay:.085,cup:.10,arch:11,drop:9,bend:-5},
  {degrees:87,art:'a',length:.93,width:.90,delay:.11,cup:.16,arch:13,drop:15,bend:6},
  {degrees:149,art:'c',length:1.01,width:.85,delay:.06,cup:.09,arch:10,drop:8,bend:-7},
  {degrees:211,art:'b',length:.95,width:.88,delay:.015,cup:.15,arch:14,drop:5,bend:5},
];
const petalBands = 12;
const petalExtent = 196;
const flowerDefs = $('#flower-svg defs');
for(let band=0;band<petalBands;band++) {
  const clip=document.createElementNS(svgNS,'clipPath');
  clip.id=`petal-band-${band}`;
  clip.setAttribute('clipPathUnits','userSpaceOnUse');
  const rect=document.createElementNS(svgNS,'rect');
  rect.setAttribute('x','-135');
  rect.setAttribute('y',String(-200+band*210/petalBands-.7));
  rect.setAttribute('width','270');
  rect.setAttribute('height',String(210/petalBands+1.4));
  clip.append(rect);flowerDefs.append(clip);
}
for (const [index,spec] of petalSpecs.entries()) {
  const angle=spec.degrees*Math.PI/180;
  const group=document.createElementNS(svgNS,'g');
  group.dataset.petal=String(index+1);
  const bands=[];
  for(let band=0;band<petalBands;band++) {
    const surface=document.createElementNS(svgNS,'g');
    const art=document.createElementNS(svgNS,'use');
    art.setAttribute('href',`#petal-artwork-${spec.art}`);
    art.setAttribute('clip-path',`url(#petal-band-${band})`);
    surface.append(art);group.append(surface);
    bands.push({surface,y:-200+(band+.5)*210/petalBands});
  }
  $(Math.sin(angle)<0?'#petals-back':'#petals-front').append(group);
  petals.push({group,angle,bands,...spec});
}
for (const p of [...petals].sort((a,b)=>Math.sin(a.angle)-Math.sin(b.angle))) p.group.parentNode.append(p.group);

function drawFlower(value) {
  if(Math.abs(value-lastDrawnBloom)<.0005)return;
  lastDrawnBloom=value;
  $('#garden').style.setProperty('--bloom',value.toFixed(3));
  for(const petal of petals) {
    const {group,angle,bands,length,width,delay,cup,arch,drop,bend}=petal;
    const local=clamp((value-delay)/(1-delay),0,1);
    const opened=local*local*(3-2*local);
    const pitch=(1-opened)*Math.PI/2+cup*opened;
    const c=Math.cos(pitch),s=Math.sin(pitch);
    const ca=Math.cos(angle),sa=Math.sin(angle);
    group.setAttribute('transform',`translate(${(5*ca).toFixed(4)} ${(4*sa).toFixed(4)})`);
    for(const {surface,y} of bands) {
      const t=clamp(-y/petalExtent,0,1),v=-y*length;
      const spread=width*(.50+.50*Math.pow(opened,.7));
      const side=bend*t*t*opened;
      const sideSlope=2*bend*t*opened/petalExtent;
      const lift=(-arch*Math.sin(Math.PI*t)+drop*t*t*t)*opened;
      const liftSlope=(-arch*Math.PI*Math.cos(Math.PI*t)+3*drop*t*t)*opened/petalExtent;
      const px=ca*v*c-sa*side;
      const py=.80*sa*v*c-.85*v*s+.80*ca*side+lift;
      const a=-sa*spread,b=.80*ca*spread;
      const dX=-ca*length*c+sa*sideSlope;
      const dY=-.80*sa*length*c+.85*length*s-.80*ca*sideSlope-liftSlope;
      // Short overlapping raster bands follow the petal's curved centreline;
      // no illustrated outline or texture is synthesized by the renderer.
      const matrix=[a,b,dX,dY,px-dX*y,py-dY*y];
      surface.setAttribute('transform',`matrix(${matrix.map(n=>n.toFixed(5)).join(' ')})`);
    }
  }
  $('#flower-head').setAttribute('transform',`translate(290 190) rotate(${(-2-2*value).toFixed(3)})`);
  const reveal=clamp((value-.15)/.6,0,1),centerScale=.25+.75*value;
  $('#flower-center').setAttribute('transform',`scale(${centerScale} ${centerScale*.86})`);
  $('#flower-center').setAttribute('opacity',String(reveal*reveal*(3-2*reveal)));
  const percent=Math.round(value*100);
  if(lastPercent!==percent){$('#bloom-percent').textContent=`绽放 ${percent}%`;lastPercent=percent;}
}

const messages = {
  away: ['HELLO, YOU', '我在这里，等你一会儿。', '给我一个眼神，我们就认识啦。', '小花正在休息'],
  neutral: ['TAKE YOUR TIME', '就这样，安静地陪着你。', '花瓣慢慢合拢，一起休息片刻。', '安静 · 花瓣闭合'],
  gestureHappy: ['A LITTLE SUNSHINE', '看到你比耶，小花开心地盛放。', '握拳让花瓣闭合，移开手回到表情驱动。', '手势 · 比耶开心开花'],
  gestureOpen: ['IN YOUR HANDS', '竖起大拇指，送你一朵小花。', '握拳让花瓣闭合，移开手回到表情驱动。', '手势 · 张掌开花'],
  gestureClose: ['IN YOUR HANDS', '握起拳头，花瓣慢慢合拢。', '比耶或竖大拇指让花朵展开，移开手回到表情驱动。', '手势 · 握拳闭合'],
  happy: ['A LITTLE SUNSHINE', '你的笑容，让小花慢慢展开。', '让这份开心，停留在盛开的花瓣里。', '开心 · 缓慢展开'],
  sad: ['A FLOWER FOR YOU', '小花为你慢慢展开。', '可以轻触叶片领一张灵犀寄语。', '低落线索 · 开花陪伴'],
  angry: ['TAKE YOUR TIME', '先停一停，慢慢来。', '花瓣先展开，再小幅度缓缓开合。', '生气线索 · 小幅开合'],
  open: ['A FLOWER FOR YOU','送你一朵慢慢展开的小花。','做个表情，或握拳让花瓣合拢。','手动 · 缓慢展开'],
  unknown: ['TAKE YOUR TIME', '这次还看不清，慢慢来。', '试着回到自然表情，再做一次。', '表情线索暂不确定'],
  raised: ['I SEE YOUR BROWS', '看到你挑眉、睁大眼睛啦。', '这个动作单独记录，不作为失落开花。', '挑眉／睁眼 · 不触发失落'],
  furrow: ['A SMALL MOVEMENT', '眉毛收紧了，再观察一下。', '仅眉部压低不等同于八字眉，暂不据此开花。', '眉部收紧 · 尚无八字眉组合'],
  calibration: ['NICE TO MEET YOU', '先认识，自然的你。', '正对镜头，放松眉毛和嘴角约 3 秒。', '正在认识你的自然表情'],
};
function present(mood) {
  music.setMood(mood==='gestureHappy'?'happy':mood.startsWith('gesture') ? 'neutral' : mood);
  const light = lightForMood(mood);
  const key = [mood, running, calibrating, autoPaused, manualDemoActive, light].join(':');
  if (key === currentPresentation) return;
  currentPresentation = key;
  $('#garden').dataset.mood = mood;
  for (const button of document.querySelectorAll('[data-card-mood]')) {
    button.setAttribute('aria-pressed',String(button.dataset.cardMood === mood));
  }
  const text = messages[mood];
  $('#message-kicker').textContent = text[0];
  $('#flower-message').textContent = text[1];
  $('#flower-submessage').textContent = text[2];
  $('#flower-status').textContent = text[3];
  $('#flower-status-dot').style.background = lightColors[light];
  $('#flower-status-dot').title = lightLabels[light];
  $('#mode-label').textContent = calibrating ? '自然表情校准' : manualDemoActive ? (running && !autoPaused ? '表情识别中' : '心情演示中') : autoPaused ? '自动回应已暂停' : gestureShowing ? '手势控制中' : running ? '实时陪伴中' : '等待相遇';

}
function setStatus(text, type = '') {
  if ($('#status-text').textContent !== text) $('#status-text').textContent = text;
  const className = `status-line ${type}`;
  if ($('#status-line').className !== className) $('#status-line').className = className;
  const mobileStatus = $('#mobile-camera-status');
  mobileStatus.hidden = type !== 'error' && !(type === 'busy' && (starting || calibrating));
  if (!mobileStatus.hidden && mobileStatus.textContent !== text) mobileStatus.textContent = text;
}
function toast(text) {
  clearTimeout(toastTimer); $('#toast').textContent = text; $('#toast').hidden = false;
  toastTimer = setTimeout(() => { $('#toast').hidden = true; }, 3500);
}
function setSignals(signals = null) {
  for (const key of ['smile', 'frown', 'brow']) {
    $(`#${key}-meter`).value = signals?.[key] || 0;
    $(`#${key}-value`).textContent = signals ? signals[key].toFixed(2) : '—';
  }
}
function updateButtons() {
  for (const button of [$('#start-button'), $('#mobile-camera-button')]) {
    button.disabled = starting;
    button.querySelector('span').textContent = starting ? '正在准备…' : running ? '暂停识别' : '开启摄像头';
    button.querySelector('use').setAttribute('href', running ? '#i-pause' : '#i-camera');
  }
  $('#calibrate-button').disabled = !running;
}
function clearOverlay() { overlayContext.clearRect(0, 0, overlay.width, overlay.height); }
function drawLandmarks(points) {
  clearOverlay();
  if (!settings.landmarks || !points.length) return;
  if (overlay.width !== video.videoWidth || overlay.height !== video.videoHeight) {
    overlay.width = video.videoWidth; overlay.height = video.videoHeight;
  }
  overlayContext.fillStyle = '#deebbd';
  const indices = [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109, 33, 133, 159, 145, 362, 263, 386, 374, 1, 61, 291, 0, 17, 70, 63, 105, 66, 107, 336, 296, 334, 293, 300];
  for (const index of indices) {
    const point = points[index]; if (!point) continue;
    overlayContext.beginPath(); overlayContext.arc(point.x * overlay.width, point.y * overlay.height, 1.6, 0, Math.PI * 2); overlayContext.fill();
  }
  const regions = [
    [[70,63,105,66,107], '#e4c889'], [[336,296,334,293,300], '#e4c889'],
    [[33,160,158,133,153,144,33], '#9acbe1'], [[362,385,387,263,373,380,362], '#9acbe1'],
    [[61,40,37,0,267,270,291,321,314,17,84,91,61], '#e4a8b7'],
  ];
  overlayContext.lineWidth = 1.8;
  for (const [region,color] of regions) {
    overlayContext.strokeStyle=color;overlayContext.beginPath();
    region.forEach((index,i)=>{const p=points[index];if(p)overlayContext[i?'lineTo':'moveTo'](p.x*overlay.width,p.y*overlay.height);});overlayContext.stroke();
  }
}
function beginCalibration() {
  endManualDemo();
  cancelPersonal('重新校准，个人训练采样已取消。');
  resetLabStream('正在校准'); cancelTrial('重新校准，试验取消');
  clearGesture(); calibrating = true; calibrator.reset(); tracker.reset();
  controller.reset(); currentPresentation = '';
  setStatus('请正对镜头，放松眉眼和嘴角，保持约 3 秒。', 'busy');
  present('calibration');
}

function waitForVideo(token) {
  return new Promise((resolve, reject) => {
    const ready = () => {
      if (video.readyState >= 2 && video.videoWidth > 0) { cleanup(); resolve(); }
    };
    const timeout = setTimeout(() => { cleanup(); reject(new Error('摄像头没有返回画面，请重试。')); }, 15000);
    const stale = setInterval(() => { if (token !== session) { cleanup(); reject(new Error('已取消开启。')); } }, 200);
    const cleanup = () => { clearTimeout(timeout); clearInterval(stale); video.removeEventListener('loadeddata', ready); };
    video.addEventListener('loadeddata', ready); ready();
  });
}
function startWorker(token) {
  return new Promise((resolve, reject) => {
    const nextWorker = createStandaloneWorker();
    worker = nextWorker;
    const timeout = setTimeout(() => { reject(new Error('模型准备超时，请刷新后重试。')); }, 45000);
    nextWorker.onerror = () => {
      clearTimeout(timeout);
      if (running && token === session) stopCamera('识别模块运行失败，请重试开启。', true);
      reject(new Error('识别模块加载失败，请检查模型文件和浏览器支持。'));
    };
    nextWorker.onmessage = ({ data }) => {
      if (token !== session) return;
      if (data.type === 'ready') { handsReady=data.handsReady; openCvReady=!!data.expressionReady; if(data.expressionError) console.warn('HSEmotion B2 表情模型未启动',data.expressionError); nextWorker.postMessage({type:'hands',enabled:$('#gesture-enabled').checked}); clearTimeout(timeout); resolve(); }
      if (data.type === 'expression-error') {
        openCvReady=false; tracker.reset(); toast('HSEmotion B2 表情模型中断，已切回原规则。');
        console.warn('HSEmotion B2 表情模型中断',data.message);
      }
      if (data.type === 'hand-error') { handsReady=false; clearGesture(); $('#gesture-status').textContent='手势识别中断，请重启摄像头；表情识别继续'; }
      if (data.type === 'error') {
        clearTimeout(timeout);
        if (running) stopCamera('表情识别暂时中断，请重新开启。', true);
        reject(new Error(`模型加载或运行失败：${data.message}`));
      }
      if (data.type === 'result') {
        busy = false; lastResult = performance.now();
        if (!running) return;
        if (data.time < lastMoodClickAt) return;
        updateGesture(data.hands || [], lastResult);
        const quality = frameQuality(data.landmarks,video.videoWidth,video.videoHeight);
        const signals = data.categories.length && quality.ok ? readSignals(data.categories,data.landmarks,video.videoWidth,video.videoHeight) : null;
        const scores = openCvReady && signals ? data.expression : null;
        setSignals(signals); drawLandmarks(data.landmarks);
        inspectCapture(data,signals,quality,lastResult);
        updateLab(signals, lastResult, quality, lastResult - data.time);
        if (personalCapture) { capturePersonal(signals,lastResult); return; }
        if (calibrating) {
          const reference = scores ? {
            ...signals, openCvSad: scores[OPEN_CV_SAD_INDEX], openCvAngry: scores[OPEN_CV_ANGRY_INDEX],
          } : signals;
          const ready = calibrator.add(reference, data.time);
          if (!signals) setStatus(quality.label, 'busy');
          else setStatus(`放松眉眼，保持自然 · ${Math.round(calibrator.progress * 100)}%`, 'busy');
          if (ready) {
            calibrating = false; tracker.reset(); tracker.stable="neutral";
            setStatus(openCvReady ? '校准完成 · HSEmotion B2 表情模型已启用' : '校准完成 · 正在使用原表情规则'); toast('校准完成。换人时，请让新体验者正对镜头，再点「换人校准」。');
          }
        } else {
          const predictor = personalEnabled && personalModel ? s => {
            const label=predictPersonal(personalModel,personalVector(s,calibrator.baseline)).label;
            return label==='sad'&&browGesture(s,calibrator.baseline,settings.sensitivity,calibrator.noise).raised?'raised':label;
          } : null;
          const state = tracker.sample(signals, calibrator.baseline, settings.sensitivity, data.time, calibrator.noise, predictor, scores);
          const usingOpenCv = !!scores && (!predictor || isComfortMood(state.candidate) || state.candidate === 'sadHint');
          respondLive(state, lastResult, !!signals, usingOpenCv, quality.label);
        }
      }
    };
    nextWorker.postMessage({ type: 'init' });
  });
}

async function startCamera() {
  if (starting || running) return;
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    setStatus(location.protocol === 'file:' ? '请使用较新的 Chrome 或 Edge 打开此 HTML 文件' : '请通过 HTTPS 或 localhost 打开，并使用支持摄像头的浏览器', 'error');
    return;
  }
  if (typeof Worker === 'undefined' || typeof createImageBitmap === 'undefined') {
    setStatus('此浏览器暂不支持识别，请使用较新的 Chrome 或 Edge', 'error'); return;
  }
  const token = ++session;
  starting = true; updateButtons(); setSignals();
  setStatus('请允许使用摄像头…', 'busy');
  try {
    const nextStream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: 'user',frameRate:{ideal:30}, width: { ideal: 1280 }, height: { ideal: 720 } } });
    if (token !== session) { nextStream.getTracks().forEach(track => track.stop()); return; }
    stream = nextStream; video.srcObject = stream;
    stream.getVideoTracks()[0].addEventListener('ended', () => { if (token === session) stopCamera('摄像头已断开，可以重新开启', true); });
    await video.play();
    await waitForVideo(token);
    if (token !== session) return;
    $('#camera-frame').classList.add('has-camera'); $('#camera-placeholder').hidden = true;
    $('#camera-badge').innerHTML = '<i></i> 画面仅在本地';
    setStatus('画面已就绪，正在准备本地识别模型…', 'busy');
    await startWorker(token);
    if (token !== session) return;
    running = true; busy = false; lastFrame = 0; lastResult = performance.now(); lastVideoTime = -1; captureFrame.lastDecoded=-1;
    beginCalibration();
  } catch (error) {
    if (token !== session) return;
    const message = {
      NotAllowedError: '摄像头权限未开启，请在浏览器的网站权限中允许后重试',
      NotFoundError: '没有找到摄像头，你仍可以使用下方演示按钮',
      NotReadableError: '摄像头可能正被其他程序使用，关闭占用后重试',
      OverconstrainedError: '当前摄像头不支持此设置，请换一个摄像头重试',
    }[error.name] || error.message || '摄像头开启失败，请重试。仍可点击心情直接演示';
    stopCamera(message, true);
  } finally { if (token === session) { starting = false; updateButtons(); } }
}
function stopCamera(message = '已暂停，摄像头已关闭', error = false) {
  $("#capture-info").hidden=true; captureLog=[];
  cancelPersonal('摄像头关闭，个人训练采样已取消。');
  if (manualDemoActive) {
    lastManualActionAt = performance.now();
  } else {
    controller.reset();
    sendSerial('STOP');
  }
  resetLabStream('摄像头已关闭'); cancelTrial('摄像头关闭，试验取消');
  clearGesture(); handsReady=false; $('#gesture-status').textContent='开启摄像头后即可使用手势';
  session++; running = false; starting = false; calibrating = false; busy = false;
  if (stream) stream.getTracks().forEach(track => track.stop());
  stream = null; video.pause(); video.srcObject = null;
  worker?.terminate(); worker = null;
  $('#camera-frame').classList.remove('has-camera'); $('#camera-placeholder').hidden = false;
  $('#camera-badge').innerHTML = '<i></i> 摄像头未开启';
  clearOverlay(); setSignals(); tracker.reset();
  setStatus(message, error ? 'error' : ''); updateButtons(); currentPresentation = '';
}
function toggleCamera() {
  stopReplay();
  if (running) stopCamera();
  else startCamera();
}
$('#start-button').addEventListener('click', toggleCamera);
$('#mobile-camera-button').addEventListener('click', toggleCamera);
$('#calibrate-button').addEventListener('click', () => {
  if (!running) return;
  lastMoodClickAt=performance.now();
  lastRecognizedMood=null;lastValidFaceAt=null;captureLog=[];
  if(personalEnabled) {
    personalEnabled=false;personalButtons();
    $('#personal-status').textContent='已暂停个人模型，换回原体验者后可以手动启用。';
  }
  beginCalibration();
});
let manualDemoActive = false, manualClosingUntil = 0;
let lastManualActionAt = 0, lastMoodClickAt = -Infinity;

// A click starts a response immediately. Only fresh, confirmed camera data can replace it.
function respondLive(state, now, valid, usingOpenCv, qualityLabel) {
  if (manualDemoActive && !autoPaused && valid && state.progress === 1 &&
      state.mood === state.candidate && ['happy','sad','sadHint','angry','neutral'].includes(state.mood)) {
    endManualDemo();
  }
  respond(state, now, valid, usingOpenCv, qualityLabel, !manualDemoActive, manualDemoActive);
}
const MANUAL_IDLE_MS = 15000;

function checkManualIdle(now) {
  if (!manualDemoActive || controller.mood === 'neutral') return;
  const lastFace = running ? lastValidFaceAt ?? 0 : 0;
  const idleSince = Math.max(controller.openedAt, lastManualActionAt, lastFace);
  if (now - idleSince < MANUAL_IDLE_MS) return;
  endManualDemo();
  tracker.reset();
  controller.setMood('away', now);
  manualClosingUntil = now + 10000;
  setStatus('小花正在合拢');
}

function endManualDemo() {
  manualClosingUntil = 0;
  if (!manualDemoActive) return false;
  manualDemoActive = false;
  $('#mood-card-feedback').textContent = '已领取名言卡，轻触叶片可换同类名言。';
  return true;
}
for (const button of document.querySelectorAll('[data-card-mood]')) {
  button.addEventListener('click', () => {
    const mood = button.dataset.cardMood;
    const label = flowerCardMoodLabels[mood];
    collectFlowerCard(mood);
    const feedback = $('#mood-card-feedback');
    feedback.hidden = false;
    if (calibrating || personalCapture || trial) {
      feedback.textContent = '已领取「' + label + '」名言卡。当前校准或试验结束后可演示。'; toast(feedback.textContent);
      return;
    }
    stopReplay();
    clearGesture();
    const now = performance.now();
    manualClosingUntil = 0;
    lastManualActionAt = lastMoodClickAt = now;
    tracker.reset();
    controller.setMood(mood, now);
    manualDemoActive = true;
    if (music.preview) {
      music.setMood(mood);
      music.endPreview();
    }
    present(mood);
    feedback.textContent = '正在演示「' + label + '」 · 已领取名言卡。';
    setStatus('正在演示' + label + '的花朵和灯光');
  });
}

function persistSettings() { try { localStorage.setItem('lingxi-public-settings', JSON.stringify(settings)); } catch { /* Optional storage. */ } }
function syncSettings() {
  $('#sensitivity').value = settings.sensitivity;
  $('#sensitivity-value').textContent = settings.sensitivity < 34 ? '较低' : settings.sensitivity > 66 ? '较高' : '适中';
  $('#hold-time').value = settings.cycle; $('#hold-value').textContent = `${settings.cycle} 秒 / 轮`;
  $('#show-landmarks').checked = settings.landmarks; controller.setCycle(settings.cycle,performance.now());
}
$('#sensitivity').addEventListener('input', event => { settings.sensitivity = Number(event.target.value); tracker.reset(); syncSettings(); persistSettings(); });
$('#hold-time').addEventListener('input', event => { settings.cycle = Number(event.target.value); syncSettings(); persistSettings(); });
$('#show-landmarks').addEventListener('change', event => { settings.landmarks = event.target.checked; if (!settings.landmarks) clearOverlay(); persistSettings(); });
for (const name of ['settings', 'about']) {
  const dialog = $(`#${name}-dialog`);
  $(`#${name}-button`).addEventListener('click', () => dialog.showModal());
  dialog.addEventListener('click', event => {
    const r = dialog.getBoundingClientRect();
    if (event.target === dialog && (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom)) dialog.close();
  });
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden && (running || starting)) stopCamera('页面已转到后台，摄像头已自动关闭');
});
window.addEventListener('pagehide', () => {
  endManualDemo();
  stopCamera();
});
let captureLog=[];
function inspectCapture(data,s,q,now){
 const frames=video.getVideoPlaybackQuality?.().totalVideoFrames;
 captureLog.push({now,frames,ok:!!s});
 while(captureLog.length>2 && now-captureLog[0].now>2500)captureLog.shift();
 const first=captureLog[0],span=(now-first.now)/1000,rate=span>.6?(captureLog.length-1)/span:0;
 const fps=span>.6&&frames>first.frames?Math.round((frames-first.frames)/span):'—';
 const xs=data.landmarks.map(p=>p.x);
 const px=xs.length?Math.round((Math.max(...xs)-Math.min(...xs))*video.videoWidth):0;
 const note=!q.ok?q.label:!s?'等待表情数据':px<140?'脸部偏小，请靠近':rate&&rate<3?'识别处理偏慢':calibrating?'保持自然表情':'人脸已入镜';
 $('#capture-info').hidden=false;
 $('#capture-summary').textContent=video.videoWidth+'×'+video.videoHeight+' · '+note+' · 识别 '+(rate?rate.toFixed(1):'—')+' 帧/秒';
 const base=calibrator.baseline;
 const delta=k=>s&&base&&Number.isFinite(base[k])?(s[k]-base[k]).toFixed(3):'—';
 $('#capture-readings').textContent=[
 '视频 '+fps+' 帧/秒 · 单帧处理 '+Math.round(now-data.time)+' ms',
 '脸宽 '+px+' px · 近期有效帧 '+Math.round(100*captureLog.filter(x=>x.ok).length/captureLog.length)+'%',
 '相对自然表情的变化量',
 '眉心靠拢 '+delta('browGather')+' · 眉压低 '+delta('browDown'),
 '内眉上提 '+delta('browUp')+' · 嘴角下垂 '+delta('frown'),
 '眼睑开合 '+delta('eyeOpen')+' · 眉眼间距 '+delta('eyegap'),
 s&&data.expression?'B2 生气 '+Math.round(100*data.expression[0])+'% · 低落 '+Math.round(100*data.expression[5])+'%':'等待模型分数'
 ].join('\n');
}
async function captureFrame(now) {
  if (!running || !worker || busy || video.readyState < 2 || video.currentTime === lastVideoTime) return;
  const decoded=video.getVideoPlaybackQuality?.().totalVideoFrames; if(decoded>0 && decoded===captureFrame.lastDecoded)return;
  if (now - lastFrame < 33) return;
  busy = true; lastFrame = now; processingStarted = now; lastVideoTime = video.currentTime; captureFrame.lastDecoded=decoded;
  const token = session;
  try {
    const frame = await createImageBitmap(video);
    if (!running || token !== session || !worker) { frame.close(); return; }
    worker.postMessage({ type: 'frame', frame, time: now }, [frame]);
  } catch {
    if (token === session) stopCamera('画面处理失败，请重新开启摄像头', true);
  }
}
// The web button and the UNO touch input share the quote-card path.
let flowerCard = null;
let selectedCardMood = null;
const flowerCardMoodLabels = {happy: '开心', sad: '低落', neutral: '平静', angry: '生气'};
const flowerCardMessages = {
  "happy": [
    {
      "id": "01",
      "message": "明月装饰了你的窗子，你装饰了别人的梦。",
      "credit": "卞之琳《断章》",
      "source": "https://epaper.gmw.cn/blqs/html/2016-01/01/nw.D110000blqs_20160101_4-07.htm"
    },
    {
      "id": "02",
      "message": "在康河的柔波里，我甘心做一条水草。",
      "credit": "徐志摩《再别康桥》",
      "source": "https://epaper.gmw.cn/blqs/html/2016-01/01/nw.D110000blqs_20160101_4-07.htm"
    },
    {
      "id": "03",
      "message": "昆明的雨季是明亮的、丰满的，使人动情的。",
      "credit": "汪曾祺《昆明的雨》",
      "source": "https://www.tsinghua.org.cn/info/1023/31317.htm"
    },
    {
      "id": "04",
      "message": "一粒沙里看世界，一朵花里见天堂。",
      "credit": "威廉·布莱克《天真的预言》",
      "source": "https://poets.org/poem/auguries-innocence",
      "original": "To see a World in a Grain of Sand / And a Heaven in a Wild Flower"
    },
    {
      "id": "05",
      "message": "美的事物是永恒的喜悦，它的可爱与日俱增，永不消逝。",
      "credit": "约翰·济慈《恩底弥翁》",
      "source": "https://poets.org/poem/endymion-book-i-thing-beauty-joy-ever",
      "original": "A thing of beauty is a joy for ever: / Its loveliness increases; it will never pass into nothingness"
    }
  ],
  "sad": [
    {
      "id": "06",
      "message": "大海啊！哪一颗星没有光？哪一朵花没有香？",
      "credit": "冰心《繁星·一三一》",
      "source": "http://word.baidu.com/view/59150d4f4cd7c1c708a1284ac850ad02de8007cb.html"
    },
    {
      "id": "07",
      "message": "我依然固执地铺平失望的灰烬，用美丽的雪花写下：相信未来。",
      "credit": "食指《相信未来》",
      "source": "http://www.wenming.cn/zgwmw_ysp/ysp_dt/ld/202005/t20200520_5584135.shtml"
    },
    {
      "id": "08",
      "message": "世界以痛吻我，要我报之以歌。",
      "credit": "罗宾德拉纳特·泰戈尔《飞鸟集》",
      "source": "https://www.gutenberg.org/cache/epub/6524/pg6524-images.html",
      "original": "The world has kissed my soul with its pain, asking for its return in songs."
    },
    {
      "id": "09",
      "message": "万物皆有裂痕，那是光照进来的地方。",
      "credit": "莱昂纳德·科恩《颂歌》",
      "source": "https://qz.com/835076/leonard-cohens-anthem-the-story-of-the-line-there-is-a-crack-in-everything-thats-how-the-light-gets-in",
      "original": "There is a crack, a crack in everything. / That's how the light gets in."
    },
    {
      "id": "10",
      "message": "生活总会把每个人打碎，后来许多人在破碎处变得更坚强。",
      "credit": "欧内斯特·海明威《永别了，武器》",
      "source": "https://www.sparknotes.com/lit/farewell/quotes/page/4/",
      "original": "The world breaks every one and afterward many are strong at the broken places."
    },
    {
      "id": "11",
      "message": "如果冬天来了，春天还会远吗？",
      "credit": "珀西·比希·雪莱《西风颂》",
      "source": "https://poets.org/poem/ode-west-wind",
      "original": "If Winter comes, can Spring be far behind?"
    },
    {
      "id": "12",
      "message": "希望长着羽毛，栖息在灵魂里。",
      "credit": "艾米莉·狄金森《希望是长着羽毛的东西》",
      "source": "https://poets.org/poem/hope-thing-feathers-254",
      "original": "Hope is the thing with feathers / That perches in the soul"
    },
    {
      "id": "13",
      "message": "在隆冬之中，我终于发现，身上有一个不可战胜的夏天。",
      "credit": "阿尔贝·加缪《重返蒂帕萨》",
      "source": "https://nl.wikiquote.org/wiki/Albert_Camus",
      "original": "Au milieu de l'hiver, j'apprenais enfin qu'il y avait en moi un été invincible."
    }
  ],
  "neutral": [
    {
      "id": "14",
      "message": "慢慢走，欣赏啊！",
      "credit": "朱光潜《谈美》",
      "source": "https://www.aisixiang.com/data/50775.html"
    },
    {
      "id": "15",
      "message": "我常想在纷扰中寻出一点闲静来。",
      "credit": "鲁迅《朝花夕拾·小引》",
      "source": "https://www.google.com/search?q=https://zh.wikisource.org/wiki/%E6%9C%9D%E8%8A%B1%E5%A4%95%E6%8B%BE/%E5%B0%8F%E5%BC%95"
    },
    {
      "id": "16",
      "message": "我且受用这无边的荷香月色好了。",
      "credit": "朱自清《荷塘月色》",
      "source": "https://www.google.com/search?q=https://zh.wikisource.org/wiki/%E8%8D%B7%E5%A1%98%E6%9C%88%E8%89%B2"
    },
    {
      "id": "17",
      "message": "泡一碗浓茶，向院子一坐，看很高很高的碧绿的天色。",
      "credit": "郁达夫《故都的秋》",
      "source": "http://paper.people.com.cn/rmrbhwb/html/2014-10/14/content_1487525.htm"
    },
    {
      "id": "18",
      "message": "湖是风景中最美、最有表情的姿容，它是大地的眼睛。",
      "credit": "亨利·戴维·梭罗《瓦尔登湖》",
      "source": "https://etc.usf.edu/lit2go/90/walden-or-life-in-the-woods/1563/the-ponds/",
      "original": "A lake is the landscape's most beautiful and expressive feature. It is earth's eye"
    }
  ],
  "angry": [
    {
      "id": "19",
      "message": "最强大的两位战士，是耐心与时间。",
      "credit": "列夫·托尔斯泰《战争与和平》",
      "source": "https://www.goodreads.com/author/quotes/128382.Leo_Tolstoy",
      "original": "The two most powerful warriors are patience and time."
    },
    {
      "id": "20",
      "message": "平息愤怒最好的良药，是稍作停顿。",
      "credit": "塞内卡《论愤怒》",
      "source": "https://wist.info/author/seneca-the-younger/",
      "original": "The greatest remedy for anger is delay."
    }
  ]
};
const lastFlowerCardQuote = new Map();
function drawFlowerCardQuote(mood) {
  const group = Object.hasOwn(flowerCardMessages, mood) ? mood : 'neutral';
  const pool = flowerCardMessages[group];
  const previous = lastFlowerCardQuote.get(group);
  const choices = pool.filter(quote => quote !== previous);
  const picked = choices[Math.floor(Math.random() * choices.length)];
  lastFlowerCardQuote.set(group, picked);
  return picked;
}
function renderGardenCardLink() {
  for (const link of document.querySelectorAll('[data-garden-card-link]')) {
    link.hidden = false;
    link.textContent = flowerCard ? '查看名言卡' : '去领名言卡';
  }
}
function formatFlowerCardQuote(quote) {
  const punctuation = /[，。！？：、]/;
  const clauses = quote.match(/[^，。！？：、]+[，。！？：、]*/g) || [quote];
  const longestClause = Math.max(...clauses.map(clause => clause.length));
  const length = quote.length <= 12 && longestClause <= 6 ? 'short'
    : longestClause > 8 || quote.length > 18 ? 'long' : 'medium';
  const width = length === 'short' ? 6 : length === 'medium' ? 8 : 10;
  const lines = [];
  let remaining = quote;
  while (remaining.length > width) {
    let cut = width;
    for (let i = width - 1; i >= width - 4; i--) {
      if (punctuation.test(remaining[i])) {
        cut = i + 1;
        break;
      }
    }
    if (cut === width && punctuation.test(remaining[cut])) cut--;
    lines.push(remaining.slice(0, cut));
    remaining = remaining.slice(cut);
  }
  return {length, text: [...lines, remaining].join('\n')};
}
function renderFlowerCard() {
  renderGardenCardLink();
  const card = flowerCard;
  const title = $('#flower-card-title');
  const date = $('#flower-card-date');
  const message = $('#flower-card-message');
  const credit = $('#flower-card-credit');
  const source = $('#flower-card-source');
  title.textContent = card ? '灵犀寄语' : '灵犀花境';
  date.hidden = credit.hidden = !card;
  const moodBadge = $('#flower-card-mood');
  const formatted = card ? formatFlowerCardQuote(card.message) : null;
  $('#flower-card-screen').dataset.mood = card?.mood || '';
  moodBadge.hidden = !card;
  moodBadge.textContent = card ? flowerCardMoodLabels[card.mood] : '';
  message.dataset.length = formatted?.length || 'short';
  message.textContent = formatted?.text || '随时领一句话';
  $('#flower-card-claim').firstChild.textContent = card ? '换一张名言卡 ' : '领取名言卡 ';
  $('#flower-card-status').textContent = card
    ? '已领取名言卡，可以继续阅读或领取下一张。'
    : '点击按钮或轻触实体叶片，即可领一张名言卡。';
  if (!card) return;
  date.dateTime = card.dateTime;
  date.textContent = card.dateTime.replaceAll('-', '.');
  source.href = card.source;
  source.textContent = card.credit;
  source.title = card.original ? '译句原文：' + card.original : '';
}
function collectFlowerCard(preferredMood) {
  if (manualDemoActive) lastManualActionAt = performance.now();
  if (Object.hasOwn(flowerCardMessages, preferredMood)) selectedCardMood = preferredMood;
  const detectedMood = gestureShowing === 'happy' ? 'happy' : lastRecognizedMood;
  const mood = selectedCardMood ?? (Object.hasOwn(flowerCardMessages, detectedMood) ? detectedMood : 'neutral');
  const now = new Date();
  const pad = value => String(value).padStart(2, '0');
  flowerCard = {
    dateTime: [now.getFullYear(), pad(now.getMonth()+1), pad(now.getDate())].join('-'),
    mood,
    ...drawFlowerCardQuote(mood)
  };
  if (serialDisplayReady) pendingDisplayCard = flowerCard;
  renderFlowerCard();
}
$('#flower-card-claim').addEventListener('click', () => collectFlowerCard());
function animate(now) {
  checkManualIdle(now);
  const dt = Math.min(100, now - lastAnimation); lastAnimation = now;
  if (!manualDemoActive && gestureShowing && (!gestureAllowed() || !gestureTracker.active(now))) {
    clearGesture();
    controller.setMood('away', now);
  }
  const target = controller.tick(now);
  bloom = reducedMotion.matches ? (['sad','angry','happy','open'].includes(controller.mood)?1:0) : target;
  drawFlower(bloom);
  $('#hardware-opening').textContent = `${Math.round(target*100)}%`;
  const mood = calibrating ? 'calibration' : !manualDemoActive && gestureShowing
    ? (gestureShowing === 'happy' ? 'gestureHappy' : gestureShowing === 'open' ? 'gestureOpen' : 'gestureClose')
    : controller.mood;
  serialTick(now, mood);
  present(mood);
  if (running) {
    if ((busy && now - processingStarted > 12000) || (!busy && now - lastResult > 15000)) stopCamera('识别响应超时，请重新开启摄像头', true);
    else captureFrame(now);
  }
  requestAnimationFrame(animate);
}
const micro = new MicroTracker();
let autoPaused = false, replayTimer = null, replayStart = 0;
let lastRecognizedMood = null;
let lastLabTime = 0, lastLogTime = 0, recording = false, logRows = [], eventHistory = [], chartHistory = [], trial = null, trials = [];
let labSource = 'camera', currentTrialId = 0;
let port = null, serialReader = null, serialWriter = null, serialReady = false, serialBusy = false, serialLast = 0, serialAck = 0, serialClosing = false;
let serialRgbReady = false, serialDisplayReady = false;
let pendingDisplayCard = null;
const lightMoods = {happy:'HAPPY', gestureHappy:'HAPPY', sad:'SAD', angry:'ANGRY', neutral:'NEUTRAL'};
const lightColors = { ANGRY:'#315dcc', HAPPY:'#81c8f9', SAD:'#d7aa29', NEUTRAL:'#659b67', OFF:'#7d95ac' };
const lightLabels = { ANGRY:'RGB · 蓝色', HAPPY:'RGB · 浅蓝色', SAD:'RGB · 黄色', NEUTRAL:'RGB · 绿色', OFF:'RGB 灯关闭' };
function lightForMood(mood) {
  return lightMoods[mood] || 'OFF';
}
const rowNodes = {};
for (const a of ACTIONS) {
  const row = document.createElement('div'); row.className = 'channel'; row.style.setProperty('--signal', a.color);
  row.innerHTML = `<span>${a.label}</span><div class="channel-track"><i></i><b></b></div><output>—</output>`;
  $('#action-channels').append(row); rowNodes[a.key] = row;
  const option = document.createElement('option'); option.value = a.key; option.textContent = a.label; $('#chart-channel').append(option);
}
$('#chart-channel').value = 'browDown';
function resetLabStream(label) {
  lastValidFaceAt = null;
  clearGesture();
  micro.reset(); lastLabTime = 0; chartHistory = []; 
  $('#source-tag').textContent = label; $('#lab-fps').textContent = '—'; $('#lab-latency').textContent = '—'; $('#lab-quality').textContent = '未采集';
  for (const row of Object.values(rowNodes)) { row.classList.remove('active'); row.querySelector('i').style.width = '0%'; row.querySelector('output').textContent = '—'; }
  $('#decision-progress').style.width = '0%'; $('#decision-reason').textContent = label; drawChart();
  $('#recognition-state').textContent = label;
  $('#recognition-state').dataset.state = 'away';
  $('#recognition-detail').textContent = '识别结果与花朵动作分别显示';
}
function cancelTrial(reason) { if (trial) { trial = null; $('#trial-status').textContent = reason; } }
const FACE_DROPOUT_GRACE_MS = 500;
function respond(state, now, valid, usingOpenCv = false, qualityLabel = '', driveFlower = true, previewing = false) {
  if (valid) lastValidFaceAt = now;
  const faceGrace = isComfortMood(controller.mood) ? CALM_CONFIRM_MS : FACE_DROPOUT_GRACE_MS;
  const briefDropout = !valid && lastValidFaceAt !== null && now - lastValidFaceAt < faceGrace;
  if (driveFlower && !valid && !briefDropout && lastValidFaceAt !== null) {
    lastValidFaceAt = null;
    lastRecognizedMood = null;
    tracker.reset();
  }
  const recognizedMood = state.mood === 'sadHint' ? 'sad' : state.mood;
  if (valid && driveFlower) lastRecognizedMood = recognizedMood;
  const evidence = state.channels?.filter(c=>['browEight','browGather','frown'].includes(c.key)).sort((a,b)=>b.delta/b.threshold-a.delta/a.threshold)[0];
  const sad = state.candidate === 'sad';
  const hint = state.candidate === 'sadHint';
  const angry = state.candidate === 'angry';
  const checking = sad || hint || angry;
  const raised = state.candidate === 'raised';
  const furrow = state.candidate === 'furrow';
  const uncertain = state.candidate === 'unknown';
  const confirmingCalm = state.candidate === 'neutral' && isComfortMood(recognizedMood);
  const recognition = confirmingCalm ? '正在确认平静' : angry ? '检测到生气表情线索' : sad ? '检测到低落表情线索' : hint ? '检测到较弱的低落线索' :
    raised ? '挑眉／睁大眼' : furrow ? '眉部收紧' : uncertain ? '表情暂不确定' :
    state.candidate === 'happy' ? '检测到微笑' : '自然表情';
  $('#recognition-state').textContent = valid ? recognition : '未获得有效人脸';
  $('#recognition-state').dataset.state = valid ? (hint ? 'sad' : state.candidate) : 'away';
  const progress = Math.round(state.progress * 100);
  $('#recognition-detail').textContent = !valid ? '检查入镜与姿态提示' : usingOpenCv ?
    'HSEmotion B2 模型与眉眼、嘴角线索 · ' + progress + '% 持续确认' : evidence ?
    evidence.label + ' Δ' + evidence.delta.toFixed(3) + ' / 阈值 ' + evidence.threshold.toFixed(3) : '正在观察面部变化';
  if (valid && !usingOpenCv && personalEnabled && personalModel && running) {
    $('#recognition-detail').textContent = '个人训练模型 · ' + (personalNames[state.candidate] || '正在观察') + ' · ' + progress + '% 持续确认';
  }
  const controlNote = autoPaused ? '自动回应已暂停' : null;
  let responseNote = recognition;
  if (briefDropout) responseNote = '暂时没看清人脸 · 小花继续回应';
  else if (!valid) responseNote = qualityLabel || '请让整张脸正对镜头';
  else if (confirmingCalm) responseNote = '正在确认平静 · 小花继续回应';
  else if (recognizedMood === 'sad') responseNote = '低落线索已确认 · 小花自动展开';
  else if (recognizedMood === 'angry') responseNote = '生气线索已确认 · 小花先展开，再小幅开合';
  else if (checking) responseNote += ' · 正在确认';
  setStatus(controlNote || responseNote, !valid || (checking && state.progress < 1) ? 'busy' : '');
  $('#decision-progress').style.width = `${valid ? Math.round(state.progress*100) : 0}%`;
  if (!driveFlower) {
    $('#decision-reason').textContent = previewing ? (controlNote || '正在回应所选心情，确认表情后会自动跟随。') : '合成序列只更新识别数据。';
    return;
  }
  if (gestureShowing) { setStatus(gestureShowing==='happy'?'手势 · 比耶开心开花，表情识别继续':gestureShowing==='open'?'手势 · 竖大拇指开花，表情识别继续':'手势 · 握拳闭合，表情识别继续'); $('#decision-reason').textContent='手势优先控制开合；移开手约 1 秒后恢复表情驱动。'; return; }
  if (autoPaused) {
    $('#decision-reason').textContent = '自动回应已暂停，仍可领取名言卡。';
    return;
  }
  if (!valid) {
    if (!briefDropout) controller.setMood('away', now);
    $('#decision-reason').textContent = briefDropout ? '短暂看不清人脸，小花继续当前动作。' : '请回到镜头正面，小花会重新观察。';
    return;
  }
  controller.setMood(recognizedMood, now);
  $('#decision-reason').textContent = isComfortMood(controller.mood) ? '小花自动展开，名言卡可随时领取。' :
    checking ? '正在确认表情线索。' :
    recognizedMood === 'happy' ? '开心线索已确认，小花约 4 秒缓慢展开。' : '小花会慢慢合拢。';
}
function updateLab(signals, now, quality, latency = 0, source = 'camera') {
  const dt = lastLabTime ? now-lastLabTime : 0; lastLabTime = now; labSource = source;
  $('#source-tag').textContent = source === 'synthetic' ? '算法演示 · 合成系数' : calibrating ? '摄像头 · 正在校准' : '摄像头 · 实时数据';
  $('#lab-fps').textContent = dt > 0 ? (1000/dt).toFixed(1) : '—';
  $('#lab-latency').textContent = source === 'synthetic' ? '—' : Math.round(latency);
  $('#lab-quality').textContent = quality.label;
  const sample = micro.sample(calibrating ? null : signals, source === 'synthetic' ? {} : calibrator.baseline || {}, source === 'synthetic' ? {} : calibrator.noise, now, settings.sensitivity);
  for (const ch of sample.channels) {
    const row = rowNodes[ch.key]; row.classList.toggle('active', ch.active);
    row.querySelector('i').style.width = `${clamp(ch.delta)*100}%`;
    row.querySelector('b').style.left = `${clamp(ch.threshold)*100}%`;
    row.querySelector('output').textContent = ch.delta.toFixed(2);
  }
  if (!signals) for (const row of Object.values(rowNodes)) { row.classList.remove('active'); row.querySelector('output').textContent = '—'; row.querySelector('i').style.width = '0%'; }
  chartHistory.push({ time: now, channels: sample.channels }); chartHistory = chartHistory.filter(p => now-p.time <= 8000);
  drawChart();
  const active = sample.channels.filter(c => c.active).map(c => c.label);
  $('#action-readout').textContent = !signals ? '有效采集暂时中断，未完成事件已丢弃。' : calibrating ? '建立个人参考中，请放松眉眼。' : active.length ? `当前动作：${active.join('、')}；放松后确认短时事件。` : '当前未超过动作阈值。';
  for (const e of sample.events) {
    const event = { ...e, source }; eventHistory.unshift(event); eventHistory = eventHistory.slice(0,100);
    if (trial) trial.events.add(e.key);
  }
  if (sample.events.length) renderEvents();
  if (trial) {
    trial.frames++; if (signals) trial.valid++;
    if (controller.target > 0) trial.opened = true;
    $('#trial-status').textContent = `真实试验 ${trial.id} · 剩余 ${Math.max(0,Math.ceil((trial.end-now)/1000))} 秒`;
    if (now >= trial.end) finishTrial();
  }
  if (recording && (now-lastLogTime >= 95 || sample.events.length)) {
    lastLogTime = now;
    logRows.push({ time_ms: Math.round(now), source, trial: trial?.id || '', valid: !!signals, quality: quality.label, sensitivity: settings.sensitivity, mode: 'auto', flower_target: controller.target, events: sample.events.map(e=>e.key).join('|'), ...Object.fromEntries(sample.channels.flatMap(c => [[c.key+'_raw',c.raw.toFixed(4)],[c.key+'_delta',c.delta.toFixed(4)],[c.key+'_threshold',c.threshold.toFixed(4)]])) });
    if (logRows.length >= 12000) { recording = false; $('#record-button').textContent = '继续记录'; }
    $('#record-status').textContent = `${recording ? '记录中' : '已达容量上限'} · ${logRows.length} 行 / 12000 · 不含画面`;
  }
}
function renderEvents() {
  $('#lab-count').textContent = eventHistory.length;
  $('#event-list').replaceChildren();
  if (!eventHistory.length) { const li = document.createElement('li'); li.className = 'empty'; li.textContent = '还没有动作事件'; $('#event-list').append(li); }
  for (const e of eventHistory.slice(0,8)) {
    const li = document.createElement('li'); const title = document.createElement('span'), detail = document.createElement('small');
    title.textContent = `${e.label} · ${e.duration}ms`; detail.textContent = `峰值 Δ${e.peak.toFixed(2)} · ${e.source === 'synthetic' ? '合成' : '摄像头'}`; li.append(title,detail); $('#event-list').append(li);
  }
}
function drawChart() {
  const c = $('#signal-chart'), ctx = c.getContext('2d'), w=c.width, h=c.height;
  ctx.clearRect(0,0,w,h); ctx.strokeStyle='#d9e5ef'; ctx.lineWidth=1;
  for(let i=1;i<4;i++){ctx.beginPath();ctx.moveTo(0,i*h/4);ctx.lineTo(w,i*h/4);ctx.stroke();}
  const key=$('#chart-channel').value, end=chartHistory.at(-1)?.time || 0;
  for (const threshold of [true,false]) {
    ctx.beginPath();ctx.strokeStyle=threshold?'#537a9b':ACTIONS.find(a=>a.key===key).color;ctx.lineWidth=threshold?1.5:3;ctx.setLineDash(threshold?[6,5]:[]);let pen=false;
    for(const p of chartHistory){const ch=p.channels.find(a=>a.key===key);if(!ch){pen=false;continue;}const x=w-(end-p.time)/8000*w,y=h-12-clamp(threshold?ch.threshold:ch.delta)*(h-24);if(pen)ctx.lineTo(x,y);else ctx.moveTo(x,y);pen=true;}ctx.stroke();
  }ctx.setLineDash([]);
}
$('#chart-channel').addEventListener('change',drawChart);
$('#clear-events').addEventListener('click',()=>{eventHistory=[];renderEvents();});
function resumeAutomatic() {
  clearGesture();
  cancelPersonal('已切换控制，个人训练采样取消。');
  const endedDemo = endManualDemo();
  autoPaused = false;
  tracker.reset();
  if (endedDemo) {
    const now = performance.now();
    controller.setMood('away', now);
    if (!running) {
      manualClosingUntil = now + 10000;
      setStatus('演示已结束');
    }
  } else {
    controller.reset();
  }
  $('#auto-pause').textContent = '暂停自动回应';
  $('#auto-pause').setAttribute('aria-pressed', 'false');
  $('#decision-reason').textContent = running ? '已恢复表情驱动，重新观察持续变化。' : '开启摄像头后可使用表情驱动。';
  updateButtons();
}
$('#resume-automatic').addEventListener('click',resumeAutomatic);
$('#auto-pause').addEventListener('click',()=>{clearGesture();cancelPersonal('自动控制已切换，个人采样取消。');endManualDemo();autoPaused=!autoPaused;controller.reset();tracker.reset();$('#auto-pause').textContent=autoPaused?'恢复自动回应':'暂停自动回应';$('#auto-pause').setAttribute('aria-pressed',String(autoPaused));$('#decision-reason').textContent=autoPaused?'已暂停自动回应。':'已恢复，重新观察。';sendSerial('STOP');});
function stopReplay(){if(replayTimer){clearInterval(replayTimer);replayTimer=null;$('#replay-button').disabled=false;micro.reset();}}
$('#replay-button').addEventListener('click',()=>{
  if (running || starting) stopCamera('已切换算法演示，摄像头关闭');
  endManualDemo();
  cancelTrial('算法演示不参与真人试验');stopReplay();calibrating=false;autoPaused=false;$('#auto-pause').textContent='暂停自动回应';$('#auto-pause').setAttribute('aria-pressed','false');controller.reset();tracker.reset();resetLabStream('算法演示');replayStart=performance.now();$('#replay-button').disabled=true;
  replayTimer=setInterval(()=>{const now=performance.now(),t=now-replayStart;const s=readSignals([]);
    if(t>900&&t<1100)s.blinkL=s.blinkR=.8;
    if(t>1800&&t<3900){s.browDown=s.brow=.35;s.browUp=.22;}
    if(t>4800&&t<6000)s.smileL=s.smileR=s.smile=.55;
    updateLab(s,now,{ok:true,label:'合成输入 · 非摄像头'},0,'synthetic');respond(tracker.sample(s,{},settings.sensitivity,now),now,true,false,'',false);
    if(t>=8000){stopReplay();controller.reset();$('#source-tag').textContent='算法演示已结束';$('#decision-reason').textContent='合成序列结束。开启摄像头，开始真实试用。';}
  },33);updateButtons();
});
$('#record-button').addEventListener('click',()=>{if(logRows.length>=12000){toast('记录已满，请导出后刷新开始下一组。');return;}recording=!recording;$('#record-button').textContent=recording?'停止记录':'继续记录';$('#record-status').textContent=`${recording?'记录中':'记录暂停'} · ${logRows.length} 行 · 不含画面`;});
$('#trial-button').addEventListener('click',()=>{
  if(personalCapture){toast('请先完成或取消个人训练。');return;}
  if(!running||calibrating){toast('请先开启摄像头并完成校准，再做真实试验。');return;}if(trial)return;
  endManualDemo();
  trial={id:++currentTrialId,start:performance.now(),end:performance.now()+5000,label:$('#trial-label').value,mode:'auto',sensitivity:settings.sensitivity,baseline:{...calibrator.baseline},noise:{...calibrator.noise},note:$('#trial-note').value,events:new Set(),valid:0,frames:0,opened:false};
  micro.reset();tracker.reset();controller.reset();autoPaused=false;$('#auto-pause').textContent='暂停自动回应';$('#auto-pause').setAttribute('aria-pressed','false');
});
function finishTrial(){
  const t=trial;trial=null;
  const validRatio=t.valid/Math.max(1,t.frames);const detected=t.label==='neutral'?!t.opened:t.label==='smileL'?(t.events.has('smileL')||t.events.has('smileR')):t.label==='blinkL'?(t.events.has('blinkL')||t.events.has('blinkR')):t.events.has(t.label);
  const result=validRatio<.8?'有效帧不足':t.label==='neutral'?(detected?'本次未开花':'观察到开花目标'):detected?'本次动作命中':'未检出完整事件';
  trials.push({...t,events:[...t.events],validRatio,result});if(trials.length>100)trials.shift();
  $('#trial-status').textContent=`试验 ${t.id} 完成 · ${result} · 有效帧 ${Math.round(validRatio*100)}%`;
  const line=document.createElement('p');line.textContent=`#${t.id} ${t.label} / ${t.mode} · ${result} · ${t.note}`;$('#trial-results').prepend(line);
}
$('#export-button').addEventListener('click',()=>{
  if(!logRows.length&&!trials.length&&!eventHistory.length){toast('请先记录系数或完成一次真实试验。');return;}
  const records=[...logRows.map(r=>({kind:'sample',...r})),...eventHistory.map(e=>({kind:'event',source:e.source,time_ms:e.time,event:e.key,duration_ms:e.duration,peak_delta:e.peak,threshold:e.threshold})),...trials.map(t=>({kind:'trial',trial:t.id,source:'camera',expected:t.label,mode:t.mode,sensitivity:t.sensitivity,valid_ratio:t.validRatio,result:t.result,events:t.events.join('|'),note:t.note,baseline:JSON.stringify(t.baseline),noise:JSON.stringify(t.noise)}))];
  const keys=[...new Set(records.flatMap(Object.keys))],cell=v=>'"'+String(v??'').replace(/^([=+@\-])/,'\'$1').replaceAll('"','""')+'"';
  const csv='\uFEFF'+[keys.map(cell).join(','),...records.map(r=>keys.map(k=>cell(r[k])).join(','))].join('\r\n');
  const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'})),a=document.createElement('a');a.href=url;a.download='Bloom-v2-experiment.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);
});
let touchReceived = 0;
function receiveTouch() {
  if (!serialReady) return;
  touchReceived++;
  collectFlowerCard();
  $('#touch-status').textContent = '已触摸 ' + touchReceived + ' 次 · 已换成另一张「' + flowerCardMoodLabels[flowerCard.mood] + '」名言卡';
}
async function sendSerial(command){
  if(!serialWriter||serialBusy||serialClosing)return;
  const writer = serialWriter;
  serialBusy=true;
  try {
    const now = performance.now();
    if (command.startsWith('OPEN ')) controller.recordServoTarget(now, Number.parseInt(command.slice(5), 10) / 100);
    else if (command === 'STOP') controller.recordServoTarget(now, null);
    await writer.write(new TextEncoder().encode(command + '\n'));
  }
  catch{if(writer===serialWriter) disconnectSerial('写入失败，连接已关闭；请检查 USB 后重连');}
  finally{serialBusy=false;}
}
function serialTick(now, mood){
  if(!port||!serialReady||serialClosing)return;
  if(document.hidden)return;
  if(now-serialAck>3000)$('#serial-status').textContent='暂未收到控制板应答，正在继续尝试；请检查 USB 和供电';
  if(now-serialLast<100)return;serialLast=now;
  if (serialDisplayReady && pendingDisplayCard && !serialBusy) {
    const card = pendingDisplayCard;
    pendingDisplayCard = null;
    sendSerial('CARD ' + card.dateTime + ' ' + card.id);
    $('#display-status').textContent = '已发往实体屏 · 灵犀寄语 #' + card.id;
    return;
  }
  if (now < manualClosingUntil && controller.mood === 'away') {
    sendSerial(serialRgbReady ? 'OPEN 0\nLIGHT OFF' : 'OPEN 0');
    return;
  }
  const canDrive = !personalCapture && !calibrating && (manualDemoActive || running && !autoPaused);
  if (replayTimer || !canDrive) {
    sendSerial('STOP');
    return;
  }
  const opening = 'OPEN ' + Math.round(controller.target * 100);
  const light = lightForMood(mood);
  sendSerial(serialRgbReady ? opening + '\nLIGHT ' + light : opening);
}
async function disconnectSerial(reason='控制板已断开 · 可重新连接'){
  if(serialClosing)return;serialClosing=true;serialReady=false;serialRgbReady=false;
  controller.servo = null;
  $('#rgb-status').hidden = true;
  if (serialDisplayReady) $('#display-status').textContent = '实体屏已断开';
  serialDisplayReady = false;
  pendingDisplayCard = null;
  $('#serial-status').textContent=reason;
  renderGardenCardLink();
  const r=serialReader,w=serialWriter,p=port;serialReader=null;serialWriter=null;port=null;
  try{await r?.cancel();}catch{}try{r?.releaseLock();}catch{}try{w?.releaseLock();}catch{}try{await p?.close();}catch{}
  serialClosing=false;$('#serial-connect').disabled=false;$('#serial-disconnect').disabled=true;
}
// Keep hardware feedback concise on stage, with full diagnostics directly below.
const hardwareLabel = $('.hardware-quick a span');
const hardwareLink = $('.hardware-quick a');
function reflectDevice() {
  const late = $('#serial-status').textContent.startsWith('暂未收到');
  hardwareLabel.textContent = late ? '等待应答' : serialReady ? '实体花已连接' : port ? '连接中…' : '实体花';
  hardwareLink.dataset.ready = String(serialReady && !late);
  hardwareLink.title = $('#serial-status').textContent;
}
new MutationObserver(reflectDevice).observe($('#serial-status'),{childList:true,subtree:true,characterData:true});
$('#serial-disconnect').addEventListener('click',async()=>{await sendSerial('STOP');await disconnectSerial();});
$('#serial-connect').addEventListener('click',async()=>{
  if(!navigator.serial||!isSecureContext){toast('USB 串口请用桌面 Chrome / Edge，在 localhost 或 HTTPS 打开。');return;}
  $('#serial-connect').disabled=true;
  let connectedPort;
  let disconnectReason;
  try{
    connectedPort=await navigator.serial.requestPort();
    await connectedPort.open({baudRate:115200});
    port=connectedPort;
    serialWriter=port.writable.getWriter();serialReader=port.readable.getReader();$('#serial-disconnect').disabled=false;$('#serial-status').textContent='串口已打开，等待单舵机固件握手…';
    setTimeout(()=>{if(port===connectedPort&&!serialReady){disconnectSerial('没有收到匹配固件握手，请上传配套 UNO 程序后重连');}},8000);
    const reader=serialReader;const decoder=new TextDecoder();let buffer='';
    while(port===connectedPort){
      const {value,done}=await reader.read();
      if(done || port!==connectedPort)break;
      buffer+=decoder.decode(value,{stream:true});
      const lines=buffer.split('\n');
      buffer=lines.pop().slice(-256);
      for(const raw of lines){
        const line=raw.trim();
        if(line==='BLOOM1 READY'){
          serialReady = true;
          serialAck = performance.now();
          controller.connectServo(serialAck);
          $('#serial-status').textContent='单舵机固件已连接 · 等待指令应答';
          $('#rgb-status').hidden=false;
          $('#rgb-status').textContent='RGB · 等待控制板报告灯光功能';
          renderGardenCardLink();
        }else if(line==='BLOOM1 RGB'){
          serialRgbReady=true;
          $('#rgb-status').hidden=false;
          $('#rgb-status').textContent='RGB · 控制板支持灯光';
        }else if(line==='OK LIGHT'){
          serialAck=performance.now();
          const status=$('#rgb-status');
          const message='RGB · UNO 已接收灯光指令';
          if(status.textContent!==message)status.textContent=message;
        }else if(line==='ERR LIGHT'){
          $('#rgb-status').textContent='RGB · UNO 未接受灯光指令';
        }else if(line==='BLOOM1 CARD'){
          serialDisplayReady=true;
          pendingDisplayCard=flowerCard;
          $('#display-status').hidden=false;
          $('#display-status').textContent='实体屏已连接 · 轻触叶片可领名言卡';
        }else if(/^OK CARD (0[1-9]|1[0-9]|20)$/.test(line)){
          $('#display-status').textContent='实体屏已接收 · 灵犀寄语 #'+line.slice(8);
        }else if(line==='ERR CARD'){
          $('#display-status').textContent='实体屏没有接受这张卡 · 请检查网页与程序版本';
        }else if(line==='TOUCH'){
          receiveTouch();
        }else if(line==='BLOOM4 READY'){
          $('#serial-status').textContent='检测到旧四路固件，请上传新版单舵机 UNO 程序';
        }else if(line.startsWith('OK')){
          serialAck=performance.now();$('#serial-status').textContent=serialRgbReady?'控制板已应答 · 支持 RGB 电子积木灯；实物位置未测量':'控制板已应答 · 目标已接收，实物位置未测量';
        }else if(line.startsWith('DISABLED')){
          serialAck=performance.now();$('#serial-status').textContent='固件未启用舵机 · 请先校准端点';
        }
      }
    }
  }catch(e){
    disconnectReason=e.name==='NotFoundError'?'已取消选择设备':'串口错误：'+e.message;
    if(!port || port===connectedPort) { $('#serial-status').textContent=disconnectReason; toast(disconnectReason); }
  }finally{
    if(port && port===connectedPort) await disconnectSerial(disconnectReason);
    else if(!port && !serialClosing) $('#serial-connect').disabled=false;
  }
});
navigator.serial?.addEventListener('disconnect',()=>{if(port)disconnectSerial();});
document.addEventListener('visibilitychange',()=>{if(document.hidden){manualClosingUntil=0;stopReplay();sendSerial('STOP');}else if(port&&serialReady){serialAck=performance.now();serialLast=0;}});
let personalCapture=null,personalRows=[],personalModel=null,personalReport=null,personalEnabled=false;
const personalNames={neutral:'自然表情',sad:'八字眉（内侧眉头抬起并轻靠拢）',happy:'微笑',raised:'挑眉并睁大眼睛（反例）'};
function personalButtons(){
  $('#personal-start').disabled=!!personalCapture;$('#personal-cancel').disabled=!personalCapture;
  $('#personal-enabled').disabled=!!personalCapture||!personalModel;
  $('#personal-enabled').checked=personalEnabled;
  $('#personal-save').disabled=!!personalCapture||!personalModel;
  $('#personal-export').disabled=!!personalCapture||!personalRows.length;
}
function cancelPersonal(reason){if(!personalCapture)return;personalCapture=null;tracker.reset();controller.reset();$('#personal-prompt').textContent=reason;personalButtons();}
function beginPersonal(){
  if(!running||calibrating){toast('请先开启摄像头并完成自然表情校准。');return;}
  endManualDemo();
  cancelTrial('个人训练开始，试验取消。');stopReplay();personalEnabled=false;personalRows=[];personalModel=null;personalReport=null;autoPaused=false;$('#auto-pause').textContent='暂停自动回应';$('#auto-pause').setAttribute('aria-pressed','false');controller.reset();tracker.reset();sendSerial('STOP');
  personalCapture={index:0,start:performance.now(),last:0,count:0};$('#personal-progress').value=0;$('#personal-results').textContent='';$('#personal-status').textContent='采样在当前页面内存中进行，不录制或上传画面；自动开花已暂停。';personalButtons();
}
function capturePersonal(signals,now){
  const c=personalCapture;if(!c)return;
  const round=Math.floor(c.index/PERSONAL_LABELS.length),label=PERSONAL_LABELS[c.index%PERSONAL_LABELS.length],elapsed=now-c.start;
  const prompt=`第${round+1}/3轮 · ${personalNames[label]} · ${elapsed<2000?'准备 '+Math.ceil((2000-elapsed)/1000)+' 秒':'保持 '+Math.max(0,Math.ceil((5000-elapsed)/1000))+' 秒'}`;
  $('#personal-prompt').textContent=prompt;$('#recognition-state').textContent=prompt;$('#recognition-detail').textContent=signals?'按自己的平常幅度做动作；采样时不触发开花。':'请正对镜头；此帧不会进入样本。';
  setStatus(prompt,'busy');
  if(elapsed>=2000&&elapsed<5000&&signals&&now-c.last>=95){c.last=now;c.count++;personalRows.push({round,label,vector:personalVector(signals,calibrator.baseline)});}
  if(elapsed>=5000){
    if(c.count<20){cancelPersonal('本组有效样本不足，请正对镜头重新开始。');return;}
    $('#personal-progress').value=c.index+1;
    if(c.index===PERSONAL_LABELS.length*3-1){personalCapture=null;finishPersonal();return;}
    personalCapture={index:c.index+1,start:now,last:0,count:0};
  }
}
function finishPersonal(){
  try{
    const result=trainPersonal(personalRows);personalReport=result.validation;
    const percentage=x=>Math.round(x*100)+'%';
    $('#personal-results').textContent=`第三轮独立检查（仅本次同光线条件）：${PERSONAL_LABELS.map((l,i)=>personalNames[l]+' '+percentage(personalReport.recalls[i])).join('，')}；平均召回 ${percentage(personalReport.balancedAccuracy)}，共${personalReport.heldoutCount}帧。相邻帧有关联，此数字不是长期准确率。`;
    if(result.passed){personalModel=result.model;personalEnabled=true;$('#personal-prompt').textContent='训练及本次独立检查通过，已启用个人动作分类器。';$('#personal-status').textContent='当前页面已启用。换人、光线或位置变化后需复测；点击保存可在本浏览器保留模型参数。';}
    else{$('#personal-prompt').textContent='独立检查未通过，未启用个人模型。';$('#personal-status').textContent='至少一类召回不足80%，请重新采集自然且能区分的动作；当前继续使用原规则。';}
  }catch(e){$('#personal-prompt').textContent=e.message;$('#personal-status').textContent='训练未通过，继续使用原规则。';}
  tracker.reset();controller.reset();personalButtons();
}
$('#personal-start').addEventListener('click',beginPersonal);
$('#personal-cancel').addEventListener('click',()=>cancelPersonal('采样已取消，可重新开始。'));
$('#personal-enabled').addEventListener('change',e=>{personalEnabled=!!personalModel&&e.target.checked;tracker.reset();if(!manualDemoActive)controller.reset();$('#personal-status').textContent=personalEnabled?'已启用个人动作分类器；请在摄像头中测试自然表情、皱眉与微笑。':'已切回默认识别；个人模型仍保留在本页。';});
$('#personal-save').addEventListener('click',()=>{if(!personalModel)return;try{localStorage.setItem('lingxi-public-personal-v2',JSON.stringify(personalModel));$('#personal-status').textContent='模型参数已保存到本浏览器；重新打开后需手动勾选启用。原始画面与采样帧未保存。';}catch{$('#personal-status').textContent='浏览器不允许保存；当前页面仍可使用个人模型。';}});
$('#personal-clear').addEventListener('click',()=>{cancelPersonal('个人训练已清除。');personalRows=[];personalModel=null;personalReport=null;personalEnabled=false;try{localStorage.removeItem('lingxi-public-personal-v1');localStorage.removeItem('lingxi-public-personal-v2');}catch{}tracker.reset();if(!manualDemoActive)controller.reset();$('#personal-results').textContent='';$('#personal-progress').value=0;$('#personal-prompt').textContent='个人模型已清除，可重新开始训练。';$('#personal-status').textContent='个人模型与采样已清除，已恢复默认识别。';personalButtons();});
$('#personal-export').addEventListener('click',()=>{const url=URL.createObjectURL(new Blob([JSON.stringify({version:1,model:personalModel,validation:personalReport,samples:personalRows},null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='Bloom-personal-training.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);});
try{
  const m=JSON.parse(localStorage.getItem('lingxi-public-personal-v2')||'null');
  const finiteArray=a=>Array.isArray(a)&&a.length===PERSONAL_KEYS.length&&a.every(Number.isFinite);
  if(m?.version===2&&JSON.stringify(m.keys)===JSON.stringify(PERSONAL_KEYS)&&finiteArray(m.scale)&&m.scale.every(x=>x>0)&&PERSONAL_LABELS.every(l=>finiteArray(m.centers?.[l])&&Number.isFinite(m.radii?.[l])&&m.radii[l]>0)){
    personalModel=m;$('#personal-status').textContent='找到本浏览器保存的个人模型。完成摄像头校准后，可手动勾选启用；未自动启用。';
  }else if(localStorage.getItem('lingxi-public-personal-v1'))$('#personal-status').textContent='旧三类模型缺少挑眉反例，已停止加载；请重新训练四类动作。';
}catch{}
personalButtons();syncSettings(); updateButtons(); drawFlower(0); present('away'); renderFlowerCard(); drawChart(); requestAnimationFrame(animate);

})();
