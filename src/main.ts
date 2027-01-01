import { App, ItemView, MarkdownView, Modal, Notice, Plugin, PluginSettingTab, Setting, TFile, normalizePath, type Editor, type WorkspaceLeaf } from "obsidian";
import { RhythmPanel, type Tab } from "./charts.ts";
import {
  bumpNote, checkedTasks, countLinks, countWords, dayKey, emptyDay, markSlot, merge, type DayRec, type DoneTask,
} from "./model.ts";

export const VIEW = "note-rhythm-view";
const SAVE_DELAY = 15000;
const MAX_TASKS = 3000;

interface Settings { goal: number; estimate: boolean; exportFolder: string }
const DEFAULTS: Settings = { goal: 500, estimate: true, exportFolder: "Note Rhythm" };
interface Store { settings: Settings; days: Record<string, DayRec>; tasks: DoneTask[]; since?: string }

/** 每則筆記上一次量到的字數、連結數、已勾選任務 */
interface Base { w: number; l: number; done: string[] }

export default class NoteRhythm extends Plugin {
  store: Store = { settings: { ...DEFAULTS }, days: {}, tasks: [] };
  private base = new Map<string, Base>();
  private burst = new Map<string, number>();
  private measureTimer = new Map<string, number>();
  private saveTimer = 0;
  private est: { at: number; days: Record<string, DayRec>; tasks: DoneTask[] } | null = null;

  get cfg() { return this.store.settings; }

  async onload() {
    const raw = (await this.loadData()) as Partial<Store> | null;
    this.store = { settings: { ...DEFAULTS, ...(raw?.settings ?? {}) }, days: raw?.days ?? {}, tasks: raw?.tasks ?? [], since: raw?.since ?? dayKey(Date.now()) };

    this.registerView(VIEW, (leaf) => new RhythmView(leaf, this));
    this.addRibbonIcon("activity", "筆記節奏", () => void this.open());
    this.addCommand({ id: "open", name: "打開筆記節奏", callback: () => void this.open() });
    for (const [tab, name] of [["review", "回顧"], ["analytics", "節奏"], ["rings", "年輪"], ["hours", "時段"]] as [Tab, string][]) {
      this.addCommand({ id: `open-${tab}`, name: `打開${name}`, callback: () => void this.open(tab) });
    }
    this.addSettingTab(new RhythmSettings(this.app, this));

    // 記錄：打字、新筆記、勾選任務。全部存在這個外掛自己的資料檔，不上傳。
    this.registerEvent(this.app.workspace.on("editor-change", (editor, info) => this.onEdit(editor, info.file)));
    this.registerEvent(this.app.workspace.on("active-leaf-change", () => this.baselineActive()));
    this.registerEvent(this.app.workspace.on("file-open", (f) => { if (f && f.extension === "md") void this.baseline(f); }));
    this.registerEvent(this.app.vault.on("rename", (f, old) => { const b = this.base.get(old); if (b) { this.base.delete(old); this.base.set(f.path, b); } }));
    this.app.workspace.onLayoutReady(() => {
      this.baselineActive();
      this.registerEvent(this.app.vault.on("create", (f) => {
        if (!(f instanceof TFile) || f.extension !== "md") return;
        const d = this.today(); d.c++; bumpNote(d, f.path); markSlot(d, Date.now()); this.requestSave();
      }));
    });
  }

  onunload() {
    window.clearTimeout(this.saveTimer);
    void this.saveData(this.store);
  }

  today(): DayRec {
    const k = dayKey(Date.now());
    return (this.store.days[k] ??= emptyDay());
  }

  requestSave() {
    if (this.saveTimer) return;
    this.saveTimer = window.setTimeout(() => { this.saveTimer = 0; void this.saveData(this.store); }, SAVE_DELAY);
  }

  private measure(text: string): Base { return { w: countWords(text), l: countLinks(text), done: checkedTasks(text) }; }

