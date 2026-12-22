// 網頁示範用的假資料：大約五個月的記錄，早上 8～11 點最常寫，最後 16 天每天都有寫。
import { addDays, bumpNote, dayKey, emptyDay, type DayRec, type DoneTask } from "./model.ts";

function rng(seed: number) { let t = seed >>> 0; return () => { t = (t + 0x6d2b79f5) >>> 0; let x = t; x = Math.imul(x ^ (x >>> 15), x | 1); x ^= x + Math.imul(x ^ (x >>> 7), x | 61); return ((x ^ (x >>> 14)) >>> 0) / 4294967296; }; }

const NOTES = [
  "Projects/外掛開發.md", "Projects/展示頁.md", "Writing/寫作就是思考.md", "Writing/新專欄的第一篇.md", "Reading/深度工作.md",
  "Writing/給未來自己的信.md", "Ideas/會員系統.md", "Journal/週記 12 月.md", "Reading/原子習慣.md", "Projects/發佈計畫.md",
  "Writing/注意力的形狀.md", "Travel/海邊小鎮.md", "Ideas/一百個早晨.md", "Writing/夏天的專欄草稿.md", "Reading/設計的心理學.md",
  "Writing/冬天的讀書計畫.md", "Projects/介面原則.md", "Writing/怎麼問好問題.md",
];
const TASKS: [string, string][] = [
  ["核對報價", "Projects"], ["早上寫 500 字", "Writing"], ["寫完第四章", "Reading"], ["列出下週主題", "Writing"], ["修好手機版面", "Projects"],
  ["整理收件匣", "Inbox"], ["回覆讀者來信", "Writing"], ["讀完一章", "Reading"], ["畫首頁草圖", "Projects"], ["訂好車票", "Travel"],
];

export function sampleDays(today = dayKey(Date.now()), seed = 369): { days: Record<string, DayRec>; tasks: DoneTask[]; since: string } {
  const r = rng(seed);
  const days: Record<string, DayRec> = {}; const tasks: DoneTask[] = [];
  const since = addDays(today, -172);
  for (let i = 0; i <= 172; i++) {
    const k = addDays(since, i); const wd = (new Date(k).getDay() + 6) % 7;
    const last = i >= 172 - 15;
    if (!last && r() < (wd >= 5 ? 0.34 : 0.12)) continue; // 有幾天沒寫
    const d = emptyDay();
    const mood = 0.55 + r() * 0.9 + (i / 172) * 0.4;
    // 早上那一段最常寫，晚上偶爾再寫一點
    const blocks: [number, number][] = [[8 + Math.floor(r() * 2), 2 + Math.floor(r() * 3)]];
    if (r() < 0.55) blocks.push([13 + Math.floor(r() * 4), 1 + Math.floor(r() * 2)]);
    if (r() < 0.45) blocks.push([20 + Math.floor(r() * 2), 1 + Math.floor(r() * 2)]);
    for (const [h0, len] of blocks) for (let h = h0; h < Math.min(24, h0 + len); h++) {
      let mask = 0; const dens = 0.35 + r() * 0.6 * mood;
      for (let s = 0; s < 12; s++) if (r() < dens) mask |= 1 << s;
      d.s[h] |= mask;
    }
    d.w = Math.round((180 + r() * 900) * mood);
    d.e = Math.round((6 + r() * 30) * mood);
    d.c = Math.floor(r() * 3.2 * mood);
    d.l = Math.floor(r() * 6 * mood);
    d.t = Math.floor(r() * 4 * mood);
    const n1 = NOTES[Math.floor(r() * NOTES.length)], n2 = NOTES[Math.floor(r() * NOTES.length)];
    bumpNote(d, n1, 6 + Math.floor(r() * 10)); bumpNote(d, n2, 2 + Math.floor(r() * 5));
    days[k] = d;
    for (let j = 0; j < d.t; j++) {
      const [text, folder] = TASKS[Math.floor(r() * TASKS.length)];
      const hh = 8 + Math.floor(r() * 12), mm = Math.floor(r() * 60);
      tasks.push({ day: k, time: `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`, text, path: `${folder}/${text}.md` });
    }
  }
  return { days, tasks, since };
}
