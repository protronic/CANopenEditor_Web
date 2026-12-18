/*
    CANopen Editor Web
    Copyright (C) 2026

    This program is free software: you can redistribute it and/or modify
    it under the terms of the GNU General Public License as published by
    the Free Software Foundation, either version 3 of the License, or
    (at your option) any later version.
*/

/**
 * Menu structure of the display: menus and submenus that link entries of the user interface (meta project),
 * combine several of them in a multi object, or read a remote value with SDO. Local menus refer to entries
 * by their UI address; the entries themselves stay in the meta project. The structure is stored in the
 * user interface file as CO_menu* properties; EDSSharp (protronic-v4.2.3.14 or newer) exports it into
 * firmware (meta.c / meta.h).
 */

import type { AccessType, DataTypeName, DeviceDocument, OdEntry } from '../model/device';
import { MetaAddress, entryAt, formatMetaAddress, isComplex, parseMetaAddress, sameAddress } from './meta';

export const MENU_ROOT_ID = '0';
export const MENU_ROOT_LABEL = 'Mainmenu';
/** Default number of submenu levels below the main menu. */
export const DEFAULT_MENU_DEPTH = 3;
/** Arrangement of the entries of a menu on the display. */
export type MenuOrientation = 'horizontal' | 'vertical';
/** Side the entries of a menu are anchored to: top/bottom when horizontal, left/right when vertical. */
export type MenuAnchor = 'left' | 'right' | 'top' | 'bottom';
/** Alignment of the entries within the list along the orientation axis: start/end (top/left or bottom/right), center, or fit (distributed over the whole area). */
export type MenuAlignment = 'start' | 'end' | 'center' | 'fit';
/** Default alignment of the entries: at the start (top when vertical, left when horizontal). */
export const DEFAULT_MENU_ALIGNMENT: MenuAlignment = 'start';
/** Defaults of the arrangement; "vertical" stacks the entries, anchored at the left. */
export const DEFAULT_MENU_ORIENTATION: MenuOrientation = 'vertical';
export const DEFAULT_MENU_ANCHOR: MenuAnchor = 'left';

/** The anchor valid for the orientation: top/bottom when horizontal, left/right when vertical. */
export function anchorFor(orientation: MenuOrientation, anchor: MenuAnchor): MenuAnchor {
  return orientation === 'horizontal' ? (anchor === 'bottom' ? 'bottom' : 'top') : (anchor === 'right' ? 'right' : 'left');
}

/** Spacing read from a stored value: an integer between 0 and 100, else the fallback. */
function readSpace(value: unknown, fallback: number): number {
  const size = Number(value);
  return Number.isInteger(size) && size >= 0 && size <= 100 ? size : fallback;
}

/** Longest name of a UI template; the display firmware registers its templates under such a name. */
export const MENU_UI_TEMPLATE_MAX_LENGTH = 31;

/** True if the text names a UI template: 1 to 31 characters of A-Z, a-z, 0-9 and "_". */
export function isValidUiTemplate(name: string): boolean {
  return name.length <= MENU_UI_TEMPLATE_MAX_LENGTH && /^[A-Za-z0-9_]+$/.test(name);
}

/** Name of the UI template read from a stored value, trimmed; an invalid value counts as none (''). */
function readUiTemplate(value: unknown): string {
  const name = typeof value === 'string' ? value.trim() : '';
  return isValidUiTemplate(name) ? name : '';
}

/** Alignment read from a stored value; invalid values fall back to the default. */
function readAlignment(value: unknown): MenuAlignment {
  return value === 'end' || value === 'center' || value === 'fit' ? value : DEFAULT_MENU_ALIGNMENT;
}

const MENU_PROPERTY_PREFIX = 'CO_menu:';
const MENU_LABEL_PROPERTY_PREFIX = 'CO_menuLabel:';
const MENU_DEPTH_PROPERTY = 'CO_menuMaxDepth';
/** Characteristic of the user interface file holding the colors every menu falls back to. */
const MENU_COLORS_PROPERTY = 'CO_menuColors';
/** Characteristic of the user interface file holding the font size of the menu preview. */
export const MENU_FONT_SIZE_PROPERTY = 'CO_menuFontSize';
/** Characteristic of the user interface file holding the pixel aspect ratio of the display. */
export const MENU_PAR_PROPERTY = 'CO_menuPar';
/** Default font size of the menu preview in pixels. */
export const DEFAULT_MENU_FONT_SIZE = 16;
/** Default pixel aspect ratio: square pixels. */
export const DEFAULT_MENU_PAR = 1;
/** Bounds of the pixel aspect ratio the editor accepts. */
export const MENU_PAR_MIN = 0.5;
export const MENU_PAR_MAX = 2;
/** Default horizontal spacing in pixels: between entries (horizontal layout) or to nested entries (vertical layout, sticky). */
export const DEFAULT_MENU_HSPACE = 0;
/** Default vertical spacing in pixels: between entries (vertical layout) or to nested entries (horizontal layout, sticky). */
export const DEFAULT_MENU_VSPACE = 0;

/**
 * Colors of a menu on the display, one entry per role the preview draws. Every role is optional: a role
 * that is not set follows the palette of the preview window, so a menu without colors looks as before.
 */
export interface MenuColors {
  /** Background the entries of this menu appear on. */
  background?: string;
  /** Text of a linked entry that is not selected. */
  itemText?: string;
  /** Background of a linked entry that is not selected. */
  itemBackground?: string;
  /** Background of a not selected linked entry while the user presses it. */
  itemPressed?: string;
  /** Text of the selected linked entry. */
  itemSelectedText?: string;
  /** Background of the selected linked entry. */
  itemSelectedBackground?: string;
  /** Text of a submenu that is not selected. */
  submenuText?: string;
  /** Background of a submenu that is not selected. */
  submenuBackground?: string;
  /** Background of a not selected submenu while the user presses it. */
  submenuPressed?: string;
  /** Text of the selected submenu. */
  submenuSelectedText?: string;
  /** Background of the selected submenu. */
  submenuSelectedBackground?: string;
  /** Lines between the single entries of this menu. */
  line?: string;
  /** Lines between the menus, where a sticky menu keeps its submenu next to its entries. */
  stickyLine?: string;
}

/** The color roles of a menu, in the order the settings show them. */
export const MENU_COLOR_KEYS = [
  'background',
  'itemText', 'itemBackground', 'itemPressed', 'itemSelectedText', 'itemSelectedBackground',
  'submenuText', 'submenuBackground', 'submenuPressed', 'submenuSelectedText', 'submenuSelectedBackground',
  'line', 'stickyLine',
] as const;

export type MenuColorKey = (typeof MENU_COLOR_KEYS)[number];

/**
 * Colors every menu falls back to when it does not set the role itself, and the colors of the head of the
 * preview. They belong to the user interface, not to a single menu.
 */
