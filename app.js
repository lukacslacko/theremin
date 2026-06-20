// Virtual Theremin — webcam hand-tracking instrument.
// Pitch hand (rightmost on screen) controls frequency by its distance to the
// vertical pitch antenna; volume hand (leftmost) controls loudness by its
// height above the horizontal volume loop. Everything runs client-side.

import {
  HandLandmarker,
  FilesetResolver,
} from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs";

// ---- Debug logging -------------------------------------------------------
// Lightweight tracing so issues can be diagnosed from the browser console.
const log = (...a) => console.log("[theremin]", ...a);
log(
  "module loaded |",
  "location:", location.href,
  "| protocol:", location.protocol,
  "| secureContext:", window.isSecureContext,
  "| mediaDevices+getUserMedia:",
  !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia)
);

// ---- Tunable constants ---------------------------------------------------
const PITCH_ANTENNA_X = 0.86; // fraction of width, right side
const VOLUME_LOOP_Y = 0.82; // fraction of height, lower-left
const PITCH_REACH = 0.66; // how far (frac width) from antenna still produces sound
const VOLUME_REACH = 0.6; // height span (frac) over which volume ramps
const FREQ_MIN = 110; // A2
const FREQ_MAX = 1760; // A6
const SMOOTHING = 0.08; // audio param time constant (s)

const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

// ---- DOM -----------------------------------------------------------------
const video = document.getElementById("video");
const overlay = document.getElementById("overlay");
const octx = overlay.getContext("2d");
const startBtn = document.getElementById("startBtn");
const overlayMsg = document.getElementById("overlayMsg");
const errorBox = document.getElementById("errorMsg");
const readout = document.getElementById("readout");
const freqEl = document.getElementById("freq");
const noteEl = document.getElementById("note");
const volEl = document.getElementById("vol");
const vibratoToggle = document.getElementById("vibratoToggle");
const waveSelect = document.getElementById("waveSelect");

log(
  "DOM refs resolved |",
  "startBtn:", !!startBtn,
  "| startBtn.disabled:", startBtn && startBtn.disabled,
  "| video:", !!video,
  "| overlay:", !!overlay
);

// ---- Audio graph ---------------------------------------------------------
let audioCtx = null;
let osc = null;
let masterGain = null;
let toneFilter = null;
let vibratoOsc = null;
let vibratoGain = null;

function buildAudio() {
  audioCtx = new (window.AudioContext || window.webkitAudioContext)();

  osc = audioCtx.createOscillator();
  osc.type = waveSelect.value;
  osc.frequency.value = FREQ_MIN;

  // gentle low-pass keeps higher waveforms from sounding harsh
  toneFilter = audioCtx.createBiquadFilter();
  toneFilter.type = "lowpass";
  toneFilter.frequency.value = 3500;
  toneFilter.Q.value = 0.7;

  masterGain = audioCtx.createGain();
  masterGain.gain.value = 0;

  // vibrato: a slow oscillator modulating the main frequency
  vibratoOsc = audioCtx.createOscillator();
  vibratoOsc.frequency.value = 5.5;
  vibratoGain = audioCtx.createGain();
  vibratoGain.gain.value = vibratoToggle.checked ? 4 : 0;
  vibratoOsc.connect(vibratoGain).connect(osc.frequency);

  osc.connect(toneFilter).connect(masterGain).connect(audioCtx.destination);

  osc.start();
  vibratoOsc.start();

  waveSelect.addEventListener("change", () => {
    if (osc) osc.type = waveSelect.value;
  });
  vibratoToggle.addEventListener("change", () => {
    if (vibratoGain)
      vibratoGain.gain.setTargetAtTime(
        vibratoToggle.checked ? 4 : 0,
        audioCtx.currentTime,
        0.05
      );
  });
}

function setTone(freq, vol) {
  if (!audioCtx) return;
  const t = audioCtx.currentTime;
  osc.frequency.setTargetAtTime(freq, t, SMOOTHING);
  masterGain.gain.setTargetAtTime(vol, t, SMOOTHING);
  // open the filter a bit as pitch rises so high notes stay present
  toneFilter.frequency.setTargetAtTime(
    Math.min(8000, freq * 3 + 1200),
    t,
    SMOOTHING
  );
}

