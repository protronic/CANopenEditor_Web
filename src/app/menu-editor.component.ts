/*
    CANopen Editor Web
    Copyright (C) 2026

    This program is free software: you can redistribute it and/or modify
    it under the terms of the GNU General Public License as published by
    the Free Software Foundation, either version 3 of the License, or
    (at your option) any later version.
*/

import { Component, ElementRef, HostListener, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DeviceDocument } from './model/device';
import { MenuPreviewComponent } from './menu-preview.component';
import { DialogService } from './state/dialog.service';
import { MetaLinkService } from './state/meta-link.service';
import { OpenDevice, ProjectStore } from './state/project.store';
import {
  DEFAULT_MENU_FONT_SIZE,
  MENU_ROOT_ID,
  MenuAlignment,
  MenuAnchor,
  MenuNode,
  MenuOrientation,
  MenuTree,
  addMenuItems,
  addSubmenu,
  anchorFor,
  canAddSubmenu,
  canMoveMenu,
  createMenuTree,
  findMenu,
  menuNodes,
  moveMenu,
  moveMenuItem,
  removeMenu,
  removeMenuItem,
} from './xdd/menu';
import {
  MetaAddress,
  displayText,
  entryAt,
  fallbackOf,
  formatMetaAddress,
  isExportOff,
  isHidden,
  languagesOf,
  metaEntries,
  sameAddress,
} from './xdd/meta';

interface TreeRow {
  node: MenuNode;
  depth: number;
  text: string;
}

/** An entry of the user interface as listed in a menu or offered for it. */
interface ObjectRow {
  key: string;
  address: MetaAddress;
  addressText: string;
  /** Technical name of the entry (as in the object dictionary). */
  name: string;
  /** Label in the shown language. */
  text: string;
  exportOff: boolean;
  /** The address has no entry in the user interface (any more). */
  dangling: boolean;
  /** Lower case text the search looks into: address, name and all texts. */
  search: string;
}

/** Number of entries the search offers at once. */
const MATCH_LIMIT = 100;

/**
 * Menu structure of the display: assigns entries of the user interface (Localization tab) to menus and submenus.
 * The menus only link the entries; they are stored in the user interface file and exported into firmware
 * (meta.c / meta.h) by EDSSharp.
 */
