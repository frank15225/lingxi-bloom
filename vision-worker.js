const assetURLs = [];
async function unpack(name) {
  const response = await fetch(new URL('vendor/' + name, self.location.href));
  if (!response.ok) throw new Error('缺少本地文件 ' + name);
  return new Uint8Array(await response.arrayBuffer());
}
async function objectURL(name, type) {
  const url = URL.createObjectURL(new Blob([await unpack(name)], {type})); assetURLs.push(url); return url;
}
async function loadVisionBundle() {
  importScripts(await objectURL('vision_bundle.js', 'text/javascript'));
}
async function embeddedFileset() {
  const simd = await self.exports.FilesetResolver.isSimdSupported();
  const base = simd ? 'wasm/vision_wasm_internal' : 'wasm/vision_wasm_nosimd_internal';
  return {
    wasmLoaderPath: await objectURL(base + '.js', 'text/javascript'),
    wasmBinaryPath: await objectURL(base + '.wasm', 'application/wasm'),
  };
}
const waitingMessages = [];
self.onmessage = event => waitingMessages.push(event);
(async () => {
try {
// MediaPipe's Emscripten loader requires a classic Worker with importScripts.
self.exports = {};
await loadVisionBundle();
const { FaceLandmarker, HandLandmarker, FilesetResolver } = self.exports;


let expressionSession, expressionCanvas, expressionOrt;


async function loadExpressionModel() {
  importScripts(await objectURL('ort.wasm.min.js', 'text/javascript'));
  expressionOrt = self.ort;
  expressionOrt.env.wasm.numThreads = 1;
  expressionOrt.env.wasm.initTimeout = 10000;
  expressionOrt.env.wasm.wasmPaths = { 'ort-wasm-simd.wasm': await objectURL('ort-wasm-simd.wasm', 'application/wasm') };
  expressionSession = await expressionOrt.InferenceSession.create(await unpack('enet_b2_7.onnx'), { executionProviders: ['wasm'] });
  expressionCanvas = new OffscreenCanvas(260,260).getContext('2d', {willReadFrequently: true});
}

async function detectExpression(frame, points) {
  const w=frame.width,h=frame.height;
  const a=points[33],b=points[263];
  const theta=Math.atan2((b.y-a.y)*h,(b.x-a.x)*w);
  const c=Math.cos(theta),s=Math.sin(theta);
  let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity;
  for(const p of points){
    const x=c*p.x*w+s*p.y*h,y=-s*p.x*w+c*p.y*h;
    x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);
  }
  const side=Math.max(x1-x0,y1-y0)*1.09;
  if(!(side>20))return null;
  const k=260/side,transform=[c*k,-s*k,s*k,c*k,130-k*(x0+x1)/2,130-k*(y0+y1)/2];
  if (!transform) return null;
  const ctx = expressionCanvas;
  ctx.resetTransform();
  ctx.fillStyle='black';
  ctx.fillRect(0,0,260,260);
  ctx.setTransform(...transform);
  ctx.drawImage(frame,0,0);
  const {data} = ctx.getImageData(0,0,260,260);
  const pixels = 260*260;
  const input = new Float32Array(3*pixels); const means=[.485,.456,.406],std=[.229,.224,.225];
  for (let i=0; i<pixels; i++) {
    for (let channel=0; channel<3; channel++) input[channel*pixels+i]=(data[4*i+channel]/255-means[channel])/std[channel];
  }
  const output=await expressionSession.run({ [expressionSession.inputNames[0]]: new expressionOrt.Tensor('float32',input,[1,3,260,260]) });
  const logits = output[expressionSession.outputNames[0]].data;
  if (logits.length !== 7 || !logits.every(Number.isFinite)) return null;
  const peak = Math.max(...logits);
  const weights = Array.from(logits, score => Math.exp(score - peak));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  return weights.map(weight => weight / total);
}

let landmarker, handLandmarker;
let handsEnabled = true;
self.onmessage = async ({ data }) => {
  if (data.type === 'init') {
    try {
      const files = await embeddedFileset();
      landmarker = await FaceLandmarker.createFromOptions(files, {
        baseOptions: { modelAssetBuffer: await unpack('face_landmarker.task'), delegate: 'CPU' },
        runningMode: 'VIDEO', numFaces: 1, outputFaceBlendshapes: true,
        minFaceDetectionConfidence: .55, minFacePresenceConfidence: .55, minTrackingConfidence: .55,
      });
      let handError = '';
      try {
        handLandmarker = await HandLandmarker.createFromOptions(files, {
          baseOptions: { modelAssetBuffer: await unpack('hand_landmarker.task'), delegate: 'CPU' },
          runningMode: 'VIDEO', numHands: 1,
          minHandDetectionConfidence: .6, minHandPresenceConfidence: .6, minTrackingConfidence: .6,
        });
      } catch (error) { handError = error.message || '手部模型准备失败'; }
      let expressionError = '';
      try { await loadExpressionModel(); }
      catch (error) {
        expressionSession = null;
        expressionError = error.message || 'HSEmotion B2 表情模型加载失败';
      }
      self.postMessage({ type: 'ready', handsReady: !!handLandmarker, handError, expressionReady: !!expressionSession, expressionError });
    } catch (error) { self.postMessage({ type: 'error', message: error.message || '模型初始化失败' }); }
  }
  if (data.type === 'hands') handsEnabled = data.enabled;
  if (data.type === 'frame') {
    try {
      if (!landmarker) throw new Error('模型尚未准备好');
      const result = landmarker.detectForVideo(data.frame, data.time);
      let hands = [];
      if (handsEnabled && handLandmarker) {
        try { hands = handLandmarker.detectForVideo(data.frame, data.time).landmarks?.[0] || []; }
        catch (error) {
          handLandmarker.close(); handLandmarker = null;
          self.postMessage({ type: 'hand-error', message: error.message || '手部识别中断' });
        }
      }
      const landmarks = result.faceLandmarks?.[0] || [];
      let expression = null;
      if (expressionSession && landmarks.length) {
        try { expression = await detectExpression(data.frame, landmarks); }
        catch (error) {
          expressionSession = null;
          self.postMessage({ type: 'expression-error', message: error.message || 'HSEmotion B2 推理中断' });
        }
      }
      self.postMessage({ type: 'result', hands, expression, categories: result.faceBlendshapes?.[0]?.categories || [], landmarks, time: data.time });
    } catch (error) { self.postMessage({ type: 'error', message: error.message || '表情识别失败' }); }
    finally { data.frame.close(); }
  }
};

for (const event of waitingMessages) await self.onmessage(event);
} catch(error) { self.postMessage({type:'error', message:error.message || '内嵌模型准备失败'}); }
})();
