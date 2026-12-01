import { describe, expect, it } from 'vitest';
import { createEmptyDocument, createEntry } from '../model/device';
import {
  addMenuItem,
  addSubmenu,
  canAddSubmenu,
  canMoveMenu,
  createMenu,
  deleteMenu,
  findMenu,
  hasMenuItem,
  isDangling,
  isMenuEmpty,
  menuNodes,
  menuProperties,
  moveMenu,
  readMenuProperties,
  removeMenuItem,
  setMenuLabel,
  technicalLabel,
} from './menu';
import { writeXdd } from './xdd-codec';

function metaDocument() {
  const document = createEmptyDocument();
  document.textInfo.metaProject = true;
  document.objects.push(
    createEntry({ index: 0x2000, name: 'Outputs', objectType: 'ARRAY', subObjects: [
      createEntry({ index: 0x2000, subIndex: 0, name: 'Highest sub-index supported' }),
      createEntry({ index: 0x2000, subIndex: 1, name: 'Output 1' }),
    ] }),
    createEntry({ index: 0x2100, name: 'Temperature' }),
  );
  return document;
}

describe('menu tree', () => {
  it('labels the menus by their level and numbers them per parent menu', () => {
    const menu = createMenu();
    const first = addSubmenu(menu, menu.root.id)!;
    const second = addSubmenu(menu, menu.root.id)!;
    const child = addSubmenu(menu, second.id)!;
    addSubmenu(menu, second.id);
    const grandChild = addSubmenu(menu, child.id)!;

    expect(technicalLabel(menu, menu.root)).toBe('Mainmenu');
    expect(menuNodes(menu).map((node) => technicalLabel(menu, node)))
      .toEqual(['Mainmenu', 'Menu 1', 'Menu 2', 'Menu 2.1', 'Menu 2.1.1', 'Menu 2.2']);
    expect(first.parentId).toBe(menu.root.id);
    expect(grandChild.parentId).toBe(child.id);
    expect(new Set(menuNodes(menu).map((node) => node.id)).size).toBe(6);
  });

  it('adds sub menus only up to the maximum depth', () => {
    const menu = createMenu();
    menu.maxDepth = 2;
    const first = addSubmenu(menu, menu.root.id)!;
    const second = addSubmenu(menu, first.id)!;

    expect(canAddSubmenu(menu, second)).toBe(false);
    expect(addSubmenu(menu, second.id)).toBeNull();
    menu.maxDepth = 3;
    expect(technicalLabel(menu, addSubmenu(menu, second.id)!)).toBe('Menu 1.1.1');
  });

  it('keeps the gaps after deleting and numbers new menus with the highest number plus 1', () => {
    const menu = createMenu();
    const first = addSubmenu(menu, menu.root.id)!;
    addSubmenu(menu, first.id);
    addSubmenu(menu, menu.root.id);
    const third = addSubmenu(menu, menu.root.id)!;

    expect(deleteMenu(menu, first.id)).toBe(true);
    expect(deleteMenu(menu, menu.root.id)).toBe(false);
    expect(menuNodes(menu).map((node) => technicalLabel(menu, node))).toEqual(['Mainmenu', 'Menu 2', 'Menu 3']);
    expect(technicalLabel(menu, third)).toBe('Menu 3');
    expect(technicalLabel(menu, addSubmenu(menu, menu.root.id)!)).toBe('Menu 4');
  });

  it('moves a menu with its sub menus and labels them by the new place', () => {
    const menu = createMenu();
    const first = addSubmenu(menu, menu.root.id)!;
    const second = addSubmenu(menu, menu.root.id)!;
    const child = addSubmenu(menu, first.id)!;
    addSubmenu(menu, second.id);

    expect(moveMenu(menu, first.id, second.id)).toBe(true);
    expect(technicalLabel(menu, first)).toBe('Menu 2.2');
    expect(technicalLabel(menu, child)).toBe('Menu 2.2.1');
    expect(findMenu(menu, menu.root.id)!.children).toEqual([second]);
  });

  it('does not move a menu into itself, to its own parent, the main menu or beyond the maximum depth', () => {
    const menu = createMenu();
    const first = addSubmenu(menu, menu.root.id)!;
    const second = addSubmenu(menu, menu.root.id)!;
    const child = addSubmenu(menu, first.id)!;
    const grandChild = addSubmenu(menu, child.id)!;

    expect(canMoveMenu(menu, first.id, first.id)).toBe(false);
    expect(canMoveMenu(menu, first.id, grandChild.id)).toBe(false);
    expect(canMoveMenu(menu, first.id, menu.root.id)).toBe(false);
    expect(canMoveMenu(menu, menu.root.id, second.id)).toBe(false);
    expect(canMoveMenu(menu, first.id, second.id)).toBe(false); // would be 4 levels deep
    expect(canMoveMenu(menu, child.id, second.id)).toBe(true);
    menu.maxDepth = 4;
    expect(canMoveMenu(menu, first.id, second.id)).toBe(true);
  });
});

