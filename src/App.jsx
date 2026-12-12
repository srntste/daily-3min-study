import { useEffect, useRef, useState } from 'react';
import * as S from './session.js';
import * as A from './audio.js';
import { notify, notifyPermission, requestNotify, notifySupported } from './notify.js';
import {
  loadData, saveData, loadSession, saveSession, normalize, mergeData, uid, calcStats, addSet, CODE_KEY,
} from './storage.js';
import { syncAvailable, subscribe, push, newCode, cleanCode, isValidCode, formatCode } from './sync.js';

// ---------- 表示用ヘルパー ----------
const fmt = (ms) => {
  const t = Math.ceil(ms / 1000);
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
};
const fmtDur = (sec) => {
  if (sec < 60) return `${sec}秒`;
  const m = Math.floor(sec / 60), s = sec % 60;
  return s ? `${m}分${s}秒` : `${m}分`;
};
const cfgKeyOf = (d) => JSON.stringify([d.subjects, d.studySec, d.breakSec]);
const build = (d) => ({ ...S.buildSession(d), cfg: cfgKeyOf(d) });
const isStandalone = () => window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true;

export default function App() {
  // ---------- データ（教科・設定・履歴） ----------
  const [data, setDataState] = useState(loadData);
  const dataRef = useRef(data);
  const [code, setCode] = useState(() => localStorage.getItem(CODE_KEY) || '');
  const codeRef = useRef(code);
  codeRef.current = code;
  const [syncStatus, setSyncStatus] = useState('off');
  const pushTimer = useRef(null);

  const applyData = (next) => {
    dataRef.current = next;
    saveData(next);
    setDataState(next);
  };
  const schedulePush = () => {
    if (!syncAvailable || !codeRef.current) return;
    clearTimeout(pushTimer.current);
    pushTimer.current = setTimeout(() => {
      push(codeRef.current, dataRef.current).catch(() => setSyncStatus('error'));
    }, 700);
  };
  // settings=true: 教科・設定の変更（同期の勝敗判定に使う updatedAt を更新）
  const updateData = (fn, settings = true) => {
    const next = normalize(fn(dataRef.current));
    if (settings) next.updatedAt = Date.now();
    applyData(next);
    schedulePush();
  };

  // ---------- セッション ----------
  const [session, setSessionState] = useState(() => {
    const s = loadSession();
    return s && ['running', 'paused', 'done'].includes(s.status) ? s : build(dataRef.current);
  });
  const sRef = useRef(session);
  const setSession = (s) => {
    sRef.current = s;
    saveSession(s);
    setSessionState(s);
  };
  const [now, setNow] = useState(Date.now());
  const [cueVer, setCueVer] = useState(0);
  const bumpCues = () => setCueVer((v) => v + 1);
  const cuesOk = useRef(false);
  const [tab, setTab] = useState('timer');
  const [unlocked, setUnlocked] = useState(false);
  const [perm, setPerm] = useState(notifyPermission);

  // ---------- イベント処理 ----------
  const finish = (s, sound) => {
    if (sound) A.playNow('done');
    A.stopKeepAlive();
    A.vibrate([200, 100, 200, 100, 400]);
    if (s.studiedMs > 0) updateData((d) => ({ ...d, history: addSet(d.history, s.studiedMs / 1000) }), false);
    const st = calcStats(dataRef.current.history);
    notify('🎉 全部終了！おつかれさま', `今日 ${st.today.sets} セット目・連続 ${st.streak} 日`);
  };

  const announce = (p, s) => {
    if (p.type === 'study') {
      A.vibrate([120, 80, 120]);
      notify(`📖 ${p.name}（${p.n}/${s.total}）`, `${fmtDur(p.dur / 1000)} 学習スタート`);
    } else {
      A.vibrate(150);
      notify(`☕ 休憩 ${fmtDur(p.dur / 1000)}`, `次は「${p.next}」`, { silent: true });
    }
  };

  const handleEvents = (events, s, userAction) => {
    for (const e of events) {
      if (e.type === 'phase') {
        if (userAction || !cuesOk.current) A.playNow(e.phase.type);
        announce(e.phase, s);
      } else if (e.type === 'done') {
        finish(s, userAction || !cuesOk.current);
      }
    }
  };

  const advance = (t) => {
    const { s, events } = S.tick(sRef.current, t);
    if (events.length) {
      setSession(s);
      handleEvents(events, s, false);
    }
  };

  const handleStart = () => {
    A.unlockAudio();
    setUnlocked(true);
    let s = sRef.current;
    if (['idle', 'done', 'empty'].includes(s.status)) s = build(dataRef.current);
    if (s.status === 'empty') {
      setSession(s);
      return;
    }
    const fresh = s.status === 'idle';
    s = S.start(s, Date.now());
    setNow(Date.now());
    setSession(s);
    A.startKeepAlive();
    if (fresh) {
      A.playNow('study');
      announce(s.phases[0], s);
    }
    bumpCues();
  };
  const handlePause = () => {
    setSession(S.pause(sRef.current, Date.now()));
    A.cancelScheduled();
    A.stopKeepAlive();
  };
  const handleSkip = () => {
    A.unlockAudio();
    const { s, events } = S.skip(sRef.current, Date.now());
    setNow(Date.now());
    setSession(s);
    handleEvents(events, s, true);
    bumpCues();
  };
  const handleReset = () => {
    A.cancelScheduled();
    A.stopKeepAlive();
    setSession(build(dataRef.current));
  };
  const handlers = useRef({});
  handlers.current = { start: handleStart, pause: handlePause, skip: handleSkip, advance };

  // ---------- 副作用 ----------
  // 最初の画面タップで音声を有効化
  useEffect(() => {
    const onDown = () => {
      A.unlockAudio();
      A.resumeAudio();
      setUnlocked(true);
    };
    document.addEventListener('pointerdown', onDown, { passive: true });
    return () => document.removeEventListener('pointerdown', onDown);
  }, []);

  // 実時間で進める
  useEffect(() => {
    if (session.status !== 'running') return;
    const step = () => {
      const t = Date.now();
      setNow(t);
      handlers.current.advance(t);
    };
    step();
    const id = setInterval(step, 250);
    return () => clearInterval(id);
  }, [session.status]);

  // 画面復帰時: 経過時間を反映し、音の予定を組み直す
  useEffect(() => {
    const onVis = async () => {
      if (document.visibilityState !== 'visible') return;
      await A.resumeAudio();
      handlers.current.advance(Date.now());
      bumpCues();
    };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('pageshow', onVis);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('pageshow', onVis);
    };
  }, []);

  // 音を AudioContext 上に先読みスケジュール（JSが止まっても鳴るように）
  useEffect(() => {
    const s = sRef.current;
    if (s.status !== 'running') return;
    let cues = S.upcomingCues(s);
    if (!dataRef.current.tick) cues = cues.filter((c) => c.kind !== 'tick');
    cuesOk.current = A.audioUnlocked();
    A.scheduleCues(cues);
  }, [cueVer, data.tick]);

  useEffect(() => A.setVolume(data.volume), [data.volume]);

  // 待機中なら設定変更をすぐ反映。実行中は維持して終了/リセット後に反映
  const cfgKey = cfgKeyOf(data);
  useEffect(() => {
    const s = sRef.current;
    if ((s.status === 'idle' || s.status === 'empty') && s.cfg !== cfgKey) setSession(build(dataRef.current));
  }, [cfgKey]);

  // 画面スリープ防止
  useEffect(() => {
    if (session.status !== 'running' || !('wakeLock' in navigator)) return;
    let lock = null, dead = false;
    const req = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        lock = await navigator.wakeLock.request('screen');
        if (dead) lock.release().catch(() => {});
      } catch { /* noop */ }
    };
    req();
    document.addEventListener('visibilitychange', req);
    return () => {
      dead = true;
      document.removeEventListener('visibilitychange', req);
      lock?.release().catch(() => {});
    };
  }, [session.status]);

  // ロック画面の「再生中」表示
  useEffect(() => {
    const p = session.phases[session.idx];
    if (!p) return;
    const title = session.status === 'done' ? '全部終了！' : p.type === 'study' ? `📖 ${p.name}` : `☕ 休憩 → ${p.next}`;
    const artist = p.type === 'study' ? `${p.n}/${session.total} 教科目` : '休憩中';
    A.setMediaSession({ title, artist, playing: session.status === 'running' }, {
      play: () => handlers.current.start(),
      pause: () => handlers.current.pause(),
      next: () => handlers.current.skip(),
    });
  }, [session.status, session.idx]);

  // 共有リンク（?sync=コード）で開いたら自動で接続
  useEffect(() => {
    const q = new URLSearchParams(location.search).get('sync');
    if (q && isValidCode(q)) {
      connect(cleanCode(q));
      history.replaceState(null, '', location.pathname);
    }
  }, []);

  // 端末間同期
  useEffect(() => {
    if (!syncAvailable || !code) {
      setSyncStatus('off');
      return;
    }
    setSyncStatus('connecting');
    let unsub = () => {}, alive = true;
    subscribe(
      code,
      (remote) => {
        const local = dataRef.current;
        const merged = remote ? mergeData(local, remote) : local;
        const m = JSON.stringify(merged);
        if (m !== JSON.stringify(local)) applyData(merged);
        if (!remote || m !== JSON.stringify(normalize(remote))) push(code, merged).catch(() => setSyncStatus('error'));
      },
      setSyncStatus,
    ).then((u) => (alive ? (unsub = u) : u()));
    return () => {
      alive = false;
      unsub();
    };
  }, [code]);

  const connect = (c) => {
    localStorage.setItem(CODE_KEY, c);
    setCode(c);
  };
  const disconnect = () => {
    localStorage.removeItem(CODE_KEY);
    setCode('');
  };

  // ---------- 描画 ----------
  const stats = calcStats(data.history);
  const props = { data, updateData, session, stats };
  return (
    <div className="app">
      <main className="content">
        {tab === 'timer' && (
          <TimerView
            {...props}
            now={now}
            unlocked={unlocked}
            perm={perm}
            onPerm={async () => setPerm(await requestNotify())}
            onStart={handleStart}
            onPause={handlePause}
            onSkip={handleSkip}
            onReset={handleReset}
            pending={session.cfg !== cfgKey && ['running', 'paused', 'done'].includes(session.status)}
            goSubjects={() => setTab('subjects')}
          />
        )}
        {tab === 'subjects' && <SubjectsView {...props} />}
        {tab === 'stats' && <StatsView stats={stats} />}
        {tab === 'settings' && (
          <SettingsView
            {...props}
            perm={perm}
            onPerm={async () => setPerm(await requestNotify())}
            code={code}
            syncStatus={syncStatus}
            connect={connect}
            disconnect={disconnect}
          />
        )}
      </main>
      <nav className="tabbar">
        {[
          ['timer', '⏱', 'タイマー'],
          ['subjects', '📚', '教科'],
          ['stats', '📈', '記録'],
          ['settings', '⚙️', '設定'],
        ].map(([k, icon, label]) => (
          <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>
            <span className="ti">{icon}</span>
            <span>{label}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}

// ================= タイマー画面 =================
function TimerView({ session, stats, now, unlocked, perm, onPerm, onStart, onPause, onSkip, onReset, pending, goSubjects }) {
  const st = session.status;
  if (st === 'empty') {
    return (
      <section className="timer">
        <Header stats={stats} />
        <div className="empty">
          <p>学習する教科がありません。</p>
          <p className="muted">すべて「今回は隠す」になっていないか確認してください。</p>
          <button className="btn primary" onClick={goSubjects}>教科を設定する</button>
        </div>
      </section>
    );
  }
  const p = session.phases[session.idx];
  const rem = st === 'done' ? 0 : S.remainingOf(session, now);
  const frac = st === 'done' ? 1 : 1 - rem / p.dur;
  const total = session.phases.reduce((a, x) => a + x.dur, 0);
  const overall = S.overallRemaining(session, now);
  const isBreak = p.type === 'break' && st !== 'done';
  const studyNo = isBreak ? session.phases[session.idx - 1]?.n ?? 0 : p.n;

  let pill = '準備OK';
  if (st === 'running') pill = isBreak ? '休憩中' : '学習中';
  if (st === 'paused') pill = '一時停止中';
  if (st === 'done') pill = 'おわり';

  const R = 118, C = 2 * Math.PI * R;
  return (
    <section className={`timer ${isBreak ? 'is-break' : ''} ${st === 'done' ? 'is-done' : ''}`}>
      <Header stats={stats} />

      <div className="phase">
        <span className={`pill ${st}`}>{pill}</span>
        <span className="count">
          {st === 'done' ? `${session.total} 教科 完了` : `${isBreak ? studyNo : p.n} / ${session.total} 教科`}
        </span>
      </div>

      <div className="ring-wrap">
        <svg viewBox="0 0 260 260" className="ring">
          <circle cx="130" cy="130" r={R} className="ring-bg" />
          <circle
            cx="130" cy="130" r={R}
            className="ring-fg"
            strokeDasharray={C}
            strokeDashoffset={C * (1 - frac)}
            transform="rotate(-90 130 130)"
          />
        </svg>
        <div className="ring-text">
          <div className="subject">
            {st === 'done' ? 'おつかれさま！' : isBreak ? '休憩' : p.name}
          </div>
          <div className="time">{st === 'done' ? '🎉' : fmt(rem)}</div>
          <div className="next muted">
            {st === 'done'
              ? `今日 ${stats.today.sets} セット目`
              : isBreak
                ? `次は「${p.next}」`
                : session.phases[session.idx + 2]
                  ? `次は「${session.phases[session.idx + 2].name}」`
                  : 'ラスト！'}
          </div>
        </div>
      </div>

      <div className="overall">
        <div className="overall-row">
          <span>全体の残り</span>
          <strong>{fmt(overall)}</strong>
          <span className="muted">/ {fmt(total)}</span>
        </div>
        <div className="segs">
          {session.phases.map((x, i) => (
            <div
              key={i}
              className={`seg ${x.type} ${i < session.idx || st === 'done' ? 'past' : i === session.idx ? 'cur' : ''}`}
              style={{ flexGrow: x.dur }}
            >
              {i === session.idx && st !== 'done' && <i style={{ width: `${frac * 100}%` }} />}
            </div>
          ))}
        </div>
      </div>

      {pending && <p className="note">⚙️ 設定の変更は、終了後またはリセット時に反映されます</p>}
      {!unlocked && <p className="note">🔈 画面をタップすると音が有効になります</p>}
      {unlocked && perm === 'default' && notifySupported() && (
        <button className="note link" onClick={onPerm}>🔔 ロック画面に切り替えを通知する（タップして許可）</button>
      )}

      <div className="controls">
        <button className="btn round" onClick={onReset} aria-label="リセット">
          <span>↺</span><small>リセット</small>
        </button>
        {st === 'running' ? (
          <button className="btn big pause" onClick={onPause}>一時停止</button>
        ) : (
          <button className="btn big start" onClick={onStart}>
            {st === 'paused' ? '再開' : st === 'done' ? 'もう一度' : 'スタート'}
          </button>
        )}
        <button className="btn round" onClick={onSkip} disabled={st === 'done'} aria-label="次へ">
          <span>⏭</span><small>次へ</small>
        </button>
      </div>
    </section>
  );
}

function Header({ stats }) {
  return (
    <header className="head">
      <h1>毎日三分全体学習</h1>
      <div className="chips">
        <span className="chip">今日 <b>{stats.today.sets}</b> セット</span>
        <span className="chip">🔥 連続 <b>{stats.streak}</b> 日</span>
      </div>
    </header>
  );
}

// ================= 教科画面 =================
function SubjectsView({ data, updateData, session }) {
  const running = ['running', 'paused'].includes(session.status);
  const setSub = (id, patch) =>
    updateData((d) => ({ ...d, subjects: d.subjects.map((s) => (s.id === id ? { ...s, ...patch } : s)) }));
  const move = (i, dir) =>
    updateData((d) => {
      const a = [...d.subjects];
      const j = i + dir;
      if (j < 0 || j >= a.length) return d;
      [a[i], a[j]] = [a[j], a[i]];
      return { ...d, subjects: a };
    });
  const active = data.subjects.filter((s) => !s.hidden).length;
  return (
    <section className="page">
      <h2>教科</h2>
      <p className="muted small">
        今回 {active} 教科 × {fmtDur(data.studySec)}（休憩 {fmtDur(data.breakSec)}）
        {running && <><br />※ 実行中のセッションには、終了後またはリセット時に反映されます</>}
      </p>
      <ul className="subjects">
        {data.subjects.map((s, i) => (
          <li key={s.id} className={s.hidden ? 'hidden' : ''}>
            <div className="order">
              <button onClick={() => move(i, -1)} disabled={i === 0} aria-label="上へ">▲</button>
              <button onClick={() => move(i, 1)} disabled={i === data.subjects.length - 1} aria-label="下へ">▼</button>
            </div>
            <input
              value={s.name}
              placeholder={`教科${i + 1}`}
              onChange={(e) => setSub(s.id, { name: e.target.value })}
              enterKeyHint="done"
            />
            <label className="skip">
              <Switch checked={s.hidden} onChange={(v) => setSub(s.id, { hidden: v })} />
              <span>今回は隠す</span>
            </label>
            <button
              className="del"
              aria-label="削除"
              onClick={() => {
                if (s.name.trim() === '' || confirm(`「${S.subjectLabel(s, i)}」を削除しますか？`))
                  updateData((d) => ({ ...d, subjects: d.subjects.filter((x) => x.id !== s.id) }));
              }}
            >
              ×
            </button>
          </li>
        ))}
      </ul>
      <button
        className="btn add"
        onClick={() => updateData((d) => ({ ...d, subjects: [...d.subjects, { id: uid(), name: '', hidden: false }] }))}
      >
        ＋ 教科を追加
      </button>
      {data.subjects.some((s) => s.hidden) && (
        <button
          className="btn ghost"
          onClick={() => updateData((d) => ({ ...d, subjects: d.subjects.map((s) => ({ ...s, hidden: false })) }))}
        >
          すべて表示に戻す
        </button>
      )}
    </section>
  );
}

// ================= 記録画面 =================
function StatsView({ stats }) {
  const max = Math.max(1, ...stats.week.map((d) => d.sets));
  const wd = ['日', '月', '火', '水', '木', '金', '土'];
  return (
    <section className="page">
      <h2>記録</h2>
      <div className="cards">
        <div className="card"><small>今日のセット</small><b>{stats.today.sets}</b></div>
        <div className="card"><small>連続学習</small><b>{stats.streak}<span>日</span></b></div>
        <div className="card"><small>今日の学習</small><b>{Math.round(stats.today.sec / 60)}<span>分</span></b></div>
        <div className="card"><small>累計</small><b>{stats.totalSets}<span>セット</span></b></div>
      </div>
      <h3>この7日間</h3>
      <div className="week">
        {stats.week.map((d, i) => (
          <div key={i} className="bar">
            <span className="v">{d.sets || ''}</span>
            <div className="b"><i style={{ height: `${(d.sets / max) * 100}%` }} /></div>
            <span className={i === 6 ? 'd today' : 'd'}>{i === 6 ? '今日' : wd[d.date.getDay()]}</span>
          </div>
        ))}
      </div>
      <p className="muted small">累計学習時間 {Math.round(stats.totalSec / 60)} 分</p>
    </section>
  );
}

// ================= 設定画面 =================
function SettingsView({ data, updateData, perm, onPerm, code, syncStatus, connect, disconnect }) {
  const [input, setInput] = useState('');
  const [copied, setCopied] = useState(false);
  const set = (patch, settings = true) => updateData((d) => ({ ...d, ...patch }), settings);
  const copy = async (text) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch { /* noop */ }
  };
  const statusLabel = { off: '未接続', connecting: '接続中…', ok: '同期中 ✓', error: 'エラー（電波・設定を確認）' }[syncStatus];

  return (
    <section className="page">
      <h2>設定</h2>

      <div className="group">
        <Row label="学習時間">
          <Stepper value={data.studySec} min={10} max={3600} step={data.studySec >= 60 ? 30 : 10} onChange={(v) => set({ studySec: v })} />
        </Row>
        <Row label="休憩時間">
          <Stepper value={data.breakSec} min={0} max={600} step={5} onChange={(v) => set({ breakSec: v })} />
        </Row>
      </div>

      <div className="group">
        <Row label="音量">
          <input
            type="range" min="0" max="1" step="0.05" value={data.volume}
            onChange={(e) => set({ volume: Number(e.target.value) })}
          />
        </Row>
        <Row label="終了3秒前のカウント音">
          <Switch checked={data.tick} onChange={(v) => set({ tick: v })} />
        </Row>
        <div className="sound-test">
          {[['study', '学習開始'], ['break', '休憩'], ['done', '全部終了'], ['tick', 'カウント']].map(([k, l]) => (
            <button key={k} className="btn ghost sm" onClick={() => { A.unlockAudio(); A.playNow(k); }}>♪ {l}</button>
          ))}
        </div>
      </div>

      <div className="group">
        <Row label="ロック画面通知">
          {perm === 'granted' ? <span className="ok">オン ✓</span>
            : perm === 'denied' ? <span className="muted small">iPhoneの設定アプリで許可</span>
            : perm === 'unsupported' ? <span className="muted small">{isStandalone() ? '非対応' : 'ホーム画面に追加すると使えます'}</span>
            : <button className="btn sm primary" onClick={onPerm}>許可する</button>}
        </Row>
      </div>

      <h3>ほかの端末と共有</h3>
      <div className="group">
        {!syncAvailable ? (
          <p className="muted small pad">
            共有機能はまだオフです（Firebaseの設定が必要）。今はこの端末だけに保存されています。
          </p>
        ) : code ? (
          <div className="pad">
            <p className="small">状態: <b>{statusLabel}</b></p>
            <p className="small muted">ほかの端末の「設定 → 共有コードを入力」に下のコードを入れると、教科・設定・記録が同期されます。</p>
            <div className="code">{formatCode(code)}</div>
            <div className="row-btns">
              <button className="btn sm" onClick={() => copy(code)}>{copied ? 'コピーしました' : 'コードをコピー'}</button>
              <button className="btn sm" onClick={() => copy(`${location.origin}${import.meta.env.BASE_URL}?sync=${code}`)}>共有リンクをコピー</button>
            </div>
            <button className="btn ghost sm danger" onClick={() => confirm('この端末の共有を解除しますか？（データは残ります）') && disconnect()}>
              この端末の共有を解除
            </button>
          </div>
        ) : (
          <div className="pad">
            <button className="btn primary wide" onClick={() => connect(newCode())}>この端末から共有を始める</button>
            <p className="small muted center">または、ほかの端末で発行したコードを入力</p>
            <div className="row-btns">
              <input className="code-in" value={input} onChange={(e) => setInput(e.target.value)} placeholder="xxxx-xxxx-xxxx-xxxx" autoCapitalize="none" autoCorrect="off" />
              <button className="btn sm primary" disabled={!isValidCode(input)} onClick={() => connect(cleanCode(input))}>接続</button>
            </div>
          </div>
        )}
      </div>

      {!isStandalone() && (
        <p className="muted small">
          💡 iPhoneでは Safari の共有ボタン →「ホーム画面に追加」でアプリとして使えます（通知・全画面表示が有効になります）。
        </p>
      )}
    </section>
  );
}

function Row({ label, children }) {
  return (
    <div className="srow">
      <span>{label}</span>
      <div>{children}</div>
    </div>
  );
}

function Switch({ checked, onChange }) {
  return (
    <span className={`switch ${checked ? 'on' : ''}`} role="switch" aria-checked={checked} onClick={(e) => { e.preventDefault(); onChange(!checked); }}>
      <i />
    </span>
  );
}

function Stepper({ value, min, max, step, onChange }) {
  const clamp = (v) => Math.min(max, Math.max(min, v));
  return (
    <div className="stepper">
      <button onClick={() => onChange(clamp(value - (value <= 60 ? Math.min(step, 10) : step)))} disabled={value <= min}>−</button>
      <span>{fmtDur(value)}</span>
      <button onClick={() => onChange(clamp(value + step))} disabled={value >= max}>＋</button>
    </div>
  );
}
