import { describe, expect, it } from 'vitest';
import { createEmptyDocument } from '../model/device';
import { emptyMenu } from '../model/menu';
import {
  addMenuItems,
  addSubmenu,
  canAddSubmenu,
  canMoveMenu,
  findMenu,
  menuDepth,
  menuFromProperties,
  menuNodes,
  menuToProperties,
  moveMenu,
  removeMenu,
  removeMenuItem,
} from './menu';

describe('menu structure', () => {
  it('starts with the main menu only and stores nothing', () => {
    const menu = createEmptyDocument().menu;
    expect(menu.root.parentId).toBeNull();
    expect(menu.maxDepth).toBe(3);
    expect(menuToProperties(menu)).toEqual([]);
  });

  it('adds sub menus "Menu N" up to the maximum depth', () => {
    const menu = emptyMenu();
    const first = addSubmenu(menu, menu.root.id)!;
    const second = addSubmenu(menu, first.id)!;
    expect([first.name, second.name]).toEqual(['Menu 1', 'Menu 2']);
    expect(menuDepth(menu, second.id)).toBe(3);
    expect(canAddSubmenu(menu, second.id)).toBe(false);
    expect(addSubmenu(menu, second.id)).toBeNull();
    menu.maxDepth = 4;
    expect(addSubmenu(menu, second.id)?.name).toBe('Menu 3');
  });

  it('deletes a menu with its sub menus, but never the main menu', () => {
    const menu = emptyMenu();
    const first = addSubmenu(menu, menu.root.id)!;
    addSubmenu(menu, first.id);
    const other = addSubmenu(menu, menu.root.id)!;
    expect(removeMenu(menu, menu.root.id)).toBe(false);
    expect(removeMenu(menu, first.id)).toBe(true);
    expect(menuNodes(menu).map((node) => node.id)).toEqual([menu.root.id, other.id]);
  });

  it('links an entry once per menu, but in several menus', () => {
    const menu = emptyMenu();
    const sub = addSubmenu(menu, menu.root.id)!;
    const address = { index: 0x2000, sub: 1 };
    expect(addMenuItems(menu.root, [address, { index: 0x2001, sub: 0 }, address])).toBe(2);
    expect(addMenuItems(sub, [address])).toBe(1);
    removeMenuItem(menu.root, 0);
    expect(menu.root.items).toEqual([{ index: 0x2001, sub: 0 }]);
    expect(sub.items).toEqual([address]);
  });

  it('moves a menu only where the maximum depth allows it and not into itself', () => {
    const menu = emptyMenu();
    const a = addSubmenu(menu, menu.root.id)!;
    const a1 = addSubmenu(menu, a.id)!;
    const b = addSubmenu(menu, menu.root.id)!;
    expect(canMoveMenu(menu, a.id, a1.id)).toBe(false); // into its own sub menu
    expect(canMoveMenu(menu, a.id, b.id)).toBe(false); // a1 would be on level 4
    expect(canMoveMenu(menu, menu.root.id, b.id)).toBe(false);
    expect(moveMenu(menu, a1.id, b.id)).toBe(true);
    expect(findMenu(menu, a1.id)?.parentId).toBe(b.id);
    expect(a.children).toEqual([]);
    expect(b.children).toEqual([a1]);
  });

  it('keeps tree, order, labels and links through the properties', () => {
    const menu = emptyMenu();
    menu.maxDepth = 4;
    menu.root.labels['de'] = 'Hauptmenü';
    const a = addSubmenu(menu, menu.root.id)!;
    const b = addSubmenu(menu, menu.root.id)!;
    const a1 = addSubmenu(menu, a.id)!;
    a.labels = { de: 'Einstellungen', en: 'Settings' };
    addMenuItems(a, [{ index: 0x2000, sub: 0 }, { index: 0x2110, sub: null }]);
    addMenuItems(a1, [{ index: 0x2110, sub: 1 }]);
    moveMenu(menu, b.id, a.id); // order differs from the order of the ids

    const properties = menuToProperties(menu);
    expect(properties).toContainEqual(['CO_menuMaxDepth', '4']);
    expect(properties).toContainEqual(['CO_menu:1', '{"parentId":0,"name":"Menu 1","items":["0x2000:00","0x2110"]}']);
    expect(properties).toContainEqual(['CO_menuLabel:1:de', 'Einstellungen']);
    expect(menuFromProperties(properties)).toEqual(menu);
  });

  it('reads broken properties without losing menus', () => {
    const menu = menuFromProperties([
      ['CO_menu:0', '{"parentId":null,"name":"Main menu","items":["0x2000","nonsense"]}'],
      ['CO_menu:1', '{"parentId":9,"name":"Lost","items":[]}'], // parent does not exist
      ['CO_menu:2', '{"parentId":3,"items":[]}'], // cycle 2 <-> 3
      ['CO_menu:3', '{"parentId":2,"name":"Three","items":[]}'],
      ['CO_menu:4', 'no json'],
      ['CO_menuLabel:3:en', 'Third'],
    ]);
    expect(menu.root.items).toEqual([{ index: 0x2000, sub: null }]);
    expect(menuNodes(menu).map((node) => [node.id, node.parentId, node.name])).toEqual([
      [0, null, 'Main menu'],
      [1, 0, 'Lost'],
      [2, 0, 'Menu 2'],
      [3, 2, 'Three'],
    ]);
    expect(findMenu(menu, 3)?.labels).toEqual({ en: 'Third' });
  });
});
