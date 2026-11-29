// הגדרות השולחן באמצע הערב (רק המארח): אימון / כסף אמיתי, קנייה, בליינדים, קניות חוזרות, זמן לתור
import { useState } from 'react';
import { useI18n } from '../lib/i18n';
import { fmt } from '../lib/balances';
import { gameCall } from '../lib/supabase';
import { Sheet, AsyncButton, NumberStepper, toast } from './ui';
import { FormRow, Pick } from '../screens/CreateSheet';
import type { RoomState } from '../lib/useRoom';
import type { HSettings } from '../engine/holdem';
import type { BJSettings } from '../engine/blackjack';

type Vals = {
  mode: 'real' | 'demo';
  buyIn: number;
  bb: number;
  blindUp: number;
  minBet: number;
  maxBet: number;
  dealerMode: 'house' | 'player';
  maxRebuys: number | null;
  turnSeconds: number;
};

function current(s: RoomState, mode: 'real' | 'demo'): Vals {
  const st = s.settings as Partial<HSettings & BJSettings>;
  return {
    mode,
    buyIn: st.buyIn ?? 200,
    bb: st.bb ?? 2,
    blindUp: st.blindUpMinutes ?? 0,
    minBet: st.minBet ?? 10,
    maxBet: st.maxBet ?? 200,
    dealerMode: st.dealerMode ?? 'house',
    maxRebuys: st.maxRebuys ?? null,
    turnSeconds: st.turnSeconds ?? 20,
  };
}

