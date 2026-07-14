const STATE = {
  photos: [null, null, null],
  photoImgs: [null, null, null],
  activeSlot: 0,
  slots: [],
  frame1: null,
  frame1Processed: null,
  frame2: null,
  currentFrame: 1,
  stream: null,
  canvasW: 708,
  canvasH: 2000,
  loaded: false,
  countingDown: false,
  retakeMode: false,
};

const $ = id => document.getElementById(id);
const video = $('video');
const camVideo = $('camVideo');
const canvas = $('canvas');
const ctx = canvas.getContext('2d');

document.addEventListener('DOMContentLoaded', () => {
  loadImages();
  $('btnStart').addEventListener('click', startCamera);
  $('btnCapture').addEventListener('click', handleCapture);
  $('btnDownloadResult').addEventListener('click', downloadStrip);
  $('btnResetResult').addEventListener('click', resetAll);
  $('btnBackLanding').addEventListener('click', resetAll);
  $('btnBackToCamera').addEventListener('click', backToCamera);
  $('btnToggleFrameResult').addEventListener('click', toggleFrameResult);
  $('btnPreviewUlang').addEventListener('click', handlePreviewUlang);
  $('btnPreviewLanjut').addEventListener('click', handlePreviewLanjut);
});

// ─── Image Loading ───────────────────────────────────────
function loadImages() {
  const f1 = new Image();
  f1.onload = () => { STATE.frame1 = f1; readyCheck(); };
  f1.onerror = () => readyCheck();
  f1.src = 'frame/front.png';

  const f2 = new Image();
  f2.onload = () => { STATE.frame2 = f2; };
  f2.src = 'frame/back.png';
}

function readyCheck() {
  if (STATE.frame1) {
    STATE.loaded = true;
    $('loadingText').style.display = 'none';
    $('btnStart').disabled = false;
    processFrame();
  }
}

// ─── Chroma Key Processing ───────────────────────────────
function processFrame() {
  const cvs = document.createElement('canvas');
  cvs.width = STATE.canvasW;
  cvs.height = STATE.canvasH;
  const c = cvs.getContext('2d');
  c.drawImage(STATE.frame1, 0, 0);

  const imgData = c.getImageData(0, 0, STATE.canvasW, STATE.canvasH);
  const d = imgData.data;

  for (let i = 0; i < d.length; i += 4) {
    const r = d[i], g = d[i + 1], b = d[i + 2];
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    let h = 0;
    if (max !== min) {
      const diff = max - min;
      if (max === r) h = ((g - b) / diff + (g < b ? 6 : 0)) * 60;
      else if (max === g) h = ((b - r) / diff + 2) * 60;
      else h = ((r - g) / diff + 4) * 60;
    }
    const s = max !== 0 ? (max - min) / max : 0;
    const v = max / 255;

    if (h >= 60 && h <= 180 && s > 0.2 && v > 0.2) {
      d[i + 3] = 0;
    }
  }

  c.putImageData(imgData, 0, 0);
  STATE.frame1Processed = cvs;
  analyzeSlots(cvs);
}

// ─── Slot Detection ──────────────────────────────────────
function analyzeSlots(processedCanvas) {
  const c = processedCanvas.getContext('2d');
  const imgData = c.getImageData(0, 0, STATE.canvasW, STATE.canvasH);
  const d = imgData.data;

  const map = new Uint8Array(STATE.canvasW * STATE.canvasH);
  for (let y = 0; y < STATE.canvasH; y++) {
    for (let x = 0; x < STATE.canvasW; x++) {
      if (d[(y * STATE.canvasW + x) * 4 + 3] === 0) {
        map[y * STATE.canvasW + x] = 1;
      }
    }
  }

  const visited = new Uint8Array(STATE.canvasW * STATE.canvasH);
  const comps = [];

  for (let y = 0; y < STATE.canvasH; y++) {
    for (let x = 0; x < STATE.canvasW; x++) {
      const idx = y * STATE.canvasW + x;
      if (!map[idx] || visited[idx]) continue;

      const q = [[x, y]];
      visited[idx] = 1;
      let x1 = x, x2 = x, y1 = y, y2 = y, area = 0;

      while (q.length) {
        const [px, py] = q.pop();
        area++;
        x1 = Math.min(x1, px); x2 = Math.max(x2, px);
        y1 = Math.min(y1, py); y2 = Math.max(y2, py);
        for (const [dx, dy] of [[-1,0],[1,0],[0,-1],[0,1]]) {
          const nx = px + dx, ny = py + dy;
          if (nx >= 0 && nx < STATE.canvasW && ny >= 0 && ny < STATE.canvasH) {
            const ni = ny * STATE.canvasW + nx;
            if (map[ni] && !visited[ni]) { visited[ni] = 1; q.push([nx, ny]); }
          }
        }
      }

      const minArea = STATE.canvasW * STATE.canvasH * 0.02;
      if (area > minArea) {
        comps.push({ x: x1, y: y1, w: x2 - x1 + 1, h: y2 - y1 + 1, area });
      }
    }
  }

  comps.sort((a, b) => b.area - a.area);
  const top = comps.slice(0, 3).sort((a, b) => a.y - b.y);

  if (top.length >= 3) {
    STATE.slots = top;
  } else {
    const sh = Math.floor(STATE.canvasH / 4);
    STATE.slots = [0, 1, 2].map(i => ({
      x: Math.round(STATE.canvasW * 0.08),
      y: sh + i * sh,
      w: Math.round(STATE.canvasW * 0.84),
      h: sh - Math.round(STATE.canvasH * 0.02),
    }));
  }

  resizeCanvas();
}

