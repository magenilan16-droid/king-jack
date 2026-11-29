// טיפ לחבר בשולחן: בוחרים סכום ושולחים. הז׳טונים עוברים ממני אליו (נרשם בשרת, כולם רואים אותם עפים)
import { useState } from 'react';
import { HandCoins } from 'lucide-react';
import { useI18n } from '../lib/i18n';
import { fmt } from '../lib/balances';
import { AsyncButton } from './ui';
import type { RoomState } from '../lib/useRoom';
import type { HState } from '../engine/holdem';
import type { BJState } from '../engine/blackjack';

export function TipBox({ s, myId, name, onTip }: { s: RoomState; myId: string; name: string; onTip: (amount: number) => Promise<void> }) {
  const { tr } = useI18n();
  const [sel, setSel] = useState<number | null>(null);
  const me = s.players.find((p) => p.id === myId);
  if (!me) return null;
  const holdem = s.kind === 'holdem';
  const unit = Math.max(1, holdem ? (s as HState).settings.bb : (s as BJState).settings.minBet);
  const options = (holdem ? [1, 5, 10, 25] : [1, 2, 5, 10]).map((k) => k * unit).filter((a) => a <= me.chips);
  const hp = holdem ? (s as HState).players.find((p) => p.id === myId) : null;
  const running = holdem && (s as HState).phase !== 'waiting' && (s as HState).phase !== 'showdown';
  const blocked =
    holdem && running && hp?.inHand && !hp.folded
      ? tr('אפשר לתת טיפ אחרי פולד או בין ידיים', 'You can tip after folding or between hands')
      : !holdem && (s as BJState).phase === 'playing'
        ? tr('אפשר לתת טיפ בין סיבובים', 'You can tip between rounds')
        : options.length === 0
          ? tr('אין לך מספיק ז׳טונים לטיפ', 'Not enough chips for a tip')
          : null;
  const amount = sel != null && options.includes(sel) ? sel : null;
  return (
    <div className="tip-box">
      <div className="label">
        <HandCoins size={15} aria-hidden="true" /> {tr(`טיפ ל${name}`, `Tip ${name}`)}
      </div>
      {!blocked && (
        <div className="tip-amounts" role="group" aria-label={tr('סכום הטיפ', 'Tip amount')}>
          {options.map((a) => (
            <button key={a} type="button" className={amount === a ? 'on' : ''} aria-pressed={amount === a} onClick={() => setSel(a)}>
              {fmt(a)}
            </button>
          ))}
        </div>
      )}
      {blocked ? (
        <p className="hint">{blocked}</p>
      ) : (
        <AsyncButton className="btn block tip-go" disabled={amount == null} onClick={() => onTip(amount!)}>
          {amount == null ? tr('בחרו סכום', 'Pick an amount') : tr(`לתת ל${name} ${fmt(amount)}`, `Give ${name} ${fmt(amount)}`)}
        </AsyncButton>
      )}
    </div>
  );
}
