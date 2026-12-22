// 筆記節奏的資料和計算。純函式，不依賴 Obsidian，外掛、網頁示範和測試共用。

/** 一天的記錄。s 是 24 個小時，每個數字用 12 個位元記下那一小時裡哪些 5 分鐘有在寫。 */
export interface DayRec {
  /** 新寫的字數（中文一字一個，英文一個單字一個） */
  w: number;
  /** 編輯次數：同一則筆記 30 秒內連續打字算一次 */
  e: number;
  /** 新建的筆記 */
  c: number;
  /** 新加的連結 */
  l: number;
  /** 完成的任務 */
  t: number;
  /** 每小時的 5 分鐘活躍格 */
  s: number[];
  /** 這天編輯最多的筆記：路徑 → 次數（最多留 6 則） */
  n?: Record<string, number>;
}

export type Kind = "w" | "t" | "c" | "e" | "l";
export const KINDS: Kind[] = ["w", "t", "c", "e", "l"];
export const KIND_LABEL: Record<Kind, string> = { w: "字數", t: "任務", c: "新筆記", e: "編輯", l: "連結" };
/** 分數：每 100 字 1 分、完成一項任務 1 分、新筆記 1 分、每次編輯 0.1 分、每條新連結 0.5 分 */
export const WEIGHT: Record<Kind, number> = { w: 0.01, t: 1, c: 1, e: 0.1, l: 0.5 };
export const FOCUS_SLOTS = 5; // 連續 25 分鐘以上算一段專注

export const DAY = 86400000;

export function emptyDay(): DayRec { return { w: 0, e: 0, c: 0, l: 0, t: 0, s: new Array<number>(24).fill(0) }; }

/** 本地日期字串 YYYY-MM-DD */
export function dayKey(t: number | Date): string {
  const d = t instanceof Date ? t : new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
export function parseDay(k: string): Date { const [y, m, d] = k.split("-").map(Number); return new Date(y, m - 1, d); }
export function addDays(k: string, n: number): string { const d = parseDay(k); d.setDate(d.getDate() + n); return dayKey(d); }
/** 從 a 到 b（含）的每一天 */
export function daysBetween(a: string, b: string): string[] {
  const out: string[] = []; let k = a;
  for (let i = 0; i < 3700 && k <= b; i++) { out.push(k); k = addDays(k, 1); }
  return out;
}

export function partScore(r: DayRec, k: Kind): number { return r[k] * WEIGHT[k]; }
export function score(r: DayRec | undefined): number {
  if (!r) return 0;
  return Math.round(KINDS.reduce((s, k) => s + partScore(r, k), 0) * 10) / 10;
}
export function popcount(x: number): number { let n = 0; while (x) { n += x & 1; x >>>= 1; } return n; }
/** 活躍分鐘：有動過的 5 分鐘格數 × 5 */
export function activeMin(r: DayRec | undefined): number { return r ? r.s.reduce((a, x) => a + popcount(x), 0) * 5 : 0; }
export function hourMin(r: DayRec | undefined, h: number): number { return r ? popcount(r.s[h] ?? 0) * 5 : 0; }
/** 把一天攤成 288 格，找出連續 25 分鐘以上的段落，回傳專注分鐘和每小時有沒有專注 */
export function focusOf(r: DayRec | undefined): { min: number; hours: boolean[] } {
  const hours = new Array<boolean>(24).fill(false); let min = 0;
  if (!r) return { min, hours };
  let run = 0;
  const flush = (end: number) => {
    if (run >= FOCUS_SLOTS) { min += run * 5; for (let i = end - run; i < end; i++) hours[Math.floor(i / 12)] = true; }
    run = 0;
  };
  for (let i = 0; i < 288; i++) {
    const on = ((r.s[Math.floor(i / 12)] ?? 0) >> (i % 12)) & 1;
    if (on) run++; else flush(i);
  }
  flush(288);
  return { min, hours };
}
export function isActive(r: DayRec | undefined): boolean { return score(r) > 0 || activeMin(r) > 0; }

/** 記一次：在 t 這個時間點標記活躍格 */
export function markSlot(r: DayRec, t: number) {
  const d = new Date(t); const h = d.getHours(); const slot = Math.floor(d.getMinutes() / 5);
  r.s[h] = (r.s[h] ?? 0) | (1 << slot);
}
export function bumpNote(r: DayRec, path: string, by = 1) {
  const n = (r.n ??= {}); n[path] = (n[path] ?? 0) + by;
  const keys = Object.keys(n);
  if (keys.length > 6) { keys.sort((a, b) => n[b] - n[a]); for (const k of keys.slice(6)) delete n[k]; }
}
export function topNote(r: DayRec | undefined): string | null {
  if (!r?.n) return null;
  let best: string | null = null;
  for (const [k, v] of Object.entries(r.n)) if (!best || v > r.n[best]) best = k;
  return best;
}

/** 字數：中日韓字一個算一個，其他用空白分開的字一個算一個 */
export function countWords(text: string): number {
  text = text.replace(/^\s*[-*+]\s+\[[ xX]\]/gm, " ");
  const cjk = text.match(/[\u3400-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]/g)?.length ?? 0;
  const rest = text.replace(/[\u3400-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]/g, " ").match(/[A-Za-z0-9][\w'’-]*/g)?.length ?? 0;
  return cjk + rest;
}
export function countLinks(text: string): number { return (text.match(/\[\[[^\]\n]+\]\]|\]\([^)\n]+\.md\)/g) ?? []).length; }
/** 已勾選的任務（每行一項） */
export function checkedTasks(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/^\s*[-*+]\s+\[[xX]\]\s+(.*)$/gm)) out.push(m[1].replace(/\s*✅\s*\d{4}-\d{2}-\d{2}.*/, "").trim());
  return out;
}

