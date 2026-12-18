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
import { DeviceDocument } from '../model/device';
import { MenuColorsComponent } from '../menu-colors/menu-colors.components';
import { MenuMultiComponent } from '../menu-multi/menu-multi.components';
import { MenuSdoComponent } from '../menu-sdo/menu-sdo.components';
import { PreviewReveal } from '../menu-preview-pane/menu-preview-pane.components';
import { MenuPreviewComponent } from '../menu-preview/menu-preview.components';
import { DialogService } from '../state/dialog.service';
import { MetaLinkService } from '../state/meta-link.service';
import { OpenDevice, ProjectStore } from '../state/project.store';
import { writeMenuC } from '../xdd/menu-c';
import { MATCH_LIMIT, ObjectRow, objectRow, objectRows } from './object-rows';
import {
  DEFAULT_MENU_FONT_SIZE,
  DEFAULT_MENU_PAR,
  MENU_PAR_MAX,
  MENU_PAR_MIN,
  MENU_ROOT_ID,
  MenuAlignment,
  MenuAnchor,
  MenuEntry,
  MenuMultiObject,
  MenuNode,
  MenuOrientation,
  MenuSdoObject,
  MenuTree,
  addMenuItems,
  addMenuLink,
  addMultiObject,
  addSdoObject,
  addSubmenu,
  anchorFor,
  canAddSubmenu,
  canMoveMenu,
  canMoveMenuBeside,
  isLinkTargetMissing,
  isMenuLink,
  isMenuItem,
  isMultiObject,
  isSdoObject,
  menuLinkTargets,
  menuDropBand,
  menuDropZone,
  createMenuTree,
  findMenu,
  isValidUiTemplate,
  MenuDropZone,
  menuNestingBlocked,
  menuNodes,
  moveMenu,
  moveMenuBeside,
  moveMenuEntry,
  removeMenu,
  removeMenuEntry,
  setLinkTargetId,
  sdoAddress,
  sdoLabel,
  sdoNodeIdText,
} from '../xdd/menu';
import {
  MetaAddress,
  fallbackOf,
  formatMetaAddress,
  languagesOf,
  sameAddress,
} from '../xdd/meta';

interface TreeRow {
  node: MenuNode;
  depth: number;
  text: string;
}

/** The floating windows of the tab: the preview, the colors and the object editor windows. */
type WindowKind = 'preview' | 'colors' | 'multi' | 'sdo';

/**
 * A row of the object list of a menu: a linked entry, a multi object or a remote SDO object. All stand in
 * the same list, so they are sorted together.
 */
type EntryRow =
  | { kind: 'item'; row: ObjectRow }
  | { kind: 'multi'; multi: MenuMultiObject; label: string; addresses: string }
  | { kind: 'sdo'; sdo: MenuSdoObject; label: string; address: string; nodeIdText: string };

/** Distance of the floating windows to the edge of the page, in pixels. */
const WINDOW_MARGIN = 24;
/** Gap between two floating windows, in pixels. */
const WINDOW_GAP = 16;

/**
 * Menu structure of the display: assigns entries of the user interface (Localization tab) to menus and submenus.
 * The menus only link the entries; they are stored in the user interface file and exported into firmware
 * (meta.c / meta.h) by EDSSharp.
 */