function resizeCanvas() {
  canvas.width = STATE.canvasW;
  canvas.height = STATE.canvasH;
}

// ─── Camera ──────────────────────────────────────────────
async function startCamera() {
  $('loadingText').style.display = 'block';
  $('loadingText').textContent = 'Mengakses kamera...';
  $('btnStart').disabled = true;

  try {
    const s = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'user', width: { ideal: 3840 }, height: { ideal: 2160 } },
      audio: false,
    });
    STATE.stream = s;
    video.srcObject = s;
    camVideo.srcObject = s;
    await Promise.all([video.play(), camVideo.play()]);

    STATE.activeSlot = 0;
    $('landing').classList.add('hidden');
    showCameraView();
  } catch {
    $('loadingText').textContent = 'Kamera tidak dapat diakses. Izinkan akses kamera.';
    $('btnStart').disabled = false;
  }
}

// ─── Views ───────────────────────────────────────────────
function showCameraView() {
  $('resultView').classList.add('hidden');
  $('previewView').classList.add('hidden');
  $('cameraView').classList.remove('hidden');
  $('camLabel').textContent = `Foto ${STATE.activeSlot + 1} dari 3`;
  $('btnCapture').disabled = false;
  $('btnCapture').textContent = '📷 Ambil Foto';
  $('countdownOverlay').classList.add('hidden');

  const slot = STATE.slots[STATE.activeSlot];
  if (slot) {
    camVideo.style.aspectRatio = `${slot.w} / ${slot.h}`;
  }
}

function showResultView() {
  $('cameraView').classList.add('hidden');
  $('previewView').classList.add('hidden');
  $('resultView').classList.remove('hidden');
  renderResultCanvas();
  renderSlotThumbs();
}

// ─── Capture with Countdown ──────────────────────────────
function handleCapture() {
  if (STATE.countingDown) return;
  STATE.countingDown = true;
  $('btnCapture').disabled = true;
  startCountdown(3, doCapture);
}

function startCountdown(seconds, callback) {
  const overlay = $('countdownOverlay');
  const number = $('countdownNumber');
  let count = seconds;

  overlay.classList.remove('hidden');
  number.textContent = count;
  number.style.animation = 'none';
  void number.offsetWidth;
  number.style.animation = 'countPop 0.8s ease-out';

  const interval = setInterval(() => {
    count--;
    if (count <= 0) {
      clearInterval(interval);
      number.textContent = '📸';
      number.style.animation = 'none';
      void number.offsetWidth;
      number.style.animation = 'countPop 0.8s ease-out';
      setTimeout(() => {
        overlay.classList.add('hidden');
        STATE.countingDown = false;
        callback();
      }, 700);
      return;
    }
    number.textContent = count;
    number.style.animation = 'none';
    void number.offsetWidth;
    number.style.animation = 'countPop 0.8s ease-out';
  }, 1000);
}

function doCapture() {
  const slot = STATE.slots[STATE.activeSlot];
  if (!slot) return;

  const vw = video.videoWidth || 640;
  const vh = video.videoHeight || 480;
  const tr = slot.w / slot.h;
  const vr = vw / vh;
  let sx, sy, sw, sh;
  if (vr > tr) { sh = vh; sw = vh * tr; sx = (vw - sw) / 2; sy = 0; }
  else { sw = vw; sh = vw / tr; sx = 0; sy = (vh - sh) / 2; }

  const off = document.createElement('canvas');
  off.width = slot.w;
  off.height = slot.h;
  const o = off.getContext('2d');
  o.save();
  o.translate(slot.w, 0);
  o.scale(-1, 1);
  o.drawImage(video, sx, sy, sw, sh, 0, 0, slot.w, slot.h);
  o.restore();

  const dataUrl = off.toDataURL('image/png');
  STATE.photos[STATE.activeSlot] = dataUrl;
  const img = new Image();
  img.onload = () => {
    if (!$('previewView').classList.contains('hidden') || !$('resultView').classList.contains('hidden')) {
      renderResultCanvas();
    }
  };
  img.src = dataUrl;
  STATE.photoImgs[STATE.activeSlot] = img;

  showPreviewView(dataUrl);
}

