/*
    CANopen Editor Web
    Copyright (C) 2026

    This program is free software: you can redistribute it and/or modify
    it under the terms of the GNU General Public License as published by
    the Free Software Foundation, either version 3 of the License, or
    (at your option) any later version.
*/

/**
 * C export of the menu structure for the display firmware: the menus with their layout, the entries
 * they link, and the display texts of those entries (labels, unit, value texts). The tables match the
 * types in ui_menu.h of the display project (H5-LVGL-Display), which renders the menu from them and
 * reads the values of the linked entries from its own object dictionary. An SDO object carries a remote
 * node ID and payload size in the same item table; its row is UI_MENU_ROW_SDO and the display reads it
 * with an SDO upload instead.
 *
 * The node ID of an SDO object can come from a local object instead of the fixed value: the item then
 * carries .node_id = UI_MENU_NODE_ID_FROM_OD with .node_id_index and .node_id_sub of a readable
 * UNSIGNED8 entry, and the display reads the node ID from that entry when an SDO request starts. The
 * fixed node ID stays in the editor for older editors and is validated as before, but is not a runtime
 * fallback; a source that is
 * missing, no readable UNSIGNED8 entry or a complex parent omits the row with a warning.
 *
 * The export is self-contained: it needs no meta.c, so a display project that has never seen the
 * texts of the user interface can show the menu 1:1 as in the preview of the Menu Structure tab.
 *
 * Whether a menu asks for the PIN (Require PIN to display) is part of the tables too: the display then
 * keeps the row of that menu hidden until its lock was opened.
 *
 * A multi object is part of the tables as well: ui_menu_multi_t holds its label per language, the entries
 * whose values it shows and the text between two values. A menu keeps its rows in display order
 * (ui_menu_row_t), each naming a linked entry, a multi object or an SDO object, so the display lists
 * them in the order the editor shows.
 *
 * A menu that names a UI template gets .ui_template = "<name>": the display then shows it with the
 * template its firmware registered under that name, and with its general renderer if it knows none.
 * The field in ui_menu_node_t of ui_menu.h is `const char * ui_template;`, NULL means no template.
 * The line is left out for a menu without a name, so such an export also compiles with a ui_menu.h
 * that does not have the field yet.
 *
 * A value text row (ui_menu_value_t) carries a third field, `blank`: a value marked with it stays silent
 * on the display, with neither text nor number. The flag is written for every row, so the table says what
 * it means; a user interface without such marks exports `false` everywhere and the display behaves as
 * before.
 *
 * The pixel aspect ratio of the display is exported as `.par` of the data table (1.0 for square pixels):
 * a display whose pixels are not square shows the menu stretched horizontally by that factor.
 *
 * The colors of the menus are exported as well, as 0xRRGGBB per role: the roles set for a menu, and the
 * defaults of the user interface. A menu writes only the roles it sets itself, so a display takes the
 * menu first, then the defaults; the defaults are written in full, a role the user interface does not set
 * arrives as the palette of the preview (MENU_PALETTE). The palette of the display (UI_MENU_COLOR_* in
 * ui_menu.h) is therefore only the fallback for a table that carries no color at all.
 */

import type { DataTypeName, DeviceDocument, OdEntry } from '../model/device';
import {
  DEFAULT_MENU_DEPTH,
  DEFAULT_MENU_FONT_SIZE,
  DEFAULT_MENU_PAR,
  MENU_COLOR_KEYS,
  MENU_DEFAULT_KEYS,
  MENU_PALETTE,
  SDO_DECIMALS_MAX,
  MenuDefaultKey,
  MenuDefaults,
  MenuNode,
  MenuSdoObject,
  MenuTree,
  isMultiObject,
  isSdoDataType,
  isSdoNodeIdSource,
  isSdoObject,
  menuNodes,
  sdoAddress,
  sdoDataSize,
  sdoName,
} from './menu';
import {
  MetaAddress,
  entryAt,
  fallbackOf,
  formatMetaAddress,
  getText,
  isComplex,
  isValidMultiplier,
  languagesOf,
  valueTexts,
} from './meta';

