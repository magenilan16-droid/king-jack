// מנוע טקסס הולדם (No-Limit) מרובה משתתפים, וגם אומהה (Pot-Limit, 4 קלפים ביד)
import { type Card, newDeck, shuffle } from './cards.ts';
import { bestFor, HAND_NAMES } from './handEval.ts';
import { pokerBotPlan } from './pokerBot.ts';
import { showdownEquity } from './equity.ts';
import { type PlayerBase, type LedgerEffect, fail, turnMs, MAX_STRIKES, cashoutEffects } from './common.ts';

export interface HPlayer extends PlayerBase {
  inHand: boolean;
  folded: boolean;
  allIn: boolean;
  bet: number; // בסיבוב ההימורים הנוכחי
  total: number; // בכל היד
  acted: boolean;
  sitOut: boolean;
  leaving?: boolean;
  pending: number; // קנייה שתיכנס ביד הבאה
  strikes?: number; // כמה פעמים ברצף נגמר לו הזמן
  startChips?: number; // כמה היו לו בתחילת היד (לחישוב רווח ביד)
  shown: Card[] | null;
  lastAction: string | null; // קוד: fold / check / call:N / raise:N / allin / sb:N / bb:N / left
}

export interface HSettings {
  sb: number;
  bb: number;
  buyIn: number;
  turnSeconds?: number;
  blindUpMinutes?: number; // 0 = בליינדים קבועים
  baseBb?: number; // הביג בליינד ההתחלתי
  maxRebuys?: number | null; // null = ללא הגבלה
  variant?: 'omaha'; // אומהה פוט-לימיט. בלי = טקסס הולדם נו-לימיט
}

export interface HWinner {
  id: string;
  name: string;
  amount: number;
  cat: number; // סוג היד (0-8), -1 = כולם קיפלו
  best?: Card[]; // 5 הקלפים הטובים
}

// קופה (ראשית או צדדית) ומי זכה בה
export interface PotResult {
  amount: number;
  eligible: string[];
  winners: string[];
}

export interface HandLogEntry {
  st: string; // שלב: preflop / flop / turn / river
  id: string;
  a: string; // קוד פעולה
}

// רשומת היסטוריה של יד שהסתיימה
export interface HoldemHandRecord {
  kind: 'holdem';
  variant?: 'omaha';
  no: number;
  board: Card[];
  pot: number;
  blinds: [number, number];
  reason: 'fold' | 'showdown';
  players: {
    id: string;
    name: string;
    avatar: string;
    isBot: boolean;
    net: number;
    folded: boolean;
    shown: Card[] | null;
    cat?: number;
    best?: Card[];
  }[];
  winners: HWinner[];
  pots: PotResult[];
  log: HandLogEntry[];
}

// מכפילי בליינדים לפי שלב
export const BLIND_MULT = [1, 1.5, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64, 96, 128];

export type HPhase = 'waiting' | 'preflop' | 'flop' | 'turn' | 'river' | 'showdown';

export interface HState {
  kind: 'holdem';
  phase: HPhase;
  players: HPlayer[];
  board: Card[];
  dealerIdx: number;
  currentBet: number;
  minRaise: number;
  turnId: string | null;
  turnDeadline: number | null;
  handNo: number;
  winners: HWinner[];
  settings: HSettings;
  hostId: string;
  log: string[];
  handLog?: HandLogEntry[];
  lastHand?: HoldemHandRecord | null;
  potResults?: PotResult[];
  blindLevel?: number;
  levelStartedAt?: number | null;
  buyCount?: Record<string, number>;
  // אול-אין: הלוח נחשף לאט, ולכל שחקן - הסיכוי לנצח (באחוזים) בכל שלב
  runout?: Runout | null;
  // כולם קיפלו - אילו קלפים היו יוצאים ללוח ("מה היה יוצא?")
  rabbit?: { hand: number; cards: Card[] } | null;
}

export interface Runout {
  hand: number;
  from: number; // כמה קלפים היו על הלוח כשכולם היו באול-אין
  eq: Record<string, number[]>; // לכל שחקן: אחוז ניצחון בכל שלב (from, ואז כל רחוב עד 5 קלפים)
}

