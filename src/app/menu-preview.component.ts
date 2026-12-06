/*
    CANopen Editor Web
    Copyright (C) 2026

    This program is free software: you can redistribute it and/or modify
    it under the terms of the GNU General Public License as published by
    the Free Software Foundation, either version 3 of the License, or
    (at your option) any later version.
*/

import { Component, ElementRef, computed, inject, input, model, output, signal } from '@angular/core';
import { DeviceDocument, OdEntry } from './model/device';
import { OpenDevice, ProjectStore } from './state/project.store';
import { MENU_ROOT_ID, MenuNode, findMenu, menuNodes } from './xdd/menu';
import {
  MetaAddress,
  displayText,
  entryAt,
  fallbackOf,
  formatMetaAddress,
  isValidMultiplier,
  languagesOf,
  usedBy,
  valueTexts,
} from './xdd/meta';

/** One row of the simulated display: a submenu to enter or a linked object to select. */
interface PreviewRow {
  kind: 'menu' | 'item';
  node?: MenuNode;
  address?: MetaAddress;
  addressText: string;
  /** Value of the object as a display would show it. */
  value: string;
  text: string;
  name: string;
  dangling: boolean;
}

/**
 * Preview of the menu structure as it appears on the display: a floating window in which the menus
 * can be operated with the mouse. Click a submenu to enter it, ".." goes back, click an object to
 * select it. The shown data is live: changes in the Menu Structure tab appear at once.
 */
@Component({
  selector: 'app-menu-preview',
  standalone: true,
  imports: [],
  template: `
    <div class="pv-window" [class.light]="!dark()" [style.left.px]="x()" [style.top.px]="y()"
         [style.width.px]="width()" [style.height.px]="height()" [style.font-size.px]="fontSize()">
      <div class="pv-titlebar" (pointerdown)="startMove($event)">
        <span class="pv-title">Display preview</span>
        <button type="button" class="pv-theme" (click)="dark.set(!dark())"
                [title]="dark() ? 'Switch to the light layout' : 'Switch to the dark layout'">{{ dark() ? 'Light' : 'Dark' }}</button>
        <button type="button" class="pv-close" (click)="closed.emit()" title="Close the preview" aria-label="Close preview">×</button>
      </div>
      <div class="pv-screen">
        <div class="pv-head">
          <button type="button" class="pv-back" (click)="back()" [disabled]="currentId() === rootId" title="Back to the parent menu">◂</button>
          <span class="pv-path">{{ path() }}</span>
        </div>
        <div class="pv-list">
          @for (row of rows(); track $index; let i = $index) {
            <button type="button" class="pv-row" [class.pv-selected]="selected() === i" [class.pv-dangling]="row.dangling"
                    (click)="clickRow(i)" (dblclick)="enterRow(i)">
              @if (row.kind === 'menu') {
                <span class="pv-label">{{ row.text }}</span><span class="pv-enter">▸</span>
              } @else {
                <span class="pv-label">{{ row.text || row.name || row.addressText }}</span><small class="pv-value">{{ row.value }}</small>
              }
            </button>
          } @empty {
            <div class="pv-empty">Empty menu</div>
          }
        </div>
      </div>
      <div class="pv-status">{{ status() }}</div>
    </div>
  `,
  styles: [`
    .pv-window { position: fixed; z-index: 40; display: flex; flex-direction: column;
      border: 1px solid var(--line); border-radius: 8px;
      background: var(--panel); box-shadow: 0 12px 32px rgb(28 36 34 / 28%); overflow: hidden; user-select: none; -webkit-user-select: none; }
    .pv-titlebar { display: flex; align-items: center; flex-wrap: wrap; gap: 0.3rem 0.4rem; padding: 0.3rem 0.5rem; background: #efe9de;
      border-bottom: 1px solid var(--line); cursor: move; touch-action: none; }
    .pv-title { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 0.8em; font-weight: 600; }
    .pv-theme { flex: none; padding: 0.1rem 0.45rem; border: 1px solid var(--line); border-radius: 4px; background: transparent;
      font-size: 0.72em; color: var(--muted); cursor: pointer; }
    .pv-theme:hover { color: var(--teal); border-color: var(--teal); }
    .pv-close { flex: none; width: 1.5rem; height: 1.5rem; padding: 0; border: 0; border-radius: 4px; background: transparent;
      font-size: 1em; line-height: 1; color: var(--muted); cursor: pointer; }
    .pv-close:hover { background: rgb(141 47 47 / 12%); color: var(--danger); }
    .pv-screen { --pv-bg: #20302c; --pv-ink: #e8f2ec; --pv-line: rgb(232 242 236 / 18%); --pv-row-line: rgb(232 242 236 / 8%);
      --pv-hover: rgb(232 242 236 / 10%); --pv-frame: #101a17;
      flex: 1; min-height: 0; margin: 0.45rem; display: flex; flex-direction: column;
      background: var(--pv-bg); color: var(--pv-ink); border: 2px solid var(--pv-frame); border-radius: 6px; overflow: hidden; }
    .pv-window.light .pv-screen { --pv-bg: #f6f2e9; --pv-ink: #1c2422; --pv-line: rgb(28 36 34 / 15%); --pv-row-line: rgb(28 36 34 / 8%);
      --pv-hover: rgb(28 36 34 / 8%); --pv-frame: #cfc7b6; }
    .pv-head { display: flex; align-items: center; gap: 0.3rem; padding: 0.35rem 0.5rem; border-bottom: 1px solid var(--pv-line); }
    .pv-back { flex: none; width: 1.6rem; height: 1.4rem; padding: 0; border: 1px solid var(--pv-line); border-radius: 4px;
      background: transparent; color: inherit; cursor: pointer; }
    .pv-back:disabled { opacity: 0.35; cursor: default; }
    .pv-path { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 0.82em; font-weight: 600; }
    .pv-list { flex: 1; min-height: 0; overflow: auto; display: flex; flex-direction: column; }
    .pv-row { display: flex; align-items: baseline; gap: 0.4rem; width: 100%; padding: 0.3rem 0.6rem; border: 0;
      background: transparent; color: inherit; font-size: 0.85em; text-align: left; cursor: pointer; border-bottom: 1px solid var(--pv-row-line); }
    .pv-row:hover { background: var(--pv-hover); }
    .pv-row.pv-selected { background: var(--teal); color: #fff; }
    .pv-row.pv-dangling .pv-label { font-style: italic; opacity: 0.6; }
    .pv-label { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .pv-enter { flex: none; opacity: 0.7; }
    .pv-value { flex: none; font-family: var(--mono); font-size: 0.68em; opacity: 0.65; }
    .pv-empty { padding: 0.8rem 0.6rem; font-size: 0.8em; font-style: italic; opacity: 0.6; }
    .pv-status { margin: 0 0.45rem 0.35rem; padding: 0.25rem 0.2rem 0; border-top: 1px solid var(--line); font-size: 0.72em;
      font-family: var(--mono); color: var(--muted);
      min-height: 1.4rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  `],
})
export class MenuPreviewComponent {
  /** Device whose menu structure is simulated. */
  readonly device = input.required<OpenDevice>();
  readonly closed = output<void>();