/** Number of language slots in the exported tables; must match UI_MENU_LANG_MAX in ui_menu.h. */
export const MENU_C_LANGUAGE_SLOTS = 4;
/** File name the display project expects; the exported tables are named ui_menu_data. */
export const MENU_C_FILE_NAME = 'ui_menu_data.c';

export interface MenuCResult {
  fileName: string;
  content: string;
  /** What needs attention: links without an entry, entries without a label, an empty or too large structure. */
  warnings: string[];
  /** What the export did without anything to fix: no color in the file, languages that are left out. */
  notes: string[];
}

/** An item as written into the item table: a local linked entry or a remote SDO object. */
interface ItemRecord {
  address: MetaAddress;
  /** Object index and sub-index, as the object dictionary of the display knows them. */
  index: number;
  sub: number;
  /** 0 for a local object, or the CANopen node ID of a remote SDO server. */
  nodeId: number;
  /** Local object the node ID is read from at runtime; undefined for a fixed node ID and for local items. */
  nodeIdSource?: MetaAddress;
  /** Payload size of a remote numeric value; 0 for local values and variable-length strings. */
  dataSize: number;
  type: string;
  name: string;
  labels: string[];
  unit: string;
  multiplier: number;
  decimals: number;
  values: { value: number; texts: string[]; blank: boolean }[];
}

/** A multi object as written into its table: the label of its row and the entries it shows. */
interface MultiRecord {
  /** Technical label of the menu it belongs to, for the comments of the export. */
  menu: string;
  labels: string[];
  /** Positions in the item table, in display order. */
  items: number[];
  separator: string;
}

function cString(text: string): string {
  if (!text) {
    return 'NULL';
  }
  const escaped = text
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n')
    .replace(/\t/g, '\\t');
  return `"${escaped}"`;
}

/**
 * C float constant of the pixel aspect ratio: up to four decimals, but always with a decimal point,
 * so that 1 reads 1.0f and 1.5 reads 1.5f.
 */
function parConstant(par: number): string {
  const text = String(Number(par.toFixed(4)));
  return `${text.includes('.') ? text : `${text}.0`}f`;
}

/** C constant of the data type, as far as the display needs it to read and format the value. */
function dataTypeConstant(type: DataTypeName | undefined): string {
  switch (type) {
    case 'BOOLEAN':
      return 'UI_MENU_TYPE_BOOLEAN';
    case 'INTEGER8':
    case 'INTEGER16':
    case 'INTEGER24':
    case 'INTEGER32':
    case 'INTEGER40':
    case 'INTEGER48':
    case 'INTEGER56':
    case 'INTEGER64':
      return 'UI_MENU_TYPE_INTEGER';
    case 'UNSIGNED8':
    case 'UNSIGNED16':
    case 'UNSIGNED24':
    case 'UNSIGNED32':
    case 'UNSIGNED40':
    case 'UNSIGNED48':
    case 'UNSIGNED56':
    case 'UNSIGNED64':
      return 'UI_MENU_TYPE_UNSIGNED';
    case 'REAL32':
    case 'REAL64':
      return 'UI_MENU_TYPE_REAL';
    case 'VISIBLE_STRING':
    case 'UNICODE_STRING':
    case 'OCTET_STRING':
    case 'DOMAIN':
      return 'UI_MENU_TYPE_STRING';
    default:
      return 'UI_MENU_TYPE_OTHER';
  }
}

/**
 * Number of decimals the displayed value needs, as in the preview: the digits after the decimal point
 * of the multiplier ("0.1" shows one decimal).
 */
function decimalsOf(multiplier: number): number {
  const text = String(multiplier);
  if (/e/i.test(text)) {
    const exponent = Number(/e([+-]?\d+)$/i.exec(text)?.[1] ?? 0);
    return exponent < 0 ? Math.min(9, -exponent) : 0;
  }
  return Math.min(9, (text.split('.')[1] ?? '').length);
}

/** One number per language slot; missing languages stay NULL. */
function languageRow(texts: string[]): string {
  const slots: string[] = [];
  for (let i = 0; i < MENU_C_LANGUAGE_SLOTS; i++) {
    slots.push(cString(texts[i] ?? ''));
  }
  return `{ ${slots.join(', ')} }`;
}