@Component({
  selector: 'app-menu-editor',
  standalone: true,
  imports: [FormsModule, MenuPreviewComponent],
  template: `
    @if (meta(); as meta) {
      @let node = selectedNode();
      <div class="mn">
        <div class="mn-toolbar">
          <span>Menu structure in <strong>{{ meta.fileName }}</strong></span>
          <span class="mn-spacer"></span>
          <label class="mn-inline" title="Number of submenu levels below the main menu; applies to Add submenu and to moving menus">Max. depth
            <input class="mn-depth" type="number" min="1" max="9" [ngModel]="tree().maxDepth" (ngModelChange)="setMaxDepth($event)" />
          </label>
          <label class="mn-inline">Show
            <select [ngModel]="shownLanguage()" (ngModelChange)="language = $event">
              @for (l of languages(); track l) { <option [value]="l">{{ l }}</option> }
            </select>
          </label>
          <label class="mn-inline" title="Size of the preview window in pixels">Display size
            <input class="mn-size" type="number" min="200" max="4000" [ngModel]="previewWidth()" (ngModelChange)="setPreviewWidth($event)"
                   aria-label="Preview width in pixels" />
            <span aria-hidden="true">x</span>
            <input class="mn-size" type="number" min="120" max="4000" [ngModel]="previewHeight()" (ngModelChange)="setPreviewHeight($event)"
                   aria-label="Preview height in pixels" />
          </label>
          <label class="mn-inline" title="Font size of the preview window in pixels">Font size
            <input class="mn-size" type="number" min="6" max="72" [ngModel]="previewFontSize()" (ngModelChange)="setPreviewFontSize($event)"
                   aria-label="Font size in pixels" />
          </label>
          <button type="button" class="quiet" [class.active]="previewOpen()" (click)="togglePreview()"
                  [title]="previewOpen() ? 'Close the preview window' : 'Show the menu structure in a separate window and operate it with the mouse'">Preview</button>
        </div>

        <div class="mn-body">
          <div class="mn-tree">
            <div class="mn-tools">
              <button type="button" class="quiet" (click)="addSubmenu(node)" [disabled]="!canAdd(node)"
                      [title]="canAdd(node) ? 'Add a submenu to the selected menu' : 'The maximum depth is reached'">Add submenu</button>
              <button type="button" class="quiet" (click)="rename()" title="Edit the labels of the selected menu">Rename</button>
              <button type="button" class="quiet" (click)="deleteMenu(node)" [disabled]="node.parentId == null"
                      title="Delete the selected menu with its submenus; the objects stay in the user interface">Delete</button>
            </div>
            <div class="mn-scroll">
              @for (row of treeRows(); track row.node.id) {
                <div class="mn-node" [class.selected]="row.node === node" [class.drop]="dropMenuId === row.node.id"
                     [style.padding-left.rem]="0.3 + row.depth * 1.1" [draggable]="row.node.parentId != null"
                     (click)="select(row.node)" (contextmenu)="openNodeMenu($event, row.node)"
                     (dragstart)="onMenuDragStart($event, row.node)" (dragover)="onMenuDragOver($event, row.node)"
                     (dragleave)="dropMenuId = null" (drop)="onMenuDrop($event, row.node)" (dragend)="endDrag()">
                  @if (row.node.children.length) {
                    <button type="button" class="mn-twisty" (click)="toggle($event, row.node)" [attr.aria-expanded]="!collapsed.has(row.node.id)"
                            [title]="collapsed.has(row.node.id) ? 'Show the submenus' : 'Hide the submenus'">{{ collapsed.has(row.node.id) ? '▸' : '▾' }}</button>
                  } @else {
                    <span class="mn-twisty"></span>
                  }
                  <span class="mn-label">{{ row.node.label }}</span>
                  <span class="mn-text">{{ row.text }}</span>
                  <small class="mn-count" title="Linked objects">{{ row.node.items.length }}</small>
                </div>
              }
            </div>
          </div>

          <div class="mn-detail">
            <div class="mn-head">
              <h3>{{ node.label }}</h3>
              <div class="mn-labels">
                @for (l of languages(); track l) {
                  <label class="mn-lang" [class.fallback]="l === fallback()">
                    <span [title]="l === fallback() ? 'Fallback language' : ''">{{ l }}</span>
                    <input [ngModel]="node.labels[l] || ''" (ngModelChange)="setLabel(node, l, $event)"
                           [placeholder]="l !== fallback() ? (node.labels[fallback()] || '') : 'Label'" [attr.aria-label]="'Label ' + l" />
                  </label>
                }
              </div>
            </div>

            <div class="mn-view">
              <label class="mn-inline" title="Orientation of the entries of this menu on the display">Orientation
                <select [ngModel]="node.orientation" (ngModelChange)="setOrientation(node, $event)">
                  <option value="horizontal">horizontal</option>
                  <option value="vertical">vertical</option>
                </select>
              </label>
              <label class="mn-inline" title="Side the entries of this menu are anchored to on the display">Anchor
                <select [ngModel]="node.anchor" (ngModelChange)="setAnchor(node, $event)">
                  @if (node.orientation === 'horizontal') {
                    <option value="top">top</option>
                    <option value="bottom">bottom</option>
                  } @else {
                    <option value="left">left</option>
                    <option value="right">right</option>
                  }
                </select>
              </label>
              <label class="mn-inline" title="Alignment of the entries within the list">Alignment
                <select [ngModel]="node.alignment" (ngModelChange)="setAlignment(node, $event)">
                  @if (node.orientation === 'horizontal') {
                    <option value="start">left</option>
                    <option value="end">right</option>
                    <option value="center">center</option>
                    <option value="fit">fit</option>
                  } @else {
                    <option value="start">top</option>
                    <option value="end">bottom</option>
                    <option value="center">center</option>
                    <option value="fit">fit</option>
                  }
                </select>
              </label>
              <label class="mn-inline" title="Keep this menu shown in the preview when one of its submenus is selected">
                Sticky <input type="checkbox" [ngModel]="node.sticky" (ngModelChange)="setSticky(node, $event)" />
              </label>
              <label class="mn-inline" title="Horizontal spacing in pixels: between the entries when horizontal, to the nested content when vertical and sticky">HSpace
                <input class="mn-size" type="number" min="0" max="100" [ngModel]="node.hspace" (ngModelChange)="setHSpace(node, $event)"
                       aria-label="Horizontal spacing in pixels" />
              </label>
              <label class="mn-inline" title="Vertical spacing in pixels: between the entries when vertical, to the nested content when horizontal and sticky">VSpace
                <input class="mn-size" type="number" min="0" max="100" [ngModel]="node.vspace" (ngModelChange)="setVSpace(node, $event)"
                       aria-label="Vertical spacing in pixels" />
              </label>
            </div>

            <div class="mn-picker">
              <input class="mn-search" placeholder="Add object… (address, name, text)" [(ngModel)]="query" (ngModelChange)="openPicker()"
                     (focus)="openPicker()" (keydown)="onPickerKey($event, node)" aria-label="Add or remove object" />
              @if (pickerOpen) {
                <div class="mn-matches">
                  @for (match of matches(); track match.key; let i = $index) {
                    @let linked = isLinked(node, match.address);
                    <div class="mn-match" [class.active]="i === activeMatch" [class.linked]="linked"
                         (mousedown)="$event.preventDefault()" (click)="toggleMatch(node, match)"
                         [title]="linked ? 'Remove from ' + node.label : 'Add to ' + node.label">
                      <span class="mn-address">{{ match.addressText }}</span>
                      <span class="mn-name">{{ match.name }}</span>
                      <span class="mn-text">{{ match.text }}</span>
                      @if (linked) { <small class="mn-tag">in menu</small> }
                    </div>
                  } @empty {
                    <span class="hint mn-none">No object matches.</span>
                  }
                  @if (moreMatches()) {
                    <span class="hint mn-none">More objects match; refine the search.</span>
                  }
                </div>
              }
            </div>

            <div class="mn-scroll">
              <table>
                <thead>
                  <tr><th>Address</th><th>Name</th><th class="export-col" title="Exported into the firmware (meta.c / meta.h)">FW</th><th class="mn-actions"></th></tr>
                </thead>
                <tbody>
                  @for (row of itemRows(); track $index; let i = $index) {
                    <tr [class.dangling]="row.dangling" [class.drop-before]="dropItem?.index === i && !dropItem?.after"
                        [class.drop-after]="dropItem?.index === i && dropItem?.after" [class.dragging]="dragItem === i"
                        draggable="true" title="Drag to change the order"
                        (dblclick)="edit(row)" (dragstart)="onItemDragStart($event, i)" (dragover)="onItemDragOver($event, i)"
                        (drop)="onItemDrop($event, node, i)" (dragend)="endDrag()">
                      <td><span class="mn-grip">⠿</span>{{ row.addressText }}</td>
                      <td>
                        @if (row.dangling) {
                          <span class="mn-tag warn" title="This address is not in the user interface (any more)">dangling</span>
                        } @else {
                          {{ row.text || row.name }}@if (row.text && row.text !== row.name) {<small class="mn-tech">{{ row.name }}</small>}
                        }
                      </td>
                      <td class="export-col">
                        @if (!row.dangling) {
                          @if (row.exportOff) {<span class="fw-none" title="Not exported into the firmware">━</span>}@else{<span class="fw-check" title="Exported into the firmware (meta.c / meta.h)">✔</span>}
                        }
                      </td>
                      <td class="mn-actions">
                        <button type="button" class="quiet" (click)="edit(row)" [disabled]="row.dangling" title="Edit the texts in Localization" aria-label="Edit">✎</button>
                        <button type="button" class="quiet" (click)="removeItem(node, i)" title="Remove from this menu (the object stays)" aria-label="Remove from menu">🗑</button>
                      </td>
                    </tr>
                  } @empty {
                    <tr class="mn-empty-row"><td colspan="4" class="hint">No objects in this menu. Use “Add object…” above.</td></tr>
                  }
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    } @else {
      <section class="empty">
        <h2>Menu structure</h2>
        <p>Menus and submenus of the display link the entries of the user interface. Create or open a user interface
           in the <strong>Localization</strong> tab first.</p>
      </section>
    }

    @if (nodeMenu; as menu) {
      <div class="menu" [style.left.px]="menu.x" [style.top.px]="menu.y" (contextmenu)="$event.preventDefault()">
        <button type="button" (click)="addSubmenu(menu.node)" [disabled]="!canAdd(menu.node)">Add submenu</button>
        <button type="button" (click)="rename()">Rename</button>
        <button type="button" (click)="deleteMenu(menu.node)" [disabled]="menu.node.parentId == null">Delete</button>
      </div>
    }

    @if (previewOpen()) {
      <app-menu-preview [device]="device()" [language]="shownLanguage()"
                        [(width)]="previewWidth" [(height)]="previewHeight"
                        [(fontSize)]="previewFontSize" (closed)="previewOpen.set(false)" />
    }
  `,
  styles: [`
    :host { flex: 1; min-height: 0; display: flex; flex-direction: column; }
    .mn { flex: 1; min-height: 0; display: flex; flex-direction: column; border: 1px solid var(--line); background: white; }
    .mn-toolbar { display: flex; align-items: center; gap: 0.6rem; flex-wrap: wrap; padding: 0.4rem 0.6rem; border-bottom: 1px solid var(--line); background: #f7f4ee; font-size: 0.82rem; }
    .mn-spacer { flex: 1; }
    .mn-inline { display: inline-flex; flex-direction: row; align-items: center; gap: 0.35rem; font-size: 0.82rem; color: var(--ink); }
    .mn-inline select, .mn-inline input { width: auto; padding: 0.2rem 0.4rem; }
    .mn-inline input.mn-depth { width: 3.6rem; }
    .mn-inline input.mn-size { width: 3.8rem; }
    .mn-body { flex: 1; min-height: 0; display: grid; grid-template-columns: minmax(240px, 32%) minmax(0, 1fr); }
    .mn-tree { display: flex; flex-direction: column; min-height: 0; border-right: 1px solid var(--line); background: #f7f4ee; }
    .mn-tools { display: flex; gap: 0.3rem; padding: 0.4rem; }
    .mn-tools button { font-size: 0.76rem; padding: 0.15rem 0.5rem; }
    .mn-scroll { flex: 1; min-height: 0; overflow: auto; }
    .mn-node { display: flex; align-items: center; gap: 0.3rem; padding: 0.2rem 0.4rem; border-bottom: 1px solid #ece6db; font-size: 0.82rem; cursor: pointer; user-select: none; -webkit-user-select: none; }
    .mn-node.selected { background: #e4eef8; font-weight: 700; }
    .mn-node.drop { outline: 2px solid var(--teal); outline-offset: -2px; }
    .mn-twisty { flex: none; width: 1.2rem; padding: 0; background: transparent; color: var(--muted); border: 0; border-radius: 3px; font-size: 0.85rem; line-height: 1.2; }
    button.mn-twisty:hover { color: var(--teal); background: rgb(15 110 107 / 12%); }
    .mn-label { white-space: nowrap; }
    .mn-text { color: var(--muted); font-weight: 400; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; flex: 1; }
    .mn-count { flex: none; padding: 0 0.4rem; border-radius: 999px; background: #d6cdbb; color: var(--ink); font-size: 0.68rem; font-weight: 400; }
    .mn-detail { min-height: 0; display: flex; flex-direction: column; }
    .mn-head { display: flex; align-items: center; flex-wrap: wrap; gap: 0.4rem 0.8rem; padding: 0.5rem 0.7rem; border-bottom: 1px solid var(--line); }
    .mn-head h3 { margin: 0; font-size: 1rem; white-space: nowrap; }
    .mn-view { display: flex; align-items: center; gap: 0.6rem; flex-wrap: wrap; padding: 0.35rem 0.7rem;
      border-bottom: 1px solid var(--line); background: #f7f4ee; }
    .mn-labels { flex: 1; display: grid; grid-template-columns: repeat(auto-fit, minmax(11rem, 1fr)); gap: 0.4rem; min-width: 11rem; }
    .mn-lang { display: flex; flex-direction: row; gap: 0; border: 1px solid var(--line); border-radius: 4px; background: white; min-width: 0; }
    .mn-lang:focus-within { border-color: var(--teal); box-shadow: 0 0 0 2px rgb(15 110 107 / 18%); }
    .mn-lang span { flex: none; width: 2.1rem; display: flex; justify-content: center; align-items: center; font-size: 0.7rem; font-weight: 600; color: var(--muted); background: #f3efe6; border-right: 1px solid var(--line); border-radius: 3px 0 0 3px; }
    .mn-lang.fallback span { color: var(--teal); }
    .mn-lang input { flex: 1; min-width: 0; width: auto; border: 0; background: transparent; padding: 0.25rem 0.45rem; font-size: 0.86rem; outline: none; }
    .mn-lang ::placeholder { color: #a9a294; font-style: italic; }
    .mn-picker { position: relative; display: flex; gap: 0.4rem; padding: 0.4rem 0.7rem; border-bottom: 1px solid var(--line); background: #f7f4ee; }
    .mn-search { flex: 1; min-width: 0; width: auto; font-size: 0.82rem; padding: 0.25rem 0.45rem; }
    .mn-matches { position: absolute; left: 0.7rem; right: 0.7rem; top: 100%; margin-top: -0.3rem; z-index: 5; max-height: 18rem; overflow: auto; display: flex; flex-direction: column; background: white; border: 1px solid #c8c2b6; border-radius: 4px; box-shadow: 0 6px 18px rgb(28 36 34 / 18%); }
    .mn-match { display: flex; align-items: center; gap: 0.5rem; padding: 0.2rem 0.5rem; font-size: 0.8rem; cursor: pointer; border-bottom: 1px solid #ece6db; }
    .mn-match.active { background: #e4eef8; }
    .mn-match:hover { background: #eef4fa; }
    .mn-match.linked { color: #9b9588; cursor: default; }
    .mn-address { flex: none; width: 5.6rem; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .mn-name { flex: none; max-width: 45%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .mn-none { padding: 0.3rem 0.5rem; font-size: 0.8rem; }
    .mn-tag { flex: none; padding: 0 0.35rem; border: 1px solid #cfc7b7; border-radius: 3px; font-size: 0.68rem; color: #8a8478; }
    .mn-tag.warn { border-color: #e3c79a; background: #fff6e3; color: #7a4a00; }
    table { border-collapse: collapse; width: 100%; font-size: 0.8rem; margin-top: 0; }
    th, td { border-bottom: 1px solid #ece6db; padding: 0.2rem 0.4rem; text-align: left; vertical-align: middle; }
    thead th { position: sticky; top: 0; background: #efe9de; z-index: 1; }
    th:first-child { width: 8rem; }
    tbody tr { user-select: none; -webkit-user-select: none; }
    tbody tr[draggable=true] { cursor: grab; }
    tbody tr.dragging { opacity: 0.45; }
    tbody tr.drop-before td { box-shadow: inset 0 2px 0 var(--teal); }
    tbody tr.drop-after td { box-shadow: inset 0 -2px 0 var(--teal); }
    tbody tr.dangling td { color: #9b9588; font-style: italic; }
    .mn-grip { color: #b5ad9d; margin-right: 0.35rem; }
    .mn-tech { margin-left: 0.5rem; color: var(--muted); }
    .mn-actions { width: 5rem; white-space: nowrap; text-align: right; }
    .mn-actions button { padding: 0.05rem 0.4rem; font-size: 0.85rem; }
    .mn-empty-row td { padding: 0.6rem 0.7rem; }
  `],
})
export class MenuEditorComponent {
  /** Device whose tab shows the editor: an object dictionary or a meta project. */
  readonly device = input.required<OpenDevice>();
  /** Asks the app to show the Localization tab (the entry is requested through MetaLinkService). */
  readonly showMeta = output<void>();