// ---- Helpers -------------------------------------------------------------
function clamp01(x) {
  return Math.max(0, Math.min(1, x));
}

function freqToNote(freq) {
  const midi = Math.round(69 + 12 * Math.log2(freq / 440));
  const name = NOTE_NAMES[((midi % 12) + 12) % 12];
  const octave = Math.floor(midi / 12) - 1;
  return name + octave;
}

// centroid of a hand's landmarks, in mirrored screen space (0..1)
function handPoint(landmarks) {
  let sx = 0,
    sy = 0;
  for (const lm of landmarks) {
    sx += lm.x;
    sy += lm.y;
  }
  const n = landmarks.length;
  return { x: 1 - sx / n, y: sy / n }; // mirror x for selfie view
}

// ---- Hand tracking loop --------------------------------------------------
let handLandmarker = null;
let running = false;
let lastVideoTime = -1;

async function initLandmarker() {
  const vision = await FilesetResolver.forVisionTasks(
    "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm"
  );
  handLandmarker = await HandLandmarker.createFromOptions(vision, {
    baseOptions: {
      modelAssetPath:
        "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task",
      delegate: "GPU",
    },
    runningMode: "VIDEO",
    numHands: 2,
  });
}

function resizeCanvas() {
  overlay.width = video.videoWidth || overlay.clientWidth;
  overlay.height = video.videoHeight || overlay.clientHeight;
}

function loop() {
  if (!running) return;
  const W = overlay.width;
  const H = overlay.height;

  let hands = [];
  if (video.currentTime !== lastVideoTime && video.readyState >= 2) {
    lastVideoTime = video.currentTime;
    const res = handLandmarker.detectForVideo(video, performance.now());
    if (res && res.landmarks) hands = res.landmarks;
  }

  octx.clearRect(0, 0, W, H);
  drawAntennas(W, H);

  // resolve points; assign pitch hand = rightmost, volume hand = leftmost
  const points = hands.map(handPoint);
  let pitchHand = null,
    volHand = null;
  if (points.length === 1) {
    pitchHand = points[0];
  } else if (points.length >= 2) {
    points.sort((a, b) => a.x - b.x);
    volHand = points[0];
    pitchHand = points[points.length - 1];
  }

  let freq = FREQ_MIN;
  let vol = 0;

  if (pitchHand) {
    const dx = PITCH_ANTENNA_X - pitchHand.x; // hand left of antenna -> positive
    const norm = clamp01(dx / PITCH_REACH); // 0 at antenna, 1 far away
    freq = FREQ_MAX * Math.pow(FREQ_MIN / FREQ_MAX, norm); // exp = musical
    drawHandMarker(pitchHand, W, H, "var-pitch");

    if (volHand) {
      const lift = (VOLUME_LOOP_Y - volHand.y) / VOLUME_REACH;
      vol = clamp01(lift) * 0.9;
      drawHandMarker(volHand, W, H, "var-vol");
      drawConnector(volHand, { x: 0.14, y: VOLUME_LOOP_Y }, W, H);
    } else {
      vol = 0.55; // one-handed: comfortable fixed level
    }
    drawConnector(pitchHand, { x: PITCH_ANTENNA_X, y: pitchHand.y }, W, H);
  }

  setTone(freq, vol);
  updateReadout(vol > 0.001 ? freq : null, vol);

  requestAnimationFrame(loop);
}

// ---- Drawing -------------------------------------------------------------
function drawAntennas(W, H) {
  // pitch antenna — vertical glowing rod on the right
  const px = PITCH_ANTENNA_X * W;
  octx.save();
  octx.strokeStyle = "#2ff3ff";
  octx.shadowColor = "#2ff3ff";
  octx.shadowBlur = 18;
  octx.lineWidth = 4;
  octx.beginPath();
  octx.moveTo(px, H * 0.08);
  octx.lineTo(px, H * 0.92);
  octx.stroke();
  octx.restore();

  // volume loop — horizontal ellipse, lower left
  const lx = 0.14 * W;
  const ly = VOLUME_LOOP_Y * H;
  octx.save();
  octx.strokeStyle = "#ff4fd8";
  octx.shadowColor = "#ff4fd8";
  octx.shadowBlur = 16;
  octx.lineWidth = 4;
  octx.beginPath();
  octx.ellipse(lx, ly, W * 0.1, H * 0.045, 0, 0, Math.PI * 2);
  octx.stroke();
  octx.restore();
}