export interface MenuDefaults extends MenuColors {
  /** Text of the head of the preview: the back arrow and the path. */
  headerText?: string;
  /** Background of the head of the preview. */
  headerBackground?: string;
}

/** The roles of the defaults, in the order the settings show them. */
export const MENU_DEFAULT_KEYS = [...MENU_COLOR_KEYS, 'headerText', 'headerBackground'] as const;

export type MenuDefaultKey = (typeof MENU_DEFAULT_KEYS)[number];

/**
 * The palette of the preview, one value per role of the defaults: it is what a role falls back to when
 * neither the menu nor the defaults of the user interface set it. The display keeps the same palette
 * (UI_MENU_COLOR_* in ui_menu.h of the display project), so it shows what the preview shows; the export
 * writes these values as its defaults, and the palette of the display stays the fallback for a table that
 * carries no color at all.
 */
export const MENU_PALETTE: Readonly<Record<MenuDefaultKey, string>> = {
  background: '#f6f2e9',
  itemText: '#1c2422',
  itemBackground: '#f6f2e9',
  itemPressed: '#e2dfd6',
  itemSelectedText: '#ffffff',
  itemSelectedBackground: '#0f6e6b',
  submenuText: '#1c2422',
  submenuBackground: '#f6f2e9',
  submenuPressed: '#e2dfd6',
  submenuSelectedText: '#ffffff',
  submenuSelectedBackground: '#0f6e6b',
  line: '#e2dfd6',
  stickyLine: '#d1cec6',
  headerText: '#1c2422',
  headerBackground: '#f6f2e9',
};

/** A color as it is stored: #RRGGBB, nothing else. */
const MENU_COLOR_PATTERN = /^#[0-9a-f]{6}$/i;

/** Reads the valid colors of a stored value; roles that are absent or invalid are left out. */
function readColors<T extends object>(value: unknown, keys: readonly string[]): T {
  const colors: Record<string, string> = {};
  if (!value || typeof value !== 'object') {
    return colors as T;
  }
  for (const key of keys) {
    const stored = (value as Record<string, unknown>)[key];
    if (typeof stored === 'string' && MENU_COLOR_PATTERN.test(stored)) {
      colors[key] = stored.toLowerCase();
    }
  }
  return colors as T;
}

/** Reads the colors of a menu from a stored value; missing or invalid roles are left out. */
export function readMenuColors(value: unknown): MenuColors {
  return readColors<MenuColors>(value, MENU_COLOR_KEYS);
}

/** Reads the defaults of a user interface from a stored value; missing or invalid roles are left out. */
export function readMenuDefaults(value: unknown): MenuDefaults {
  return readColors<MenuDefaults>(value, MENU_DEFAULT_KEYS);
}

/** The colors as stored; undefined when no role is set. */
function storedColors(colors: MenuColors | MenuDefaults, keys: readonly string[]): Record<string, string> | undefined {
  const source = colors as Record<string, string | undefined>;
  const stored: Record<string, string> = {};
  for (const key of keys) {
    const value = source[key];
    if (value) {
      stored[key] = value;
    }
  }
  return Object.keys(stored).length ? stored : undefined;
}

/** The colors of a menu as stored; undefined when no role is set. */
function storedMenuColors(colors: MenuColors): Record<string, string> | undefined {
  return storedColors(colors, MENU_COLOR_KEYS);
}

/** The font size as a property of the user interface file; empty when the default is used. */
export function fontSizeProperties(document: DeviceDocument): [string, string][] {
  return document.menuFontSize != null ? [[MENU_FONT_SIZE_PROPERTY, String(document.menuFontSize)]] : [];
}

/** The stored font size; undefined when absent or invalid. */
export function readFontSizeProperty(properties: [string, string][]): number | undefined {
  const value = properties.find(([name]) => name === MENU_FONT_SIZE_PROPERTY)?.[1];
  const size = Number(value);
  return Number.isInteger(size) && size >= 6 && size <= 72 ? size : undefined;
}

/** The pixel aspect ratio as a property of the user interface file; empty when it is the default. */
export function parProperties(document: DeviceDocument): [string, string][] {
  return document.menuPar != null && document.menuPar !== DEFAULT_MENU_PAR
    ? [[MENU_PAR_PROPERTY, String(document.menuPar)]]
    : [];
}

/** The stored pixel aspect ratio; undefined when absent, invalid or outside the accepted bounds. */
export function readParProperty(properties: [string, string][]): number | undefined {
  const value = properties.find(([name]) => name === MENU_PAR_PROPERTY)?.[1];
  const par = Number(value);
  return Number.isFinite(par) && par >= MENU_PAR_MIN && par <= MENU_PAR_MAX ? par : undefined;
}

/** The colors of the defaults as a property of the user interface file; empty when none is set. */
export function colorProperties(document: DeviceDocument): [string, string][] {
  const stored = storedColors(document.menuDefaults ?? {}, MENU_DEFAULT_KEYS);
  return stored ? [[MENU_COLORS_PROPERTY, JSON.stringify(stored)]] : [];
}

/** The stored colors of the defaults; undefined when absent, unreadable or without a valid role. */
export function readColorsProperty(properties: [string, string][]): MenuDefaults | undefined {
  const value = properties.find(([name]) => name === MENU_COLORS_PROPERTY)?.[1];
  if (!value) {
    return undefined;
  }
  let data: unknown;
  try {
    data = JSON.parse(value);
  } catch {
    return undefined;
  }
  const defaults = readMenuDefaults(data);
  return Object.keys(defaults).length ? defaults : undefined;
}

/** Default for the text between the values of a multi object: a comma and a space. */
export const DEFAULT_MULTI_SEPARATOR = ', ';
/** Longest separator of a multi object in characters. */
export const MULTI_SEPARATOR_MAX_LENGTH = 8;

/**
 * A row of a menu that shows the values of several linked entries next to a label of its own. The display
 * reads the entries one after another and writes the separator between two values, so a menu shows a
 * combination of values as one line; the label takes the place of the names of the entries. An entry may
 * be linked in several multi objects.
 */
export interface MenuMultiObject {
  /** Marks the record: an entry that carries it is a multi object, a linked entry is a plain address. */
  multi: true;
  /** Label of the row per language. */
  labels: Record<string, string>;
  /** Linked entries whose values the row shows, in display order. */
  items: MetaAddress[];
  /** Text between two values; '' puts nothing between them. */
  separator: string;
}

/** Data types a remote SDO object can be read and formatted with. */
export const SDO_DATA_TYPES: readonly DataTypeName[] = [
  'BOOLEAN',
  'INTEGER8', 'INTEGER16', 'INTEGER32', 'INTEGER64',
  'UNSIGNED8', 'UNSIGNED16', 'UNSIGNED32', 'UNSIGNED64',
  'REAL32', 'REAL64', 'VISIBLE_STRING',
];
/** Smallest and largest CANopen node ID of an SDO server. */
export const SDO_NODE_ID_MIN = 1;
export const SDO_NODE_ID_MAX = 127;
/** Largest number of decimal places the display formats for an SDO object. */
export const SDO_DECIMALS_MAX = 9;

