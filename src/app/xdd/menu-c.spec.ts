/*
    CANopen Editor Web
    Copyright (C) 2026

    This program is free software: you can redistribute it and/or modify
    it under the terms of the GNU General Public License as published by
    the Free Software Foundation, either version 3 of the License, or
    (at your option) any later version.
*/

import { describe, expect, it } from 'vitest';
import { createEmptyDocument, createEntry } from '../model/device';
import { MENU_ROOT_ID, addMenuItems, addSubmenu, createMenuTree } from './menu';
import { writeMenuC } from './menu-c';

/** User interface with two languages and a few texts, as the Localization tab creates it. */
function metaDocument() {
  const document = createEmptyDocument();
  document.fileName = 'demo_io.xui';
  document.textInfo.languages = ['de', 'en'];
  document.textInfo.fallbackLanguage = 'de';
  document.textInfo.metaProject = true;
  document.objects.push(
    createEntry({
      index: 0x2000,
      name: 'Digital outputs',
      objectType: 'ARRAY',
      dataType: 'BOOLEAN',
      subObjects: [
        createEntry({ index: 0x2000, subIndex: 0, name: 'Highest sub-index supported', dataType: 'UNSIGNED8' }),
        createEntry({
          index: 0x2000, subIndex: 1, name: 'Output 1', dataType: 'BOOLEAN',
          texts: { 'label:de': 'Ausgang 1', 'label:en': 'Output 1', 'value.0:de': 'Aus', 'value.0:en': 'Off', 'value.1:de': 'Ein', 'value.1:en': 'On' },
        }),
      ],
    }),
    createEntry({
      index: 0x2100, name: 'Temperature', dataType: 'INTEGER16', multiplier: '0.1',
      texts: { 'label:de': 'Temperatur', 'label:en': 'Temperature', 'unit:de': '°C', 'unit:en': '°C' },
    }),
    createEntry({ index: 0x2101, name: 'Spare', dataType: 'UNSIGNED32' }),
  );
  return document;
}

/** Main menu with the temperature, and a submenu "Antrieb" with the digital output. */
function tree() {
  const menu = createMenuTree();
  menu.maxDepth = 4;
  addMenuItems(menu.root, [{ index: 0x2100, sub: 0 }]);
  const drive = addSubmenu(menu, MENU_ROOT_ID)!;
  drive.labels = { de: 'Antrieb', en: 'Drive' };
  drive.orientation = 'horizontal';
  drive.anchor = 'bottom';
  drive.alignment = 'fit';
  drive.sticky = true;
  drive.hspace = 12;
  drive.vspace = 5;
  addMenuItems(drive, [{ index: 0x2000, sub: 1 }]);
  return menu;
}

