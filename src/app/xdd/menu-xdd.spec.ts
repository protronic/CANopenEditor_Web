// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { createEmptyDocument, createEntry } from '../model/device';
import { addMenuItem, addSubmenu, createMenuStructure } from './menu';
import { parseXdd, writeXdd } from './xdd-codec';
it('stores the menu structure of a user interface as CO_menu characteristics', () => {
  const doc = createEmptyDocument();
  doc.textInfo.metaProject = true;
  doc.objects.push(createEntry({ index: 0x2000, name: 'A' }));
  expect(parseXdd(writeXdd(doc, new Date())).menu).toBeUndefined();
  doc.menu = createMenuStructure();
  expect(writeXdd(doc, new Date())).not.toContain('CO_menu');
  const a = addSubmenu(doc.menu, 0)!;
  a.labels = { de: 'Ä <"&> ü' };
  addMenuItem(a, { index: 0x2000, sub: null });
  const xml = writeXdd(doc, new Date());
  expect(parseXdd(xml).menu).toEqual(doc.menu);
});