// כמה זמן ההצגה של אול-אין (מילישניות): הפסקה עם הקלפים הפתוחים, ואז כל רחוב, והריבר הכי לאט
export const RUNOUT_STEP = { start: 1500, flop: 1700, turn: 1900, river: 2700 };
// אורכי הלוח בכל שלב של ההצגה. למשל מ-0: [0, 3, 4, 5]
export function runoutStages(from: number): number[] {
  const out = [from];
  for (const len of [3, 4, 5]) if (len > from) out.push(len);
  return out;
}
// מתי נחשף כל שלב (מתחילת ההצגה), והאחרון = מתי מכריזים על המנצח
export function runoutTimes(from: number): number[] {
  const st = runoutStages(from);
  const t = [0];
  let acc = RUNOUT_STEP.start;
  for (let i = 1; i < st.length; i++) {
    t.push(acc);
    acc += st[i] === 3 ? RUNOUT_STEP.flop : st[i] === 4 ? RUNOUT_STEP.turn : RUNOUT_STEP.river;
  }
  t.push(acc);
  return t;
}
export const runoutMs = (from: number) => {
  const t = runoutTimes(from);
  return t[t.length - 1];
};

export interface HSecret {
  deck: Card[];
  holes: Record<string, Card[]>;
  // מה הבוט שבתור החליט ומתי הוא "יסיים לחשוב" (סודי - שאף אחד לא יראה מראש)
  bot?: { id: string; hand: number; n: number; move: HMove; at: number } | null;
  // פעולות מראש של שחקנים (סודי - שאף אחד לא יידע שבחרת צ׳ק/פולד)
  pre?: Record<string, PreAction>;
}

// פעולה מראש: השרת מבצע אותה ברגע שמגיע התור, באותו רגע שהקודם שיחק - בלי לחכות לטלפון
export type PreKind = 'checkfold' | 'check' | 'call' | 'any';
export interface PreAction {
  kind: PreKind;
  hand: number;
  phase: string;
  toCall: number;
}

export interface HFull {
  pub: HState;
  sec: HSecret;
}

export type HMove =
  | { type: 'start' }
  | { type: 'fold' }
  | { type: 'check' }
  | { type: 'call' }
  | { type: 'raise'; to: number }
  | { type: 'allin' }
  | { type: 'next' }
  | { type: 'timeout' }
  | { type: 'bot' }
  | { type: 'sitOut'; value: boolean }
  | { type: 'pre'; kind: PreKind | null; toCall?: number }
  | { type: 'show' };

const MAX_PLAYERS = 10;

export function potSize(s: HState): number {
  return s.players.reduce((a, p) => a + p.total, 0);
}

export const isOmaha = (s: HState) => s.settings.variant === 'omaha';

// פוט-לימיט: הכי הרבה שמותר להעלות אליו = ההימור הנוכחי + הקופה אחרי שמשווים
export function potLimitTo(s: HState, p: HPlayer): number {
  const toCall = Math.max(0, s.currentBet - p.bet);
  return s.currentBet + potSize(s) + toCall;
}

export function canAct(p: HPlayer): boolean {
  return p.inHand && !p.folded && !p.allIn;
}

function log(s: HState, msg: string) {
  s.log.push(msg);
  if (s.log.length > 30) s.log.splice(0, s.log.length - 30);
}

// ---------- יצירה וניהול ----------
export function createHoldem(host: PlayerBase, settings: HSettings): { full: HFull; effects: LedgerEffect[] } {
  const full: HFull = {
    pub: {
      kind: 'holdem',
      phase: 'waiting',
      players: [],
      board: [],
      dealerIdx: -1,
      currentBet: 0,
      minRaise: settings.bb,
      turnId: null,
      turnDeadline: null,
      handNo: 0,
      winners: [],
      settings,
      hostId: host.id,
      log: [],
    },
    sec: { deck: [], holes: {} },
  };
  const effects = joinHoldem(full, host, settings.buyIn);
  return { full, effects };
}

