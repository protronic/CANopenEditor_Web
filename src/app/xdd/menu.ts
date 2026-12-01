/*
    CANopen Editor Web
    Copyright (C) 2026

    This program is free software: you can redistribute it and/or modify
    it under the terms of the GNU General Public License as published by
    the Free Software Foundation, either version 3 of the License, or
    (at your option) any later version.
*/

/**
 * Menu structure of a user interface (meta project): menus and sub menus that link to meta entries.
 * The menus only arrange the entries for the display; the entries themselves stay in the meta project.
 * Stored in the .xui file as characteristics "CO_menu:<id>", "CO_menuLabel:<id>:<lang>" and "CO_menuMaxDepth".
 */

import { MetaAddress, formatMetaAddress, parseMetaAddress, sameAddress } from './meta';

export interface MenuNode {
  id: number;
  /** Id of the parent menu; null for the main menu. */
  parentId: number | null;
  /** Technical label, e.g. "Menu 1". */
  name: string;
  /** Label per language. */
  labels: Record<string, string>;
  children: MenuNode[];
  /** Linked meta entries (UI addresses); an entry may be linked in several menus. */
  items: MetaAddress[];
}

export interface MenuStructure {
  /** Main menu: always there, cannot be removed. */
  root: MenuNode;
  /** Maximum number of menu levels, the main menu being level 1. */
  maxDepth: number;
}

export const ROOT_MENU_ID = 0;
export const ROOT_MENU_NAME = 'Main menu';
export const DEFAULT_MAX_DEPTH = 3;

export const MENU_PREFIX = 'CO_menu:';
export const MENU_LABEL_PREFIX = 'CO_menuLabel:';
export const MENU_MAX_DEPTH = 'CO_menuMaxDepth';

export function createMenuStructure(): MenuStructure {
  return {
    root: { id: ROOT_MENU_ID, parentId: null, name: ROOT_MENU_NAME, labels: {}, children: [], items: [] },
    maxDepth: DEFAULT_MAX_DEPTH,
  };
}

/** True if nothing was entered yet: such a menu structure is not written into the file. */
export function isMenuEmpty(menu: MenuStructure): boolean {
  const root = menu.root;
  return menu.maxDepth === DEFAULT_MAX_DEPTH && root.children.length === 0 && root.items.length === 0
    && root.name === ROOT_MENU_NAME && Object.keys(root.labels).length === 0;
}

/** All menus, parents before their children. */
export function menuNodes(menu: MenuStructure): MenuNode[] {
  const result: MenuNode[] = [];
  const visit = (node: MenuNode) => {
    result.push(node);
    node.children.forEach(visit);
  };
  visit(menu.root);
  return result;
}

export function findMenu(menu: MenuStructure, id: number): MenuNode | null {
  return menuNodes(menu).find((node) => node.id === id) ?? null;
}

/** Level of a menu: 1 for the main menu, 2 for its sub menus, ...; 0 if there is no such menu. */
export function menuDepth(menu: MenuStructure, id: number): number {
  let depth = 0;
  let node = findMenu(menu, id);
  while (node) {
    depth++;
    node = node.parentId == null ? null : findMenu(menu, node.parentId);
  }
  return depth;
}

/** Number of levels of a menu with its sub menus: 1 for a menu without sub menus. */
function menuHeight(node: MenuNode): number {
  return 1 + Math.max(0, ...node.children.map(menuHeight));
}

export function canAddSubmenu(menu: MenuStructure, parentId: number): boolean {
  const depth = menuDepth(menu, parentId);
  return depth > 0 && depth < menu.maxDepth;
}

/** Adds a sub menu "Menu N" with the next free number; null beyond the maximum depth. */
export function addSubmenu(menu: MenuStructure, parentId: number): MenuNode | null {
  const parent = findMenu(menu, parentId);
  if (!parent || !canAddSubmenu(menu, parentId)) {
    return null;
  }
  const id = Math.max(...menuNodes(menu).map((node) => node.id)) + 1;
  const node: MenuNode = { id, parentId, name: `Menu ${id}`, labels: {}, children: [], items: [] };
  parent.children.push(node);
  return node;
}

/** Removes a menu with its sub menus and their links; the main menu stays. */
export function removeMenu(menu: MenuStructure, id: number): boolean {
  const node = findMenu(menu, id);
  const parent = node && node.parentId != null ? findMenu(menu, node.parentId) : null;
  if (!node || !parent) {
    return false;
  }
  parent.children = parent.children.filter((child) => child !== node);
  return true;
}

/** True if a menu can become a sub menu of another one: not of itself or its sub menus, and within the maximum depth. */
export function canMoveMenu(menu: MenuStructure, id: number, parentId: number): boolean {
  const node = findMenu(menu, id);
  if (!node || node.parentId == null || node.parentId === parentId) {
    return false;
  }
  if (menuNodes({ ...menu, root: node }).some((child) => child.id === parentId)) {
    return false;
  }
  const depth = menuDepth(menu, parentId);
  return depth > 0 && depth + menuHeight(node) <= menu.maxDepth;
}

