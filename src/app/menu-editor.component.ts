/*
    CANopen Editor Web
    Copyright (C) 2026

    This program is free software: you can redistribute it and/or modify
    it under the terms of the GNU General Public License as published by
    the Free Software Foundation, either version 3 of the License, or
    (at your option) any later version.
*/

import { Component, ElementRef, HostListener, computed, effect, inject, input, output, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DeviceDocument, OdEntry } from './model/device';
import { MenuNode, MenuStructure } from './model/menu';
import { DialogService } from './state/dialog.service';
import { MetaLinkService } from './state/meta-link.service';
import { OpenDevice, ProjectStore } from './state/project.store';
import { addMenuItems, addSubmenu, canAddSubmenu, canMoveMenu, findMenu, menuNodes, moveMenu, removeMenu, removeMenuItem } from './xdd/menu';
import { MetaAddress, displayText, fallbackOf, formatMetaAddress, isExportOff, isHidden, languagesOf, metaEntries } from './xdd/meta';

interface TreeRow {
  node: MenuNode;
  /** Level in the tree, 0 for the main menu. */
  level: number;
  /** Label in the shown language. */
  label: string;
}

/** Entry of the user interface as listed in the table of a menu or offered in "Add object". */
interface ObjectRow {
  key: string;
  /** Own address of the entry (as the tab "Localization" selects it). */
  address: MetaAddress;
  addressText: string;
  /** Technical name; empty for a dangling link. */
  name: string;
  /** Label in the shown language. */
  label: string;
  /** True if the entry is left out of the firmware export (meta.c/meta.h). */
  exportOff: boolean;
  hidden: boolean;
  /** The link points to an address that is not (any more) in the user interface. */
  dangling: boolean;
  /** Offered entries: already linked in the shown menu. */
  linked: boolean;
}

/** Most entries offered at once in "Add object"; more are found by typing. */
const MAX_OFFERED = 200;