export function joinHoldem(f: HFull, p: PlayerBase, buyIn: number): LedgerEffect[] {
  const s = f.pub;
  const existing = s.players.find((x) => x.id === p.id);
  if (existing) {
    existing.leaving = false;
    existing.sitOut = false;
    return [];
  }
  if (s.players.length >= MAX_PLAYERS) fail('השולחן מלא (10 שחקנים) - פתחו שולחן נוסף');
  if (!(buyIn > 0)) fail('סכום קנייה לא תקין');
  s.players.push({
    ...p,
    chips: Math.floor(buyIn),
    inHand: false,
    folded: false,
    allIn: false,
    bet: 0,
    total: 0,
    acted: false,
    sitOut: false,
    pending: 0,
    shown: null,
    lastAction: null,
  });
  log(s, `${p.name} התיישב/ה עם ${buyIn}`);
  return [{ playerId: p.id, isBot: p.isBot, name: p.name, kind: 'buyin', amount: Math.floor(buyIn) }];
}

export function rebuyHoldem(f: HFull, playerId: string, amount: number): LedgerEffect[] {
  const s = f.pub;
  const p = s.players.find((x) => x.id === playerId) ?? fail('לא נמצא שחקן');
  amount = Math.floor(amount);
  if (!(amount > 0)) fail('סכום לא תקין');
  if (p.inHand && !p.folded && isHandRunning(s)) {
    p.pending += amount;
    log(s, `${p.name} קנה/תה ${amount} (ייכנס ביד הבאה)`);
  } else {
    p.chips += amount;
    log(s, `${p.name} קנה/תה עוד ${amount}`);
  }
  return [{ playerId: p.id, isBot: p.isBot, name: p.name, kind: 'buyin', amount }];
}

function isHandRunning(s: HState) {
  return s.phase !== 'waiting' && s.phase !== 'showdown';
}

export function leaveHoldem(f: HFull, playerId: string, now: number): LedgerEffect[] {
  const s = f.pub;
  const idx = s.players.findIndex((x) => x.id === playerId);
  if (idx < 0) return [];
  const p = s.players[idx];
  if (isHandRunning(s) && p.inHand) {
    p.leaving = true;
    if (p.allIn && !p.folded) return [];
    if (!p.folded) {
      const wasTurn = s.turnId === p.id;
      p.folded = true;
      p.lastAction = 'left';
      if (wasTurn || s.players.filter((x) => x.inHand && !x.folded).length <= 1) {
        advance(f, now, wasTurn ? p.id : null);
      }
    }
    return [];
  }
  return removeAt(f, idx);
}

function removeAt(f: HFull, idx: number): LedgerEffect[] {
  const s = f.pub;
  const p = s.players[idx];
  s.players.splice(idx, 1);
  if (idx <= s.dealerIdx) s.dealerIdx--;
  delete f.sec.holes[p.id];
  if (s.hostId === p.id) {
    const nh = s.players.find((x) => !x.isBot);
    if (nh) s.hostId = nh.id;
  }
  log(s, `${p.name} קם/ה מהשולחן עם ${p.chips + p.pending}`);
  return cashoutEffects({ ...p, chips: p.chips + p.pending });
}

