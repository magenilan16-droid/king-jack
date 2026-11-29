// אינטראקציות בין חברים בזמן אמת: זריקת חפצים, אימוג׳י מעל הראש וזירוז
// עובר בערוץ שידור מהיר (לא נשמר בשרת המשחק)
import { useCallback, useEffect, useRef, useState } from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { supabase } from './supabase';
import { sfx, seatPan } from './sound';
import { vibrate } from './prefs';
import { clipPathOk, playClip } from './sounds';

export type FxEvent =
  | { kind: 'throw'; id: string; from: string; to: string; item: string }
  | { kind: 'emote'; id: string; from: string; emoji: string; to?: string } // to = אפקט מיוחד שנשלח על חבר
  | { kind: 'nudge'; id: string; from: string; to: string }
  | { kind: 'showme'; id: string; from: string; to: string; hand: number }
  | { kind: 'sound'; id: string; from: string; path: string; label: string }
  // "שותה לך את הכסף עם קשית": כוס ענקית על מי שהפסיד, והז׳טונים שלו נשאבים במקש אל מי ששותה
  | { kind: 'sip'; id: string; from: string; to: string }
  // טיפ: ז׳טונים עפים ממי שנתן למי שקיבל (נוצר מהמצב של השולחן, כל טלפון מציג לבד)
  | { kind: 'tip'; id: string; from: string; to: string; amount: number };

type FxInput =
  | { kind: 'throw'; to: string; item: string }
  | { kind: 'emote'; emoji: string; to?: string }
  | { kind: 'nudge'; to: string }
  | { kind: 'showme'; to: string; hand: number }
  | { kind: 'sound'; path: string; label: string }
  | { kind: 'sip'; to: string };

// רק אימוג׳י ישנים מספיק (עד 2019) - כדי שיופיעו גם בטלפונים עם אנדרואיד 10
export const THROWABLES = ['🍅', '🥚', '🍺', '🍉', '🥙', '🐟', '🧦', '💩', '🧻', '🌹', '💋', '🎂', '💸', '🔥', '💐'];
export const EMOTES = ['😂', '🗿', '🐟', '🥤', '🤥', '🐔', '🧂', '🍿', '😤', '🍀', '💀', '🤯', '😭', '🤑', '🙏', '👏', '🤝', '🙈', '🤡', '😴', '🥶', '😎', '🙄', '👑'];
// אפקטים מיוחדים: לא רק אימוג׳י מעל הראש - אנימציה על כל השולחן, עם צליל
export const SPECIALS: { e: string; he: string; en: string }[] = [
  { e: '💸', he: 'גשם של כסף', en: 'Make it rain' },
  { e: '🎉', he: 'מסיבה', en: 'Party' },
  { e: '🔥', he: 'בוער', en: 'On fire' },
  { e: '💣', he: 'פצצה', en: 'Bomb' },
  { e: '⚡', he: 'ברק', en: 'Lightning' },
  { e: '🚀', he: 'לירח', en: 'To the moon' },
  { e: '🦈', he: 'כריש בשולחן', en: 'Shark alert' },
  { e: '🎰', he: 'ג׳קפוט', en: 'Jackpot' },
];
export const isSpecial = (emoji: string) => SPECIALS.some((s) => s.e === emoji);
// כיתוב קטן לאימוג׳י של פוקר, שכולם יבינו מה התכוונו
export const EMOTE_CAPS: Record<string, [string, string]> = {
  '🗿': ['פוקר פייס', 'Poker face'],
  '🐟': ['דג', 'Fish'],
  '🦈': ['כריש', 'Shark'],
  '🥤': ['קשית', 'Straw'],
  '🤥': ['בלוף', 'Bluff'],
  '🐔': ['צ׳יקן', 'Chicken'],
  '🧂': ['מלוח', 'Salty'],
  '🍿': ['פופקורן', 'Popcorn'],
  '😤': ['טילט', 'Tilt'],
  '🍀': ['מזל', 'Luck'],
};