  /** 打開筆記時，先從存好的檔案量一次，當作比較的起點 */
  private baselineActive() {
    const f = this.app.workspace.getActiveViewOfType(MarkdownView)?.file;
    if (f) void this.baseline(f);
  }
  private async baseline(f: TFile) {
    if (this.base.has(f.path)) return;
    const text = await this.app.vault.cachedRead(f);
    if (!this.base.has(f.path)) this.base.set(f.path, this.measure(text));
  }

  private onEdit(editor: Editor, file: TFile | null) {
    if (!file) return;
    const now = Date.now(); const d = this.today();
    markSlot(d, now);
    if (now - (this.burst.get(file.path) ?? 0) > 30000) { d.e++; bumpNote(d, file.path); }
    this.burst.set(file.path, now);
    window.clearTimeout(this.measureTimer.get(file.path));
    if (!this.base.has(file.path)) void this.baseline(file);
    this.measureTimer.set(file.path, window.setTimeout(() => this.diff(file.path, editor.getValue()), 1200));
    this.requestSave();
  }

  /** 和上一次量到的比，多出來的字、連結、新勾選的任務記到今天 */
  private diff(path: string, text: string) {
    const now = this.measure(text); const was = this.base.get(path);
    this.base.set(path, now);
    if (!was) return;
    const d = this.today();
    const dw = now.w - was.w; if (dw > 0) d.w += Math.min(dw, 5000);
    const dl = now.l - was.l; if (dl > 0) d.l += dl;
    const left = [...was.done];
    for (const t of now.done) {
      const i = left.indexOf(t);
      if (i >= 0) { left.splice(i, 1); continue; }
      d.t++;
      const at = new Date();
      this.store.tasks.push({ day: dayKey(at), time: `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`, text: t || "（沒有文字的任務）", path });
    }
    if (this.store.tasks.length > MAX_TASKS) this.store.tasks.splice(0, this.store.tasks.length - MAX_TASKS);
    this.requestSave();
  }

  /** 推估：沒有記錄的天，用筆記的建立和修改時間補上；另外讀出寫了 ✅ 日期的已完成任務 */
  async estimate(force = false): Promise<{ days: Record<string, DayRec>; tasks: DoneTask[] }> {
    if (this.est && !force && Date.now() - this.est.at < 5 * 60000) return this.est;
    const days: Record<string, DayRec> = {}; const tasks: DoneTask[] = [];
    const get = (k: string) => (days[k] ??= emptyDay());
    for (const f of this.app.vault.getMarkdownFiles()) {
      if (f.stat.ctime) { const d = get(dayKey(f.stat.ctime)); d.c++; markSlot(d, f.stat.ctime); bumpNote(d, f.path); }
      if (f.stat.mtime) { const d = get(dayKey(f.stat.mtime)); d.e++; markSlot(d, f.stat.mtime); bumpNote(d, f.path); }
    }
    const withDone = this.app.vault.getMarkdownFiles().filter((f) => this.app.metadataCache.getFileCache(f)?.listItems?.some((li) => li.task === "x" || li.task === "X")).slice(0, 1500);
    for (const f of withDone) {
      const text = await this.app.vault.cachedRead(f);
      for (const m of text.matchAll(/^\s*[-*+]\s+\[[xX]\]\s+(.*?)\s*✅\s*(\d{4}-\d{2}-\d{2})/gm)) tasks.push({ day: m[2], text: m[1].trim(), path: f.path });
    }
    this.est = { at: Date.now(), days, tasks };
    return this.est;
  }

  async data(estimated: boolean) {
    const today = dayKey(Date.now());
    const e = estimated ? await this.estimate() : { days: {}, tasks: [] as DoneTask[] };
    const days = merge(this.store.days, e.days, estimated);
    const seen = new Set(this.store.tasks.map((t) => `${t.day}|${t.path}|${t.text}`));
    const tasks = [...this.store.tasks, ...e.tasks.filter((t) => !seen.has(`${t.day}|${t.path}|${t.text}`))];
    return { days, tasks, today, estimated };
  }