// ---------- מהלכים ----------
export function actHoldem(f: HFull, actorId: string, move: HMove, now: number): LedgerEffect[] {
  const s = f.pub;
  let effects: LedgerEffect[] = [];
  switch (move.type) {
    case 'start': {
      if (s.phase !== 'waiting') fail('יד כבר רצה');
      effects = startHand(f, now);
      break;
    }
    case 'next': {
      if (s.phase !== 'showdown') fail('היד עוד לא נגמרה');
      effects = startHand(f, now);
      break;
    }
    case 'pre': {
      const p = s.players.find((x) => x.id === actorId) ?? fail('לא בשולחן');
      const pre = (f.sec.pre ??= {});
      if (!move.kind) {
        delete pre[actorId];
        break;
      }
      if (!['checkfold', 'check', 'call', 'any'].includes(move.kind)) fail('מהלך לא מוכר');
      if (!isHandRunning(s) || !p.inHand || p.folded || p.allIn) fail('אין יד פעילה');
      const toCall = Math.max(0, s.currentBet - p.bet);
      // "צ׳ק" / "קול X" - רק על הסכום שראית. אם מישהו העלה בינתיים - בוחרים מחדש
      if ((move.kind === 'check' || move.kind === 'call') && Number(move.toCall) !== toCall) fail('ההימור השתנה - בחרו שוב');
      pre[actorId] = { kind: move.kind, hand: s.handNo, phase: s.phase, toCall };
      // כבר התור שלי - מבצעים עכשיו
      if (s.turnId === actorId && runPre(f, p)) advance(f, now, p.id);
      break;
    }
    case 'sitOut': {
      const p = s.players.find((x) => x.id === actorId) ?? fail('לא בשולחן');
      p.sitOut = move.value;
      if (!move.value) p.strikes = 0;
      break;
    }
    case 'show': {
      // אחרי שכולם קיפלו - אפשר להראות את הקלפים (להתגרות)
      if (s.phase !== 'showdown') fail('אפשר להראות קלפים רק בסוף היד');
      const p = s.players.find((x) => x.id === actorId) ?? fail('לא בשולחן');
      const hole = f.sec.holes[actorId];
      if (!hole?.length || p.shown) fail('אין קלפים להראות');
      p.shown = hole;
      const rec = s.lastHand?.players.find((x) => x.id === actorId);
      if (rec) rec.shown = hole;
      log(s, p.name + ' הראה/תה קלפים 👀');
      break;
    }
    case 'bot': {
      // הבוט שבתור מבצע את מה שהחליט - רק אחרי שעבר זמן המחשבה שלו
      if (!isHandRunning(s) || !s.turnId) fail('אין תור פעיל');
      const p = s.players.find((x) => x.id === s.turnId)!;
      if (!p.isBot) fail('זה לא התור של בוט');
      const plan = f.sec.bot;
      const fresh = !!plan && plan.id === p.id && plan.hand === s.handNo && plan.n === (s.handLog?.length ?? 0);
      if (!fresh) {
        // משהו השתנה בזמן שחשב (מישהו קם וכו׳) - חושב מחדש
        planBot(f, p, now);
        break;
      }
      if (now < plan.at) fail('הבוט עוד חושב');
      botMove(f, p, plan.move);
      advance(f, now, p.id);
      break;
    }
    case 'timeout': {
      if (!isHandRunning(s) || !s.turnId || !s.turnDeadline) fail('אין תור פעיל');
      if (now < s.turnDeadline) fail('הזמן עוד לא נגמר');
      const p = s.players.find((x) => x.id === s.turnId)!;
      if (p.isBot) {
        const plan = f.sec.bot;
        botMove(f, p, plan && plan.id === p.id && plan.n === (s.handLog?.length ?? 0) ? plan.move : pokerBotPlan(f, p).move);
        advance(f, now, p.id);
        break;
      }
      applyBet(f, p, p.bet === s.currentBet ? { type: 'check' } : { type: 'fold' });
      p.strikes = (p.strikes ?? 0) + 1;
      if (!p.isBot && p.strikes >= MAX_STRIKES) p.sitOut = true; // פספס פעמיים ברצף - מושב בצד
      advance(f, now, p.id);
      break;
    }
    case 'fold':
    case 'check':
    case 'call':
    case 'raise':
    case 'allin': {
      if (!isHandRunning(s)) fail('אין יד פעילה');
      if (s.turnId !== actorId) fail('זה לא התור שלך');
      const p = s.players.find((x) => x.id === actorId)!;
      if (f.sec.pre) delete f.sec.pre[actorId];
      applyBet(f, p, move);
      p.strikes = 0;
      advance(f, now, p.id);
      break;
    }
    default:
      fail('מהלך לא מוכר');
  }
  return effects;
}

// מבצע את הפעולה מראש של השחקן שבתור (אם עדיין תקפה). מחזיר true אם שיחק
function runPre(f: HFull, p: HPlayer): boolean {
  const s = f.pub;
  const pre = f.sec.pre?.[p.id];
  if (!pre) return false;
  delete f.sec.pre![p.id];
  if (pre.hand !== s.handNo || pre.phase !== s.phase) return false;
  const toCall = Math.max(0, s.currentBet - p.bet);
  if ((pre.kind === 'check' || pre.kind === 'call') && pre.toCall !== toCall) return false;
  const move: HMove =
    toCall === 0 ? { type: 'check' } : pre.kind === 'checkfold' ? { type: 'fold' } : toCall >= p.chips ? { type: 'allin' } : { type: 'call' };
  applyBet(f, p, move);
  p.strikes = 0;
  return true;
}

