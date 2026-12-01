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
 * The menu is a display structure only; it is stored in the user interface file and not exported into firmware.
 */

import { DeviceDocument } from '../model/device';
import { MetaAddress, entryAt, formatMetaAddress, isComplex, parseMetaAddress } from './meta';

/** Stored once per menu: "CO_menu:<id>" = JSON with parentId, number and items. */
export const MENU_PREFIX = 'CO_menu:';
/** Stored per menu and language: "CO_menuLabel:<id>:<language>" = label. */
export const MENU_LABEL_PREFIX = 'CO_menuLabel:';
export const MENU_MAX_DEPTH = 'CO_menuMaxDepth';

export const DEFAULT_MAX_DEPTH = 3;
export const ROOT_MENU_ID = '0';
export const ROOT_MENU_LABEL = 'Mainmenu';

export interface MenuNode {
  id: string;
  /** Id of the parent menu; null for the main menu. */
  parentId: string | null;
  /** Running number within the parent menu (1-based), last part of the technical label; 0 for the main menu. */
  number: number;
  /** Label per language. */
  labels: Record<string, string>;
  children: MenuNode[];
  /** Linked meta entries; an entry may be linked in several menus. */
  items: MetaAddress[];
}

export interface MenuStructure {
  /** Main menu: always there, cannot be deleted or moved. */
  root: MenuNode;
  /** Maximum number of sub menu levels below the main menu. */
  maxDepth: number;
}

export function createMenu(): MenuStructure {
  return {
    root: { id: ROOT_MENU_ID, parentId: null, number: 0, labels: {}, children: [], items: [] },
    maxDepth: DEFAULT_MAX_DEPTH,
  };
}

/** All menus, parents before their children, children by their number. */
export function menuNodes(menu: MenuStructure): MenuNode[] {
  const result: MenuNode[] = [];
  const walk = (node: MenuNode) => {
    result.push(node);
    node.children.forEach(walk);
  };
  walk(menu.root);
  return result;
}

export function findMenu(menu: MenuStructure, id: string | null): MenuNode | null {
  return id == null ? null : menuNodes(menu).find((node) => node.id === id) ?? null;
}

/** Level of a menu: 0 for the main menu, 1 for its sub menus and so on. */
export function menuLevel(menu: MenuStructure, node: MenuNode): number {
  let level = 0;
  for (let parent = findMenu(menu, node.parentId); parent; parent = findMenu(menu, parent.parentId)) {
    level++;
  }
  return level;
}

/** Number of menu levels below a menu. */
function heightOf(node: MenuNode): number {
  return node.children.reduce((max, child) => Math.max(max, 1 + heightOf(child)), 0);
}

/**
 * Technical label: "Mainmenu" for the main menu, "Menu 1" for its sub menus,
 * below that the label of the parent, a dot and the number within the parent ("Menu 1.2").
 */
export function technicalLabel(menu: MenuStructure, node: MenuNode): string {
  const numbers: number[] = [];
  for (let at: MenuNode | null = node; at && at.parentId != null; at = findMenu(menu, at.parentId)) {
    numbers.unshift(at.number);
  }
  return numbers.length ? `Menu ${numbers.join('.')}` : ROOT_MENU_LABEL;
}

/** Label in the language, else in the fallback language, else none. */
export function menuDisplayLabel(node: MenuNode, language: string, fallback: string): string {
  return node.labels[language] || node.labels[fallback] || '';
}

export function setMenuLabel(node: MenuNode, language: string, label: string): void {
  if (label) {
    node.labels[language] = label;
  } else {
    delete node.labels[language];
  }
}

export function canAddSubmenu(menu: MenuStructure, parent: MenuNode): boolean {
  return menuLevel(menu, parent) < menu.maxDepth;
}

/** Next number within a parent menu: the highest one plus 1, numbers of deleted menus stay free. */
function nextNumber(parent: MenuNode): number {
  return parent.children.reduce((max, child) => Math.max(max, child.number), 0) + 1;
}