export function TableSettings({
  open,
  onClose,
  roomId,
  s,
  moneyMode,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  roomId: string;
  s: RoomState;
  moneyMode: 'real' | 'demo';
  onSaved: () => void;
}) {
  const { tr } = useI18n();
  const holdem = s.kind === 'holdem';
  const [v, setV] = useState<Vals>(() => current(s, moneyMode));
  // בכל פתיחה מתחילים מההגדרות הנוכחיות של השולחן
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setV(current(s, moneyMode));
  }
  const set = <K extends keyof Vals>(k: K, val: Vals[K]) => setV((o) => ({ ...o, [k]: val }));
  const base = current(s, moneyMode);

  const save = async () => {
    // שולחים רק מה שהשתנה
    const patch: Record<string, unknown> = {};
    const keys: [keyof Vals, string][] = holdem
      ? [
          ['buyIn', 'buyIn'],
          ['bb', 'bb'],
          ['blindUp', 'blindUpMinutes'],
          ['maxRebuys', 'maxRebuys'],
          ['turnSeconds', 'turnSeconds'],
        ]
      : [
          ['buyIn', 'buyIn'],
          ['minBet', 'minBet'],
          ['maxBet', 'maxBet'],
          ['dealerMode', 'dealerMode'],
          ['maxRebuys', 'maxRebuys'],
          ['turnSeconds', 'turnSeconds'],
        ];
    for (const [k, name] of keys) if (v[k] !== base[k]) patch[name] = v[k];
    if (v.mode !== moneyMode) {
      const msg =
        v.mode === 'real'
          ? tr('להעביר את השולחן לכסף אמיתי? כשתסגרו את השולחן, כל הערב (גם מה ששוחק עד עכשיו) ייכנס לחובות.', 'Switch to real money? When you close the table, the whole night (including what was played so far) goes into debts.')
          : tr('להעביר את השולחן לאימון? שום דבר מהשולחן הזה לא ייכנס לחובות ולקיזוזים.', 'Switch to practice? Nothing from this table will go into debts or netting.');
      if (!confirm(msg)) return;
    }
    if (!Object.keys(patch).length && v.mode === moneyMode) return onClose();
    await gameCall({ op: 'settings', roomId, settings: patch, moneyMode: v.mode });
    toast(tr('ההגדרות עודכנו', 'Settings updated'), 'win');
    onSaved();
    onClose();
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={tr('הגדרות השולחן', 'Table settings')}
      className="create-sheet"
      footer={
        <AsyncButton className="btn primary block big" onClick={save}>
          {tr('שמירה', 'Save')}
        </AsyncButton>
      }
    >
      <div>
        <div className="seg" role="group" aria-label={tr('סוג שולחן', 'Table type')}>
          <button type="button" className={v.mode === 'real' ? 'active' : ''} aria-pressed={v.mode === 'real'} onClick={() => set('mode', 'real')}>
            {tr('כסף אמיתי', 'Real money')}
          </button>
          <button type="button" className={v.mode === 'demo' ? 'active' : ''} aria-pressed={v.mode === 'demo'} onClick={() => set('mode', 'demo')}>
            {tr('אימון', 'Practice')}
          </button>
        </div>
        <p className="hint fl-hint">
          {v.mode === 'real'
            ? tr('בסגירת השולחן כל הערב נכנס לחובות ולקיזוזים.', 'When the table closes, the whole night goes into debts and netting.')
            : tr('אימון: שום דבר מהשולחן הזה לא נכנס לחובות ולקיזוזים.', 'Practice: nothing from this table goes into debts or netting.')}
        </p>
      </div>

      <div className="form-list">
        <FormRow label={tr('קנייה', 'Buy-in')} sub={tr('מהקנייה הבאה', 'From the next buy-in')}>
          <NumberStepper value={v.buyIn} onChange={(n) => set('buyIn', n)} step={50} min={10} label={tr('קנייה', 'Buy-in')} />
        </FormRow>
        {holdem ? (
          <>
            <FormRow label={tr('ביג בליינד', 'Big blind')} sub={tr(`סמול ${fmt(Math.floor(v.bb / 2))}, מהיד הבאה`, `Small ${fmt(Math.floor(v.bb / 2))}, from the next hand`)}>
              <NumberStepper value={v.bb} onChange={(n) => set('bb', n)} step={2} min={2} label={tr('ביג בליינד', 'Big blind')} />
            </FormRow>
            <FormRow label={tr('בליינדים עולים', 'Rising blinds')} sub={tr('כל כמה דקות', 'Every N minutes')}>
              <Pick
                label={tr('בליינדים עולים', 'Rising blinds')}
                value={v.blindUp}
                onChange={(n) => set('blindUp', n)}
                options={[
                  { v: 0, t: tr('לא', 'Off') },
                  { v: 10, t: '10' },
                  { v: 15, t: '15' },
                  { v: 20, t: '20' },
                  { v: 30, t: '30' },
                ]}
              />
            </FormRow>
          </>
        ) : (
          <>
            <FormRow label={tr('הימור מינימום', 'Minimum bet')}>
              <NumberStepper value={v.minBet} onChange={(n) => set('minBet', n)} step={5} min={1} label={tr('הימור מינימום', 'Minimum bet')} />
            </FormRow>
            <FormRow label={tr('הימור מקסימום', 'Maximum bet')}>
              <NumberStepper value={v.maxBet} onChange={(n) => set('maxBet', n)} step={50} min={v.minBet} label={tr('הימור מקסימום', 'Maximum bet')} />
            </FormRow>
            <FormRow label={tr('דילר', 'Dealer')}>
              <Pick
                label={tr('דילר', 'Dealer')}
                value={v.dealerMode}
                onChange={(m) => set('dealerMode', m)}
                options={[
                  { v: 'house', t: tr('המחשב', 'Computer') },
                  { v: 'player', t: tr('חבר כבנק', 'A friend') },
                ]}
              />
            </FormRow>
          </>
        )}
        <FormRow label={tr('קניות חוזרות', 'Rebuys')} sub={tr('לכל שחקן', 'Per player')}>
          <Pick
            label={tr('קניות חוזרות', 'Rebuys')}
            value={v.maxRebuys}
            onChange={(n) => set('maxRebuys', n)}
            options={[
              { v: 0, t: tr('בלי', 'None') },
              { v: 1, t: '1' },
              { v: 2, t: '2' },
              { v: 3, t: '3' },
              { v: null, t: '∞', aria: tr('ללא הגבלה', 'Unlimited') },
            ]}
          />
        </FormRow>
        <FormRow label={tr('זמן לתור', 'Turn time')} sub={tr('בשניות', 'Seconds')}>
          <Pick label={tr('זמן לתור', 'Turn time')} value={v.turnSeconds} onChange={(n) => set('turnSeconds', n)} options={[15, 20, 30, 45].map((n) => ({ v: n, t: String(n) }))} />
        </FormRow>
      </div>
    </Sheet>
  );
}