/** 兩份記錄合起來（推估的資料只補沒有真正記錄的天） */
export function merge(recorded: Record<string, DayRec>, estimated: Record<string, DayRec>, useEstimate: boolean): Record<string, DayRec> {
  if (!useEstimate) return recorded;
  const out: Record<string, DayRec> = { ...estimated };
  for (const [k, v] of Object.entries(recorded)) out[k] = v;
  return out;
}

export interface Range { from: string; to: string; days: string[] }
export type RangeKey = "7" | "30" | "90" | "year" | "365";
export const RANGE_LABEL: Record<RangeKey, string> = { "7": "7 天", "30": "30 天", "90": "90 天", year: "今年", "365": "過去一年" };
export function rangeOf(key: RangeKey, today: string): Range {
  const from = key === "year" ? `${today.slice(0, 4)}-01-01` : addDays(today, -(key === "365" ? 364 : Number(key) - 1));
  return { from, to: today, days: daysBetween(from, today) };
}

/** 到 today 為止的連續天數，和整段歷史最長的連續天數 */
export function streaks(days: Record<string, DayRec>, today: string): { current: number; longest: number } {
  const keys = Object.keys(days).filter((k) => isActive(days[k])).sort();
  let longest = 0, run = 0, prev = "";
  for (const k of keys) { run = prev && addDays(prev, 1) === k ? run + 1 : 1; longest = Math.max(longest, run); prev = k; }
  let current = 0; let k = isActive(days[today]) ? today : addDays(today, -1);
  while (isActive(days[k]) && current < 4000) { current++; k = addDays(k, -1); }
  return { current, longest };
}

export interface Summary {
  total: number; perDay: number; recordedDays: number; activeDays: number;
  activeMin: number; focusMin: number; best: { day: string; score: number } | null;
  series: number[]; avg: number;
}
export function summarize(days: Record<string, DayRec>, r: Range): Summary {
  const series = r.days.map((k) => score(days[k]));
  const recorded = r.days.filter((k) => days[k]);
  const active = r.days.filter((k) => isActive(days[k]));
  const total = Math.round(series.reduce((a, b) => a + b, 0) * 10) / 10;
  let best: Summary["best"] = null;
  r.days.forEach((k, i) => { if (series[i] > 0 && (!best || series[i] > best.score)) best = { day: k, score: series[i] }; });
  const am = r.days.reduce((a, k) => a + activeMin(days[k]), 0);
  const fm = r.days.reduce((a, k) => a + focusOf(days[k]).min, 0);
  return {
    total, perDay: recorded.length ? Math.round((total / recorded.length) * 10) / 10 : 0,
    recordedDays: recorded.length, activeDays: active.length, activeMin: am, focusMin: fm, best, series,
    avg: recorded.length ? total / recorded.length : 0,
  };
}

/** 每小時加總的活躍分鐘 */
export function hourTotals(days: Record<string, DayRec>, keys: string[]): number[] {
  const out = new Array<number>(24).fill(0);
  for (const k of keys) for (let h = 0; h < 24; h++) out[h] += hourMin(days[k], h);
  return out;
}
/** 最活躍的連續 n 小時 */
export function busiestWindow(hours: number[], n = 3): { start: number; min: number; share: number } {
  const total = hours.reduce((a, b) => a + b, 0);
  let best = 0, at = 0;
  for (let h = 0; h <= 24 - n; h++) { const s = hours.slice(h, h + n).reduce((a, b) => a + b, 0); if (s > best) { best = s; at = h; } }
  return { start: at, min: best, share: total ? best / total : 0 };
}
/** 星期（一到日）× 小時 */
export function weekdayHour(days: Record<string, DayRec>, keys: string[]): number[][] {
  const m = Array.from({ length: 7 }, () => new Array<number>(24).fill(0));
  for (const k of keys) { const wd = (parseDay(k).getDay() + 6) % 7; for (let h = 0; h < 24; h++) m[wd][h] += hourMin(days[k], h); }
  return m;
}