/** Adds a sub menu below a menu; null if the maximum depth is reached. */
export function addSubmenu(menu: MenuStructure, parentId: string): MenuNode | null {
  const parent = findMenu(menu, parentId);
  if (!parent || !canAddSubmenu(menu, parent)) {
    return null;
  }
  const ids = menuNodes(menu).map((node) => Number(node.id)).filter((id) => Number.isInteger(id));
  const node: MenuNode = {
    id: String(Math.max(0, ...ids) + 1),
    parentId: parent.id,
    number: nextNumber(parent),
    labels: {},
    children: [],
    items: [],
  };
  parent.children.push(node);
  return node;
}

/** Deletes a menu with its sub menus and their links; the linked entries stay. The main menu is kept. */
export function deleteMenu(menu: MenuStructure, id: string): boolean {
  const node = findMenu(menu, id);
  const parent = node ? findMenu(menu, node.parentId) : null;
  if (!node || !parent) {
    return false;
  }
  parent.children = parent.children.filter((child) => child !== node);
  return true;
}

/** True if a menu can be moved below another one: not into itself or its sub menus, and within the maximum depth. */
export function canMoveMenu(menu: MenuStructure, id: string, parentId: string): boolean {
  const node = findMenu(menu, id);
  const parent = findMenu(menu, parentId);
  if (!node || !parent || node.parentId == null || node.parentId === parent.id) {
    return false;
  }
  for (let at: MenuNode | null = parent; at; at = findMenu(menu, at.parentId)) {
    if (at === node) {
      return false;
    }
  }
  return menuLevel(menu, parent) + 1 + heightOf(node) <= menu.maxDepth;
}

/**
 * Moves a menu with its sub menus below another menu. It gets the next number there,
 * so the technical labels of the moved menus follow the new place.
 */
export function moveMenu(menu: MenuStructure, id: string, parentId: string): boolean {
  if (!canMoveMenu(menu, id, parentId)) {
    return false;
  }
  const node = findMenu(menu, id)!;
  const parent = findMenu(menu, parentId)!;
  const old = findMenu(menu, node.parentId)!;
  old.children = old.children.filter((child) => child !== node);
  node.parentId = parent.id;
  node.number = nextNumber(parent);
  parent.children.push(node);
  return true;
}

// ---------------------------------------------------------------------------------------------
// items

/**
 * Address of a menu item as it is stored: a VAR and an ARRAY/RECORD object without sub-index ("0x2000"),
 * a sub entry with it ("0x2000:01").
 */
export function menuItemAddress(meta: DeviceDocument, address: MetaAddress): MetaAddress {
  const object = meta.objects.find((entry) => entry.index === address.index);
  return object && !isComplex(object) && (address.sub ?? 0) === 0 ? { index: address.index, sub: null } : address;
}

export function hasMenuItem(meta: DeviceDocument, node: MenuNode, address: MetaAddress): boolean {
  const key = formatMetaAddress(menuItemAddress(meta, address));
  return node.items.some((item) => formatMetaAddress(menuItemAddress(meta, item)) === key);
}

/** Links a meta entry in a menu; false if the menu links it already. */
export function addMenuItem(meta: DeviceDocument, node: MenuNode, address: MetaAddress): boolean {
  if (hasMenuItem(meta, node, address)) {
    return false;
  }
  node.items.push(menuItemAddress(meta, address));
  return true;
}

/** Removes the link at a position of a menu; the entry and its links in other menus stay. */
export function removeMenuItem(node: MenuNode, position: number): boolean {
  return node.items.splice(position, 1).length > 0;
}

/** True if a menu item points to an address the user interface does not (or no longer) have. */
export function isDangling(meta: DeviceDocument, address: MetaAddress): boolean {
  return !entryAt(meta, address);
}

// ---------------------------------------------------------------------------------------------
// persistence

/** True if there is nothing to store: only the main menu, without links and labels, and the default depth. */
export function isMenuEmpty(menu: MenuStructure | null | undefined): boolean {
  return !menu || (menu.maxDepth === DEFAULT_MAX_DEPTH && !menu.root.children.length && !menu.root.items.length
    && !Object.keys(menu.root.labels).length);
}

