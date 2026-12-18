/*
    CANopen Editor Web
    Copyright (C) 2026

    This program is free software: you can redistribute it and/or modify
    it under the terms of the GNU General Public License as published by
    the Free Software Foundation, either version 3 of the License, or
    (at your option) any later version.
*/

import { Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { DeviceDocument, OdEntry } from '../model/device';
import { OpenDevice, ProjectStore } from '../state/project.store';
import { MenuColorKey, MenuColors, MenuDefaults, MenuMultiObject, MenuNode, MenuSdoObject, anchorFor, findMenu, isMultiObject, isSdoObject, menuChildToward, sdoLabel, sdoName } from '../xdd/menu';
import {
  MetaAddress,
  displayText,
  entryAt,
  fallbackOf,
  formatMetaAddress,
  numberOf,
  languagesOf,
  usedBy,
} from '../xdd/meta';
import { previewValue } from './preview-value';

/** One row of the simulated display: a submenu to enter or a linked object to select. */
export interface PreviewRow {
  kind: 'menu' | 'item';
  node?: MenuNode;
  address?: MetaAddress;
  /** The multi object of the row; a multi object carries no address of its own. */
  multi?: MenuMultiObject;
  /** The remote SDO object of the row; its value is not available in the web preview. */
  sdo?: MenuSdoObject;
  addressText: string;
  /** Value of the object as a display would show it. */
  value: string;
  text: string;
  name: string;
  dangling: boolean;
}

/**
 * One click in the preview: the menu the click happened in, and the linked object, multi object or SDO
 * object that was clicked. Without an address and without an object record the click opened a submenu,
 * so only the menu is of interest.
 */
export interface PreviewReveal {
  menuId: string;
  address?: MetaAddress;
  multi?: MenuMultiObject;
  sdo?: MenuSdoObject;
}

/**
 * One pane of the menu preview: the entries of a menu. Without sticky, clicking a submenu shows it in this
 * pane; with sticky, the entries stay as a bar and the selected submenu is shown in a nested pane —
 * recursively, so sticky submenus keep their own submenus as well.
 */
@Component({
  selector: 'app-menu-preview-pane',
  standalone: true,
  imports: [MenuPreviewPaneComponent],
  templateUrl: './menu-preview-pane.components.html',
  styleUrl: './menu-preview-pane.components.scss',
})
export class MenuPreviewPaneComponent {
  /** Menu this pane is rooted at. */
  readonly node = input.required<MenuNode>();
  readonly device = input.required<OpenDevice>();
  /** Shown language, passed down from the preview window. */
  readonly language = input('');
  /**
   * True once the PIN was entered in the preview window. A submenu that asks for the PIN (Require PIN to
   * display) has no entry before that: the preview does not show what is behind the lock.
   */
  readonly pinReleased = input(false);
  /**
   * Menu the panes have to descend to, set when a link opened a menu: every sticky bar of the way activates
   * the child that leads to it, so the menu appears with the sticky menus above it — as it does when the
   * user reaches it by entering the menus one by one.
   */
  readonly focusId = input<string | null>(null);
  /**
   * Emitted when a link was clicked: the menu it opens. The panes above cannot show it as their own content,
   * because the sticky menus above the target belong to the window; it starts the chain there.
   */
  readonly openMenu = output<MenuNode>();
  /**
   * Emitted when the pane navigates to another menu. Only the root pane is wired to it: it moves the whole
   * preview window. Nested panes navigate within themselves, so their sticky parent menu stays shown.
   */
  readonly shownChange = output<string>();
  /** Emitted when a row is selected (shown in the status line of the preview window). */
  readonly selectedItem = output<PreviewRow | null>();
  /** Emitted on every click: the menu it happened in and, for a linked object, its address. */
  readonly reveal = output<PreviewReveal>();

  private readonly store = inject(ProjectStore);

  /** Menu currently shown in this pane. */
  readonly shownId = signal('');
  /** Highlighted row of a non-sticky pane. */
  readonly selected = signal(-1);
  /** Submenu selected in the bar of a sticky pane. */
  readonly activeId = signal<string | null>(null);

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

  private readonly shownLanguage = computed(() => {
    const list = this.languages();
    const language = this.language();
    return list.includes(language) ? language : (list.includes(this.fallback()) ? this.fallback() : list[0]);
  });

  /** Changes whenever the user interface is touched; the menu objects are mutated in place. */
  private readonly revision = computed(() => this.meta()?.revision ?? 0);

  readonly shown = computed<MenuNode | null>(() => {
    this.revision();
    const tree = this.meta()?.document.menu;
    if (!tree) {
      return null;
    }
    return findMenu(tree, this.shownId()) ?? this.node();
  });

  constructor() {
    // follow external navigation (e.g. the back button of the preview window)
    effect(() => {
      const node = this.node();
      this.shownId.set(node.id);
      this.selected.set(-1);
      this.activeId.set(null);
    });
    // with sticky, the first submenu of the shown menu is active by default
    effect(() => {
      const node = this.shown();
      if (node?.sticky) {
        const active = this.activeId();
        const children = this.visibleChildren();
        if (!active || !children.some((child) => child.id === active)) {
          this.activeId.set(children[0]?.id ?? null);
        }
      }
    });
    // a link opened a menu: take one step toward it, so the sticky menus above it stay shown
    effect(() => {
      const focus = this.focusId();
      const shown = this.shown();
      untracked(() => this.descend(focus, shown));
    });
  }

  /**
   * One step toward the menu a link opened: the sticky bar activates the child that leads to it, any other
   * pane takes that child over as the menu it shows and carries on. Nothing happens while the pane already
   * shows the menu, or while the menu is not below it.
   */
  private descend(focus: string | null, shown: MenuNode | null): void {
    if (!focus || !shown || shown.id === focus) {
      return;
    }
    const child = this.routeChild(shown, focus);
    if (!child) {
      return;
    }
    if (shown.sticky) {
      this.activeId.set(child.id);
    } else {
      this.shownId.set(child.id);
    }
  }

  /** The submenu of the shown menu that lies on the way to the menu a link opened, if there is one. */
  private routeChild(node: MenuNode, focus: string): MenuNode | null {
    const tree = this.meta()?.document.menu;
    return tree ? menuChildToward(tree, node.id, focus) : null;
  }

  /** Rows of the shown menu: submenus first, then the linked objects, both in their defined order. */
  readonly rows = computed<PreviewRow[]>(() => {
    this.revision();
    const node = this.shown();
    return node ? this.rowsOf(node) : [];
  });

  /** The submenu selected in the bar of a sticky pane. */
  readonly activeChild = computed<MenuNode | null>(() => {
    this.revision();
    return this.visibleChildren().find((child) => child.id === this.activeId()) ?? null;
  });

  /** Normalized anchor of the shown menu. */
  readonly anchorName = computed(() => {
    this.revision();
    const node = this.shown();
    return node ? anchorFor(node.orientation, node.anchor) : 'left';
  });

  // the menu objects are mutated in place and shown() returns the same reference, so each of these
  // reads the revision itself to re-evaluate on every change
  readonly sticky = computed(() => {
    this.revision();
    return this.shown()?.sticky ?? false;
  });
  readonly alignment = computed(() => {
    this.revision();
    return this.shown()?.alignment ?? 'start';
  });
  readonly orientation = computed(() => {
    this.revision();
    return this.shown()?.orientation ?? 'vertical';
  });
  readonly hspace = computed(() => {
    this.revision();
    return this.shown()?.hspace ?? 0;
  });
  readonly vspace = computed(() => {
    this.revision();
    return this.shown()?.vspace ?? 0;
  });

  /**
   * Colors set for the shown menu; roles that are not set stay empty and follow the preview palette.
   * A copy on every change: the menu objects are mutated in place, and a computed that returned the same
   * object would not tell its dependents — the lines would keep their old color until the pane is built
   * again.
   */
  readonly colors = computed<MenuColors>(() => {
    this.revision();
    return { ...this.shown()?.colors };
  });

  /** Colors every menu falls back to; empty while the user interface has none. A copy, for the same reason. */
  private readonly defaults = computed<MenuDefaults>(() => {
    this.revision();
    return { ...this.meta()?.document.menuDefaults };
  });

  /** The color of one role: the one set for the menu, else the default of the file, else the palette. */
  private color(key: MenuColorKey): string | null {
    return this.colors()[key] ?? this.defaults()[key] ?? null;
  }

  /**
   * Text color of a row, from the colors of the shown menu; null keeps the color of the preview. A role
   * of the selected element does not fall back on the role of the not selected one: the two are set
   * separately, and a menu that sets only one of them keeps the palette for the other.
   */
  rowText(row: PreviewRow, selected: boolean): string | null {
    if (row.kind === 'menu') {
      return this.color(selected ? 'submenuSelectedText' : 'submenuText');
    }
    return this.color(selected ? 'itemSelectedText' : 'itemText');
  }

  /** Background of a row, from the colors of the shown menu; null keeps the background of the preview. */
  rowBackground(row: PreviewRow, selected: boolean): string | null {
    if (row.kind === 'menu') {
      return this.color(selected ? 'submenuSelectedBackground' : 'submenuBackground');
    }
    return this.color(selected ? 'itemSelectedBackground' : 'itemBackground');
  }

  /** Background of a row while it is pressed; only a not selected entry or submenu has one. */
  rowPressed(row: PreviewRow, selected: boolean): string | null {
    if (selected) {
      return null;
    }
    return row.kind === 'menu' ? this.color('submenuPressed') : this.color('itemPressed');
  }

  /**
   * Lines between the entries of this menu, and to a submenu it keeps next to them. Always a value: a
   * nested pane has to set the colors itself, otherwise it inherits the lines of the pane it hangs in.
   */
  readonly rowLine = computed(() => this.color('line') ?? 'var(--pv-row-line-base)');
  readonly stickyLine = computed(() => this.color('stickyLine') ?? 'var(--pv-sticky-line-base)');

  /**
   * Margin between the entry bar and the nested content of a sticky menu, on the cross axis of the
   * orientation: horizontal (hspace) when the entries are stacked (vertical), vertical (vspace) when
   * they lie in a row (horizontal).
   */
  readonly contentMarginStyle = computed<Record<string, string>>(() => {
    this.revision();
    const node = this.shown();
    if (!node?.sticky) {
      return {} as Record<string, string>;
    }
    const anchor = anchorFor(node.orientation, node.anchor);
    if (node.orientation === 'vertical') {
      return (anchor === 'right' ? { 'margin-right': `${this.hspace()}px` } : { 'margin-left': `${this.hspace()}px` }) as Record<string, string>;
    }
    return (anchor === 'bottom' ? { 'margin-bottom': `${this.vspace()}px` } : { 'margin-top': `${this.vspace()}px` }) as Record<string, string>;
  });

  /** True when the anchor of the shown menu points to the end side (bottom in horizontal, right in vertical layout). */
  readonly anchorEnd = computed(() => {
    this.revision();
    const node = this.shown();
    if (!node) {
      return false;
    }
    const anchor = anchorFor(node.orientation, node.anchor);
    return node.orientation === 'horizontal' ? anchor === 'bottom' : anchor === 'right';
  });

  /** Non-sticky pane: a submenu is shown in this pane, an object is selected. */
  clickRow(index: number): void {
    const row = this.rows()[index];
    if (!row) {
      return;
    }
    if (row.kind === 'menu' && row.node) {
      // a link opens the menu it points to instead of itself; the window shows it, because the sticky
      // menus above the target belong to it
      const target = this.linkTarget(row.node);
      if (target) {
        this.selected.set(-1);
        this.selectedItem.emit(null);
        this.openMenu.emit(target);
        this.reveal.emit({ menuId: target.id });
      }
      return;
    }
    this.selected.set(this.selected() === index ? -1 : index);
    this.selectedItem.emit(this.selected() === index ? row : null);
    if (this.selected() === index) {
      this.revealObject(row);
    }
  }

  /** Sticky bar: a submenu becomes the content, an object is selected. */
  clickBarRow(index: number): void {
    const row = this.rows()[index];
    if (!row) {
      return;
    }
    if (row.kind === 'menu' && row.node) {
      if (row.node.linkTargetId != null) {
        // a link opens a menu of its own: it takes the window over instead of becoming a nested submenu
        const target = this.linkTarget(row.node);
        if (target) {
          this.selectedItem.emit(null);
          this.openMenu.emit(target);
          this.reveal.emit({ menuId: target.id });
        }
        return;
      }
      this.activeId.set(row.node.id);
      this.selectedItem.emit(null);
      this.reveal.emit({ menuId: row.node.id });
      return;
    }
    this.selectedItem.emit(row);
    this.revealObject(row);
  }

  /**
   * The menu a row opens: the row itself, or for a link the menu its target names. Null for a link without
   * a target — nothing is behind such an entry.
   */
  private linkTarget(node: MenuNode): MenuNode | null {
    const tree = this.meta()?.document.menu;
    if (node.linkTargetId == null) {
      return node;
    }
    return tree ? findMenu(tree, node.linkTargetId) : null;
  }

  /**
   * Reports a clicked entry together with the menu it is listed in: a linked object by its address, a multi
   * or SDO object by itself, so the tab can mark the row it clicked.
   */
  private revealObject(row: PreviewRow): void {
    const menu = this.shown();
    if (!menu) {
      return;
    }
    if (row.sdo) {
      this.reveal.emit({ menuId: menu.id, sdo: row.sdo });
    }
    else if (row.multi) {
      this.reveal.emit({ menuId: menu.id, multi: row.multi });
    }
    else if (row.address) {
      this.reveal.emit({ menuId: menu.id, address: row.address });
    }
  }

  /** Submenus of the shown menu that have an entry: one that asks for the PIN only after the release. */
  readonly visibleChildren = computed<MenuNode[]>(() => {
    this.revision();
    return (this.shown()?.children ?? []).filter((child) => !child.requirePin || this.pinReleased());
  });

  private rowsOf(node: MenuNode): PreviewRow[] {
    const meta = this.meta();
    if (!meta) {
      return [];
    }
    const language = this.shownLanguage();
    const fallback = this.fallback();
    const rows: PreviewRow[] = this.visibleChildren().map((child) => ({
      kind: 'menu',
      node: child,
      addressText: '',
      value: '',
      text: child.labels[language] || child.labels[fallback] || child.label,
      name: child.label,
      dangling: false,
    }));
    for (const entry of node.entries) {
      if (isSdoObject(entry)) {
        rows.push(this.sdoRow(entry, language, fallback));
        continue;
      }
      if (isMultiObject(entry)) {
        rows.push(this.multiRow(entry, meta.document, language, fallback));
        continue;
      }
      const address = entry;
      const key = formatMetaAddress(address);
      const item = entryAt(meta.document, address);
      rows.push({
        kind: 'item',
        address,
        addressText: key.replace(/:00$/, ''),
        value: item ? this.valueOf(meta.document, item, address) : '',
        text: item ? displayText(item, 'label', language, fallback) : '',
        name: item?.name ?? '',
        dangling: !item,
      });
    }
    return rows;
  }

  /**
   * The row of a remote SDO object. The browser has no CAN bus, so the configured label and address are
   * shown but no live value is invented; the display queries the value when the menu is opened.
   */
  private sdoRow(entry: MenuSdoObject, language: string, fallback: string): PreviewRow {
    return {
      kind: 'item',
      sdo: entry,
      addressText: 'SDO object',
      value: '',
      text: sdoLabel(entry, language, fallback),
      name: `${sdoName(entry)}, ${entry.dataType}`,
      dangling: false,
    };
  }

  /**
   * The row of a multi object, as the display shows it: the label of the row, then the values of the objects
   * it holds, the separator between two values. The row is no linked object of its own, so it carries no
   * address a click could reveal.
   */
  private multiRow(entry: MenuMultiObject, meta: DeviceDocument, language: string, fallback: string): PreviewRow {
    const dangling = entry.items.some((address) => !entryAt(meta, address));
    // a value that stays silent takes no place in the row, so no separator stands for it
    const values = entry.items
      .map((address) => {
        const item = entryAt(meta, address);
        return item ? this.valueOf(meta, item, address) : '';
      })
      .filter((value) => value !== '');
    return {
      kind: 'item',
      multi: entry,
      addressText: 'multi object',
      value: values.join(entry.separator),
      text: entry.labels[language] || entry.labels[fallback] || '',
      name: '',
      dangling,
    };
  }

  /**
   * Value of a linked object as a display would show it: the text of the value list that belongs to the
   * value the object holds, else that value of the object dictionary entry (the meta project holds only
   * texts), scaled by the multiplier and with the unit.
   */
  private valueOf(meta: DeviceDocument, entry: OdEntry, address: MetaAddress): string {
    const od = this.store.odOf(this.meta()!);
    const used = od ? usedBy(od.document, meta, address)[0] : undefined;
    const source = used ? (used.sub ?? used.object) : entry;
    return previewValue(entry, source, numberOf(source.defaultValue), this.shownLanguage(), this.fallback());
  }
}