  private readonly store = inject(ProjectStore);
  private readonly link = inject(MetaLinkService);
  private readonly dialogs = inject(DialogService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  /** User interface (meta project) that holds the menu structure. */
  readonly meta = computed(() => this.store.metaOf(this.device()));
  /** Languages as set in the Localization tab. */
  readonly languages = computed(() => {
    const meta = this.meta();
    const list = meta ? languagesOf(meta.document) : [];
    return list.length ? list : ['en'];
  });
  readonly fallback = computed(() => {
    const meta = this.meta();
    return (meta ? fallbackOf(meta.document) : '') || this.languages()[0];
  });

  language = '';
  /** True while the display preview (separate window) is shown. */
  readonly previewOpen = signal(false);
  /** Size of the preview window in pixels (default 800 x 480). */
  readonly previewWidth = signal(800);
  readonly previewHeight = signal(480);
  /** Font size of the preview window in pixels. */
  readonly previewFontSize = signal(16);
  selectedId = MENU_ROOT_ID;
  /** Ids of the menus whose submenus are folded away. */
  collapsed = new Set<string>();
  /** Context menu of the tree (right click). */
  nodeMenu: { x: number; y: number; node: MenuNode } | null = null;

  query = '';
  pickerOpen = false;
  activeMatch = 0;

  /** Dragged row of the object table and where it would be dropped. */
  dragItem: number | null = null;
  dropItem: { index: number; after: boolean } | null = null;
  /** Dragged menu of the tree and the menu it would be dropped into. */
  dragMenuId: string | null = null;
  dropMenuId: string | null = null;

  private seenMeta: DeviceDocument | null = null;
  private objectCache: { key: string; rows: ObjectRow[] } = { key: '', rows: [] };

  constructor() {
    effect(() => {
      const document = this.meta()?.document ?? null;
      untracked(() => {
        if (document !== this.seenMeta) {
          this.seenMeta = document;
          this.selectedId = MENU_ROOT_ID;
          this.collapsed = new Set<string>();
          this.previewFontSize.set(document?.menuFontSize ?? DEFAULT_MENU_FONT_SIZE);
          this.closePicker();
        }
      });
    });
  }

  // -------------------------------------------------------------------------------- tree

  /** Menu structure of the user interface; an empty one (only the main menu) is not saved. */
  tree(): MenuTree {
    const document = this.meta()!.document;
    return document.menu ??= createMenuTree();
  }

  selectedNode(): MenuNode {
    const tree = this.tree();
    return findMenu(tree, this.selectedId) ?? tree.root;
  }

  shownLanguage(): string {
    return this.languages().includes(this.language) ? this.language : this.fallback();
  }

  /** Menus in display order, without the submenus of collapsed menus. */
  treeRows(): TreeRow[] {
    const language = this.shownLanguage();
    const fallback = this.fallback();
    const rows: TreeRow[] = [];
    let hiddenBelow = -1;
    for (const { node, depth } of menuNodes(this.tree())) {
      if (hiddenBelow >= 0 && depth > hiddenBelow) {
        continue;
      }
      hiddenBelow = this.collapsed.has(node.id) ? depth : -1;
      rows.push({ node, depth, text: node.labels[language] || node.labels[fallback] || '' });
    }
    return rows;
  }

  select(node: MenuNode): void {
    if (this.selectedId !== node.id) {
      this.selectedId = node.id;
      this.closePicker();
    }
  }

  toggle(event: Event, node: MenuNode): void {
    event.stopPropagation();
    if (!this.collapsed.delete(node.id)) {
      this.collapsed.add(node.id);
      // a selected menu that is folded away would show its objects without being visible in the tree
      if (menuNodes({ root: node, maxDepth: 0 }).some((entry) => entry.node.id === this.selectedId)) {
        this.selectedId = node.id;
      }
    }
  }

  canAdd(node: MenuNode): boolean {
    return canAddSubmenu(this.tree(), node.id);
  }

  addSubmenu(parent: MenuNode): void {
    const node = addSubmenu(this.tree(), parent.id);
    if (!node) {
      return;
    }
    this.collapsed.delete(parent.id);
    this.selectedId = node.id;
    this.touch();
    this.rename();
  }

  /** The labels are edited in place: focuses the first label field of the selected menu. */
  rename(): void {
    setTimeout(() => {
      const field = this.host.nativeElement.querySelector<HTMLInputElement>('.mn-lang input');
      field?.focus();
      field?.select();
    });
  }

  async deleteMenu(node: MenuNode): Promise<void> {
    if (node.parentId == null) {
      return;
    }
    const below = menuNodes({ root: node, maxDepth: 0 });
    const links = below.reduce((sum, entry) => sum + entry.node.items.length, 0);
    if (below.length > 1 || links > 0) {
      const what = [below.length > 1 ? `${below.length - 1} submenu(s)` : '', links ? `${links} linked object(s)` : ''].filter((part) => part).join(' and ');
      if (!(await this.dialogs.confirm(`Delete "${node.label}" with ${what}? The objects stay in the user interface.`, 'Delete menu'))) {
        return;
      }
    }
    const parentId = node.parentId;
    if (removeMenu(this.tree(), node.id)) {
      if (below.some((entry) => entry.node.id === this.selectedId)) {
        this.selectedId = parentId;
      }
      this.touch();
    }
  }

  setLabel(node: MenuNode, language: string, value: string): void {
    if (value) {
      node.labels[language] = value;
    } else {
      delete node.labels[language];
    }
    this.touch();
  }

  /** Sets the orientation of a menu; the anchor is adjusted to a valid value for it. */
  setOrientation(node: MenuNode, value: MenuOrientation): void {
    node.orientation = value;
    node.anchor = anchorFor(value, node.anchor);
    this.touch();
  }

  setAnchor(node: MenuNode, value: MenuAnchor): void {
    node.anchor = value;
    this.touch();
  }

  setSticky(node: MenuNode, value: boolean): void {
    node.sticky = value;
    this.touch();
  }

  setAlignment(node: MenuNode, value: MenuAlignment): void {
    node.alignment = value;
    this.touch();
  }

  setHSpace(node: MenuNode, value: number | string | null): void {
    const spacing = Math.floor(Number(value));
    if (Number.isFinite(spacing)) {
      node.hspace = Math.min(100, Math.max(0, spacing));
      this.touch();
    }
  }

  setVSpace(node: MenuNode, value: number | string | null): void {
    const spacing = Math.floor(Number(value));
    if (Number.isFinite(spacing)) {
      node.vspace = Math.min(100, Math.max(0, spacing));
      this.touch();
    }
  }

  /** Opens the preview window, or closes it when it is already open. */
  togglePreview(): void {
    this.previewOpen.update((open) => !open);
  }

  setPreviewWidth(value: number | string | null): void {
    const width = Math.floor(Number(value));
    if (Number.isFinite(width)) {
      this.previewWidth.set(Math.min(4000, Math.max(200, width)));
    }
  }

  setPreviewHeight(value: number | string | null): void {
    const height = Math.floor(Number(value));
    if (Number.isFinite(height)) {
      this.previewHeight.set(Math.min(4000, Math.max(120, height)));
    }
  }

  /** Sets the preview font size and stores it in the user interface file (default: not stored). */
  setPreviewFontSize(value: number | string | null): void {
    const size = Math.floor(Number(value));
    if (!Number.isFinite(size)) {
      return;
    }
    const clamped = Math.min(72, Math.max(6, size));
    this.previewFontSize.set(clamped);
    const meta = this.meta();
    if (meta) {
      if (clamped === DEFAULT_MENU_FONT_SIZE) {
        delete meta.document.menuFontSize;
      } else {
        meta.document.menuFontSize = clamped;
      }
      this.touch();
    }
  }

  setMaxDepth(value: number | string | null): void {
    const depth = Math.floor(Number(value));
    if (!Number.isFinite(depth) || depth < 1 || depth === this.tree().maxDepth) {
      return;
    }
    this.tree().maxDepth = depth;
    this.touch();
  }

  openNodeMenu(event: MouseEvent, node: MenuNode): void {
    event.preventDefault();
    event.stopPropagation();
    this.select(node);
    this.nodeMenu = { x: event.clientX, y: event.clientY, node };
  }

  @HostListener('document:click', ['$event'])
  onDocumentClick(event: Event): void {
    this.nodeMenu = null;
    if (this.pickerOpen && !(event.target as HTMLElement | null)?.closest?.('.mn-picker')) {
      this.closePicker();
    }
  }

  // -------------------------------------------------------------------------------- drag & drop

  onMenuDragStart(event: DragEvent, node: MenuNode): void {
    if (node.parentId == null) {
      event.preventDefault();
      return;
    }
    this.dragMenuId = node.id;
    this.startDrag(event, node.label);
  }

  onMenuDragOver(event: DragEvent, target: MenuNode): void {
    if (this.dragMenuId == null || !canMoveMenu(this.tree(), this.dragMenuId, target.id)) {
      return; // not a menu, or it may not go there (itself, its own submenu, maximum depth)
    }
    event.preventDefault();
    this.dropMenuId = target.id;
  }

  onMenuDrop(event: DragEvent, target: MenuNode): void {
    const id = this.dragMenuId;
    this.endDrag();
    if (id == null) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (moveMenu(this.tree(), id, target.id)) {
      this.collapsed.delete(target.id);
      this.touch();
    }
  }

  onItemDragStart(event: DragEvent, position: number): void {
    this.dragItem = position;
    this.startDrag(event, String(position));
  }

  onItemDragOver(event: DragEvent, position: number): void {
    if (this.dragItem == null) {
      return;
    }
    event.preventDefault();
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    this.dropItem = { index: position, after: event.clientY > rect.top + rect.height / 2 };
  }

  onItemDrop(event: DragEvent, node: MenuNode, position: number): void {
    const from = this.dragItem;
    const after = this.dropItem?.index === position && this.dropItem.after;
    this.endDrag();
    if (from == null) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    let to = after ? position + 1 : position;
    if (from < to) {
      to--; // the dragged row is taken out first
    }
    if (moveMenuItem(node, from, to)) {
      this.touch();
    }
  }

  endDrag(): void {
    this.dragItem = null;
    this.dropItem = null;
    this.dragMenuId = null;
    this.dropMenuId = null;
  }

  private startDrag(event: DragEvent, text: string): void {
    event.stopPropagation();
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', text); // Firefox starts a drag only with data
    }
  }