describe('menu items', () => {
  it('links an entry once per menu, but in several menus', () => {
    const document = metaDocument();
    const menu = createMenu();
    const sub = addSubmenu(menu, menu.root.id)!;

    expect(addMenuItem(document, menu.root, { index: 0x2100, sub: 0 })).toBe(true);
    expect(addMenuItem(document, menu.root, { index: 0x2100, sub: null })).toBe(false);
    expect(addMenuItem(document, sub, { index: 0x2100, sub: 0 })).toBe(true);
    expect(addMenuItem(document, menu.root, { index: 0x2000, sub: null })).toBe(true);
    expect(addMenuItem(document, menu.root, { index: 0x2000, sub: 0 })).toBe(true); // sub 0 of the ARRAY, not the ARRAY
    expect(menu.root.items).toEqual([{ index: 0x2100, sub: null }, { index: 0x2000, sub: null }, { index: 0x2000, sub: 0 }]);
    expect(hasMenuItem(document, sub, { index: 0x2000, sub: 1 })).toBe(false);
  });

  it('removes a link from one menu only and marks links without entry as dangling', () => {
    const document = metaDocument();
    const menu = createMenu();
    const sub = addSubmenu(menu, menu.root.id)!;
    addMenuItem(document, menu.root, { index: 0x2100, sub: 0 });
    addMenuItem(document, sub, { index: 0x2100, sub: 0 });

    expect(removeMenuItem(menu.root, 0)).toBe(true);
    expect(menu.root.items).toEqual([]);
    expect(sub.items).toHaveLength(1);
    expect(document.objects).toHaveLength(2);

    expect(isDangling(document, sub.items[0])).toBe(false);
    document.objects = document.objects.filter((object) => object.index !== 0x2100);
    expect(isDangling(document, sub.items[0])).toBe(true);
    expect(sub.items).toHaveLength(1); // kept, not removed automatically
  });
});

describe('menu properties', () => {
  it('stores nothing for an unused menu', () => {
    expect(isMenuEmpty(undefined)).toBe(true);
    expect(menuProperties(createMenu())).toEqual([]);
    expect(readMenuProperties([])).toBeNull();
    expect(writeXdd(createEmptyDocument())).not.toContain('CO_menu');
  });

  it('stores the tree, the links and the labels and reads them back', () => {
    const document = metaDocument();
    const menu = createMenu();
    menu.maxDepth = 4;
    const first = addSubmenu(menu, menu.root.id)!;
    const second = addSubmenu(menu, menu.root.id)!;
    const child = addSubmenu(menu, second.id)!;
    deleteMenu(menu, first.id);
    setMenuLabel(menu.root, 'de', 'Hauptmenü');
    setMenuLabel(child, 'de', 'Ausgänge: "A"');
    setMenuLabel(child, 'en', 'Outputs');
    addMenuItem(document, child, { index: 0x2000, sub: 1 });
    addMenuItem(document, child, { index: 0x2100, sub: 0 });
    addMenuItem(document, menu.root, { index: 0x2100, sub: 0 });

    const properties = menuProperties(menu);
    expect(properties).toContainEqual(['CO_menuMaxDepth', '4']);
    expect(properties).toContainEqual([`CO_menu:${child.id}`, `{"parentId":"${second.id}","number":1,"items":["0x2000:01","0x2100"]}`]);
    expect(properties).toContainEqual([`CO_menuLabel:${child.id}:de`, 'Ausgänge: "A"']);

    const read = readMenuProperties(properties)!;
    expect(read).toEqual(menu);
    expect(menuNodes(read).map((node) => technicalLabel(read, node))).toEqual(['Mainmenu', 'Menu 2', 'Menu 2.1']);

    document.menu = menu;
    const xml = writeXdd(document);
    expect(xml).toContain(`<label lang="en">CO_menu:${child.id}</label>`);
    expect(xml).toContain('<label lang="en">{&quot;parentId&quot;:null,&quot;number&quot;:0,&quot;items&quot;:[&quot;0x2100&quot;]}</label>');
  });

  it('keeps menus whose parent is missing or that form a loop', () => {
    const read = readMenuProperties([
      ['CO_menu:0', '{"parentId":null,"items":[]}'],
      ['CO_menu:5', '{"parentId":"9","number":1,"items":["0x2000","nonsense"]}'],
      ['CO_menu:6', '{"parentId":"7","number":1,"items":[]}'],
      ['CO_menu:7', '{"parentId":"6","number":1,"items":[]}'],
      ['CO_menu:8', 'not json'],
    ])!;

    // the loop 6 <-> 7 is opened at its first menu
    expect(menuNodes(read).map((node) => node.id)).toEqual(['0', '5', '6', '7']);
    expect(menuNodes(read).map((node) => technicalLabel(read, node))).toEqual(['Mainmenu', 'Menu 1', 'Menu 2', 'Menu 2.1']);
    expect(read.root.children[0].items).toEqual([{ index: 0x2000, sub: null }]);
  });
});
