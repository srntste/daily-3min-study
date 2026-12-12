// データ構造・LocalStorage保存・同期マージ
const DATA_KEY = 'd3m:data';
const SESSION_KEY = 'd3m:session';
const DEVICE_KEY = 'd3m:device';
export const CODE_KEY = 'd3m:syncCode';

export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

export const deviceId = (() => {
  let id = localStorage.getItem(DEVICE_KEY);
  if (!id) {
    id = 'd' + uid();
    localStorage.setItem(DEVICE_KEY, id);
  }
  return id;
})();

export const defaultData = () => ({
  subjects: [
    { id: uid(), name: '', hidden: false },
    { id: uid(), name: '', hidden: false },
    { id: uid(), name: '', hidden: false },
  ],
  studySec: 180,
  breakSec: 20,
  volume: 0.8,
  tick: true,
  // history[日付][端末ID] = { sets, sec }  端末ごとに持つことで同期時に二重計上/取りこぼしが起きない
  history: {},
  updatedAt: 0, // 教科・設定の最終更新時刻（同期の勝敗判定用）
});

const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);

// 同期・比較用に形をそろえる（キー順も固定）
export function normalize(d) {
  const def = defaultData();
  const src = d && typeof d === 'object' ? d : {};
  const history = {};
  const h = src.history && typeof src.history === 'object' ? src.history : {};
  for (const date of Object.keys(h).sort()) {
    const devs = {};
    for (const dev of Object.keys(h[date] || {}).sort()) {
      const e = h[date][dev] || {};
      devs[dev] = { sets: num(e.sets, 0), sec: num(e.sec, 0) };
    }
    history[date] = devs;
  }
  return {
    subjects: Array.isArray(src.subjects)
      ? src.subjects.map((s) => ({ id: String(s.id ?? uid()), name: String(s.name ?? ''), hidden: !!s.hidden }))
      : def.subjects,
    studySec: num(src.studySec, def.studySec),
    breakSec: num(src.breakSec, def.breakSec),
    volume: num(src.volume, def.volume),
    tick: src.tick === undefined ? def.tick : !!src.tick,
    history,
    updatedAt: num(src.updatedAt, 0),
  };
}

export function mergeData(local, remote) {
  const l = normalize(local);
  const r = normalize(remote);
  const base = r.updatedAt > l.updatedAt ? r : l;
  const history = { ...l.history };
  for (const [date, devs] of Object.entries(r.history)) {
    const cur = { ...(history[date] || {}) };
    for (const [dev, e] of Object.entries(devs)) {
      const c = cur[dev];
      if (!c || e.sets > c.sets || (e.sets === c.sets && e.sec > c.sec)) cur[dev] = e;
    }
    history[date] = cur;
  }
  return normalize({ ...base, history });
}

export function loadData() {
  try {
    const raw = localStorage.getItem(DATA_KEY);
    if (raw) return normalize(JSON.parse(raw));
  } catch {
    /* 壊れていたら初期化 */
  }
  return normalize(defaultData());
}
export const saveData = (d) => localStorage.setItem(DATA_KEY, JSON.stringify(d));

export function loadSession() {
  try {
    const s = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null');
    if (s && Array.isArray(s.phases)) return s;
  } catch {
    /* noop */
  }
  return null;
}
export const saveSession = (s) => localStorage.setItem(SESSION_KEY, JSON.stringify(s));

// ---- 日付・実績 ----
export const dateKey = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export function dayTotal(history, key) {
  let sets = 0, sec = 0;
  for (const e of Object.values(history[key] || {})) {
    sets += e.sets;
    sec += e.sec;
  }
  return { sets, sec };
}

export function calcStats(history) {
  const today = dayTotal(history, dateKey());
  let streak = 0;
  const d = new Date();
  if (today.sets === 0) d.setDate(d.getDate() - 1); // 今日まだなら昨日から数える
  while (dayTotal(history, dateKey(d)).sets > 0) {
    streak++;
    d.setDate(d.getDate() - 1);
  }
  let totalSets = 0, totalSec = 0;
  for (const k of Object.keys(history)) {
    const t = dayTotal(history, k);
    totalSets += t.sets;
    totalSec += t.sec;
  }
  const week = [];
  for (let i = 6; i >= 0; i--) {
    const x = new Date();
    x.setDate(x.getDate() - i);
    week.push({ date: x, ...dayTotal(history, dateKey(x)) });
  }
  return { today, streak, totalSets, totalSec, week };
}

export function addSet(history, studiedSec) {
  const key = dateKey();
  const day = { ...(history[key] || {}) };
  const e = day[deviceId] || { sets: 0, sec: 0 };
  day[deviceId] = { sets: e.sets + 1, sec: e.sec + Math.round(studiedSec) };
  return { ...history, [key]: day };
}
