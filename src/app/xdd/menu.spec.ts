import { describe, expect, it } from 'vitest';
import { createEmptyDocument, createEntry } from '../model/device';
import { parseXdd, writeXdd } from './xdd-codec';
import {
  DEFAULT_MULTI_SEPARATOR,
  MENU_ROOT_ID,
  MULTI_SEPARATOR_MAX_LENGTH,
  SDO_DATA_TYPES,
  MenuSdoObject,
  addMenuItems,
  addMenuLink,
  addMultiObject,
  addMultiObjectItems,
  addSdoObject,
  addSubmenu,
  canAddSubmenu,
  canMoveMenu,
  canMoveMenuBeside,
  colorProperties,
  createMenuTree,
  findMenu,
  isDangling,
  isLinkTargetMissing,
  isMenuEmpty,
  isMenuLink,
  isMultiObject,
  isSdoDataType,
  isSdoNodeIdSource,
  isSdoObject,
  menuChildToward,
  menuDropZone,
  menuLinkTargets,
  menuNestingBlocked,
  menuNodes,
  menuProperties,
  menuStickyRoot,
  moveMenu,
  moveMenuBeside,
  moveMenuEntry,
  moveMultiObjectItem,
  parProperties,
  readColorsProperty,
  readMenuProperties,
  readParProperty,
  removeMenu,
  removeMenuEntry,
  removeMultiObjectItem,
  setLinkTargetId,
  setMultiObjectLabel,
  setMultiObjectSeparator,
  setSdoDataType,
  setSdoDecimals,
  setSdoIndex,
  setSdoNodeId,
  setSdoNodeIdObject,
  setSdoObjectLabel,
  setSdoSub,
  sdoDataSize,
  sdoName,
  sdoNodeIdText,
} from './menu';

function metaDocument() {
  const document = createEmptyDocument();
  document.objects.push(
    createEntry({ index: 0x2000, name: 'Speed' }),
    createEntry({
      index: 0x2100,
      name: 'Limits',
      objectType: 'RECORD',
      subObjects: [createEntry({ index: 0x2100, subIndex: 0, name: 'Count' }), createEntry({ index: 0x2100, subIndex: 1, name: 'Low' })],
    }),
  );
  return document;
}

/** User interface with the objects a node ID source can (or cannot) be read from. */
function sourceDocument() {
  const document = createEmptyDocument();
  document.objects.push(
    createEntry({ index: 0x2200, name: 'NodeId', dataType: 'UNSIGNED8' }),
    createEntry({ index: 0x2201, name: 'NodeIdWriteOnly', dataType: 'UNSIGNED8', access: 'write' }),
    createEntry({ index: 0x2202, name: 'NodeIdWide', dataType: 'UNSIGNED16' }),
    createEntry({
      index: 0x2300,
      name: 'Sources',
      objectType: 'RECORD',
      subObjects: [
        createEntry({ index: 0x2300, subIndex: 0, name: 'Count', dataType: 'UNSIGNED8' }),
        createEntry({ index: 0x2300, subIndex: 1, name: 'NodeIdSub', dataType: 'UNSIGNED8' }),
        createEntry({ index: 0x2300, subIndex: 2, name: 'Wide', dataType: 'UNSIGNED16' }),
      ],
    }),
  );
  return document;
}