/** Moves a menu with its sub menus below another menu (as its last sub menu). */
export function moveMenu(menu: MenuStructure, id: number, parentId: number): boolean {
  if (!canMoveMenu(menu, id, parentId)) {
    return false;
  }
  const node = findMenu(menu, id)!;
  const oldParent = findMenu(menu, node.parentId!)!;
  oldParent.children = oldParent.children.filter((child) => child !== node);
  node.parentId = parentId;
  findMenu(menu, parentId)!.children.push(node);
  return true;
}

/** Links a meta entry to a menu; false if it is linked there already. */
export function addMenuItem(node: MenuNode, address: MetaAddress): boolean {
  if (node.items.some((item) => sameAddress(item, address))) {
    return false;
  }
  node.items.push({ ...address });
  return true;
}

/** Removes the link to a meta entry from this menu only. */
export function removeMenuItem(node: MenuNode, address: MetaAddress): boolean {
  const before = node.items.length;
  node.items = node.items.filter((item) => !sameAddress(item, address));
  return node.items.length !== before;
}

// ---------------------------------------------------------------------------------------------
// persistence

/** Name and content of the characteristics that hold the menu structure; none for an empty one. */
export function menuCharacteristics(menu: MenuStructure | undefined): [string, string][] {
  if (!menu || isMenuEmpty(menu)) {
    return [];
  }
  const result: [string, string][] = [[MENU_MAX_DEPTH, String(menu.maxDepth)]];
  for (const node of menuNodes(menu)) {
    result.push([`${MENU_PREFIX}${node.id}`, JSON.stringify({ parentId: node.parentId, name: node.name, items: node.items.map(formatMetaAddress) })]);
    for (const language of Object.keys(node.labels).sort()) {
      if (node.labels[language]) {
        result.push([`${MENU_LABEL_PREFIX}${node.id}:${language}`, node.labels[language]]);
      }
    }
  }
  return result;
}

/**
 * Menu structure from characteristics (name, content); undefined if there are none.
 * Sub menus keep the order of the file. Menus without a valid parent become sub menus of the main menu.
 */
export function parseMenuCharacteristics(characteristics: [string, string][]): MenuStructure | undefined {
  const menu = createMenuStructure();
  const nodes = new Map<number, MenuNode>([[ROOT_MENU_ID, menu.root]]);
  const labels: [number, string, string][] = [];
  let found = false;
  for (const [name, content] of characteristics) {
    if (name === MENU_MAX_DEPTH) {
      const depth = Number.parseInt(content, 10);
      menu.maxDepth = depth >= 1 ? depth : DEFAULT_MAX_DEPTH;
      found = true;
    } else if (name.startsWith(MENU_LABEL_PREFIX)) {
      const match = /^(\d+):(.+)$/.exec(name.slice(MENU_LABEL_PREFIX.length));
      if (match) {
        labels.push([Number(match[1]), match[2], content]);
      }
    } else if (name.startsWith(MENU_PREFIX) && /^\d+$/.test(name.slice(MENU_PREFIX.length))) {
      const id = Number(name.slice(MENU_PREFIX.length));
      let data: { parentId?: unknown; name?: unknown; items?: unknown };
      try {
        data = JSON.parse(content) ?? {};
      } catch {
        continue;
      }
      const node = id === ROOT_MENU_ID ? menu.root : { ...createMenuStructure().root, id };
      node.parentId = id === ROOT_MENU_ID ? null : typeof data.parentId === 'number' ? data.parentId : ROOT_MENU_ID;
      node.name = typeof data.name === 'string' && data.name ? data.name : id === ROOT_MENU_ID ? ROOT_MENU_NAME : `Menu ${id}`;
      node.items = [];
      for (const item of Array.isArray(data.items) ? data.items : []) {
        const address = typeof item === 'string' ? parseMetaAddress(item) : null;
        if (address) {
          addMenuItem(node, address);
        }
      }
      nodes.set(id, node);
      found = true;
    }
  }
  if (!found) {
    return undefined;
  }
  for (const [id, language, text] of labels) {
    const node = nodes.get(id);
    if (node && text) {
      node.labels[language] = text;
    }
  }
  for (const node of nodes.values()) {
    if (node === menu.root) {
      continue;
    }
    // no parent, or the parent is the menu itself or one of its sub menus: below the main menu
    let parent = nodes.get(node.parentId ?? ROOT_MENU_ID);
    for (let up = parent, steps = 0; up && up !== menu.root; up = nodes.get(up.parentId ?? ROOT_MENU_ID), steps++) {
      if (up === node || steps > nodes.size) {
        parent = undefined;
        break;
      }
    }
    parent ??= menu.root;
    node.parentId = parent.id;
    parent.children.push(node);
  }
  return menu;
}
