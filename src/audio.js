// Web Audio によるチャイム音 + バックグラウンド持続再生（無音ループ）+ ロック画面表示（Media Session）
let ctx = null;
let master = null;
let group = null; // 先読みスケジュールした音のまとまり（キャンセル用）
let scheduledNodes = [];
let keepAliveEl = null;
let volume = 0.8;

const NOTE = { G4: 392.0, C5: 523.25, D5: 587.33, E5: 659.25, G5: 783.99, A5: 880.0, C6: 1046.5 };

// 無音WAV（1秒）を生成。ループ再生し続けることで iOS がオーディオを止めにくくなる
function silentWavUrl() {
  const rate = 8000, n = rate;
  const buf = new ArrayBuffer(44 + n * 2);
  const v = new DataView(buf);
  const w = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  w(36, 'data'); v.setUint32(40, n * 2, true);
  return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
}

export const audioUnlocked = () => !!ctx && ctx.state === 'running';

// 画面タップ（ユーザー操作）の中で呼ぶ
export function unlockAudio() {
  try {
    if (navigator.audioSession) navigator.audioSession.type = 'playback'; // iOS: 消音スイッチ/イヤホンでも鳴らす
  } catch { /* noop */ }
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = volume;
    master.connect(ctx.destination);
  }
  if (ctx.state !== 'running') ctx.resume().catch(() => {});
  // 無音バッファを鳴らしてアンロック
  const src = ctx.createBufferSource();
  src.buffer = ctx.createBuffer(1, 1, 22050);
  src.connect(ctx.destination);
  src.start(0);
  if (!keepAliveEl) {
    keepAliveEl = new Audio(silentWavUrl());
    keepAliveEl.loop = true;
    keepAliveEl.setAttribute('playsinline', '');
    keepAliveEl.preload = 'auto';
  }
  return true;
}

export async function resumeAudio() {
  if (ctx && ctx.state !== 'running') {
    try { await ctx.resume(); } catch { /* noop */ }
  }
}

export function setVolume(v) {
  volume = v;
  if (master) master.gain.setTargetAtTime(v, ctx.currentTime, 0.05);
}

export function startKeepAlive() {
  if (!keepAliveEl) return;
  keepAliveEl.play().catch(() => {});
}
export function stopKeepAlive() {
  keepAliveEl?.pause();
}

// 柔らかい鐘の音（倍音ごとに減衰速度を変える）
function bell(dest, t, freq, vol, dur, list) {
  const partials = [
    [1, 1, dur],
    [2, 0.28, dur * 0.55],
    [3.01, 0.08, dur * 0.3],
  ];
  for (const [mul, g, d] of partials) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq * mul;
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(vol * g, t + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + d);
    osc.connect(gain).connect(dest);
    osc.start(t);
    osc.stop(t + d + 0.05);
    list.push(osc);
  }
}

// 音色・メロディ
const MELODIES = {
  // 学習開始: 明るく上がる3音
  study: [['G4', 0], ['C5', 0.32], ['E5', 0.64, 2.2]],
  // 休憩開始: やさしく下がる2音
  break: [['E5', 0], ['C5', 0.45, 2.0]],
  // 全部終了: 学校のチャイム（ウェストミンスター）
  done: [['E5', 0], ['C5', 0.55], ['D5', 1.1], ['G4', 1.65, 1.6], ['G4', 2.6], ['D5', 3.15], ['E5', 3.7], ['C5', 4.25, 3.0]],
  // 終了3秒前のカウント
  tick: [['A5', 0, 0.35]],
};

function playMelody(kind, t, dest, list) {
  const vol = kind === 'tick' ? 0.07 : kind === 'break' ? 0.22 : 0.26;
  for (const [note, offset, dur = 1.6] of MELODIES[kind]) bell(dest, t + offset, NOTE[note], vol, dur, list);
}

export function playNow(kind) {
  if (!ctx) return;
  resumeAudio();
  playMelody(kind, ctx.currentTime + 0.05, master, []);
}

export function cancelScheduled() {
  for (const n of scheduledNodes) {
    try { n.stop(); } catch { /* noop */ }
  }
  scheduledNodes = [];
  if (group) {
    group.disconnect();
    group = null;
  }
}

// cues: [{ at: epoch ms, kind }]  JSが止まっていても AudioContext 上で予定通り鳴る
export function scheduleCues(cues) {
  cancelScheduled();
  if (!ctx || ctx.state !== 'running') return;
  group = ctx.createGain();
  group.connect(master);
  const now = Date.now();
  const base = ctx.currentTime;
  for (const c of cues) {
    const delta = (c.at - now) / 1000;
    if (delta < -0.15) continue; // 過ぎたものは鳴らさない
    playMelody(c.kind, base + Math.max(0.02, delta), group, scheduledNodes);
  }
}

export function vibrate(pattern) {
  try { navigator.vibrate?.(pattern); } catch { /* noop */ }
}

// ---- ロック画面の「再生中」表示 ----
export function setMediaSession({ title, artist, playing }, handlers) {
  if (!('mediaSession' in navigator)) return;
  try {
    navigator.mediaSession.metadata = new window.MediaMetadata({
      title,
      artist,
      album: '毎日三分全体学習',
      artwork: [
        { src: import.meta.env.BASE_URL + 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
        { src: import.meta.env.BASE_URL + 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
      ],
    });
    navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
    if (handlers) {
      navigator.mediaSession.setActionHandler('play', handlers.play);
      navigator.mediaSession.setActionHandler('pause', handlers.pause);
      navigator.mediaSession.setActionHandler('nexttrack', handlers.next);
    }
  } catch { /* noop */ }
}