/** Default decimal places of a remote value; integers and strings need none. */
export function defaultSdoDecimals(dataType: DataTypeName): number {
  return dataType === 'REAL32' ? 6 : dataType === 'REAL64' ? SDO_DECIMALS_MAX : 0;
}

/** True if the data type is one the SDO dialog and the display support. */
export function isSdoDataType(value: unknown): value is DataTypeName {
  return typeof value === 'string' && SDO_DATA_TYPES.includes(value as DataTypeName);
}

/** Payload size of a remote numeric value in bytes; 0 means a variable-length string. */
export function sdoDataSize(dataType: DataTypeName): number {
  switch (dataType) {
    case 'BOOLEAN':
    case 'INTEGER8':
    case 'UNSIGNED8':
      return 1;
    case 'INTEGER16':
    case 'UNSIGNED16':
      return 2;
    case 'INTEGER32':
    case 'UNSIGNED32':
    case 'REAL32':
      return 4;
    case 'INTEGER64':
    case 'UNSIGNED64':
    case 'REAL64':
      return 8;
    default:
      return 0;
  }
}

/**
 * A row whose value is read with an SDO upload from another CANopen node instead of the local object
 * dictionary. The address is explicit because the remote node has no entry in this user interface.
 */
export interface MenuSdoObject {
  /** Marks the record as a remote SDO object. */
  sdo: true;
  /** Label of the row per language; the technical SDO name is the fallback. */
  labels: Record<string, string>;
  /** Fixed CANopen node ID, 1 to 127; retained for older editors while a source is set, not a runtime fallback. */
  nodeId: number;
  /**
   * Local object the node ID is read from when an SDO request starts (a readable UNSIGNED8 VAR or
   * ARRAY/RECORD sub entry, a VAR normalized to sub 0); undefined: the fixed nodeId applies.
   */
  nodeIdObject?: MetaAddress;
  /** Object index in the remote object dictionary. */
  index: number;
  /** Sub-index in the remote object dictionary. */
  sub: number;
  /** CANopen data type of the remote value. */
  dataType: DataTypeName;
  /** Decimal places for a REAL value; 0 for integer and string values. */
  decimals: number;
}

/** Address of a remote object, always with its explicit sub-index. */
export function sdoAddress(sdo: MenuSdoObject): string {
  return formatMetaAddress({ index: sdo.index, sub: sdo.sub });
}

/** Node ID of a remote row as shown: the fixed decimal ID, or @0x... when a local object supplies it. */
export function sdoNodeIdText(sdo: MenuSdoObject): string {
  return sdo.nodeIdObject ? `@${formatMetaAddress(sdo.nodeIdObject)}` : String(sdo.nodeId);
}

/** Technical name of a remote row, used where no label exists. */
export function sdoName(sdo: MenuSdoObject): string {
  return `SDO ${sdoNodeIdText(sdo)} ${sdoAddress(sdo)}`;
}

/** Access types an SDO upload can read; write-only, noAccess and unknown entries cannot supply a node ID. */
const READABLE_ACCESS: readonly AccessType[] = ['const', 'read', 'readWrite', 'readWriteInput', 'readWriteOutput'];

/**
 * True if the address can supply the node ID of an SDO object: a readable UNSIGNED8 VAR or a sub entry
 * of an ARRAY/RECORD. Missing entries, other data types, write-only entries and a complex parent itself
 * (an ARRAY/RECORD without sub-index) are rejected; a VAR address without sub-index means its sub 0.
 */
export function isSdoNodeIdSource(document: DeviceDocument, address: MetaAddress): boolean {
  const object = document.objects.find((entry) => entry.index === address.index);
  if (!object || (address.sub == null && isComplex(object))) {
    return false;
  }
  const entry: OdEntry | null = entryAt(document, address);
  return !!entry && entry.dataType === 'UNSIGNED8' && READABLE_ACCESS.includes(entry.access);
}

/**
 * Sets the local object the node ID is read from; null clears it, so the fixed nodeId applies again.
 * Otherwise the address is validated with isSdoNodeIdSource and a VAR address is normalized to sub 0;
 * false when the address is no valid source or no document is given to validate it against.
 */
export function setSdoNodeIdObject(sdo: MenuSdoObject, address: MetaAddress | null, meta?: DeviceDocument): boolean {
  if (address == null) {
    delete sdo.nodeIdObject;
    return true;
  }
  if (!meta) {
    return false;
  }
  const normalized = itemAddress(meta, address);
  if (!isSdoNodeIdSource(meta, normalized)) {
    return false;
  }
  sdo.nodeIdObject = normalized;
  return true;
}

/** Label of a remote row in the shown language, its fallback, or its technical name. */
export function sdoLabel(sdo: MenuSdoObject, language: string, fallback: string): string {
  return sdo.labels[language] || sdo.labels[fallback] || sdoName(sdo);
}

/**
 * An entry of a menu: a linked entry of the user interface, a multi object, or a remote SDO object.
 * All three stand in one list, so a menu sorts them together and the display shows them in that order.
 */
export type MenuEntry = MetaAddress | MenuMultiObject | MenuSdoObject;

/** True if an entry of a menu is a multi object and not a linked entry of the user interface. */
export function isMultiObject(entry: MenuEntry): entry is MenuMultiObject {
  return (entry as MenuMultiObject).multi === true;
}

/** True if an entry of a menu is a remote SDO object. */
export function isSdoObject(entry: MenuEntry): entry is MenuSdoObject {
  return (entry as MenuSdoObject).sdo === true;
}

/** True if an entry of a menu is a linked entry of the user interface. */
export function isMenuItem(entry: MenuEntry): entry is MetaAddress {
  return !isMultiObject(entry) && !isSdoObject(entry);
}

export interface MenuNode {
  id: string;
  /** Null for the main menu. */
  parentId: string | null;
  /** Technical label by level, e.g. "Menu 1.2"; assigned automatically. */
  label: string;
  /** Display label per language. */
  labels: Record<string, string>;
  children: MenuNode[];
  /** Entries of the user interface in display order: a linked entry, a multi object or an SDO object. */
  entries: MenuEntry[];
  /** Arrangement of the entries of this menu on the display; vertical by default. */
  orientation: MenuOrientation;
  /** Side the entries are anchored to; top/bottom when horizontal, left/right when vertical. */
  anchor: MenuAnchor;
  /** True: the preview keeps showing this menu when one of its submenus is selected. */
  sticky: boolean;
  /** True: the display asks for its PIN before it shows this menu. */
  requirePin: boolean;
  /** Alignment of the entries within the list: start/end (top/left or bottom/right), center or fit. */
  alignment: MenuAlignment;
  /** Horizontal spacing in pixels: between the entries when horizontal, to the nested content when vertical and sticky. */
  hspace: number;
  /** Vertical spacing in pixels: between the entries when vertical, to the nested content when horizontal and sticky. */
  vspace: number;
  /** Colors of this menu on the display; roles that are not set follow the palette of the preview. */
  colors: MenuColors;
  /**
   * Name of the UI template the display firmware shows this menu with; '' for none. A display that does
   * not know the name shows the menu with its general renderer, as the preview does.
   */
  uiTemplate: string;
  /**
   * Id of the menu this node links to; null for a menu that holds its own entries. A link is an entry that
   * opens another menu of the tree: it has the properties of a submenu, but neither submenus nor objects of
   * its own — and a menu that is a link cannot become the parent of anything. '' is a link whose target was
   * not chosen yet, so nothing is behind it.
   */
  linkTargetId: string | null;
}