  async open(tab?: Tab) {
    let leaf = this.app.workspace.getLeavesOfType(VIEW)[0];
    if (!leaf) { leaf = this.app.workspace.getLeaf(true); await leaf.setViewState({ type: VIEW, active: true }); }
    await this.app.workspace.revealLeaf(leaf);
    if (tab && leaf.view instanceof RhythmView) leaf.view.show(tab);
  }

  async clearAll() {
    this.store.days = {}; this.store.tasks = []; this.store.since = dayKey(Date.now()); this.base.clear();
    await this.saveData(this.store);
    for (const l of this.app.workspace.getLeavesOfType(VIEW)) if (l.view instanceof RhythmView) await l.view.refresh();
  }

  /** 把圖表存成 PNG：把樣式寫進 SVG，畫到畫布上，存進筆記庫 */
  async exportSvg(svg: SVGSVGElement, name: string) {
    const clone = svg.cloneNode(true) as SVGSVGElement;
    const src = [svg, ...Array.from(svg.querySelectorAll("*"))]; const dst = [clone, ...Array.from(clone.querySelectorAll("*"))];
    src.forEach((el, i) => {
      const cs = getComputedStyle(el); const to = dst[i];
      for (const p of ["fill", "stroke", "stroke-width", "stroke-dasharray", "opacity", "font-family", "font-size", "font-weight"]) to.setAttribute(p, cs.getPropertyValue(p));
    });
    const w = Number(svg.getAttribute("width")), h = Number(svg.getAttribute("height")), s = 2;
    const bg = getComputedStyle(svg.closest(".nr-card") ?? svg).backgroundColor || "#FAFAF8";
    const xml = new XMLSerializer().serializeToString(clone);
    const img = new Image();
    const url = URL.createObjectURL(new Blob([xml], { type: "image/svg+xml" }));
    try {
      await new Promise<void>((ok, bad) => { img.onload = () => ok(); img.onerror = () => bad(new Error("svg")); img.src = url; });
      const c = createEl("canvas"); c.width = (w + 48) * s; c.height = (h + 48) * s;
      const ctx = c.getContext("2d"); if (!ctx) throw new Error("canvas");
      ctx.fillStyle = bg; ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(img, 24 * s, 24 * s, w * s, h * s);
      const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, "image/png"));
      if (!blob) throw new Error("png");
      const folder = normalizePath(this.cfg.exportFolder || "Note Rhythm");
      if (!this.app.vault.getAbstractFileByPath(folder)) await this.app.vault.createFolder(folder);
      let path = normalizePath(`${folder}/${name}.png`); let n = 2;
      while (this.app.vault.getAbstractFileByPath(path)) path = normalizePath(`${folder}/${name} (${n++}).png`);
      await this.app.vault.createBinary(path, await blob.arrayBuffer());
      new Notice(`已存成圖片：${path}`);
    } catch {
      new Notice("這張圖沒辦法存成圖片");
    } finally { URL.revokeObjectURL(url); }
  }
}

class RhythmView extends ItemView {
  panel: RhythmPanel | null = null;
  private estimated: boolean;
  constructor(leaf: WorkspaceLeaf, private plugin: NoteRhythm) { super(leaf); this.estimated = plugin.cfg.estimate; }
  getViewType() { return VIEW; }
  getDisplayText() { return "筆記節奏"; }
  getIcon() { return "activity"; }