function applyBet(f: HFull, p: HPlayer, move: HMove) {
  const s = f.pub;
  const toCall = s.currentBet - p.bet;
  const put = (amt: number) => {
    amt = Math.min(amt, p.chips);
    p.chips -= amt;
    p.bet += amt;
    p.total += amt;
    if (p.chips === 0) p.allIn = true;
  };
  switch (move.type) {
    case 'fold':
      p.folded = true;
      p.lastAction = 'fold';
      break;
    case 'check':
      if (toCall > 0) fail('אי אפשר צ׳ק - יש הימור');
      p.lastAction = 'check';
      break;
    case 'call':
      if (toCall <= 0) fail('אין מה להשוות');
      put(toCall);
      p.lastAction = p.allIn ? 'allin' : `call:${p.bet}`;
      break;
    case 'allin':
    case 'raise': {
      if (move.type === 'raise' && !(Number.isFinite(move.to) && move.to > 0)) fail('סכום לא תקין');
      const to = move.type === 'allin' ? p.bet + p.chips : Math.floor(move.to);
      const max = p.bet + p.chips;
      if (to > max) fail('אין מספיק ז׳טונים');
      // מי שכבר פעל בסיבוב, ומאז היה רק אול-אין קצר (לא העלאה מלאה) - יכול רק להשוות או לוותר
      if (to > s.currentBet && p.acted) fail('אחרי אול-אין קצר אפשר רק להשוות או לוותר');
      if (to <= s.currentBet) {
        if (move.type === 'allin') {
          put(max - p.bet);
          p.lastAction = 'allin';
          break;
        }
        fail('ההעלאה חייבת להיות גבוהה מההימור הנוכחי');
      }
      const raiseBy = to - s.currentBet;
      if (raiseBy < s.minRaise && to < max) fail(`העלאה מינימלית ל-${s.currentBet + s.minRaise}`);
      if (isOmaha(s) && to > potLimitTo(s, p)) fail(`באומהה אפשר להעלות עד גודל הקופה: ${potLimitTo(s, p)}`);
      put(to - p.bet);
      if (raiseBy >= s.minRaise) {
        s.minRaise = raiseBy;
        for (const o of s.players) if (o !== p && canAct(o)) o.acted = false;
      }
      s.currentBet = to;
      p.lastAction = p.allIn ? 'allin' : `raise:${to}`;
      break;
    }
    default:
      fail('מהלך לא מוכר');
  }
  p.acted = true;
  (s.handLog ??= []).push({ st: s.phase, id: p.id, a: p.lastAction ?? '' });
}

function nextIdx(s: HState, from: number, pred: (p: HPlayer) => boolean): number {
  const n = s.players.length;
  for (let i = 1; i <= n; i++) {
    const idx = (((from + i) % n) + n) % n;
    if (pred(s.players[idx])) return idx;
  }
  return -1;
}

function startHand(f: HFull, now: number): LedgerEffect[] {
  const s = f.pub;
  let effects: LedgerEffect[] = [];
  // מסירים את מי שעזב ומכניסים קניות ממתינות
  for (let i = s.players.length - 1; i >= 0; i--) {
    const p = s.players[i];
    p.chips += p.pending;
    p.pending = 0;
    if (p.leaving) effects = effects.concat(removeAt(f, i));
    else if (p.isBot && p.chips <= 0) effects = effects.concat(removeAt(f, i));
  }
  for (const p of s.players) {
    Object.assign(p, { inHand: false, folded: false, allIn: false, bet: 0, total: 0, acted: false, shown: null, lastAction: null });
  }
  s.board = [];
  s.winners = [];
  s.turnId = null;
  s.turnDeadline = null;
  s.runout = null;
  s.rabbit = null;
  f.sec.holes = {};
  f.sec.pre = {};
  const eligible = s.players.filter((p) => p.chips > 0 && !p.sitOut);
  if (eligible.length < 2) {
    s.phase = 'waiting';
    return effects;
  }
  for (const p of eligible) {
    p.inHand = true;
    p.startChips = p.chips;
  }
  s.handLog = [];
  s.potResults = [];
  applyBlindLevel(s, now);
  s.dealerIdx = nextIdx(s, s.dealerIdx, (p) => p.inHand);
  f.sec.deck = shuffle(newDeck());
  const nHole = isOmaha(s) ? 4 : 2;
  for (const p of eligible) f.sec.holes[p.id] = Array.from({ length: nHole }, () => f.sec.deck.pop()!);
  s.handNo++;
  s.phase = 'preflop';
  const headsUp = eligible.length === 2;
  const sbIdx = headsUp ? s.dealerIdx : nextIdx(s, s.dealerIdx, (p) => p.inHand);
  const bbIdx = nextIdx(s, sbIdx, (p) => p.inHand);
  const post = (idx: number, amt: number, label: string) => {
    const p = s.players[idx];
    const a = Math.min(amt, p.chips);
    p.chips -= a;
    p.bet = a;
    p.total = a;
    if (p.chips === 0) p.allIn = true;
    p.lastAction = label;
    (s.handLog ??= []).push({ st: 'preflop', id: p.id, a: label });
  };
  post(sbIdx, s.settings.sb, `sb:${s.settings.sb}`);
  post(bbIdx, s.settings.bb, `bb:${s.settings.bb}`);
  s.currentBet = s.settings.bb;
  s.minRaise = s.settings.bb;
  log(s, `יד #${s.handNo} - הדילר: ${s.players[s.dealerIdx].name}`);
  // מי שמתחיל: הבא אחרי הביג בליינד
  advance(f, now, s.players[bbIdx].id);
  return effects;
}

