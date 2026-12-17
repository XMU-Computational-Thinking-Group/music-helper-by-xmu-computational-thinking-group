// 1. 获取 HTML 元素（新增了 timeSigSelect）
const bpmInput = document.getElementById("bpm-input");
const timeSigSelect = document.getElementById("time-signature");
const toggleBtn = document.getElementById("metronome-toggle");
const beatIndicator = document.getElementById("beat-indicator");

// 状态变量
let audioCtx = null;
let timer = null;
let isPlaying = false;
let beatCount = 0;
let beatsPerMeasure = Number(timeSigSelect.value); // 每小节拍数（默认 4）

// 2. 用 Web Audio API 合成节拍声
function playSound(isAccent) {
  if (!audioCtx) {
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  }
  if (audioCtx.state === "suspended") {
    audioCtx.resume();
  }

  const osc = audioCtx.createOscillator();
  const gain = audioCtx.createGain();

  // 第 1 拍重拍用 1200Hz 高音，其余拍用 800Hz 低音
  osc.frequency.value = isAccent ? 1200 : 800;

  const now = audioCtx.currentTime;
  gain.gain.setValueAtTime(0.6, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.05);

  osc.connect(gain);
  gain.connect(audioCtx.destination);

  osc.start(now);
  osc.stop(now + 0.05);
}

// 3. 触发一次节拍（声音 + 圆点闪烁）
function triggerBeat() {
  // 核心改动：用 beatsPerMeasure 替代写死的 4
  const isAccent = beatCount % beatsPerMeasure === 0;
  playSound(isAccent);
  beatCount++;

  beatIndicator.classList.add("active");
  setTimeout(() => {
    beatIndicator.classList.remove("active");
  }, 100);
}

// 4. 启动节拍器
function startMetronome() {
  let bpm = Number(bpmInput.value);
  if (!bpm || bpm < 40) bpm = 40;
  if (bpm > 240) bpm = 240;
  bpmInput.value = bpm;

  beatsPerMeasure = Number(timeSigSelect.value);
  const intervalMs = 60000 / bpm;

  beatCount = 0;
  triggerBeat();
  timer = setInterval(triggerBeat, intervalMs);
}

// 5. 停止节拍器
function stopMetronome() {
  clearInterval(timer);
  timer = null;
  beatIndicator.classList.remove("active");
}

// 6. 绑定开始/暂停按钮
toggleBtn.addEventListener("click", () => {
  isPlaying = !isPlaying;

  if (isPlaying) {
    toggleBtn.textContent = "暂停节拍";
    startMetronome();
  } else {
    toggleBtn.textContent = "开始节拍";
    stopMetronome();
  }
});

// 7. 播放时修改 BPM，自动按新速度重启
bpmInput.addEventListener("change", () => {
  if (isPlaying) {
    stopMetronome();
    startMetronome();
  }
});

// 8. 新增：播放时切换拍号，立即从第 1 拍重音重新计数
timeSigSelect.addEventListener("change", () => {
  beatsPerMeasure = Number(timeSigSelect.value);
  if (isPlaying) {
    stopMetronome();
    startMetronome();
  }
});