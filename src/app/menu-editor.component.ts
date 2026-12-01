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
import { DialogService } from './state/dialog.service';
import { MetaLinkService } from './state/meta-link.service';
import { OpenDevice, ProjectStore } from './state/project.store';
import { MetaAddress, displayText, fallbackOf, formatMetaAddress, isExportOff, isHidden, languagesOf, metaEntries } from './xdd/meta';
import {
  MenuNode,
  MenuStructure,
  ROOT_MENU_ID,
  addMenuItem,
  addSubmenu,
  canAddSubmenu,
  canMoveMenu,
  createMenu,
  deleteMenu,
  findMenu,
  hasMenuItem,
  menuDisplayLabel,
  menuItemAddress,
  menuNodes,
  moveMenu,
  removeMenuItem,
  setMenuLabel,
  technicalLabel,
} from './xdd/menu';

interface TreeRow {
  node: MenuNode;
  level: number;
  technical: string;
  label: string;
}

/** A meta entry as it is listed in a menu and offered in the object search. */
interface ObjectRow {
  key: string;
  /** Address of the entry in the user interface (as the Localization tab selects it). */
  address: MetaAddress;
  entry: OdEntry;
  isSub: boolean;
  hidden: boolean;
  exportOff: boolean;
  addressText: string;
  name: string;
  label: string;
}

interface ItemRow {
  position: number;
  addressText: string;
  /** Null: the address is not (or no longer) in the user interface. */
  object: ObjectRow | null;
}

/** Number of objects listed in the object search at once. */
const SEARCH_LIMIT = 100;