  // -------------------------------------------------------------------------------- objects

  /** All entries of the user interface that are shown in the GUI, in address order. */
  private objects(): ObjectRow[] {
    const meta = this.meta()!;
    const language = this.shownLanguage();
    const fallback = this.fallback();
    const key = [meta.id, meta.revision, language, fallback].join('|');
    if (this.objectCache.key !== key) {
      const rows: ObjectRow[] = [];
      for (const { address, object, sub } of metaEntries(meta.document)) {
        if (!isHidden(object, sub)) {
          rows.push(this.objectRow(meta.document, address, language, fallback));
        }
      }
      this.objectCache = { key, rows };
    }
    return this.objectCache.rows;
  }

  private objectRow(document: DeviceDocument, address: MetaAddress, language: string, fallback: string): ObjectRow {
    const key = formatMetaAddress(address);
    const addressText = key.replace(/:00$/, '');
    const entry = entryAt(document, address);
    if (!entry) {
      return { key, address, addressText: formatMetaAddress(address), name: '', text: '', exportOff: false, dangling: true, search: '' };
    }
    const object = document.objects.find((candidate) => candidate.index === address.index);
    return {
      key,
      address,
      addressText,
      name: entry.name,
      text: displayText(entry, 'label', language, fallback),
      exportOff: isExportOff(entry) || (!!object && object !== entry && isExportOff(object)),
      dangling: false,
      search: [key, entry.name, ...Object.values(entry.texts)].join('\n').toLowerCase(),
    };
  }