/** Menus of the display: assigns the entries of the user interface (tab "Localization") to menus and sub menus. */
@Component({
  selector: 'app-menu-editor',
  standalone: true,
  imports: [FormsModule],
  template: `
    @if (meta(); as meta) {
      @let menu = meta.document.menu;
      @let current = node();
      <div class="me">
        <div class="me-toolbar">
          <span>Menu structure in <strong>{{ meta.fileName }}</strong></span>
          <span class="me-spacer"></span>
          <label class="me-inline">Show
            <select [ngModel]="language" (ngModelChange)="language = $event">
              @for (l of languages(); track l) { <option [value]="l">{{ l }}</option> }
            </select>
          </label>
          <label class="me-inline" title="Maximum number of menu levels; the main menu is level 1">Max. depth
            <input class="me-depth" type="number" min="1" [ngModel]="menu.maxDepth" (ngModelChange)="setMaxDepth($event)" />
          </label>
        </div>

        <div class="me-body">
          <div class="me-tree" (dragover)="$event.stopPropagation()" (drop)="$event.stopPropagation()">
            <div class="me-tools">
              <button type="button" class="quiet" (click)="addSubmenu(current)" [disabled]="!canAdd(current)"
                      [title]="canAdd(current) ? 'Add a sub menu to the selected menu' : 'Maximum depth reached'">Add submenu</button>
              <button type="button" class="quiet" (click)="rename(current)">Rename</button>
              <button type="button" class="quiet danger" (click)="deleteMenu(current)" [disabled]="current.parentId == null">Delete</button>
            </div>
            <div class="me-scroll">
              @for (row of treeRows(); track row.node.id) {
                <div class="me-node" [class.selected]="row.node === current" [class.drop]="dropId === row.node.id"
                     [style.padding-left.rem]="0.3 + row.level * 1.1" [attr.draggable]="row.node.parentId != null"
                     (click)="select(row.node)" (contextmenu)="openTreeMenu($event, row.node)"
                     (dragstart)="onDragStart($event, row.node)" (dragover)="onDragOver($event, row.node)"
                     (dragleave)="dropId = null" (drop)="onDrop($event, row.node)" (dragend)="onDragEnd()">
                  @if (row.node.children.length) {
                    <button type="button" class="me-twisty" (click)="toggle($event, row.node)" [attr.aria-expanded]="!collapsed.has(row.node.id)"
                            [title]="collapsed.has(row.node.id) ? 'Show the sub menus' : 'Hide the sub menus'">{{ collapsed.has(row.node.id) ? '▸' : '▾' }}</button>
                  } @else {
                    <span class="me-twisty"></span>
                  }
                  <span class="me-node-name">{{ row.node.name }}</span>
                  @if (row.label) { <span class="me-node-label">{{ row.label }}</span> }
                  <span class="me-spacer"></span>
                  <small class="me-count" title="Linked objects">{{ row.node.items.length }}</small>
                </div>
              }
            </div>
          </div>

          <div class="me-detail">
            <div class="me-names">
              <label class="me-inline me-name" title="Technical label">Name
                <input [ngModel]="current.name" (ngModelChange)="setName(current, $event)" />
              </label>
              @for (l of languages(); track l) {
                <label class="me-inline" [title]="'Label (' + l + ')'">{{ l }}
                  <input [ngModel]="current.labels[l] || ''" (ngModelChange)="setLabel(current, l, $event)" />
                </label>
              }
            </div>

            <div class="me-add" (click)="$event.stopPropagation()">
              <input class="me-search" placeholder="Add object… (address, name, text)" [(ngModel)]="search" autocomplete="off"
                     (focus)="openSearch()" (ngModelChange)="openSearch()" (keydown)="onSearchKey($event)" />
              @if (searchOpen) {
                @let offered = offeredRows();
                <div class="me-offer">
                  <div class="me-offer-list">
                    @for (row of offered.rows; track row.key; let i = $index) {
                      <div class="me-offer-row" [class.active]="i === highlight" [class.linked]="row.linked" [class.off]="row.hidden"
                           (click)="clickOffered($event, row)" (mouseenter)="highlight = i">
                        <input type="checkbox" [checked]="marked.has(row.key)" [disabled]="row.linked" tabindex="-1"
                               (click)="toggleMarked($event, row)" title="Select to add several objects at once" />
                        <code>{{ row.addressText }}</code>
                        <span>{{ row.name }}</span>
                        <span class="me-offer-label">{{ row.label }}</span>
                        @if (row.linked) { <small class="me-tag">in this menu</small> }
                      </div>
                    } @empty {
                      <span class="hint">No object found.</span>
                    }
                  </div>
                  <div class="me-offer-foot">
                    <span class="hint">
                      @if (offered.more) { First {{ offered.rows.length }} of {{ offered.rows.length + offered.more }}: type to narrow down. }
                      Click or Enter adds an object; tick or Ctrl+click selects several.
                    </span>
                    <span class="me-spacer"></span>
                    <button type="button" (click)="addMarked()" [disabled]="!marked.size">Add selected ({{ marked.size }})</button>
                  </div>
                </div>
              }
            </div>

            <div class="me-scroll">
              <table>
                <thead><tr><th>Address</th><th>Name</th><th class="me-fw" title="Exported into the firmware (meta.c / meta.h)">FW</th><th class="me-actions">Actions</th></tr></thead>
                <tbody>
                  @for (row of itemRows(); track $index) {
                    <tr [class.dangling]="row.dangling" [class.off]="row.hidden" (dblclick)="edit(row)">
                      <td>{{ row.addressText }}</td>
                      <td>
                        @if (row.dangling) {
                          <small class="me-tag me-dangling" title="This address is not in the user interface (any more)">dangling</small>
                        } @else {
                          {{ row.label || row.name }}@if (row.label && row.label !== row.name) {<small class="me-tech">{{ row.name }}</small>}
                        }
                      </td>
                      <td class="me-fw">
                        @if (!row.dangling) {
                          @if (row.exportOff) {<span class="fw-none" title="Not exported into the firmware">━</span>}@else{<span class="fw-check" title="Exported into the firmware (meta.c / meta.h)">✔</span>}
                        }
                      </td>
                      <td class="me-actions">
                        <button type="button" class="quiet" (click)="edit(row)" [disabled]="row.dangling" title="Edit the object in the tab Localization">✎</button>
                        <button type="button" class="quiet" (click)="removeItem(current, $index)" title="Remove the object from this menu (the object itself stays)">🗑</button>
                      </td>
                    </tr>
                  } @empty {
                    <tr><td colspan="4" class="hint">No objects in this menu. Add objects with the field above.</td></tr>
                  }
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    } @else {
      <p class="hint me-none">The menu structure is stored in the user interface file (.xui). Create or open a user interface in the tab "Localization" first.</p>
    }

    @if (treeMenu; as treeMenu) {
      <div class="menu" [style.left.px]="treeMenu.x" [style.top.px]="treeMenu.y" (click)="$event.stopPropagation()" (contextmenu)="$event.preventDefault()">
        <button type="button" (click)="addSubmenu(treeMenu.node)" [disabled]="!canAdd(treeMenu.node)">Add submenu</button>
        <button type="button" (click)="rename(treeMenu.node)">Rename</button>
        <button type="button" (click)="deleteMenu(treeMenu.node)" [disabled]="treeMenu.node.parentId == null">Delete</button>
      </div>
    }
  `,
  styles: [`
    :host { flex: 1; min-height: 0; display: flex; flex-direction: column; }
    .me { flex: 1; min-height: 0; display: flex; flex-direction: column; border: 1px solid var(--line); background: white; }
    .me-none { padding: 1rem; }
    .me-toolbar { display: flex; align-items: center; gap: 0.6rem; flex-wrap: wrap; padding: 0.4rem 0.6rem; border-bottom: 1px solid var(--line); background: #f7f4ee; font-size: 0.82rem; }
    .me-spacer { flex: 1; }
    .me-inline { display: inline-flex; flex-direction: row; align-items: center; gap: 0.35rem; font-size: 0.82rem; color: var(--ink); }
    .me-inline select, .me-inline input { width: auto; padding: 0.2rem 0.4rem; font-size: 0.82rem; }
    .me-inline input.me-depth { width: 4rem; }
    .me-body { flex: 1; min-height: 0; display: grid; grid-template-columns: minmax(240px, 32%) minmax(0, 1fr); }
    .me-tree { display: flex; flex-direction: column; min-height: 0; border-right: 1px solid var(--line); background: #f7f4ee; }
    .me-tools { display: flex; gap: 0.3rem; padding: 0.4rem; }
    .me-tools button { font-size: 0.76rem; padding: 0.15rem 0.5rem; }
    .me-scroll { flex: 1; min-height: 0; overflow: auto; }
    .me-node { display: flex; align-items: center; gap: 0.3rem; padding: 0.2rem 0.4rem 0.2rem 0.3rem; border-bottom: 1px solid #ece6db; font-size: 0.82rem; cursor: pointer; user-select: none; -webkit-user-select: none; }
    .me-node:first-child { font-weight: 600; background: #e9e2d3; }
    .me-node.selected { background: #e4eef8; font-weight: 700; }
    .me-node.drop { box-shadow: inset 0 0 0 2px var(--teal); }
    .me-twisty { flex: none; width: 1.2rem; padding: 0; background: transparent; color: var(--muted); border: 0; border-radius: 3px; font-size: 0.85rem; line-height: 1.2; }
    button.me-twisty:hover { color: var(--teal); background: rgb(15 110 107 / 12%); }
    .me-node-name { white-space: nowrap; }
    .me-node-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--muted); font-weight: 400; }
    .me-count { flex: none; padding: 0 0.4rem; border-radius: 999px; background: #d6cdbb; color: var(--ink); font-size: 0.68rem; font-weight: 400; }
    .me-detail { display: flex; flex-direction: column; min-height: 0; }
    .me-names { display: flex; flex-wrap: wrap; gap: 0.4rem 0.9rem; padding: 0.5rem 0.6rem; border-bottom: 1px solid var(--line); }
    .me-names input { width: 11rem; }
    .me-add { position: relative; padding: 0.4rem 0.6rem; border-bottom: 1px solid var(--line); }
    .me-search { width: 100%; font-size: 0.8rem; padding: 0.25rem 0.4rem; }
    .me-offer { position: absolute; left: 0.6rem; right: 0.6rem; top: calc(100% - 0.3rem); z-index: 5; display: flex; flex-direction: column; max-height: 22rem; border: 1px solid var(--line); background: white; box-shadow: 0 6px 18px rgb(28 36 34 / 22%); }
    .me-offer-list { flex: 1; min-height: 0; overflow: auto; display: flex; flex-direction: column; }
    .me-offer-list > .hint { padding: 0.4rem 0.6rem; }
    .me-offer-row { display: flex; align-items: center; gap: 0.5rem; padding: 0.15rem 0.5rem; font-size: 0.8rem; cursor: pointer; user-select: none; -webkit-user-select: none; }
    .me-offer-row input { width: auto; flex: none; margin: 0; }
    .me-offer-row code { flex: none; width: 5.2rem; font-family: var(--mono); font-size: 0.76rem; }
    .me-offer-row.active { background: #e4eef8; }
    .me-offer-row.linked { color: #9b9588; cursor: default; }
    .me-offer-row.off { font-style: italic; }
    .me-offer-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--muted); }
    .me-offer-foot { display: flex; align-items: center; gap: 0.5rem; padding: 0.3rem 0.5rem; border-top: 1px solid var(--line); background: #f7f4ee; font-size: 0.76rem; }
    .me-offer-foot button { flex: none; font-size: 0.76rem; padding: 0.15rem 0.5rem; }
    table { border-collapse: collapse; width: 100%; font-size: 0.8rem; margin-top: 0; }
    th, td { border-bottom: 1px solid #ece6db; padding: 0.18rem 0.4rem; text-align: left; vertical-align: middle; }
    thead th { position: sticky; top: 0; background: #efe9de; z-index: 1; }
    th:first-child { width: 6.6rem; }
    .me-fw { width: 2.4rem; text-align: center; }
    .me-actions { width: 5.5rem; white-space: nowrap; }
    .me-actions button { padding: 0.05rem 0.4rem; font-size: 0.82rem; }
    tr.off td { color: #9b9588; font-style: italic; }
    tr.dangling td { background: #fde9e3; }
    .me-tag { margin-left: auto; padding: 0 0.35rem; border: 1px solid #cfc7b7; border-radius: 3px; font-size: 0.66rem; font-style: normal; color: #8a8478; white-space: nowrap; }
    .me-dangling { border-color: #f0c2b6; color: #a8321c; }
    .me-tech { margin-left: 0.5rem; color: var(--muted); }
  `],
})
export class MenuEditorComponent {
  /** Device whose tab shows the editor: an object dictionary or a user interface (meta project). */
  readonly device = input.required<OpenDevice>();
  /** Asks the app to show the tab "Localization" (after an entry was requested there). */
  readonly showMeta = output<void>();

