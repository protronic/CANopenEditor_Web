/*
    CANopen Editor Web
    Copyright (C) 2026

    This program is free software: you can redistribute it and/or modify
    it under the terms of the GNU General Public License as published by
    the Free Software Foundation, either version 3 of the License, or
    (at your option) any later version.
*/

import { Component, computed, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { OpenDevice, ProjectStore } from '../state/project.store';
import { MenuColorKey, MenuColors, MenuNode } from '../xdd/menu';

/** One color role of a menu, as the window shows it. */
interface ColorField {
  key: MenuColorKey;
  label: string;
  title: string;
  /** Category of the window the role belongs to. */
  group: 'menu' | 'entry' | 'submenu' | 'lines';
  /** Line within the category: a role of a not selected or of a selected element. */
  row: 'single' | 'normal' | 'selected';
  /** Color the picker starts from while the role is not set: the palette of the preview window. */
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
  { key: 'background', label: 'Background', group: 'menu', row: 'single', preset: '#f6f2e9',
    title: 'Background the entries of this menu appear on' },
  { key: 'itemText', label: 'Text', group: 'entry', row: 'normal', preset: '#1c2422',
    title: 'Text of a linked entry that is not selected' },
  { key: 'itemBackground', label: 'Background', group: 'entry', row: 'normal', preset: '#f6f2e9',
    title: 'Background of a linked entry that is not selected' },
  { key: 'itemPressed', label: 'Pressed', group: 'entry', row: 'normal', preset: '#e2dfd6',
    title: 'Background of a linked entry while it is pressed (not selected)' },
  { key: 'itemSelectedText', label: 'Text', group: 'entry', row: 'selected', preset: '#ffffff',
    title: 'Text of the selected linked entry' },
  { key: 'itemSelectedBackground', label: 'Background', group: 'entry', row: 'selected', preset: '#0f6e6b',
    title: 'Background of the selected linked entry' },
  { key: 'submenuText', label: 'Text', group: 'submenu', row: 'normal', preset: '#1c2422',
    title: 'Text of a submenu that is not selected' },
  { key: 'submenuBackground', label: 'Background', group: 'submenu', row: 'normal', preset: '#f6f2e9',
    title: 'Background of a submenu that is not selected' },
  { key: 'submenuPressed', label: 'Pressed', group: 'submenu', row: 'normal', preset: '#e2dfd6',
    title: 'Background of a submenu while it is pressed (not selected)' },
  { key: 'submenuSelectedText', label: 'Text', group: 'submenu', row: 'selected', preset: '#ffffff',
    title: 'Text of the selected submenu' },
  { key: 'submenuSelectedBackground', label: 'Background', group: 'submenu', row: 'selected', preset: '#0f6e6b',
    title: 'Background of the selected submenu' },
  { key: 'line', label: 'Between entries', group: 'lines', row: 'single', preset: '#e2dfd6',
    title: 'Lines between the single entries of this menu' },
  { key: 'stickyLine', label: 'To the submenu', group: 'lines', row: 'single', preset: '#d1cec6',
    title: 'Lines between this menu and its submenu, where a sticky menu keeps the submenu next to its entries' },
];

/** The roles of one line of a category, in the order of COLOR_FIELDS. */
function fieldsOf(group: ColorField['group'], row: ColorField['row']): ColorField[] {
  return COLOR_FIELDS.filter((field) => field.group === group && field.row === row);
}

/** The categories of the window, each with a line for the selected and one for the not selected elements. */
const COLOR_GROUPS: ColorGroup[] = [
  { key: 'menu', title: 'Menu',
    rows: [{ key: 'menu', title: '', fields: fieldsOf('menu', 'single') }] },
  { key: 'entry', title: 'Linked entry',
    rows: [{ key: 'entry', title: 'Not selected', fields: fieldsOf('entry', 'normal') },
           { key: 'entry-selected', title: 'Selected', fields: fieldsOf('entry', 'selected') }] },
  { key: 'submenu', title: 'Submenu',
    rows: [{ key: 'submenu', title: 'Not selected', fields: fieldsOf('submenu', 'normal') },
           { key: 'submenu-selected', title: 'Selected', fields: fieldsOf('submenu', 'selected') }] },
  { key: 'lines', title: 'Lines',
    rows: [{ key: 'lines', title: '', fields: fieldsOf('lines', 'single') }] },
];

/**
 * Floating window with the colors of one menu, in the manner of the preview window: it can be dragged by
 * its title bar and closed. A role that is not set follows the palette of the preview, so a menu without
 * colors looks as before.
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

  /** Position of the window in the page. */
  readonly x = signal(120);
  readonly y = signal(90);

  /** Changes whenever the user interface is touched; the menu objects are mutated in place. */
  private readonly revision = computed(() => this.store.metaOf(this.device())?.revision ?? 0);

  /** The colors of the menu; copied on every revision, so the window follows changes made here. */
  readonly colors = computed<MenuColors>(() => {
    this.revision();
    return { ...this.node().colors };
  });

  /** The categories of the window with their lines of color roles. */
  readonly colorGroups = COLOR_GROUPS;

  /** Sets one color role of the menu; roles that are not set follow the palette of the preview. */
  setColor(key: MenuColorKey, value: string): void {
    if (!value) {
      return;
    }
    this.node().colors[key] = value.toLowerCase();
    this.touch();
  }

  /** Clears one color role: the role takes the color of the preview palette again. */
  resetColor(key: MenuColorKey): void {
    delete this.node().colors[key];
    this.touch();
  }

  /** Drags the window by its title bar. */
  startMove(event: PointerEvent): void {
    if ((event.target as HTMLElement).closest('button, input')) {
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

  private touch(): void {
    // the menu lives in the user interface (meta project), and it is that file that changed; the device
    // passed in may be the object dictionary the user interface is linked to
    const meta = this.store.metaOf(this.device());
    this.store.touch(meta ? meta.id : this.device().id);
  }
}