  /** Objects linked in the selected menu, in menu order. */
  itemRows(): ObjectRow[] {
    const meta = this.meta()!;
    const language = this.shownLanguage();
    const fallback = this.fallback();
    return this.selectedNode().items.map((address) => this.objectRow(meta.document, address, language, fallback));
  }

  private allMatches(): ObjectRow[] {
    const query = this.query.trim().toLowerCase();
    return query ? this.objects().filter((row) => row.search.includes(query)) : this.objects();
  }

  matches(): ObjectRow[] {
    return this.allMatches().slice(0, MATCH_LIMIT);
  }

  moreMatches(): boolean {
    return this.allMatches().length > MATCH_LIMIT;
  }

  isLinked(node: MenuNode, address: MetaAddress): boolean {
    return node.items.some((item) => sameAddress(item, address));
  }

  openPicker(): void {
    this.pickerOpen = true;
    this.activeMatch = 0;
  }

  closePicker(): void {
    this.pickerOpen = false;
    this.query = '';
  }

  /** Click on a match: adds it to the menu, or removes it when it is already linked; the list stays open for more. */
  toggleMatch(node: MenuNode, match: ObjectRow): void {
    const index = node.items.findIndex((item) => sameAddress(item, match.address));
    if (index >= 0) {
      this.removeItem(node, index);
    } else {
      this.add(node, [match.address]);
    }
  }