/** A color as the tables of the display hold it: 0xRRGGBB, or UI_MENU_COLOR_NONE for a role not set. */
function colorConstant(color: string | undefined): string {
  return color ? `0x${color.replace('#', '').toUpperCase()}` : 'UI_MENU_COLOR_NONE';
}

/** Name of a color role in the tables of the display: itemSelectedText becomes item_selected_text. */
function colorField(key: string): string {
  return key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
}

/**
 * The designated initializers of all color roles of a menu or of the defaults. Every role is written,
 * also the ones the file does not set: the display marks those with UI_MENU_COLOR_NONE and follows the
 * next level, and only that way can black (0x000000) be a color of its own.
 */
function colorInitializers(colors: MenuDefaults, keys: readonly MenuDefaultKey[], indent: string): string[] {
  return keys.map((key) => `${indent}.${colorField(key)} = ${colorConstant(colors[key])},`);
}

function multiplierConstant(text: string): number {
  if (!text || !isValidMultiplier(text)) {
    return 1;
  }
  const value = Number(text);
  return Number.isFinite(value) && value !== 0 ? value : 1;
}

/**
 * Writes the menu structure of a user interface as C source for the display.
 * The first 4 languages of the user interface are exported; the fallback language is marked so the
 * display can use it where a text is missing.
 */