export function useRoomFx(roomId: string, myId: string) {
  const [events, setEvents] = useState<FxEvent[]>([]);
  const chRef = useRef<RealtimeChannel | null>(null);

  const lastSound = useRef(new Map<string, number>());
  const lastSpecial = useRef(new Map<string, number>());
  const add = useCallback(
    (e: FxEvent) => {
      // צליל מהלוח: רק קבצים מהדלי שלנו, ולא יותר מאחד בשנייה מכל חבר
      if (e.kind === 'sound') {
        const now = Date.now();
        if (!clipPathOk(e.path) || now - (lastSound.current.get(e.from) ?? 0) < 900) return;
        lastSound.current.set(e.from, now);
        e = { ...e, label: String(e.label ?? '').slice(0, 24) };
        void playClip(e.path);
      }
      // אפקט מיוחד: לא יותר מאחד כל 2.5 שניות מכל חבר (שלא יציף את השולחן)
      const special = e.kind === 'emote' && isSpecial(e.emoji);
      if (special) {
        const now = Date.now();
        if (now - (lastSpecial.current.get(e.from) ?? 0) < 2500) return;
        lastSpecial.current.set(e.from, now);
      }
      setEvents((old) => [...old.slice(-15), e]);
      setTimeout(() => setEvents((old) => old.filter((x) => x.id !== e.id)), special ? 4200 : 2800);
      if (e.kind === 'throw') {
        sfx.whoosh(seatPan(e.from), seatPan(e.to));
        setTimeout(() => sfx.splat(e.item, seatPan(e.to)), 650);
        if (e.to === myId) setTimeout(() => vibrate(60), 650);
      } else if (e.kind === 'sip') {
        sfx.slurp(seatPan(e.to), seatPan(e.from));
        setTimeout(() => sfx.chips(4, seatPan(e.from)), 1500);
        if (e.to === myId) vibrate([30, 40, 30, 40, 30, 40, 30, 40, 160]);
        else if (e.from === myId) setTimeout(() => vibrate([40, 30, 80]), 1500);
      } else if (e.kind === 'tip') {
        sfx.chips(3, seatPan(e.from));
        setTimeout(() => sfx.chipStack(seatPan(e.to)), 650);
        if (e.to === myId) setTimeout(() => vibrate([40, 30, 80]), 650);
      } else if (e.kind === 'emote' && special) {
        sfx.special(e.emoji, seatPan(e.to ?? e.from));
        // אפקט על חבר: רק הטלפון שלו רוטט (חזק). אפקט כללי: פצצה וברק מרעידים את כולם
        if (e.to) {
          if (e.to === myId) setTimeout(() => vibrate([80, 40, 80, 40, 200]), e.emoji === '💣' ? 780 : 150);
        } else if (e.emoji === '💣') setTimeout(() => vibrate([60, 40, 160]), 780);
        else if (e.emoji === '⚡') vibrate([30, 60, 90]);
      } else if (e.kind === 'emote') {
        if (e.emoji === '🥤') sfx.slurp(seatPan(e.from), seatPan(e.from), 0.6);
        else sfx.pop(seatPan(e.from));
      }
      else if (e.kind === 'nudge' && e.to === myId) {
        sfx.nudge();
        vibrate([80, 60, 80, 60, 80]);
      } else if (e.kind === 'showme') {
        sfx.pop(seatPan(e.from));
        if (e.to === myId) vibrate([40, 30, 40]);
      }
    },
    [myId],
  );

  useEffect(() => {
    const ch = supabase.channel('fx-' + roomId, { config: { broadcast: { self: true } } });
    ch.on('broadcast', { event: 'fx' }, ({ payload }) => add(payload as FxEvent)).subscribe();
    chRef.current = ch;
    return () => {
      supabase.removeChannel(ch);
    };
  }, [roomId, add]);

  const send = useCallback(
    (e: FxInput) => {
      const payload = { ...e, from: myId, id: Math.random().toString(36).slice(2) } as FxEvent;
      void chRef.current?.send({ type: 'broadcast', event: 'fx', payload });
    },
    [myId],
  );

  // אפקט מקומי בלבד (לא נשלח לאחרים) - למשל אימוג׳י של בוט שהגיע עם הודעה, שכל טלפון מציג בעצמו
  const inject = useCallback((e: { kind: 'emote'; from: string; emoji: string } | { kind: 'throw'; from: string; to: string; item: string } | { kind: 'tip'; from: string; to: string; amount: number }) => {
    add({ ...e, id: Math.random().toString(36).slice(2) } as FxEvent);
  }, [add]);

  return { events, send, inject };
}
