/*
    CANopen Editor Web
    Copyright (C) 2026

    This program is free software: you can redistribute it and/or modify
    it under the terms of the GNU General Public License as published by
    the Free Software Foundation, either version 3 of the License, or
    (at your option) any later version.
*/

import { Component, computed, effect, inject, input, output, signal } from '@angular/core';
import { DeviceDocument, OdEntry } from './model/device';
import { OpenDevice, ProjectStore } from './state/project.store';
import { MenuNode, anchorFor, findMenu } from './xdd/menu';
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
export interface PreviewRow {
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
 * One pane of the menu preview: the entries of a menu. Without sticky, clicking a submenu shows it in this
 * pane; with sticky, the entries stay as a bar and the selected submenu is shown in a nested pane —
 * recursively, so sticky submenus keep their own submenus as well.
 */
@Component({
  selector: 'app-menu-preview-pane',
  standalone: true,
  imports: [MenuPreviewPaneComponent],
  template: `
    @if (shown(); as node) {
      <div class="pane" [class.sticky]="sticky()"
           [class]="sticky() ? 'anchor-' + anchorName() + ' orient-' + orientation() : ''">
        @if (sticky()) {
          <div class="pv-list pv-bar" [class.horizontal]="orientation() === 'horizontal'" [class]="'align-' + alignment()"
               [style.--pv-hspace]="hspace() + 'px'" [style.--pv-vspace]="vspace() + 'px'">
            @for (row of rows(); track $index; let i = $index) {
              <button type="button" class="pv-row" [class.pv-selected]="row.kind === 'menu' && activeId() === row.node?.id"
                      [class.pv-item]="row.kind === 'item'" [class.pv-dangling]="row.dangling" (click)="clickBarRow(i)">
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
          @if (activeChild(); as child) {
            <div class="pv-content" [style]="contentMarginStyle()">
              <app-menu-preview-pane [node]="child" [device]="device()" [language]="language()"
                                     (selectedItem)="selectedItem.emit($event)" />
            </div>
          } @else {
            <div class="pv-content"><div class="pv-empty">No submenu</div></div>
          }
        } @else {
          <div class="pv-list" [class.horizontal]="orientation() === 'horizontal'" [class.anchor-end]="anchorEnd()" [class]="'align-' + alignment()"
               [style.--pv-hspace]="hspace() + 'px'" [style.--pv-vspace]="vspace() + 'px'">
            @for (row of rows(); track $index; let i = $index) {
              <button type="button" class="pv-row" [class.pv-selected]="selected() === i" [class.pv-item]="row.kind === 'item'"
                      [class.pv-dangling]="row.dangling" (click)="clickRow(i)">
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
        }
      </div>
    }
  `,
  styles: [`
    :host { flex: 1; min-height: 0; display: flex; flex-direction: column; }
    .pane { flex: 1; min-height: 0; display: flex; flex-direction: column; }
    /* sticky: the entry bar stays shown; the content of the selected submenu is placed around it
       according to the anchor: top: below, bottom: above, left: to the right, right: to the left */
    .pane.sticky { flex-direction: row; }
    .pane.sticky.anchor-top { flex-direction: column; }
    .pane.sticky.anchor-bottom { flex-direction: column-reverse; }
    .pane.sticky.anchor-left { flex-direction: row; }
    .pane.sticky.anchor-right { flex-direction: row-reverse; }
    .pv-list.pv-bar { flex: none; max-height: 45%; }
    .pane.sticky.anchor-left .pv-list.pv-bar, .pane.sticky.anchor-right .pv-list.pv-bar { max-height: none; max-width: 45%; }
    .pv-content { flex: 1; min-height: 0; display: flex; flex-direction: column; border-top: 1px solid var(--pv-line); }
    /* spacing between the single entries, from the second entry on so the first stays at the top/left:
       vertical distance when stacked (vertical), horizontal when in a row (horizontal) */
    .pv-list:not(.horizontal) .pv-row + .pv-row { margin-top: var(--pv-vspace, 0px); }
    .pv-list.horizontal .pv-row + .pv-row { margin-left: var(--pv-hspace, 0px); }
    /* alignment of the entries along the orientation axis: end (bottom/right), center, or fit
       (distributed over the whole list area, replacing the fixed entry spacing) */
    .pv-list.align-end { justify-content: flex-end; }
    .pv-list.align-center { justify-content: center; }
    .pv-list.align-fit { justify-content: space-between; }
    .pv-list.align-fit .pv-row + .pv-row { margin-top: 0; margin-left: 0; }
    /* the border between the entry bar and the nested content; the margin itself is set inline
       (contentMarginStyle), on the cross axis of the orientation */
    .pane.sticky.anchor-left .pv-content { border-top: 0; border-left: 1px solid var(--pv-line); }
    .pane.sticky.anchor-right .pv-content { border-top: 0; border-right: 1px solid var(--pv-line); }
    .pane.sticky.anchor-bottom .pv-content { border-top: 0; border-bottom: 1px solid var(--pv-line); }
    .pv-list { flex: 1; min-height: 0; overflow: auto; display: flex; flex-direction: column; }
    .pv-list.horizontal { flex-direction: row; flex-wrap: wrap; align-content: flex-start; }
    .pv-list.horizontal .pv-row { width: auto; border-bottom: 0; border-right: 1px solid var(--pv-row-line); }
    /* the anchor acts on the cross axis: vertical (top/bottom) when the entries lie in a row, horizontal (left/right) when stacked */
    .pv-list.horizontal.anchor-end { align-content: flex-end; }
    .pv-list:not(.horizontal).anchor-end { align-items: flex-end; }
    /* in the vertical layout the anchor applies to the submenus only; data objects stay left aligned */
    .pv-list:not(.horizontal).anchor-end .pv-item { align-self: flex-start; }
    .pv-row { display: flex; align-items: baseline; gap: 0.4rem; width: 100%; padding: 0.3rem 0.6rem; border: 0;
      background: transparent; color: inherit; font-size: 0.85em; text-align: left; cursor: pointer; border-bottom: 1px solid var(--pv-row-line); }
    .pv-row:hover { background: var(--pv-hover); }
    .pv-row.pv-selected { background: var(--teal); color: #fff; }
    .pv-row.pv-dangling .pv-label { font-style: italic; opacity: 0.6; }
    .pv-label { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .pv-enter { flex: none; opacity: 0.7; }
    .pv-value { flex: none; font-family: var(--mono); font-size: 0.68em; opacity: 0.65; }
    .pv-empty { padding: 0.8rem 0.6rem; font-size: 0.8em; font-style: italic; opacity: 0.6; }
  `],
})
export class MenuPreviewPaneComponent {
  /** Menu this pane is rooted at. */
  readonly node = input.required<MenuNode>();
  readonly device = input.required<OpenDevice>();
  /** Shown language, passed down from the preview window. */
  readonly language = input('');
  /**
   * Emitted when the pane navigates to another menu. Only the root pane is wired to it: it moves the whole
   * preview window. Nested panes navigate within themselves, so their sticky parent menu stays shown.
   */
  readonly shownChange = output<string>();
  /** Emitted when a row is selected (shown in the status line of the preview window). */
  readonly selectedItem = output<PreviewRow | null>();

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
        if (!active || !node.children.some((child) => child.id === active)) {
          this.activeId.set(node.children[0]?.id ?? null);
        }
      }
    });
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
    const node = this.shown();
    return node ? node.children.find((child) => child.id === this.activeId()) ?? null : null;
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
      this.shownId.set(row.node.id);
      this.selected.set(-1);
      this.selectedItem.emit(null);
      this.shownChange.emit(row.node.id);
    } else {
      this.selected.set(this.selected() === index ? -1 : index);
      this.selectedItem.emit(this.selected() === index ? row : null);
    }
  }

  /** Sticky bar: a submenu becomes the content, an object is selected. */
  clickBarRow(index: number): void {
    const row = this.rows()[index];
    if (!row) {
      return;
    }
    if (row.kind === 'menu' && row.node) {
      this.activeId.set(row.node.id);
      this.selectedItem.emit(null);
    } else {
      this.selectedItem.emit(row);
    }
  }

  private rowsOf(node: MenuNode): PreviewRow[] {
    const meta = this.meta();
    if (!meta) {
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
  }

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
}

/** Number of a stored value text; null if it is not a number. */
function numberOf(text: string): number | null {
  if (!text) {
    return null;
  }
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}
