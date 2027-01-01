// 網頁示範：window.RhythmDemo.mount(元素, { tab })，用示範資料畫出五個分頁。
import { RhythmPanel, type Tab } from "./charts.ts";
import { dayKey } from "./model.ts";
import { sampleDays } from "./sample.ts";

export function mount(el: HTMLElement, opts: { tab?: Tab; dark?: boolean; onTab?: (t: Tab) => void } = {}) {
  const today = dayKey(Date.now());
  const { days, tasks } = sampleDays(today);
  const p = new RhythmPanel(el, { days, tasks, today, estimated: false }, {
    goal: 1000, onTab: opts.onTab,
    onWrite: () => {
      const t = el.ownerDocument.createElement("div"); t.className = "nr-toast"; t.textContent = "在 Obsidian 裡，這顆按鈕會打開你最近的筆記。";
      p.root.appendChild(t); setTimeout(() => t.remove(), 2600);
    },
  });
  if (opts.dark) p.root.classList.add("nr-dark");
  if (opts.tab) p.show(opts.tab);
  return {
    show: (t: Tab) => p.show(t),
    setDark: (on: boolean) => p.root.classList.toggle("nr-dark", on),
    destroy: () => p.destroy(),
  };
}
(window as unknown as { RhythmDemo: unknown }).RhythmDemo = { mount };