// בודק אם סיבוב ההימורים הסתיים, ומעביר לתור / לרחוב הבא / לשואודאון
function advance(f: HFull, now: number, lastId: string | null) {
  const s = f.pub;
  for (;;) {
    const alive = s.players.filter((p) => p.inHand && !p.folded);
    if (alive.length === 1) {
      winUncontested(f, alive[0]);
      return;
    }
    const actors = s.players.filter(canAct);
    const roundDone =
      actors.length === 0 ||
      (actors.length === 1 && actors[0].bet >= s.currentBet && (actors[0].acted || alive.length > 1 && everyoneElseAllIn(s, actors[0]))) ||
      actors.every((p) => p.acted && p.bet === s.currentBet);
    if (!roundDone) {
      const fromIdx = lastId ? s.players.findIndex((p) => p.id === lastId) : s.dealerIdx;
      const idx = nextIdx(s, fromIdx, (p) => canAct(p) && (!p.acted || p.bet < s.currentBet));
      const p = s.players[idx];
      s.turnId = p.id;
      s.turnDeadline = now + turnMs(s.settings);
      if (p.isBot) {
        // הבוט "חושב" - השרת יבצע את המהלך שלו אחרי זמן המחשבה
        planBot(f, p, now);
        return;
      }
      if (p.sitOut) {
        // שחקן שישב בצד - פולד/צ׳ק אוטומטי
        applyBet(f, p, p.bet === s.currentBet ? { type: 'check' } : { type: 'fold' });
        lastId = p.id;
        continue;
      }
      // בחר פעולה מראש - משחקים אותה מיד
      if (runPre(f, p)) {
        lastId = p.id;
        continue;
      }
      return;
    }
    // סיבוב נגמר - אוספים הימורים
    for (const p of s.players) {
      p.bet = 0;
      p.acted = false;
    }
    s.currentBet = 0;
    s.minRaise = s.settings.bb;
    if (s.phase === 'river') {
      showdown(f);
      return;
    }
    // אם רק שחקן אחד (או אף אחד) יכול לפעול - כל הקלפים נפתחים והלוח רץ עד הסוף, עם אחוזי ניצחון לכל שלב
    if (s.players.filter(canAct).length <= 1) {
      const from = s.board.length;
      while (s.board.length < 5) dealStreet(f);
      s.runout = makeRunout(f, from);
      showdown(f);
      return;
    }
    dealStreet(f);
    lastId = null; // הראשון אחרי הדילר מתחיל
  }
}

function everyoneElseAllIn(s: HState, actor: HPlayer) {
  return s.players.every((p) => p === actor || !p.inHand || p.folded || p.allIn);
}

function dealStreet(f: HFull) {
  const s = f.pub;
  f.sec.deck.pop(); // שריפת קלף
  if (s.board.length === 0) {
    s.board.push(f.sec.deck.pop()!, f.sec.deck.pop()!, f.sec.deck.pop()!);
    s.phase = 'flop';
  } else if (s.board.length === 3) {
    s.board.push(f.sec.deck.pop()!);
    s.phase = 'turn';
  } else {
    s.board.push(f.sec.deck.pop()!);
    s.phase = 'river';
  }
  for (const p of s.players) if (canAct(p)) p.lastAction = null;
}

