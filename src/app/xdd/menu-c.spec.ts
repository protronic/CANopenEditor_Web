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
import { MENU_ROOT_ID, addMenuItems, addMenuLink, addMultiObject, addMultiObjectItems, addSdoObject, addSubmenu, createMenuTree,
  setMultiObjectLabel, setMultiObjectSeparator, setSdoDataType, setSdoDecimals, setSdoIndex, setSdoNodeId, setSdoNodeIdObject,
  setSdoObjectLabel, setSdoSub } from './menu';
import { MetaAddress, formatMetaAddress } from './meta';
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
    expect(content).toContain('static const ui_menu_row_t rows_0[] = { { UI_MENU_ROW_ITEM, 0 } }; /* Mainmenu */');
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
    expect(content).toContain('.par = 1.0f,');  // no PAR set: square pixels
    expect(content).toContain('.max_depth = 4,');
    expect(content).toContain('.menu_count = 2,');
    expect(content).toContain('.rows = rows_0,');
    expect(content).toContain('.row_count = 1,');
  });

  it('writes address, data type, unit, multiplier and value texts of the linked entries', () => {
    const { content } = writeMenuC(metaDocument(), null, tree());
    expect(content).toContain('.index = 0x2100,');
    expect(content).toContain('.type = UI_MENU_TYPE_INTEGER,');
    expect(content).toContain('.unit = "°C",');
    expect(content).toContain('.multiplier = 0.1f,');
    expect(content).toContain('.decimals = 1,');
    expect(content).toContain('.labels = { "Temperatur", "Temperature", NULL, NULL },');
    // the value texts of the output: 0 = Aus/Off, 1 = Ein/On, none of them silent
    expect(content).toContain('static const ui_menu_value_t values_1[] = { /* 0x2000:01 */');
    expect(content).toContain('{ 0, { "Aus", "Off", NULL, NULL }, false },');
    expect(content).toContain('{ 1, { "Ein", "On", NULL, NULL }, false },');
    expect(content).toContain('.values = values_1,');
    expect(content).toContain('.value_count = 2,');
    expect(content).toContain('.type = UI_MENU_TYPE_BOOLEAN,');
  });

  it('marks a value that stays silent in its row of the value table', () => {
    const document = metaDocument();
    const menu = tree();
    const entry = document.objects[0].subObjects[1];
    // the editor clears the texts of a value that is marked silent
    entry.texts = { 'label:de': 'Ausgang 1', 'label:en': 'Output 1', 'value.0:de': 'Aus', 'value.0:en': 'Off' };
    entry.blankValues = [1];
    const { content } = writeMenuC(document, null, menu);

    expect(content).toContain('{ 0, { "Aus", "Off", NULL, NULL }, false },');
    expect(content).toContain('{ 1, { NULL, NULL, NULL, NULL }, true },');
  });

  it('writes the pixel aspect ratio of the display as a float constant', () => {
    const document = metaDocument();
    document.menuPar = 1.5;
    expect(writeMenuC(document, null, tree()).content).toContain('.par = 1.5f,');

    document.menuPar = 1.0667;
    expect(writeMenuC(document, null, tree()).content).toContain('.par = 1.0667f,');

    document.menuPar = 2;
    expect(writeMenuC(document, null, tree()).content).toContain('.par = 2.0f,');
  });

  it('writes a link with the menu it opens', () => {
    const menu = tree();
    const link = addMenuLink(menu, MENU_ROOT_ID)!;
    link.linkTargetId = menu.root.children[0].id; // Menu 1, the second menu of the table
    const { content, warnings } = writeMenuC(metaDocument(), null, menu);

    expect(content).toContain('      .link = true,\n      .target = 1,\n');
    // a menu keeps neither field: it holds its own entries
    expect(content.match(/\.link = true,/g)).toHaveLength(1);
    expect(warnings).not.toContainEqual(expect.stringContaining('link'));

    // a link without a menu behind it opens nothing, so the export says what to fix
    link.linkTargetId = '';
    const empty = writeMenuC(metaDocument(), null, menu);
    expect(empty.content).toContain('      .target = UI_MENU_TARGET_NONE,');
    expect(empty.warnings).toContainEqual(expect.stringContaining('the link opens no menu'));
    link.linkTargetId = 'gone';
    expect(writeMenuC(metaDocument(), null, menu).warnings)
      .toContainEqual(expect.stringContaining('names a menu that is not in the structure'));
  });

  it('writes whether a menu asks for the PIN', () => {
    const menu = tree();
    expect(writeMenuC(metaDocument(), null, menu).content).toContain('.require_pin = false,');

    // the submenu behind the lock: the display keeps its row hidden until the PIN was entered
    menu.root.children[0].requirePin = true;
    const { content } = writeMenuC(metaDocument(), null, menu);
    expect(content).toContain('.require_pin = true,');
    // the main menu is never locked, so the field stays false there
    expect(content.match(/\.require_pin = true,/g)).toHaveLength(1);
  });

  it('writes the UI template of the menus that name one, after the name', () => {
    const menu = tree();
    const plain = writeMenuC(metaDocument(), null, menu).content;
    // without a name the line is left out: the export also compiles with a ui_menu.h without the field
    expect(plain).not.toContain('.ui_template');

    menu.root.children[0].uiTemplate = 'tile';
    const { content } = writeMenuC(metaDocument(), null, menu);
    expect(content).toContain('      .name = "Menu 1",\n      .ui_template = "tile",\n      .labels = ');
    // only the menu with a name gets the line; everything else is as before
    expect(content.match(/\.ui_template = /g)).toHaveLength(1);
    expect(content.replace('      .ui_template = "tile",\n', '')).toBe(plain);

    // the main menu can name a template as well
    menu.root.uiTemplate = 'overview';
    const both = writeMenuC(metaDocument(), null, menu).content;
    expect(both).toContain('      .name = "Mainmenu",\n      .ui_template = "overview",\n');
    expect(both.match(/\.ui_template = /g)).toHaveLength(2);
  });

  it('writes an entry once, however many menus link it', () => {
    const document = metaDocument();
    const menu = tree();
    addMenuItems(menu.root, [{ index: 0x2000, sub: 1 }]);
    const { content } = writeMenuC(document, null, menu);
    expect(content).toContain('.row_count = 2,'); // temperature and output in the main menu
    expect(content.match(/\.index = 0x2000,/g)).toHaveLength(1);
    expect(content).toContain('static const ui_menu_row_t rows_0[] = { { UI_MENU_ROW_ITEM, 0 }, { UI_MENU_ROW_ITEM, 1 } }; /* Mainmenu */');
    expect(content).toContain('static const ui_menu_row_t rows_1[] = { { UI_MENU_ROW_ITEM, 1 } }; /* Menu 1 */');
  });

  it('writes an SDO object with its remote node, address, data size and row kind', () => {
    const document = metaDocument();
    const menu = tree();
    const sdo = addSdoObject(menu.root)!;
    setSdoObjectLabel(sdo, 'de', 'Fernwert');
    setSdoObjectLabel(sdo, 'en', 'Remote value');
    setSdoNodeId(sdo, 42);
    setSdoIndex(sdo, 0x3456);
    setSdoSub(sdo, 2);
    setSdoDataType(sdo, 'REAL32');
    setSdoDecimals(sdo, 3);

    const { content, warnings } = writeMenuC(document, null, menu);
    expect(content).toContain('.node_id = 42,');
    expect(content).toContain('.data_size = 4,');
    expect(content).toContain('.type = UI_MENU_TYPE_REAL,');
    expect(content).toContain('.name = "SDO 42 0x3456:02",');
    expect(content).toContain('.labels = { "Fernwert", "Remote value", NULL, NULL },');
    expect(content).toContain('.decimals = 3,');
    expect(content).toContain('{ UI_MENU_ROW_SDO, 1 }');
    expect(content.match(/\.node_id = /g)).toHaveLength(1);
    // a fixed node ID exports exactly as before, without the source fields
    expect(content).not.toContain('UI_MENU_NODE_ID_FROM_OD');
    expect(content).not.toContain('.node_id_index');
    expect(content).not.toContain('.node_id_sub');
    expect(warnings).not.toContainEqual(expect.stringContaining('SDO 42'));
  });

  it('writes a node ID source as UI_MENU_NODE_ID_FROM_OD with the source address', () => {
    const document = metaDocument();
    document.objects.push(createEntry({ index: 0x2200, name: 'NodeId', dataType: 'UNSIGNED8' }));
    const menu = tree();
    const sdo = addSdoObject(menu.root)!;
    setSdoObjectLabel(sdo, 'de', 'Fernwert');
    setSdoNodeId(sdo, 42);
    setSdoIndex(sdo, 0x3456);
    setSdoSub(sdo, 2);
    setSdoNodeIdObject(sdo, { index: 0x2200, sub: null }, document);

    const { content, warnings } = writeMenuC(document, null, menu);
    expect(content).toContain('.node_id = UI_MENU_NODE_ID_FROM_OD,');
    expect(content).toContain('.node_id_index = 0x2200,');
    expect(content).toContain('.node_id_sub = 0,');
    expect(content).toContain('.data_size = 2,'); // UNSIGNED16 payload of the remote value
    expect(content).toContain('.name = "SDO @0x2200:00 0x3456:02",');
    expect(content).not.toContain('.node_id = 42,');
    // only the SDO item carries the three fields; the local items of the tree emit none of them
    expect(content.match(/\.node_id/g)).toHaveLength(3);
    expect(warnings).not.toContainEqual(expect.stringContaining('node ID source'));

    // a sub entry source keeps its sub-index and is validated against the object dictionary when one is open
    const od = createEmptyDocument();
    od.objects.push(createEntry({
      index: 0x2300,
      name: 'Sources',
      objectType: 'RECORD',
      subObjects: [createEntry({ index: 0x2300, subIndex: 1, name: 'NodeIdSub', dataType: 'UNSIGNED8' })],
    }));
    expect(setSdoNodeIdObject(sdo, { index: 0x2300, sub: 1 }, od)).toBe(true);
    const fromOd = writeMenuC(document, od, menu);
    expect(fromOd.content).toContain('.node_id = UI_MENU_NODE_ID_FROM_OD,');
    expect(fromOd.content).toContain('.node_id_index = 0x2300,');
    expect(fromOd.content).toContain('.node_id_sub = 1,');
    expect(fromOd.warnings).not.toContainEqual(expect.stringContaining('node ID source'));
  });

  it('omits a row whose node ID source is missing, no readable UNSIGNED8 or a complex parent', () => {
    const document = metaDocument();
    document.objects.push(createEntry({ index: 0x2201, name: 'NodeIdWriteOnly', dataType: 'UNSIGNED8', access: 'write' }));
    const cases: MetaAddress[] = [
      { index: 0x2999, sub: 0 }, // missing entry
      { index: 0x2100, sub: 0 }, // INTEGER16 VAR
      { index: 0x2201, sub: 0 }, // write-only UNSIGNED8
      { index: 0x2000, sub: null }, // the ARRAY itself, not one of its sub entries
      { index: 0x2000, sub: 1 }, // BOOLEAN sub entry
    ];
    for (const address of cases) {
      const menu = tree();
      const sdo = addSdoObject(menu.root)!;
      // as read from a file: a parseable source is kept even when it is invalid
      sdo.nodeIdObject = address;
      const { content, warnings } = writeMenuC(document, null, menu);
      expect(warnings.join(' ')).toContain(`node ID source ${formatMetaAddress(address)}`);
      expect(content).not.toContain('UI_MENU_ROW_SDO');
      expect(content).not.toContain('.node_id');
    }
  });

  it('deduplicates remote items by their node ID source as well', () => {
    const document = metaDocument();
    document.objects.push(
      createEntry({ index: 0x2200, name: 'NodeIdA', dataType: 'UNSIGNED8' }),
      createEntry({ index: 0x2201, name: 'NodeIdB', dataType: 'UNSIGNED8' }),
    );
    const menu = createMenuTree();
    const first = addSdoObject(menu.root)!;
    setSdoNodeId(first, 42);
    setSdoNodeIdObject(first, { index: 0x2200, sub: 0 }, document);
    const second = addSdoObject(menu.root)!;
    setSdoNodeId(second, 42);
    setSdoNodeIdObject(second, { index: 0x2201, sub: 0 }, document);
    // an equal configuration shares its record with the first row
    const third = addSdoObject(menu.root)!;
    setSdoNodeId(third, 42);
    setSdoNodeIdObject(third, { index: 0x2200, sub: 0 }, document);

    const { content } = writeMenuC(document, null, menu);
    expect(content.match(/\.node_id = UI_MENU_NODE_ID_FROM_OD,/g)).toHaveLength(2);
    expect(content).toContain('.node_id_index = 0x2200,');
    expect(content).toContain('.node_id_index = 0x2201,');
    // three rows name the two shared items
    expect(content.match(/UI_MENU_ROW_SDO/g)).toHaveLength(3);
    expect(content).toContain('{ UI_MENU_ROW_SDO, 0 }, { UI_MENU_ROW_SDO, 1 }, { UI_MENU_ROW_SDO, 0 }');
  });

  it('reports an invalid SDO configuration instead of hiding it', () => {
    const menu = createMenuTree();
    const sdo = addSdoObject(menu.root)!;
    sdo.nodeId = 0;
    sdo.index = 0;
    sdo.dataType = 'UNKNOWN';
    sdo.decimals = 99;
    const { content, warnings } = writeMenuC(metaDocument(), null, menu);
    expect(warnings).toContainEqual(expect.stringContaining('invalid CANopen node ID'));
    expect(warnings).toContainEqual(expect.stringContaining('invalid remote object address'));
    expect(warnings).toContainEqual(expect.stringContaining('unsupported remote data type'));
    expect(warnings).toContainEqual(expect.stringContaining('invalid decimal places'));
    expect(content).not.toContain('UI_MENU_ROW_SDO');
    expect(content).not.toContain('.node_id');
  });

  it('omits removed SDO types without changing local data type export', () => {
    const removed = [
      'INTEGER24', 'INTEGER40', 'INTEGER48', 'INTEGER56',
      'UNSIGNED24', 'UNSIGNED40', 'UNSIGNED48', 'UNSIGNED56',
    ] as const;
    for (const dataType of removed) {
      const menu = createMenuTree();
      const sdo = addSdoObject(menu.root)!;
      sdo.dataType = dataType;
      const { content, warnings } = writeMenuC(metaDocument(), null, menu);
      expect(warnings.join(' ')).toContain('unsupported remote data type');
      expect(warnings.join(' ')).toContain(dataType);
      expect(content).not.toContain('UI_MENU_ROW_SDO');
      expect(content).not.toContain('.node_id');
    }

    const document = metaDocument();
    document.objects[1].dataType = 'INTEGER24';
    const menu = createMenuTree();
    addMenuItems(menu.root, [{ index: 0x2100, sub: 0 }]);
    const { content } = writeMenuC(document, null, menu);
    expect(content).toContain('.type = UI_MENU_TYPE_INTEGER,');
    expect(content).toContain('{ UI_MENU_ROW_ITEM, 0 }');
  });

  it('writes a multi object with its label, its entries and its separator', () => {
    const document = metaDocument();
    const menu = tree();
    const multi = addMultiObject(menu.root)!;
    setMultiObjectLabel(multi, 'de', 'Antrieb');
    setMultiObjectSeparator(multi, ' / ');
    addMultiObjectItems(multi, [{ index: 0x2100, sub: 0 }, { index: 0x2000, sub: 1 }]);
    const { content, warnings } = writeMenuC(document, null, menu);

    // the addresses it shows, the label per language and the text between two values
    expect(content).toContain('static const uint16_t multi_items_0[] = { 0, 1 }; /* Mainmenu */');
    expect(content).toContain('static const ui_menu_multi_t menu_multis[] = {');
    expect(content).toContain('      .labels = { "Antrieb", NULL, NULL, NULL },');
    expect(content).toContain('      .items = multi_items_0,');
    expect(content).toContain('      .item_count = 2,');
    expect(content).toContain('      .separator = " / ",');
    // the row of the multi object stands next to the linked entry of the menu, in display order
    expect(content).toContain('static const ui_menu_row_t rows_0[] = { { UI_MENU_ROW_ITEM, 0 }, { UI_MENU_ROW_MULTI, 0 } }; /* Mainmenu */');
    expect(content).toContain('.multis = menu_multis,');
    expect(content).toContain('.multi_count = 1,');
    // a linked entry is written once, so the object of the multi object is no second record
    expect(content.match(/\.index = 0x2100,/g)).toHaveLength(1);
    expect(warnings).not.toContainEqual(expect.stringContaining('multi object'));
  });

  it('reports a multi object without a label and without entries', () => {
    const menu = tree();
    addMultiObject(menu.root);
    const { warnings } = writeMenuC(metaDocument(), null, menu);
    expect(warnings).toContainEqual(expect.stringContaining('a multi object has no label in any language'));
    expect(warnings).toContainEqual(expect.stringContaining('a multi object shows no object'));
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

  it('writes the colors of a menu and the defaults of the user interface', () => {
    const document = metaDocument();
    document.menuDefaults = { background: '#efe9de', itemText: '#1c2422', headerBackground: '#efe9de', line: '#cfc7b6' };
    const menu = tree();
    const drive = menu.root.children[0];
    drive.colors = { submenuSelectedBackground: '#0f6e6b', stickyLine: '#d1cec6' };
    const { content } = writeMenuC(document, null, menu);
    expect(content).toContain('      .colors = {');
    expect(content).toContain('        .submenu_selected_background = 0x0F6E6B,');
    expect(content).toContain('        .sticky_line = 0xD1CEC6,');
    expect(content).toContain('    .defaults = {');
    expect(content).toContain('      .background = 0xEFE9DE,');
    expect(content).toContain('      .item_text = 0x1C2422,');
    expect(content).toContain('      .header_background = 0xEFE9DE,');
    // tells the display that a role that is not set is marked, so black stays black
    expect(content).toContain('.colors_version = UI_MENU_COLORS_VERSION,');
    // every menu writes its colors: the roles it does not set follow the defaults
    expect(content.match(/\.colors = \{/g)).toHaveLength(2);
    expect(content).toContain('        .background = UI_MENU_COLOR_NONE,');
  });

  it('keeps black a color of its own and marks the roles that are not set', () => {
    const document = metaDocument();
    const menu = tree();
    menu.root.children[0].colors = { itemText: '#000000', itemBackground: '#000000', line: '#ffffff' };
    const { content } = writeMenuC(document, null, menu);
    expect(content).toContain('        .item_text = 0x000000,');
    expect(content).toContain('        .item_background = 0x000000,');
    expect(content).toContain('        .line = 0xFFFFFF,');
    // the roles that are not set must not turn into black
    expect(content).toContain('        .submenu_text = UI_MENU_COLOR_NONE,');
    // black is written as it is; only the menu without colors leaves its role open, the defaults carry
    // the palette and are written in full
    expect(content.match(/\.item_text = 0x000000,/g) ?? []).toHaveLength(1);
    expect(content.match(/\.item_text = UI_MENU_COLOR_NONE,/g) ?? []).toHaveLength(1);
  });

  it('writes the palette as the defaults where the user interface sets no color', () => {
    const { content, warnings, notes } = writeMenuC(metaDocument(), null, tree());
    // the menus set nothing, so their roles stay open and follow the defaults
    expect((content.match(/= UI_MENU_COLOR_NONE,/g) ?? []).length).toBe(2 * 13);
    // the defaults are written in full: the palette of the preview, not an empty role
    expect(content).toContain('      .background = 0xF6F2E9,');
    expect(content).toContain('      .item_text = 0x1C2422,');
    expect(content).toContain('      .submenu_selected_background = 0x0F6E6B,');
    expect(content).toContain('      .sticky_line = 0xD1CEC6,');
    expect(content).toContain('      .header_background = 0xF6F2E9,');
    // nothing is wrong with a file without colors, and nothing is left to note either
    expect(warnings).toEqual([]);
    expect(notes).toEqual([]);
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