describe('menu structure', () => {
  it('labels submenus by level and keeps gaps after deleting', () => {
    const tree = createMenuTree();
    expect(tree.root.label).toBe('Mainmenu');
    const one = addSubmenu(tree, MENU_ROOT_ID)!;
    const two = addSubmenu(tree, MENU_ROOT_ID)!;
    expect([one.label, two.label]).toEqual(['Menu 1', 'Menu 2']);
    const a = addSubmenu(tree, one.id)!;
    const b = addSubmenu(tree, one.id)!;
    expect([a.label, b.label]).toEqual(['Menu 1.1', 'Menu 1.2']);
    expect(addSubmenu(tree, b.id)!.label).toBe('Menu 1.2.1');

    expect(removeMenu(tree, a.id)).toBe(true);
    expect(b.label).toBe('Menu 1.2');
    expect(addSubmenu(tree, one.id)!.label).toBe('Menu 1.3');
    expect(removeMenu(tree, MENU_ROOT_ID)).toBe(false);
  });

  it('adds submenus only up to the maximum depth', () => {
    const tree = createMenuTree();
    tree.maxDepth = 2;
    const one = addSubmenu(tree, MENU_ROOT_ID)!;
    const child = addSubmenu(tree, one.id)!;
    expect(canAddSubmenu(tree, child.id)).toBe(false);
    expect(addSubmenu(tree, child.id)).toBeNull();
  });

  it('adds a link that opens another menu instead of holding entries', () => {
    const tree = createMenuTree();
    const one = addSubmenu(tree, MENU_ROOT_ID)!;
    const link = addMenuLink(tree, one.id)!;
    expect(isMenuLink(link)).toBe(true);
    expect(link.linkTargetId).toBe('');
    expect(link.label).toBe('Menu 1.1'); // labelled like a submenu

    // the target is one of the existing menus; another link holds nothing, so it is no choice
    const two = addSubmenu(tree, MENU_ROOT_ID)!;
    addMenuLink(tree, two.id);
    expect(menuLinkTargets(tree, link).map((node) => node.id)).toEqual([MENU_ROOT_ID, one.id, two.id]);

    // nothing goes into a link: no submenu, no link, no linked object, no dragged menu
    expect(canAddSubmenu(tree, link.id)).toBe(false);
    expect(addSubmenu(tree, link.id)).toBeNull();
    expect(addMenuLink(tree, link.id)).toBeNull();
    expect(addMenuItems(link, [{ index: 0x2000, sub: 0 }])).toBe(0);
    expect(link.entries).toEqual([]);
    expect(canMoveMenu(tree, two.id, link.id)).toBe(false);
    // the link itself stays a menu of the tree: it is sorted and moved like one
    expect(canMoveMenuBeside(tree, link.id, two.id)).toBe(true);
    expect(canMoveMenu(tree, link.id, two.id)).toBe(true);

    // a link without a target opens nothing, and one whose target is gone opens nothing as well
    expect(isLinkTargetMissing(tree, link)).toBe(true);
    link.linkTargetId = two.id;
    expect(isLinkTargetMissing(tree, link)).toBe(false);
    removeMenu(tree, two.id);
    expect(isLinkTargetMissing(tree, link)).toBe(true);
  });

  it('takes the labels of the target over when a link is pointed at a menu', () => {
    const tree = createMenuTree();
    const one = addSubmenu(tree, MENU_ROOT_ID)!;
    const two = addSubmenu(tree, MENU_ROOT_ID)!;
    const link = addMenuLink(tree, one.id)!;
    two.labels = { de: 'Sollwerte', en: 'Setpoints' };

    expect(setLinkTargetId(tree, link, two.id)).toBe(true);
    expect(link.linkTargetId).toBe(two.id);
    expect(link.labels).toEqual({ de: 'Sollwerte', en: 'Setpoints' });
    // the target keeps its own labels, and the link holds a copy
    link.labels.de = 'Anders';
    expect(two.labels.de).toBe('Sollwerte');

    // another target replaces the name; no target clears it, so the technical label shows again
    const three = addSubmenu(tree, MENU_ROOT_ID)!;
    three.labels = { de: 'Antrieb' };
    setLinkTargetId(tree, link, three.id);
    expect(link.labels).toEqual({ de: 'Antrieb' });
    setLinkTargetId(tree, link, '');
    expect(link.linkTargetId).toBe('');
    expect(link.labels).toEqual({});

    // a menu that is no link cannot be pointed at anything
    expect(setLinkTargetId(tree, one, two.id)).toBe(false);
    expect(one.linkTargetId).toBeNull();
  });

  it('stores the target of a link and reads it back', () => {
    const meta = metaDocument();
    const tree = createMenuTree();
    const one = addSubmenu(tree, MENU_ROOT_ID)!;
    const two = addSubmenu(tree, MENU_ROOT_ID)!;
    const link = addMenuLink(tree, one.id)!;
    link.linkTargetId = two.id;

    const properties = menuProperties(tree, meta);
    expect(properties.find(([name]) => name === `CO_menu:${link.id}`)![1]).toContain(`"link":"${two.id}"`);
    // a menu keeps no link, so its property stays as it was
    expect(properties.find(([name]) => name === `CO_menu:${one.id}`)![1]).not.toContain('"link"');

    const read = readMenuProperties(properties, meta)!;
    expect(findMenu(read, link.id)!.linkTargetId).toBe(two.id);
    expect(findMenu(read, one.id)!.linkTargetId).toBeNull();

    // a link that was not given a target stays a link; a file that lists entries for one keeps none
    const inconsistent = readMenuProperties([
      ['CO_menu:1', '{"parentId":"0","label":"Menu 1","items":[],"link":""}'],
      ['CO_menu:2', '{"parentId":"0","label":"Menu 2","items":["0x2000"],"link":"0"}'],
    ], meta)!;
    expect(findMenu(inconsistent, '1')!.linkTargetId).toBe('');
    const withEntries = findMenu(inconsistent, '2')!;
    expect(withEntries.linkTargetId).toBe('0');
    expect(withEntries.entries).toEqual([]);
  });

  it('starts a jump through a link at the highest sticky menu above the target', () => {
    const tree = createMenuTree();
    const one = addSubmenu(tree, MENU_ROOT_ID)!;   // Menu 1
    const child = addSubmenu(tree, one.id)!;       // Menu 1.1
    const leaf = addSubmenu(tree, child.id)!;      // Menu 1.1.1
    const two = addSubmenu(tree, MENU_ROOT_ID)!;   // Menu 2
    void two;

    // no sticky menu above the target: the target itself is where the panes start
    expect(menuStickyRoot(tree, leaf.id)!.id).toBe(leaf.id);
    // a sticky parent keeps its entries shown, and the highest one wins
    child.sticky = true;
    expect(menuStickyRoot(tree, leaf.id)!.id).toBe(child.id);
    one.sticky = true;
    expect(menuStickyRoot(tree, leaf.id)!.id).toBe(one.id);

    // the way down to the target: each pane takes the child the path starts with
    expect(menuChildToward(tree, one.id, leaf.id)!.id).toBe(child.id);
    expect(menuChildToward(tree, child.id, leaf.id)!.id).toBe(leaf.id);
    // nothing to do when the pane already shows the target, or when it is not below it
    expect(menuChildToward(tree, one.id, one.id)).toBeNull();
    expect(menuChildToward(tree, two.id, leaf.id)).toBeNull();
    expect(menuStickyRoot(tree, 'nonsense')).toBeNull();
  });

  it('moves a menu with its submenus and assigns the labels anew', () => {
    const tree = createMenuTree();
    const one = addSubmenu(tree, MENU_ROOT_ID)!;
    const two = addSubmenu(tree, MENU_ROOT_ID)!;
    const child = addSubmenu(tree, one.id)!;
    addSubmenu(tree, two.id);

    expect(canMoveMenu(tree, one.id, child.id)).toBe(false); // into its own submenu
    expect(canMoveMenu(tree, MENU_ROOT_ID, two.id)).toBe(false);
    expect(moveMenu(tree, one.id, two.id)).toBe(true);
    expect(one.parentId).toBe(two.id);
    // after the move all labels are numbered anew by position, the siblings included
    expect(two.label).toBe('Menu 1');
    expect(one.label).toBe('Menu 1.2');
    expect(child.label).toBe('Menu 1.2.1');
    expect(menuNodes(tree).map((entry) => entry.depth)).toEqual([0, 1, 2, 2, 3]);

    tree.maxDepth = 2;
    const three = addSubmenu(tree, MENU_ROOT_ID)!;
    const deep = addSubmenu(tree, three.id)!;
    expect(canMoveMenu(tree, three.id, two.id)).toBe(false); // would be three levels deep
    expect(canMoveMenu(tree, deep.id, two.id)).toBe(true);
  });

  it('decides where a dragged menu lands on a row of the tree', () => {
    // a row that takes the menu beside it and into it: only the thin edges sort, the rest nests
    const height = 24;
    expect(menuDropZone(0, height, true, true)).toBe('before');
    expect(menuDropZone(1, height, true, true)).toBe('before');
    expect(menuDropZone(5, height, true, true)).toBe('into');
    expect(menuDropZone(12, height, true, true)).toBe('into');
    expect(menuDropZone(19, height, true, true)).toBe('into');
    expect(menuDropZone(23, height, true, true)).toBe('after');
    expect(menuDropZone(height, height, true, true)).toBe('after');
    // a target that cannot take a submenu of itself only sorts
    expect(menuDropZone(2, height, true, false)).toBe('before');
    expect(menuDropZone(22, height, true, false)).toBe('after');
    // a target without a neighbor to sort against takes the menu over the whole row
    expect(menuDropZone(0, height, false, true)).toBe('into');
    expect(menuDropZone(height, height, false, true)).toBe('into');
    // nowhere to go: the browser shows the row as not accepted
    expect(menuDropZone(12, height, false, false)).toBeNull();
    // a flat row keeps a middle that nests: the edge never grows beyond a quarter of the row
    expect(menuDropZone(1, 8, true, true)).toBe('before');
    expect(menuDropZone(4, 8, true, true)).toBe('into');
    expect(menuDropZone(7, 8, true, true)).toBe('after');
  });

  it('names the reason why a menu cannot become a submenu of another one', () => {
    const tree = createMenuTree(); // max. depth 3
    const one = addSubmenu(tree, MENU_ROOT_ID)!;    // Menu 1, level 1
    const leaf = addSubmenu(tree, one.id)!;         // Menu 1.1, level 2
    const two = addSubmenu(tree, MENU_ROOT_ID)!;    // Menu 2, level 1
    const child = addSubmenu(tree, two.id)!;        // Menu 2.1, level 2
    const grandchild = addSubmenu(tree, child.id)!; // Menu 2.1.1, level 3

    // a menu with submenus below a menu of level 1 leaves its submenus on level 2: it fits
    expect(menuNestingBlocked(tree, one.id, two.id)).toBeNull();
    // ... below a menu of level 2 they would be on level 4, more than the depth allows
    expect(menuNestingBlocked(tree, one.id, child.id)).toBe('depth');
    // a menu without submenus fits into the deepest menu that the depth allows
    expect(menuNestingBlocked(tree, leaf.id, child.id)).toBeNull();
    // a menu cannot go below one of its own submenus
    expect(menuNestingBlocked(tree, two.id, grandchild.id)).toBe('self');
    // already below the target: nothing changes, so nothing is explained
    expect(menuNestingBlocked(tree, child.id, two.id)).toBeNull();
    // the main menu is no drag source, and no reason could be told for it
    expect(menuNestingBlocked(tree, MENU_ROOT_ID, child.id)).toBeNull();
    // with one level more the same move fits
    tree.maxDepth = 4;
    expect(menuNestingBlocked(tree, one.id, child.id)).toBeNull();
    // a link holds nothing, so no menu fits into it
    const link = addMenuLink(tree, MENU_ROOT_ID)!;
    expect(menuNestingBlocked(tree, one.id, link.id)).toBe('link');
  });

  it('puts a menu in front of or behind another one and numbers the labels anew', () => {
    const tree = createMenuTree();
    const one = addSubmenu(tree, MENU_ROOT_ID)!;   // Menu 1
    const two = addSubmenu(tree, MENU_ROOT_ID)!;   // Menu 2
    const three = addSubmenu(tree, MENU_ROOT_ID)!; // Menu 3
    const child = addSubmenu(tree, one.id)!;       // Menu 1.1

    // behind a neighbor: only the order changes, the labels follow the position
    expect(moveMenuBeside(tree, three.id, one.id, true)).toBe(true);
    expect(tree.root.children.map((node) => node.id)).toEqual([one.id, three.id, two.id]);
    expect([one.label, three.label, two.label]).toEqual(['Menu 1', 'Menu 2', 'Menu 3']);

    // in front of a menu of the same level, out of another parent
    expect(moveMenuBeside(tree, child.id, two.id, false)).toBe(true);
    expect(tree.root.children.map((node) => node.id)).toEqual([one.id, three.id, child.id, two.id]);
    expect(child.parentId).toBe(MENU_ROOT_ID);
    expect(child.label).toBe('Menu 3');
    expect(one.children.length).toBe(0);

    // its own submenu is no neighbor, and the main menu has no siblings
    const grandchild = addSubmenu(tree, three.id)!; // Menu 2.1
    expect(canMoveMenuBeside(tree, three.id, grandchild.id)).toBe(false);
    expect(moveMenuBeside(tree, three.id, MENU_ROOT_ID, true)).toBe(false);

    // the result has to fit into the maximum depth
    tree.maxDepth = 1;
    expect(canMoveMenuBeside(tree, child.id, three.id)).toBe(true);
    expect(addSubmenu(tree, child.id)).toBeNull();
  });

  it('links an object in several menus, once per menu, and reorders the links', () => {
    const tree = createMenuTree();
    const one = addSubmenu(tree, MENU_ROOT_ID)!;
    const speed = { index: 0x2000, sub: 0 };
    const low = { index: 0x2100, sub: 1 };
    expect(addMenuItems(tree.root, [speed, low, speed])).toBe(2);
    expect(addMenuItems(one, [speed])).toBe(1);

    expect(moveMenuEntry(tree.root, 0, 1)).toBe(true);
    expect(tree.root.entries).toEqual([low, speed]);
    expect(moveMenuEntry(tree.root, 0, 2)).toBe(false);

    expect(removeMenuEntry(tree.root, 1)).toBe(true);
    expect(tree.root.entries).toEqual([low]);
    expect(one.entries).toEqual([speed]);
  });

  it('adds a multi object to a menu, with the default separator and without entries', () => {
    const tree = createMenuTree();
    const one = addSubmenu(tree, MENU_ROOT_ID)!;
    const link = addMenuLink(tree, MENU_ROOT_ID)!;

    const multi = addMultiObject(one)!;
    expect(multi).toEqual({ multi: true, labels: {}, items: [], separator: DEFAULT_MULTI_SEPARATOR });
    expect(one.entries).toEqual([multi]);
    // a link opens a menu and holds nothing of its own, so it takes no multi object
    expect(addMultiObject(link)).toBeNull();
    expect(link.entries).toEqual([]);
    expect(isMenuEmpty(tree)).toBe(false);

    // a multi object is one entry among the others: it is sorted and removed like a linked entry
    addMenuItems(one, [{ index: 0x2000, sub: 0 }]);
    expect(moveMenuEntry(one, 1, 0)).toBe(true);
    expect(one.entries[0]).toEqual({ index: 0x2000, sub: 0 });
    expect(removeMenuEntry(one, 1)).toBe(true);
    expect(one.entries).toEqual([{ index: 0x2000, sub: 0 }]);
  });

  it('shows the entries of a multi object once each, in the order they are set in', () => {
    const tree = createMenuTree();
    const one = addSubmenu(tree, MENU_ROOT_ID)!;
    const multi = addMultiObject(one)!;
    const speed = { index: 0x2000, sub: 0 };
    const low = { index: 0x2100, sub: 1 };
    const high = { index: 0x2100, sub: 2 };

    expect(addMultiObjectItems(multi, [speed, low, speed, high])).toBe(3);
    expect(multi.items).toEqual([speed, low, high]);
    // an entry may stand in the menu itself and in one of its multi objects at the same time
    expect(addMenuItems(one, [low])).toBe(1);

    setMultiObjectLabel(multi, 'en', 'Limits');
    setMultiObjectLabel(multi, 'de', 'Grenzen');
    setMultiObjectLabel(multi, 'en', '');
    expect(multi.labels).toEqual({ de: 'Grenzen' });

    setMultiObjectSeparator(multi, ' | ');
    expect(multi.separator).toBe(' | ');
    setMultiObjectSeparator(multi, '1'.repeat(MULTI_SEPARATOR_MAX_LENGTH + 2));
    expect(multi.separator).toBe('1'.repeat(MULTI_SEPARATOR_MAX_LENGTH));

    expect(moveMultiObjectItem(multi, 2, 0)).toBe(true);
    expect(multi.items).toEqual([high, speed, low]);
    expect(moveMultiObjectItem(multi, 0, 3)).toBe(false);
    expect(removeMultiObjectItem(multi, 1)).toBe(true);
    expect(multi.items).toEqual([high, low]);
  });

  it('stores a multi object in the list of the entries and reads it back, wherever it stands', () => {
    const meta = metaDocument();
    const tree = createMenuTree();
    const one = addSubmenu(tree, MENU_ROOT_ID)!;
    addMenuItems(tree.root, [{ index: 0x2000, sub: 0 }]);
    const multi = addMultiObject(tree.root)!;
    setMultiObjectLabel(multi, 'de', 'Grenzen');
    setMultiObjectLabel(multi, 'en', 'Limits');
    setMultiObjectSeparator(multi, ' | ');
    addMultiObjectItems(multi, [{ index: 0x2100, sub: null }, { index: 0x2100, sub: 1 }]);

    const properties = menuProperties(tree, meta);
    expect(properties).toContainEqual(['CO_menu:0', '{"parentId":null,"label":"Mainmenu","items":["0x2000",{"multi":true,"labels":{"de":"Grenzen","en":"Limits"},"items":["0x2100","0x2100:01"],"separator":" | "}],"orientation":"vertical","anchor":"left","sticky":false,"alignment":"start","hspace":0,"vspace":0}']);

    const read = readMenuProperties(properties, meta)!;
    expect(read).toEqual(tree);
    expect(findMenu(read, one.id)!.entries).toEqual([]);
    const stored = read.root.entries[1];
    expect(isMultiObject(stored)).toBe(true);
    const addresses = isMultiObject(stored) ? stored.items : [];
    expect(addresses.map((address) => isDangling(meta, address))).toEqual([false, false]);
  });

  it('stores an SDO object with its server, remote address, type, decimals and labels', () => {
    const meta = metaDocument();
    const tree = createMenuTree();
    const sdo = addSdoObject(tree.root)!;
    setSdoObjectLabel(sdo, 'de', 'Fernwert');
    setSdoNodeId(sdo, 42);
    setSdoIndex(sdo, 0x3456);
    setSdoSub(sdo, 2);
    setSdoDataType(sdo, 'REAL32');
    setSdoDecimals(sdo, 3);

    const properties = menuProperties(tree, meta);
    const stored = JSON.parse(properties.find(([name]) => name === 'CO_menu:0')![1]);
    expect(stored.items).toEqual([{
      sdo: true,
      nodeId: 42,
      address: '0x3456:02',
      dataType: 'REAL32',
      decimals: 3,
      labels: { de: 'Fernwert' },
    }]);

    const read = readMenuProperties(properties, meta)!;
    expect(read.root.entries).toEqual([sdo]);
    expect(isSdoObject(read.root.entries[0])).toBe(true);
    expect(sdoDataSize(sdo.dataType)).toBe(4);
    expect(setSdoNodeId(sdo, 0)).toBe(false);
    expect(setSdoIndex(sdo, 0)).toBe(false);
    expect(setSdoSub(sdo, 256)).toBe(false);
    expect(setSdoDecimals(sdo, 10)).toBe(false);
  });

  it('offers only supported SDO types and preserves removed stored types for correction', () => {
    const removed = [
      'INTEGER24', 'INTEGER40', 'INTEGER48', 'INTEGER56',
      'UNSIGNED24', 'UNSIGNED40', 'UNSIGNED48', 'UNSIGNED56',
    ] as const;
    expect(SDO_DATA_TYPES).toEqual([
      'BOOLEAN',
      'INTEGER8', 'INTEGER16', 'INTEGER32', 'INTEGER64',
      'UNSIGNED8', 'UNSIGNED16', 'UNSIGNED32', 'UNSIGNED64',
      'REAL32', 'REAL64', 'VISIBLE_STRING',
    ]);

    const tree = createMenuTree();
    const sdo = addSdoObject(tree.root)!;
    for (const dataType of removed) {
      expect(isSdoDataType(dataType)).toBe(false);
      expect(sdoDataSize(dataType)).toBe(0);
      expect(setSdoDataType(sdo, dataType)).toBe(false);
    }

    const read = readMenuProperties([['CO_menu:0', JSON.stringify({
      parentId: null,
      label: 'Mainmenu',
      items: [{ sdo: true, nodeId: 42, address: '0x3456:02', dataType: 'INTEGER24', decimals: 0, labels: {} }],
    })]], metaDocument())!;
    expect(read.root.entries[0]).toMatchObject({ sdo: true, dataType: 'INTEGER24' });
  });

  it('sets a node ID source from a readable UNSIGNED8 VAR or sub entry and normalizes a VAR to sub 0', () => {
    const meta = sourceDocument();
    const sdo = addSdoObject(createMenuTree().root)!;
    setSdoNodeId(sdo, 42);

    expect(setSdoNodeIdObject(sdo, { index: 0x2200, sub: null }, meta)).toBe(true);
    expect(sdo.nodeIdObject).toEqual({ index: 0x2200, sub: 0 });
    expect(setSdoNodeIdObject(sdo, { index: 0x2300, sub: 1 }, meta)).toBe(true);
    expect(sdo.nodeIdObject).toEqual({ index: 0x2300, sub: 1 });
    // sub-index 0 of a RECORD is a sub entry like any other
    expect(setSdoNodeIdObject(sdo, { index: 0x2300, sub: 0 }, meta)).toBe(true);
    expect(sdo.nodeIdObject).toEqual({ index: 0x2300, sub: 0 });

    // null clears only the source; the fixed node ID is retained for older editors
    expect(setSdoNodeIdObject(sdo, null)).toBe(true);
    expect(sdo.nodeIdObject).toBeUndefined();
    expect(sdo.nodeId).toBe(42);
  });

  it('rejects a node ID source that is missing, no readable UNSIGNED8 or a complex parent', () => {
    const meta = sourceDocument();
    const sdo = addSdoObject(createMenuTree().root)!;
    expect(setSdoNodeIdObject(sdo, { index: 0x2202, sub: null }, meta)).toBe(false); // UNSIGNED16 VAR
    expect(setSdoNodeIdObject(sdo, { index: 0x2201, sub: 0 }, meta)).toBe(false); // write-only
    expect(setSdoNodeIdObject(sdo, { index: 0x2300, sub: 2 }, meta)).toBe(false); // UNSIGNED16 sub entry
    expect(setSdoNodeIdObject(sdo, { index: 0x2300, sub: null }, meta)).toBe(false); // the RECORD itself
    expect(setSdoNodeIdObject(sdo, { index: 0x2999, sub: 0 }, meta)).toBe(false); // missing entry
    expect(setSdoNodeIdObject(sdo, { index: 0x2200, sub: 1 }, meta)).toBe(false); // no such sub of a VAR
    expect(setSdoNodeIdObject(sdo, { index: 0x2200, sub: 0 })).toBe(false); // no document to validate against
    expect(sdo.nodeIdObject).toBeUndefined();

    // the centralized helper agrees, and a VAR address without sub-index means its sub 0
    expect(isSdoNodeIdSource(meta, { index: 0x2200, sub: null })).toBe(true);
    expect(isSdoNodeIdSource(meta, { index: 0x2200, sub: 0 })).toBe(true);
    expect(isSdoNodeIdSource(meta, { index: 0x2300, sub: 1 })).toBe(true);
    expect(isSdoNodeIdSource(meta, { index: 0x2300, sub: null })).toBe(false);
    expect(isSdoNodeIdSource(meta, { index: 0x2201, sub: 0 })).toBe(false);
    expect(isSdoNodeIdSource(meta, { index: 0x2202, sub: 0 })).toBe(false);
    expect(isSdoNodeIdSource(meta, { index: 0x2999, sub: 0 })).toBe(false);
  });

  it('shows the node ID as fixed decimal or @0x... source in the text and the technical name', () => {
    const meta = sourceDocument();
    const sdo = addSdoObject(createMenuTree().root)!;
    setSdoNodeId(sdo, 42);
    expect(sdoNodeIdText(sdo)).toBe('42');
    expect(sdoName(sdo)).toBe('SDO 42 0x2000:00');

    setSdoNodeIdObject(sdo, { index: 0x2200, sub: null }, meta);
    expect(sdoNodeIdText(sdo)).toBe('@0x2200:00');
    expect(sdoName(sdo)).toBe('SDO @0x2200:00 0x2000:00');
    setSdoNodeIdObject(sdo, { index: 0x2300, sub: 1 }, meta);
    expect(sdoNodeIdText(sdo)).toBe('@0x2300:01');
    expect(sdoName(sdo)).toBe('SDO @0x2300:01 0x2000:00');
  });

  it('stores a node ID source as an address string and reads it back normalized', () => {
    const meta = sourceDocument();
    const tree = createMenuTree();
    const sdo = addSdoObject(tree.root)!;
    setSdoNodeId(sdo, 42);
    setSdoNodeIdObject(sdo, { index: 0x2200, sub: null }, meta);

    const stored = JSON.parse(menuProperties(tree, meta).find(([name]) => name === 'CO_menu:0')![1]);
    // a VAR is written without sub-index, with the same normalization as a linked entry
    expect(stored.items[0].nodeIdObject).toBe('0x2200');
    expect(stored.items[0].nodeId).toBe(42);
    expect(readMenuProperties(menuProperties(tree, meta), meta)!.root.entries).toEqual([sdo]);

    // a sub entry keeps its sub-index
    setSdoNodeIdObject(sdo, { index: 0x2300, sub: 1 }, meta);
    const storedSub = JSON.parse(menuProperties(tree, meta).find(([name]) => name === 'CO_menu:0')![1]);
    expect(storedSub.items[0].nodeIdObject).toBe('0x2300:01');
    expect(readMenuProperties(menuProperties(tree, meta), meta)!.root.entries).toEqual([sdo]);

    // without a source the record stays as it was, so older files remain unchanged
    setSdoNodeIdObject(sdo, null);
    const storedFixed = JSON.parse(menuProperties(tree, meta).find(([name]) => name === 'CO_menu:0')![1]);
    expect(storedFixed.items[0]).not.toHaveProperty('nodeIdObject');
    expect(readMenuProperties(menuProperties(tree, meta), meta)!.root.entries).toEqual([sdo]);
  });

  it('keeps a parseable dangling or wrong-type source for the export to warn; malformed data falls back to fixed', () => {
    const meta = sourceDocument();
    const read = (nodeIdObject: unknown): MenuSdoObject => readMenuProperties([['CO_menu:0', JSON.stringify({
      parentId: null,
      label: 'Mainmenu',
      items: [{ sdo: true, nodeId: 42, nodeIdObject, address: '0x3456:02', dataType: 'UNSIGNED16', decimals: 0, labels: {} }],
    })]], meta)!.root.entries[0] as MenuSdoObject;

    // parseable sources are kept even when they dangle or have the wrong type, normalized like a linked address
    expect(read('0x2999').nodeIdObject).toEqual({ index: 0x2999, sub: null }); // missing entry
    expect(read('0x2202').nodeIdObject).toEqual({ index: 0x2202, sub: 0 }); // UNSIGNED16 VAR
    expect(read('0x2300').nodeIdObject).toEqual({ index: 0x2300, sub: null }); // the RECORD itself
    expect(read('0x2300:02').nodeIdObject).toEqual({ index: 0x2300, sub: 2 }); // UNSIGNED16 sub entry

    // malformed source data falls back to the fixed node ID
    for (const malformed of [42, 'junk', '0x0000', '', null, undefined]) {
      const entry = read(malformed);
      expect(entry.nodeIdObject).toBeUndefined();
      expect(entry.nodeId).toBe(42);
    }
  });

  it('reads a multi object that stood apart in an older file and corrects what it cannot use', () => {
    const meta = metaDocument();
    const read = readMenuProperties([
      ['CO_menu:0', '{"parentId":null,"label":"Mainmenu","items":["0x2000"],"multi":['
        + '{"labels":{"de":5},"items":["nonsense"],"separator":"123456789"},"not a record"]}'],
    ], meta)!;
    expect(read.root.entries).toEqual([
      { index: 0x2000, sub: 0 },
      { multi: true, labels: {}, items: [], separator: '12345678' },
    ]);
  });

  it('is stored as properties and read back, dangling addresses included', () => {
    const meta = metaDocument();
    const tree = createMenuTree();
    expect(isMenuEmpty(tree)).toBe(true);
    expect(menuProperties(tree, meta)).toEqual([]);
    expect(readMenuProperties([['CO_textLanguages', 'de']], meta)).toBeUndefined();

    tree.maxDepth = 4;
    const one = addSubmenu(tree, MENU_ROOT_ID)!;
    const two = addSubmenu(tree, MENU_ROOT_ID)!;
    const child = addSubmenu(tree, one.id)!;
    one.labels = { de: 'Antrieb', en: 'Drive' };
    addMenuItems(tree.root, [{ index: 0x2000, sub: 0 }]);
    addMenuItems(child, [{ index: 0x2100, sub: null }, { index: 0x2100, sub: 1 }, { index: 0x3000, sub: 2 }]);

    const properties = menuProperties(tree, meta);
    expect(properties).toContainEqual(['CO_menuMaxDepth', '4']);
    expect(properties).toContainEqual(['CO_menu:0', '{"parentId":null,"label":"Mainmenu","items":["0x2000"],"orientation":"vertical","anchor":"left","sticky":false,"alignment":"start","hspace":0,"vspace":0}']);
    expect(properties).toContainEqual([`CO_menu:${child.id}`, `{"parentId":"${one.id}","label":"Menu 1.1","items":["0x2100","0x2100:01","0x3000:02"],"orientation":"vertical","anchor":"left","sticky":false,"alignment":"start","hspace":0,"vspace":0}`]);
    expect(properties).toContainEqual([`CO_menuLabel:${one.id}:de`, 'Antrieb']);

    const read = readMenuProperties(properties, meta)!;
    expect(read).toEqual(tree);
    expect(read.root.children.map((node) => node.id)).toEqual([one.id, two.id]);
    const items = findMenu(read, child.id)!.entries;
    expect(items.map((item) => isDangling(meta, item))).toEqual([false, false, true]);
  });

  it('puts menus without a valid parent below the main menu', () => {
    const read = readMenuProperties([
      ['CO_menu:1', '{"parentId":"2","label":"Menu 1","items":[],"orientation":"horizontal","anchor":"bottom","sticky":true,"alignment":"fit","hspace":12,"vspace":5}'],
      ['CO_menu:2', '{"parentId":"1","label":"Menu 2","items":["nonsense"]}'],
      ['CO_menu:3', '{"parentId":"9","items":[],"orientation":"diagonal","anchor":"center"}'],
      ['CO_menu:4', 'not json'],
    ], metaDocument())!;
    expect(menuNodes(read).map((entry) => entry.node.id).sort()).toEqual(['0', '1', '2', '3']);
    expect(findMenu(read, '3')!.parentId).toBe(MENU_ROOT_ID);
    expect(findMenu(read, '2')!.entries).toEqual([]);
    // orientation and anchor are read; invalid values fall back to the defaults (vertical, left)
    expect(findMenu(read, '1')!.orientation).toBe('horizontal');
    expect(findMenu(read, '1')!.anchor).toBe('bottom');
    expect(findMenu(read, '1')!.sticky).toBe(true);
    expect(findMenu(read, '1')!.alignment).toBe('fit');
    expect(findMenu(read, '1')!.hspace).toBe(12);
    expect(findMenu(read, '1')!.vspace).toBe(5);
    expect(findMenu(read, '3')!.orientation).toBe('vertical');
    expect(findMenu(read, '3')!.anchor).toBe('left');
    expect(findMenu(read, '3')!.sticky).toBe(false);
    expect(findMenu(read, '3')!.alignment).toBe('start');
    expect(findMenu(read, '3')!.hspace).toBe(0);
    expect(findMenu(read, '3')!.vspace).toBe(0);
  });

  it('stores whether a menu asks for the PIN and reads it back', () => {
    const meta = metaDocument();
    const tree = createMenuTree();

    // a menu that asks for the PIN is not empty, even if nothing else is set
    tree.root.requirePin = true;
    expect(isMenuEmpty(tree)).toBe(false);
    tree.root.requirePin = false;
    expect(isMenuEmpty(tree)).toBe(true);

    const locked = addSubmenu(tree, MENU_ROOT_ID)!;
    const open = addSubmenu(tree, MENU_ROOT_ID)!;
    locked.requirePin = true;
    const properties = menuProperties(tree, meta);
    expect(JSON.parse(properties.find(([name]) => name === `CO_menu:${locked.id}`)![1]).requirePin).toBe(true);
    // a menu without the mark keeps the short form: no key at all
    const openJson = JSON.parse(properties.find(([name]) => name === `CO_menu:${open.id}`)![1]);
    expect('requirePin' in openJson).toBe(false);

    const read = readMenuProperties(properties, meta)!;
    expect(findMenu(read, locked.id)!.requirePin).toBe(true);
    expect(findMenu(read, open.id)!.requirePin).toBe(false);
    expect(read.root.requirePin).toBe(false);

    // only true counts, whatever else is stored
    const readOther = readMenuProperties([
      ['CO_menu:0', '{"parentId":null,"label":"Mainmenu","items":[],"requirePin":"yes"}'],
    ], meta)!;
    expect(readOther.root.requirePin).toBe(false);

    // the main menu is never locked, even if a file says so
    const readRoot = readMenuProperties([
      ['CO_menu:0', '{"parentId":null,"label":"Mainmenu","items":[],"requirePin":true}'],
    ], meta)!;
    expect(readRoot.root.requirePin).toBe(false);
  });

  it('stores the UI template of a menu and reads it back, also at the main menu', () => {
    const meta = metaDocument();
    const tree = createMenuTree();
    expect(tree.root.uiTemplate).toBe('');

    // a main menu that only names a template is not empty
    tree.root.uiTemplate = 'overview';
    expect(isMenuEmpty(tree)).toBe(false);
    tree.root.uiTemplate = '';
    expect(isMenuEmpty(tree)).toBe(true);

    const tile = addSubmenu(tree, MENU_ROOT_ID)!;
    const plain = addSubmenu(tree, MENU_ROOT_ID)!;
    expect(tile.uiTemplate).toBe('');

    // without a name the JSON is what it was before the field existed
    const before = menuProperties(tree, meta);
    expect(before.find(([name]) => name === `CO_menu:${plain.id}`)![1]).toBe(
      '{"parentId":"0","label":"Menu 2","items":[],"orientation":"vertical","anchor":"left","sticky":false,"alignment":"start","hspace":0,"vspace":0}',
    );
    expect(before.some(([, value]) => value.includes('uiTemplate'))).toBe(false);

    tree.root.uiTemplate = 'overview';
    tile.uiTemplate = 'tile';
    const properties = menuProperties(tree, meta);
    expect(JSON.parse(properties.find(([name]) => name === 'CO_menu:0')![1]).uiTemplate).toBe('overview');
    expect(JSON.parse(properties.find(([name]) => name === `CO_menu:${tile.id}`)![1]).uiTemplate).toBe('tile');
    // the menu without a name is written exactly as before
    expect(properties.find(([name]) => name === `CO_menu:${plain.id}`))
      .toEqual(before.find(([name]) => name === `CO_menu:${plain.id}`));

    const read = readMenuProperties(properties, meta)!;
    expect(read.root.uiTemplate).toBe('overview');
    expect(findMenu(read, tile.id)!.uiTemplate).toBe('tile');
    expect(findMenu(read, plain.id)!.uiTemplate).toBe('');
    expect(menuProperties(read, meta)).toEqual(properties);
  });

  it('reads a missing or invalid UI template as none', () => {
    const meta = metaDocument();
    const read = (rootTemplate: string, template: string) => readMenuProperties([
      ['CO_menu:0', `{"parentId":null,"label":"Mainmenu","items":[]${rootTemplate}}`],
      ['CO_menu:1', `{"parentId":"0","label":"Menu 1","items":[]${template}}`],
    ], meta)!;

    // files written before the field existed
    const old = read('', '');
    expect(old.root.uiTemplate).toBe('');
    expect(findMenu(old, '1')!.uiTemplate).toBe('');

    // 1 to 31 characters of A-Z, a-z, 0-9 and _; the name is trimmed
    const valid = read(',"uiTemplate":" Tile_2 "', `,"uiTemplate":"${'a'.repeat(31)}"`);
    expect(valid.root.uiTemplate).toBe('Tile_2');
    expect(findMenu(valid, '1')!.uiTemplate).toBe('a'.repeat(31));

    for (const invalid of ['"til e"', '"tile-2"', '"Übersicht"', '""', '"   "', `"${'a'.repeat(32)}"`, '5', 'true', 'null', '["tile"]']) {
      const tree = read(`,"uiTemplate":${invalid}`, `,"uiTemplate":${invalid}`);
      expect(tree.root.uiTemplate).toBe('');
      expect(findMenu(tree, '1')!.uiTemplate).toBe('');
    }
  });

  it('stores the colors of a menu and reads them back, invalid ones left out', () => {
    const meta = metaDocument();
    const tree = createMenuTree();
    const one = addSubmenu(tree, MENU_ROOT_ID)!;

    // a menu with colors is not empty, even if nothing else is set
    tree.root.colors.background = '#20302c';
    expect(isMenuEmpty(tree)).toBe(false);

    one.colors = { itemText: '#ffffff', itemBackground: '#0f6e6b', line: '#33473f' };
    const properties = menuProperties(tree, meta);
    const stored = properties.find(([name]) => name === `CO_menu:${one.id}`)![1];
    expect(JSON.parse(stored).colors).toEqual({ itemText: '#ffffff', itemBackground: '#0f6e6b', line: '#33473f' });

    // a menu without colors keeps the short form: no colors key at all
    const plain = addSubmenu(tree, MENU_ROOT_ID)!;
    const withPlain = menuProperties(tree, meta);
    const plainJson = JSON.parse(withPlain.find(([name]) => name === `CO_menu:${plain.id}`)![1]);
    expect('colors' in plainJson).toBe(false);

    const read = readMenuProperties(withPlain, meta)!;
    expect(read.root.colors).toEqual({ background: '#20302c' });
    expect(findMenu(read, one.id)!.colors).toEqual({ itemText: '#ffffff', itemBackground: '#0f6e6b', line: '#33473f' });
    expect(findMenu(read, plain.id)!.colors).toEqual({});

    // only #RRGGBB survives, and the value is stored in lower case
    const readInvalid = readMenuProperties([
      ['CO_menu:0', '{"parentId":null,"label":"Mainmenu","items":[],"colors":{"itemText":"red","line":"#AABBCC","stickyLine":"#12345","unknown":"#ffffff"}}'],
    ], meta)!;
    expect(readInvalid.root.colors).toEqual({ line: '#aabbcc' });
  });

  it('stores the defaults of a user interface and reads them back, invalid ones left out', () => {
    const document = metaDocument();
    expect(colorProperties(document)).toEqual([]);

    document.menuDefaults = { background: '#F6F2E9', headerText: '#1c2422', headerBackground: '#efe9de', line: '#aabbcc' };
    const properties = colorProperties(document);
    expect(properties.map(([name]) => name)).toEqual(['CO_menuColors']);
    // stored as set, read back in lower case like the colors of a single menu
    expect(readColorsProperty(properties)).toEqual({
      background: '#f6f2e9', headerText: '#1c2422', headerBackground: '#efe9de', line: '#aabbcc',
    });

    // only #RRGGBB survives; a property without a valid role reads as none at all
    expect(readColorsProperty([['CO_menuColors', '{"headerText":"red","itemPressed":"#AABBCC"}']])).toEqual({ itemPressed: '#aabbcc' });
    expect(readColorsProperty([['CO_menuColors', 'not json']])).toBeUndefined();
    expect(readColorsProperty([['CO_menuColors', '{"headerText":"red"}']])).toBeUndefined();
    expect(readColorsProperty([])).toBeUndefined();
  });
});

describe('pixel aspect ratio of the display', () => {
  it('stores PAR only where it is not the default and reads it back in bounds', () => {
    const document = metaDocument();
    expect(parProperties(document)).toEqual([]);

    document.menuPar = 1;
    expect(parProperties(document)).toEqual([]);  // the default is not stored

    document.menuPar = 1.5;
    const properties = parProperties(document);
    expect(properties).toEqual([['CO_menuPar', '1.5']]);
    expect(readParProperty(properties)).toBe(1.5);

    expect(readParProperty([['CO_menuPar', '0.4']])).toBeUndefined();
    expect(readParProperty([['CO_menuPar', '2.5']])).toBeUndefined();
    expect(readParProperty([['CO_menuPar', 'wide']])).toBeUndefined();
    expect(readParProperty([])).toBeUndefined();
  });

  it('writes PAR into the user interface file and reads it back', () => {
    const document = metaDocument();
    document.menuPar = 1.25;
    const read = parseXdd(writeXdd(document));
    expect(read.menuPar).toBe(1.25);

    // without the property the document keeps no PAR, which means square pixels
    const plain = parseXdd(writeXdd(metaDocument()));
    expect(plain.menuPar).toBeUndefined();
  });
});
