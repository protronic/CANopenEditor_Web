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
import {
  MenuNode,
  MenuStructure,
  ROOT_MENU_ID,
  addMenuItem,
  addSubmenu,
  canAddSubmenu,
  canMoveMenu,
  createMenuStructure,
  findMenu,
  menuNodes,
  moveMenu,
  removeMenu,
  removeMenuItem,
} from './xdd/menu';
import { MetaAddress, displayText, entryAt, fallbackOf, formatMetaAddress, isExportOff, isHidden, languagesOf, metaEntries } from './xdd/meta';

interface TreeRow {
  node: MenuNode;
  /** 0 for the main menu. */
  level: number;
  label: string;
}

interface ItemRow {
  address: MetaAddress;
  addressText: string;
  /** Label in the shown language, else the name of the entry. */
  label: string;
  name: string;
  exportOff: boolean;
  /** The user interface has no entry at this address (any more). */
  dangling: boolean;
}

interface Candidate {
  key: string;
  entry: OdEntry;
  address: MetaAddress;
  name: string;
  label: string;
  hidden: boolean;
  isSub: boolean;
}

/** Number of search results listed at once. */
const MAX_CANDIDATES = 200;

/** Menu structure of a user interface: menus and sub menus that link to its entries, see xdd/menu.ts. */
@Component({
  selector: 'app-menu-editor',
  standalone: true,
  imports: [FormsModule],
  template: `
    @if (meta(); as meta) {
      @let structure = menu();
      @let current = selected();
      <div class="ms">
        <div class="ms-toolbar">
          <span>Menu structure of <strong>{{ meta.fileName }}</strong></span>
          <span class="ms-spacer"></span>
          <label class="ms-inline">Show
            <select [ngModel]="language" (ngModelChange)="language = $event">
              @for (l of languages(); track l) { <option [value]="l">{{ l }}</option> }
            </select>
          </label>
          <label class="ms-inline" title="Maximum number of menu levels; the main menu is level 1">Max. depth
            <input type="number" min="1" class="depth" [ngModel]="structure.maxDepth" (ngModelChange)="setMaxDepth($event)" />
          </label>
        </div>

        <div class="ms-body">
          <div class="ms-tree">
            <div class="ms-tools">
              <button type="button" class="quiet" (click)="addSub(current.id)" [disabled]="!canAdd(current.id)"
                      [title]="canAdd(current.id) ? 'Add a sub menu to the selected menu' : 'Maximum depth reached'">Add submenu</button>
              <button type="button" class="quiet" (click)="rename(current.id)">Rename</button>
              <button type="button" class="quiet" (click)="remove(current.id)" [disabled]="current.parentId === null">Delete</button>
            </div>
            <div class="ms-scroll">
              @for (row of treeRows(); track row.node.id) {
                <div class="node" [class.selected]="row.node.id === current.id" [class.drop]="dropId === row.node.id"
                     [style.padding-left.rem]="0.3 + row.level * 1.1" [draggable]="row.node.parentId !== null"
                     (click)="select(row.node.id)" (contextmenu)="openContext($event, row.node)"
                     (dragstart)="dragStart($event, row.node)" (dragover)="dragOver($event, row.node)"
                     (dragleave)="dragLeave(row.node)" (drop)="drop($event, row.node)" (dragend)="dragEnd()">
                  @if (row.node.children.length) {
                    <button type="button" class="twisty" (click)="toggle($event, row.node)" [attr.aria-expanded]="!collapsed.has(row.node.id)"
                            [title]="collapsed.has(row.node.id) ? 'Show the sub menus' : 'Hide the sub menus'">{{ collapsed.has(row.node.id) ? '▸' : '▾' }}</button>
                  } @else {
                    <span class="twisty"></span>
                  }
                  <span class="node-name">{{ row.node.name }}</span>
                  @if (row.label) { <span class="node-label">{{ row.label }}</span> }
                  <small class="count" title="Linked objects">{{ row.node.items.length }}</small>
                </div>
              }
            </div>
          </div>

          <div class="ms-detail">
            <div class="ms-head">
              <label class="ms-inline">Name
                <input class="menu-name" [ngModel]="current.name" (ngModelChange)="setName(current, $event)" aria-label="Technical label" />
              </label>
              @for (l of languages(); track l) {
                <div class="lang-field">
                  <span class="lang-tag" [class.fallback]="l === fallback()" [title]="l === fallback() ? 'Fallback language' : ''">{{ l }}</span>
                  <input [ngModel]="current.labels[l] || ''" (ngModelChange)="setLabel(current, l, $event)"
                         [placeholder]="l !== fallback() ? (current.labels[fallback()] || '') : ''" [attr.aria-label]="'Label ' + l" />
                </div>
              }
            </div>

            <div class="picker" (click)="$event.stopPropagation()">
              <input class="search" placeholder="Add object… (address, name, text)" [(ngModel)]="search" (ngModelChange)="activeIndex = 0"
                     (focus)="pickerOpen = true" (click)="pickerOpen = true" (keydown)="onSearchKey($event)" />
              @if (marked.size) {
                <button type="button" (click)="addMarked()">Add {{ marked.size }} selected</button>
              }
              @if (pickerOpen) {
                @let found = candidates();
                <div class="results">
                  @for (candidate of found.slice(0, maxCandidates); track candidate.key; let i = $index) {
                    <div class="result" [class.active]="i === activeIndex" [class.linked]="isLinked(candidate)" [class.sub]="candidate.isSub" [class.off]="candidate.hidden"
                         (mousedown)="$event.preventDefault()" (click)="clickCandidate($event, candidate)"
                         [title]="isLinked(candidate) ? 'Already in this menu' : 'Add to ' + current.name + ' (Ctrl+click or the check box: select several)'">
                      <input type="checkbox" [checked]="marked.has(candidate.key)" [disabled]="isLinked(candidate)"
                             (click)="mark($event, candidate)" aria-label="Select" />
                      <span class="result-address">{{ candidate.key }}</span>
                      <span class="result-name">{{ candidate.name }}</span>
                      <span class="result-label">{{ candidate.label }}</span>
                      @if (isLinked(candidate)) { <small class="tag">added</small> }
                    </div>
                  } @empty {
                    <span class="hint none">No object found.</span>
                  }
                  @if (found.length > maxCandidates) {
                    <span class="hint none">{{ found.length - maxCandidates }} more: narrow the search.</span>
                  }
                </div>
              }
            </div>

            <div class="ms-scroll">
              <table>
                <thead><tr><th>Address</th><th>Name</th><th class="fw" title="Exported into the firmware (meta.c / meta.h)">FW</th><th class="actions">Actions</th></tr></thead>
                <tbody>
                  @for (item of itemRows(); track item.addressText) {
                    <tr [class.dangling]="item.dangling" (dblclick)="edit(item)">
                      <td>{{ item.addressText }}</td>
                      <td>
                        @if (item.dangling) {
                          <span class="tag warn" title="The user interface has no entry at this address">dangling</span>
                        } @else {
                          {{ item.label }}@if (item.name !== item.label) {<small class="tech">{{ item.name }}</small>}
                        }
                      </td>
                      <td class="fw">
                        @if (!item.dangling) {
                          @if (item.exportOff) {<span class="fw-none" title="Not exported into the firmware">━</span>}@else{<span class="fw-check" title="Exported into the firmware (meta.c / meta.h)">✔</span>}
                        }
                      </td>
                      <td class="actions">
                        <button type="button" class="quiet" (click)="edit(item)" [disabled]="item.dangling" title="Edit the texts in Localization" aria-label="Edit">✎</button>
                        <button type="button" class="quiet" (click)="removeItem(item)" title="Remove from this menu (the object stays)" aria-label="Remove from this menu">🗑</button>
                      </td>
                    </tr>
                  } @empty {
                    <tr><td colspan="4" class="hint">No objects in {{ current.name }}. Add them with the search field above.</td></tr>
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
        <p>Menus and sub menus arrange the entries of the user interface for the display. They are kept in the
           <strong>user interface file</strong> (.xui): create or open one in the tab <em>Localization</em> first.</p>
        <div class="actions">
          <button type="button" (click)="showMeta.emit()">Go to Localization</button>
        </div>
      </section>
    }

    @if (context; as context) {
      <div class="menu" [style.left.px]="context.x" [style.top.px]="context.y" (click)="$event.stopPropagation()" (contextmenu)="$event.preventDefault()">
        <button type="button" (click)="addSub(context.id)" [disabled]="!canAdd(context.id)">Add submenu</button>
        <button type="button" (click)="rename(context.id)">Rename</button>
        <button type="button" (click)="remove(context.id)" [disabled]="context.id === rootId">Delete</button>
      </div>
    }
  `,
  styles: [`
    :host { flex: 1; min-height: 0; display: flex; flex-direction: column; }
    .ms { flex: 1; min-height: 0; display: flex; flex-direction: column; border: 1px solid var(--line); background: white; }
    .ms-toolbar { display: flex; align-items: center; gap: 0.6rem; flex-wrap: wrap; padding: 0.4rem 0.6rem; border-bottom: 1px solid var(--line); background: #f7f4ee; font-size: 0.82rem; }
    .ms-spacer { flex: 1; }
    .ms-inline { display: inline-flex; flex-direction: row; align-items: center; gap: 0.35rem; font-size: 0.82rem; color: var(--ink); }
    .ms-inline select, .ms-inline input { width: auto; padding: 0.2rem 0.4rem; font-size: 0.82rem; }
    .ms-inline input.depth { width: 4rem; }
    .ms-body { flex: 1; min-height: 0; display: grid; grid-template-columns: minmax(240px, 32%) minmax(0, 1fr); }
    .ms-tree { display: flex; flex-direction: column; min-height: 0; border-right: 1px solid var(--line); background: #f7f4ee; }
    .ms-tools { display: flex; gap: 0.3rem; padding: 0.4rem; }
    .ms-tools button { font-size: 0.76rem; padding: 0.15rem 0.55rem; }
    .ms-scroll { flex: 1; min-height: 0; overflow: auto; }
    .node { display: flex; align-items: center; gap: 0.3rem; padding: 0.22rem 0.5rem 0.22rem 0.3rem; border-bottom: 1px solid #ece6db; font-size: 0.82rem; cursor: pointer; user-select: none; -webkit-user-select: none; }
    .node.selected { background: #e4eef8; font-weight: 700; }
    .node.drop { outline: 2px dashed var(--teal); outline-offset: -2px; }
    .twisty { flex: none; width: 1.2rem; padding: 0; background: transparent; color: var(--muted); border: 0; border-radius: 3px; font-size: 0.85rem; line-height: 1.2; }
    button.twisty:hover { color: var(--teal); background: rgb(15 110 107 / 12%); }
    .node-name { white-space: nowrap; }
    .node-label { color: var(--muted); font-weight: 400; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .count { margin-left: auto; padding: 0 0.4rem; border-radius: 999px; background: #d6cdbb; color: var(--ink); font-size: 0.68rem; font-weight: 400; }

    .ms-detail { min-height: 0; display: flex; flex-direction: column; }
    .ms-head { display: flex; flex-wrap: wrap; align-items: center; gap: 0.4rem 0.6rem; padding: 0.5rem 0.6rem; border-bottom: 1px solid var(--line); }
    .ms-head .menu-name { width: 11rem; }
    .lang-field { display: flex; min-width: 0; flex: 1 1 12rem; max-width: 22rem; border: 1px solid var(--line); border-radius: 4px; background: white; }
    .lang-field:focus-within { border-color: var(--teal); box-shadow: 0 0 0 2px rgb(15 110 107 / 18%); }
    .lang-tag { flex: none; width: 2.1rem; display: flex; justify-content: center; align-items: center; font-size: 0.7rem; font-weight: 600; color: var(--muted); background: #f3efe6; border-right: 1px solid var(--line); border-radius: 3px 0 0 3px; }
    .lang-tag.fallback { color: var(--teal); }
    .lang-field input { flex: 1; min-width: 0; width: auto; border: 0; border-radius: 0 3px 3px 0; background: transparent; padding: 0.25rem 0.45rem; font-size: 0.84rem; outline: none; }
    .lang-field ::placeholder { color: #a9a294; font-style: italic; }

    .picker { position: relative; display: flex; gap: 0.4rem; padding: 0.4rem 0.6rem; border-bottom: 1px solid var(--line); background: #f7f4ee; }
    .picker .search { flex: 1; min-width: 0; width: auto; font-size: 0.82rem; padding: 0.25rem 0.45rem; }
    .picker button { font-size: 0.8rem; padding: 0.2rem 0.6rem; white-space: nowrap; }
    .results { position: absolute; left: 0.6rem; right: 0.6rem; top: 100%; z-index: 5; max-height: 20rem; overflow: auto; display: flex; flex-direction: column; background: white; border: 1px solid #c8c2b6; box-shadow: 0 6px 18px rgb(28 36 34 / 18%); }
    .result { display: flex; align-items: baseline; gap: 0.5rem; padding: 0.2rem 0.5rem; font-size: 0.8rem; cursor: pointer; border-bottom: 1px solid #f1ece2; }
    .result input { width: auto; margin: 0; align-self: center; }
    .result.sub .result-address { padding-left: 0.8rem; }
    .result.active { background: #e4eef8; }
    .result:hover { background: #eef4fb; }
    .result.linked { color: #9b9588; cursor: default; }
    .result.off { font-style: italic; }
    .result-address { flex: none; width: 6.4rem; font-variant-numeric: tabular-nums; }
    .result-name { flex: 1 1 40%; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .result-label { flex: 1 1 40%; min-width: 0; color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .none { padding: 0.3rem 0.5rem; font-size: 0.8rem; }
    .tag { padding: 0 0.35rem; border: 1px solid #cfc7b7; border-radius: 3px; font-size: 0.66rem; font-style: normal; color: #8a8478; }
    .tag.warn { border-color: #e3c79a; background: #fff6e3; color: #7a4a00; font-size: 0.72rem; }

    table { border-collapse: collapse; width: 100%; font-size: 0.8rem; margin-top: 0; }
    th, td { border-bottom: 1px solid #ece6db; padding: 0.2rem 0.5rem; text-align: left; vertical-align: middle; }
    thead th { position: sticky; top: 0; background: #efe9de; z-index: 1; }
    th:first-child { width: 7rem; }
    th.fw, td.fw { width: 2.6rem; text-align: center; }
    th.actions, td.actions { width: 5.4rem; white-space: nowrap; }
    td.actions button { padding: 0.05rem 0.4rem; font-size: 0.85rem; }
    tbody tr { user-select: none; -webkit-user-select: none; }
    tr.dangling td { color: #9b9588; font-style: italic; }
    .tech { margin-left: 0.5rem; color: var(--muted); }
    .fw-check { color: var(--teal); }
    .fw-none { color: #9b9588; }
    td.hint { padding: 0.6rem; }
  `],
})
export class MenuEditorComponent {
  /** Device whose tab shows the editor: an object dictionary or a meta project. */
  readonly device = input.required<OpenDevice>();
  /** Asks the app to show the Localization tab of the device. */
  readonly showMeta = output<void>();

