// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { addMenuItem, addSubmenu, createMenu, setMenuLabel } from './menu';
import { parseXdd, writeXdd } from './xdd-codec';

const demoUi = readFileSync(resolve(process.cwd(), 'public/demo_io.xui'), 'utf8');

describe('menu structure in the user interface file', () => {
  it('leaves a file without menus as it is', () => {
    const document = parseXdd(demoUi);

    expect(document.menu).toBeUndefined();
    expect(writeXdd(document)).not.toContain('CO_menu');
  });

  it('writes the menu structure into the file and reads it back', () => {
    const document = parseXdd(demoUi);
    const menu = createMenu();
    const first = addSubmenu(menu, menu.root.id)!;
    const child = addSubmenu(menu, first.id)!;
    setMenuLabel(child, 'de', 'Ausgänge <&> "A"');
    addMenuItem(document, child, { index: 0x2000, sub: 1 });
    addMenuItem(document, menu.root, { index: 0x2000, sub: null });
    addMenuItem(document, menu.root, { index: 0x7fff, sub: null }); // dangling: kept
    document.menu = menu;

    const read = parseXdd(writeXdd(document));

    expect(read.menu).toEqual(menu);
    expect(read.textInfo).toEqual(document.textInfo);
    expect(read.objects).toEqual(document.objects);
  });
});
