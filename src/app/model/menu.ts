/*
    CANopen Editor Web
    Copyright (C) 2026

    This program is free software: you can redistribute it and/or modify
    it under the terms of the GNU General Public License as published by
    the Free Software Foundation, either version 3 of the License, or
    (at your option) any later version.
*/

import type { MetaAddress } from '../xdd/meta';

/**
 * Menu of the display: a menu links entries of the user interface (meta project) by their UI address
 * and holds sub menus. The entries themselves stay in the user interface; an entry may be linked in several menus.
 */
export interface MenuNode {
  id: number;
  /** Id of the parent menu; null for the main menu. */
  parentId: number | null;
  /** Technical label, e.g. "Menu 1". */
  name: string;
  /** Label per language, e.g. { de: "Einstellungen" }. */
  labels: Record<string, string>;
  children: MenuNode[];
  /** UI addresses of the linked entries, in display order. */
  items: MetaAddress[];
}

/** Menu structure of a user interface file: the main menu with its sub menus. */
export interface MenuStructure {
  /** Main menu: always there, cannot be deleted. */
  root: MenuNode;
  /** Maximum number of menu levels, the main menu counts as level 1. */
  maxDepth: number;
}

export const DEFAULT_MENU_MAX_DEPTH = 3;
export const MAIN_MENU_NAME = 'Main menu';

export function emptyMenu(): MenuStructure {
  return {
    root: { id: 0, parentId: null, name: MAIN_MENU_NAME, labels: {}, children: [], items: [] },
    maxDepth: DEFAULT_MENU_MAX_DEPTH,
  };
}

/** True if nothing of the menu structure needs to be stored. */
export function isMenuEmpty(menu: MenuStructure): boolean {
  const root = menu.root;
  return menu.maxDepth === DEFAULT_MENU_MAX_DEPTH && root.children.length === 0 && root.items.length === 0
    && root.name === MAIN_MENU_NAME && Object.keys(root.labels).length === 0;
}