export interface MenuTree {
  /** The main menu: always there, cannot be deleted or moved. */
  root: MenuNode;
  /** Maximum number of submenu levels below the main menu. */
  maxDepth: number;
}

export function createMenuTree(): MenuTree {
  return {
    root: {
      id: MENU_ROOT_ID, parentId: null, label: MENU_ROOT_LABEL, labels: {}, children: [], entries: [],
      orientation: DEFAULT_MENU_ORIENTATION, anchor: DEFAULT_MENU_ANCHOR, sticky: false, requirePin: false,
      alignment: DEFAULT_MENU_ALIGNMENT, hspace: DEFAULT_MENU_HSPACE, vspace: DEFAULT_MENU_VSPACE, colors: {},
      uiTemplate: '', linkTargetId: null,
    },
    maxDepth: DEFAULT_MENU_DEPTH,
  };
}

/** True if the tree holds nothing worth saving: only an empty main menu and the default depth and arrangement. */
export function isMenuEmpty(tree: MenuTree): boolean {
  const root = tree.root;
  return root.children.length === 0 && root.entries.length === 0 && Object.keys(root.labels).length === 0
    && root.orientation === DEFAULT_MENU_ORIENTATION && root.anchor === DEFAULT_MENU_ANCHOR && !root.sticky
    && !root.requirePin
    && root.alignment === DEFAULT_MENU_ALIGNMENT
    && root.hspace === DEFAULT_MENU_HSPACE && root.vspace === DEFAULT_MENU_VSPACE
    && Object.keys(root.colors).length === 0
    && !root.uiTemplate
    && tree.maxDepth === DEFAULT_MENU_DEPTH;
}

/** All menus, parents before their children, with their level (main menu: 0). */
export function menuNodes(tree: MenuTree): { node: MenuNode; depth: number }[] {
  const result: { node: MenuNode; depth: number }[] = [];
  const walk = (node: MenuNode, depth: number) => {
    result.push({ node, depth });
    for (const child of node.children) {
      walk(child, depth + 1);
    }
  };
  walk(tree.root, 0);
  return result;
}

export function findMenu(tree: MenuTree, id: string): MenuNode | null {
  return menuNodes(tree).find((entry) => entry.node.id === id)?.node ?? null;
}

/** Level of a menu (main menu: 0); -1 if there is no such menu. */
export function menuDepth(tree: MenuTree, id: string): number {
  return menuNodes(tree).find((entry) => entry.node.id === id)?.depth ?? -1;
}

/** Number of submenu levels below a menu. */
function menuHeight(node: MenuNode): number {
  return node.children.reduce((height, child) => Math.max(height, menuHeight(child) + 1), 0);
}

/** True if the node is an entry that opens another menu instead of holding entries of its own. */
export function isMenuLink(node: MenuNode): boolean {
  return node.linkTargetId != null;
}

/**
 * The menus a link of this node can point to: every menu of the tree, the main menu included, except the
 * link itself and except other links — a link has no entries that another entry could open.
 */
export function menuLinkTargets(tree: MenuTree, node: MenuNode): MenuNode[] {
  return menuNodes(tree)
    .map((entry) => entry.node)
    .filter((target) => target !== node && !isMenuLink(target));
}

/** True if a link points to a menu that is not in the tree (any more), or if no target was chosen yet. */
export function isLinkTargetMissing(tree: MenuTree, node: MenuNode): boolean {
  return node.linkTargetId != null && !findMenu(tree, node.linkTargetId);
}

/**
 * Points a link at a menu and takes the labels of that menu over: the entry of the display appears with the
 * name of the menu it opens. A menu that is no link is left alone, and '' clears the target and the labels
 * together, so the entry falls back to the technical label again.
 */
export function setLinkTargetId(tree: MenuTree, node: MenuNode, targetId: string): boolean {
  if (node.linkTargetId == null) {
    return false; // only a link can be pointed at a menu
  }
  node.linkTargetId = targetId;
  const target = targetId ? findMenu(tree, targetId) : null;
  node.labels = target ? { ...target.labels } : {};
  return true;
}

/** True if a menu can take submenus and links: the depth allows it and the menu is no link itself. */
export function canAddSubmenu(tree: MenuTree, parentId: string): boolean {
  const node = findMenu(tree, parentId);
  const depth = menuDepth(tree, parentId);
  return !!node && !isMenuLink(node) && depth >= 0 && depth < tree.maxDepth;
}

/**
 * The menu a jump to another menu has to start at, so that menu appears as it does when it is entered one
 * level at a time: the highest sticky menu above it, which keeps its entries next to the nested content, or
 * the menu itself when none above it is sticky. A cut through the tree — a link — uses this, so it shows no
 * more and no less than the way through the menus.
 */
export function menuStickyRoot(tree: MenuTree, id: string): MenuNode | null {
  const node = findMenu(tree, id);
  if (!node) {
    return null;
  }
  let root = node;
  for (let parent = node.parentId != null ? findMenu(tree, node.parentId) : null;
       parent; parent = parent.parentId != null ? findMenu(tree, parent.parentId) : null) {
    if (parent.sticky) {
      root = parent;
    }
  }
  return root;
}

/**
 * The submenu of a menu that lies on the way down to another one: the child the path to it starts with, or
 * null when that menu is not below the given one. A pane takes this step to reach a menu a link opened.
 */
export function menuChildToward(tree: MenuTree, fromId: string, focusId: string): MenuNode | null {
  let step = findMenu(tree, focusId);
  while (step && step.parentId !== fromId) {
    step = step.parentId != null ? findMenu(tree, step.parentId) : null;
  }
  return step;
}

/** Technical label of the next submenu: parent label + "." + (highest number among the submenus + 1). */
function nextLabel(parent: MenuNode): string {
  let max = 0;
  for (const child of parent.children) {
    max = Math.max(max, Number(/(\d+)$/.exec(child.label)?.[1] ?? 0));
  }
  return parent.parentId == null ? `Menu ${max + 1}` : `${parent.label}.${max + 1}`;
}