  private readonly store = inject(ProjectStore);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly rootId = MENU_ROOT_ID;

  /** Id of the menu shown on the simulated display. */
  readonly currentId = signal<string>(MENU_ROOT_ID);
  /** Index of the highlighted row (within the current menu), -1 for none. */
  readonly selected = signal(-1);
  /** Position of the floating window. */
  readonly x = signal(80);
  readonly y = signal(60);
  /** Size of the preview window in pixels; set from the Menu Structure tab. */
  readonly width = model(800);
  readonly height = model(480);
  /** Base font size of the preview window in pixels; the texts scale with it. */
  readonly fontSize = model(16);
  /** Shown language; set by the language switch of the Menu Structure tab. */
  readonly language = input('');
  /** True for the dark display layout (default), false for the light one. */
  readonly dark = signal(true);

  private readonly meta = computed(() => this.store.metaOf(this.device()));

  readonly languages = computed(() => {
    const meta = this.meta();
    const list = meta ? languagesOf(meta.document) : [];
    return list.length ? list : ['en'];
  });

  private readonly fallback = computed(() => {
    const meta = this.meta();
    return (meta ? fallbackOf(meta.document) : '') || this.languages()[0];
  });

  /** Language shown on the display; defaults to the fallback language of the user interface. */
  readonly shownLanguage = computed(() => {
    const list = this.languages();
    return list.includes(this.language()) ? this.language() : (list.includes(this.fallback()) ? this.fallback() : list[0]);
  });

  private readonly tree = computed(() => this.meta()?.document.menu ?? null);

  /** The shown menu; falls back to the main menu if it was deleted meanwhile. */
  private readonly currentNode = computed<MenuNode | null>(() => {
    const tree = this.tree();
    if (!tree) {
      return null;
    }
    return findMenu(tree, this.currentId()) ?? tree.root;
  });