export function writeMenuC(
  meta: DeviceDocument,
  od: DeviceDocument | null,
  tree: MenuTree | undefined,
): MenuCResult {
  const warnings: string[] = [];
  const notes: string[] = [];
  const languages = languagesOf(meta).slice(0, MENU_C_LANGUAGE_SLOTS);
  const fallback = languages.indexOf(fallbackOf(meta));
  const nodes = tree ? menuNodes(tree) : [];
  const menuIndex = new Map<string, number>();
  nodes.forEach(({ node }, position) => menuIndex.set(node.id, position));

  const items: ItemRecord[] = [];
  const itemIndex = new Map<string, number>();

  /** Index of an item in the item table; the same address linked in several menus is written once. */
  const itemOf = (address: MetaAddress): number => {
    const key = formatMetaAddress(address);
    const known = itemIndex.get(key);
    if (known != null) {
      return known;
    }
    const entry = entryAt(meta, address);
    if (!entry) {
      warnings.push(`${key}: no entry in the user interface, the menu shows the address only. Export again after correcting the link.`);
    }
    const odEntry = od ? entryAt(od, address) : null;
    const source = odEntry ?? entry;
    // the preview scales with the multiplier of the object dictionary entry, so the display does too,
    // but a multiplier that is only set in the user interface is used as well
    const multiplier = multiplierConstant(entry?.multiplier || source?.multiplier || '');
    const unit = languages.map((language) => entry ? getText(entry, 'unit', language) : '').find((text) => text) ?? '';
    const texts = entry ? valueTexts(entry) : [];
    const record: ItemRecord = {
      address,
      index: address.index,
      sub: address.sub ?? 0,
      nodeId: 0,
      dataSize: 0,
      type: dataTypeConstant(source?.dataType),
      name: entry?.name ?? '',
      labels: languages.map((language) => entry ? getText(entry, 'label', language) : ''),
      unit,
      multiplier,
      decimals: multiplier === 1 ? 0 : decimalsOf(multiplier),
      values: texts.map((row) => ({
        value: row.value,
        texts: languages.map((language) => row.texts[language] ?? ''),
        blank: row.blank,
      })),
    };
    if (!record.labels.some((text) => text) && record.name) {
      warnings.push(`${key}: no label in any language, the display shows the technical name "${record.name}". Export again after adding a label.`);
    }
    itemIndex.set(key, items.length);
    items.push(record);
    return items.length - 1;
  };

  /**
   * Index of a remote item; equal configurations share a record, different labels, formats or node ID
   * sources do not. Invalid remote rows are omitted: in particular, node ID 0 must never turn into a
   * local OD read. The retained fixed node ID is validated even while a source is set for compatibility
   * with older editors, not as a runtime fallback; the source itself must be a readable UNSIGNED8 entry
   * of the object dictionary (or of the user interface when no object dictionary is open).
   */
  const sdoItemOf = (sdo: MenuSdoObject): number | null => {
    const address = sdoAddress(sdo);
    const labelKey = Object.keys(sdo.labels).sort().map((language) => `${language}:${sdo.labels[language]}`).join('|');
    const sourceKey = sdo.nodeIdObject ? formatMetaAddress(sdo.nodeIdObject) : '';
    const key = ['sdo', sdo.nodeId, sourceKey, address, sdo.dataType, sdo.decimals, labelKey].join('|');
    const known = itemIndex.get(key);
    if (known != null) {
      return known;
    }
    let valid = true;
    if (!Number.isInteger(sdo.nodeId) || sdo.nodeId < 1 || sdo.nodeId > 127) {
      warnings.push(`${sdoName(sdo)}: invalid CANopen node ID; use 1 to 127. The row is not exported.`);
      valid = false;
    }
    if (sdo.nodeIdObject && !isSdoNodeIdSource(od ?? meta, sdo.nodeIdObject)) {
      warnings.push(`${sdoName(sdo)}: node ID source ${formatMetaAddress(sdo.nodeIdObject)} is no readable `
        + 'UNSIGNED8 entry (missing, wrong type or a complex parent). The row is not exported.');
      valid = false;
    }
    if (!Number.isInteger(sdo.index) || sdo.index <= 0 || sdo.index > 0xffff
      || !Number.isInteger(sdo.sub) || sdo.sub < 0 || sdo.sub > 0xff) {
      warnings.push(`${sdoName(sdo)}: invalid remote object address. The row is not exported.`);
      valid = false;
    }
    if (!isSdoDataType(sdo.dataType)) {
      warnings.push(`${sdoName(sdo)}: unsupported remote data type "${sdo.dataType}". The row is not exported.`);
      valid = false;
    }
    if (!Number.isInteger(sdo.decimals) || sdo.decimals < 0 || sdo.decimals > SDO_DECIMALS_MAX) {
      warnings.push(`${sdoName(sdo)}: invalid decimal places; use 0 to 9. The row is not exported.`);
      valid = false;
    }
    if (!valid) {
      return null;
    }
    const record: ItemRecord = {
      address: { index: sdo.index, sub: sdo.sub },
      index: sdo.index,
      sub: sdo.sub,
      nodeId: sdo.nodeId,
      nodeIdSource: sdo.nodeIdObject,
      dataSize: sdoDataSize(sdo.dataType),
      type: dataTypeConstant(sdo.dataType),
      name: sdoName(sdo),
      labels: languages.map((language) => sdo.labels[language] ?? ''),
      unit: '',
      multiplier: 1,
      decimals: sdo.decimals,
      values: [],
    };
    if (!record.labels.some((text) => text)) {
      warnings.push(`${sdoName(sdo)}: no label in any language, the display shows the technical name. Export again after adding a label.`);
    }
    itemIndex.set(key, items.length);
    items.push(record);
    return items.length - 1;
  };

  // the lists of the menus: submenu indices, then the rows of the entries in display order. Multi and SDO
  // objects stand among the linked entries, so a row names any of the three kinds
  const submenuLists = nodes.map(({ node }) => node.children.map((child) => menuIndex.get(child.id) ?? 0));
  const multis: MultiRecord[] = [];
  const rowLists = nodes.map(({ node }) => node.entries.map((entry): string | null => {
    if (isSdoObject(entry)) {
      const index = sdoItemOf(entry);
      return index == null ? null : `{ UI_MENU_ROW_SDO, ${index} }`;
    }
    if (!isMultiObject(entry)) {
      return `{ UI_MENU_ROW_ITEM, ${itemOf(entry)} }`;
    }
    const index = multis.length;
    const labels = languages.map((language) => entry.labels[language] ?? '');
    const items = entry.items.map((address) => itemOf(address));
    multis.push({ menu: node.label, labels, items, separator: entry.separator });
    if (!labels.some((text) => text)) {
      warnings.push(`"${node.label}": a multi object has no label in any language, the display shows its values without a name. Export again after adding a label.`);
    }
    if (!items.length) {
      warnings.push(`"${node.label}": a multi object shows no object, the display shows its label alone. Export again after adding one.`);
    }
    return `{ UI_MENU_ROW_MULTI, ${index} }`;
  }).filter((row): row is string => row != null));

  // the defaults are always written: the roles the file sets, and the palette of the preview for the rest.
  // A menu writes only its own roles, so a display takes the menu first, then these defaults, and its own
  // palette only for a table that has no color at all
  const defaults: MenuDefaults = { ...MENU_PALETTE, ...(meta.menuDefaults ?? {}) };
  const defaultColors = colorInitializers(defaults, MENU_DEFAULT_KEYS, '      ');

  if (!nodes.length) {
    warnings.push('The menu structure is empty; only an empty main menu is exported.');
  }
  if (nodes.length > 0xffff || items.length > 0xffff || multis.length > 0xffff) {
    warnings.push('The menu structure is too large for the exported tables (more than 65535 menus, entries, multi objects or SDO objects).');
  }
  if (languagesOf(meta).length > MENU_C_LANGUAGE_SLOTS) {
    notes.push(`Only ${MENU_C_LANGUAGE_SLOTS} languages are exported; the others are left out.`);
  }
  // a link without a menu behind it opens nothing on the display; the row shows its label and does nothing
  for (const node of nodes.map((entry) => entry.node)) {
    if (node.linkTargetId == null) {
      continue;
    }
    if (!node.linkTargetId) {
      warnings.push(`"${node.label}": the link opens no menu; choose a target menu. Export again after choosing one.`);
    } else if (!menuIndex.has(node.linkTargetId)) {
      warnings.push(`"${node.label}": the link names a menu that is not in the structure (any more). Export again after correcting the target.`);
    }
  }

  const out: string[] = [];
  const name = meta.fileName || 'user interface';
  out.push('/*******************************************************************************');
  out.push('    Menu structure of the display');
  out.push('');
  out.push(`    Generated by CANopen Editor Web from "${name}".`);
  out.push('    Types and functions: ui_menu.h / ui_menu.c of the display project.');
  out.push('    Colors are 0xRRGGBB; a role that is UI_MENU_COLOR_NONE follows the display palette.');
  out.push('    A menu that is a link opens another menu: .link and .target name it.');
  out.push('');
  out.push("    DON'T EDIT THIS FILE MANUALLY - export it again instead.");
  out.push('*******************************************************************************/');
  out.push('');
  out.push('#include "ui_menu.h"');
  out.push('');

  out.push('/* submenus of each menu, in display order */');
  nodes.forEach(({ node }, position) => {
    const list = submenuLists[position];
    if (list.length) {
      out.push(`static const uint16_t submenus_${position}[] = { ${list.join(', ')} }; /* ${node.label} */`);
    }
  });
  out.push('');

  if (multis.length) {
    out.push('/* the entries each multi object shows, in display order */');
    multis.forEach((multi, position) => {
      if (multi.items.length) {
        out.push(`static const uint16_t multi_items_${position}[] = { ${multi.items.join(', ')} }; /* ${multi.menu} */`);
      }
    });
    out.push('');
  }

  const withValues = items.filter((item) => item.values.length);
  if (withValues.length) {
    out.push('/* value texts: the value of the entry, its text per language, and true where it stays silent */');
    items.forEach((item, position) => {
      if (!item.values.length) {
        return;
      }
      out.push(`static const ui_menu_value_t values_${position}[] = { /* ${formatMetaAddress(item.address)} */`);
      for (const row of item.values) {
        out.push(`    { ${row.value}, ${languageRow(row.texts)}, ${row.blank ? 'true' : 'false'} },`);
      }
      out.push('};');
    });
    out.push('');
  }

  out.push('/* entries linked in the menus */');
  out.push('static const ui_menu_item_t menu_items[] = {');
  items.forEach((item, position) => {
    const comment = item.nodeId !== 0 ? item.name : `${formatMetaAddress(item.address)} ${item.name}`;
    out.push(`    { /* ${comment} */`);
    out.push(`      .index = 0x${item.index.toString(16).toUpperCase().padStart(4, '0')},`);
    out.push(`      .sub = ${item.sub},`);
    if (item.nodeIdSource) {
      /* the display reads the node ID from the local object when an SDO request starts */
      out.push('      .node_id = UI_MENU_NODE_ID_FROM_OD,');
      out.push(`      .node_id_index = 0x${item.nodeIdSource.index.toString(16).toUpperCase().padStart(4, '0')},`);
      out.push(`      .node_id_sub = ${item.nodeIdSource.sub ?? 0},`);
      out.push(`      .data_size = ${item.dataSize},`);
    } else if (item.nodeId !== 0) {
      out.push(`      .node_id = ${item.nodeId},`);
      out.push(`      .data_size = ${item.dataSize},`);
    }
    out.push(`      .type = ${item.type},`);
    out.push(`      .name = ${cString(item.name)},`);
    out.push(`      .labels = ${languageRow(item.labels)},`);
    out.push(`      .unit = ${cString(item.unit)},`);
    out.push(`      .multiplier = ${item.multiplier === 1 ? '1.0f' : `${item.multiplier}f`},`);
    out.push(`      .decimals = ${item.decimals},`);
    if (item.values.length) {
      out.push(`      .values = values_${position},`);
      out.push(`      .value_count = ${item.values.length},`);
    }
    out.push('    },');
  });
  if (!items.length) {
    out.push('    { 0 } /* no entry is linked in any menu */');
  }
  out.push('};');
  out.push('');

  if (multis.length) {
    out.push('/* the multi objects of the menus: a label, the entries it shows and the text between two values */');
    out.push('static const ui_menu_multi_t menu_multis[] = {');
    multis.forEach((multi, position) => {
      out.push(`    { /* ${multi.menu} */`);
      out.push(`      .labels = ${languageRow(multi.labels)},`);
      if (multi.items.length) {
        out.push(`      .items = multi_items_${position},`);
        out.push(`      .item_count = ${multi.items.length},`);
      }
      out.push(`      .separator = ${cString(multi.separator)},`);
      out.push('    },');
    });
    out.push('};');
    out.push('');
  }

  out.push('/* the rows of each menu in display order: a linked entry, a multi object or an SDO object */');
  nodes.forEach(({ node }, position) => {
    const rows = rowLists[position];
    if (rows.length) {
      out.push(`static const ui_menu_row_t rows_${position}[] = { ${rows.join(', ')} }; /* ${node.label} */`);
    }
  });
  out.push('');

  out.push('/* the menus; index 0 is the main menu, submenus refer to the position in this table */');
  out.push('static const ui_menu_node_t menus[] = {');
  nodes.forEach(({ node }, position) => {
    const submenus = submenuLists[position];
    const rows = rowLists[position];
    out.push(`    { /* ${node.label} */`);
    out.push(`      .name = ${cString(node.label)},`);
    if (node.uiTemplate) {
      out.push(`      .ui_template = ${cString(node.uiTemplate)},`);
    }
    out.push(`      .labels = ${languageRow(languages.map((language) => node.labels[language] ?? ''))},`);
    out.push(`      .orientation = ${node.orientation === 'horizontal' ? 'UI_MENU_HORIZONTAL' : 'UI_MENU_VERTICAL'},`);
    out.push(`      .anchor = ${anchorConstant(node.anchor)},`);
    out.push(`      .alignment = ${alignmentConstant(node.alignment)},`);
    out.push(`      .sticky = ${node.sticky ? 'true' : 'false'},`);
    /* a menu that asks for the PIN has no row in its parent menu until the lock is open */
    out.push(`      .require_pin = ${node.requirePin ? 'true' : 'false'},`);
    if (node.linkTargetId != null) {
      /* a link opens another menu instead of holding entries of its own; the target is the position of
         that menu in this table, and UI_MENU_TARGET_NONE opens nothing */
      out.push('      .link = true,');
      out.push(`      .target = ${menuIndex.get(node.linkTargetId) ?? 'UI_MENU_TARGET_NONE'},`);
    }
    out.push(`      .hspace = ${node.hspace},`);
    out.push(`      .vspace = ${node.vspace},`);
    if (submenus.length) {
      out.push(`      .submenus = submenus_${position},`);
      out.push(`      .submenu_count = ${submenus.length},`);
    }
    if (rows.length) {
      out.push(`      .rows = rows_${position},`);
      out.push(`      .row_count = ${rows.length},`);
    }
    /* every role is written: a role this menu does not set is UI_MENU_COLOR_NONE and follows the
       defaults, so that black is a color of its own */
    out.push('      .colors = {');
    out.push(...colorInitializers(node.colors, MENU_COLOR_KEYS, '        '));
    out.push('      },');
    out.push('    },');
  });
  if (!nodes.length) {
    // the main menu always exists, even when nothing is configured
    out.push('    {');
    out.push('      .name = "Mainmenu",');
    out.push('      .orientation = UI_MENU_VERTICAL,');
    out.push('      .anchor = UI_MENU_ANCHOR_LEFT,');
    out.push('      .alignment = UI_MENU_ALIGN_START,');
    out.push('      .colors = {');
    out.push(...colorInitializers({}, MENU_COLOR_KEYS, '        '));
    out.push('      },');
    out.push('    },');
  }
  out.push('};');
  out.push('');

  out.push('/* what the display needs besides the tables */');
  out.push('const ui_menu_data_t ui_menu_data = {');
  const languageSlots: string[] = [];
  for (let i = 0; i < MENU_C_LANGUAGE_SLOTS; i++) {
    languageSlots.push(cString(languages[i] ?? ''));
  }
  out.push(`    .languages = { ${languageSlots.join(', ')} },`);
  out.push(`    .language_count = ${languages.length},`);
  out.push(`    .fallback = ${Math.max(0, fallback)},`);
  out.push(`    .font_px = ${meta.menuFontSize ?? DEFAULT_MENU_FONT_SIZE},`);
  out.push(`    .par = ${parConstant(meta.menuPar ?? DEFAULT_MENU_PAR)},`);
  out.push(`    .max_depth = ${tree?.maxDepth ?? DEFAULT_MENU_DEPTH},`);
  /* tells the display that a role it does not find is UI_MENU_COLOR_NONE and not a 0 that means black */
  out.push('    .colors_version = UI_MENU_COLORS_VERSION,');
  /* also the roles the user interface does not set: UI_MENU_COLOR_NONE keeps the palette of the display */
  out.push('    .defaults = {');
  out.push(...defaultColors);
  out.push('    },');
  out.push(`    .menus = menus,`);
  out.push(`    .menu_count = ${Math.max(1, nodes.length)},`);
  out.push(`    .items = menu_items,`);
  out.push(`    .item_count = ${items.length},`);
  if (multis.length) {
    out.push(`    .multis = menu_multis,`);
    out.push(`    .multi_count = ${multis.length},`);
  }
  out.push('};');
  out.push('');

  return { fileName: MENU_C_FILE_NAME, content: out.join('\n'), warnings, notes };
}

/** Anchor of a menu; the value stored in the file is already normalized to the orientation. */
function anchorConstant(anchor: MenuNode['anchor']): string {
  switch (anchor) {
    case 'right':
      return 'UI_MENU_ANCHOR_RIGHT';
    case 'top':
      return 'UI_MENU_ANCHOR_TOP';
    case 'bottom':
      return 'UI_MENU_ANCHOR_BOTTOM';
    default:
      return 'UI_MENU_ANCHOR_LEFT';
  }
}

/** Alignment of the entries along the orientation axis. */
function alignmentConstant(alignment: MenuNode['alignment']): string {
  switch (alignment) {
    case 'end':
      return 'UI_MENU_ALIGN_END';
    case 'center':
      return 'UI_MENU_ALIGN_CENTER';
    case 'fit':
      return 'UI_MENU_ALIGN_FIT';
    default:
      return 'UI_MENU_ALIGN_START';
  }
}