@Component({
  selector: 'app-menu-editor',
  standalone: true,
  imports: [FormsModule, MenuPreviewComponent, MenuColorsComponent, MenuMultiComponent, MenuSdoComponent],
  templateUrl: './menu-editor.components.html',
  styleUrl: './menu-editor.components.scss',
})
export class MenuEditorComponent {
  /** Device whose tab shows the editor: an object dictionary or a meta project. */
  readonly device = input.required<OpenDevice>();
  /** True while this tab is the one on screen. */
  readonly active = input(false);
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
  /** True while clicks in the preview select the menu and the object here; on at start. */
  readonly followPreview = signal(true);
  /** Key of the object the preview clicked last, marked in the object table. */
  readonly revealedKey = signal<string | null>(null);
  /** Multi object the preview clicked last; marked in the object table like a clicked object. */
  readonly revealedMulti = signal<MenuMultiObject | null>(null);
  /** SDO object the preview clicked last; marked in the object table like a clicked object. */
  readonly revealedSdo = signal<MenuSdoObject | null>(null);
  /** True while the colors of the selected menu are shown in their own window. */
  readonly colorsOpen = signal(false);
  /** Multi object whose window is open; null while there is none. */
  readonly editingMulti = signal<MenuMultiObject | null>(null);
  /** SDO object whose window is open; null while there is none. */
  readonly editingSdo = signal<MenuSdoObject | null>(null);
  /** Positions of the windows; kept here, so they survive closing and opening again. */
  readonly previewX = signal(0);
  readonly previewY = signal(0);
  readonly colorsX = signal(0);
  readonly colorsY = signal(0);
  readonly multiX = signal(0);
  readonly multiY = signal(0);
  readonly sdoX = signal(0);
  readonly sdoY = signal(0);
  /** True once the user dragged a window: from then on it keeps the place it was put at. */
  previewMoved = false;
  colorsMoved = false;
  multiMoved = false;
  sdoMoved = false;
  /** False while a window is being placed: it stays hidden until it has its place, so it never jumps. */
  readonly previewPlaced = signal(true);
  readonly colorsPlaced = signal(true);
  readonly multiPlaced = signal(true);
  readonly sdoPlaced = signal(true);
  /** Size of the previewed display in pixels (default 800 x 480); the screen of the preview has this size. */
  readonly previewWidth = signal(800);
  readonly previewHeight = signal(480);
  /** Font size of the preview window in pixels. */
  readonly previewFontSize = signal(16);
  /** Pixel aspect ratio of the previewed display: 1 means square pixels, allowed are 0.5 to 2. */
  readonly previewPar = signal(1);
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
  /** Dragged menu of the tree. */
  dragMenuId: string | null = null;
  /** Row the dragged menu is over, and whether it would go in front of it, behind it or into it. */
  dropMenu: { id: string; zone: MenuDropZone } | null = null;
  /** Why the dragged menu cannot go below the row it is over, and where the tooltip for it belongs. */
  dropNote: { text: string; x: number; y: number } | null = null;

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
          this.revealedKey.set(null);
          this.revealedMulti.set(null);
          this.revealedSdo.set(null);
          this.previewFontSize.set(document?.menuFontSize ?? DEFAULT_MENU_FONT_SIZE);
          this.previewPar.set(document?.menuPar ?? DEFAULT_MENU_PAR);
          this.closePicker();
          this.closeMulti();  /* a window of the old user interface has nothing to show any more */
          this.closeSdo();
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
      this.revealedKey.set(null);
      this.revealedMulti.set(null);
      this.revealedSdo.set(null);
      this.closePicker();
    }
  }

  /**
   * A click in the preview: the menu the click happened in becomes the selected menu, with its parents
   * unfolded, and a clicked entry is marked in the object table — an object by its address, a multi or SDO
   * object by itself, since it has no local address of its own.
   */
  revealInEditor(target: PreviewReveal): void {
    const tree = this.tree();
    if (findMenu(tree, target.menuId)) {
      this.selectedId = target.menuId;
      this.revealedKey.set(target.address ? formatMetaAddress(target.address) : null);
      this.revealedMulti.set(target.multi ?? null);
      this.revealedSdo.set(target.sdo ?? null);
      for (let parent = findMenu(tree, target.menuId)?.parentId ?? null; parent != null;
           parent = findMenu(tree, parent)?.parentId ?? null) {
        this.collapsed.delete(parent);  /* the picked menu has to be visible in the tree */
      }
      this.closePicker();
      // the picked menu may be outside the visible part of the tree, and the object outside the table
      setTimeout(() => {
        const host = this.host.nativeElement;
        host.querySelector('.mn-node.selected')?.scrollIntoView({ block: 'nearest' });
        host.querySelector('.mn-revealed')?.scrollIntoView({ block: 'nearest' });
      });
    }
    // a clicked object is shown in the Localization tab — but not while this tab is the one on screen:
    // there the object is marked in the table, and the tab stays
    const meta = this.meta();
    if (target.address && meta && !this.active()) {
      this.link.requestMetaSelection(meta.document, target.address);
      this.showMeta.emit();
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

  /** Adds a link to the menu: an entry that opens another menu, without entries or submenus of its own. */
  addLink(parent: MenuNode): void {
    const node = addMenuLink(this.tree(), parent.id);
    if (!node) {
      return;
    }
    this.collapsed.delete(parent.id);
    this.selectedId = node.id;
    this.touch();
    // the target has to be chosen, so the field that does it is focused right away
    setTimeout(() => this.host.nativeElement.querySelector<HTMLSelectElement>('.mn-target select')?.focus());
  }

  /** True if the node opens another menu instead of holding entries. */
  isLink(node: MenuNode): boolean {
    return isMenuLink(node);
  }

  /** The menus a link of the node can point to. */
  linkTargets(node: MenuNode): MenuNode[] {
    return menuLinkTargets(this.tree(), node);
  }

  /** True if the target of a link is gone (or was never chosen), so nothing is behind the entry. */
  linkTargetMissing(node: MenuNode): boolean {
    return isLinkTargetMissing(this.tree(), node);
  }

  /** Sets the menu a link opens and takes its labels over, so the entry carries the name of the target. */
  setLinkTarget(node: MenuNode, id: string): void {
    if (setLinkTargetId(this.tree(), node, id)) {
      this.touch();
    }
  }

  /** Technical label of the menu a link opens, for the tree; '' while none is chosen or it is gone. */
  linkTargetLabel(node: MenuNode): string {
    return (node.linkTargetId ? findMenu(this.tree(), node.linkTargetId) : null)?.label ?? '';
  }

  /** Text of a menu as the display shows it: its label in the shown language, else the technical one. */
  menuText(node: MenuNode): string {
    const language = this.shownLanguage();
    const fallback = this.fallback();
    return node.labels[language] || node.labels[fallback] || node.label;
  }

  /** One line of the target list: the name of the menu, and the technical label where it says more. */
  targetOption(target: MenuNode): string {
    const text = this.menuText(target);
    return text === target.label ? target.label : `${text} (${target.label})`;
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
    const tree = this.tree();
    const below = menuNodes({ root: node, maxDepth: 0 });
    const links = below.reduce((sum, entry) => sum + entry.node.entries.filter(isMenuItem).length, 0);
    const multi = below.reduce((sum, entry) => sum + entry.node.entries.filter(isMultiObject).length, 0);
    const sdo = below.reduce((sum, entry) => sum + entry.node.entries.filter(isSdoObject).length, 0);
    // links of other menus that point into what is deleted: they keep pointing at nothing afterwards
    const lost = menuNodes(tree).filter((entry) => entry.node.linkTargetId != null
      && below.some((gone) => gone.node.id === entry.node.linkTargetId)).length;
    if (below.length > 1 || links > 0 || multi > 0 || sdo > 0 || lost > 0) {
      const what = [
        below.length > 1 ? `${below.length - 1} submenu(s)` : '',
        links ? `${links} linked object(s)` : '',
        multi ? `${multi} multi object(s)` : '',
        sdo ? `${sdo} SDO object(s)` : '',
        lost ? `${lost} link(s) to it` : '',
      ].filter((part) => part).join(' and ');
      if (!(await this.dialogs.confirm(`Delete "${node.label}" with ${what}? The objects stay in the user interface.`, 'Delete menu'))) {
        return;
      }
    }
    const parentId = node.parentId;
    if (removeMenu(tree, node.id)) {
      if (below.some((entry) => entry.node.id === this.selectedId)) {
        this.selectedId = parentId;
      }
      const shown = this.editingMulti();
      if (shown && below.some((entry) => entry.node.entries.includes(shown))) {
        this.closeMulti();  /* its window has nothing to show any more */
      }
      const shownSdo = this.editingSdo();
      if (shownSdo && below.some((entry) => entry.node.entries.includes(shownSdo))) {
        this.closeSdo();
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

  /** True: the display asks for its PIN before it shows this menu. */
  setRequirePin(node: MenuNode, value: boolean): void {
    node.requirePin = value;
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

  /**
   * Sets the name of the UI template of a menu: trimmed, '' for none. An invalid name is not taken
   * over; the field keeps showing it, marked as invalid, until it is corrected.
   */
  setUiTemplate(node: MenuNode, value: string | null): void {
    const name = (value ?? '').trim();
    if ((name && !isValidUiTemplate(name)) || name === node.uiTemplate) {
      return;
    }
    node.uiTemplate = name;
    this.touch();
  }

  /** True if the text typed into the UI Template field is not a valid name (and not empty). */
  uiTemplateInvalid(value: string | null): boolean {
    const name = (value ?? '').trim();
    return !!name && !isValidUiTemplate(name);
  }

  /** Opens the preview window, or closes it when it is already open. */
  togglePreview(): void {
    this.previewOpen.update((open) => !open);
    if (!this.previewOpen()) {
      this.revealedKey.set(null);  /* a mark of the preview goes away with the window */
      this.revealedMulti.set(null);
      this.revealedSdo.set(null);
      return;
    }
    if (!this.previewMoved) {
      this.previewPlaced.set(false);  /* hidden until it has its place, no jump in the corner */
      this.placeWindow('preview');
    }
    if (this.colorsOpen()) {
      this.colorsPlaced.set(false);  /* the colors make room for the preview */
      this.placeWindow('colors');
    }
  }

  /** Opens the window with the colors of the selected menu, or closes it when it is already open. */
  toggleColors(): void {
    this.colorsOpen.update((open) => !open);
    if (this.colorsOpen() && !this.colorsMoved) {
      this.colorsPlaced.set(false);
      this.placeWindow('colors');  /* right next to the preview, or bottom left of the page */
    }
  }

  /**
   * Adds a multi object to the selected menu and opens its window: the row shows the values of several
   * objects next to a label of its own, so its label, its entries and the separator are set there.
   */
  addMultiObject(node: MenuNode): void {
    const multi = addMultiObject(node);
    if (!multi) {
      return;
    }
    this.touch();
    this.openMulti(multi);
  }

  /** Opens the window of a multi object of the selected menu. */
  editMultiObject(multi: MenuMultiObject): void {
    this.openMulti(multi);
  }

  /** Closes the window of a multi object. */
  closeMulti(): void {
    this.editingMulti.set(null);
  }

  /** Adds a remote SDO object to the selected menu and opens its configuration window. */
  addSdoObject(node: MenuNode): void {
    const sdo = addSdoObject(node);
    if (!sdo) {
      return;
    }
    this.touch();
    this.openSdo(sdo);
  }

  /** Opens the configuration window of an SDO object. */
  editSdoObject(sdo: MenuSdoObject): void {
    this.openSdo(sdo);
  }

  /** Closes the configuration window of an SDO object. */
  closeSdo(): void {
    this.editingSdo.set(null);
  }

  /** Opens the editor appropriate for a row of the object list. */
  editRow(row: EntryRow): void {
    if (row.kind === 'item') {
      this.edit(row.row);
    } else if (row.kind === 'multi') {
      this.editMultiObject(row.multi);
    } else {
      this.editSdoObject(row.sdo);
    }
  }

  /** Removes the entry at a position of the selected menu; a linked entry and the objects stay in the file. */
  removeEntry(node: MenuNode, position: number): void {
    const entry: MenuEntry | undefined = node.entries[position];
    if (removeMenuEntry(node, position)) {
      if (entry && this.editingMulti() === entry) {
        this.closeMulti();  /* its window has nothing to show any more */
      }
      if (entry && this.editingSdo() === entry) {
        this.closeSdo();
      }
      this.touch();
    }
  }

  /** Text of a multi object in the shown language, as its window and the list show it. */
  multiLabel(multi: MenuMultiObject): string {
    const language = this.shownLanguage();
    const fallback = this.fallback();
    return multi.labels[language] || multi.labels[fallback] || '';
  }

  /** The addresses a multi object shows, as the list writes them in brackets. */
  multiAddresses(multi: MenuMultiObject): string {
    const meta = this.meta()!;
    const language = this.shownLanguage();
    const fallback = this.fallback();
    return multi.items
      .map((address) => objectRow(meta.document, address, language, fallback).addressText)
      .join(', ');
  }

  /** Opens the window of a multi object, at its place if it is opened the first time. */
  private openMulti(multi: MenuMultiObject): void {
    this.editingMulti.set(multi);
    if (!this.multiMoved) {
      this.multiPlaced.set(false);  /* hidden until it has its place, no jump in the corner */
      this.placeWindow('multi');
    }
  }

  /** Opens the window of an SDO object, at its place if it is opened the first time. */
  private openSdo(sdo: MenuSdoObject): void {
    this.editingSdo.set(sdo);
    if (!this.sdoMoved) {
      this.sdoPlaced.set(false);
      this.placeWindow('sdo');
    }
  }

  /**
   * Puts a window at the bottom left of the page, or — for the colors and the multi objects — next to the
   * window it belongs to. Measured after it is rendered, so its own size is known; the window stays
   * hidden until then.
   */
  private placeWindow(which: WindowKind): void {
    setTimeout(() => {
      const element = this.windowElement(which);
      if (element) {
        this.positionWindow(which, element);
      }
      // reveal it in any case, so a window without an element cannot stay hidden
      if (which === 'preview') {
        this.previewPlaced.set(true);
      }
      else if (which === 'colors') {
        this.colorsPlaced.set(true);
      }
      else if (which === 'multi') {
        this.multiPlaced.set(true);
      }
      else {
        this.sdoPlaced.set(true);
      }
    });
  }

  /**
   * Writes the place of a window, from its own measured size and from the window it follows: the colors
   * follow the preview, the multi objects follow the colors where they are open and the preview
   * otherwise. A window without a window to follow goes to the bottom left of the page.
   */
  private positionWindow(which: WindowKind, element: HTMLElement): void {
    const own = element.getBoundingClientRect();
    // the window whose place is taken: the multi objects open below the colors rather than on top of them
    const anchor = which === 'colors' ? this.windowElement('preview')
      : which === 'multi' || which === 'sdo' ? (this.windowElement('colors') ?? this.windowElement('preview')) : null;
    if (anchor == null) {
      const x = WINDOW_MARGIN;
      const y = Math.max(WINDOW_MARGIN, window.innerHeight - own.height - WINDOW_MARGIN);
      this.setWindowPosition(which, x, y);
      return;
    }
    // right of the window it follows, but always inside the page; the place of that window is measured,
    // which is correct even before it has been moved on screen
    const rect = anchor.getBoundingClientRect();
    const x = Math.max(WINDOW_MARGIN, Math.min(window.innerWidth - own.width - WINDOW_MARGIN,
                                              rect.right + WINDOW_GAP));
    const y = (which === 'multi' || which === 'sdo') && this.colorsOpen()
      ? Math.max(WINDOW_MARGIN, Math.min(window.innerHeight - own.height - WINDOW_MARGIN, rect.bottom + WINDOW_GAP))
      : Math.max(WINDOW_MARGIN, Math.min(window.innerHeight - own.height - WINDOW_MARGIN, rect.bottom - own.height));
    this.setWindowPosition(which, x, y);
  }

  /** The element of a floating window, or null while it is closed. */
  private windowElement(which: WindowKind): HTMLElement | null {
    const selector = which === 'preview' ? '.pv-window'
      : which === 'colors' ? '.mc-window'
        : which === 'multi' ? '.mmu-window' : '.msd-window';
    return this.host.nativeElement.querySelector<HTMLElement>(selector);
  }

  private setWindowPosition(which: WindowKind, x: number, y: number): void {
    if (which === 'preview') {
      this.previewX.set(x);
      this.previewY.set(y);
    }
    else if (which === 'colors') {
      this.colorsX.set(x);
      this.colorsY.set(y);
    }
    else if (which === 'multi') {
      this.multiX.set(x);
      this.multiY.set(y);
    }
    else {
      this.sdoX.set(x);
      this.sdoY.set(y);
    }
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

  /**
   * Sets the pixel aspect ratio of the previewed display and stores it in the user interface file;
   * allowed are 0.5 to 2, the default 1 is not stored.
   */
  setPreviewPar(value: number | string | null): void {
    const par = Number(value);
    if (!Number.isFinite(par)) {
      return;
    }
    const clamped = Math.min(MENU_PAR_MAX, Math.max(MENU_PAR_MIN, par));
    this.previewPar.set(clamped);
    const meta = this.meta();
    if (meta) {
      if (clamped === DEFAULT_MENU_PAR) {
        delete meta.document.menuPar;
      } else {
        meta.document.menuPar = clamped;
      }
      this.touch();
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

  /**
   * Exports the menu structure as C source for the display firmware (ui_menu_data.c): the menus with
   * their layout and the display texts of the entries they link, so a display shows them 1:1.
   * The file is copied into the display project (User_App/Src) and compiled there.
   */
  async exportC(): Promise<void> {
    const meta = this.meta();
    if (!meta) {
      return;
    }
    const od = this.store.odOf(meta);
    const result = writeMenuC(meta.document, od && od !== meta ? od.document : null, this.tree());
    const electronAPI = (window as any).electronAPI;
    if (electronAPI?.saveFileDialog) {
      const filePath = await electronAPI.saveFileDialog({
        title: 'Export the menu structure as C source',
        format: 'c',
        defaultFilename: result.fileName,
      });
      if (!filePath) {
        return;
      }
      try {
        await electronAPI.writeFile(filePath, result.content);
      } catch {
        void this.dialogs.error(`"${filePath}" could not be written.`);
        return;
      }
    } else {
      const blob = new Blob([result.content], { type: 'text/x-c' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = result.fileName;
      anchor.click();
      URL.revokeObjectURL(url);
    }
    /* what needs attention and what is only worth knowing are told apart: a file without colors is no
       fault, the display keeps its own palette, so it must not read like one */
    const points: string[] = [];
    if (result.warnings.length) {
      points.push(`${result.warnings.length} point(s) of the menu structure need attention`);
    }
    if (result.notes.length) {
      points.push(`${result.notes.length} note(s) on the export`);
    }
    if (points.length) {
      void this.dialogs.warning({
        text: `"${result.fileName}" was exported. ${points.join(', ')}:`,
        items: [...result.warnings, ...result.notes],
      });
    }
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
    const id = this.dragMenuId;
    this.dropMenu = null;
    this.dropNote = null;
    if (id == null) {
      return;
    }
    const tree = this.tree();
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const y = event.clientY - rect.top;
    const into = canMoveMenu(tree, id, target.id);
    // the edges of the row sort, the rest of the row puts the menu into the target; see menuDropZone()
    const refusal = menuDropBand(y, rect.height) === 'into' && !into ? this.dropRefusal(tree, id, target) : null;
    // the tooltip sits below the row, out of the way of the pointer that is over the middle of the row
    this.dropNote = refusal == null ? null : { text: refusal, x: rect.left, y: rect.bottom + 4 };
    const zone = menuDropZone(y, rect.height, canMoveMenuBeside(tree, id, target.id), into);
    if (zone == null) {
      return; // nowhere to drop here, so the browser shows it as not accepted
    }
    this.dropMenu = { id: target.id, zone };
    event.preventDefault();
  }

  /** Says why the dragged menu cannot become a submenu of the row it is over, or null when no reason is known. */
  private dropRefusal(tree: MenuTree, id: string, target: MenuNode): string | null {
    const dragged = findMenu(tree, id);
    if (!dragged) {
      return null;
    }
    switch (menuNestingBlocked(tree, id, target.id)) {
      case 'self':
        return `"${dragged.label}" cannot go below one of its own submenus.`;
      case 'link':
        return `"${dragged.label}" cannot go into "${target.label}": a link opens a menu and holds no entries.`;
      case 'depth':
        return `Max. depth is ${tree.maxDepth}, so "${dragged.label}" with its submenus does not fit below "${target.label}".`;
      default:
        return null;
    }
  }

  onMenuDrop(event: DragEvent, target: MenuNode): void {
    const id = this.dragMenuId;
    const drop = this.dropMenu;
    this.endDrag();
    if (id == null) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (drop?.id !== target.id) {
      return;
    }
    const tree = this.tree();
    if (drop.zone === 'into') {
      if (moveMenu(tree, id, target.id)) {
        this.collapsed.delete(target.id); // the new submenu has to be visible
        this.touch();
      }
    } else if (moveMenuBeside(tree, id, target.id, drop.zone === 'after')) {
      if (target.parentId != null) {
        this.collapsed.delete(target.parentId); // the new neighbor has to be visible
      }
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
    if (moveMenuEntry(node, from, to)) {
      this.touch();
    }
  }

  endDrag(): void {
    this.dragItem = null;
    this.dropItem = null;
    this.dragMenuId = null;
    this.clearDrop();
  }

  /** Forgets the menu row the pointer is over, e.g. when it leaves the row. */
  clearDrop(): void {
    this.dropMenu = null;
    this.dropNote = null;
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
      this.objectCache = { key, rows: objectRows(meta.document, language, fallback) };
    }
    return this.objectCache.rows;
  }

  /** Entries of the selected menu in display order: linked objects, multi objects and SDO objects mixed. */
  entryRows(): EntryRow[] {
    const meta = this.meta()!;
    const language = this.shownLanguage();
    const fallback = this.fallback();
    return this.selectedNode().entries.map((entry) => {
      if (isSdoObject(entry)) {
        return {
          kind: 'sdo', sdo: entry, label: sdoLabel(entry, language, fallback),
          address: sdoAddress(entry), nodeIdText: sdoNodeIdText(entry),
        };
      }
      return isMultiObject(entry)
        ? { kind: 'multi', multi: entry, label: this.multiLabel(entry), addresses: this.multiAddresses(entry) }
        : { kind: 'item', row: objectRow(meta.document, entry, language, fallback) };
    });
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
    return node.entries.some((entry) => isMenuItem(entry) && sameAddress(entry, address));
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
    const index = node.entries.findIndex((entry) => isMenuItem(entry) && sameAddress(entry, match.address));
    if (index >= 0) {
      this.removeEntry(node, index);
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
