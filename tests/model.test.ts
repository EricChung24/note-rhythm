import { test } from "node:test";
import assert from "node:assert/strict";
import { activeMin, addDays, busiestWindow, checkedTasks, countLinks, countWords, daysBetween, emptyDay, focusOf, hourTotals, levels, markSlot, merge, rangeOf, score, streaks, summarize, weeksOf, yearGrid, folderActivity, monthDays, bumpNote, topNote } from "../src/model.ts";
import { sampleDays } from "../src/sample.ts";

test("字數：中文一字一個、英文一個單字一個", () => {
  assert.equal(countWords("今天天氣很好"), 6);
  assert.equal(countWords("Hello world, 你好"), 4);
  assert.equal(countWords(""), 0);
  assert.equal(countWords("- [x] 讀書"), countWords("- [ ] 讀書"));
});
test("連結和已完成任務", () => {
  assert.equal(countLinks("看 [[深度工作]] 和 [說明](a.md)"), 2);
  assert.deepEqual(checkedTasks("- [x] 寫完 ✅ 2026-12-01\n- [ ] 沒做\n* [X] 讀書"), ["寫完", "讀書"]);
});
test("分數：100 字 1 分、任務 1 分、新筆記 1 分、編輯 0.1 分、連結 0.5 分", () => {
  const d = emptyDay(); d.w = 1000; d.t = 2; d.c = 1; d.e = 10; d.l = 2;
  assert.equal(score(d), 15);
  assert.equal(score(undefined), 0);
});
test("活躍格和專注段", () => {
  const d = emptyDay();
  const base = new Date(2026, 0, 5, 9, 0).getTime();
  for (let i = 0; i < 6; i++) markSlot(d, base + i * 5 * 60000); // 9:00～9:25 連續 6 格
  markSlot(d, new Date(2026, 0, 5, 14, 3).getTime());
  assert.equal(activeMin(d), 35);
  const f = focusOf(d); assert.equal(f.min, 30); assert.equal(f.hours[9], true); assert.equal(f.hours[14], false);
});
test("跨小時的專注段也算", () => {
  const d = emptyDay(); const base = new Date(2026, 0, 5, 9, 50).getTime();
  for (let i = 0; i < 5; i++) markSlot(d, base + i * 5 * 60000);
  const f = focusOf(d); assert.equal(f.min, 25); assert.equal(f.hours[9], true); assert.equal(f.hours[10], true);
});
test("日期加減和區間", () => {
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(daysBetween("2026-02-27", "2026-03-01").length, 3);
  assert.equal(rangeOf("7", "2026-12-22").from, "2026-12-16");
  assert.equal(rangeOf("year", "2026-12-22").from, "2026-01-01");
  assert.equal(monthDays("2026-02").length, 28);
});
test("連續天數：今天還沒寫也從昨天往回算", () => {
  const d = (w: number) => { const x = emptyDay(); x.w = w; return x; };
  const days = { "2026-12-18": d(100), "2026-12-19": d(100), "2026-12-20": d(100), "2026-12-21": d(100), "2026-12-10": d(1), "2026-12-11": d(1) };
  assert.deepEqual(streaks(days, "2026-12-22"), { current: 4, longest: 4 });
  assert.deepEqual(streaks(days, "2026-12-24"), { current: 0, longest: 4 });
});
test("推估的資料只補沒有記錄的天", () => {
  const a = emptyDay(); a.w = 5; const b = emptyDay(); b.c = 1; const c = emptyDay(); c.c = 2;
  const m = merge({ x: a }, { x: b, y: c }, true);
  assert.equal(m.x.w, 5); assert.equal(m.y.c, 2);
  assert.equal(merge({ x: a }, { y: c }, false).y, undefined);
});
test("最活躍的三小時", () => {
  const h = new Array(24).fill(0); h[8] = 30; h[9] = 50; h[10] = 40; h[20] = 60;
  const b = busiestWindow(h); assert.equal(b.start, 8); assert.equal(b.min, 120);
});
test("年度方格：53 欄、最後一欄超過今天的是空的", () => {
  const g = yearGrid("2026-12-23"); // 星期三
  assert.equal(g.length, 53); assert.equal(g[52][2], "2026-12-23"); assert.equal(g[52][3], null);
});
test("五級深淺", () => {
  const lv = levels([0, 1, 2, 3, 4, 5, 6, 7, 8]);
  assert.equal(lv(0), 0); assert.equal(lv(8), 4); assert.ok(lv(2) <= 2);
});
test("筆記排行只留 6 則", () => {
  const d = emptyDay(); for (let i = 0; i < 9; i++) bumpNote(d, `n${i}`, i + 1);
  assert.equal(Object.keys(d.n!).length, 6); assert.equal(topNote(d), "n8");
});
test("示範資料：最後 16 天連續、年輪 52 瓣、資料夾活動加起來是 1", () => {
  const { days } = sampleDays("2026-12-22");
  const st = streaks(days, "2026-12-22"); assert.ok(st.current >= 16);
  const w = weeksOf(days, "2026-12-22"); assert.equal(w.length, 52);
  const sm = summarize(days, rangeOf("30", "2026-12-22")); assert.ok(sm.total > 0 && sm.activeDays >= 16);
  const fa = folderActivity(days, Object.keys(days)); assert.ok(Math.abs(fa.reduce((a, x) => a + x.share, 0) - 1) < 1e-9);
  const ht = hourTotals(days, Object.keys(days)); assert.ok(ht[9] > ht[3]);
});
