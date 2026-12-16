/*
    CANopen Editor Web
    Copyright (C) 2026

    This program is free software: you can redistribute it and/or modify
    it under the terms of the GNU General Public License as published by
    the Free Software Foundation, either version 3 of the License, or
    (at your option) any later version.
*/

import { Component, ElementRef, computed, inject, input, model, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { OpenDevice, ProjectStore } from '../state/project.store';
import { MENU_ROOT_ID, MenuDefaults, MenuNode, findMenu, menuNodes } from '../xdd/menu';
import { fallbackOf, languagesOf } from '../xdd/meta';
import { MenuPreviewPaneComponent, PreviewReveal, PreviewRow } from '../menu-preview-pane/menu-preview-pane.components';
import { PinEntry } from './pin-entry';

/** One entry of the breadcrumb in the head of the preview. */
interface PathPart {
  id: string;
  label: string;
}

/**
 * Preview of the menu structure as it appears on the display: a floating window in which the menus
 * can be operated with the mouse. The shown data is live: changes in the Menu Structure tab appear at once.
 * The menus themselves are rendered by the recursive pane component (sticky menus keep their submenus).
 */
@Component({
  selector: 'app-menu-preview',
  standalone: true,
  imports: [FormsModule, MenuPreviewPaneComponent],
  templateUrl: './menu-preview.components.html',
  styleUrl: './menu-preview.components.scss',
})
export class MenuPreviewComponent {
  /** Device whose menu structure is simulated. */
  readonly device = input.required<OpenDevice>();
  readonly closed = output<void>();
  /** Emitted for a click in the preview while Follow is on: the editor shows what was clicked. */
  readonly reveal = output<PreviewReveal>();
  /** True while clicks in the preview are passed on to the Menu Structure tab; on at start. */
  readonly follow = model(true);

  private readonly store = inject(ProjectStore);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly rootId = MENU_ROOT_ID;

  /** Id of the menu shown in the root pane. */
  readonly currentId = signal<string>(MENU_ROOT_ID);
  /** Row selected in a pane, shown in the status line. */
  readonly selectedRow = signal<PreviewRow | null>(null);
  /** True while the main menu is locked, so its head shows the closed lock. */
  readonly locked = signal(true);
  /** The entry of the PIN that opens the lock; it replaces the menu while the pad is shown. */
  readonly pin = new PinEntry();
  /** The digits of the keypad, in the order the pad shows them. */
  readonly pinDigits = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];
  /**
   * Font size of the pad of the PIN. Its keys fill the display in fractions — four rows the height, three
   * columns the share of the width — so this only decides how large the digits, the field and the title
   * around them are: about eleven em of keys fit the pad, and the window spends the rest on the title bar,
   * the head with the path and the status line. The estimate keeps the keys in proportion at any size of
   * the window; a wrong guess only makes the digits a little smaller or larger, it never pushes them out.
   */
  readonly pinFontSize = computed(() => {
    const height = this.height() - 124 - this.fontSize() * 1.3;
    const width = this.width() * 0.4;
    return Math.max(6, Math.floor(Math.min(height / 11.2, width / 11)));
  });
  /** Position of the floating window; held by the tab, so it keeps its place while it is closed. */
  readonly x = model(0);
  readonly y = model(0);
  /** Emitted when the user drags the window; from then on it keeps the place it was put at. */
  readonly moved = output<void>();
  /** Size of the preview window in pixels; set from the Menu Structure tab. */
  readonly width = model(800);
  readonly height = model(480);
  /** Base font size of the display area in pixels; the texts scale with it. */
  readonly fontSize = model(16);
  /** Shown language; set by the language switch of the Menu Structure tab. */
  readonly language = input('');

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

  /** Colors every menu falls back to, with the head of the preview; empty while none is set. */
  readonly defaults = computed<MenuDefaults>(() => {
    this.revision();
    return this.meta()?.document.menuDefaults ?? {};
  });

  /** The menu shown in the root pane; falls back to the main menu if it was deleted meanwhile. */
  readonly currentNode = computed<MenuNode | null>(() => {
    this.revision();
    const tree = this.tree();
    if (!tree) {
      return null;
    }
    return findMenu(tree, this.currentId()) ?? tree.root;
  });

  /** Breadcrumb of the shown menu, one entry per menu, e.g. "Mainmenu ▸ Menu 1 ▸ Menu 1.2". */
  readonly pathParts = computed<PathPart[]>(() => {
    this.revision();
    const tree = this.tree();
    const node = this.currentNode();
    if (!tree || !node) {
      return [];
    }
    const language = this.shownLanguage();
    const fallback = this.fallback();
    const parts: PathPart[] = [];
    let current: MenuNode | null = node;
    while (current) {
      parts.unshift({ id: current.id, label: current.labels[language] || current.labels[fallback] || current.label });
      current = current.parentId == null ? null : findMenu(tree, current.parentId);
    }
    return parts;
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

  /** Back to the parent menu of the shown menu. */
  back(): void {
    const node = this.currentNode();
    if (node?.parentId != null) {
      this.currentId.set(node.parentId);
      this.selectedRow.set(null);
      this.pin.leave();
      this.onReveal({ menuId: node.parentId });
    }
  }

  /**
   * Jumps to a menu of the breadcrumb. The menu that is shown itself is no destination, but a click on it
   * still reports it to the tab, so the configuration of the shown menu can be opened from there. The entry
   * of the PIN hangs below the shown menu, so a click on any menu of the path leaves it.
   */
  jump(id: string): void {
    if (id !== this.currentNode()?.id) {
      this.currentId.set(id);
      this.selectedRow.set(null);
    }
    this.pin.leave();
    this.onReveal({ menuId: id });
  }

  /**
   * Presses the lock in the head of the main menu: locked, it asks for the PIN, and a second press leaves
   * the pad again; unlocked, it locks without asking — the PIN only opens the lock.
   */
  toggleLock(): void {
    if (this.pin.open()) {
      this.pin.leave();
      return;
    }
    if (!this.locked()) {
      this.locked.set(true);
      return;
    }
    this.selectedRow.set(null);
    this.pin.begin();
  }

  /** Adds a digit to the entry. */
  pressPin(digit: string): void {
    this.pin.press(digit);
  }

  /** Removes the last digit of the entry. */
  backspacePin(): void {
    this.pin.backspace();
  }

  /** Takes the entry over: the right PIN unlocks, a wrong one is asked for again. */
  submitPin(): void {
    if (this.pin.submit()) {
      this.locked.set(false);
    }
  }

  /** Leaves the pad without unlocking. */
  cancelPin(): void {
    this.pin.leave();
  }

  /** Passes a click on to the Menu Structure tab, as long as the user wants it to follow. */
  onReveal(target: PreviewReveal): void {
    if (this.follow()) {
      this.reveal.emit(target);
    }
  }

  /** Drags the window by its title bar. */
  startMove(event: PointerEvent): void {
    if ((event.target as HTMLElement).closest('button, select, input, .pv-follow')) {
      return;
    }
    event.preventDefault();
    const startX = event.clientX - this.x();
    const startY = event.clientY - this.y();
    let reported = false;
    const move = (e: PointerEvent) => {
      this.x.set(Math.max(0, e.clientX - startX));
      this.y.set(Math.max(0, e.clientY - startY));
      if (!reported) {
        reported = true;
        this.moved.emit();
      }
    };
    const up = () => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
    };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
  }
}
