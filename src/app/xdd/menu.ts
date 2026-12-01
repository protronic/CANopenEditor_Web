/*
    CANopen Editor Web
    Copyright (C) 2026

    This program is free software: you can redistribute it and/or modify
    it under the terms of the GNU General Public License as published by
    the Free Software Foundation, either version 3 of the License, or
    (at your option) any later version.
*/

/**
 * Menu structure of a user interface file (.xui): tree operations and the properties it is stored in.
 * The menus are only stored in the file, they are not exported into firmware (meta.c / meta.h).
 *
 *   CO_menuMaxDepth            maximum number of menu levels
 *   CO_menu:<id>               JSON of a menu: { "parentId": 0, "name": "Menu 1", "items": ["0x2000:00", "0x2100:01"] }
 *   CO_menuLabel:<id>:<lang>   label of a menu in a language
 *
 * The menus are written parents first and sub menus in their order, so the order of the properties is the order in the tree.
 */

import { DEFAULT_MENU_MAX_DEPTH, MAIN_MENU_NAME, MenuNode, MenuStructure, emptyMenu, isMenuEmpty } from '../model/menu';
import { MetaAddress, formatMetaAddress, parseMetaAddress, sameAddress } from './meta';

export const MENU_PROPERTY_PREFIX = 'CO_menu:';
export const MENU_LABEL_PROPERTY_PREFIX = 'CO_menuLabel:';
export const MENU_MAX_DEPTH_PROPERTY = 'CO_menuMaxDepth';

/** True for the names of the properties that hold the menu structure. */
export function isMenuProperty(name: string): boolean {
  return name === MENU_MAX_DEPTH_PROPERTY || name.startsWith(MENU_PROPERTY_PREFIX) || name.startsWith(MENU_LABEL_PROPERTY_PREFIX);
}

// ---------------------------------------------------------------------------------------------
// tree

/** All menus, parents before their sub menus (the order shown in the tree). */
export function menuNodes(menu: MenuStructure): MenuNode[] {
  const result: MenuNode[] = [];
  const walk = (node: MenuNode) => {
    result.push(node);
    node.children.forEach(walk);
  };
  walk(menu.root);
  return result;
}

export function findMenu(menu: MenuStructure, id: number | null): MenuNode | null {
  return id == null ? null : menuNodes(menu).find((node) => node.id === id) ?? null;
}

/** Level of a menu: 1 for the main menu, 2 for its sub menus, ...; 0 if the menu is not in the tree. */
export function menuDepth(menu: MenuStructure, id: number): number {
  let depth = 0;
  for (let node = findMenu(menu, id); node; node = findMenu(menu, node.parentId)) {
    depth += 1;
  }
  return depth;
}

/** Number of levels of a menu with its sub menus: 1 for a menu without sub menus. */
export function menuHeight(node: MenuNode): number {
  return 1 + Math.max(0, ...node.children.map(menuHeight));
}

/** True if the menu may get a sub menu without exceeding the maximum depth. */
export function canAddSubmenu(menu: MenuStructure, parentId: number): boolean {
  const depth = menuDepth(menu, parentId);
  return depth > 0 && depth < menu.maxDepth;
}

/** Adds a sub menu "Menu N" as the last sub menu; null if the maximum depth is reached. */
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
  const parent = node ? findMenu(menu, node.parentId) : null;
  if (!node || !parent) {
    return false;
  }
  parent.children = parent.children.filter((child) => child !== node);
  return true;
}

/** True if a menu may become a sub menu of the target: not the main menu, not into itself, within the maximum depth. */
export function canMoveMenu(menu: MenuStructure, id: number, targetId: number): boolean {
  const node = findMenu(menu, id);
  const target = findMenu(menu, targetId);
  if (!node || !target || node.parentId == null || node.parentId === targetId || menuNodes({ ...menu, root: node }).includes(target)) {
    return false;
  }
  return menuDepth(menu, targetId) + menuHeight(node) <= menu.maxDepth;
}

/** Moves a menu with its sub menus to the end of the target's sub menus. */
export function moveMenu(menu: MenuStructure, id: number, targetId: number): boolean {
  if (!canMoveMenu(menu, id, targetId)) {
    return false;
  }
  const node = findMenu(menu, id)!;
  const target = findMenu(menu, targetId)!;
  removeMenu(menu, id);
  node.parentId = targetId;
  target.children.push(node);
  return true;
}