  private readonly store = inject(ProjectStore);
  private readonly link = inject(MetaLinkService);
  private readonly dialogs = inject(DialogService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  /** User interface that holds the menu structure. */
  readonly meta = computed(() => this.store.metaOf(this.device()));
  /** Languages as set in the tab "Localization". */
  readonly languages = computed(() => {
    const meta = this.meta();
    const list = meta ? languagesOf(meta.document) : [];
    return list.length ? list : ['en'];
  });
  readonly fallback = computed(() => {
    const meta = this.meta();
    return meta ? fallbackOf(meta.document) || this.languages()[0] : 'en';
  });

  language = '';
  /** Id of the shown menu. */
  selectedId: number | null = null;
  /** Ids of the menus whose sub menus are folded away. */
  collapsed = new Set<number>();
  /** Context menu of the tree (right click). */
  treeMenu: { x: number; y: number; node: MenuNode } | null = null;

  search = '';
  searchOpen = false;
  /** Position of the offered entry that Enter adds. */
  highlight = 0;
  /** Keys of the offered entries ticked to be added together. */
  marked = new Set<string>();

  /** Menu being dragged in the tree and the menu it would be dropped on. */
  private dragId: number | null = null;
  dropId: number | null = null;

  private seenMeta: DeviceDocument | null = null;

  constructor() {
    effect(() => {
      const meta = this.meta();
      const languages = this.languages();
      untracked(() => {
        if (meta?.document !== this.seenMeta) {
          this.seenMeta = meta?.document ?? null;
          this.selectedId = null;
          this.collapsed = new Set<number>();
          this.language = this.fallback();
          this.closeSearch();
        }
        if (!languages.includes(this.language)) {
          this.language = this.fallback();
        }
      });
    });
  }

  private menu(): MenuStructure | null {
    return this.meta()?.document.menu ?? null;
  }

  private touch(): void {
    const meta = this.meta();
    if (meta) {
      this.store.touch(meta.id);
    }
  }

  // -------------------------------------------------------------------------------- tree

  /** The shown menu: the selected one, else the main menu. */
  node(): MenuNode {
    const menu = this.menu()!;
    return findMenu(menu, this.selectedId) ?? menu.root;
  }

  /** Menus of the tree, without the sub menus of folded menus. */
  treeRows(): TreeRow[] {
    const menu = this.menu();
    const rows: TreeRow[] = [];
    const walk = (node: MenuNode, level: number) => {
      rows.push({ node, level, label: node.labels[this.language] || node.labels[this.fallback()] || '' });
      if (!this.collapsed.has(node.id)) {
        node.children.forEach((child) => walk(child, level + 1));
      }
    };
    if (menu) {
      walk(menu.root, 0);
    }
    return rows;
  }

  select(node: MenuNode): void {
    if (this.selectedId !== node.id) {
      this.selectedId = node.id;
      this.closeSearch();
    }
  }

  toggle(event: Event, node: MenuNode): void {
    event.stopPropagation();
    if (!this.collapsed.delete(node.id)) {
      this.collapsed.add(node.id);
      // a selected menu that was just folded away hands the selection to the folded menu
      if (menuNodes({ ...this.menu()!, root: node }).some((child) => child.id === this.selectedId)) {
        this.select(node);
      }
    }
  }

  openTreeMenu(event: MouseEvent, node: MenuNode): void {
    event.preventDefault();
    event.stopPropagation();
    this.select(node);
    this.treeMenu = { x: event.clientX, y: event.clientY, node };
  }

  @HostListener('document:click')
  closePopups(): void {
    this.treeMenu = null;
    this.closeSearch();
  }

  canAdd(node: MenuNode): boolean {
    const menu = this.menu();
    return !!menu && canAddSubmenu(menu, node.id);
  }

  addSubmenu(parent: MenuNode): void {
    this.treeMenu = null;
    const menu = this.menu();
    const added = menu ? addSubmenu(menu, parent.id) : null;
    if (!added) {
      return;
    }
    this.collapsed.delete(parent.id);
    this.touch();
    this.rename(added);
  }

  /** Shows the menu and puts the cursor into its name; the labels per language are next to it. */
  rename(node: MenuNode): void {
    this.treeMenu = null;
    this.select(node);
    const field = () => this.host.nativeElement.querySelector<HTMLInputElement>('.me-name input');
    // focus once the menu is shown; select the name once the field holds it (ngModel writes it a step later)
    setTimeout(() => {
      field()?.focus();
      setTimeout(() => field()?.select());
    });
  }

  async deleteMenu(node: MenuNode): Promise<void> {
    this.treeMenu = null;
    const menu = this.menu();
    if (!menu || node.parentId == null) {
      return;
    }
    const subMenus = menuNodes({ ...menu, root: node }).length - 1;
    const what = subMenus ? `"${node.name}" and its ${subMenus} sub menu${subMenus > 1 ? 's' : ''}` : `"${node.name}"`;
    if (!(await this.dialogs.confirm(`Delete the menu ${what}? The linked objects stay in the user interface.`))) {
      return;
    }
    if (removeMenu(menu, node.id)) {
      if (!findMenu(menu, this.selectedId)) {
        this.selectedId = node.parentId;
      }
      this.touch();
    }
  }

  setName(node: MenuNode, name: string): void {
    node.name = name;
    this.touch();
  }

  setLabel(node: MenuNode, language: string, text: string): void {
    if (text) {
      node.labels[language] = text;
    } else {
      delete node.labels[language];
    }
    this.touch();
  }

  setMaxDepth(value: number | string | null): void {
    const menu = this.menu();
    const depth = Math.floor(Number(value));
    if (menu && depth >= 1 && depth !== menu.maxDepth) {
      menu.maxDepth = depth;
      this.touch();
    }
  }

  // drag and drop in the tree: a menu dropped on another menu becomes its last sub menu

  onDragStart(event: DragEvent, node: MenuNode): void {
    if (node.parentId == null) {
      event.preventDefault();
      return;
    }
    this.dragId = node.id;
    event.dataTransfer?.setData('text/plain', node.name);
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move';
    }
  }

