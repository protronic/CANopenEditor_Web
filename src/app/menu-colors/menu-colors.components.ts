/*
    CANopen Editor Web
    Copyright (C) 2026

    This program is free software: you can redistribute it and/or modify
    it under the terms of the GNU General Public License as published by
    the Free Software Foundation, either version 3 of the License, or
    (at your option) any later version.
*/

import { Component, computed, inject, input, model, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { OpenDevice, ProjectStore } from '../state/project.store';
import { MENU_PALETTE, MenuColors, MenuDefaultKey, MenuDefaults, MenuNode } from '../xdd/menu';

/** One color role, as the window shows it. */
interface ColorField {
  key: MenuDefaultKey;
  label: string;
  title: string;
  /** Category of the window the role belongs to. */
  group: 'menu' | 'entry' | 'submenu' | 'lines' | 'header';
  /** Line within the category: a role of a not selected or of a selected element. */
  row: 'single' | 'normal' | 'selected';
  /** Color the picker starts from while the role is not set: MENU_PALETTE, the palette of the preview. */
  preset: string;
}

/** The color roles of one line of a category. */
interface ColorRow {
  key: string;
  /** Label of the line; empty where the category has only one line. */
  title: string;
  fields: ColorField[];
}

/** One category of the window with the lines it is made of. */
interface ColorGroup {
  key: string;
  title: string;
  rows: ColorRow[];
}

/** The color roles of a menu with the labels of the window. */
const COLOR_FIELDS: ColorField[] = [
  { key: 'background', label: 'Background', group: 'menu', row: 'single', preset: MENU_PALETTE.background,
    title: 'Background the entries of this menu appear on' },
  { key: 'itemText', label: 'Text', group: 'entry', row: 'normal', preset: MENU_PALETTE.itemText,
    title: 'Text of a linked entry that is not selected' },
  { key: 'itemBackground', label: 'Background', group: 'entry', row: 'normal', preset: MENU_PALETTE.itemBackground,
    title: 'Background of a linked entry that is not selected' },
  { key: 'itemPressed', label: 'Pressed', group: 'entry', row: 'normal', preset: MENU_PALETTE.itemPressed,
    title: 'Background of a linked entry while it is pressed (not selected)' },
  { key: 'itemSelectedText', label: 'Text', group: 'entry', row: 'selected', preset: MENU_PALETTE.itemSelectedText,
    title: 'Text of the selected linked entry' },
  { key: 'itemSelectedBackground', label: 'Background', group: 'entry', row: 'selected', preset: MENU_PALETTE.itemSelectedBackground,
    title: 'Background of the selected linked entry' },
  { key: 'submenuText', label: 'Text', group: 'submenu', row: 'normal', preset: MENU_PALETTE.submenuText,
    title: 'Text of a submenu that is not selected' },
  { key: 'submenuBackground', label: 'Background', group: 'submenu', row: 'normal', preset: MENU_PALETTE.submenuBackground,
    title: 'Background of a submenu that is not selected' },
  { key: 'submenuPressed', label: 'Pressed', group: 'submenu', row: 'normal', preset: MENU_PALETTE.submenuPressed,
    title: 'Background of a submenu while it is pressed (not selected)' },
  { key: 'submenuSelectedText', label: 'Text', group: 'submenu', row: 'selected', preset: MENU_PALETTE.submenuSelectedText,
    title: 'Text of the selected submenu' },
  { key: 'submenuSelectedBackground', label: 'Background', group: 'submenu', row: 'selected', preset: MENU_PALETTE.submenuSelectedBackground,
    title: 'Background of the selected submenu' },
  { key: 'line', label: 'Between entries', group: 'lines', row: 'single', preset: MENU_PALETTE.line,
    title: 'Lines between the single entries of this menu' },
  { key: 'stickyLine', label: 'To the submenu', group: 'lines', row: 'single', preset: MENU_PALETTE.stickyLine,
    title: 'Lines between this menu and its submenu, where a sticky menu keeps the submenu next to its entries' },
];

/** The roles of the head of the preview; only the defaults know them, a single menu has no head. */
const HEADER_FIELDS: ColorField[] = [
  { key: 'headerText', label: 'Text', group: 'header', row: 'single', preset: MENU_PALETTE.headerText,
    title: 'Text of the head: the back arrow and the path' },
  { key: 'headerBackground', label: 'Background', group: 'header', row: 'single', preset: MENU_PALETTE.headerBackground,
    title: 'Background of the head: the back arrow and the path' },
];

/** The roles of one line of a category, in the order of the fields above. */
function fieldsOf(group: ColorField['group'], row: ColorField['row']): ColorField[] {
  return [...COLOR_FIELDS, ...HEADER_FIELDS].filter((field) => field.group === group && field.row === row);
}

/** The categories of the window, each with a line for the selected and one for the not selected elements. */
const COLOR_GROUPS: ColorGroup[] = [
  { key: 'menu', title: 'Menu',
    rows: [{ key: 'menu', title: '', fields: fieldsOf('menu', 'single') }] },
  { key: 'submenu', title: 'Submenu',
    rows: [{ key: 'submenu', title: 'Not selected', fields: fieldsOf('submenu', 'normal') },
           { key: 'submenu-selected', title: 'Selected', fields: fieldsOf('submenu', 'selected') }] },
  { key: 'entry', title: 'Linked entry',
    rows: [{ key: 'entry', title: 'Not selected', fields: fieldsOf('entry', 'normal') },
           { key: 'entry-selected', title: 'Selected', fields: fieldsOf('entry', 'selected') }] },
  { key: 'lines', title: 'Lines',
    rows: [{ key: 'lines', title: '', fields: fieldsOf('lines', 'single') }] },
];

/** The categories of the defaults: the head of the preview first, then the same as a menu. */
const DEFAULT_GROUPS: ColorGroup[] = [
  { key: 'header', title: 'Header',
    rows: [{ key: 'header', title: '', fields: fieldsOf('header', 'single') }] },
  ...COLOR_GROUPS,
];

/**
 * Floating window with the colors of the menu structure, in the manner of the preview window: it can be
 * dragged by its title bar and closed. The tab Menu holds the colors of the selected menu, the tab
 * Defaults the colors every menu falls back to, plus the head of the preview. A role that is not set
 * follows the defaults, then the palette of the preview, so a menu without colors looks as before.
 */
@Component({
  selector: 'app-menu-colors',
  standalone: true,
  imports: [FormsModule],
  templateUrl: './menu-colors.components.html',
  styleUrl: './menu-colors.components.scss',
})
export class MenuColorsComponent {
  /** Menu whose colors are edited. */
  readonly node = input.required<MenuNode>();
  /** Device the menu belongs to; its revision tells when the colors changed. */
  readonly device = input.required<OpenDevice>();
  readonly closed = output<void>();

  private readonly store = inject(ProjectStore);

  /** Position of the window; held by the tab, so it keeps its place while it is closed. */
  readonly x = model(0);
  readonly y = model(0);
  /** Emitted when the user drags the window; from then on it keeps the place it was put at. */
  readonly moved = output<void>();

  /** Tab that is shown: the colors of the menu, or the defaults of the user interface. */
  readonly tab = signal<'menu' | 'defaults'>('menu');

  /** Changes whenever the user interface is touched; the menu objects are mutated in place. */
  private readonly revision = computed(() => this.store.metaOf(this.device())?.revision ?? 0);

  /** Colors of the selected menu; copied on every revision, so the window follows changes made here. */
  private readonly menuColors = computed<MenuColors>(() => {
    this.revision();
    return { ...this.node().colors };
  });

  /** Colors every menu falls back to; empty while the user interface has none. */
  readonly defaults = computed<MenuDefaults>(() => {
    this.revision();
    return { ...(this.store.metaOf(this.device())?.document.menuDefaults ?? {}) };
  });

  /** Categories of the shown tab. */
  readonly colorGroups = computed<ColorGroup[]>(() => (this.tab() === 'defaults' ? DEFAULT_GROUPS : COLOR_GROUPS));

  /** Colors of the shown tab as they are stored: the menu's own ones, or the defaults. */
  readonly own = computed<Record<string, string | undefined>>(() => (this.tab() === 'defaults'
    ? this.defaults() as Record<string, string | undefined>
    : this.menuColors() as Record<string, string | undefined>));

  /** What the window shows next to the title. */
  readonly subject = computed(() => (this.tab() === 'defaults' ? 'Defaults of all menus' : this.node().label));

  /** Hint below the roles, depending on the tab. */
  readonly hint = computed(() => (this.tab() === 'defaults'
    ? 'A role that is not set keeps the palette of the preview window.'
    : 'A role that is not set shows the default of the Defaults tab, then the palette of the preview window.'));

  /**
   * The color of one role as the picker shows it: the one set here, else the default of the Defaults tab.
   * A menu therefore starts from the defaults and only writes a value of its own when it is changed.
   */
  value(key: MenuDefaultKey): string | undefined {
    return this.own()[key] ?? (this.tab() === 'menu' ? this.defaults()[key] : undefined);
  }

  /** Sets one role of the shown tab. */
  setColor(key: MenuDefaultKey, value: string): void {
    if (!value) {
      return;
    }
    const colors = this.editable();
    if (colors) {
      colors[key] = value.toLowerCase();
      this.touch();
    }
  }

  /** Clears one role of the shown tab: it follows the next level again. */
  resetColor(key: MenuDefaultKey): void {
    const colors = this.editable();
    if (colors) {
      delete colors[key];
      this.touch();
    }
  }

  /** Drags the window by its title bar. */
  startMove(event: PointerEvent): void {
    if ((event.target as HTMLElement).closest('button, input')) {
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

  /** The colors of the shown tab as they are written: the menu itself, or the defaults of the file. */
  private editable(): Record<string, string | undefined> | null {
    if (this.tab() === 'menu') {
      return this.node().colors as Record<string, string | undefined>;
    }
    const metaDocument = this.store.metaOf(this.device())?.document;
    if (!metaDocument) {
      return null;
    }
    return (metaDocument.menuDefaults ??= {}) as Record<string, string | undefined>;
  }

  private touch(): void {
    // the menu lives in the user interface (meta project), and it is that file that changed; the device
    // passed in may be the object dictionary the user interface is linked to
    const meta = this.store.metaOf(this.device());
    this.store.touch(meta ? meta.id : this.device().id);
  }
}