function showPreviewView(dataUrl) {
  $('cameraView').classList.add('hidden');
  $('previewView').classList.remove('hidden');
  $('previewImg').src = dataUrl;
  $('previewLabel').textContent = `Foto ${STATE.activeSlot + 1} berhasil!`;

  if (STATE.retakeMode) {
    $('btnPreviewLanjut').textContent = '✔ Simpan';
  } else {
    const isLast = STATE.activeSlot >= 2;
    $('btnPreviewLanjut').textContent = isLast ? '🎉 Lihat Hasil' : '➜ Lanjut';
  }
}

function handlePreviewUlang() {
  STATE.photos[STATE.activeSlot] = null;
  STATE.photoImgs[STATE.activeSlot] = null;
  $('previewView').classList.add('hidden');
  showCameraView();
}

function handlePreviewLanjut() {
  $('previewView').classList.add('hidden');

  if (STATE.retakeMode) {
    STATE.retakeMode = false;
    showResultView();
  } else {
    const isLast = STATE.activeSlot >= 2;
    STATE.activeSlot++;
    if (isLast) {
      showResultView();
    } else {
      showCameraView();
    }
  }
}

// ─── Result Canvas ───────────────────────────────────────
function renderResultCanvas() {
  const cw = canvas.width, ch = canvas.height;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, cw, ch);

  if (STATE.currentFrame === 1) {
    for (let i = 0; i < 3; i++) {
      const s = STATE.slots[i];
      if (STATE.photoImgs[i] && STATE.photoImgs[i].complete) {
        ctx.drawImage(STATE.photoImgs[i], s.x, s.y, s.w, s.h);
      }
    }
    if (STATE.frame1Processed) {
      ctx.drawImage(STATE.frame1Processed, 0, 0, cw, ch);
    }
  } else if (STATE.frame2) {
    ctx.drawImage(STATE.frame2, 0, 0, cw, ch);
  }
}

// ─── Slot Thumbnails ─────────────────────────────────────
function renderSlotThumbs() {
  const container = $('slotThumbs');
  container.innerHTML = '';
  for (let i = 0; i < 3; i++) {
    const thumb = document.createElement('div');
    thumb.className = 'slot-thumb';
    if (STATE.photos[i]) {
      thumb.classList.add('filled');
      const img = document.createElement('img');
      img.src = STATE.photos[i];
      thumb.appendChild(img);
    } else {
      const label = document.createElement('div');
      label.className = 'empty-label';
      label.textContent = `Slot ${i + 1}`;
      thumb.appendChild(label);
    }
    thumb.addEventListener('click', () => retakeSlot(i));
    container.appendChild(thumb);
  }
}

function retakeSlot(index) {
  STATE.activeSlot = index;
  STATE.photos[index] = null;
  STATE.photoImgs[index] = null;
  STATE.retakeMode = true;
  showCameraView();
}

// ─── Download PDF ──────────────────────────────────────────
function downloadStrip() {
  if (!STATE.photos.every(Boolean)) return;

  const W = STATE.canvasW, H = STATE.canvasH;

  const frontCanvas = document.createElement('canvas');
  frontCanvas.width = W; frontCanvas.height = H;
  const fc = frontCanvas.getContext('2d');
  fc.fillStyle = '#ffffff';
  fc.fillRect(0, 0, W, H);
  for (let i = 0; i < 3; i++) {
    if (STATE.photoImgs[i] && STATE.slots[i]) {
      fc.drawImage(STATE.photoImgs[i], STATE.slots[i].x, STATE.slots[i].y, STATE.slots[i].w, STATE.slots[i].h);
    }
  }
  if (STATE.frame1Processed) fc.drawImage(STATE.frame1Processed, 0, 0, W, H);

  const backCanvas = document.createElement('canvas');
  backCanvas.width = W; backCanvas.height = H;
  const bc = backCanvas.getContext('2d');
  if (STATE.frame2) bc.drawImage(STATE.frame2, 0, 0, W, H);

  const frontJpeg = frontCanvas.toDataURL('image/jpeg', 0.92).split(',')[1];
  const backJpeg = backCanvas.toDataURL('image/jpeg', 0.92).split(',')[1];

  const blob = buildPdf(frontJpeg, backJpeg);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'Photobooth-Nayla-Handini.pdf';
  a.click();
  URL.revokeObjectURL(url);
}

