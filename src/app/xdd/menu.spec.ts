import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MAX_DEPTH,
  ROOT_MENU_ID,
  addMenuItem,
  addSubmenu,
  canAddSubmenu,
  canMoveMenu,
  createMenuStructure,
  findMenu,
  isMenuEmpty,
  menuCharacteristics,
  menuDepth,
  moveMenu,
  parseMenuCharacteristics,
  removeMenu,
  removeMenuItem,
} from './menu';

describe('menu structure', () => {
  it('starts with the main menu only', () => {
    const menu = createMenuStructure();
    expect(menu.root.id).toBe(ROOT_MENU_ID);
    expect(menu.root.parentId).toBeNull();
    expect(menu.maxDepth).toBe(DEFAULT_MAX_DEPTH);
    expect(isMenuEmpty(menu)).toBe(true);
    expect(menuCharacteristics(menu)).toEqual([]);
  });

  it('numbers the sub menus and keeps gaps after deleting', () => {
    const menu = createMenuStructure();
    const first = addSubmenu(menu, ROOT_MENU_ID)!;
    const second = addSubmenu(menu, ROOT_MENU_ID)!;
    expect([first.name, second.name]).toEqual(['Menu 1', 'Menu 2']);
    const third = addSubmenu(menu, first.id)!;
    expect(third.name).toBe('Menu 3');
    expect(removeMenu(menu, second.id)).toBe(true);
    expect(addSubmenu(menu, ROOT_MENU_ID)!.name).toBe('Menu 4');
  });

  it('does not add sub menus beyond the maximum depth', () => {
    const menu = createMenuStructure();
    menu.maxDepth = 2;
    const sub = addSubmenu(menu, ROOT_MENU_ID)!;
    expect(menuDepth(menu, sub.id)).toBe(2);
    expect(canAddSubmenu(menu, sub.id)).toBe(false);
    expect(addSubmenu(menu, sub.id)).toBeNull();
    menu.maxDepth = 3;
    expect(addSubmenu(menu, sub.id)).not.toBeNull();
  });

  it('removes a menu with its sub menus, but never the main menu', () => {
    const menu = createMenuStructure();
    const sub = addSubmenu(menu, ROOT_MENU_ID)!;
    const subSub = addSubmenu(menu, sub.id)!;
    expect(removeMenu(menu, ROOT_MENU_ID)).toBe(false);
    expect(removeMenu(menu, sub.id)).toBe(true);
    expect(findMenu(menu, sub.id)).toBeNull();
    expect(findMenu(menu, subSub.id)).toBeNull();
    expect(menu.root.children).toEqual([]);
  });

  it('links an entry once per menu, but in several menus', () => {
    const menu = createMenuStructure();
    const sub = addSubmenu(menu, ROOT_MENU_ID)!;
    const address = { index: 0x2000, sub: 1 };
    expect(addMenuItem(menu.root, address)).toBe(true);
    expect(addMenuItem(menu.root, { ...address })).toBe(false);
    expect(addMenuItem(sub, address)).toBe(true);
    expect(removeMenuItem(menu.root, address)).toBe(true);
    expect(menu.root.items).toEqual([]);
    expect(sub.items).toEqual([address]);
  });

  it('moves a menu only within the maximum depth and not below itself', () => {
    const menu = createMenuStructure();
    const a = addSubmenu(menu, ROOT_MENU_ID)!;
    const b = addSubmenu(menu, ROOT_MENU_ID)!;
    const a1 = addSubmenu(menu, a.id)!;
    expect(canMoveMenu(menu, a.id, a1.id)).toBe(false); // below its own sub menu
    expect(canMoveMenu(menu, a.id, ROOT_MENU_ID)).toBe(false); // already there
    expect(canMoveMenu(menu, ROOT_MENU_ID, a.id)).toBe(false);
    expect(canMoveMenu(menu, a.id, b.id)).toBe(false); // a with a1 below b: 4 levels
    expect(moveMenu(menu, a1.id, b.id)).toBe(true);
    expect(a.children).toEqual([]);
    expect(b.children).toEqual([a1]);
    expect(a1.parentId).toBe(b.id);
  });

  it('round-trips through the characteristics', () => {
    const menu = createMenuStructure();
    menu.maxDepth = 4;
    const a = addSubmenu(menu, ROOT_MENU_ID)!;
    const b = addSubmenu(menu, a.id)!;
    a.name = 'Settings';
    a.labels = { de: 'Einstellungen', en: 'Settings' };
    addMenuItem(menu.root, { index: 0x2000, sub: null });
    addMenuItem(b, { index: 0x2001, sub: 1 });
    addMenuItem(b, { index: 0x6000, sub: null });
    const characteristics = menuCharacteristics(menu);
    expect(characteristics).toContainEqual(['CO_menu:1', '{"parentId":0,"name":"Settings","items":[]}']);
    expect(characteristics).toContainEqual(['CO_menuLabel:1:de', 'Einstellungen']);
    expect(characteristics).toContainEqual(['CO_menu:2', '{"parentId":1,"name":"Menu 2","items":["0x2001:01","0x6000"]}']);
    expect(parseMenuCharacteristics(characteristics)).toEqual(menu);
  });

  it('reads nothing as no menu structure and repairs broken parents', () => {
    expect(parseMenuCharacteristics([])).toBeUndefined();
    const menu = parseMenuCharacteristics([
      ['CO_menu:1', '{"parentId":2,"name":"A","items":["nonsense","0x2000"]}'],
      ['CO_menu:2', '{"parentId":1,"name":"B","items":[]}'],
      ['CO_menu:3', '{"parentId":9,"name":"C","items":[]}'],
      ['CO_menu:4', 'not json'],
    ])!;
    expect(menu.root.children.map((node) => node.name)).toEqual(['A', 'C']);
    expect(findMenu(menu, 1)!.children.map((node) => node.name)).toEqual(['B']);
    expect(findMenu(menu, 1)!.items).toEqual([{ index: 0x2000, sub: null }]);
    expect(findMenu(menu, 4)).toBeNull();
  });
});