function colorFor(kind) {
  return kind === "var-pitch" ? "#2ff3ff" : "#ff4fd8";
}

function drawHandMarker(p, W, H, kind) {
  const x = p.x * W;
  const y = p.y * H;
  const c = colorFor(kind);
  octx.save();
  octx.fillStyle = c;
  octx.shadowColor = c;
  octx.shadowBlur = 22;
  octx.beginPath();
  octx.arc(x, y, 13, 0, Math.PI * 2);
  octx.fill();
  octx.globalAlpha = 0.25;
  octx.beginPath();
  octx.arc(x, y, 26, 0, Math.PI * 2);
  octx.fill();
  octx.restore();
}

function drawConnector(p, target, W, H) {
  octx.save();
  octx.strokeStyle = "rgba(233, 226, 255, 0.35)";
  octx.lineWidth = 1.5;
  octx.setLineDash([5, 6]);
  octx.beginPath();
  octx.moveTo(p.x * W, p.y * H);
  octx.lineTo(target.x * W, target.y * H);
  octx.stroke();
  octx.restore();
}

function updateReadout(freq, vol) {
  if (freq) {
    freqEl.textContent = Math.round(freq) + " Hz";
    noteEl.textContent = freqToNote(freq);
  } else {
    freqEl.textContent = "—";
    noteEl.textContent = "—";
  }
  volEl.textContent = Math.round(vol * 100) + "%";
}

// ---- Startup -------------------------------------------------------------
function showError(msg) {
  errorBox.hidden = false;
  errorBox.innerHTML = msg;
  // Keep the start button visible and usable so a failed start can be retried.
  startBtn.disabled = false;
  startBtn.textContent = "Start the theremin";
}

async function start() {
  log("start() invoked");
  errorBox.hidden = true;
  startBtn.disabled = true;
  startBtn.textContent = "Warming up…";

  // getUserMedia only exists in a secure context: https, or http://localhost.
  // On any other origin (a LAN IP, 0.0.0.0, file://) the browser exposes no
  // camera API and never prompts — surface that plainly instead of hanging.
  log(
    "secure-context check |",
    "secureContext:", window.isSecureContext,
    "| mediaDevices:", !!navigator.mediaDevices,
    "| getUserMedia:", !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia)
  );
  if (!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    log("BLOCKED: insecure origin / no camera API — showing message, re-enabling button");
    showError(
      "The camera can't be reached from this address.<br />" +
        "It only works over <strong>https</strong> or <strong>http://localhost</strong> — " +
        "not a 0.0.0.0 / 192.168.x.x address or a <code>file://</code> path.<br /><br />" +
        "Running a local server? Open the page as <strong>http://localhost:PORT/</strong>."
    );
    return;
  }

  try {
    log("requesting camera (getUserMedia)…");
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 960 } },
      audio: false,
    });
    log("camera stream acquired");
    video.srcObject = stream;
    await video.play();
    log("video playing");
    resizeCanvas();

    if (!handLandmarker) {
      log("loading hand-tracking model from CDN…");
      await initLandmarker();
      log("hand-tracking model ready");
    }

    buildAudio();
    if (audioCtx.state === "suspended") await audioCtx.resume();
    log("audio ready — running");

    overlayMsg.hidden = true;
    readout.hidden = false;
    running = true;
    lastVideoTime = -1;
    requestAnimationFrame(loop);
  } catch (err) {
    log("ERROR during start:", err && err.name, err && err.message);
    console.error(err);
    let msg = "Could not start: " + (err && err.message ? err.message : err);
    if (err && (err.name === "NotAllowedError" || err.name === "SecurityError")) {
      msg =
        "Camera access was blocked.<br />Allow the camera for this page and reload.<br /><br />" +
        "Note: the camera only works over <strong>https</strong> or on localhost.";
    }
    showError(msg);
  }
}

window.addEventListener("resize", () => {
  if (running) resizeCanvas();
});

startBtn.addEventListener("click", () => log("Start button clicked"));
startBtn.addEventListener("click", start);
log("click handler attached — ready. Click “Start the theremin”.");