  async onOpen() {
    this.contentEl.empty();
    this.contentEl.addClass("nr-host");
    const data = await this.plugin.data(this.estimated);
    this.panel = new RhythmPanel(this.contentEl, data, {
      goal: this.plugin.cfg.goal,
      onOpen: (p) => { const f = this.app.vault.getAbstractFileByPath(p); if (f instanceof TFile) void this.app.workspace.getLeaf(false).openFile(f); else new Notice("找不到這則筆記，可能已經改名或刪掉了"); },
      onExport: (svg, name) => void this.plugin.exportSvg(svg, name),
      onSource: (est) => { this.estimated = est; void this.refresh(); },
      onRefresh: () => void this.refresh(true),
      onWrite: () => void this.openToWrite(),
    });
    this.registerEvent(this.app.workspace.on("active-leaf-change", (l) => { if (l === this.leaf) void this.refresh(); }));
  }
  /** 開始寫：打開最近用過的筆記；一則都沒有就新增一則 */
  private async openToWrite() {
    const recent = this.app.workspace.getLastOpenFiles().map((p) => this.app.vault.getAbstractFileByPath(p)).find((f): f is TFile => f instanceof TFile && f.extension === "md");
    const file = recent ?? await this.app.vault.create(normalizePath(`未命名 ${new Date().toLocaleDateString("sv")}.md`), "");
    await this.app.workspace.getLeaf(false).openFile(file);
  }
  show(t: Tab) { this.panel?.show(t); }
  async refresh(force = false) {
    if (force) await this.plugin.estimate(true);
    this.panel?.setData(await this.plugin.data(this.estimated));
  }
  async onClose() { this.panel?.destroy(); this.panel = null; }
}

class ConfirmClear extends Modal {
  constructor(app: App, private ok: () => void) { super(app); }
  onOpen() {
    this.titleEl.setText("清除所有記錄？");
    this.contentEl.createEl("p", { text: "每天的字數、編輯、活躍時段和完成的任務都會刪掉，沒辦法復原。筆記本身不受影響。" });
    new Setting(this.contentEl)
      .addButton((b) => b.setButtonText("取消").onClick(() => this.close()))
      .addButton((b) => b.setButtonText("清除").setWarning().onClick(() => { this.ok(); this.close(); }));
  }
  onClose() { this.contentEl.empty(); }
}

class RhythmSettings extends PluginSettingTab {
  constructor(app: App, private plugin: NoteRhythm) { super(app, plugin); }
  display() {
    const { containerEl: c } = this; c.empty();
    new Setting(c).setName("每天的字數目標").setDesc("看板上的進度條用這個數字。")
      .addText((t) => t.setValue(String(this.plugin.cfg.goal)).onChange(async (v) => { const n = Number(v); if (n > 0) { this.plugin.cfg.goal = Math.round(n); this.plugin.requestSave(); } }));
    new Setting(c).setName("預設含推估").setDesc("還沒有記錄的日子，用筆記的建立和修改時間大概補上。推估只算新筆記和編輯，不算字數。")
      .addToggle((t) => t.setValue(this.plugin.cfg.estimate).onChange((v) => { this.plugin.cfg.estimate = v; this.plugin.requestSave(); }));
    new Setting(c).setName("圖片存放的資料夾").setDesc("年輪「存成圖片」會存到這裡。")
      .addText((t) => t.setValue(this.plugin.cfg.exportFolder).onChange((v) => { this.plugin.cfg.exportFolder = v.trim() || "Note Rhythm"; this.plugin.requestSave(); }));
    const n = Object.keys(this.plugin.store.days).length;
    new Setting(c).setName("記錄").setDesc(`從 ${this.plugin.store.since ?? "今天"} 開始記錄，目前有 ${n} 天、${this.plugin.store.tasks.length} 項完成的任務。只存在這台裝置的外掛資料檔裡，不會上傳。`)
      .addButton((b) => b.setButtonText("清除所有記錄").setWarning().onClick(() => new ConfirmClear(this.app, () => void this.plugin.clearAll().then(() => this.display())).open()));
    c.createEl("p", { cls: "setting-item-description", text: "© 2026 page-369. 保留所有權利。" });
  }
}