/** A menu of the tree with the defaults of a new one; null arguments give the values of a fresh menu. */
function createNode(tree: MenuTree, parent: MenuNode, parentId: string, linkTargetId: string | null): MenuNode {
  const ids = menuNodes(tree).map((entry) => Number(entry.node.id)).filter((id) => Number.isInteger(id));
  return {
    id: String(Math.max(0, ...ids) + 1),
    parentId,
    label: nextLabel(parent),
    labels: {},
    children: [],
    entries: [],
    orientation: DEFAULT_MENU_ORIENTATION,
    anchor: DEFAULT_MENU_ANCHOR,
    sticky: false,
    requirePin: false,
    alignment: DEFAULT_MENU_ALIGNMENT,
    hspace: DEFAULT_MENU_HSPACE,
    vspace: DEFAULT_MENU_VSPACE,
    colors: {},
    uiTemplate: '',
    linkTargetId,
  };
}

/** Adds a submenu at the end of a menu; null if the menu does not exist, is a link, or the depth is reached. */
export function addSubmenu(tree: MenuTree, parentId: string): MenuNode | null {
  const parent = findMenu(tree, parentId);
  if (!parent || !canAddSubmenu(tree, parentId)) {
    return null;
  }
  const node = createNode(tree, parent, parentId, null);
  parent.children.push(node);
  return node;
}

/**
 * Adds a link at the end of a menu: an entry that opens another menu, with the properties of a submenu but
 * without entries of its own. Its target is chosen afterwards — '' until then, so nothing is behind it.
 */
export function addMenuLink(tree: MenuTree, parentId: string): MenuNode | null {
  const parent = findMenu(tree, parentId);
  if (!parent || !canAddSubmenu(tree, parentId)) {
    return null;
  }
  const node = createNode(tree, parent, parentId, '');
  parent.children.push(node);
  return node;
}

/** Removes a menu with its submenus and their links; the main menu stays. The labels of the others are kept. */
export function removeMenu(tree: MenuTree, id: string): boolean {
  const node = findMenu(tree, id);
  const parent = node?.parentId != null ? findMenu(tree, node.parentId) : null;
  if (!node || !parent) {
    return false;
  }
  parent.children = parent.children.filter((child) => child !== node);
  return true;
}

/** Where a menu dragged onto a row of the tree would land. */
export type MenuDropZone = 'before' | 'into' | 'after';

/** Height of the band at the top and the bottom of a row that sorts instead of nesting, in pixels. */
const MENU_DROP_EDGE_PX = 5;

/**
 * The band of a row the pointer is in, from its distance to the top of the row: only the thin bands at
 * the upper and lower edge sort, everything else nests. A row of the tree is about one and a half lines
 * high, so shares of the height would let the sort bands grow into the middle and a menu that is aimed at
 * the row would land beside it; pixels keep the middle for nesting whatever the row looks like.
 */
export function menuDropBand(y: number, height: number): MenuDropZone {
  // the edge never takes more than a quarter of the row, so a flat row keeps a middle to nest in
  const edge = Math.min(MENU_DROP_EDGE_PX, height / 4);
  return y < edge ? 'before' : y > height - edge ? 'after' : 'into';
}

/**
 * The zone of a row a dragged menu is over: the band the pointer is in, limited to what the menus allow.
 * A target that cannot take a submenu only sorts (halves of the row), one that cannot be sorted beside
 * only takes the menu, and a target that can do neither answers null.
 */
export function menuDropZone(y: number, height: number, beside: boolean, into: boolean): MenuDropZone | null {
  if (beside && into) {
    return menuDropBand(y, height);
  }
  if (into) {
    return 'into';
  }
  return beside ? (y < height / 2 ? 'before' : 'after') : null;
}

/**
 * Why a dragged menu cannot become a submenu of the target, or null when it can: a link holds nothing, a
 * menu cannot go into itself or into one of its own submenus, and the submenus it brings with it have to fit
 * into the maximum depth. The caller tells the user, so a drop that only sorts instead of nesting is no
 * mystery.
 */
export function menuNestingBlocked(tree: MenuTree, id: string, targetId: string): 'self' | 'depth' | 'link' | null {
  const node = findMenu(tree, id);
  const target = findMenu(tree, targetId);
  if (!node || !target || node.parentId == null) {
    return null; // the main menu is no drag source
  }
  if (node.parentId === targetId) {
    return null; // already a submenu of the target, so nothing changes and nothing has to be explained
  }
  if (menuNodes({ root: node, maxDepth: tree.maxDepth }).some((entry) => entry.node === target)) {
    return 'self';
  }
  if (isMenuLink(target)) {
    return 'link';
  }
  return menuDepth(tree, targetId) + 1 + menuHeight(node) <= tree.maxDepth ? null : 'depth';
}

/** True if a menu can become a submenu of the target: not the main menu, not into itself, within the maximum depth. */
export function canMoveMenu(tree: MenuTree, id: string, targetId: string): boolean {
  const node = findMenu(tree, id);
  const target = findMenu(tree, targetId);
  if (!node || !target || node.parentId == null || node.parentId === targetId) {
    return false;
  }
  // a link holds nothing, so it cannot take a menu
  if (isMenuLink(target)) {
    return false;
  }
  if (menuNodes({ root: node, maxDepth: tree.maxDepth }).some((entry) => entry.node === target)) {
    return false;
  }
  return menuDepth(tree, targetId) + 1 + menuHeight(node) <= tree.maxDepth;
}

/** Moves a menu with its submenus to the end of the target menu; all labels are numbered anew by position. */
export function moveMenu(tree: MenuTree, id: string, targetId: string): boolean {
  if (!canMoveMenu(tree, id, targetId)) {
    return false;
  }
  const node = findMenu(tree, id)!;
  const target = findMenu(tree, targetId)!;
  const parent = findMenu(tree, node.parentId!)!;
  parent.children = parent.children.filter((child) => child !== node);
  node.parentId = target.id;
  target.children.push(node);
  relabelTree(tree);
  return true;
}

/**
 * True if a menu can take the place of the target, in front of or behind it: not the main menu, not next
 * to itself, not next to one of its own submenus, and the result has to fit into the maximum depth.
 */
export function canMoveMenuBeside(tree: MenuTree, id: string, targetId: string): boolean {
  const node = findMenu(tree, id);
  const target = findMenu(tree, targetId);
  if (!node || !target || node === target || node.parentId == null || target.parentId == null) {
    return false;
  }
  if (menuNodes({ root: node, maxDepth: tree.maxDepth }).some((entry) => entry.node === target)) {
    return false;
  }
  return menuDepth(tree, targetId) + menuHeight(node) <= tree.maxDepth;
}

/**
 * Moves a menu with its submenus in front of or behind another menu, so it becomes its neighbor within
 * the same parent; all labels are numbered anew by position.
 */
