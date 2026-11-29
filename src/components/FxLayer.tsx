// שכבת אפקטים מעל השולחן: חפצים שעפים בין שחקנים, אימוג׳י מעל הראש ובועות צ׳אט
// המיקום נלקח מהמסך עצמו (כל מושב מסומן ב-data-pid)
import { useEffect, useState, type CSSProperties } from 'react';
import { EMOTE_CAPS, isSpecial, type FxEvent } from '../lib/fx';
import { SpecialFx } from './SpecialFx';
import type { ChatMsg } from '../engine/room';
import { chatText } from '../lib/display';
import { getLang } from '../lib/i18n';
import { Mic, Volume2 } from 'lucide-react';
import { fmtDur, useVoicePlaying } from '../lib/voice';
import { VoiceBars } from './Chat';

function centerOf(pid: string): { x: number; y: number } | null {
  const el = document.querySelector(`[data-pid="${CSS.escape(pid)}"]`);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + Math.min(r.height / 2, 40) };
}

const SPLAT: Record<string, string> = {
  '🍅': '💥',
  '🥚': '🍳',
  '🍺': '💦',
  '🍉': '💦',
  '🥙': '🤤',
  '🐟': '💦',
  '🧦': '🤢',
  '💩': '💨',
  '🎂': '🎉',
  '💸': '🤑',
  '🔥': '🔥',
  '🌹': '💕',
  '💐': '💕',
  '💋': '💗',
  '🧻': '😷',
};
const SIP_CHIPS = 12;