  readonly rootId = ROOT_MENU_ID;
  readonly maxCandidates = MAX_CANDIDATES;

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
    return meta ? fallbackOf(meta.document) || this.languages()[0] : 'en';
  });

  language = '';
  selectedId = ROOT_MENU_ID;
  /** Ids of the menus whose sub menus are folded away. */
  collapsed = new Set<number>();
  /** Context menu of the tree (right click): position and menu. */
  context: { x: number; y: number; id: number } | null = null;
  /** Menu being dragged and the menu it would be dropped on. */
  dragId: number | null = null;
  dropId: number | null = null;

  search = '';
  pickerOpen = false;
  /** Keys of the search results ticked to be added together. */
  marked = new Set<string>();
  activeIndex = 0;

  private seenMeta: DeviceDocument | null = null;
  private candidateCache: { key: string; list: Candidate[] } = { key: '', list: [] };
  private linkedCache: { key: string; entries: Set<OdEntry> } = { key: '', entries: new Set() };

  constructor() {
    effect(() => {
      const meta = this.meta();
      const languages = this.languages();
      untracked(() => {
        if (meta?.document !== this.seenMeta) {
          this.seenMeta = meta?.document ?? null;
          this.selectedId = ROOT_MENU_ID;
          this.collapsed = new Set<number>();
          this.closePicker();
          this.search = '';
        }
        if (!languages.includes(this.language)) {
          this.language = this.fallback();
        }
      });
    });
  }

  // -------------------------------------------------------------------------------- tree

  /** Menu structure of the user interface; a new one is only written to the file once something was entered. */
  menu(): MenuStructure {
    const document = this.meta()!.document;
    return document.menu ??= createMenuStructure();
  }

  selected(): MenuNode {
    const menu = this.menu();
    return findMenu(menu, this.selectedId) ?? menu.root;
  }

  treeRows(): TreeRow[] {
    const rows: TreeRow[] = [];
    const visit = (node: MenuNode, level: number) => {
      rows.push({ node, level, label: node.labels[this.language] || node.labels[this.fallback()] || '' });
      if (!this.collapsed.has(node.id)) {
        node.children.forEach((child) => visit(child, level + 1));
      }
    };
    visit(this.menu().root, 0);
    return rows;
  }

  select(id: number): void {
    if (id !== this.selectedId) {
      this.selectedId = id;
      this.closePicker();
    }
  }

  toggle(event: Event, node: MenuNode): void {
    event.stopPropagation();
    if (this.collapsed.delete(node.id)) {
      return;
    }
    this.collapsed.add(node.id);
    // a selected sub menu that was just folded away hands the selection to this menu
    if (this.selectedId !== node.id && menuNodes({ ...this.menu(), root: node }).some((child) => child.id === this.selectedId)) {
      this.select(node.id);
    }
  }

  openContext(event: MouseEvent, node: MenuNode): void {
    event.preventDefault();
    event.stopPropagation();
    this.select(node.id);
    this.context = { x: event.clientX, y: event.clientY, id: node.id };
  }

  @HostListener('document:click')
  closePopups(): void {
    this.context = null;
    this.closePicker();
  }

  canAdd(id: number): boolean {
    return canAddSubmenu(this.menu(), id);
  }

  addSub(parentId: number): void {
    this.context = null;
    const node = addSubmenu(this.menu(), parentId);
    if (!node) {
      return;
    }
    this.collapsed.delete(parentId);
    this.select(node.id);
    this.touch();
    this.focusName();
  }

  /** The names of the selected menu are edited in place: technical label and label per language. */
  rename(id: number): void {
    this.context = null;
    this.select(id);
    this.focusName();
  }

  private focusName(): void {
    setTimeout(() => {
      const input = this.host.nativeElement.querySelector<HTMLInputElement>('.menu-name');
      input?.focus();
      input?.select();
    });
  }

  async remove(id: number): Promise<void> {
    this.context = null;
    const menu = this.menu();
    const node = findMenu(menu, id);
    if (!node || node.parentId == null) {
      return;
    }
    const subs = menuNodes({ ...menu, root: node }).length - 1;
    const what = subs ? `"${node.name}" and its ${subs} sub menu${subs > 1 ? 's' : ''}` : `"${node.name}"`;
    if (!(await this.dialogs.confirm(`Delete ${what}? The linked objects stay in the user interface.`))) {
      return;
    }
    const parentId = node.parentId;
    if (removeMenu(menu, id)) {
      if (!findMenu(menu, this.selectedId)) {
        this.select(parentId);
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
    const depth = Math.floor(Number(value));
    if (!(depth >= 1) || depth === this.menu().maxDepth) {
      return;
    }
    this.menu().maxDepth = depth;
    this.touch();
  }

  // -------------------------------------------------------------------------------- drag & drop in the tree

  dragStart(event: DragEvent, node: MenuNode): void {
    this.dragId = node.id;
    event.dataTransfer?.setData('text/plain', node.name);
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move';
    }
  }

  dragOver(event: DragEvent, node: MenuNode): void {
    if (this.dragId != null && canMoveMenu(this.menu(), this.dragId, node.id)) {
      event.preventDefault(); // allows the drop
      this.dropId = node.id;
    }
  }

  dragLeave(node: MenuNode): void {
    if (this.dropId === node.id) {
      this.dropId = null;
    }
  }

  drop(event: DragEvent, node: MenuNode): void {
    event.preventDefault();
    if (this.dragId != null && moveMenu(this.menu(), this.dragId, node.id)) {
      this.collapsed.delete(node.id);
      this.touch();
    }
    this.dragEnd();
  }

  dragEnd(): void {
    this.dragId = null;
    this.dropId = null;
  }

  // -------------------------------------------------------------------------------- objects of the selected menu

  itemRows(): ItemRow[] {
    const document = this.meta()!.document;
    return this.selected().items.map((address) => {
      const entry = entryAt(document, address);
      const object = document.objects.find((candidate) => candidate.index === address.index);
      const label = displayText(entry, 'label', this.language, this.fallback());
      return {
        address,
        addressText: formatMetaAddress(address),
        label: label || entry?.name || '',
        name: entry?.name ?? '',
        exportOff: !!entry && (isExportOff(entry) || (!!object && object !== entry && isExportOff(object))),
        dangling: !entry,
      };
    });
  }

  removeItem(item: ItemRow): void {
    if (removeMenuItem(this.selected(), item.address)) {
      this.touch();
    }
  }

  /** Shows exactly this entry in the Localization tab. */
  edit(item: ItemRow): void {
    const meta = this.meta();
    if (!meta || item.dangling) {
      return;
    }
    this.link.requestMetaSelection(meta.document, item.address);
    this.showMeta.emit();
  }

  // -------------------------------------------------------------------------------- search and add

  /** Entries of the user interface that match the search text (address, name, texts of all languages). */
  candidates(): Candidate[] {
    const meta = this.meta();
    if (!meta) {
      return [];
    }
    const filter = this.search.trim().toLowerCase();
    const key = [meta.id, meta.revision, filter, this.language, this.fallback()].join('|');
    if (this.candidateCache.key === key) {
      return this.candidateCache.list;
    }
    const list: Candidate[] = [];
    for (const { address, object, sub } of metaEntries(meta.document)) {
      const entry = sub ?? object;
      // a VAR is linked without sub-index ("0x2000"), a sub entry with it ("0x2000:01")
      const linkAddress: MetaAddress = sub ? address : { index: address.index, sub: null };
      const text = formatMetaAddress(linkAddress);
      if (filter && !(text.toLowerCase().includes(filter) || entry.name.toLowerCase().includes(filter)
        || Object.values(entry.texts).some((value) => value.toLowerCase().includes(filter)))) {
        continue;
      }
      list.push({
        key: text,
        entry,
        address: linkAddress,
        name: entry.name,
        label: displayText(entry, 'label', this.language, this.fallback()),
        hidden: isHidden(object, sub),
        isSub: sub != null,
      });
    }
    this.candidateCache = { key, list };
    return list;
  }

  /** True if the entry is linked in the selected menu already. */
  isLinked(candidate: Candidate): boolean {
    const meta = this.meta()!;
    const key = `${meta.id}|${meta.revision}|${this.selected().id}`;
    if (this.linkedCache.key !== key) {
      const entries = this.selected().items.map((item) => entryAt(meta.document, item)).filter((entry): entry is OdEntry => !!entry);
      this.linkedCache = { key, entries: new Set(entries) };
    }
    return this.linkedCache.entries.has(candidate.entry);
  }

  clickCandidate(event: MouseEvent, candidate: Candidate): void {
    if (event.ctrlKey || event.metaKey) {
      this.mark(event, candidate);
      return;
    }
    this.add([candidate]);
  }

  /** Ticks a search result, to add several at once. */
  mark(event: Event, candidate: Candidate): void {
    event.stopPropagation();
    if (this.isLinked(candidate)) {
      event.preventDefault();
      return;
    }
    if (!this.marked.delete(candidate.key)) {
      this.marked.add(candidate.key);
    }
  }

  /** Adds the ticked entries, also those the current search text no longer lists. */
  addMarked(): void {
    const addresses = metaEntries(this.meta()!.document)
      .map(({ address, sub }): MetaAddress => (sub ? address : { index: address.index, sub: null }))
      .filter((address) => this.marked.has(formatMetaAddress(address)));
    this.addAddresses(addresses);
    this.marked.clear();
  }

  onSearchKey(event: KeyboardEvent): void {
    const shown = this.candidates().slice(0, MAX_CANDIDATES);
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      this.pickerOpen = true;
      this.activeIndex = Math.max(0, Math.min(shown.length - 1, this.activeIndex + (event.key === 'ArrowDown' ? 1 : -1)));
      setTimeout(() => this.host.nativeElement.querySelector('.result.active')?.scrollIntoView({ block: 'nearest' }));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (this.marked.size) {
        this.addMarked();
      } else if (this.pickerOpen && shown[this.activeIndex]) {
        this.add([shown[this.activeIndex]]);
      }
    } else if (event.key === 'Escape') {
      this.closePicker();
    } else {
      this.pickerOpen = true;
    }
  }

  private add(candidates: Candidate[]): void {
    this.addAddresses(candidates.filter((candidate) => !this.isLinked(candidate)).map((candidate) => candidate.address));
  }

  private addAddresses(addresses: MetaAddress[]): void {
    const node = this.selected();
    let added = false;
    for (const address of addresses) {
      added = addMenuItem(node, address) || added;
    }
    if (added) {
      this.touch();
    }
  }

  private closePicker(): void {
    this.pickerOpen = false;
    this.marked.clear();
    this.activeIndex = 0;
  }

  private touch(): void {
    const meta = this.meta();
    if (meta) {
      this.store.touch(meta.id);
    }
  }
}