/** Menu structure of the display: assigns the entries of the user interface (Localization tab) to menus and sub menus. */
@Component({
  selector: 'app-menu-editor',
  standalone: true,
  imports: [FormsModule],
  template: `
    @if (meta(); as meta) {
      @let structure = menu();
      @let current = selectedNode();
      <div class="menus" (dragover)="keepDrag($event)">
        <div class="menus-toolbar">
          <span>Menu structure of <strong>{{ meta.fileName }}</strong></span>
          <span class="spacer"></span>
          <label class="inline">Show
            <select [ngModel]="language" (ngModelChange)="language = $event">
              @for (l of languages(); track l) { <option [value]="l">{{ l }}</option> }
            </select>
          </label>
          <label class="inline" title="Number of sub menu levels below the main menu; applies to Add submenu and to moving menus">Max. depth
            <input type="number" min="1" class="depth" [ngModel]="structure.maxDepth" (ngModelChange)="setMaxDepth($event)" />
          </label>
        </div>

        <div class="menus-body">
          <div class="tree">
            <div class="tree-tools">
              <button type="button" class="quiet" (click)="addSubmenu(current)" [disabled]="!canAdd(current)"
                      [title]="canAdd(current) ? 'Add a sub menu below the selected menu' : 'The maximum depth is reached'">Add submenu</button>
              <button type="button" class="quiet" (click)="rename(current)" title="Edit the labels of the selected menu">Rename</button>
              <button type="button" class="quiet" (click)="deleteMenu(current)" [disabled]="isRoot(current)"
                      title="Delete the selected menu with its sub menus; the objects stay in the user interface">Delete</button>
            </div>
            <div class="scroll">
              @for (row of treeRows(); track row.node.id) {
                <div class="tree-row" [class.selected]="row.node.id === current.id" [class.drop]="dropId === row.node.id"
                     [style.padding-left.rem]="0.3 + row.level * 1.1" [draggable]="!isRoot(row.node)"
                     (click)="select(row.node)" (contextmenu)="openTreeMenu($event, row.node)"
                     (dragstart)="startDrag($event, row.node)" (dragend)="endDrag()"
                     (dragover)="dragOver($event, row.node)" (dragleave)="dragLeave(row.node)" (drop)="drop($event, row.node)">
                  @if (row.node.children.length) {
                    <button type="button" class="twisty" (click)="toggle($event, row.node)" [attr.aria-expanded]="!collapsed.has(row.node.id)"
                            [title]="collapsed.has(row.node.id) ? 'Show the sub menus' : 'Hide the sub menus'">{{ collapsed.has(row.node.id) ? '▸' : '▾' }}</button>
                  } @else {
                    <span class="twisty"></span>
                  }
                  <span class="technical">{{ row.technical }}</span>
                  @if (row.label) { <span class="tree-label">{{ row.label }}</span> }
                  <small class="count" title="Linked objects">{{ row.node.items.length }}</small>
                </div>
              }
            </div>
          </div>

          <div class="detail">
            <div class="detail-head">
              <h3>{{ technicalOf(current) }}</h3>
              <div class="labels">
                @for (l of languages(); track l) {
                  <label class="lang-field">
                    <span class="lang-tag" [class.fallback]="l === fallback()" [title]="l === fallback() ? 'Fallback language' : ''">{{ l }}</span>
                    <input [ngModel]="current.labels[l] || ''" (ngModelChange)="setLabel(current, l, $event)"
                           [placeholder]="l !== fallback() ? (current.labels[fallback()] || '') : 'Label'" [attr.aria-label]="'Label ' + l" />
                  </label>
                }
              </div>
            </div>

            <div class="picker" (click)="$event.stopPropagation()">
              <input class="search" placeholder="Add object… (address, name, text)" [(ngModel)]="search" (focus)="openSearch()"
                     (ngModelChange)="openSearch()" (keydown)="onSearchKey($event)" aria-label="Add object" />
              @if (searchOpen) {
                @let found = candidates();
                <div class="results">
                  <div class="results-scroll">
                    @for (row of found.rows; track row.key; let i = $index) {
                      @let added = isLinked(current, row);
                      <div class="result" [class.active]="i === activeIndex" [class.sub]="row.isSub" [class.off]="row.hidden" [class.added]="added"
                           (click)="clickCandidate($event, row)" [title]="added ? 'Already in this menu' : 'Add to ' + technicalOf(current)">
                        <input type="checkbox" [checked]="marked.has(row.key)" [disabled]="added" (click)="toggleMark($event, row)"
                               title="Select to add several objects at once" [attr.aria-label]="'Select ' + row.addressText" />
                        <span class="address">{{ row.addressText }}</span>
                        <span class="name">{{ row.name }}</span>
                        <span class="text">{{ row.label }}</span>
                        @if (added) { <small>added</small> }
                      </div>
                    } @empty {
                      <span class="hint none">No object matches.</span>
                    }
                  </div>
                  <div class="results-foot">
                    <span class="hint">@if (found.more) { {{ found.more }} more, refine the search. } @else { Click or Enter adds an object. }</span>
                    <span class="spacer"></span>
                    <button type="button" (click)="addMarked()" [disabled]="!marked.size">Add {{ marked.size || '' }} selected</button>
                    <button type="button" class="quiet" (click)="closeSearch()">Close</button>
                  </div>
                </div>
              }
            </div>

            <div class="scroll">
              <table>
                <thead>
                  <tr><th>Address</th><th>Name</th><th class="fw" title="Exported into the firmware (meta.c / meta.h)">FW</th><th class="actions">Actions</th></tr>
                </thead>
                <tbody>
                  @for (row of itemRows(); track row.position) {
                    <tr [class.dangling]="!row.object" [class.off]="row.object?.hidden" (dblclick)="edit(row)">
                      <td>{{ row.addressText }}</td>
                      @if (row.object; as object) {
                        <td>{{ object.label || object.name }}@if (object.label && object.label !== object.name) {<small class="technical-name">{{ object.name }}</small>}</td>
                        <td class="fw">@if (object.exportOff) {<span title="Not exported into the firmware">━</span>} @else {<span title="Exported into the firmware (meta.c / meta.h)">✔</span>}</td>
                      } @else {
                        <td><span class="dangling-tag" title="This address is not (or no longer) in the user interface">dangling</span> not in the user interface</td>
                        <td class="fw"></td>
                      }
                      <td class="actions">
                        <button type="button" class="quiet" (click)="edit(row)" [disabled]="!row.object" title="Edit in the Localization tab" aria-label="Edit">✎</button>
                        <button type="button" class="quiet" (click)="removeItem(row)" title="Remove from this menu (the object stays)" aria-label="Remove">🗑</button>
                      </td>
                    </tr>
                  } @empty {
                    <tr><td colspan="4" class="hint">No objects in this menu. Add them with the search field above.</td></tr>
                  }
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>

      @if (treeMenu; as treeMenu) {
        <div class="menu" [style.left.px]="treeMenu.x" [style.top.px]="treeMenu.y" (click)="$event.stopPropagation()" (contextmenu)="$event.preventDefault()">
          <button type="button" (click)="addSubmenu(treeMenu.node)" [disabled]="!canAdd(treeMenu.node)">Add submenu</button>
          <button type="button" (click)="rename(treeMenu.node)">Rename</button>
          <button type="button" (click)="deleteMenu(treeMenu.node)" [disabled]="isRoot(treeMenu.node)">Delete</button>
        </div>
      }
    } @else {
      <section class="empty">
        <h2>Menu structure</h2>
        <p>Menus and sub menus of the display link to the entries of the <strong>user interface file</strong>.
           Create or open the user interface in the <strong>Localization</strong> tab first.</p>
      </section>
    }
  `,
  styles: [`
    :host { flex: 1; min-height: 0; display: flex; flex-direction: column; }
    .menus { flex: 1; min-height: 0; display: flex; flex-direction: column; border: 1px solid var(--line); background: white; }
    .menus-toolbar { display: flex; align-items: center; gap: 0.6rem; flex-wrap: wrap; padding: 0.4rem 0.6rem; border-bottom: 1px solid var(--line); background: #f7f4ee; font-size: 0.82rem; }
    .spacer { flex: 1; }
    .inline { display: inline-flex; flex-direction: row; align-items: center; gap: 0.35rem; font-size: 0.82rem; color: var(--ink); }
    .inline select, .inline input { width: auto; padding: 0.2rem 0.4rem; }
    .inline input.depth { width: 4rem; }
    .menus-body { flex: 1; min-height: 0; display: grid; grid-template-columns: minmax(240px, 32%) minmax(0, 1fr); }
    .tree { display: flex; flex-direction: column; min-height: 0; border-right: 1px solid var(--line); background: #f7f4ee; }
    .tree-tools { display: flex; gap: 0.3rem; padding: 0.4rem; }
    .tree-tools button { font-size: 0.76rem; padding: 0.15rem 0.55rem; }
    .scroll { flex: 1; min-height: 0; overflow: auto; }
    .tree-row { display: flex; align-items: center; gap: 0.3rem; padding: 0.22rem 0.4rem; border-bottom: 1px solid #ece6db; font-size: 0.82rem; cursor: pointer; user-select: none; -webkit-user-select: none; }
    .tree-row.selected { background: #e4eef8; font-weight: 700; }
    .tree-row.drop { outline: 2px solid var(--teal); outline-offset: -2px; }
    .twisty { flex: none; width: 1.2rem; padding: 0; background: transparent; color: var(--muted); border: 0; border-radius: 3px; font-size: 0.85rem; line-height: 1.2; }
    button.twisty:hover { color: var(--teal); background: rgb(15 110 107 / 12%); }
    .technical { white-space: nowrap; }
    .tree-label { color: var(--muted); font-weight: 400; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .count { margin-left: auto; padding: 0 0.4rem; border-radius: 999px; background: #d6cdbb; color: var(--ink); font-size: 0.68rem; font-weight: 400; }

    .detail { min-height: 0; display: flex; flex-direction: column; }
    .detail-head { display: flex; align-items: center; flex-wrap: wrap; gap: 0.4rem 0.8rem; padding: 0.55rem 0.7rem 0.3rem; }
    .detail-head h3 { margin: 0; font-size: 1rem; white-space: nowrap; }
    .labels { flex: 1; display: grid; grid-template-columns: repeat(auto-fit, minmax(11rem, 1fr)); gap: 0.4rem; min-width: 11rem; }
    .lang-field { display: flex; flex-direction: row; min-width: 0; border: 1px solid var(--line); border-radius: 4px; background: white; }
    .lang-field:focus-within { border-color: var(--teal); box-shadow: 0 0 0 2px rgb(15 110 107 / 18%); }
    .lang-tag { flex: none; width: 2.1rem; display: flex; justify-content: center; align-items: center; font-size: 0.7rem; font-weight: 600; color: var(--muted); background: #f3efe6; border-right: 1px solid var(--line); border-radius: 3px 0 0 3px; }
    .lang-tag.fallback { color: var(--teal); }
    .lang-field input { flex: 1; min-width: 0; width: auto; border: 0; border-radius: 0 3px 3px 0; background: transparent; padding: 0.3rem 0.45rem; font-size: 0.86rem; outline: none; }
    .lang-field ::placeholder { color: #a9a294; font-style: italic; }

    .picker { position: relative; padding: 0.3rem 0.7rem 0.5rem; border-bottom: 1px solid var(--line); }
    .search { width: 100%; font-size: 0.82rem; padding: 0.25rem 0.45rem; }
    .results { position: absolute; left: 0.7rem; right: 0.7rem; top: calc(100% - 0.4rem); z-index: 30; display: flex; flex-direction: column; max-height: 22rem; background: white; border: 1px solid #c8c2b6; box-shadow: 0 6px 18px rgb(28 36 34 / 18%); }
    .results-scroll { flex: 1; min-height: 0; overflow: auto; display: flex; flex-direction: column; }
    .result { display: flex; align-items: baseline; gap: 0.5rem; padding: 0.18rem 0.5rem; border-bottom: 1px solid #ece6db; font-size: 0.8rem; cursor: pointer; }
    .result:hover, .result.active { background: #e4eef8; }
    .result.added { color: #9b9588; cursor: default; }
    .result.off { font-style: italic; }
    .result input { width: auto; flex: none; align-self: center; }
    .result .address { flex: none; width: 5.2rem; white-space: nowrap; }
    .result.sub .address { padding-left: 0.8rem; }
    .result .name { flex: 1; min-width: 0; }
    .result .text { flex: 1; min-width: 0; color: var(--muted); }
    .result small { color: var(--muted); }
    .none { padding: 0.4rem 0.5rem; font-size: 0.8rem; }
    .results-foot { display: flex; align-items: center; gap: 0.4rem; padding: 0.3rem 0.5rem; border-top: 1px solid var(--line); background: #f7f4ee; font-size: 0.76rem; }
    .results-foot button { font-size: 0.78rem; padding: 0.15rem 0.55rem; }

    table { border-collapse: collapse; width: 100%; font-size: 0.8rem; margin-top: 0; }
    th, td { border-bottom: 1px solid #ece6db; padding: 0.2rem 0.5rem; text-align: left; vertical-align: middle; }
    thead th { position: sticky; top: 0; background: #efe9de; z-index: 1; }
    th:first-child { width: 7rem; }
    .fw { width: 2.6rem; text-align: center; }
    .actions { width: 5.5rem; white-space: nowrap; }
    td.actions button { padding: 0.05rem 0.4rem; font-size: 0.85rem; }
    tbody tr { user-select: none; -webkit-user-select: none; }
    tr.off td { color: #9b9588; font-style: italic; }
    tr.dangling td { color: #a86200; }
    .dangling-tag { margin-right: 0.4rem; padding: 0 0.35rem; border: 1px solid #e3c79a; border-radius: 3px; background: #fff6e3; font-size: 0.7rem; }
    .technical-name { margin-left: 0.5rem; color: var(--muted); }
    td.hint { padding: 0.6rem 0.5rem; }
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

  readonly meta = computed(() => this.store.metaOf(this.device()));
  /** Languages as set in the Localization tab. */
  readonly languages = computed(() => {
    const meta = this.meta();
    const list = meta ? languagesOf(meta.document) : [];
    return list.length ? list : ['en'];
  });
  readonly fallback = computed(() => {
    const meta = this.meta();
    return meta ? fallbackOf(meta.document) || this.languages()[0] : 'en';
  });
  /** Entries of the user interface by the address a menu item stores. */
  private readonly objects = computed(() => {
    const meta = this.meta();
    const rows = new Map<string, ObjectRow>();
    for (const { address, object, sub } of meta ? metaEntries(meta.document) : []) {
      const entry = sub ?? object;
      const key = formatMetaAddress(menuItemAddress(meta!.document, address));
      rows.set(key, {
        key,
        address,
        entry,
        isSub: sub != null,
        hidden: isHidden(object, sub),
        exportOff: isExportOff(entry) || (sub != null && isExportOff(object)),
        addressText: key,
        name: entry.name,
        label: '',
      });
    }
    return rows;
  });

  language = '';
  selectedId = ROOT_MENU_ID;
  /** Ids of the menus whose sub menus are folded away. */
  collapsed = new Set<string>();
  /** Context menu of the tree (right click): position and menu. */
  treeMenu: { x: number; y: number; node: MenuNode } | null = null;

  search = '';
  searchOpen = false;
  /** Objects ticked in the search results, to add several at once. */
  marked = new Set<string>();
  activeIndex = 0;

  /** Menu being dragged in the tree, and the menu it would be dropped on. */
  private dragId: string | null = null;
  dropId: string | null = null;

  private seenMeta: DeviceDocument | null = null;

  constructor() {
    effect(() => {
      const meta = this.meta();
      const languages = this.languages();
      untracked(() => {
        if (meta?.document !== this.seenMeta) {
          this.seenMeta = meta?.document ?? null;
          this.selectedId = ROOT_MENU_ID;
          this.collapsed = new Set<string>();
          this.language = this.fallback();
          this.closeSearch();
        }
        if (!languages.includes(this.language)) {
          this.language = this.fallback();
        }
      });
    });
  }

  // -------------------------------------------------------------------------------- tree

  /** Menu structure of the user interface; an unused one is created on first use and only saved once it has content. */
  menu(): MenuStructure {
    const document = this.meta()!.document;
    document.menu ??= createMenu();
    return document.menu;
  }

  selectedNode(): MenuNode {
    const menu = this.menu();
    return findMenu(menu, this.selectedId) ?? menu.root;
  }

  treeRows(): TreeRow[] {
    const menu = this.menu();
    const rows: TreeRow[] = [];
    const walk = (node: MenuNode, level: number) => {
      rows.push({ node, level, technical: technicalLabel(menu, node), label: menuDisplayLabel(node, this.language, this.fallback()) });
      if (!this.collapsed.has(node.id)) {
        node.children.forEach((child) => walk(child, level + 1));
      }
    };
    walk(menu.root, 0);
    return rows;
  }

  technicalOf(node: MenuNode): string {
    return technicalLabel(this.menu(), node);
  }

  isRoot(node: MenuNode): boolean {
    return node.parentId == null;
  }

  canAdd(node: MenuNode): boolean {
    return canAddSubmenu(this.menu(), node);
  }

  select(node: MenuNode): void {
    if (this.selectedId !== node.id) {
      this.selectedId = node.id;
      this.marked.clear();
      this.activeIndex = 0;
    }
  }

  toggle(event: Event, node: MenuNode): void {
    event.stopPropagation();
    if (this.collapsed.delete(node.id)) {
      return;
    }
    this.collapsed.add(node.id);
    // a selected sub menu that was just folded away hands the selection to the folded menu
    const menu = this.menu();
    for (let at = findMenu(menu, this.selectedNode().parentId); at; at = findMenu(menu, at.parentId)) {
      if (at === node) {
        this.select(node);
      }
    }
  }

  setMaxDepth(value: number | string): void {
    const depth = Math.floor(Number(value));
    if (!Number.isFinite(depth) || depth < 1 || depth === this.menu().maxDepth) {
      return;
    }
    this.menu().maxDepth = depth;
    this.touch();
  }

  addSubmenu(parent: MenuNode): void {
    this.treeMenu = null;
    const node = addSubmenu(this.menu(), parent.id);
    if (!node) {
      return;
    }
    this.collapsed.delete(parent.id);
    this.select(node);
    this.touch();
    this.focusLabel();
  }

  /** Rename edits the labels per language; the technical label follows the place in the tree. */
  rename(node: MenuNode): void {
    this.treeMenu = null;
    this.select(node);
    this.focusLabel();
  }

  private focusLabel(): void {
    setTimeout(() => {
      const field = this.host.nativeElement.querySelector<HTMLInputElement>('.labels input');
      field?.focus();
      field?.select();
    });
  }

  setLabel(node: MenuNode, language: string, label: string): void {
    setMenuLabel(node, language, label);
    this.touch();
  }

  async deleteMenu(node: MenuNode): Promise<void> {
    this.treeMenu = null;
    if (this.isRoot(node)) {
      return;
    }
    const menu = this.menu();
    const subMenus = menuNodes({ ...menu, root: node }).length - 1;
    const question = `Delete ${technicalLabel(menu, node)}${subMenus ? ` with its ${subMenus} sub menu${subMenus > 1 ? 's' : ''}` : ''}? `
      + 'The linked objects stay in the user interface.';
    if (!(await this.dialogs.confirm(question))) {
      return;
    }
    const parentId = node.parentId;
    if (deleteMenu(menu, node.id)) {
      if (!findMenu(menu, this.selectedId)) {
        this.selectedId = parentId ?? ROOT_MENU_ID;
      }
      this.touch();
    }
  }

  openTreeMenu(event: MouseEvent, node: MenuNode): void {
    event.preventDefault();
    event.stopPropagation();
    this.select(node);
    this.closeSearch();
    this.treeMenu = { x: event.clientX, y: event.clientY, node };
  }

  @HostListener('document:click')
  closePopups(): void {
    this.treeMenu = null;
    this.closeSearch();
  }

  // -------------------------------------------------------------------------------- drag and drop

  startDrag(event: DragEvent, node: MenuNode): void {
    if (this.isRoot(node)) {
      event.preventDefault();
      return;
    }
    this.dragId = node.id;
    event.dataTransfer?.setData('text/plain', technicalLabel(this.menu(), node));
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move';
    }
  }

  endDrag(): void {
    this.dragId = null;
    this.dropId = null;
  }

  /** While a menu is dragged the app must not take it for a file dropped onto the window. */
  keepDrag(event: DragEvent): void {
    if (this.dragId) {
      event.stopPropagation();
    }
  }

  dragOver(event: DragEvent, target: MenuNode): void {
    if (!this.dragId || !canMoveMenu(this.menu(), this.dragId, target.id)) {
      return;
    }
    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = 'move';
    }
    this.dropId = target.id;
  }

  dragLeave(target: MenuNode): void {
    if (this.dropId === target.id) {
      this.dropId = null;
    }
  }

  drop(event: DragEvent, target: MenuNode): void {
    const id = this.dragId;
    this.endDrag();
    if (!id) {
      return; // not a menu, e.g. a file: the app handles it
    }
    event.preventDefault();
    event.stopPropagation();
    if (moveMenu(this.menu(), id, target.id)) {
      this.collapsed.delete(target.id);
      this.selectedId = id;
      this.touch();
    }
  }

  // -------------------------------------------------------------------------------- objects of the selected menu

  private objectRow(row: ObjectRow): ObjectRow {
    return { ...row, label: displayText(row.entry, 'label', this.language, this.fallback()) };
  }

  itemRows(): ItemRow[] {
    const document = this.meta()!.document;
    const objects = this.objects();
    return this.selectedNode().items.map((item, position) => {
      const key = formatMetaAddress(menuItemAddress(document, item));
      const object = objects.get(key);
      return { position, addressText: key, object: object ? this.objectRow(object) : null };
    });
  }

  removeItem(row: ItemRow): void {
    if (removeMenuItem(this.selectedNode(), row.position)) {
      this.touch();
    }
  }

  /** Shows the entry in the Localization tab. */
  edit(row: ItemRow): void {
    const meta = this.meta();
    if (!meta || !row.object) {
      return;
    }
    this.link.requestMetaSelection(meta.document, row.object.address.index, row.object.address.sub);
    this.showMeta.emit();
  }

  // -------------------------------------------------------------------------------- object search

  /** Objects matching the search text by address, name or a text in any language. */
  candidates(): { rows: ObjectRow[]; more: number } {
    const filter = this.search.trim().toLowerCase();
    const all = [...this.objects().values()].filter((row) => !filter || row.addressText.toLowerCase().includes(filter)
      || row.name.toLowerCase().includes(filter) || Object.values(row.entry.texts).some((text) => text.toLowerCase().includes(filter)));
    return { rows: all.slice(0, SEARCH_LIMIT).map((row) => this.objectRow(row)), more: Math.max(0, all.length - SEARCH_LIMIT) };
  }

  isLinked(node: MenuNode, row: ObjectRow): boolean {
    return hasMenuItem(this.meta()!.document, node, row.address);
  }

  openSearch(): void {
    this.searchOpen = true;
    this.activeIndex = 0;
    this.treeMenu = null;
  }

  closeSearch(): void {
    this.searchOpen = false;
    this.marked.clear();
    this.activeIndex = 0;
  }

  toggleMark(event: Event, row: ObjectRow): void {
    event.stopPropagation();
    if (!this.marked.delete(row.key)) {
      this.marked.add(row.key);
    }
  }

  /** Click adds the object; Ctrl+click only ticks it, to add several at once. */
  clickCandidate(event: MouseEvent, row: ObjectRow): void {
    if (event.ctrlKey || event.metaKey) {
      if (!this.isLinked(this.selectedNode(), row)) {
        this.toggleMark(event, row);
      }
      return;
    }
    this.addObjects([row]);
  }

  addMarked(): void {
    const objects = this.objects();
    this.addObjects([...this.marked].map((key) => objects.get(key)).filter((row): row is ObjectRow => !!row));
    this.marked.clear();
  }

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
    const rows = this.candidates().rows;
    if (event.key === 'Enter') {
      if (this.marked.size) {
        this.addMarked();
      } else if (rows[this.activeIndex]) {
        this.addObjects([rows[this.activeIndex]]);
      }
      return;
    }
    this.activeIndex = Math.max(0, Math.min(rows.length - 1, this.activeIndex + (event.key === 'ArrowDown' ? 1 : -1)));
    setTimeout(() => this.host.nativeElement.querySelector('.result.active')?.scrollIntoView({ block: 'nearest' }));
  }

  /** Links objects in the selected menu; objects it links already are left out. */
  private addObjects(rows: ObjectRow[]): void {
    const document = this.meta()!.document;
    const node = this.selectedNode();
    const added = rows.filter((row) => addMenuItem(document, node, row.address)).length;
    if (added) {
      this.touch();
    }
  }

  private touch(): void {
    const meta = this.meta();
    if (meta) {
      this.store.touch(meta.id);
    }
  }
}