export function moveMenuBeside(tree: MenuTree, id: string, targetId: string, after: boolean): boolean {
  if (!canMoveMenuBeside(tree, id, targetId)) {
    return false;
  }
  const node = findMenu(tree, id)!;
  const target = findMenu(tree, targetId)!;
  const parent = findMenu(tree, target.parentId!)!;
  const ownParent = findMenu(tree, node.parentId!)!;
  ownParent.children = ownParent.children.filter((child) => child !== node);
  node.parentId = parent.id;
  // the position of the target is taken after the menu was taken out of its old place
  const position = parent.children.indexOf(target);
  parent.children.splice(after ? position + 1 : position, 0, node);
  relabelTree(tree);
  return true;
}

/** Numbers the technical labels of all menus anew by their position: "Menu 1", "Menu 1.2", …; the main menu keeps "Mainmenu". */
export function relabelTree(tree: MenuTree): void {
  const walk = (node: MenuNode, prefix: string | null): void => {
    node.children.forEach((child, position) => {
      child.label = prefix == null ? `Menu ${position + 1}` : `${prefix}.${position + 1}`;
      walk(child, child.label);
    });
  };
  walk(tree.root, null);
}

/** Links entries at the end of a menu; entries already linked in this menu are skipped. Returns the number added. */
export function addMenuItems(node: MenuNode, addresses: MetaAddress[]): number {
  if (isMenuLink(node)) {
    return 0; // a link has no entries of its own, it only opens another menu
  }
  let added = 0;
  for (const address of addresses) {
    if (!node.entries.some((entry) => isMenuItem(entry) && sameAddress(entry, address))) {
      node.entries.push({ index: address.index, sub: address.sub });
      added++;
    }
  }
  return added;
}

/** Removes the entry at a position of a menu; linked entries and the objects stay in the file. */
export function removeMenuEntry(node: MenuNode, position: number): boolean {
  if (position < 0 || position >= node.entries.length) {
    return false;
  }
  node.entries.splice(position, 1);
  return true;
}

/** Moves an entry of a menu, so that it ends up at position `to` of the new order. */
export function moveMenuEntry(node: MenuNode, from: number, to: number): boolean {
  const last = node.entries.length - 1;
  if (from < 0 || from > last || to < 0 || to > last || from === to) {
    return false;
  }
  const [entry] = node.entries.splice(from, 1);
  node.entries.splice(to, 0, entry);
  return true;
}

/** A multi object without label and entries: the default separator only. */
export function createMultiObject(): MenuMultiObject {
  return { multi: true, labels: {}, items: [], separator: DEFAULT_MULTI_SEPARATOR };
}

/**
 * Adds a multi object at the end of the entries of a menu; null for a link, which opens a menu and holds
 * nothing. Its label and its entries are filled in afterwards, so the row starts as an empty line.
 */
export function addMultiObject(node: MenuNode): MenuMultiObject | null {
  if (isMenuLink(node)) {
    return null;
  }
  const multi = createMultiObject();
  node.entries.push(multi);
  return multi;
}

/** Sets the label of a multi object in one language; '' takes it out again. */
export function setMultiObjectLabel(multi: MenuMultiObject, language: string, value: string): void {
  if (value) {
    multi.labels[language] = value;
  } else {
    delete multi.labels[language];
  }
}

/** Sets the text between the values; it is cut to MULTI_SEPARATOR_MAX_LENGTH characters. */
export function setMultiObjectSeparator(multi: MenuMultiObject, value: string): void {
  multi.separator = value.slice(0, MULTI_SEPARATOR_MAX_LENGTH);
}

/** Links entries in a multi object; entries it already shows are skipped. Returns the number added. */
export function addMultiObjectItems(multi: MenuMultiObject, addresses: MetaAddress[]): number {
  let added = 0;
  for (const address of addresses) {
    if (!multi.items.some((item) => sameAddress(item, address))) {
      multi.items.push({ index: address.index, sub: address.sub });
      added++;
    }
  }
  return added;
}

/** Removes the entry at a position of a multi object; the entry itself stays in the user interface. */
export function removeMultiObjectItem(multi: MenuMultiObject, position: number): boolean {
  if (position < 0 || position >= multi.items.length) {
    return false;
  }
  multi.items.splice(position, 1);
  return true;
}

/** Moves an entry of a multi object, so that it ends up at position `to` of the new order. */
export function moveMultiObjectItem(multi: MenuMultiObject, from: number, to: number): boolean {
  const last = multi.items.length - 1;
  if (from < 0 || from > last || to < 0 || to > last || from === to) {
    return false;
  }
  const [item] = multi.items.splice(from, 1);
  multi.items.splice(to, 0, item);
  return true;
}

/** A remote SDO object with a valid manufacturer-specific default address. */
export function createSdoObject(): MenuSdoObject {
  return {
    sdo: true,
    labels: {},
    nodeId: SDO_NODE_ID_MIN,
    index: 0x2000,
    sub: 0,
    dataType: 'UNSIGNED16',
    decimals: defaultSdoDecimals('UNSIGNED16'),
  };
}

/** Adds a remote SDO object at the end of the entries of a menu; null for a link. */
export function addSdoObject(node: MenuNode): MenuSdoObject | null {
  if (isMenuLink(node)) {
    return null;
  }
  const sdo = createSdoObject();
  node.entries.push(sdo);
  return sdo;
}

/** Sets the label of an SDO object in one language; '' takes it out again. */
export function setSdoObjectLabel(sdo: MenuSdoObject, language: string, value: string): void {
  if (value) {
    sdo.labels[language] = value;
  } else {
    delete sdo.labels[language];
  }
}

/** Sets the node ID when it is a valid CANopen node ID. */
export function setSdoNodeId(sdo: MenuSdoObject, value: number): boolean {
  if (!Number.isInteger(value) || value < SDO_NODE_ID_MIN || value > SDO_NODE_ID_MAX) {
    return false;
  }
  sdo.nodeId = value;
  return true;
}

/** Sets the remote object index when it is a valid 16-bit index and not zero. */
export function setSdoIndex(sdo: MenuSdoObject, value: number): boolean {
  if (!Number.isInteger(value) || value <= 0 || value > 0xffff) {
    return false;
  }
  sdo.index = value;
  return true;
}

/** Sets the remote sub-index when it fits into one byte. */
export function setSdoSub(sdo: MenuSdoObject, value: number): boolean {
  if (!Number.isInteger(value) || value < 0 || value > 0xff) {
    return false;
  }
  sdo.sub = value;
  return true;
}

/** Sets the remote data type and the default decimals of that type. */
export function setSdoDataType(sdo: MenuSdoObject, value: DataTypeName): boolean {
  if (!isSdoDataType(value)) {
    return false;
  }
  sdo.dataType = value;
  sdo.decimals = defaultSdoDecimals(value);
  return true;
}

/** Sets the decimal places of a remote REAL value. */
export function setSdoDecimals(sdo: MenuSdoObject, value: number): boolean {
  if (!Number.isInteger(value) || value < 0 || value > SDO_DECIMALS_MAX) {
    return false;
  }
  sdo.decimals = value;
  return true;
}