  onDragOver(event: DragEvent, target: MenuNode): void {
    const menu = this.menu();
    if (menu && this.dragId != null && canMoveMenu(menu, this.dragId, target.id)) {
      event.preventDefault(); // allows the drop
      this.dropId = target.id;
    }
  }

  onDrop(event: DragEvent, target: MenuNode): void {
    event.preventDefault();
    const menu = this.menu();
    if (menu && this.dragId != null && moveMenu(menu, this.dragId, target.id)) {
      this.collapsed.delete(target.id);
      this.touch();
    }
    this.onDragEnd();
  }

  onDragEnd(): void {
    this.dragId = null;
    this.dropId = null;
  }

  // -------------------------------------------------------------------------------- objects

  private entryCache: { key: string; rows: ObjectRow[]; byKey: Map<string, { row: ObjectRow; entry: OdEntry }> } = { key: '', rows: [], byKey: new Map() };

  /** All entries of the user interface in address order. */
  private entries(): { rows: ObjectRow[]; byKey: Map<string, { row: ObjectRow; entry: OdEntry }> } {
    const meta = this.meta();
    if (!meta) {
      return { rows: [], byKey: new Map() };
    }
    const key = [meta.id, meta.revision, this.language, this.fallback()].join('|');
    if (this.entryCache.key !== key) {
      const rows: ObjectRow[] = [];
      const byKey = new Map<string, { row: ObjectRow; entry: OdEntry }>();
      for (const { address, object, sub } of metaEntries(meta.document)) {
        const entry = sub ?? object;
        const addressKey = formatMetaAddress(address);
        const row: ObjectRow = {
          key: addressKey,
          address,
          addressText: addressKey.replace(/:00$/, (tail) => (sub ? tail : '')),
          name: entry.name,
          label: displayText(entry, 'label', this.language, this.fallback()),
          exportOff: isExportOff(entry) || (sub != null && isExportOff(object)),
          hidden: isHidden(object, sub),
          dangling: false,
          linked: false,
        };
        rows.push(row);
        byKey.set(addressKey, { row, entry });
      }
      this.entryCache = { key, rows, byKey };
    }
    return this.entryCache;
  }