function buildPdf(base64Front, base64Back) {
  const W = 708, H = 2000;

  function b64toBytes(b64) {
    const bin = atob(b64);
    const b = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
    return b;
  }

  const frontImg = b64toBytes(base64Front);
  const backImg = b64toBytes(base64Back);

  const MAX_OBJ = 8;
  const offsets = new Array(MAX_OBJ + 1).fill(0);
  const parts = [];
  let len = 0;

  function addStr(s) {
    const b = new TextEncoder().encode(s);
    parts.push(b); len += b.length;
  }

  function addBytes(b) {
    parts.push(b); len += b.length;
  }

  function beginObj(n) {
    offsets[n] = len;
    addStr(`${n} 0 obj\n`);
  }

  function endObj() {
    addStr('\nendobj\n');
  }

  addStr('%PDF-1.4\n');

  beginObj(1);
  addStr('<< /Type /Catalog /Pages 2 0 R >>');
  endObj();

  beginObj(2);
  addStr('<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>');
  endObj();

  beginObj(3);
  addStr(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Contents 7 0 R /Resources << /XObject << /Im0 5 0 R >> >> >>`);
  endObj();

  beginObj(4);
  addStr(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Contents 8 0 R /Resources << /XObject << /Im0 6 0 R >> >> >>`);
  endObj();

  beginObj(5);
  addStr(`<< /Type /XObject /Subtype /Image /Width ${W} /Height ${H} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${frontImg.length} >>\nstream\n`);
  addBytes(frontImg);
  addStr('\nendstream');
  endObj();

  beginObj(6);
  addStr(`<< /Type /XObject /Subtype /Image /Width ${W} /Height ${H} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${backImg.length} >>\nstream\n`);
  addBytes(backImg);
  addStr('\nendstream');
  endObj();

  const stream7 = `q\n${W} 0 0 ${H} 0 0 cm\n/Im0 Do\nQ`;
  beginObj(7);
  addStr(`<< /Length ${stream7.length} >>\nstream\n${stream7}\nendstream`);
  endObj();

  const stream8 = `q\n${W} 0 0 ${H} 0 0 cm\n/Im0 Do\nQ`;
  beginObj(8);
  addStr(`<< /Length ${stream8.length} >>\nstream\n${stream8}\nendstream`);
  endObj();

  const xrefOffset = len;
  addStr('xref\n');
  addStr(`0 ${MAX_OBJ + 1}\n`);
  addStr('0000000000 65535 f \n');
  for (let i = 1; i <= MAX_OBJ; i++) {
    addStr(String(offsets[i]).padStart(10, '0') + ' 00000 n \n');
  }

  addStr('trailer\n');
  addStr(`<< /Size ${MAX_OBJ + 1} /Root 1 0 R >>\n`);
  addStr('startxref\n');
  addStr(`${xrefOffset}\n`);
  addStr('%%EOF');

  const total = parts.reduce((s, b) => s + b.length, 0);
  const result = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    result.set(p, off);
    off += p.length;
  }
  return new Blob([result], { type: 'application/pdf' });
}

// ─── Toggle Frame ────────────────────────────────────────
function toggleFrameResult() {
  STATE.currentFrame = STATE.currentFrame === 1 ? 2 : 1;
  $('btnToggleFrameResult').textContent = STATE.currentFrame === 1 ? '🎨 Frame 2' : '📸 Frame 1';
  renderResultCanvas();
}

// ─── Back to Camera ──────────────────────────────────────
function backToCamera() {
  if (STATE.activeSlot < 3) {
    showCameraView();
  } else {
    STATE.activeSlot = 2;
    showCameraView();
  }
}

// ─── Reset ───────────────────────────────────────────────
function resetAll() {
  STATE.photos = [null, null, null];
  STATE.photoImgs = [null, null, null];
  STATE.activeSlot = 0;
  STATE.currentFrame = 1;
  STATE.countingDown = false;
  if (STATE.stream) {
    STATE.stream.getTracks().forEach(t => t.stop());
    STATE.stream = null;
    video.srcObject = null;
    camVideo.srcObject = null;
  }
  $('cameraView').classList.add('hidden');
  $('previewView').classList.add('hidden');
  $('resultView').classList.add('hidden');
  $('landing').classList.remove('hidden');
  $('btnStart').disabled = false;
  $('loadingText').textContent = '';
  $('loadingText').style.display = 'none';
}