/** True if a linked address has no entry in the user interface (any more). */
export function isDangling(meta: DeviceDocument, address: MetaAddress): boolean {
  return !entryAt(meta, address);
}

// ---------------------------------------------------------------------------------------------
// persistence: properties of the user interface file

/** UI address as stored: a VAR is written without sub-index ("0x2000"), a sub entry with it ("0x2000:01"). */
function itemRef(meta: DeviceDocument, address: MetaAddress): string {
  const object = meta.objects.find((entry) => entry.index === address.index);
  const isVar = address.sub === 0 && !!object && !isComplex(object);
  return formatMetaAddress(isVar ? { index: address.index, sub: null } : address);
}

/** A stored address without sub-index that points to a VAR means its sub 0. */
function itemAddress(meta: DeviceDocument, address: MetaAddress): MetaAddress {
  const object = meta.objects.find((entry) => entry.index === address.index);
  return address.sub == null && object && !isComplex(object) ? { index: address.index, sub: 0 } : address;
}

/** Labels as they are stored: only the languages that have a text, in a fixed order. */
function storedLabels(labels: Record<string, string>): Record<string, string> | undefined {
  const stored: Record<string, string> = {};
  for (const language of Object.keys(labels).sort()) {
    if (labels[language]) {
      stored[language] = labels[language];
    }
  }
  return Object.keys(stored).length ? stored : undefined;
}

/** One entry of a menu as stored: a linked address, or a multi/SDO object as a record of its own. */
function storedEntry(entry: MenuEntry, meta: DeviceDocument): string | Record<string, unknown> {
  if (isSdoObject(entry)) {
    return storedSdoObject(entry, meta);
  }
  return isMultiObject(entry) ? storedMultiObject(entry, meta) : itemRef(meta, entry);
}

/** A multi object as stored: the marker, its labels, the addresses it shows and the text between them. */
function storedMultiObject(multi: MenuMultiObject, meta: DeviceDocument): Record<string, unknown> {
  return {
    multi: true,
    labels: storedLabels(multi.labels),
    items: multi.items.map((item) => itemRef(meta, item)),
    separator: multi.separator,
  };
}

/**
 * An SDO object as stored: its server, remote address, data type, decimals and labels. The optional node
 * ID source is written as an address string with the same VAR/sub entry normalization as a linked entry;
 * without a source the record stays as it was, so older files remain unchanged.
 */
function storedSdoObject(sdo: MenuSdoObject, meta: DeviceDocument): Record<string, unknown> {
  return {
    sdo: true,
    nodeId: sdo.nodeId,
    nodeIdObject: sdo.nodeIdObject ? itemRef(meta, sdo.nodeIdObject) : undefined,
    address: sdoAddress(sdo),
    dataType: sdo.dataType,
    decimals: sdo.decimals,
    labels: storedLabels(sdo.labels),
  };
}

/**
 * The menu structure as properties (name, value) of the user interface file:
 * "CO_menu:<id>" holds a menu as JSON (parentId, label, entries as UI addresses and multi/SDO object
 * records in display order, uiTemplate if set), the order of the properties is the order of the submenus;
 * "CO_menuLabel:<id>:<language>" holds a display label.
 */
export function menuProperties(tree: MenuTree | undefined, meta: DeviceDocument): [string, string][] {
  if (!tree || isMenuEmpty(tree)) {
    return [];
  }
  const properties: [string, string][] = [[MENU_DEPTH_PROPERTY, String(tree.maxDepth)]];
  for (const { node } of menuNodes(tree)) {
    const value = {
      parentId: node.parentId,
      label: node.label,
      /* the key keeps its name: a menu always had its entries there, now a record may stand among them */
      items: node.entries.map((entry) => storedEntry(entry, meta)),
      orientation: node.orientation,
      anchor: node.anchor,
      sticky: node.sticky,
      requirePin: node.requirePin || undefined,
      alignment: node.alignment,
      hspace: node.hspace,
      vspace: node.vspace,
      colors: storedMenuColors(node.colors),
      /* only written when set, so files without a template stay as they are */
      uiTemplate: node.uiTemplate || undefined,
      /* only a link has a target; a link without one keeps the empty string, so it stays a link */
      link: node.linkTargetId ?? undefined,
    };
    properties.push([MENU_PROPERTY_PREFIX + node.id, JSON.stringify(value)]);
    for (const language of Object.keys(node.labels).sort()) {
      if (node.labels[language]) {
        properties.push([`${MENU_LABEL_PROPERTY_PREFIX}${node.id}:${language}`, node.labels[language]]);
      }
    }
  }
  return properties;
}

/**
 * Reads one stored multi object; undefined when the record is not a multi object. Labels that are not
 * text, addresses that cannot be read and a separator that is too long are corrected, not refused.
 */
function readMultiObject(value: unknown, meta: DeviceDocument): MenuMultiObject | undefined {
  if (!value || typeof value !== 'object') {
    return undefined;
  }
  const data = value as { labels?: unknown; items?: unknown; separator?: unknown };
  const labels: Record<string, string> = {};
  if (data.labels && typeof data.labels === 'object') {
    for (const [language, text] of Object.entries(data.labels as Record<string, unknown>)) {
      if (language && typeof text === 'string' && text) {
        labels[language] = text;
      }
    }
  }
  const items = (Array.isArray(data.items) ? data.items : [])
    .map((item) => (typeof item === 'string' ? parseMetaAddress(item) : null))
    .filter((item): item is MetaAddress => item != null)
    .map((item) => itemAddress(meta, item));
  const separator = typeof data.separator === 'string'
    ? data.separator.slice(0, MULTI_SEPARATOR_MAX_LENGTH) : DEFAULT_MULTI_SEPARATOR;
  return { multi: true, labels, items, separator };
}

/**
 * Reads one stored SDO object. An unreadable or invalid address drops the record; missing or invalid
 * scalar fields receive their defaults. A stored data type is preserved even when it is no longer offered,
 * so the export can report it instead of silently reading the remote value with another type. A parseable
 * node ID source is kept even when it dangles or has the wrong type, so the export can warn about it;
 * only malformed source data falls back to the fixed node ID.
 */
