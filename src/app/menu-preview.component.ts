/*
    CANopen Editor Web
    Copyright (C) 2026

    This program is free software: you can redistribute it and/or modify
    it under the terms of the GNU General Public License as published by
    the Free Software Foundation, either version 3 of the License, or
    (at your option) any later version.
*/

import { Component, ElementRef, computed, inject, input, model, output, signal } from '@angular/core';
import { OpenDevice, ProjectStore } from './state/project.store';
import { MENU_ROOT_ID, MenuNode, findMenu, menuNodes } from './xdd/menu';
import { fallbackOf, languagesOf } from './xdd/meta';
import { MenuPreviewPaneComponent, PreviewRow } from './menu-preview-pane.component';

/**
 * Preview of the menu structure as it appears on the display: a floating window in which the menus
 * can be operated with the mouse. The shown data is live: changes in the Menu Structure tab appear at once.
 * The menus themselves are rendered by the recursive pane component (sticky menus keep their submenus).
 */
@Component({
  selector: 'app-menu-preview',
  standalone: true,
  imports: [MenuPreviewPaneComponent],
  template: `
    <div class="pv-window" [class.light]="!dark()" [style.left.px]="x()" [style.top.px]="y()"
         [style.width.px]="width()" [style.height.px]="height()">
      <div class="pv-titlebar" (pointerdown)="startMove($event)">
        <span class="pv-title">Display preview</span>
        <button type="button" class="pv-theme" (click)="dark.set(!dark())"
                [title]="dark() ? 'Switch to the light layout' : 'Switch to the dark layout'">{{ dark() ? 'Light' : 'Dark' }}</button>
        <button type="button" class="pv-close" (click)="closed.emit()" title="Close the preview" aria-label="Close preview">×</button>
      </div>
      <div class="pv-screen" [style.font-size.px]="fontSize()">
        <div class="pv-head">
          <button type="button" class="pv-back" (click)="back()" [disabled]="currentId() === rootId" title="Back to the parent menu">◂</button>
          <span class="pv-path">{{ path() }}</span>
        </div>
        @if (currentNode(); as node) {
          <app-menu-preview-pane [node]="node" [device]="device()" [language]="shownLanguage()"
                                 (shownChange)="currentId.set($event)" (selectedItem)="selectedRow.set($event)" />
        }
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
    .pv-title { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 0.8rem; font-weight: 600; }
    .pv-theme { flex: none; padding: 0.1rem 0.45rem; border: 1px solid var(--line); border-radius: 4px; background: transparent;
      font-size: 0.72rem; color: var(--muted); cursor: pointer; }
    .pv-theme:hover { color: var(--teal); border-color: var(--teal); }
    .pv-close { flex: none; width: 1.5rem; height: 1.5rem; padding: 0; border: 0; border-radius: 4px; background: transparent;
      font-size: 1rem; line-height: 1; color: var(--muted); cursor: pointer; }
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
    .pv-status { margin: 0 0.45rem 0.35rem; padding: 0.25rem 0.2rem 0; border-top: 1px solid var(--line); font-size: 0.72rem;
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

  /** Id of the menu shown in the root pane. */
  readonly currentId = signal<string>(MENU_ROOT_ID);
  /** Row selected in a pane, shown in the status line. */
  readonly selectedRow = signal<PreviewRow | null>(null);
  /** Position of the floating window. */
  readonly x = signal(80);
  readonly y = signal(60);
  /** Size of the preview window in pixels; set from the Menu Structure tab. */
  readonly width = model(800);
  readonly height = model(480);
  /** Base font size of the display area in pixels; the texts scale with it. */
  readonly fontSize = model(16);
  /** Shown language; set by the language switch of the Menu Structure tab. */
  readonly language = input('');
  /** True for the dark display layout (default), false for the light one. */
  readonly dark = signal(true);

  private readonly meta = computed(() => this.store.metaOf(this.device()));

  private readonly languages = computed(() => {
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

  /**
   * Changes whenever the user interface is touched. The menu objects are mutated in place, so the
   * computeds below read this to re-evaluate even when the tree reference stays the same.
   */
  private readonly revision = computed(() => this.meta()?.revision ?? 0);

  private readonly tree = computed(() => this.meta()?.document.menu ?? null);

  /** The menu shown in the root pane; falls back to the main menu if it was deleted meanwhile. */
  readonly currentNode = computed<MenuNode | null>(() => {
    this.revision();
    const tree = this.tree();
    if (!tree) {
      return null;
    }
    return findMenu(tree, this.currentId()) ?? tree.root;
  });

  /** Breadcrumb of the shown menu, e.g. "Mainmenu ▸ Menu 1 ▸ Menu 1.2". */
  readonly path = computed(() => {
    this.revision();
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

  /** Status line: what the selected row is. */
  readonly status = computed(() => {
    const row = this.selectedRow();
    if (!row) {
      return '';
    }
    if (row.kind === 'menu' && row.node) {
      const count = menuNodes({ root: row.node, maxDepth: 0 }).length - 1;
      return `${row.name} — submenu with ${count} entr${count === 1 ? 'y' : 'ies'}`;
    }
    return row.dangling ? `${row.addressText} — no entry in the user interface (any more)` : `${row.addressText} — ${row.name}`;
  });

  back(): void {
    const node = this.currentNode();
    if (node?.parentId != null) {
      this.currentId.set(node.parentId);
      this.selectedRow.set(null);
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