/** The menu structure as properties of the user interface file, in tree order. */
export function menuProperties(menu: MenuStructure | null | undefined): [string, string][] {
  if (!menu || isMenuEmpty(menu)) {
    return [];
  }
  const properties: [string, string][] = [];
  if (menu.maxDepth !== DEFAULT_MAX_DEPTH) {
    properties.push([MENU_MAX_DEPTH, String(menu.maxDepth)]);
  }
  for (const node of menuNodes(menu)) {
    properties.push([`${MENU_PREFIX}${node.id}`, JSON.stringify({
      parentId: node.parentId,
      number: node.number,
      items: node.items.map(formatMetaAddress),
    })]);
    for (const language of Object.keys(node.labels).sort()) {
      properties.push([`${MENU_LABEL_PREFIX}${node.id}:${language}`, node.labels[language]]);
    }
  }
  return properties;
}

/**
 * Reads the menu structure from the properties of a file; null if it has none. Nothing is dropped:
 * menus without (reachable) parent are put below the main menu, items that cannot be read are skipped.
 */
export function readMenuProperties(properties: [string, string][]): MenuStructure | null {
  const menu = createMenu();
  const nodes = new Map<string, MenuNode>();
  let found = false;
  for (const [name, value] of properties) {
    if (!name.startsWith(MENU_PREFIX)) {
      continue;
    }
    const id = name.slice(MENU_PREFIX.length);
    let data: { parentId?: unknown; number?: unknown; items?: unknown };
    try {
      data = JSON.parse(value) ?? {};
    } catch {
      continue;
    }
    if (!id || nodes.has(id) || typeof data !== 'object') {
      continue;
    }
    found = true;
    nodes.set(id, {
      id,
      parentId: data.parentId == null ? null : String(data.parentId),
      number: Number.isInteger(data.number) && (data.number as number) > 0 ? data.number as number : 0,
      labels: {},
      children: [],
      items: (Array.isArray(data.items) ? data.items : [])
        .map((item) => typeof item === 'string' ? parseMetaAddress(item) : null)
        .filter((item): item is MetaAddress => item != null),
    });
  }
  for (const [name, value] of properties) {
    if (name === MENU_MAX_DEPTH) {
      const depth = Number(value);
      if (Number.isInteger(depth) && depth >= 1) {
        menu.maxDepth = depth;
        found = true;
      }
    } else if (name.startsWith(MENU_LABEL_PREFIX)) {
      const rest = name.slice(MENU_LABEL_PREFIX.length);
      const pos = rest.lastIndexOf(':');
      const node = pos > 0 ? nodes.get(rest.slice(0, pos)) : undefined;
      if (node && value && pos < rest.length - 1) {
        node.labels[rest.slice(pos + 1)] = value;
      }
    }
  }
  if (!found) {
    return null;
  }
  const root = [...nodes.values()].find((node) => node.parentId == null);
  if (root) {
    root.number = 0;
    menu.root = root;
  } else {
    nodes.set(menu.root.id, menu.root);
  }
  // link the menus that hang (also over several levels) below the main menu; the others go directly below it
  const linked = new Set<MenuNode>([menu.root]);
  const reaches = (node: MenuNode): boolean => {
    const seen = new Set<MenuNode>();
    for (let at: MenuNode | undefined = node; at && !seen.has(at); at = at.parentId != null ? nodes.get(at.parentId) : undefined) {
      if (at === menu.root) {
        return true;
      }
      seen.add(at);
    }
    return false;
  };
  for (const node of nodes.values()) {
    if (linked.has(node)) {
      continue;
    }
    if (!reaches(node)) {
      node.parentId = menu.root.id;
    }
    nodes.get(node.parentId!)!.children.push(node);
    linked.add(node);
  }
  for (const node of nodes.values()) {
    const used = new Set<number>();
    for (const child of node.children) {
      if (child.number < 1 || used.has(child.number)) {
        child.number = Math.max(0, ...node.children.map((other) => other.number)) + 1;
      }
      used.add(child.number);
    }
    node.children.sort((a, b) => a.number - b.number);
  }
  return menu;
}