function readSdoObject(value: unknown, meta: DeviceDocument): MenuSdoObject | undefined {
  if (!value || typeof value !== 'object') {
    return undefined;
  }
  const data = value as {
    sdo?: unknown; nodeId?: unknown; nodeIdObject?: unknown;
    address?: unknown; dataType?: unknown; decimals?: unknown; labels?: unknown;
  };
  if (data.sdo !== true || typeof data.address !== 'string') {
    return undefined;
  }
  const address = parseMetaAddress(data.address);
  if (!address || address.index <= 0) {
    return undefined;
  }
  const labels: Record<string, string> = {};
  if (data.labels && typeof data.labels === 'object') {
    for (const [language, text] of Object.entries(data.labels as Record<string, unknown>)) {
      if (language && typeof text === 'string' && text) {
        labels[language] = text;
      }
    }
  }
  const node = Number(data.nodeId);
  const nodeId = Number.isInteger(node) && node >= SDO_NODE_ID_MIN && node <= SDO_NODE_ID_MAX
    ? node : SDO_NODE_ID_MIN;
  let nodeIdObject: MetaAddress | undefined;
  if (data.nodeIdObject != null) {
    const source = typeof data.nodeIdObject === 'string' ? parseMetaAddress(data.nodeIdObject) : null;
    if (source && source.index > 0) {
      nodeIdObject = itemAddress(meta, source);
    }
  }
  const dataType: DataTypeName = typeof data.dataType === 'string'
    ? data.dataType as DataTypeName : 'UNSIGNED16';
  const decimalValue = Number(data.decimals);
  const decimals = Number.isInteger(decimalValue) && decimalValue >= 0 && decimalValue <= SDO_DECIMALS_MAX
    ? decimalValue : defaultSdoDecimals(dataType);
  return {
    sdo: true,
    labels,
    nodeId,
    ...(nodeIdObject ? { nodeIdObject } : {}),
    index: address.index,
    sub: address.sub ?? 0,
    dataType,
    decimals,
  };
}

/**
 * Reads one stored entry of a menu: an SDO or multi object from its record, a linked entry from its
 * address; undefined for a record that is neither.
 */
function readEntry(value: unknown, meta: DeviceDocument): MenuEntry | undefined {
  if (typeof value === 'string') {
    const address = parseMetaAddress(value);
    return address ? itemAddress(meta, address) : undefined;
  }
  if (value && typeof value === 'object' && (value as { sdo?: unknown }).sdo === true) {
    return readSdoObject(value, meta);
  }
  return readMultiObject(value, meta);
}

/**
 * Reads the menu structure from the properties of a user interface file; undefined if there is none.
 * Menus without a known parent (or in a cycle) are put below the main menu; invalid items are left out.
 */
export function readMenuProperties(properties: [string, string][], meta: DeviceDocument): MenuTree | undefined {
  const tree = createMenuTree();
  const nodes = new Map<string, MenuNode>([[MENU_ROOT_ID, tree.root]]);
  let found = false;
  for (const [name, value] of properties) {
    if (name === MENU_DEPTH_PROPERTY) {
      const depth = Number(value);
      if (Number.isInteger(depth) && depth >= 1) {
        tree.maxDepth = depth;
        found = true;
      }
      continue;
    }
    if (!name.startsWith(MENU_PROPERTY_PREFIX)) {
      continue;
    }
    const id = name.slice(MENU_PROPERTY_PREFIX.length);
    let data: { parentId?: unknown; label?: unknown; items?: unknown; multi?: unknown; orientation?: unknown; anchor?: unknown; sticky?: unknown; requirePin?: unknown; alignment?: unknown; hspace?: unknown; vspace?: unknown; colors?: unknown; uiTemplate?: unknown; link?: unknown };
    try {
      data = JSON.parse(value) ?? {};
    } catch {
      continue;
    }
    if (!id || typeof data !== 'object' || (id !== MENU_ROOT_ID && nodes.has(id))) {
      continue;
    }
    found = true;
    /* a link opens another menu and holds nothing of its own, so stored entries of one are left out */
    const linkTargetId = typeof data.link === 'string' ? data.link : null;
    const entries: MenuEntry[] = linkTargetId != null ? [] : (Array.isArray(data.items) ? data.items : [])
      .map((item) => readEntry(item, meta))
      .filter((entry): entry is MenuEntry => entry != null);
    /* files written before the multi objects stood in the list of the entries kept them apart */
    if (linkTargetId == null && Array.isArray(data.multi)) {
      for (const record of data.multi) {
        const multi = readMultiObject(record, meta);
        if (multi) {
          entries.push(multi);
        }
      }
    }
    const orientation: MenuOrientation = data.orientation === 'horizontal' ? 'horizontal' : DEFAULT_MENU_ORIENTATION;
    const anchor: MenuAnchor = ['left', 'right', 'top', 'bottom'].includes(String(data.anchor))
      ? (data.anchor as MenuAnchor) : DEFAULT_MENU_ANCHOR;
    const hspace = readSpace(data.hspace, DEFAULT_MENU_HSPACE);
    const vspace = readSpace(data.vspace, DEFAULT_MENU_VSPACE);
    const colors = readMenuColors(data.colors);
    const uiTemplate = readUiTemplate(data.uiTemplate);
    if (id === MENU_ROOT_ID) {
      tree.root.entries = entries;
      tree.root.orientation = orientation;
      tree.root.anchor = anchorFor(orientation, anchor);
      tree.root.sticky = data.sticky === true;
      /* the main menu is always shown: a mark in the file is dropped, so it can never stay locked */
      tree.root.requirePin = false;
      tree.root.alignment = readAlignment(data.alignment);
      tree.root.hspace = hspace;
      tree.root.vspace = vspace;
      tree.root.colors = colors;
      tree.root.uiTemplate = uiTemplate;
      continue;
    }
    nodes.set(id, {
      id,
      parentId: typeof data.parentId === 'string' ? data.parentId : MENU_ROOT_ID,
      label: typeof data.label === 'string' ? data.label : '',
      labels: {},
      children: [],
      entries,
      orientation,
      anchor: anchorFor(orientation, anchor),
      sticky: data.sticky === true,
      requirePin: data.requirePin === true,
      alignment: readAlignment(data.alignment),
      hspace,
      vspace,
      colors,
      uiTemplate,
      linkTargetId,
    });
  }
  if (!found) {
    return undefined;
  }
  for (const [name, value] of properties) {
    if (!name.startsWith(MENU_LABEL_PROPERTY_PREFIX) || !value) {
      continue;
    }
    const rest = name.slice(MENU_LABEL_PROPERTY_PREFIX.length);
    const pos = rest.lastIndexOf(':');
    const node = pos > 0 ? nodes.get(rest.slice(0, pos)) : undefined;
    if (node && pos < rest.length - 1) {
      node.labels[rest.slice(pos + 1)] = value;
    }
  }
  for (const node of nodes.values()) {
    if (node === tree.root) {
      continue;
    }
    // a menu below itself (cycle) or below an unknown menu goes below the main menu
    let ancestor = nodes.get(node.parentId ?? '');
    for (let steps = 0; ancestor && ancestor !== tree.root && steps <= nodes.size; steps++) {
      ancestor = ancestor === node ? undefined : nodes.get(ancestor.parentId ?? '');
    }
    if (ancestor !== tree.root) {
      node.parentId = MENU_ROOT_ID;
    }
    const parent = nodes.get(node.parentId!)!;
    parent.children.push(node);
    if (!node.label) {
      node.label = nextLabel(parent);
    }
  }
  return tree;
}