  /** Breadcrumb of the shown menu, e.g. "Mainmenu ▸ Menu 1 ▸ Menu 1.2". */
  readonly path = computed(() => {
    const tree = this.tree();
    const node = this.currentNode();
    if (!tree || !node) {
      return '';
    }
    const language = this.shownLanguage();
    const fallback = this.fallback();
    const parts: string[] = [];
    let current: MenuNode | null = node;
    while (current) {
      parts.unshift(current.labels[language] || current.labels[fallback] || current.label);
      current = current.parentId == null ? null : findMenu(tree, current.parentId);
    }
    return parts.join(' ▸ ');
  });

  /** Rows of the shown menu: submenus first, then the linked objects, both in their defined order. */
  readonly rows = computed<PreviewRow[]>(() => {
    const meta = this.meta();
    const node = this.currentNode();
    if (!meta || !node) {
      return [];
    }
    const language = this.shownLanguage();
    const fallback = this.fallback();
    const rows: PreviewRow[] = node.children.map((child) => ({
      kind: 'menu',
      node: child,
      addressText: '',
      value: '',
      text: child.labels[language] || child.labels[fallback] || child.label,
      name: child.label,
      dangling: false,
    }));
    for (const address of node.items) {
      const key = formatMetaAddress(address);
      const entry = entryAt(meta.document, address);
      rows.push({
        kind: 'item',
        address,
        addressText: key.replace(/:00$/, ''),
        value: entry ? this.valueOf(meta.document, entry, address) : '',
        text: entry ? displayText(entry, 'label', language, fallback) : '',
        name: entry?.name ?? '',
        dangling: !entry,
      });
    }
    return rows;
  });

  /**
   * Value of a linked object as a display would show it: the text of a value list if the user interface
   * defines one, else the default value of the object dictionary entry (the meta project holds only texts),
   * scaled by the multiplier and with the unit.
   */
  private valueOf(meta: DeviceDocument, entry: OdEntry, address: MetaAddress): string {
    const language = this.shownLanguage();
    const fallback = this.fallback();
    const unit = displayText(entry, 'unit', language, fallback);
    const first = valueTexts(entry)[0];
    if (first) {
      return first.texts[language] || first.texts[fallback] || String(first.value);
    }
    const od = this.store.odOf(this.meta()!);
    const used = od ? usedBy(od.document, meta, address)[0] : undefined;
    const source = used ? (used.sub ?? used.object) : entry;
    const raw = numberOf(source.defaultValue);
    if (/^(INTEGER|UNSIGNED|REAL)/.test(source.dataType) && raw != null) {
      const valid = isValidMultiplier(source.multiplier);
      const decimals = valid ? Math.min(9, (source.multiplier.split(/e/i)[0].split('.')[1] ?? '').length) : 0;
      return (raw * (valid ? Number(source.multiplier) : 1)).toFixed(decimals) + (unit ? ' ' + unit : '');
    }
    return source.defaultValue + (unit ? ' ' + unit : '');
  }

  /** Status line: what the highlighted row is. */
  readonly status = computed(() => {
    const rows = this.rows();
    const index = this.selected();
    if (index < 0 || index >= rows.length) {
      return '';
    }
    const row = rows[index];
    if (row.kind === 'menu') {
      const count = row.node ? menuNodes({ root: row.node, maxDepth: 0 }).length - 1 : 0;
      return `${row.name} — submenu with ${count} entr${count === 1 ? 'y' : 'ies'}`;
    }
    return row.dangling ? `${row.addressText} — no entry in the user interface (any more)` : `${row.addressText} — ${row.name}`;
  });

  clickRow(index: number): void {
    const row = this.rows()[index];
    if (!row) {
      return;
    }
    if (row.kind === 'menu' && row.node) {
      this.currentId.set(row.node.id);
      this.selected.set(-1);
    } else {
      this.selected.set(this.selected() === index ? -1 : index);
    }
  }

  /** Double click enters a submenu (single click only selects an object). */
  enterRow(index: number): void {
    const row = this.rows()[index];
    if (row?.kind === 'menu' && row.node) {
      this.currentId.set(row.node.id);
      this.selected.set(-1);
    }
  }

  back(): void {
    const node = this.currentNode();
    if (node?.parentId != null) {
      this.currentId.set(node.parentId);
      this.selected.set(-1);
    }
  }

  /** Drags the window by its title bar. */
  startMove(event: PointerEvent): void {
    if ((event.target as HTMLElement).closest('button, select, input')) {
      return;
    }
    event.preventDefault();
    const startX = event.clientX - this.x();
    const startY = event.clientY - this.y();
    const move = (e: PointerEvent) => {
      this.x.set(Math.max(0, e.clientX - startX));
      this.y.set(Math.max(0, e.clientY - startY));
    };
    const up = () => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
    };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
  }
}

/** Number of a stored value text; null if it is not a number. */
function numberOf(text: string): number | null {
  if (!text) {
    return null;
  }
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}