function winUncontested(f: HFull, w: HPlayer) {
  const s = f.pub;
  const pot = potSize(s);
  w.chips += pot;
  s.winners = [{ id: w.id, name: w.name, amount: pot, cat: -1 }];
  s.potResults = [{ amount: pot, eligible: [w.id], winners: [w.id] }];
  log(s, `${w.name} לקח/ה ${pot} 🏆`);
  // כמו בן אדם: לפעמים הבוט מראה מה היה לו (בלוף או יד אמיתית)
  if (w.isBot && f.sec.holes[w.id] && Math.random() < 0.07) w.shown = f.sec.holes[w.id];
  // "מה היה יוצא?" - הקלפים הבאים בחפיסה, כולל שריפה לפני כל רחוב (כמו בחלוקה אמיתית)
  if (s.board.length < 5) {
    const deck = [...f.sec.deck];
    const cards: Card[] = [];
    for (let len = s.board.length; len < 5; ) {
      deck.pop();
      const k = len === 0 ? 3 : 1;
      for (let i = 0; i < k; i++) cards.push(deck.pop()!);
      len += k;
    }
    s.rabbit = { hand: s.handNo, cards };
  }
  recordHand(s, 'fold', new Map());
  endHand(s);
}

function endHand(s: HState) {
  s.phase = 'showdown';
  s.turnId = null;
  s.turnDeadline = null;
  for (const p of s.players) {
    p.bet = 0;
  }
}

function showdown(f: HFull) {
  const s = f.pub;
  const alive = s.players.filter((p) => p.inHand && !p.folded);
  // באומהה: בדיוק 2 מהיד + 3 מהלוח
  const evals = new Map(alive.map((p) => [p.id, bestFor(f.sec.holes[p.id], s.board)]));
  for (const p of alive) p.shown = f.sec.holes[p.id];
  // בניית פוטים (קופה ראשית + קופות צדדיות)
  const pots = computePots(s);
  const won = new Map<string, number>();
  const results: PotResult[] = [];
  for (const pot of pots) {
    const elig = alive.filter((p) => pot.eligible.includes(p.id));
    const best = Math.max(...elig.map((p) => evals.get(p.id)!.score));
    // סדר לפי מיקום אחרי הדילר - מי שראשון מקבל את השארית
    const ws = elig.filter((p) => evals.get(p.id)!.score === best).sort((a, b) => seatDist(s, a) - seatDist(s, b));
    const share = Math.floor(pot.amount / ws.length);
    let rem = pot.amount - share * ws.length;
    for (const w of ws) {
      const amt = share + (rem > 0 ? 1 : 0);
      if (rem > 0) rem--;
      w.chips += amt;
      won.set(w.id, (won.get(w.id) || 0) + amt);
    }
    results.push({ amount: pot.amount, eligible: pot.eligible, winners: ws.map((w) => w.id) });
  }
  s.potResults = results;
  s.winners = [...won.entries()].map(([id, amount]) => {
    const p = s.players.find((x) => x.id === id)!;
    return { id, name: p.name, amount, cat: evals.get(id)!.cat, best: evals.get(id)!.best };
  });
  for (const w of s.winners) log(s, `${w.name} זכה/תה ב-${w.amount} עם ${HAND_NAMES[w.cat]} 🏆`);
  recordHand(s, 'showdown', evals);
  endHand(s);
}

// אחוזי הניצחון בכל שלב של אול-אין (הלוח המלא כבר חולק - מחשבים לכל אורך לוח בדרך)
function makeRunout(f: HFull, from: number): Runout {
  const s = f.pub;
  const alive = s.players.filter((p) => p.inHand && !p.folded);
  const holes = alive.map((p) => f.sec.holes[p.id]);
  // באומהה כל הערכה יקרה פי 6 בערך - פחות דגימות
  const samples = isOmaha(s) ? 350 : 900;
  const eq: Record<string, number[]> = {};
  for (const p of alive) eq[p.id] = [];
  for (const len of runoutStages(from)) {
    const e = showdownEquity(holes, s.board.slice(0, len), samples);
    alive.forEach((p, i) => eq[p.id].push(Math.round(e[i] * 100)));
  }
  return { hand: s.handNo, from, eq };
}