/** Links entries in a menu; entries already linked there are left out. Returns the number of new links. */
export function addMenuItems(node: MenuNode, addresses: MetaAddress[]): number {
  let added = 0;
  for (const address of addresses) {
    if (!node.items.some((item) => sameAddress(item, address))) {
      node.items.push({ ...address });
      added += 1;
    }
  }
  return added;
}

/** Removes the link at a position of a menu; the entry and its links in other menus stay. */
export function removeMenuItem(node: MenuNode, position: number): void {
  node.items = node.items.filter((_, index) => index !== position);
}

// ---------------------------------------------------------------------------------------------
// properties

/** Properties of the menu structure in file order; none for an untouched menu structure. */
export function menuToProperties(menu: MenuStructure): [string, string][] {
  if (isMenuEmpty(menu)) {
    return [];
  }
  const properties: [string, string][] = [[MENU_MAX_DEPTH_PROPERTY, String(menu.maxDepth)]];
  for (const node of menuNodes(menu)) {
    properties.push([
      `${MENU_PROPERTY_PREFIX}${node.id}`,
      JSON.stringify({ parentId: node.parentId, name: node.name, items: node.items.map(formatMetaAddress) }),
    ]);
    for (const language of Object.keys(node.labels).sort()) {
      if (node.labels[language]) {
        properties.push([`${MENU_LABEL_PROPERTY_PREFIX}${node.id}:${language}`, node.labels[language]]);
      }
    }
  }
  return properties;
}

/**
 * Menu structure from its properties. Tolerant: broken properties are skipped, a missing main menu is created,
 * menus without (reachable) parent become sub menus of the main menu.
 */
export function menuFromProperties(properties: [string, string][]): MenuStructure {
  const menu = emptyMenu();
  const nodes = new Map<number, MenuNode>();
  for (const [name, value] of properties) {
    if (name === MENU_MAX_DEPTH_PROPERTY) {
      const depth = Number.parseInt(value, 10);
      menu.maxDepth = depth >= 1 ? depth : DEFAULT_MENU_MAX_DEPTH;
    } else if (name.startsWith(MENU_PROPERTY_PREFIX)) {
      const node = parseNode(name.slice(MENU_PROPERTY_PREFIX.length), value);
      if (node && !nodes.has(node.id)) {
        nodes.set(node.id, node);
      }
    }
  }
  for (const [name, value] of properties) {
    const match = name.startsWith(MENU_LABEL_PROPERTY_PREFIX) ? /^(\d+):(.+)$/.exec(name.slice(MENU_LABEL_PROPERTY_PREFIX.length)) : null;
    const node = match ? nodes.get(Number(match[1])) : undefined;
    if (match && node && value) {
      node.labels[match[2]] = value;
    }
  }
  if (!nodes.size) {
    return menu;
  }

  let root = [...nodes.values()].find((node) => node.parentId == null);
  if (!root) {
    root = { ...menu.root, id: Math.max(...nodes.keys()) + 1 };
    nodes.set(root.id, root);
  }
  menu.root = root;
  for (const node of nodes.values()) {
    if (node !== root) {
      const parent = node.parentId != null && node.parentId !== node.id ? nodes.get(node.parentId) : undefined;
      attach(node, parent ?? root);
    }
  }
  // menus in a cycle of parents hang in the air: they become sub menus of the main menu
  const reached = new Set(menuNodes(menu));
  for (const node of nodes.values()) {
    if (!reached.has(node)) {
      const parent = nodes.get(node.parentId!)!;
      parent.children = parent.children.filter((child) => child !== node);
      attach(node, root);
      menuNodes({ ...menu, root: node }).forEach((reachedNode) => reached.add(reachedNode));
    }
  }
  return menu;
}

function attach(node: MenuNode, parent: MenuNode): void {
  node.parentId = parent.id;
  parent.children.push(node);
}

function parseNode(idText: string, json: string): MenuNode | null {
  if (!/^\d+$/.test(idText)) {
    return null;
  }
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    return null;
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return null;
  }
  const { parentId, name, items } = data as { parentId?: unknown; name?: unknown; items?: unknown };
  const id = Number(idText);
  const isRoot = typeof parentId !== 'number';
  return {
    id,
    parentId: isRoot ? null : parentId,
    name: typeof name === 'string' && name ? name : isRoot ? MAIN_MENU_NAME : `Menu ${id}`,
    labels: {},
    children: [],
    items: (Array.isArray(items) ? items : [])
      .map((item) => (typeof item === 'string' ? parseMetaAddress(item) : null))
      .filter((address): address is MetaAddress => address != null),
  };
}
