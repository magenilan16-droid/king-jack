// אפקטים מיוחדים על כל השולחן: גשם של כסף, קונפטי, אש, פצצה, ברק, טיל, כריש וג׳קפוט
import { useEffect, useState, type CSSProperties } from 'react';
import { SPECIALS } from '../lib/fx';
import { getLang } from '../lib/i18n';

type P = { x: number; y: number };
const CONFETTI = ['#f4c95d', '#e8483b', '#4cc9f0', '#63cf92', '#c77dff', '#ff7a59'];

// מרכז השולחן (לפצצה ולכריש)
function feltCenter(): P {
  const el = document.querySelector('.pk-felt') ?? document.querySelector('.bk-felt') ?? document.querySelector('.felt');
  const r = el?.getBoundingClientRect();
  return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : { x: window.innerWidth / 2, y: window.innerHeight / 2 };
}

// כל המסך רועד
function quake(ms: number) {
  const el = document.querySelector('.table-screen') as HTMLElement | null;
  if (!el) return;
  el.classList.remove('fx-quake');
  void el.offsetWidth;
  el.classList.add('fx-quake');
  setTimeout(() => el.classList.remove('fx-quake'), ms);
}

export function SpecialFx({ kind, at, targeted = false }: { kind: string; at: P; targeted?: boolean }) {
  const [parts] = useState(() => Array.from({ length: 36 }, () => ({ a: Math.random(), b: Math.random(), c: Math.random() })));
  // פצצה / כריש: על מרכז השולחן, או ישר על החבר שנבחר
  const [center] = useState(() => (targeted ? at : feltCenter()));
  const sp = SPECIALS.find((x) => x.e === kind);
  const en = getLang() === 'en';
  useEffect(() => {
    if (kind !== '💣' && kind !== '⚡') return;
    const t = setTimeout(() => quake(kind === '💣' ? 650 : 400), kind === '💣' ? 760 : 90);
    return () => clearTimeout(t);
  }, [kind]);

  const cap = sp && (
    <span className="sfx-cap" style={{ left: Math.min(Math.max(at.x, 80), window.innerWidth - 80), top: at.y + 38 }}>
      {en ? sp.en : sp.he}
    </span>
  );
  const px = (n: number) => `${n.toFixed(1)}px`;

  if (kind === '💸')
    return (
      <span>
        {parts.slice(0, 24).map((p, i) => (
          <span
            key={i}
            className="sfx-rain"
            style={{ left: `${(p.a * 100).toFixed(1)}vw`, fontSize: 22 + p.c * 16, '--d': `${Math.round(p.b * 1000)}ms`, '--t': `${(1.7 + p.c * 0.9).toFixed(2)}s`, '--sw': px((p.b - 0.5) * 80) } as CSSProperties}
          >
            {i % 3 ? '💸' : '💵'}
          </span>
        ))}
        {cap}
      </span>
    );

  if (kind === '🎉')
    return (
      <span>
        <span className="fx-emote" style={{ left: at.x, top: at.y }}>
          🎉
        </span>
        {parts.map((p, i) => {
          const ang = ((-165 + p.a * 150) * Math.PI) / 180;
          const dist = 90 + p.b * 170;
          return (
            <span
              key={i}
              className={`sfx-conf ${i % 3 === 0 ? 'round' : ''}`}
              style={{ left: at.x, top: at.y, background: CONFETTI[i % CONFETTI.length], '--dx': px(Math.cos(ang) * dist), '--dy': px(Math.sin(ang) * dist), '--r': `${Math.round((p.c - 0.5) * 900)}deg`, '--d': `${Math.round(p.c * 140)}ms` } as CSSProperties}
            />
          );
        })}
        {cap}
      </span>
    );

  if (kind === '🔥')
    return (
      <span>
        <span className="sfx-glow" style={{ left: at.x, top: at.y }} />
        {parts.slice(0, 12).map((p, i) => {
          const ang = (i / 12) * Math.PI * 2;
          return (
            <span key={i} className="sfx-flame" style={{ left: at.x + Math.cos(ang) * 36, top: at.y + Math.sin(ang) * 24 + 8, fontSize: 20 + p.a * 14, '--d': `${Math.round(p.b * 500)}ms` } as CSSProperties}>
              🔥
            </span>
          );
        })}
        {cap}
      </span>
    );

  if (kind === '💣')
    return (
      <span>
        <span className="sfx-bomb" style={{ left: center.x, top: center.y, '--fall': px(center.y + 80) } as CSSProperties}>
          💣
        </span>
        <span className="sfx-ring" style={{ left: center.x, top: center.y }} />
        <span className="sfx-boom" style={{ left: center.x, top: center.y }}>
          💥
        </span>
        {parts.slice(0, 10).map((p, i) => {
          const ang = (i / 10) * Math.PI * 2 + p.a;
          return (
            <span key={i} className="sfx-smoke" style={{ left: center.x, top: center.y, '--dx': px(Math.cos(ang) * (70 + p.b * 60)), '--dy': px(Math.sin(ang) * (50 + p.b * 40)) } as CSSProperties} />
          );
        })}
        {cap}
      </span>
    );

  if (kind === '⚡')
    return (
      <span>
        <span className="sfx-flash" />
        <span className="sfx-bolt" style={{ left: at.x, top: at.y }}>
          ⚡
        </span>
        {cap}
      </span>
    );

  if (kind === '🚀')
    return (
      <span>
        <span className="sfx-rocket" style={{ left: at.x, top: at.y, '--up': px(at.y + 140) } as CSSProperties}>
          🚀
        </span>
        {parts.slice(0, 10).map((p, i) => (
          <span key={i} className="sfx-smoke trail" style={{ left: at.x + i * 3, top: at.y - (i / 10) * (at.y * 0.9), '--d': `${150 + i * 85}ms`, '--dx': px((p.a - 0.5) * 30), '--dy': px(20 + p.b * 20) } as CSSProperties} />
        ))}
        {cap}
      </span>
    );

  if (kind === '🦈')
    return (
      <span>
        <span className="sfx-shark" style={{ top: center.y }}>
          🦈
        </span>
        {cap}
      </span>
    );

  if (kind === '🎰')
    return (
      <span>
        <span className="sfx-slot" style={{ left: at.x, top: at.y }}>
          🎰
        </span>
        {parts.slice(0, 18).map((p, i) => (
          <span
            key={i}
            className="sfx-coin"
            style={{ left: at.x, top: at.y - 30, '--dx': px((p.a - 0.5) * 260), '--dy': px(-(150 + p.b * 130)), '--d': `${300 + Math.round(p.c * 500)}ms` } as CSSProperties}
          />
        ))}
        {cap}
      </span>
    );

  return null;
}
