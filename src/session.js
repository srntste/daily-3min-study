// タイマーセッション（純粋関数）。Date.now() 基準の実時間で計算するので
// バックグラウンドやスリープから戻ってもズレない。
export const subjectLabel = (s, i) => s.name.trim() || `教科${i + 1}`;

export function buildSession(data) {
  const active = data.subjects.map((s, i) => ({ name: subjectLabel(s, i), hidden: s.hidden })).filter((s) => !s.hidden);
  const studyMs = Math.max(1, data.studySec) * 1000;
  const breakMs = Math.max(0, data.breakSec) * 1000;
  const phases = [];
  active.forEach((s, k) => {
    phases.push({ type: 'study', name: s.name, dur: studyMs, n: k + 1 });
    // 最後の教科のあとに休憩は入れない
    if (k < active.length - 1 && breakMs > 0) phases.push({ type: 'break', dur: breakMs, next: active[k + 1].name });
  });
  return {
    phases,
    total: active.length,
    idx: 0,
    status: phases.length ? 'idle' : 'empty', // idle | running | paused | done | empty
    endAt: null,
    remaining: phases[0]?.dur ?? 0,
    studiedMs: 0,
  };
}

export const remainingOf = (s, now) => (s.status === 'running' ? Math.max(0, s.endAt - now) : s.remaining);

export function overallRemaining(s, now) {
  if (s.status === 'done' || s.status === 'empty') return 0;
  let t = remainingOf(s, now);
  for (let i = s.idx + 1; i < s.phases.length; i++) t += s.phases[i].dur;
  return t;
}

export function start(s, now) {
  if (s.status !== 'idle' && s.status !== 'paused') return s;
  return { ...s, status: 'running', endAt: now + s.remaining };
}

export function pause(s, now) {
  if (s.status !== 'running') return s;
  return { ...s, status: 'paused', remaining: Math.max(0, s.endAt - now), endAt: null };
}

// 時間経過を反映。phase / done イベントを返す
export function tick(s, now) {
  if (s.status !== 'running' || now < s.endAt) return { s, events: [] };
  const n = { ...s };
  const events = [];
  while (n.status === 'running' && now >= n.endAt) {
    const cur = n.phases[n.idx];
    if (cur.type === 'study') n.studiedMs += cur.dur;
    n.idx += 1;
    if (n.idx >= n.phases.length) {
      n.status = 'done';
      n.remaining = 0;
      n.endAt = null;
      n.idx = n.phases.length - 1;
      events.push({ type: 'done' });
    } else {
      n.endAt += n.phases[n.idx].dur; // 超過分を持ち越して次へ（ズレを溜めない）
      events.push({ type: 'phase', phase: n.phases[n.idx] });
    }
  }
  return { s: n, events };
}

// 次へ（スキップ）
export function skip(s, now) {
  if (!['idle', 'running', 'paused'].includes(s.status)) return { s, events: [] };
  const n = { ...s };
  const cur = n.phases[n.idx];
  if (cur.type === 'study') n.studiedMs += cur.dur - remainingOf(s, now);
  n.idx += 1;
  if (n.idx >= n.phases.length) {
    n.status = 'done';
    n.remaining = 0;
    n.endAt = null;
    n.idx = n.phases.length - 1;
    return { s: n, events: [{ type: 'done' }] };
  }
  const next = n.phases[n.idx];
  if (n.status === 'running') n.endAt = now + next.dur;
  else {
    n.status = 'paused';
    n.remaining = next.dur;
  }
  return { s: n, events: [{ type: 'phase', phase: next }] };
}

// これから先の音の予定（Web Audio に先読みでスケジュールする）
export function upcomingCues(s) {
  if (s.status !== 'running') return [];
  const cues = [];
  let t = s.endAt;
  for (let i = s.idx; i < s.phases.length; i++) {
    const next = s.phases[i + 1];
    const dur = s.phases[i].dur;
    for (const sec of [3, 2, 1]) if (dur > sec * 1000 + 500) cues.push({ at: t - sec * 1000, kind: 'tick' });
    cues.push({ at: t, kind: next ? next.type : 'done' });
    if (next) t += next.dur;
  }
  return cues;
}

export const phaseLabel = (p) => (p.type === 'study' ? `${p.name}` : '休憩');