/** 一年畫成 53 欄 × 7 列（週一在上）。回傳每一格的日期（今年以外是 null） */
export function yearGrid(today: string, weeks = 53): (string | null)[][] {
  const t = parseDay(today); const wd = (t.getDay() + 6) % 7;
  const start = addDays(today, -wd - (weeks - 1) * 7);
  const cols: (string | null)[][] = [];
  for (let c = 0; c < weeks; c++) {
    const col: (string | null)[] = [];
    for (let r = 0; r < 7; r++) { const k = addDays(start, c * 7 + r); col.push(k <= today ? k : null); }
    cols.push(col);
  }
  return cols;
}
export type Metric = "score" | "active" | Kind;
export const METRIC_LABEL: Record<Metric, string> = { score: "分數", active: "活躍時間", w: "字數", e: "編輯", c: "新筆記", t: "任務", l: "連結" };
export function metricOf(r: DayRec | undefined, m: Metric): number {
  if (!r) return 0;
  if (m === "score") return score(r);
  if (m === "active") return activeMin(r);
  return r[m];
}
/** 0～4 五級深淺：用非零值的四分位數切 */
export function levels(values: number[]): (v: number) => number {
  const nz = values.filter((v) => v > 0).sort((a, b) => a - b);
  if (!nz.length) return () => 0;
  const q = (p: number) => nz[Math.min(nz.length - 1, Math.floor(p * nz.length))];
  const cut = [q(0.25), q(0.5), q(0.75)];
  return (v) => (v <= 0 ? 0 : v <= cut[0] ? 1 : v <= cut[1] ? 2 : v <= cut[2] ? 3 : 4);
}

/** 年輪：一週一瓣。回傳每週各類分數和那週編輯最多的筆記 */
export interface Week { start: string; parts: Record<Kind, number>; total: number; active: number; top: string | null; words: number }
export function weeksOf(days: Record<string, DayRec>, today: string, count = 52): Week[] {
  const t = parseDay(today); const wd = (t.getDay() + 6) % 7;
  const first = addDays(today, -wd - (count - 1) * 7);
  const out: Week[] = [];
  for (let i = 0; i < count; i++) {
    const start = addDays(first, i * 7);
    const parts = { w: 0, t: 0, c: 0, e: 0, l: 0 } as Record<Kind, number>;
    const notes: Record<string, number> = {}; let active = 0, words = 0;
    for (let j = 0; j < 7; j++) {
      const k = addDays(start, j); if (k > today) break;
      const r = days[k]; if (!r) continue;
      if (isActive(r)) active++;
      words += r.w;
      for (const kk of KINDS) parts[kk] += partScore(r, kk);
      for (const [p, v] of Object.entries(r.n ?? {})) notes[p] = (notes[p] ?? 0) + v;
    }
    let top: string | null = null; for (const [p, v] of Object.entries(notes)) if (!top || v > notes[top]) top = p;
    const total = KINDS.reduce((a, k) => a + parts[k], 0);
    out.push({ start, parts, total, active, top, words });
  }
  return out;
}

/** 完成的任務 */
export interface DoneTask { day: string; time?: string; text: string; path: string }
/** 資料夾（第一層）在這段時間被編輯的次數 */
export function folderActivity(days: Record<string, DayRec>, keys: string[]): { name: string; count: number; share: number }[] {
  const m: Record<string, number> = {};
  for (const k of keys) for (const [p, v] of Object.entries(days[k]?.n ?? {})) { const f = p.includes("/") ? p.split("/")[0] : "根目錄"; m[f] = (m[f] ?? 0) + v; }
  const total = Object.values(m).reduce((a, b) => a + b, 0) || 1;
  return Object.entries(m).map(([name, count]) => ({ name, count, share: count / total })).sort((a, b) => b.count - a.count);
}
export function monthDays(ym: string): string[] {
  const [y, m] = ym.split("-").map(Number);
  const n = new Date(y, m, 0).getDate();
  return Array.from({ length: n }, (_, i) => `${ym}-${String(i + 1).padStart(2, "0")}`);
}
export function noteName(path: string): string { return (path.split("/").pop() ?? path).replace(/\.md$/i, ""); }
export function fmt(n: number, d = 1): string { return n.toLocaleString("en-US", { maximumFractionDigits: d, minimumFractionDigits: d && n % 1 ? d : 0 }); }
