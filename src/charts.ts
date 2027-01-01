// 五個分頁的畫面：看板、回顧、節奏、年輪、時段。
// 只用一般的 DOM 和 SVG，不依賴 Obsidian，外掛和網頁示範共用同一份。
import {
  activeMin, addDays, busiestWindow, dayKey, focusOf, fmt, folderActivity, hourMin, hourTotals, isActive, KIND_LABEL, KINDS, levels,
  METRIC_LABEL, metricOf, monthDays, noteName, parseDay, partScore, RANGE_LABEL, rangeOf, score, streaks, summarize, topNote, weekdayHour,
  weeksOf, yearGrid, type DayRec, type DoneTask, type Metric, type RangeKey,
} from "./model.ts";

export type Tab = "dashboard" | "review" | "analytics" | "rings" | "hours";
export const TABS: Tab[] = ["dashboard", "review", "analytics", "rings", "hours"];
export const TAB_LABEL: Record<Tab, string> = { dashboard: "看板", review: "回顧", analytics: "節奏", rings: "年輪", hours: "時段" };

export interface RhythmData {
  days: Record<string, DayRec>;
  tasks: DoneTask[];
  today: string;
  /** 「含推估」時為 true：沒有記錄的天用檔案時間補 */
  estimated: boolean;
}
export interface Hooks {
  onOpen?: (path: string) => void;
  /** 把畫面存成圖片：外掛存進筆記庫，網頁示範用下載 */
  onExport?: (svg: SVGSVGElement, name: string) => void;
  /** 切換「只看實際記錄／含推估」；沒有給就不顯示這個選單 */
  onSource?: (estimated: boolean) => void;
  onRefresh?: () => void;
  onTab?: (t: Tab) => void;
  /** 「開始寫」：打開一則筆記；沒有給就不顯示這顆按鈕 */
  onWrite?: () => void;
  goal?: number;
}

const SVGNS = "http://www.w3.org/2000/svg";
const WD = ["一", "二", "三", "四", "五", "六", "日"];

export class RhythmPanel {
  root: HTMLElement;
  private body: HTMLElement;
  private tabBtns: Partial<Record<Tab, HTMLElement>> = {};
  private tab: Tab = "dashboard";
  private range: RangeKey = "365";
  private aRange: RangeKey = "30";
  private hRange: RangeKey = "30";
  private metric: Metric = "score";
  private cube = false;
  private ringStyle: "rings" | "print" | "dots" = "rings";
  private month = "";
  private ro: ResizeObserver | null = null;
  private lastW = 0;
  private animNext = true;
  private pill?: HTMLElement;
  private tabsEl?: HTMLElement;
  private doc: Document;