export function FxLayer({ events, chatBubble }: { events: FxEvent[]; chatBubble: ChatMsg | null }) {
  // מזיזים מושב שזירזו אותו, ומי ששותים לו את הכסף - מתכווץ
  useEffect(() => {
    for (const e of events) {
      if (e.kind !== 'nudge' && e.kind !== 'sip') continue;
      const el = document.querySelector(`[data-pid="${CSS.escape(e.to)}"]`);
      if (!el) continue;
      const cls = e.kind === 'nudge' ? 'shake' : 'sipped';
      el.classList.remove(cls);
      void (el as HTMLElement).offsetWidth;
      el.classList.add(cls);
    }
  }, [events]);
  const en = getLang() === 'en';

  return (
    <div className="fx-layer" aria-hidden="true">
      {events.map((e) => {
        if (e.kind === 'throw') {
          const a = centerOf(e.from);
          const b = centerOf(e.to);
          if (!a || !b) return null;
          const style = { '--x0': `${a.x}px`, '--y0': `${a.y}px`, '--x1': `${b.x}px`, '--y1': `${b.y}px` } as CSSProperties;
          return (
            <span key={e.id}>
              <span className="fx-throw" style={style}>
                {e.item}
              </span>
              <span className="fx-splat" style={{ left: b.x, top: b.y }}>
                {SPLAT[e.item] ?? '💥'}
              </span>
            </span>
          );
        }
        if (e.kind === 'sip') {
          const a = centerOf(e.from);
          const b = centerOf(e.to);
          if (!a || !b) return null;
          // הקשית יוצאת מתוך הכוס (מעל מי שהפסיד) ונמתחת עד מי ששותה
          const top = { x: b.x, y: b.y - 24 };
          const len = Math.hypot(a.x - top.x, a.y - top.y);
          const ang = Math.atan2(a.y - top.y, a.x - top.x);
          const style = { '--x0': `${top.x}px`, '--y0': `${top.y}px`, '--x1': `${a.x}px`, '--y1': `${a.y}px` } as CSSProperties;
          return (
            <span key={e.id}>
              <span className="fx-straw" style={{ left: top.x, top: top.y, width: len, rotate: `${ang}rad` }} />
              <span className="fx-cup" style={{ left: b.x, top: b.y, '--tilt': a.x < b.x ? '-16deg' : '16deg' } as CSSProperties}>
                🥤
              </span>
              {Array.from({ length: SIP_CHIPS }).map((_, i) => (
                <span key={i} className="fx-sipchip" style={{ ...style, '--d': `${420 + i * 80}ms` } as CSSProperties} />
              ))}
              <span className="fx-chat fx-sipline" style={{ left: Math.min(Math.max(a.x, 100), window.innerWidth - 100), top: a.y - 34 }}>
                {en ? 'Drinking your money with a straw' : 'שותה לך את הכסף עם קשית'}
              </span>
            </span>
          );
        }
        if (e.kind === 'tip') {
          const a = centerOf(e.from);
          const b = centerOf(e.to);
          if (!a || !b) return null;
          const style = { '--x0': `${a.x}px`, '--y0': `${a.y}px`, '--x1': `${b.x}px`, '--y1': `${b.y}px` } as CSSProperties;
          return (
            <span key={e.id}>
              {Array.from({ length: 6 }).map((_, i) => (
                <span key={i} className="fx-sipchip fx-tipchip" style={{ ...style, '--d': `${i * 70}ms` } as CSSProperties} />
              ))}
              <span className="fx-chat fx-tipline" style={{ left: Math.min(Math.max(b.x, 70), window.innerWidth - 70), top: b.y - 34 }} dir="auto">
                {en ? `Tip +${e.amount}` : `טיפ +${e.amount}`}
              </span>
            </span>
          );
        }
        if (e.kind === 'emote' && isSpecial(e.emoji)) {
          // אפקט על חבר נוחת עליו; בלי חבר - על מי ששלח
          const a = centerOf(e.to ?? e.from);
          if (!a) return null;
          return <SpecialFx key={e.id} kind={e.emoji} at={a} targeted={!!e.to} />;
        }
        if (e.kind === 'emote') {
          const a = centerOf(e.from);
          if (!a) return null;
          const cap = EMOTE_CAPS[e.emoji];
          return (
            <span key={e.id} className={`fx-emote ${e.emoji === '🥤' ? 'sip' : ''}`} style={{ left: a.x, top: a.y }}>
              {e.emoji}
              {cap && <span className="fx-emote-cap">{en ? cap[1] : cap[0]}</span>}
            </span>
          );
        }
        if (e.kind === 'showme') {
          const a = centerOf(e.from);
          const b = centerOf(e.to);
          return (
            <span key={e.id}>
              {a && (
                <span className="fx-chat showme" style={{ left: Math.min(Math.max(a.x, 60), window.innerWidth - 60), top: a.y - 34 }}>
                  {document.documentElement.lang === 'en' ? 'Show!' : 'תראה!'}
                </span>
              )}
              {b && (
                <span className="fx-emote" style={{ left: b.x, top: b.y }}>
                  👀
                </span>
              )}
            </span>
          );
        }
        if (e.kind === 'sound') {
          const a = centerOf(e.from);
          if (!a) return null;
          return (
            <span key={e.id} className="fx-chat fx-sound" style={{ left: Math.min(Math.max(a.x, 90), window.innerWidth - 90), top: a.y - 34 }}>
              <Volume2 size={15} strokeWidth={2.4} aria-hidden="true" />
              <span dir="auto">{e.label}</span>
            </span>
          );
        }
        if (e.kind === 'nudge') {
          const b = centerOf(e.to);
          if (!b) return null;
          return (
            <span key={e.id} className="fx-emote nudge" style={{ left: b.x, top: b.y }}>
              ⏰
            </span>
          );
        }
        return null;
      })}
      {chatBubble && <ChatBubble msg={chatBubble} />}
    </div>
  );
}

// בועת צ׳אט מעל מי שכתב
function ChatBubble({ msg }: { msg: ChatMsg }) {
  const [pos, setPos] = useState(() => centerOf(msg.id));
  useEffect(() => setPos(centerOf(msg.id)), [msg]);
  const playing = useVoicePlaying();
  if (!pos) return null;
  if (msg.voice)
    return (
      <span className={`fx-chat fx-voice ${playing === msg.voice ? 'playing' : ''}`} style={{ left: Math.min(Math.max(pos.x, 90), window.innerWidth - 90), top: pos.y - 34 }}>
        <Mic size={14} strokeWidth={2.4} aria-hidden="true" />
        <VoiceBars />
        <span className="num">{fmtDur(msg.dur)}</span>
      </span>
    );
  return (
    <span className="fx-chat" style={{ left: Math.min(Math.max(pos.x, 90), window.innerWidth - 90), top: pos.y - 34 }} dir="auto">
      {chatText(msg, getLang())}
    </span>
  );
}