describe('C export of the menu structure', () => {
  it('writes the layouts, labels and languages of all menus', () => {
    const document = metaDocument();
    document.menuFontSize = 25;
    const { fileName, content } = writeMenuC(document, null, tree());
    expect(fileName).toBe('ui_menu_data.c');
    expect(content).toContain('#include "ui_menu.h"');
    // the main menu links the temperature, its submenu the digital output
    expect(content).toContain('static const uint16_t submenus_0[] = { 1 }; /* Mainmenu */');
    expect(content).toContain('static const uint16_t items_0[] = { 0 }; /* Mainmenu */');
    expect(content).toContain('.labels = { "Antrieb", "Drive", NULL, NULL },');
    expect(content).toContain('.orientation = UI_MENU_HORIZONTAL,');
    expect(content).toContain('.anchor = UI_MENU_ANCHOR_BOTTOM,');
    expect(content).toContain('.alignment = UI_MENU_ALIGN_FIT,');
    expect(content).toContain('.sticky = true,');
    expect(content).toContain('.hspace = 12,');
    expect(content).toContain('.vspace = 5,');
    expect(content).toContain('.languages = { "de", "en", NULL, NULL },');
    expect(content).toContain('.language_count = 2,');
    expect(content).toContain('.fallback = 0,');
    expect(content).toContain('.font_px = 25,');
    expect(content).toContain('.max_depth = 4,');
    expect(content).toContain('.menu_count = 2,');
    expect(content).toContain('.item_count = 2,');
  });

  it('writes address, data type, unit, multiplier and value texts of the linked entries', () => {
    const { content } = writeMenuC(metaDocument(), null, tree());
    expect(content).toContain('.index = 0x2100,');
    expect(content).toContain('.type = UI_MENU_TYPE_INTEGER,');
    expect(content).toContain('.unit = "°C",');
    expect(content).toContain('.multiplier = 0.1f,');
    expect(content).toContain('.decimals = 1,');
    expect(content).toContain('.labels = { "Temperatur", "Temperature", NULL, NULL },');
    // the value texts of the output: 0 = Aus/Off, 1 = Ein/On
    expect(content).toContain('static const ui_menu_value_t values_1[] = { /* 0x2000:01 */');
    expect(content).toContain('{ 0, { "Aus", "Off", NULL, NULL } },');
    expect(content).toContain('{ 1, { "Ein", "On", NULL, NULL } },');
    expect(content).toContain('.values = values_1,');
    expect(content).toContain('.value_count = 2,');
    expect(content).toContain('.type = UI_MENU_TYPE_BOOLEAN,');
  });

  it('writes an entry once, however many menus link it', () => {
    const document = metaDocument();
    const menu = tree();
    addMenuItems(menu.root, [{ index: 0x2000, sub: 1 }]);
    const { content } = writeMenuC(document, null, menu);
    expect(content).toContain('.item_count = 2,'); // temperature and output in the main menu
    expect(content.match(/\.index = 0x2000,/g)).toHaveLength(1);
    expect(content).toContain('static const uint16_t items_0[] = { 0, 1 }; /* Mainmenu */');
    expect(content).toContain('static const uint16_t items_1[] = { 1 }; /* Menu 1 */');
  });

  it('escapes quotes and backslashes of the texts', () => {
    const document = metaDocument();
    document.objects[1].texts = { 'label:de': 'Temperatur "außen"', 'label:en': 'C:\\temp' };
    const { content } = writeMenuC(document, null, tree());
    expect(content).toContain('"Temperatur \\"außen\\"", "C:\\\\temp", NULL, NULL');
  });

  it('takes the type of the object dictionary entry when one is given', () => {
    const document = metaDocument();
    const od = createEmptyDocument();
    od.objects.push(createEntry({ index: 0x2100, name: 'Temperature', dataType: 'REAL32', multiplier: '0.01' }));
    const { content } = writeMenuC(document, od, tree());
    expect(content).toContain('.type = UI_MENU_TYPE_REAL,');
    // the multiplier of the user interface wins over the one of the object dictionary
    expect(content).toContain('.multiplier = 0.1f,');
  });

  it('reports links without an entry and menus without labels', () => {
    const document = metaDocument();
    const menu = tree();
    addMenuItems(menu.root, [{ index: 0x3000, sub: 2 }]);
    const { content, warnings } = writeMenuC(document, null, menu);
    expect(warnings.some((warning) => warning.startsWith('0x3000:02: no entry in the user interface'))).toBe(true);
    expect(warnings.some((warning) => warning.startsWith('0x2101:'))).toBe(false);
    expect(content).toContain('.index = 0x3000,');
    expect(content).toContain('.labels = { NULL, NULL, NULL, NULL },');
  });

  it('exports an empty main menu when nothing is configured', () => {
    const { content, warnings } = writeMenuC(metaDocument(), null, undefined);
    expect(content).toContain('.name = "Mainmenu",');
    expect(content).toContain('.menu_count = 1,');
    expect(content).toContain('.item_count = 0,');
    expect(content).toContain('{ 0 } /* no entry is linked in any menu */');
    expect(warnings).toContain('The menu structure is empty; only an empty main menu is exported.');
  });
});
