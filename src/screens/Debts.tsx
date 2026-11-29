// לוח חובות: השורה התחתונה שלי מול כל חבר, מאזן החבורה, קיזוז חודשי והיסטוריה.
// חובות נוצרים רק כשסוגרים שולחן בכסף אמיתי - שולחן אימון לא נכנס לכאן אף פעם
import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, BellRing, ChevronDown, Coins, Combine, MessageCircle, ShieldCheck } from 'lucide-react';
import { supabase, gameCall, type Profile } from '../lib/supabase';
import { settle } from '../engine/settle';
import { fmt } from '../lib/balances';
import { useI18n, count } from '../lib/i18n';
import { KITTY, netsByPerson, owedTotals, type PersonNet } from '../lib/debtNets';
import { avatarEmoji } from '../lib/display';
import { Avatar } from '../components/Avatar';
import { AsyncButton, Sheet, toast } from '../components/ui';

interface DebtRow {
  id: number;
  room_id: string | null;
  from_user: string | null;
  to_user: string | null;
  amount: number;
  paid: boolean;
  paid_at: string | null;
  created_at: string;
  note?: string | null; // חוב מאוחד מקיזוז חודשי
  netted?: boolean; // נסגר בקיזוז חודשי (לא שולם בפועל)
}

export function Debts({ profile }: { profile: Profile; onBack?: () => void }) {
  const { tr, lang } = useI18n();
  const [tab, setTab] = useState<'mine' | 'all' | 'paid'>('mine');
  const [debts, setDebts] = useState<DebtRow[] | null>(null);
  const [rooms, setRooms] = useState<Record<string, { name: string; closed_at: string }>>({});
  const [people, setPeople] = useState<Record<string, { name: string; avatar: string }>>({});
  const [open1, setOpen1] = useState<string | null>(null); // איזה חבר פתוח לפירוט
  const [netSheet, setNetSheet] = useState(false);
  // תזכורת שלא הגיעה לטלפון (אין לו התראות) - מציעים לשלוח את אותו נוסח בוואטסאפ
  const [wa, setWa] = useState<{ name: string; text: string } | null>(null);

  const load = useCallback(async () => {
    const { data } = await supabase.from('game_debts').select('*').order('created_at', { ascending: false }).limit(500);
    const rows = (data ?? []) as DebtRow[];
    const roomIds = [...new Set(rows.map((d) => d.room_id).filter(Boolean))] as string[];
    const userIds = [...new Set(rows.flatMap((d) => [d.from_user, d.to_user]).filter(Boolean))] as string[];
    const [r, p] = await Promise.all([
      roomIds.length ? supabase.from('game_rooms').select('id, name, closed_at').in('id', roomIds) : Promise.resolve({ data: [] }),
      userIds.length ? supabase.from('game_profiles').select('id, name, avatar').in('id', userIds) : Promise.resolve({ data: [] }),
    ]);
    setRooms(Object.fromEntries(((r.data ?? []) as { id: string; name: string; closed_at: string }[]).map((x) => [x.id, x])));
    setPeople(Object.fromEntries(((p.data ?? []) as { id: string; name: string; avatar: string }[]).map((x) => [x.id, x])));
    setDebts(rows); // מציגים רק אחרי שהשמות נטענו
  }, []);

  useEffect(() => {
    load();
    const ch = supabase
      .channel('debts')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'game_debts' }, () => load())
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [load]);

  const who = (id: string | null) => (id && id !== KITTY ? (people[id]?.name ?? '?') : tr('הקופה', 'The Kitty'));
  const whoText = (id: string | null) => (id && id !== KITTY ? (people[id] ? `${avatarEmoji(people[id].avatar)} ${people[id].name}`.trim() : '?') : tr('הקופה', 'The Kitty'));
  const dateFmt = (iso?: string | null) => (iso ? new Date(iso).toLocaleDateString(lang === 'he' ? 'he-IL' : 'en-GB', { day: 'numeric', month: 'short' }) : '');
  const monthFmt = (iso: string) => new Date(iso).toLocaleDateString(lang === 'he' ? 'he-IL' : 'en-GB', { month: 'long', year: 'numeric' });
  const Arrow = lang === 'he' ? ArrowLeft : ArrowRight;
  // מאיפה החוב: שם הערב והתאריך, או "קיזוז חודשי"
  const origin = (d: DebtRow) => (d.room_id ? (rooms[d.room_id]?.name ?? '') : (d.note ?? tr('קיזוז חודשי', 'Monthly netting')));
  const when = (d: DebtRow) => dateFmt(d.room_id ? (rooms[d.room_id]?.closed_at ?? d.created_at) : d.created_at);

  const open = (debts ?? []).filter((d) => !d.paid);
  const paid = (debts ?? []).filter((d) => d.paid);
  const mine = open.filter((d) => d.from_user === profile.id || d.to_user === profile.id);
  // השורה התחתונה מול כל חבר: חייב לו 50+75 והוא חייב לי 99 = אני מעביר לו 26
  const perPerson = netsByPerson(profile.id, mine);
  const { owe: iOwe, owed: owedToMe } = owedTotals(perPerson);
  const myNet = Math.round((owedToMe - iOwe) * 100) / 100;
  const toPay = perPerson.filter((n) => n.net < 0);
  const toGet = perPerson.filter((n) => n.net > 0);
  const even = perPerson.filter((n) => n.net === 0);

  // מאזן החבורה + הדרך הקצרה לסגור הכל (מינימום העברות)
  const nets = new Map<string, number>();
  for (const d of open) {
    const f = d.from_user ?? KITTY;
    const t = d.to_user ?? KITTY;
    nets.set(f, (nets.get(f) ?? 0) - Number(d.amount));
    nets.set(t, (nets.get(t) ?? 0) + Number(d.amount));
  }
  const balances = [...nets].map(([id, net]) => ({ id, net: Math.round(net * 100) / 100 })).filter((b) => Math.abs(b.net) > 0.004).sort((a, b) => b.net - a.net);
  const maxAbs = Math.max(1, ...balances.map((b) => Math.abs(b.net)));
  const combined = settle(balances.map((b) => ({ id: b.id, name: b.id, net: b.net })));

  const closeWith = async (n: PersonNet<DebtRow>) => {
    const name = who(n.other);
    const all = count(n.debts.length, 'החוב', 'החובות', 'the debt', 'debts');
    const msg =
      n.net < 0
        ? tr(`העברת ל${name} ₪${fmt(-n.net)}? ${n.debts.length > 1 ? `כל ${all} ביניכם יסומנו כשולמו` : 'החוב יסומן כשולם'}`, `Did you send ${name} ₪${fmt(-n.net)}? ${n.debts.length > 1 ? `All ${all} between you will be marked paid` : 'The debt will be marked paid'}`)
        : n.net > 0
          ? tr(`${name} העביר לך ₪${fmt(n.net)}? ${n.debts.length > 1 ? `כל ${all} ביניכם יסומנו כשולמו` : 'החוב יסומן כשולם'}`, `Did ${name} send you ₪${fmt(n.net)}? ${n.debts.length > 1 ? `All ${all} between you will be marked paid` : 'The debt will be marked paid'}`)
          : tr(`החובות מול ${name} מתקזזים לאפס. לסגור את כולם?`, `Debts with ${name} cancel out. Close them all?`);
    if (!confirm(msg)) return;
    for (const d of n.debts) {
      const { error } = await supabase.rpc('game_mark_debt', { p_id: d.id, p_paid: true });
      if (error) throw new Error(tr('אין הרשאה', 'Not allowed'));
    }
    toast(tr(`הכל סגור מול ${name}`, `All settled with ${name}`), 'win');
    setOpen1(null);
    load();
  };
  const unmark = async (d: DebtRow) => {
    const { error } = await supabase.rpc('game_mark_debt', { p_id: d.id, p_paid: false });
    if (error) throw new Error(tr('אין הרשאה', 'Not allowed'));
    toast(tr('הסימון בוטל', 'Unmarked'), 'win');
    load();
  };

  // "סבתא גובה חובות": מי שבשורה התחתונה חייב לי מקבל תזכורת בקול של סבתא של תמיר
  const remind = async (other: string) => {
    const r = await gameCall<{ ok: boolean; pushed: number; name: string; text: string }>({ op: 'debtNudge', userId: other });
    if (r.pushed > 0) toast(tr(`סבתא של תמיר שלחה תזכורת ל${r.name}`, `Tamir's Grandma reminded ${r.name}`), 'win');
    else setWa({ name: r.name, text: r.text });
  };

  const monthlyNet = async () => {
    const r = await gameCall<{ ok: boolean; before: number; after: number }>({ op: 'admin', action: 'monthlyNet' });
    toast(tr(`קוזז: ${r.before} חובות הפכו ל-${r.after} העברות`, `Netted: ${r.before} debts became ${r.after} transfers`), 'win');
    setNetSheet(false);
    load();
  };

  const shareText = () => {
    const lines = combined.map((t) =>
      lang === 'he' ? `${whoText(t.from)} מעביר/ה ל${whoText(t.to)} ${fmt(t.amount)}₪` : `${whoText(t.from)} pays ${whoText(t.to)} ₪${fmt(t.amount)}`,
    );
    return [`King Jack - ${tr('איך סוגרים את כל החובות', 'How to close all debts')}`, '', ...lines].join('\n');
  };

  const Face = ({ id, size = 40 }: { id: string | null; size?: number }) =>
    id && id !== KITTY ? (
      <Avatar name={people[id]?.name ?? '?'} emoji={people[id]?.avatar} size={size} />
    ) : (
      <span className="dl-kitty" style={{ width: size, height: size }} aria-hidden="true">
        <Coins size={size * 0.5} />
      </span>
    );

  // כרטיס אחד לכל חבר: מי מעביר למי כמה (אחרי קיזוז), פירוט הערבים בלחיצה, ופעולות
  const PersonCard = ({ n }: { n: PersonNet<DebtRow> }) => {
    const other = n.other === KITTY ? null : n.other;
    const name = who(other);
    const expanded = open1 === n.other;
    const one = n.debts.length === 1 ? n.debts[0] : null;
    const line =
      n.net < 0 ? tr(`אתה מעביר ל${name}`, `You pay ${name}`) : n.net > 0 ? tr(`${name} מעביר לך`, `${name} pays you`) : tr('מתקזז לאפס', 'Cancels out');
    const sub = one ? [origin(one), when(one)].filter(Boolean).join(', ') : tr(`${n.debts.length} חובות, אחרי קיזוז ביניכם`, `${n.debts.length} debts, after netting`);
    return (
      <div className={`dl-card ${n.net < 0 ? 'pay' : n.net > 0 ? 'get' : 'even'}`}>
        <button type="button" className="dl-main" aria-expanded={expanded} onClick={() => setOpen1(expanded ? null : n.other)}>
          <Face id={other} />
          <span className="dl-text">
            <b dir="auto">{name}</b>
            <span>{line}</span>
            <small dir="auto">{sub}</small>
          </span>
          <b className="dl-amt">₪{fmt(Math.abs(n.net))}</b>
          <ChevronDown size={18} className="dl-chev" aria-hidden="true" />
        </button>
        {expanded && (
          <div className="dl-detail">
            {n.debts.map((d) => {
              const toMe = d.to_user === profile.id;
              return (
                <div key={d.id} className="dl-drow">
                  <span dir="auto">{origin(d)}</span>
                  <span className="dl-date">{when(d)}</span>
                  <b className={toMe ? 'pos' : 'neg'} dir="ltr">
                    {toMe ? '+' : '−'}₪{fmt(Number(d.amount))}
                  </b>
                </div>
              );
            })}
            {n.debts.length > 1 && (
              <div className="dl-drow total">
                <span>{tr('בשורה התחתונה', 'Bottom line')}</span>
                <span />
                <b className={n.net > 0 ? 'pos' : n.net < 0 ? 'neg' : ''} dir="ltr">
                  {n.net > 0 ? '+' : n.net < 0 ? '−' : ''}₪{fmt(Math.abs(n.net))}
                </b>
              </div>
            )}
          </div>
        )}
        <div className="dl-actions">
          {n.net > 0 && other && (
            <AsyncButton className="btn small ghost" label={tr(`תזכורת מסבתא ל${name}`, `Grandma reminds ${name}`)} onClick={() => remind(other)}>
              <BellRing size={16} /> {tr('תזכורת מסבתא', 'Grandma reminder')}
            </AsyncButton>
          )}
          <AsyncButton className="btn small primary" onClick={() => closeWith(n)}>
            {n.net < 0 ? tr('העברתי', 'I paid') : n.net > 0 ? tr('קיבלתי', 'I got it') : tr('לסגור', 'Close')}
          </AsyncButton>
        </div>
      </div>
    );
  };

  // היסטוריה: לפי חודשים
  const byMonth = new Map<string, DebtRow[]>();
  for (const d of paid) {
    const k = monthFmt(d.paid_at ?? d.created_at);
    byMonth.set(k, [...(byMonth.get(k) ?? []), d]);
  }

  return (
    <div className="screen has-nav">
      <header className="topbar">
        <h1>{tr('חובות', 'Debts')}</h1>
      </header>
      <div className="content">
        <section className={`dl-hero ${myNet < 0 ? 'neg' : myNet > 0 ? 'pos' : ''}`} aria-label={tr('השורה התחתונה שלך', 'Your bottom line')}>
          <span className="dl-hero-label">{tr('השורה התחתונה שלך', 'Your bottom line')}</span>
          <b className="dl-hero-num">{myNet === 0 ? tr('מאוזן', 'All square') : `₪${fmt(Math.abs(myNet))}`}</b>
          <span className="dl-hero-sub">
            {myNet < 0 ? tr('בסך הכל אתה צריך להעביר', 'In total you need to pay') : myNet > 0 ? tr('בסך הכל מגיע לך', 'In total you are owed') : tr('אין לך חובות פתוחים', 'You have no open debts')}
          </span>
          {(iOwe > 0 || owedToMe > 0) && (
            <div className="dl-hero-split">
              <div>
                <span>{tr('להעביר', 'To pay')}</span>
                <b className={iOwe > 0 ? 'neg' : ''}>₪{fmt(iOwe)}</b>
              </div>
              <div>
                <span>{tr('לקבל', 'To receive')}</span>
                <b className={owedToMe > 0 ? 'pos' : ''}>₪{fmt(owedToMe)}</b>
              </div>
            </div>
          )}
        </section>

        <div className="tabs" role="tablist">
          <button role="tab" aria-selected={tab === 'mine'} className={tab === 'mine' ? 'active' : ''} onClick={() => setTab('mine')}>
            {tr('שלי', 'Mine')}
            {perPerson.length > 0 && <span className="tab-count">{perPerson.length}</span>}
          </button>
          <button role="tab" aria-selected={tab === 'all'} className={tab === 'all' ? 'active' : ''} onClick={() => setTab('all')}>
            {tr('כל החבורה', 'Everyone')}
          </button>
          <button role="tab" aria-selected={tab === 'paid'} className={tab === 'paid' ? 'active' : ''} onClick={() => setTab('paid')}>
            {tr('היסטוריה', 'History')}
          </button>
        </div>

        {debts == null && (
          <div className="center pad">
            <span className="spinner" />
          </div>
        )}

        {tab === 'mine' &&
          debts &&
          (perPerson.length === 0 ? (
            <div className="empty">{tr('אין לך חובות פתוחים. כל הכבוד.', 'No open debts. Nice.')}</div>
          ) : (
            <>
              {toPay.length > 0 && (
                <>
                  <h3 className="section-title">{tr('אתה מעביר', 'You pay')}</h3>
                  <div className="dl-list">
                    {toPay.map((n) => (
                      <PersonCard key={n.other} n={n} />
                    ))}
                  </div>
                </>
              )}
              {toGet.length > 0 && (
                <>
                  <h3 className="section-title">{tr('מעבירים לך', 'You receive')}</h3>
                  <div className="dl-list">
                    {toGet.map((n) => (
                      <PersonCard key={n.other} n={n} />
                    ))}
                  </div>
                </>
              )}
              {even.length > 0 && (
                <>
                  <h3 className="section-title">{tr('מתקזז לאפס', 'Cancels out')}</h3>
                  <div className="dl-list">
                    {even.map((n) => (
                      <PersonCard key={n.other} n={n} />
                    ))}
                  </div>
                </>
              )}
              <p className="hint center">
                {tr('הסכום מול כל חבר הוא אחרי קיזוז כל הערבים ביניכם. לחיצה על כרטיס מראה את הפירוט.', 'The amount per friend is after netting all nights between you. Tap a card for the breakdown.')}
              </p>
            </>
          ))}

        {tab === 'all' && debts && (
          <>
            {balances.length === 0 ? (
              <div className="empty">{tr('אין חובות פתוחים בחבורה', 'No open debts in the group')}</div>
            ) : (
              <>
                <h3 className="section-title">{tr('מאזן החבורה', 'Group balance')}</h3>
                <div className="dl-balances">
                  {balances.map((b) => (
                    <div key={b.id} className="dl-bal">
                      <Face id={b.id} size={32} />
                      <span className="dl-bal-name" dir="auto">
                        {who(b.id)}
                      </span>
                      <span className={`dl-bar ${b.net < 0 ? 'neg' : 'pos'}`} aria-hidden="true">
                        <i style={{ width: `${Math.max(6, (Math.abs(b.net) / maxAbs) * 100)}%` }} />
                      </span>
                      <b className={b.net < 0 ? 'neg' : 'pos'} dir="ltr">
                        {b.net > 0 ? '+' : '−'}₪{fmt(Math.abs(b.net))}
                      </b>
                    </div>
                  ))}
                </div>

                <h3 className="section-title">{tr('הדרך הקצרה לסגור הכל', 'The shortest way to close everything')}</h3>
                <div className="dl-transfers">
                  {combined.map((t, i) => (
                    <div key={i} className="dl-tr">
                      <span dir="auto">{who(t.from)}</span>
                      <Arrow size={15} aria-label={tr('מעביר ל', 'pays')} />
                      <span dir="auto">{who(t.to)}</span>
                      <b>₪{fmt(t.amount)}</b>
                    </div>
                  ))}
                </div>
                <p className="hint">
                  {tr(
                    `${count(open.length, 'חוב פתוח', 'חובות פתוחים', 'open debt', 'open debts')} נסגרים ב-${count(combined.length, 'העברה אחת', 'העברות', 'one transfer', 'transfers')}. המאזן של כל אחד לא משתנה, רק מי מעביר למי.`,
                    `${count(open.length, 'חוב פתוח', 'חובות פתוחים', 'open debt', 'open debts')} close with ${count(combined.length, 'העברה אחת', 'העברות', 'one transfer', 'transfers')}. Everyone's balance stays the same, only who pays whom changes.`,
                  )}
                </p>
                <a className="btn whatsapp block" href={`https://wa.me/?text=${encodeURIComponent(shareText())}`} target="_blank" rel="noreferrer">
                  <MessageCircle size={18} /> {tr('שליחה לקבוצה בוואטסאפ', 'Send to the WhatsApp group')}
                </a>

                <section className="dl-monthly">
                  <div className="dl-monthly-head">
                    <Combine size={20} aria-hidden="true" />
                    <b>{tr('קיזוז חודשי', 'Monthly netting')}</b>
                  </div>
                  <p>
                    {tr(
                      'פעם בחודש מאחדים את כל החובות הפתוחים להעברות האלה. אחרי הקיזוז כל אחד רואה אצלו רק את ההעברה שלו, ואפשר לסמן אותה כשולמה כרגיל.',
                      'Once a month, all open debts are merged into the transfers above. After that everyone sees only their own transfer, and marks it paid as usual.',
                    )}
                  </p>
                  {profile.is_admin ? (
                    <button className="btn primary block" disabled={combined.length >= open.length} onClick={() => setNetSheet(true)}>
                      {combined.length >= open.length ? tr('אין מה לאחד כרגע', 'Nothing to merge right now') : tr('לבצע קיזוז חודשי', 'Run monthly netting')}
                    </button>
                  ) : (
                    <p className="hint">{tr('המנהל מבצע את הקיזוז מהמסך הזה.', 'The admin runs the netting from this screen.')}</p>
                  )}
                </section>
                {profile.is_admin && (
                  <AsyncButton
                    className="btn ghost block"
                    onClick={async () => {
                      if (!confirm(tr('לסמן את כל החובות הפתוחים כשולמו? (רק אחרי שכולם העבירו)', 'Mark ALL open debts as paid? (only after everyone paid)'))) return;
                      await gameCall({ op: 'admin', action: 'settleAll' });
                      toast(tr('כל החובות נסגרו', 'All debts closed'), 'win');
                      load();
                    }}
                  >
                    <ShieldCheck size={18} /> {tr('כולם העבירו: סגירת כל החובות', 'Everyone paid: close all debts')}
                  </AsyncButton>
                )}
              </>
            )}
          </>
        )}

        {tab === 'paid' &&
          debts &&
          (paid.length === 0 ? (
            <div className="empty">{tr('עוד לא סומנו תשלומים', 'No payments marked yet')}</div>
          ) : (
            [...byMonth].map(([month, rows]) => (
              <div key={month}>
                <h3 className="section-title">{month}</h3>
                <div className="dl-history">
                  {rows.map((d) => (
                    <div key={d.id} className={`dl-hrow ${d.netted ? 'netted' : ''}`}>
                      <div className="grow">
                        <div className="dl-hwho">
                          <span dir="auto">{who(d.from_user)}</span>
                          <Arrow size={14} aria-label={tr('שילם ל', 'paid')} />
                          <span dir="auto">{who(d.to_user)}</span>
                        </div>
                        <small dir="auto">
                          {origin(d)}
                          {d.netted ? tr(', אוחד בקיזוז החודשי', ', merged in monthly netting') : tr(`, שולם ${dateFmt(d.paid_at)}`, `, paid ${dateFmt(d.paid_at)}`)}
                        </small>
                      </div>
                      <b className="dl-hamt">₪{fmt(Number(d.amount))}</b>
                      {!d.netted && (profile.is_admin || d.from_user === profile.id || d.to_user === profile.id) && (
                        <AsyncButton className="btn small ghost" onClick={() => unmark(d)}>
                          {tr('ביטול', 'Undo')}
                        </AsyncButton>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            ))
          ))}
        <p className="hint center">{tr('חובות נוצרים רק כשסוגרים שולחן בכסף אמיתי. שולחן אימון לא נכנס לחובות.', 'Debts are created only when a real-money table closes. Practice tables never count.')}</p>
      </div>

      <Sheet
        open={netSheet}
        onClose={() => setNetSheet(false)}
        title={tr('קיזוז חודשי', 'Monthly netting')}
        footer={
          <AsyncButton className="btn primary block big" onClick={monthlyNet}>
            {tr(`לאחד ${open.length} חובות ל-${combined.length} העברות`, `Merge ${open.length} debts into ${combined.length} transfers`)}
          </AsyncButton>
        }
      >
        <p className="tk-explain">
          {tr(
            'כל החובות הפתוחים יסומנו "אוחדו בקיזוז", ובמקומם ייווצרו ההעברות האלה. המאזן של כל אחד נשאר בדיוק אותו דבר.',
            'All open debts are marked "merged", and these transfers replace them. Everyone’s balance stays exactly the same.',
          )}
        </p>
        <div className="dl-transfers">
          {combined.map((t, i) => (
            <div key={i} className="dl-tr">
              <span dir="auto">{who(t.from)}</span>
              <Arrow size={15} />
              <span dir="auto">{who(t.to)}</span>
              <b>₪{fmt(t.amount)}</b>
            </div>
          ))}
        </div>
      </Sheet>

      <Sheet
        open={!!wa}
        onClose={() => setWa(null)}
        title={tr('התזכורת לא הגיעה לטלפון', 'The reminder did not reach the phone')}
        footer={
          wa && (
            <a
              className="btn whatsapp block big"
              href={`https://wa.me/?text=${encodeURIComponent(`${wa.text}\n${location.origin}${location.pathname}?debts=1`)}`}
              target="_blank"
              rel="noreferrer"
              onClick={() => setWa(null)}
            >
              <MessageCircle size={18} /> {tr('שליחה בוואטסאפ', 'Send on WhatsApp')}
            </a>
          )
        }
      >
        <p className="tk-explain" dir="auto">
          {tr(`ל${wa?.name ?? ''} אין התראות פעילות (או שהוא באמצע משחק). אפשר לשלוח את התזכורת של סבתא בוואטסאפ:`, `${wa?.name ?? ''} has notifications off (or is mid-game). You can send Grandma's reminder on WhatsApp:`)}
        </p>
        <blockquote className="debt-quote" dir="auto">
          {wa?.text}
        </blockquote>
      </Sheet>
    </div>
  );
}