// מחלק את הקופה לקופה ראשית וקופות צדדיות לפי כמה כל שחקן השקיע
export function computePots(s: HState): { amount: number; eligible: string[] }[] {
  const alive = s.players.filter((p) => p.inHand && !p.folded);
  const levels = [...new Set(alive.map((p) => p.total))].sort((a, b) => a - b);
  let prev = 0;
  const pots: { amount: number; eligible: string[] }[] = [];
  for (const L of levels) {
    let amount = 0;
    for (const p of s.players) amount += Math.min(p.total, L) - Math.min(p.total, prev);
    const eligible = alive.filter((p) => p.total >= L).map((p) => p.id);
    const last = pots[pots.length - 1];
    if (last && last.eligible.length === eligible.length) last.amount += amount;
    else pots.push({ amount, eligible });
    prev = L;
  }
  let leftover = 0;
  for (const p of s.players) leftover += Math.max(0, p.total - prev);
  if (pots.length) pots[pots.length - 1].amount += leftover;
  return pots.filter((p) => p.amount > 0);
}

// שמירת סיכום היד להיסטוריה
function recordHand(s: HState, reason: 'fold' | 'showdown', evals: Map<string, { cat: number; best: Card[] }>) {
  s.lastHand = {
    kind: 'holdem',
    ...(isOmaha(s) ? { variant: 'omaha' as const } : {}),
    no: s.handNo,
    board: [...s.board],
    pot: potSize(s),
    blinds: [s.settings.sb, s.settings.bb],
    reason,
    players: s.players
      .filter((p) => p.inHand)
      .map((p) => ({
        id: p.id,
        name: p.name,
        avatar: p.avatar,
        isBot: p.isBot,
        net: p.chips - (p.startChips ?? p.chips),
        folded: p.folded,
        shown: p.shown,
        cat: evals.get(p.id)?.cat,
        best: evals.get(p.id)?.best,
      })),
    winners: s.winners,
    pots: s.potResults ?? [],
    log: s.handLog ?? [],
  };
}

// בליינדים עולים: כל X דקות הבליינדים עולים שלב (רק בתחילת יד)
function applyBlindLevel(s: HState, now: number) {
  const mins = s.settings.blindUpMinutes ?? 0;
  if (!mins) return;
  const base = s.settings.baseBb ?? s.settings.bb;
  s.settings.baseBb = base;
  const ms = mins * 60000;
  if (s.levelStartedAt == null) {
    s.levelStartedAt = now;
    s.blindLevel = 0;
  } else {
    const steps = Math.floor((now - s.levelStartedAt) / ms);
    if (steps > 0) {
      s.blindLevel = Math.min(BLIND_MULT.length - 1, (s.blindLevel ?? 0) + steps);
      s.levelStartedAt += steps * ms;
    }
  }
  const bb = Math.max(2, Math.round(base * BLIND_MULT[s.blindLevel ?? 0]));
  if (bb !== s.settings.bb) log(s, `⬆ בליינדים ${Math.floor(bb / 2)}/${bb}`);
  s.settings.bb = bb;
  s.settings.sb = Math.max(1, Math.floor(bb / 2));
}

function seatDist(s: HState, p: HPlayer) {
  const n = s.players.length;
  const i = s.players.indexOf(p);
  return (i - s.dealerIdx - 1 + n) % n;
}

// ---------- בוט ----------
function planBot(f: HFull, p: HPlayer, now: number) {
  const plan = pokerBotPlan(f, p);
  f.sec.bot = { id: p.id, hand: f.pub.handNo, n: f.pub.handLog?.length ?? 0, move: plan.move, at: now + plan.think };
}

function botMove(f: HFull, p: HPlayer, move: HMove) {
  f.sec.bot = null;
  try {
    applyBet(f, p, move);
  } catch {
    applyBet(f, p, p.bet >= f.pub.currentBet ? { type: 'check' } : { type: 'fold' });
  }
}

// מה כל שחקן מקבל באופן פרטי - הקלפים הסגורים שלו
export function holdemPrivate(f: HFull, playerId: string): { hole: Card[]; hand: number } {
  return { hole: f.sec.holes[playerId] ?? [], hand: f.pub.handNo };
}