  onPickerKey(event: KeyboardEvent, node: MenuNode): void {
    const matches = this.matches();
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      this.pickerOpen = true;
      const next = this.activeMatch + (event.key === 'ArrowDown' ? 1 : -1);
      this.activeMatch = Math.min(Math.max(next, 0), Math.max(matches.length - 1, 0));
      setTimeout(() => this.host.nativeElement.querySelector('.mn-match.active')?.scrollIntoView({ block: 'nearest' }));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (this.pickerOpen && matches[this.activeMatch]) {
        this.toggleMatch(node, matches[this.activeMatch]);
      }
    } else if (event.key === 'Escape') {
      this.closePicker();
    }
  }

  private add(node: MenuNode, addresses: MetaAddress[]): void {
    if (addMenuItems(node, addresses) > 0) {
      this.touch();
    }
  }

  removeItem(node: MenuNode, position: number): void {
    if (removeMenuItem(node, position)) {
      this.touch();
    }
  }

  /** Shows the object in the Localization tab. */
  edit(row: ObjectRow): void {
    const meta = this.meta();
    if (!meta || row.dangling) {
      return;
    }
    this.link.requestMetaSelection(meta.document, row.address);
    this.showMeta.emit();
  }

  private touch(): void {
    const meta = this.meta();
    if (meta) {
      this.store.touch(meta.id);
    }
  }
}
