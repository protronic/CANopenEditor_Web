/*
    CANopen Editor Web
    Copyright (C) 2026

    This program is free software: you can redistribute it and/or modify
    it under the terms of the GNU General Public License as published by
    the Free Software Foundation, either version 3 of the License, or
    (at your option) any later version.
*/

import { Component, ElementRef, computed, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { OpenDevice, ProjectStore } from './state/project.store';
import { MENU_ROOT_ID, MenuNode, findMenu, menuNodes } from './xdd/menu';
import { MetaAddress, displayText, entryAt, fallbackOf, formatMetaAddress, languagesOf } from './xdd/meta';

/** One row of the simulated display: a submenu to enter or a linked object to select. */
interface PreviewRow {
  kind: 'menu' | 'item';
  node?: MenuNode;
  address?: MetaAddress;
  addressText: string;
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
  imports: [FormsModule],
  template: `
    <div class="pv-window" [class.light]="!dark()" [style.left.px]="x()" [style.top.px]="y()">
      <div class="pv-titlebar" (pointerdown)="startMove($event)">
        <span class="pv-title">Display preview</span>
        <label class="pv-lang" title="Shown language">
          <select [ngModel]="shownLanguage()" (ngModelChange)="language.set($event)">
            @for (l of languages(); track l) { <option [value]="l">{{ l }}</option> }
          </select>
        </label>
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
                <span class="pv-label">{{ row.text || row.name || row.addressText }}</span><small class="pv-addr">{{ row.addressText }}</small>
              }
            </button>
          } @empty {
            <div class="pv-empty">Empty menu</div>
          }
        </div>
        <div class="pv-status">{{ status() }}</div>
      </div>
    </div>
  `,
  styles: [`
    .pv-window { position: fixed; z-index: 40; width: 24rem; aspect-ratio: 16 / 9; display: flex; flex-direction: column;
      border: 1px solid var(--line); border-radius: 8px;
      background: var(--panel); box-shadow: 0 12px 32px rgb(28 36 34 / 28%); overflow: hidden; user-select: none; -webkit-user-select: none; }
    .pv-titlebar { display: flex; align-items: center; gap: 0.4rem; padding: 0.3rem 0.5rem; background: #efe9de;
      border-bottom: 1px solid var(--line); cursor: move; touch-action: none; }
    .pv-title { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 0.8rem; font-weight: 600; }
    .pv-lang select { width: auto; font-size: 0.75rem; padding: 0.1rem 0.25rem; }
    .pv-theme { flex: none; padding: 0.1rem 0.45rem; border: 1px solid var(--line); border-radius: 4px; background: transparent;
      font-size: 0.72rem; color: var(--muted); cursor: pointer; }
    .pv-theme:hover { color: var(--teal); border-color: var(--teal); }
    .pv-close { flex: none; width: 1.5rem; height: 1.5rem; padding: 0; border: 0; border-radius: 4px; background: transparent;
      font-size: 1rem; line-height: 1; color: var(--muted); cursor: pointer; }
    .pv-close:hover { background: rgb(141 47 47 / 12%); color: var(--danger); }
    .pv-screen { --pv-bg: #20302c; --pv-ink: #e8f2ec; --pv-line: rgb(232 242 236 / 18%); --pv-row-line: rgb(232 242 236 / 8%);
      --pv-hover: rgb(232 242 236 / 10%); --pv-status: #a8c4b4;
      flex: 1; min-height: 0; display: flex; flex-direction: column; background: var(--pv-bg); color: var(--pv-ink); }
    .pv-window.light .pv-screen { --pv-bg: #f6f2e9; --pv-ink: #1c2422; --pv-line: rgb(28 36 34 / 15%); --pv-row-line: rgb(28 36 34 / 8%);
      --pv-hover: rgb(28 36 34 / 8%); --pv-status: #5d675f; }
    .pv-head { display: flex; align-items: center; gap: 0.3rem; padding: 0.35rem 0.5rem; border-bottom: 1px solid var(--pv-line); }
    .pv-back { flex: none; width: 1.6rem; height: 1.4rem; padding: 0; border: 1px solid var(--pv-line); border-radius: 4px;
      background: transparent; color: inherit; cursor: pointer; }
    .pv-back:disabled { opacity: 0.35; cursor: default; }
    .pv-path { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 0.82rem; font-weight: 600; }
    .pv-list { flex: 1; min-height: 0; overflow: auto; display: flex; flex-direction: column; }
    .pv-row { display: flex; align-items: baseline; gap: 0.4rem; width: 100%; padding: 0.3rem 0.6rem; border: 0;
      background: transparent; color: inherit; font-size: 0.85rem; text-align: left; cursor: pointer; border-bottom: 1px solid var(--pv-row-line); }
    .pv-row:hover { background: var(--pv-hover); }
    .pv-row.pv-selected { background: var(--teal); color: #fff; }
    .pv-row.pv-dangling .pv-label { font-style: italic; opacity: 0.6; }
    .pv-label { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .pv-enter { flex: none; opacity: 0.7; }
    .pv-addr { flex: none; font-family: var(--mono); font-size: 0.68rem; opacity: 0.65; }
    .pv-empty { padding: 0.8rem 0.6rem; font-size: 0.8rem; font-style: italic; opacity: 0.6; }
    .pv-status { padding: 0.3rem 0.6rem; border-top: 1px solid var(--pv-line); font-size: 0.72rem;
      font-family: var(--mono); color: var(--pv-status); min-height: 1.4rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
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
  readonly language = signal('');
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
        text: entry ? displayText(entry, 'label', language, fallback) : '',
        name: entry?.name ?? '',
        dangling: !entry,
      });
    }
    return rows;
  });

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
    if ((event.target as HTMLElement).closest('button, select')) {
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
