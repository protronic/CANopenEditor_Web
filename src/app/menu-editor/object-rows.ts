/*
    CANopen Editor Web
    Copyright (C) 2026

    This program is free software: you can redistribute it and/or modify
    it under the terms of the GNU General Public License as published by
    the Free Software Foundation, either version 3 of the License, or
    (at your option) any later version.
*/

/**
 * The entries of a user interface as the object lists of the Menu Structure tab show them: one row per
 * entry with its address, the technical name and the text in the shown language, next to what the lists
 * mark — an entry that is not exported into the firmware, an address that has no entry (any more). The
 * list of a menu and the list of a multi object offer the same rows, so both are built here.
 */

import type { DeviceDocument } from '../model/device';
import { MetaAddress, displayText, entryAt, formatMetaAddress, isExportOff, isHidden, metaEntries } from '../xdd/meta';

/** An entry of the user interface as listed in a menu or offered for it. */
export interface ObjectRow {
  key: string;
  address: MetaAddress;
  addressText: string;
  /** Technical name of the entry (as in the object dictionary). */
  name: string;
  /** Label in the shown language. */
  text: string;
  exportOff: boolean;
  /** The address has no entry in the user interface (any more). */
  dangling: boolean;
  /** Lower case text the search looks into: address, name and all texts. */
  search: string;
}

/** Number of entries a search offers at once. */
export const MATCH_LIMIT = 100;

/** One entry of the user interface as a row of an object list. */
export function objectRow(document: DeviceDocument, address: MetaAddress, language: string, fallback: string): ObjectRow {
  const key = formatMetaAddress(address);
  const addressText = key.replace(/:00$/, '');
  const entry = entryAt(document, address);
  if (!entry) {
    return { key, address, addressText: formatMetaAddress(address), name: '', text: '', exportOff: false, dangling: true, search: '' };
  }
  const object = document.objects.find((candidate) => candidate.index === address.index);
  return {
    key,
    address,
    addressText,
    name: entry.name,
    text: displayText(entry, 'label', language, fallback),
    exportOff: isExportOff(entry) || (!!object && object !== entry && isExportOff(object)),
    dangling: false,
    search: [key, entry.name, ...Object.values(entry.texts)].join('\n').toLowerCase(),
  };
}

/** All entries of a user interface that the GUI shows, in address order. */
export function objectRows(document: DeviceDocument, language: string, fallback: string): ObjectRow[] {
  const rows: ObjectRow[] = [];
  for (const { address, object, sub } of metaEntries(document)) {
    if (!isHidden(object, sub)) {
      rows.push(objectRow(document, address, language, fallback));
    }
  }
  return rows;
}