  constructor(host: HTMLElement, private data: RhythmData, private hooks: Hooks = {}) {
    this.doc = host.ownerDocument;
    this.root = this.el(host, "div", "nr-root");
    const banner = this.el(this.root, "div", "nr-banner");
    this.el(banner, "div", "nr-sky");
    const bar = this.el(banner, "div", "nr-bar");
    const tabs = this.el(bar, "div", "nr-tabs"); tabs.setAttribute("role", "tablist");
    for (const t of TABS) {
      const b = this.el(tabs, "button", "nr-tab", TAB_LABEL[t]);
      b.setAttribute("role", "tab"); b.addEventListener("click", () => this.show(t));
      this.tabBtns[t] = b;
    }
    // 選中的分頁底下是一顆會滑過去、帶彈性的玻璃膠囊
    this.tabsEl = tabs; tabs.classList.add("nr-has-pill");
    this.pill = this.doc.createElement("span"); this.pill.className = "nr-pill"; this.pill.setAttribute("aria-hidden", "true"); tabs.prepend(this.pill);
    const tools = this.el(bar, "div", "nr-tools");
    if (hooks.onSource) {
      const sel = this.el(tools, "select", "nr-select") as HTMLSelectElement;
      sel.setAttribute("aria-label", "資料來源");
      for (const [v, t] of [["rec", "實際記錄"], ["est", "含推估"]]) { const o = this.el(sel, "option", "", t) as HTMLOptionElement; o.value = v; }
      sel.value = data.estimated ? "est" : "rec";
      sel.addEventListener("change", () => hooks.onSource?.(sel.value === "est"));
    }
    if (hooks.onRefresh) {
      const r = this.el(tools, "button", "nr-icon", "↻"); r.setAttribute("aria-label", "重新整理");
      r.addEventListener("click", () => hooks.onRefresh?.());
    }
    this.body = this.el(this.root, "div", "nr-body");
    // 點按鈕：從點的地方散開一圈光
    this.root.addEventListener("pointerdown", (e) => {
      const b = (e.target as HTMLElement).closest?.<HTMLElement>("button");
      if (!b || !this.root.contains(b)) return;
      const win = this.doc.defaultView;
      if (win?.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      const r = b.getBoundingClientRect(), d = this.doc.createElement("span");
      d.className = "nr-ripple"; d.style.left = `${e.clientX - r.left}px`; d.style.top = `${e.clientY - r.top}px`;
      b.appendChild(d); win?.setTimeout(() => d.remove(), 650);
    }, { passive: true });
    // 卡片上的光點跟著游標走
    this.body.addEventListener("pointermove", (e) => {
      const c = (e.target as HTMLElement).closest?.<HTMLElement>(".nr-card");
      if (!c) return;
      const r = c.getBoundingClientRect();
      c.style.setProperty("--sx", `${e.clientX - r.left}px`); c.style.setProperty("--sy", `${e.clientY - r.top}px`);
    }, { passive: true });
    this.month = data.today.slice(0, 7);
    if (typeof ResizeObserver !== "undefined") {
      this.ro = new ResizeObserver(() => { const w = this.width(); this.placePill(); if (Math.abs(w - this.lastW) > 24) this.render(); });
      this.ro.observe(this.root);
    }
    this.show("dashboard");
  }

  setData(d: RhythmData) { this.data = d; this.render(); }
  show(t: Tab) {
    this.tab = t; this.animNext = true;
    for (const k of TABS) { const b = this.tabBtns[k]; b?.classList.toggle("is-on", k === t); b?.setAttribute("aria-selected", String(k === t)); }
    this.placePill();
    this.render();
    this.body.scrollTop = 0;
    this.hooks.onTab?.(t);
  }
  private placePill() {
    const b = this.tabBtns[this.tab], p = this.pill;
    if (!b || !p || !b.offsetWidth) return;
    const first = !p.classList.contains("is-set");
    p.classList.toggle("nr-now", first);
    p.style.setProperty("--pw", `${b.offsetWidth}px`); p.style.setProperty("--ph", `${b.offsetHeight}px`);
    p.style.setProperty("--px", `${b.offsetLeft}px`); p.style.setProperty("--py", `${b.offsetTop}px`);
    if (first) { void p.offsetWidth; p.classList.add("is-set"); p.classList.remove("nr-now"); }
  }
  destroy() { this.ro?.disconnect(); this.root.remove(); }

  // ---------- 小工具 ----------
  private el(parent: Element, tag: string, cls = "", text?: string): HTMLElement {
    const e = this.doc.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    parent.appendChild(e);
    return e;
  }
  private svg(parent: Element, w: number, h: number, cls = ""): SVGSVGElement {
    const s = this.doc.createElementNS(SVGNS, "svg");
    s.setAttribute("viewBox", `0 0 ${w} ${h}`); s.setAttribute("width", String(w)); s.setAttribute("height", String(h));
    if (cls) s.setAttribute("class", cls);
    parent.appendChild(s);
    return s;
  }
  private s(parent: Element, tag: string, attrs: Record<string, string | number>, text?: string): SVGElement {
    const e = this.doc.createElementNS(SVGNS, tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
    if (text !== undefined) e.textContent = text;
    parent.appendChild(e);
    return e;
  }
  private width(): number { return Math.max(280, Math.round(this.body.clientWidth || this.root.clientWidth || 640)); }
  private card(parent: Element, title: string, sub?: string, icon = "◷"): HTMLElement {
    const c = this.el(parent, "section", "nr-card");
    const h = this.el(c, "div", "nr-card-h");
    this.el(h, "span", "nr-ic", icon);
    const t = this.el(h, "div", "nr-card-t");
    this.el(t, "b", "", title);
    if (sub) this.el(t, "small", "", sub);
    return c;
  }
  private seg<T extends string>(parent: Element, opts: [T, string][], cur: T, pick: (v: T) => void, cls = ""): HTMLElement {
    const g = this.el(parent, "div", "nr-seg " + cls); g.setAttribute("role", "group");
    for (const [v, t] of opts) {
      const b = this.el(g, "button", v === cur ? "is-on" : "", t);
      b.setAttribute("aria-pressed", String(v === cur));
      b.addEventListener("click", () => pick(v));
    }
    return g;
  }
  private big(parent: Element, n: string, unit?: string, cls = ""): HTMLElement {
    const p = this.el(parent, "div", "nr-big " + cls);
    this.el(p, "span", "nr-num", n);
    if (unit) this.el(p, "span", "nr-unit", unit);
    return p;
  }
  private head(title: string, sub: string, meta: string, right?: (el: HTMLElement) => void) {
    const h = this.el(this.body, "div", "nr-head");
    const l = this.el(h, "div");
    this.el(l, "h2", "nr-h", title);
    this.el(l, "p", "nr-sub", sub);
    this.el(l, "p", "nr-meta", meta);
    if (right) right(this.el(h, "div", "nr-head-r"));
  }
  private srcLabel() { return this.data.estimated ? "含推估" : "實際記錄"; }

  render() {
    this.lastW = this.width();
    this.body.replaceChildren();
    this.body.dataset.tab = this.tab;
    ({ dashboard: () => this.dashboard(), review: () => this.review(), analytics: () => this.analytics(), rings: () => this.rings(), hours: () => this.hours() })[this.tab]();
    const anim = this.animNext; this.animNext = false;
    if (anim) this.enter();
  }

  // 換分頁時的進場動畫：卡片依序浮上來、長條和點長出來、大數字往上跳（系統減少動態時不做）
  private enter() {
    const win = this.doc.defaultView;
    if (!win || win.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    this.body.classList.remove("nr-enter"); void this.body.offsetWidth; this.body.classList.add("nr-enter");
    [...this.body.children].forEach((c, i) => (c as HTMLElement).style.setProperty("--i", String(Math.min(i, 8))));
    const marks = this.body.querySelectorAll<SVGElement>("svg rect:not(.nr-track), svg circle, svg path");
    const n = marks.length, step = n > 400 ? 900 / n : 6;
    marks.forEach((m, i) => { m.style.animationDelay = `${Math.round(120 + Math.min(i * step, 900))}ms`; });
    this.body.querySelectorAll<HTMLElement>(".nr-num").forEach((el) => {
      const txt = el.textContent ?? ""; const m = /^([\d,]+)(\.\d+)?$/.exec(txt); if (!m) return;
      const to = parseFloat(txt.replace(/,/g, "")), dec = m[2] ? m[2].length - 1 : 0, t0 = win.performance.now(), dur = 900;
      const tick = () => { const p = Math.min(1, (win.performance.now() - t0) / dur), v = to * (1 - Math.pow(1 - p, 3)); el.textContent = p < 1 ? v.toLocaleString("en-US", { minimumFractionDigits: dec, maximumFractionDigits: dec }) : txt; if (p < 1) win.requestAnimationFrame(tick); };
      win.requestAnimationFrame(tick);
    });
    win.setTimeout(() => this.body.classList.remove("nr-enter"), 2200);
  }

  // ---------- 看板 ----------
  private dashboard() {
    const { days, today } = this.data;
    const td = days[today]; const st = streaks(days, today);
    const goal = this.hooks.goal ?? 500;
    const top = this.el(this.body, "section", "nr-card nr-today");
    const r1 = this.el(top, "div", "nr-row");
    this.el(r1, "span", "nr-lab", "今天");
    this.big(r1, fmt(score(td)), "分");
    this.el(r1, "span", "nr-lab", `連續 ${st.current} 天`);
    const r2 = this.el(top, "div", "nr-row nr-row2");
    const words = td?.w ?? 0;
    const wl = this.el(r2, "span", "nr-lab");
    this.el(wl, "b", "", "寫作 "); this.el(wl, "span", "nr-mono", `${fmt(words, 0)} / ${fmt(goal, 0)} 字`);
    const r2r = this.el(r2, "span", "nr-row2-r");
    this.el(r2r, "span", "nr-chip", words >= goal ? "達成今天的目標" : `還差 ${fmt(goal - words, 0)} 字`);
    if (this.hooks.onWrite) {
      const wb = this.el(r2r, "button", "nr-btn nr-write", "開始寫") as HTMLButtonElement;
      wb.type = "button"; wb.setAttribute("aria-label", "打開最近的筆記開始寫");
      wb.addEventListener("click", () => this.hooks.onWrite?.());
    }
    const pw = this.width() - 44;
    const pb = this.svg(top, pw, 6, "nr-prog");
    this.s(pb, "rect", { x: 0, y: 0, width: pw, height: 6, rx: 3, class: "nr-track" });
    this.s(pb, "rect", { x: 0, y: 0, width: Math.max(6, Math.min(1, words / goal) * pw), height: 6, rx: 3, class: "nr-fill" });
    // 今天還沒開始：告訴他下一步，而不是只看到一個 0
    if (score(td) === 0) {
      this.el(top, "p", "nr-hint", st.current > 0
        ? `今天還沒開始。寫一句就會開始算分，連續 ${st.current} 天也能接下去。`
        : "今天還沒開始。打開一則筆記寫一句，分數就會開始跳。");
    }

    const segRow = this.el(this.body, "div", "nr-segrow");
    this.seg(segRow, (["7", "30", "90", "year", "365"] as RangeKey[]).map((k) => [k, RANGE_LABEL[k]]), this.range, (v) => { this.range = v; this.render(); });

    const rg = rangeOf(this.range, today); const sm = summarize(days, rg);
    const ov = this.card(this.body, "總覽", `${RANGE_LABEL[this.range]} · ${this.srcLabel()}`, "∿");
    const grid = this.el(ov, "div", "nr-ov");
    const left = this.el(grid, "div", "nr-sub-card");
    this.el(left, "span", "nr-lab", "總分");
    this.big(left, fmt(sm.total), "分");
    this.el(left, "p", "nr-small", `${sm.recordedDays} 天有記錄，平均每天 ${fmt(sm.perDay)} 分`);
    const lw = Math.max(240, (this.width() > 720 ? this.width() * 0.56 : this.width() - 40) - 32);
    this.lineChart(left, rg.days, [{ values: sm.series, cls: "nr-line-score" }], lw, 150, { avg: sm.avg, gaps: rg.days.map((k) => !days[k]) });
    const lg = this.el(left, "div", "nr-legend");
    this.el(lg, "span", "nr-lg-gap", "沒有記錄");
    this.el(lg, "span", "nr-lg-avg", "記錄天的平均");
    // 看不清楚圖的時候，也能用表格看每一天
    const rec = rg.days.filter((k) => days[k]).reverse();
    if (rec.length) {
      const dt = this.el(left, "details", "nr-table");
      this.el(dt, "summary", "", `用表格看 · ${rec.length} 天`);
      const wrap = this.el(dt, "div", "nr-table-wrap");
      const tb = this.el(wrap, "table");
      const hr = this.el(this.el(tb, "thead"), "tr");
      for (const h of ["日期", "分數", "字數", "活躍"]) this.el(hr, "th", "", h);
      const body = this.el(tb, "tbody");
      for (const k of rec.slice(0, 120)) {
        const tr = this.el(body, "tr");
        this.el(tr, "td", "", k === today ? "今天" : k.slice(5).replace("-", "/"));
        this.el(tr, "td", "", fmt(score(days[k])));
        this.el(tr, "td", "", fmt(days[k]?.w ?? 0, 0));
        this.el(tr, "td", "", `${activeMin(days[k])} 分`);
      }
      if (rec.length > 120) this.el(wrap, "p", "nr-small", `只列最近 120 天，其他的換更短的期間看。`);
    }

    const right = this.el(grid, "div", "nr-minis");
    const m1 = this.el(right, "div", "nr-sub-card nr-mini");
    this.el(m1, "span", "nr-lab", "活躍天數");
    const ringRow = this.el(m1, "div", "nr-row");
    const ring = this.svg(ringRow, 40, 40, "nr-ring");
    const frac = sm.recordedDays ? sm.activeDays / sm.recordedDays : 0;
    this.s(ring, "circle", { cx: 20, cy: 20, r: 15, class: "nr-track-c" });
    this.s(ring, "circle", { cx: 20, cy: 20, r: 15, class: "nr-fill-c", "stroke-dasharray": `${(frac * 94.2).toFixed(1)} 94.2`, transform: "rotate(-90 20 20)" });
    const rt = this.el(ringRow, "div");
    this.big(rt, String(sm.activeDays), `/ ${sm.recordedDays}`, "sm");
    this.el(rt, "small", "nr-small", `記錄天的 ${Math.round(frac * 100)}%`);

    const m2 = this.el(right, "div", "nr-sub-card nr-mini");
    this.el(m2, "span", "nr-lab nr-blue", "目前連續");
    this.big(m2, String(st.current), "天", "sm nr-blue");
    const sw = 120; const sb = this.svg(m2, sw, 4, "nr-prog");
    this.s(sb, "rect", { x: 0, y: 0, width: sw, height: 4, rx: 2, class: "nr-track" });
    this.s(sb, "rect", { x: 0, y: 0, width: st.longest ? Math.max(4, (st.current / st.longest) * sw) : 0, height: 4, rx: 2, class: "nr-fill" });
    this.el(m2, "small", "nr-small", `最長 ${st.longest} 天`);

    const m3 = this.el(right, "div", "nr-sub-card nr-mini");
    this.el(m3, "span", "nr-lab", "時間");
    const tmax = Math.max(1, sm.activeMin);
    for (const [lab, v, cls] of [["活躍", sm.activeMin, "nr-fill"], ["專注", sm.focusMin, "nr-fill-o"]] as [string, number, string][]) {
      const row = this.el(m3, "div", "nr-trow");
      this.el(row, "span", "nr-small", lab);
      const b = this.svg(row, 56, 4); this.s(b, "rect", { x: 0, y: 0, width: Math.max(3, (v / tmax) * 56), height: 4, rx: 2, class: cls });
      this.el(row, "span", "nr-mono", `${fmt(v / 60)} 小時`);
    }
    const m4 = this.el(right, "div", "nr-sub-card nr-mini");
    this.el(m4, "span", "nr-lab", "最好的一天");
    const best = sm.best;
    this.big(m4, best ? fmt(best.score) : "0", "分", "sm");
    this.el(m4, "small", "nr-small", best ? best.day.slice(5).replace("-", "/") : "還沒有");

    // 一年的活躍度
    const y = this.card(this.body, "一年的活躍度", undefined, "▦");
    const grid53 = yearGrid(today);
    const allKeys = grid53.flat().filter((k): k is string => !!k);
    const yTotal = allKeys.reduce((a, k) => a + score(days[k]), 0);
    this.el(y.querySelector(".nr-card-h") as HTMLElement, "span", "nr-chip nr-push", `近 53 週 · ${fmt(yTotal)} 分`);
    const inner = this.el(y, "div", "nr-sub-card");
    const ctl = this.el(inner, "div", "nr-ctl");
    this.seg(ctl, (["score", "active", "w", "e", "c", "t"] as Metric[]).map((m) => [m, METRIC_LABEL[m]]), this.metric, (v) => { this.metric = v; this.render(); }, "sm");
    this.seg(ctl, [["flat", "平面"], ["cube", "立體"]], this.cube ? "cube" : "flat", (v) => { this.cube = v === "cube"; this.render(); }, "sm nr-push");
    const vals = allKeys.map((k) => metricOf(days[k], this.metric));
    const lv = levels(vals);
    const iw = this.width() - 96;
    if (this.cube) this.cubeChart(inner, grid53, lv, Math.max(300, iw));
    else this.heatGrid(inner, grid53, lv, Math.max(300, iw));
    const foot = this.el(inner, "div", "nr-foot");
    this.el(foot, "span", "nr-mono", `${today.slice(5).replace("-", "/")} · ${fmt(score(td))} 分 · ${fmt(words, 0)} 字 · ${activeMin(td)} 分鐘活躍`);
    const leg = this.el(foot, "span", "nr-scale");
    this.el(leg, "span", "nr-small", "少");
    const ls = this.svg(leg, 66, 10);
    for (let i = 0; i < 5; i++) this.s(ls, "rect", { x: i * 13, y: 0, width: 10, height: 10, rx: 2, class: `nr-lv${i}` });
    this.el(leg, "span", "nr-small", "多");
  }

  private heatGrid(parent: Element, cols: (string | null)[][], lv: (v: number) => number, w: number) {
    const { days } = this.data;
    const lab = 22; const gap = w > 700 ? 3 : w > 420 ? 2 : 1.5; const cell = Math.max(9, Math.min(20, Math.floor(((w - lab) / cols.length - gap) * 2) / 2)); // 手機上格子不小於 9，可以左右滑
    const W = lab + cols.length * (cell + gap); const H = 16 + 7 * (cell + gap);
    const box = this.el(parent, "div", "nr-scroll nr-heat-box");
    const sv = this.svg(box, W, H, "nr-heat");
    if (W > w) { box.classList.add("is-wide"); requestAnimationFrame(() => { box.scrollLeft = box.scrollWidth; }); } // 先看到最近幾週
    let lastM = "";
    cols.forEach((col, c) => {
      const first = col.find((k) => k);
      if (first && first.slice(5, 7) !== lastM && first.slice(8) <= "07") { lastM = first.slice(5, 7); this.s(sv, "text", { x: lab + c * (cell + gap), y: 10, class: "nr-axis" }, `${Number(lastM)}月`); }
      col.forEach((k, r) => {
        if (!k) return;
        const rect = this.s(sv, "rect", { x: lab + c * (cell + gap), y: 16 + r * (cell + gap), width: cell, height: cell, rx: Math.min(3, cell / 4), class: `nr-lv${lv(metricOf(days[k], this.metric))}` + (days[k] ? "" : " nr-none") });
        this.s(rect, "title", {}, `${k} · ${METRIC_LABEL[this.metric]} ${fmt(metricOf(days[k], this.metric))}`);
      });
    });
    for (const r of [0, 2, 4]) this.s(sv, "text", { x: 0, y: 16 + r * (cell + gap) + cell * 0.8, class: "nr-axis" }, `週${WD[r]}`);
  }

  /** 立體方塊：每天一根，越高代表越多（等角投影，從左前方看） */
  private cubeChart(parent: Element, cols: (string | null)[][], lv: (v: number) => number, w: number) {
    const { days } = this.data;
    const n = cols.length; const u = Math.max(3, Math.min(9, (w - 40) / (n * 0.87 + 7 * 0.87)));
    const cos = 0.866, sin = 0.5; const hmax = u * 9;
    const W = (n + 7) * u * cos + 20; const H = (n + 7) * u * sin + hmax + 30;
    const sv = this.svg(this.el(parent, "div", "nr-scroll"), W, H, "nr-cube");
    const ox = 7 * u * cos + 10, oy = hmax + 14;
    const P = (x: number, y: number, z: number) => `${(ox + (x - y) * u * cos).toFixed(1)},${(oy + (x + y) * u * sin - z).toFixed(1)}`;
    const vals = cols.flat().map((k) => (k ? metricOf(days[k], this.metric) : 0));
    const vmax = Math.max(1e-6, ...vals);
    // 畫的順序：從後往前
    const cells: [number, number, string][] = [];
    cols.forEach((col, c) => col.forEach((k, r) => { if (k) cells.push([c, r, k]); }));
    cells.sort((a, b) => a[0] + a[1] - (b[0] + b[1]));
    for (const [c, r, k] of cells) {
      const v = metricOf(days[k], this.metric); const L = lv(v);
      const z = v > 0 ? Math.max(2, (v / vmax) * hmax) : 0.8;
      const x = c, y = r, s = 0.82;
      const g = this.s(sv, "g", { class: `nr-cb nr-lv${L}` + (days[k] ? "" : " nr-none") });
      this.s(g, "polygon", { points: [P(x, y, z), P(x + s, y, z), P(x + s, y + s, z), P(x, y + s, z)].join(" "), class: "top" });
      this.s(g, "polygon", { points: [P(x, y + s, z), P(x + s, y + s, z), P(x + s, y + s, 0), P(x, y + s, 0)].join(" "), class: "l" });
      this.s(g, "polygon", { points: [P(x + s, y, z), P(x + s, y + s, z), P(x + s, y + s, 0), P(x + s, y, 0)].join(" "), class: "r" });
      this.s(g, "title", {}, `${k} · ${METRIC_LABEL[this.metric]} ${fmt(v)}`);
    }
    let lastM = "";
    cols.forEach((col, c) => {
      const f = col.find((k) => k); if (!f || f.slice(5, 7) === lastM || f.slice(8) > "07") return; lastM = f.slice(5, 7);
      const [px, py] = P(c, 7.6, 0).split(",").map(Number);
      this.s(sv, "text", { x: px, y: py + 10, class: "nr-axis" }, `${Number(lastM)}月`);
    });
  }

  private lineChart(parent: Element, keys: string[], series: { values: number[]; cls: string; dots?: boolean }[], w: number, h: number, o: { avg?: number; gaps?: boolean[]; yTicks?: boolean; unit?: string } = {}) {
    const sv = this.svg(parent, w, h, "nr-lc");
    const padL = o.yTicks ? 30 : 4, padB = 18, padT = 14;
    const n = keys.length; const max = Math.max(1, ...series.flatMap((s) => s.values));
    const X = (i: number) => padL + (n <= 1 ? 0 : (i / (n - 1)) * (w - padL - 6));
    const Y = (v: number) => padT + (1 - v / max) * (h - padT - padB);
    if (o.yTicks) for (let i = 0; i <= 4; i++) {
      const v = (max * i) / 4; this.s(sv, "line", { x1: padL, x2: w, y1: Y(v), y2: Y(v), class: "nr-grid" });
      this.s(sv, "text", { x: padL - 6, y: Y(v) + 3, class: "nr-axis", "text-anchor": "end" }, fmt(v, 0));
    }
    if (o.gaps) { // 沒有記錄的天畫一條虛線
      let st = -1; // 連續沒有記錄的天合成一段，虛線才連得起來
      o.gaps.forEach((g, i) => {
        if (g && st < 0) st = i;
        if (st >= 0 && (!g || i === n - 1)) { const e = g ? i : i - 1; this.s(sv, "line", { x1: X(Math.max(0, st - (st > 0 ? 0.5 : 0))), x2: X(Math.min(n - 1, e + (e < n - 1 ? 0.5 : 0))), y1: h - padB, y2: h - padB, class: "nr-gapline" }); st = -1; }
      });
    }
    if (o.avg) {
      this.s(sv, "line", { x1: padL, x2: w - 6, y1: Y(o.avg), y2: Y(o.avg), class: "nr-avg" });
    }
    for (const s of series) {
      let d = ""; let pen = false;
      s.values.forEach((v, i) => {
        if (o.gaps?.[i]) { pen = false; return; }
        d += `${pen ? "L" : "M"}${X(i).toFixed(1)},${Y(v).toFixed(1)}`; pen = true;
      });
      this.s(sv, "path", { d, class: s.cls });
      if (s.dots && n <= 45) s.values.forEach((v, i) => { if (!o.gaps?.[i]) this.s(sv, "circle", { cx: X(i), cy: Y(v), r: 2.2, class: s.cls + " dot" }); });
    }
    if (o.avg) this.s(sv, "text", { x: w - 6, y: Y(o.avg) - 5, class: "nr-axis nr-avg-t", "text-anchor": "end" }, `平均 ${fmt(o.avg)}`); // 畫在線上面才看得到
    const mi = series[0].values.indexOf(Math.max(...series[0].values));
    if (mi >= 0 && series[0].values[mi] > 0) {
      this.s(sv, "circle", { cx: X(mi), cy: Y(series[0].values[mi]), r: 3.5, class: "nr-peak" });
      this.s(sv, "text", { x: Math.min(w - 20, Math.max(padL + 12, X(mi))), y: Y(series[0].values[mi]) - 7, class: "nr-axis nr-peak-t", "text-anchor": "middle" }, fmt(series[0].values[mi]));
    }
    const ticks = [0, Math.floor((n - 1) / 2), n - 1];
    for (const i of ticks) this.s(sv, "text", { x: X(i), y: h - 3, class: "nr-axis", "text-anchor": i === 0 ? "start" : i === n - 1 ? "end" : "middle" }, i === n - 1 && keys[i] === this.data.today ? "今天" : keys[i].slice(5).replace("-", "/"));
    return sv;
  }

  // ---------- 回顧 ----------
  private review() {
    const { days, today, tasks } = this.data;
    const ym = this.month; const md = monthDays(ym);
    const [y, m] = ym.split("-").map(Number);
    const h = this.el(this.body, "div", "nr-rv-head");
    this.el(h, "h2", "nr-h", `${y} 年 ${m} 月`);
    this.el(h, "span", "nr-meta", `${md[0].slice(5).replace("-", "/")} – ${md[md.length - 1].slice(5).replace("-", "/")}`);
    const nav = this.el(h, "div", "nr-nav nr-push");
    const prev = this.el(nav, "button", "nr-icon", "‹"); prev.setAttribute("aria-label", "上個月");
    const next = this.el(nav, "button", "nr-icon", "›"); next.setAttribute("aria-label", "下個月");
    const shift = (d: number) => { const t = new Date(y, m - 1 + d, 1); this.month = dayKey(t).slice(0, 7); this.render(); };
    prev.addEventListener("click", () => shift(-1));
    next.addEventListener("click", () => shift(1));
    if (ym >= today.slice(0, 7)) next.setAttribute("disabled", "");

    const inMonth = tasks.filter((t) => t.day.startsWith(ym));
    const lastYm = dayKey(new Date(y, m - 2, 1)).slice(0, 7);
    const cut = ym === today.slice(0, 7) ? today.slice(8) : "31";
    const lastSame = tasks.filter((t) => t.day.startsWith(lastYm) && t.day.slice(8) <= cut).length;
    const passed = md.filter((k) => k <= today);
    const act = passed.filter((k) => isActive(days[k])).length;
    const words = md.reduce((a, k) => a + (days[k]?.w ?? 0), 0);
    const created = md.reduce((a, k) => a + (days[k]?.c ?? 0), 0);

    const stats = this.el(this.body, "section", "nr-card nr-stats");
    const cell = (lab: string, v: string, sub: string, cls = "") => { const c = this.el(stats, "div", "nr-stat"); this.el(c, "span", "nr-lab", lab); this.el(c, "b", "nr-mono", v); this.el(c, "small", "nr-small " + cls, sub); };
    const diff = inMonth.length - lastSame;
    cell("完成", `${inMonth.length} 項`, `${diff >= 0 ? "+" : ""}${diff} 比上個月同期`, diff >= 0 ? "nr-good" : "");
    cell("活躍天數", `${act} / ${passed.length} 天`, `平均每天 ${fmt(passed.length ? inMonth.length / passed.length : 0)} 項`);
    cell("寫了", `${fmt(words, 0)} 字`, `新筆記 ${created} 則`);
    cell("活躍時間", `${fmt(md.reduce((a, k) => a + activeMin(days[k]), 0) / 60)} 小時`, `專注 ${fmt(md.reduce((a, k) => a + focusOf(days[k]).min, 0) / 60)} 小時`);

    const cal = this.card(this.body, "完成的節奏", "照完成日期", "▤");
    const g = this.el(cal, "div", "nr-cal");
    for (const d of WD) this.el(g, "span", "nr-cal-wd", d);
    const lead = (parseDay(md[0]).getDay() + 6) % 7;
    for (let i = 0; i < lead; i++) this.el(g, "span", "nr-cal-pad");
    const count: Record<string, number> = {}; for (const t of inMonth) count[t.day] = (count[t.day] ?? 0) + 1;
    const peak = Math.max(0, ...Object.values(count));
    let peakDay = "";
    for (const k of md) {
      const n = count[k] ?? 0; if (n === peak && n > 0 && !peakDay) peakDay = k;
      const c = this.el(g, "div", "nr-cal-d" + (n ? ` on l${Math.min(3, Math.ceil((n / Math.max(1, peak)) * 3))}` : "") + (k === today ? " today" : "") + (k > today ? " future" : ""));
      this.el(c, "b", "", String(Number(k.slice(8))) + (k === today ? "•" : ""));
      this.el(c, "small", "", n ? String(n) : isActive(days[k]) ? "·" : "");
    }
    if (peakDay) { const p = this.el(cal, "div", "nr-peakrow"); this.el(p, "small", "nr-lab", "最多的一天"); this.el(p, "b", "nr-mono", `${Number(peakDay.slice(5, 7))}/${Number(peakDay.slice(8))} · 完成 ${peak} 項`); }

    const two = this.el(this.body, "div", "nr-two");
    const fa = this.card(two, "資料夾活動", "這個月編輯的次數", "▧");
    const acts = folderActivity(days, md).slice(0, 6);
    if (!acts.length) this.el(fa, "p", "nr-small", "這個月還沒有記錄。");
    for (const a of acts) {
      const row = this.el(fa, "div", "nr-fa");
      const t = this.el(row, "div", "nr-fa-t"); this.el(t, "b", "", a.name); this.el(t, "span", "nr-mono", `${a.count} 次 · ${Math.round(a.share * 100)}%`);
      const bw = 200; const b = this.svg(row, bw, 4, "nr-prog");
      this.s(b, "rect", { x: 0, y: 0, width: bw, height: 4, rx: 2, class: "nr-track" });
      this.s(b, "rect", { x: 0, y: 0, width: Math.max(4, a.share * bw), height: 4, rx: 2, class: "nr-fill" });
    }
    const ls = this.card(two, "這個月完成的", `共 ${inMonth.length} 項`, "✓");
    const byDay: Record<string, DoneTask[]> = {};
    for (const t of inMonth) (byDay[t.day] ??= []).push(t);
    const order = Object.keys(byDay).sort().reverse().slice(0, 6);
    if (!order.length) this.el(ls, "p", "nr-small", "這個月還沒有完成的任務。勾選 - [x] 的任務會出現在這裡。");
    for (const d of order) {
      const dh = this.el(ls, "div", "nr-dh"); this.el(dh, "b", "", `${Number(d.slice(5, 7))}/${Number(d.slice(8))} · 週${WD[(parseDay(d).getDay() + 6) % 7]}`); this.el(dh, "span", "nr-small", `${byDay[d].length} 項`);
      for (const t of byDay[d].slice(0, 4)) {
        const it = this.el(ls, "div", "nr-task");
        this.el(it, "span", "nr-ok", "✓");
        const tt = this.el(it, "div", "nr-task-t");
        const a = this.el(tt, "b", "", t.text);
        if (this.hooks.onOpen) { a.classList.add("nr-link"); a.addEventListener("click", () => this.hooks.onOpen?.(t.path)); }
        this.el(tt, "small", "", t.path.includes("/") ? t.path.split("/")[0] : "根目錄");
        if (t.time) this.el(it, "span", "nr-mono", t.time);
      }
    }
  }

  // ---------- 節奏 ----------
  private analytics() {
    const { days, today } = this.data;
    const rg = rangeOf(this.aRange, today);
    this.head("節奏", "每天寫了多少、在什麼時候寫。", `${rg.from} — ${rg.to} · ${this.srcLabel()} · ${rg.days.filter((k) => days[k]).length} / ${rg.days.length} 天有記錄，沒有記錄的天留白。`,
      (r) => this.seg(r, (["7", "30", "90"] as RangeKey[]).map((k) => [k, RANGE_LABEL[k]]), this.aRange, (v) => { this.aRange = v; this.render(); }, "sm"));
    const c = this.el(this.body, "section", "nr-card nr-pad");
    const sm = summarize(days, rg); const ht = hourTotals(days, rg.days); const bw = busiestWindow(ht);
    const nums = this.el(c, "div", "nr-nums");
    const a = this.el(nums, "div"); this.big(a, fmt(sm.total), undefined, "xl"); this.el(a, "small", "nr-small", `${RANGE_LABEL[this.aRange]}的分數`);
    const b = this.el(nums, "div"); this.big(b, `${String(bw.start).padStart(2, "0")}–${String(bw.start + 3).padStart(2, "0")}`, undefined, "xl"); this.el(b, "small", "nr-small", `最常寫的時段，佔活躍時間 ${Math.round(bw.share * 100)}%`);

    const W = Math.max(300, this.width() - 56);
    const n = rg.days.length; const side = W > 520 ? 110 : 54; const labW = 34;
    const colW = (W - labW - side - 8) / n; const dotR = Math.max(1.3, Math.min(4.6, colW * 0.36));
    const barH = 120, annH = 34, gridTop = annH + barH + 18, rowH = Math.max(7, Math.min(13, dotR * 2.6));
    const H = gridTop + 24 * rowH + 26;
    const sv = this.svg(c, W, H, "nr-an");
    const X = (i: number) => labW + i * colW + colW / 2;
    const totals = rg.days.map((k) => score(days[k])); const tmax = Math.max(1, ...totals);
    // 上半：每天的分數，照類別疊起來
    rg.days.forEach((k, i) => {
      const r = days[k]; if (!r) return;
      let y = annH + barH; const bwid = Math.max(1.5, colW * 0.72);
      for (const kind of KINDS) {
        const hh = (partScore(r, kind) / tmax) * barH; if (hh <= 0) continue;
        this.s(sv, "rect", { x: X(i) - bwid / 2, y: y - hh, width: bwid, height: hh, class: `nr-k-${kind}` });
        y -= hh;
      }
    });
    // 分數最高的三天，標上那天寫最多的筆記
    const top3 = totals.map((v, i) => [v, i] as const).filter(([v]) => v > 0).sort((p, q) => q[0] - p[0]).slice(0, W > 520 ? 3 : 2).sort((p, q) => p[1] - q[1]);
    top3.forEach(([v, i], j) => {
      const note = topNote(days[rg.days[i]]); if (!note) return;
      const tx = Math.min(W - side - 4, Math.max(labW, X(i) - 20 + j * 2));
      const ty = 10 + (j % 2) * 14;
      this.s(sv, "line", { x1: X(i), x2: X(i), y1: ty + 3, y2: annH + barH - (v / tmax) * barH - 2, class: "nr-lead" });
      const t = this.s(sv, "text", { x: tx, y: ty, class: "nr-ann" }, noteName(note).slice(0, W > 520 ? 14 : 8));
      if (this.hooks.onOpen) { t.classList.add("nr-link"); t.addEventListener("click", () => this.hooks.onOpen?.(note)); }
    });
    // 下半：每小時一個點，越深代表那小時寫得越久；橘色小點是專注
    for (let h2 = 0; h2 < 24; h2++) {
      const y = gridTop + h2 * rowH + rowH / 2;
      if (h2 % 6 === 0) this.s(sv, "text", { x: 0, y: y + 3, class: "nr-axis" }, `${String(h2).padStart(2, "0")}:00`);
    }
    rg.days.forEach((k, i) => {
      const r = days[k]; const fh = focusOf(r).hours;
      for (let h2 = 0; h2 < 24; h2++) {
        const m = hourMin(r, h2); const y = gridTop + h2 * rowH + rowH / 2;
        const L = !r ? -1 : m === 0 ? 0 : m <= 15 ? 1 : m <= 30 ? 2 : m <= 45 ? 3 : 4;
        if (L < 0) continue;
        this.s(sv, "circle", { cx: X(i), cy: y, r: dotR, class: `nr-dot nr-lv${L}` });
        if (fh[h2] && dotR > 2) this.s(sv, "rect", { x: X(i) - dotR, y: y - 0.6, width: dotR * 2, height: 1.2, class: "nr-focus" });
      }
    });
    // 右邊：每小時加總
    const hm = Math.max(1, ...ht); const sx = W - side + 6;
    ht.forEach((v, h2) => {
      const y = gridTop + h2 * rowH + rowH * 0.18;
      const inWin = h2 >= bw.start && h2 < bw.start + 3;
      this.s(sv, "rect", { x: sx, y, width: Math.max(v ? 2 : 0, (v / hm) * (side - 10)), height: rowH * 0.64, rx: 1.5, class: inWin ? "nr-fill" : "nr-fill-soft" });
    });
    const ticks = n <= 10 ? rg.days.map((_, i) => i) : [0, Math.round(n * 0.25), Math.round(n * 0.5), Math.round(n * 0.75), n - 1];
    for (const i of ticks) this.s(sv, "text", { x: X(i), y: H - 6, class: "nr-axis", "text-anchor": "middle" }, rg.days[i] === today ? "今天" : rg.days[i].slice(5).replace("-", "/"));
    const lg = this.el(c, "div", "nr-legend nr-kinds");
    for (const k of KINDS) { const s = this.el(lg, "span", `nr-key nr-key-${k}`, KIND_LABEL[k]); s.setAttribute("aria-label", KIND_LABEL[k]); }
    this.el(lg, "span", "nr-small nr-push", "上：每天的分數　下：每小時的活躍時間，橘線是專注");
  }

  // ---------- 年輪 ----------
  private rings() {
    const { days, today } = this.data;
    const weeks = weeksOf(days, today);
    const firstRec = Object.keys(days).sort()[0] ?? today;
    const act = Object.keys(days).filter((k) => k <= today && isActive(days[k])).length;
    this.head("年輪", "這一年寫的東西，畫成一圈年輪。", `${firstRec} — 今天 · ${this.srcLabel()} · ${Object.keys(days).length} 天有記錄，${act} 天有寫`,
      (r) => { if (this.hooks.onExport) { const b = this.el(r, "button", "nr-btn", "存成圖片"); b.addEventListener("click", () => { const s = this.body.querySelector<SVGSVGElement>("svg.nr-rings"); if (s) this.hooks.onExport?.(s, `年輪 ${today}`); }); } });
    const c = this.el(this.body, "section", "nr-card nr-pad");
    const W = Math.max(300, this.width() - 56);
    if (this.ringStyle === "rings") this.ringChart(c, weeks, W, act, Object.keys(days).length);
    else if (this.ringStyle === "print") this.printChart(c, weeks, W);
    else this.dotsChart(c, W);
    const lg = this.el(c, "div", "nr-legend nr-kinds");
    for (const k of KINDS) this.el(lg, "span", `nr-key nr-key-${k}`, KIND_LABEL[k]);
    this.el(lg, "span", "nr-small nr-push", this.ringStyle === "dots" ? "一天一點，越深寫得越多" : "一週一瓣，越長那週寫得越多");
    const alt = this.el(this.body, "div", "nr-alts");
    for (const [k, t] of [["rings", "年輪"], ["print", "指紋"], ["dots", "點點月曆"]] as ["rings" | "print" | "dots", string][]) {
      const b = this.el(alt, "button", "nr-alt" + (k === this.ringStyle ? " is-on" : ""));
      b.setAttribute("aria-pressed", String(k === this.ringStyle));
      this.el(b, "span", "nr-lab", t);
      const mini = this.svg(b, 120, 36);
      if (k === "rings") for (let i = 0; i < 18; i++) { const a = (i / 18) * Math.PI * 2; this.s(mini, "line", { x1: 60 + Math.cos(a) * 6, y1: 18 + Math.sin(a) * 6, x2: 60 + Math.cos(a) * (10 + (i % 4) * 2.5), y2: 18 + Math.sin(a) * (10 + (i % 4) * 2.5), class: `nr-stroke-${KINDS[i % 5]}` }); }
      if (k === "print") weeks.slice(-24).forEach((wk, i) => { let y = 34; for (const kk of KINDS) { const hh = wk.total ? (wk.parts[kk] / wk.total) * 30 : 0; this.s(mini, "rect", { x: 4 + i * 4.8, y: y - hh, width: 3.6, height: hh, class: `nr-k-${kk}` }); y -= hh; } });
      if (k === "dots") for (let i = 0; i < 36; i++) this.s(mini, "circle", { cx: 8 + (i % 12) * 9.5, cy: 7 + Math.floor(i / 12) * 11, r: 3.4, class: `nr-lv${(i * 7) % 5}` });
      b.addEventListener("click", () => { this.ringStyle = k; this.render(); });
    }
  }

  private ringChart(parent: Element, weeks: ReturnType<typeof weeksOf>, W: number, act: number, rec: number) {
    const wide = W > 560; const H = wide ? Math.min(560, W * 0.72) : W * 0.95;
    const cx = W / 2, cy = H / 2; const R0 = Math.min(W, H) * (wide ? 0.14 : 0.17); const R1 = Math.min(W * (wide ? 0.27 : 0.29), H * 0.4);
    const sv = this.svg(parent, W, H, "nr-rings");
    const max = Math.max(1e-6, ...weeks.map((w) => w.total));
    const n = weeks.length; const step = (Math.PI * 2) / n; const half = step * 0.36;
    const pt = (a: number, r: number) => `${(cx + Math.cos(a) * r).toFixed(1)},${(cy + Math.sin(a) * r).toFixed(1)}`;
    const seg = (a: number, r0: number, r1: number) => `M${pt(a - half, r0)} L${pt(a - half * 1.15, r1)} A${r1},${r1} 0 0 1 ${pt(a + half * 1.15, r1)} L${pt(a + half, r0)} A${r0},${r0} 0 0 0 ${pt(a - half, r0)}Z`;
    this.s(sv, "circle", { cx, cy, r: R0 - 4, class: "nr-ring-in" });
    weeks.forEach((wk, i) => {
      const a = -Math.PI / 2 + i * step;
      if (wk.total <= 0) { this.s(sv, "path", { d: seg(a, R0, R0 + 4), class: "nr-ring-empty" }); return; }
      let r = R0; const len = (Math.sqrt(wk.total / max)) * (R1 - R0);
      for (const k of KINDS) { const dl = (wk.parts[k] / wk.total) * len; if (dl < 0.3) continue; const p = this.s(sv, "path", { d: seg(a, r, r + dl), class: `nr-k-${k}` }); this.s(p, "title", {}, `${wk.start} 起的一週 · ${KIND_LABEL[k]} ${fmt(wk.parts[k])} 分`); r += dl; }
    });
    // 中間：活躍天數；內圈寫月份
    this.s(sv, "text", { x: cx, y: cy - 16, class: "nr-axis", "text-anchor": "middle" }, `${rec} 天有記錄`);
    this.s(sv, "text", { x: cx, y: cy + 10, class: "nr-ring-num", "text-anchor": "middle" }, String(act));
    this.s(sv, "text", { x: cx, y: cy + 24, class: "nr-axis", "text-anchor": "middle" }, "活躍天數");
    let lastM = "";
    weeks.forEach((wk, i) => {
      const m = wk.start.slice(5, 7); if (m === lastM) return; lastM = m;
      if (Number(m) % (wide ? 2 : 3) !== 1) return;
      const a = -Math.PI / 2 + i * step; const [x, y] = pt(a, R0 - 14).split(",").map(Number);
      this.s(sv, "text", { x, y: y + 3, class: "nr-axis nr-mon", "text-anchor": "middle" }, `${Number(m)}月`);
    });
    // 外圈：投入最多的幾週，寫上那週最常寫的筆記（同一邊的標籤上下推開，不重疊）
    const picks = weeks.map((w, i) => [w, i] as const).filter(([w]) => w.top && w.total > 0).sort((p, q) => q[0].total - p[0].total).slice(0, wide ? 10 : 6);
    const lr = R1 + (wide ? 26 : 10);
    const labels = picks.map(([wk, i]) => {
      const a = -Math.PI / 2 + i * step; const len = Math.sqrt(wk.total / max) * (R1 - R0);
      return { wk, a, x0: cx + Math.cos(a) * (R0 + len + 2), y0: cy + Math.sin(a) * (R0 + len + 2), x1: cx + Math.cos(a) * lr, y1: cy + Math.sin(a) * lr, right: Math.cos(a) >= 0 };
    });
    for (const side of [true, false]) {
      const g = labels.filter((l) => l.right === side).sort((p, q) => p.y1 - q.y1);
      for (let k = 1; k < g.length; k++) if (g[k].y1 - g[k - 1].y1 < 25) g[k].y1 = g[k - 1].y1 + 25;
      const over = g.length ? g[g.length - 1].y1 - (H - 14) : 0;
      if (over > 0) for (const l of g) l.y1 -= over;
      for (let k = g.length - 2; k >= 0; k--) if (g[k + 1].y1 - g[k].y1 < 25) g[k].y1 = g[k + 1].y1 - 25;
    }
    for (const l of labels) {
      const x2 = l.x1 + (l.right ? 8 : -8);
      this.s(sv, "polyline", { points: `${l.x0.toFixed(1)},${l.y0.toFixed(1)} ${l.x1.toFixed(1)},${l.y1.toFixed(1)} ${x2.toFixed(1)},${l.y1.toFixed(1)}`, class: "nr-lead" });
      this.s(sv, "circle", { cx: l.x0, cy: l.y0, r: 1.8, class: "nr-lead-dot" });
      const anchor = l.right ? "start" : "end"; const tx = x2 + (l.right ? 3 : -3);
      const room = Math.max(2, Math.floor((l.right ? W - tx : tx) / 11));
      const t = this.s(sv, "text", { x: tx, y: l.y1 - 1, class: "nr-ann", "text-anchor": anchor }, noteName(l.wk.top as string).slice(0, Math.min(wide ? 12 : 7, room)));
      if (this.hooks.onOpen) { t.classList.add("nr-link"); t.addEventListener("click", () => this.hooks.onOpen?.(l.wk.top as string)); }
      this.s(sv, "text", { x: tx, y: l.y1 + 10, class: "nr-axis", "text-anchor": anchor }, room >= 9 ? `${l.wk.start.slice(5).replace("-", "/")} · ${fmt(l.wk.words, 0)} 字` : l.wk.start.slice(5).replace("-", "/"));
    }
  }

  private printChart(parent: Element, weeks: ReturnType<typeof weeksOf>, W: number) {
    const H = 220; const sv = this.svg(parent, W, H, "nr-rings");
    const n = weeks.length; const cw = (W - 10) / n; const max = Math.max(1e-6, ...weeks.map((w) => w.total));
    weeks.forEach((wk, i) => {
      let y = H - 20; const hh0 = Math.max(wk.total ? 18 : 3, (wk.total / max) * (H - 30));
      if (!wk.total) { this.s(sv, "rect", { x: 5 + i * cw, y: y - 3, width: cw * 0.78, height: 3, class: "nr-ring-empty" }); return; }
      for (const k of KINDS) { const hh = (wk.parts[k] / wk.total) * hh0; this.s(sv, "rect", { x: 5 + i * cw, y: y - hh, width: cw * 0.78, height: hh, class: `nr-k-${k}` }); y -= hh; }
    });
    let lastM = "";
    weeks.forEach((wk, i) => { const m = wk.start.slice(5, 7); if (m !== lastM) { lastM = m; if (i % 2 === 0 || W > 560) this.s(sv, "text", { x: 5 + i * cw, y: H - 4, class: "nr-axis" }, `${Number(m)}月`); } });
  }

  private dotsChart(parent: Element, W: number) {
    const { days, today } = this.data;
    const cols = yearGrid(today); const lv = levels(cols.flat().map((k) => (k ? score(days[k]) : 0)));
    const cw = (W - 30) / cols.length; const r = Math.max(1.6, Math.min(5, cw * 0.4)); const H = 7 * cw + 26;
    const sv = this.svg(parent, W, H, "nr-rings");
    cols.forEach((col, c) => col.forEach((k, ri) => { if (k) this.s(sv, "circle", { cx: 28 + c * cw + cw / 2, cy: 8 + ri * cw + cw / 2, r, class: `nr-dot nr-lv${days[k] ? lv(score(days[k])) : 0}` }); }));
    for (const ri of [0, 2, 4]) this.s(sv, "text", { x: 0, y: 8 + ri * cw + cw / 2 + 3, class: "nr-axis" }, `週${WD[ri]}`);
  }

  // ---------- 時段 ----------
  private hours() {
    const { days, today } = this.data;
    const rg = rangeOf(this.hRange, today);
    const segRow = this.el(this.body, "div", "nr-segrow");
    this.seg(segRow, (["7", "30", "90"] as RangeKey[]).map((k) => [k, RANGE_LABEL[k]]), this.hRange, (v) => { this.hRange = v; this.render(); });
    const c1 = this.card(this.body, "投入的時間", "活躍時間：有在打字的每 5 分鐘算一格。專注：連續 25 分鐘以上。兩者會重疊。");
    const in1 = this.el(c1, "div", "nr-sub-card");
    const act = rg.days.map((k) => activeMin(days[k])); const foc = rg.days.map((k) => focusOf(days[k]).min);
    const r1 = this.el(in1, "div", "nr-row nr-between");
    const l1 = this.el(r1, "div"); this.el(l1, "span", "nr-lab", "活躍時間"); this.big(l1, fmt(act.reduce((a, b) => a + b, 0), 0), "分鐘");
    this.el(r1, "span", "nr-small", `專注 ${fmt(foc.reduce((a, b) => a + b, 0), 0)} 分鐘`);
    this.lineChart(in1, rg.days, [{ values: act, cls: "nr-line-act", dots: true }, { values: foc, cls: "nr-line-foc", dots: true }], Math.max(280, this.width() - 64), 190, { yTicks: true, gaps: rg.days.map((k) => !days[k]) });
    const lg = this.el(in1, "div", "nr-legend");
    this.el(lg, "span", "nr-key nr-key-act", "活躍時間"); this.el(lg, "span", "nr-key nr-key-foc", "專注");

    const c2 = this.card(this.body, "活躍時段", "在這台裝置上，每個小時寫了多久：看看自己什麼時候最有精神。", "◔");
    const in2 = this.el(c2, "div", "nr-sub-card");
    const ht = hourTotals(days, rg.days); const bw = busiestWindow(ht); const total = ht.reduce((a, b) => a + b, 0);
    this.el(in2, "span", "nr-lab", "最活躍的時段");
    this.big(in2, `${String(bw.start).padStart(2, "0")}:00–${String(bw.start + 3).padStart(2, "0")}:00`, undefined, "xl");
    this.el(in2, "p", "nr-small", `這段 ${fmt(bw.min, 0)} 分鐘，佔全部的 ${Math.round(bw.share * 100)}% · 期間共 ${fmt(total, 0)} 分鐘 · ${rg.days.filter((k) => days[k]).length} 天有記錄`);
    const W = Math.max(280, this.width() - 64); const cw = (W - 2) / 24; const hmax = Math.max(1, ...ht);
    const strip = this.svg(in2, W, 40, "nr-strip");
    ht.forEach((v, h2) => {
      const L = v <= 0 ? 0 : Math.max(1, Math.ceil((v / hmax) * 4));
      this.s(strip, "rect", { x: 1 + h2 * cw, y: 2, width: cw - 2, height: 22, rx: 3, class: `nr-lv${L}` + (h2 >= bw.start && h2 < bw.start + 3 ? " nr-win" : "") });
      if (cw > 22 && v > 0) this.s(strip, "text", { x: 1 + h2 * cw + cw / 2 - 1, y: 16.5, class: `nr-cellt${L >= 3 ? " inv" : ""}`, "text-anchor": "middle" }, v >= 1000 ? `${Math.round(v / 60)}h` : fmt(v, 0));
    });
    for (const h2 of [0, 6, 12, 18, 23]) this.s(strip, "text", { x: 1 + h2 * cw + (h2 === 23 ? cw : 0), y: 38, class: "nr-axis", "text-anchor": h2 === 23 ? "end" : "start" }, `${String(h2).padStart(2, "0")}:00`);
    const wh = weekdayHour(days, rg.days); const wmax = Math.max(1, ...wh.flat());
    const lab = 26; const cw2 = (W - lab) / 24; const rh = Math.max(9, Math.min(15, cw2 * 0.7));
    const hm = this.svg(in2, W, 7 * (rh + 2) + 4, "nr-wh");
    let bestV = 0, bestD = 0, bestH = 0;
    wh.forEach((row, d) => {
      this.s(hm, "text", { x: 0, y: d * (rh + 2) + rh - 1.5, class: "nr-axis" }, `週${WD[d]}`);
      row.forEach((v, h2) => {
        if (v > bestV) { bestV = v; bestD = d; bestH = h2; }
        const L = v <= 0 ? 0 : Math.max(1, Math.ceil((v / wmax) * 4));
        this.s(hm, "rect", { x: lab + h2 * cw2, y: d * (rh + 2), width: cw2 - 2, height: rh, rx: 2, class: `nr-lv${L}` });
      });
    });
    this.el(in2, "p", "nr-small", bestV ? `最忙的格子：週${WD[bestD]} ${String(bestH).padStart(2, "0")}:00，共 ${bestV} 分鐘` : "這段時間還沒有逐小時的記錄。");
  }
}

/** 給今天日期字串（外掛和示範都用） */
export const todayKey = () => dayKey(Date.now());
export { addDays };