  /** Entry of the user interface at a linked address; a link to a VAR without sub-index means the VAR. */
  private entryOf(address: MetaAddress): { row: ObjectRow; entry: OdEntry } | null {
    const { byKey } = this.entries();
    return byKey.get(formatMetaAddress(address))
      ?? (address.sub == null ? byKey.get(formatMetaAddress({ index: address.index, sub: 0 })) : undefined) ?? null;
  }

  /** Linked objects of the shown menu; links to addresses that do not exist are kept and marked. */
  itemRows(): ObjectRow[] {
    return this.node().items.map((address) => this.entryOf(address)?.row ?? {
      key: formatMetaAddress(address),
      address,
      addressText: formatMetaAddress(address),
      name: '',
      label: '',
      exportOff: false,
      hidden: false,
      dangling: true,
      linked: true,
    });
  }

  removeItem(node: MenuNode, position: number): void {
    removeMenuItem(node, position);
    this.touch();
  }

  /** Shows the object in the tab "Localization". */
  edit(row: ObjectRow): void {
    const meta = this.meta();
    if (!meta || row.dangling) {
      return;
    }
    this.link.requestMetaSelection(meta.document, row.address);
    this.showMeta.emit();
  }

  // -------------------------------------------------------------------------------- add object

  /**
   * Entries offered for the shown menu: those matching the search text in address, technical name or a text
   * (any language). Entries already linked in this menu are listed but cannot be added again.
   */
  offeredRows(): { rows: ObjectRow[]; more: number } {
    const { rows, byKey } = this.entries();
    const linked = new Set(this.node().items.map((address) => this.entryOf(address)?.row.key));
    const text = this.search.trim().toLowerCase();
    const found = rows
      .filter((row) => !text || row.key.toLowerCase().includes(text) || row.name.toLowerCase().includes(text)
        || Object.values(byKey.get(row.key)!.entry.texts).some((value) => value.toLowerCase().includes(text)))
      .map((row) => ({ ...row, linked: linked.has(row.key) }));
    return { rows: found.slice(0, MAX_OFFERED), more: Math.max(0, found.length - MAX_OFFERED) };
  }

  openSearch(): void {
    this.searchOpen = true;
    this.highlight = 0;
  }

  closeSearch(): void {
    this.searchOpen = false;
    this.marked.clear();
  }

  toggleMarked(event: Event, row: ObjectRow): void {
    event.stopPropagation();
    if (row.linked) {
      return;
    }
    if (!this.marked.delete(row.key)) {
      this.marked.add(row.key);
    }
  }

  /** Click adds the entry; Ctrl+click ticks it to add several at once. */
  clickOffered(event: MouseEvent, row: ObjectRow): void {
    if (event.ctrlKey || event.metaKey) {
      this.toggleMarked(event, row);
    } else {
      this.addKeys([row.key]);
    }
  }

  addMarked(): void {
    this.addKeys([...this.marked]);
  }

  /** Arrow keys move through the offered entries, Enter adds the ticked entries or else the current one. */
  onSearchKey(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      this.closeSearch();
      return;
    }
    if (event.key !== 'Enter' && event.key !== 'ArrowDown' && event.key !== 'ArrowUp') {
      return;
    }
    event.preventDefault();
    if (!this.searchOpen) {
      this.openSearch();
      return;
    }
    const rows = this.offeredRows().rows;
    if (event.key === 'Enter') {
      const current = rows[this.highlight];
      this.addKeys(this.marked.size ? [...this.marked] : current ? [current.key] : []);
      return;
    }
    this.highlight = Math.max(0, Math.min(rows.length - 1, this.highlight + (event.key === 'ArrowDown' ? 1 : -1)));
    setTimeout(() => this.host.nativeElement.querySelector('.me-offer-row.active')?.scrollIntoView({ block: 'nearest' }));
  }

  /** Links the entries with these keys in the shown menu, in address order. */
  private addKeys(keys: string[]): void {
    const wanted = new Set(keys);
    const linked = new Set(this.node().items.map((address) => this.entryOf(address)?.row.key));
    const addresses = this.entries().rows.filter((row) => wanted.has(row.key) && !linked.has(row.key)).map((row) => row.address);
    this.marked.clear();
    if (addMenuItems(this.node(), addresses)) {
      this.touch();
    }
  }
}
