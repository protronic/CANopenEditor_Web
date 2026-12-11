/*
    CANopen Editor Web
    Copyright (C) 2026

    This program is free software: you can redistribute it and/or modify
    it under the terms of the GNU General Public License as published by
    the Free Software Foundation, either version 3 of the License, or
    (at your option) any later version.
*/

/**
 * Display texts (meta texts) of object dictionary entries, see docs/meta-texts.md in CANopenEditor:
 * meta addresses, meta projects (copies of an object dictionary holding the texts), sync and checks.
 */

import { DeviceDocument, OdEntry, TextInfo, emptyTextInfo, hex2, hex4, sortDocument } from '../model/device';

/** Text kinds edited as text, in display order. Value texts ("value.<n>") are handled separately. */
export const TEXT_KINDS = ['label', 'tooltip', 'description', 'unit'] as const;
export type TextKind = (typeof TEXT_KINDS)[number];

export const TEXT_KIND_LABELS: Record<TextKind, string> = {
  label: 'Label',
  tooltip: 'Tooltip',
  description: 'Description',
  unit: 'Unit',
};

/** Default maximum lengths in characters (0: unlimited). */
export const DEFAULT_MAX_LENGTH: Record<string, number> = {
  label: 32,
  tooltip: 128,
  description: 0,
  unit: 8,
  value: 16,
};

export const VALUE_PREFIX = 'value.';

/**
 * Entry of CO_textExport: none of the entry's texts are exported into firmware (meta.c).
 * On an ARRAY/RECORD object this includes its sub entries. Independent of the GUI visibility (CO_hidden).
 */
export const EXPORT_NONE = 'none';

/** Address of a meta entry: VAR (sub 0), the ARRAY/RECORD object itself (sub null) or a sub entry. */
export interface MetaAddress {
  index: number;
  sub: number | null;
}

export function textKey(kind: string, language: string): string {
  return `${kind}:${language}`;
}

export function splitTextKey(key: string): { kind: string; language: string } | null {
  const pos = key.lastIndexOf(':');
  if (pos <= 0 || pos === key.length - 1) {
    return null;
  }
  return { kind: key.slice(0, pos), language: key.slice(pos + 1) };
}

export function parseMetaAddress(text: string): MetaAddress | null {
  const match = /^\s*(?:0x)?([0-9a-f]{1,4})\s*(?::\s*(?:0x)?([0-9a-f]{1,2}))?\s*$/i.exec(text ?? '');
  if (!match) {
    return null;
  }
  return {
    index: Number.parseInt(match[1], 16),
    sub: match[2] != null ? Number.parseInt(match[2], 16) : null,
  };
}

export function formatMetaAddress(address: MetaAddress): string {
  return address.sub == null ? `0x${hex4(address.index)}` : `0x${hex4(address.index)}:${hex2(address.sub)}`;
}

export function sameAddress(a: MetaAddress | null, b: MetaAddress | null): boolean {
  return !!a && !!b && a.index === b.index && a.sub === b.sub;
}

export function isComplex(object: OdEntry): boolean {
  return (object.objectType === 'ARRAY' || object.objectType === 'RECORD') && object.subObjects.length > 0;
}

/** Own address of an object (VAR: sub 0, ARRAY/RECORD: the object itself) or of a sub entry. */
export function ownAddress(object: OdEntry, sub: OdEntry | null): MetaAddress {
  if (sub) {
    return { index: object.index, sub: sub.subIndex };
  }
  return { index: object.index, sub: isComplex(object) ? null : 0 };
}

/** Entry of a document at an address; a reference to a VAR without sub-index means the VAR. */
export function entryAt(document: DeviceDocument, address: MetaAddress): OdEntry | null {
  const object = document.objects.find((entry) => entry.index === address.index);
  if (!object) {
    return null;
  }
  if (!isComplex(object)) {
    return address.sub == null || address.sub === 0 ? object : null;
  }
  if (address.sub == null) {
    return object;
  }
  return object.subObjects.find((sub) => sub.subIndex === address.sub) ?? null;
}

/**
 * Meta address of an object dictionary entry, following CO_metaRef:
 * a sub entry's own reference, else the object's reference with the own sub-index, else the own address.
 */
export function resolveMetaAddress(object: OdEntry, sub: OdEntry | null): MetaAddress {
  const own = ownAddress(object, sub);
  const objectRef = object.metaRef ? parseMetaAddress(object.metaRef) : null;
  if (sub) {
    const subRef = sub.metaRef ? parseMetaAddress(sub.metaRef) : null;
    if (subRef) {
      return subRef.sub == null ? { index: subRef.index, sub: sub.subIndex } : subRef;
    }
    if (objectRef) {
      return { index: objectRef.index, sub: sub.subIndex };
    }
    return own;
  }
  if (objectRef) {
    return objectRef.sub != null ? objectRef : { index: objectRef.index, sub: own.sub };
  }
  return own;
}

/** All meta entries of a document: VARs, ARRAY/RECORD objects and their sub entries, in address order. */
export function metaEntries(document: DeviceDocument): { address: MetaAddress; object: OdEntry; sub: OdEntry | null }[] {
  const result: { address: MetaAddress; object: OdEntry; sub: OdEntry | null }[] = [];
  for (const object of [...document.objects].sort((a, b) => a.index - b.index)) {
    result.push({ address: ownAddress(object, null), object, sub: null });
    if (isComplex(object)) {
      for (const sub of [...object.subObjects].sort((a, b) => a.subIndex - b.subIndex)) {
        result.push({ address: ownAddress(object, sub), object, sub });
      }
    }
  }
  return result;
}

/** Object dictionary entries whose texts come from the given meta address of the meta project. */
export function usedBy(od: DeviceDocument, meta: DeviceDocument, address: MetaAddress): { object: OdEntry; sub: OdEntry | null }[] {
  const result: { object: OdEntry; sub: OdEntry | null }[] = [];
  for (const { object, sub } of metaEntries(od)) {
    if (!object.disabled && sameAddress(metaAddressIn(meta, object, sub), address)) {
      result.push({ object, sub });
    }
  }
  return result;
}

/** A reference without sub-index to a VAR means sub 0. */
function normalize(document: DeviceDocument, address: MetaAddress): MetaAddress {
  if (address.sub == null) {
    const object = document.objects.find((entry) => entry.index === address.index);
    if (object && !isComplex(object)) {
      return { index: address.index, sub: 0 };
    }
  }
  return address;
}

/** Meta address in the meta project for an object dictionary entry (normalized against the meta project). */
export function metaAddressIn(meta: DeviceDocument, object: OdEntry, sub: OdEntry | null): MetaAddress {
  return normalize(meta, resolveMetaAddress(object, sub));
}

// ---------------------------------------------------------------------------------------------
// texts

export function getText(entry: OdEntry, kind: string, language: string): string {
  return entry.texts[textKey(kind, language)] ?? '';
}

export function setText(entry: OdEntry, kind: string, language: string, value: string): void {
  const key = textKey(kind, language);
  if (value) {
    entry.texts[key] = value;
  } else {
    delete entry.texts[key];
  }
}

/** Text in the language, else in the fallback language. */
export function displayText(entry: OdEntry | null, kind: string, language: string, fallback: string): string {
  if (!entry) {
    return '';
  }
  return getText(entry, kind, language) || getText(entry, kind, fallback);
}

/** True if the entry itself is marked as not exported into firmware (meta.c). */
export function isExportOff(entry: OdEntry): boolean {
  return entry.textExport.includes(EXPORT_NONE);
}

/** Marks an entry as exported into firmware or not; its texts and exported text kinds are kept. */
export function setExportOff(entry: OdEntry, off: boolean): void {
  const kinds = entry.textExport.filter((kind) => kind !== EXPORT_NONE);
  entry.textExport = off ? [...kinds, EXPORT_NONE] : kinds;
}

/** Hides an entry in the GUI lists or shows it again; independent of the firmware export. */
export function setHidden(entry: OdEntry, hidden: boolean): void {
  entry.hidden = hidden;
}

/**
 * True if a meta entry is hidden in the GUI lists: it or its object is marked hidden, or the object is disabled.
 */
export function isHidden(object: OdEntry, sub: OdEntry | null): boolean {
  return object.disabled || object.hidden || (sub != null && sub.hidden);
}

/** True if the meta project has an entry at the address and it is hidden in the GUI. */
export function isHiddenAt(meta: DeviceDocument, address: MetaAddress): boolean {
  const object = meta.objects.find((entry) => entry.index === address.index);
  if (!object) {
    return false;
  }
  const sub = isComplex(object) && address.sub != null ? object.subObjects.find((entry) => entry.subIndex === address.sub) ?? null : null;
  return isHidden(object, sub);
}

export function hasTexts(entry: OdEntry): boolean {
  return Object.keys(entry.texts).length > 0 || !!entry.multiplier;
}

/** Number of characters as seen by the user (code points). */
export function textLength(text: string): number {
  return Array.from(text).length;
}

export function maxLength(info: TextInfo, kind: string): number {
  const key = kind.startsWith(VALUE_PREFIX) ? 'value' : kind;
  return info.maxLength[key] ?? DEFAULT_MAX_LENGTH[key] ?? 0;
}

/** Languages of a document: configured, else the ones used in texts (fallback first). */
export function languagesOf(document: DeviceDocument): string[] {
  if (document.textInfo.languages.length) {
    return [...document.textInfo.languages];
  }
  const found = new Set<string>();
  for (const { object, sub } of metaEntries(document)) {
    for (const key of Object.keys((sub ?? object).texts)) {
      const parts = splitTextKey(key);
      if (parts) {
        found.add(parts.language);
      }
    }
  }
  const list = [...found].sort();
  const fallback = document.textInfo.fallbackLanguage;
  return fallback ? [fallback, ...list.filter((language) => language !== fallback)] : list;
}

export function fallbackOf(document: DeviceDocument): string {
  const languages = languagesOf(document);
  return languages.includes(document.textInfo.fallbackLanguage) ? document.textInfo.fallbackLanguage : (languages[0] ?? '');
}

/** Value texts of an entry, sorted by value: value -> language -> text. */
export function valueTexts(entry: OdEntry): { value: number; texts: Record<string, string> }[] {
  const byValue = new Map<number, Record<string, string>>();
  for (const [key, text] of Object.entries(entry.texts)) {
    const parts = splitTextKey(key);
    if (!parts || !parts.kind.startsWith(VALUE_PREFIX)) {
      continue;
    }
    const value = parseValue(parts.kind.slice(VALUE_PREFIX.length));
    if (value == null) {
      continue;
    }
    const texts = byValue.get(value) ?? {};
    texts[parts.language] = text;
    byValue.set(value, texts);
  }
  return [...byValue.entries()].sort((a, b) => a[0] - b[0]).map(([value, texts]) => ({ value, texts }));
}

export function parseValue(text: string): number | null {
  const trimmed = (text ?? '').trim();
  const negative = trimmed.startsWith('-');
  const body = negative ? trimmed.slice(1) : trimmed;
  let value: number;
  if (/^0x[0-9a-f]+$/i.test(body)) {
    value = Number.parseInt(body.slice(2), 16);
  } else if (/^\d+$/.test(body)) {
    value = Number.parseInt(body, 10);
  } else {
    return null;
  }
  value = negative ? -value : value;
  return value >= -2147483648 && value <= 2147483647 ? value : null;
}

/** Replaces all value texts of an entry. */
export function setValueTexts(entry: OdEntry, rows: { value: number; texts: Record<string, string> }[]): void {
  for (const key of Object.keys(entry.texts)) {
    if (splitTextKey(key)?.kind.startsWith(VALUE_PREFIX)) {
      delete entry.texts[key];
    }
  }
  for (const row of rows) {
    for (const [language, text] of Object.entries(row.texts)) {
      if (text) {
        entry.texts[textKey(`${VALUE_PREFIX}${row.value}`, language)] = text;
      }
    }
  }
}

export function isValidMultiplier(text: string): boolean {
  return text === '' || /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(text.trim());
}

/** Number of a stored value text; null if it is empty or not a number. */
export function numberOf(text: string | null | undefined): number | null {
  if (!text || text.trim() === '') {
    return null;
  }
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

// ---------------------------------------------------------------------------------------------
// access levels

/**
 * Access levels of a display or web page: the level a user needs to see an entry (CO_accessRead) or to change
 * its value (CO_accessWrite). 0: everyone, 2: highest; a user with level n may do what the levels up to n allow.
 */
export const ACCESS_LEVELS = [0, 1, 2] as const;

export type AccessKind = 'read' | 'write';

function accessText(entry: OdEntry, kind: AccessKind): string {
  return kind === 'read' ? entry.accessRead : entry.accessWrite;
}

/** True if the text is a level or empty (not set). */
export function isValidAccessLevel(text: string): boolean {
  return text === '' || /^\s*[0-2]\s*$/.test(text);
}

/** Level set at the entry itself; null if none is set or the value is not a level. */
export function ownAccessLevel(entry: OdEntry, kind: AccessKind): number | null {
  const text = accessText(entry, kind);
  return text !== '' && isValidAccessLevel(text) ? Number(text) : null;
}

/** Level set for an entry: its own, else for a sub entry the one of its object; null if neither sets one. */
export function storedAccessLevel(object: OdEntry, sub: OdEntry | null, kind: AccessKind): number | null {
  return (sub ? ownAccessLevel(sub, kind) : null) ?? ownAccessLevel(object, kind);
}

/**
 * Effective level of an object (sub null) or of one of its sub entries: the own value, else for a sub entry the
 * value of its object, else 0. The write level is at least the read level: what cannot be seen cannot be changed.
 */
export function accessLevel(object: OdEntry, sub: OdEntry | null, kind: AccessKind): number {
  const read = storedAccessLevel(object, sub, 'read') ?? 0;
  return kind === 'read' ? read : Math.max(read, storedAccessLevel(object, sub, 'write') ?? 0);
}

/** Sets the level of an entry: "0", "1", "2", or "" for not set. */
export function setAccessLevel(entry: OdEntry, kind: AccessKind, value: string): void {
  if (kind === 'read') {
    entry.accessRead = value;
  } else {
    entry.accessWrite = value;
  }
}

/** True if the value of the entry can be written by SDO, so a write level has an effect. */
export function hasWriteAccess(entry: OdEntry): boolean {
  return entry.access === 'write' || entry.access === 'readWrite' || entry.access === 'readWriteInput'
    || entry.access === 'readWriteOutput' || entry.access === 'unknown';
}

// ---------------------------------------------------------------------------------------------
// suggestions for the meta address

export interface MetaSuggestion {
  /** Value for CO_metaRef, e.g. "0x1400" or "0x1400:01". */
  ref: string;
  address: MetaAddress;
  /** Name of the meta entry (as in the object dictionary). */
  name: string;
  /** Label in the fallback language, if any. */
  label: string;
  /** Similarity of the names alone, 0..1; 1 for the same name (numbers and case ignored). */
  similarity: number;
  /** Rank, 0..1: the similarity plus what else fits (data type, sub-index, numbers, existing texts). */
  score: number;
}

/** Lower case words without numbers: "RPDO communication parameter 2" -> "rpdo communication parameter". */
export function normalizeName(text: string): string {
  return (text ?? '')
    .toLowerCase()
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\b\d+\b/g, ' ')
    .replace(/([a-z])\d+\b/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function numbersOf(text: string): string {
  return ((text ?? '').match(/\d+/g) ?? []).join(' ');
}

/** Similarity of two names: 1 for the same words (numbers ignored), else the mean of the Dice coefficients of letter pairs and of words. */
export function nameSimilarity(a: string, b: string): number {
  const x = normalizeName(a);
  const y = normalizeName(b);
  if (!x || !y) {
    return 0;
  }
  if (x === y) {
    return 1;
  }
  const pairs = (text: string) => {
    const result = new Map<string, number>();
    for (const word of text.split(' ')) {
      const padded = ` ${word} `;
      for (let i = 0; i < padded.length - 1; i++) {
        const pair = padded.slice(i, i + 2);
        result.set(pair, (result.get(pair) ?? 0) + 1);
      }
    }
    return result;
  };
  const px = pairs(x);
  const py = pairs(y);
  let common = 0;
  let total = 0;
  for (const [pair, count] of px) {
    common += Math.min(count, py.get(pair) ?? 0);
    total += count;
  }
  for (const count of py.values()) {
    total += count;
  }
  const letters = total ? (2 * common) / total : 0;
  // whole words count as much as letter pairs, so "digital inputs" is not almost "digital outputs"
  const wx = x.split(' ');
  const wy = new Set(y.split(' '));
  const words = (2 * wx.filter((word) => wy.has(word)).length) / (wx.length + wy.size);
  return (letters + words) / 2;
}

/**
 * Meta entries whose name or labels are similar to an object dictionary entry, as candidates for its meta address.
 * For the object itself of an ARRAY/RECORD other objects are offered (their sub entries then use the same sub-index),
 * for sub entries and VARs other sub entries and VARs. Entries of the same object and the own address are left out.
 */
export function suggestMetaAddresses(meta: DeviceDocument, object: OdEntry, sub: OdEntry | null, limit = 5): MetaSuggestion[] {
  const entry = sub ?? object;
  const wantObject = !sub && isComplex(object);
  const fallback = fallbackOf(meta);
  const result: MetaSuggestion[] = [];
  for (const candidate of metaEntries(meta)) {
    if (candidate.object.index === object.index) {
      continue;
    }
    const target = candidate.sub ?? candidate.object;
    const isObject = candidate.sub == null && isComplex(candidate.object);
    if (isObject !== wantObject || isHidden(candidate.object, candidate.sub)) {
      continue;
    }
    const labels = Object.entries(target.texts)
      .filter(([key]) => splitTextKey(key)?.kind === 'label')
      .map(([, text]) => text);
    const similarity = Math.max(nameSimilarity(entry.name, target.name), ...labels.map((label) => nameSimilarity(entry.name, label) * 0.95));
    if (similarity < 0.5) {
      continue;
    }
    let score = similarity;
    if (wantObject) {
      if (candidate.object.subObjects.length === object.subObjects.length) {
        score += 0.05;
      }
    } else {
      if (target.dataType === entry.dataType) {
        score += 0.05;
      }
      if (sub && candidate.sub && candidate.sub.subIndex === sub.subIndex) {
        score += 0.05;
      }
      if (numbersOf(entry.name) && numbersOf(entry.name) === numbersOf(target.name)) {
        score += 0.03;
      }
    }
    if (hasTexts(target)) {
      score += 0.1;
    }
    // a reference to a VAR is written without sub-index, a sub entry with it
    const address = candidate.address;
    const ref = address.sub === 0 && !isComplex(candidate.object) ? formatMetaAddress({ index: address.index, sub: null }) : formatMetaAddress(address);
    result.push({ ref, address, name: target.name, label: getText(target, 'label', fallback), similarity, score: Math.min(1, score) });
  }
  return result
    .sort((a, b) => b.score - a.score || a.address.index - b.address.index || (a.address.sub ?? -1) - (b.address.sub ?? -1))
    .slice(0, limit);
}

// ---------------------------------------------------------------------------------------------
// meta project

export interface CreateMetaOptions {
  /** Objects from this index on are copied (e.g. 0x2000); 0 copies all. */
  fromIndex: number;
  languages: string[];
  fallbackLanguage: string;
  /** Language of the names and descriptions in the object dictionary; they prefill label and description. */
  sourceLanguage: string;
  /** File name of the object dictionary, stored as CO_metaSource. */
  sourceFileName: string;
  /** Maximum label length in characters (0: unlimited); default DEFAULT_MAX_LENGTH. */
  maxLabelLength?: number;
}

/** File name of the user interface (meta project) of an object dictionary: "device.xdd" -> "device.xui". */
export function metaFileName(odFileName: string): string {
  const base = odFileName.replace(/^.*[\\/]/, '').replace(/\.(xdd|xml|xdc|xpd|xui)$/i, '') || 'device';
  return `${base}.xui`;
}

/**
 * Copies the object dictionary into a new meta project; names and descriptions prefill the texts.
 * Sub-index 0 of ARRAYs and RECORDs starts as not shown on the display.
 */
export function createMetaProject(od: DeviceDocument, options: CreateMetaOptions): DeviceDocument {
  const meta = structuredClone(od);
  meta.objects = meta.objects.filter((object) => object.index >= options.fromIndex);
  meta.fileName = metaFileName(options.sourceFileName || od.fileName);
  meta.fileCreationDate = '';
  meta.fileCreationTime = '';
  meta.description = `User interface (display texts) for ${od.productName || options.sourceFileName}`;
  meta.textInfo = {
    ...emptyTextInfo(),
    languages: [...options.languages],
    fallbackLanguage: options.fallbackLanguage,
    maxLength: { label: options.maxLabelLength ?? DEFAULT_MAX_LENGTH['label'], tooltip: DEFAULT_MAX_LENGTH['tooltip'], unit: DEFAULT_MAX_LENGTH['unit'], value: DEFAULT_MAX_LENGTH['value'] },
    metaProject: true,
    metaSource: (options.sourceFileName || od.fileName).replace(/^.*[\\/]/, ''),
  };
  for (const { object, sub } of metaEntries(meta)) {
    if (sub?.subIndex === 0) {
      sub.metaRef = '';
      setHidden(sub, true); // "Highest sub-index supported" is hidden in the GUI lists
      continue;
    }
    prefill(sub ?? object, options.sourceLanguage);
  }
  sortDocument(meta);
  return meta;
}

function prefill(entry: OdEntry, language: string): void {
  entry.metaRef = '';
  if (!language) {
    return;
  }
  if (entry.name && !getText(entry, 'label', language)) {
    setText(entry, 'label', language, entry.name);
  }
  if (entry.description && !getText(entry, 'description', language)) {
    setText(entry, 'description', language, entry.description);
  }
}

export interface SyncResult {
  added: MetaAddress[];
  updated: MetaAddress[];
  /** Meta entries without object dictionary entry; they are kept. */
  orphaned: MetaAddress[];
}

/**
 * Brings the meta project in line with the object dictionary: missing objects and sub entries are added
 * (with prefilled label; sub-index 0 as not shown on the display), names, types and structure data are
 * updated, texts are kept (sub-index 0 starts hidden). Objects below fromIndex are only updated, not added.
 */
export function syncWithOd(meta: DeviceDocument, od: DeviceDocument, fromIndex: number, sourceLanguage: string): SyncResult {
  const result: SyncResult = { added: [], updated: [], orphaned: [] };
  for (const odObject of od.objects) {
    let metaObject = meta.objects.find((object) => object.index === odObject.index);
    if (!metaObject) {
      if (odObject.index < fromIndex) {
        continue;
      }
      metaObject = structuredClone(odObject);
      for (const { object, sub } of metaEntries({ ...meta, objects: [metaObject] })) {
        (sub ?? object).texts = {};
        (sub ?? object).textExport = [];
        (sub ?? object).multiplier = '';
        (sub ?? object).accessRead = '';
        (sub ?? object).accessWrite = '';
        if (sub?.subIndex === 0) {
          setHidden(sub, true);
        } else {
          prefill(sub ?? object, sourceLanguage);
        }
        result.added.push(ownAddress(object, sub));
      }
      meta.objects.push(metaObject);
      continue;
    }
    if (updateStructure(metaObject, odObject)) {
      result.updated.push(ownAddress(metaObject, null));
    }
    for (const odSub of odObject.subObjects) {
      const metaSub = metaObject.subObjects.find((sub) => sub.subIndex === odSub.subIndex);
      if (!metaSub) {
        const copy = structuredClone(odSub);
        copy.texts = {};
        copy.textExport = [];
        copy.multiplier = '';
        copy.accessRead = '';
        copy.accessWrite = '';
        if (copy.subIndex === 0) {
          setHidden(copy, true);
        } else {
          prefill(copy, sourceLanguage);
        }
        metaObject.subObjects.push(copy);
        result.added.push({ index: odObject.index, sub: odSub.subIndex });
      } else if (updateStructure(metaSub, odSub)) {
        result.updated.push({ index: odObject.index, sub: odSub.subIndex });
      }
    }
  }
  for (const { address } of metaEntries(meta)) {
    if (!entryAt(od, address)) {
      result.orphaned.push(address);
    }
  }
  sortDocument(meta);
  return result;
}

/** Copies name and structure data (not the texts) from the object dictionary; true if something changed. */
function updateStructure(target: OdEntry, source: OdEntry): boolean {
  let changed = false;
  for (const key of ['name', 'objectType', 'dataType', 'access', 'pdoMapping', 'lowLimit', 'highLimit', 'defaultValue', 'disabled'] as const) {
    if (target[key] !== source[key]) {
      (target as unknown as Record<string, unknown>)[key] = source[key];
      changed = true;
    }
  }
  return changed;
}

/** Removes a meta entry: a VAR or an ARRAY/RECORD object with its sub entries, or one sub entry. */
export function removeMetaEntry(meta: DeviceDocument, address: MetaAddress): boolean {
  const object = meta.objects.find((entry) => entry.index === address.index);
  if (!object) {
    return false;
  }
  if (address.sub == null || !isComplex(object)) {
    meta.objects = meta.objects.filter((entry) => entry !== object);
    return true;
  }
  const before = object.subObjects.length;
  object.subObjects = object.subObjects.filter((sub) => sub.subIndex !== address.sub);
  return object.subObjects.length !== before;
}

// ---------------------------------------------------------------------------------------------
// checks

export type MetaIssueKind = 'missing-translation' | 'too-long' | 'dangling-ref' | 'unused' | 'orphaned' | 'invalid';

export interface MetaIssue {
  kind: MetaIssueKind;
  address: MetaAddress;
  message: string;
}

/** Checks the texts of a meta project; with the object dictionary also the meta addresses. */
export function checkMeta(meta: DeviceDocument, od: DeviceDocument | null): MetaIssue[] {
  const issues: MetaIssue[] = [];
  const languages = languagesOf(meta);
  for (const { address, object, sub } of metaEntries(meta)) {
    if (isHidden(object, sub)) {
      continue; // hidden in the GUI: need no checks
    }
    const entry = sub ?? object;
    const where = formatMetaAddress(address);
    const kinds = new Set<string>();
    for (const [key, text] of Object.entries(entry.texts)) {
      const parts = splitTextKey(key);
      if (!parts) {
        continue;
      }
      kinds.add(parts.kind);
      const max = maxLength(meta.textInfo, parts.kind);
      if (max > 0 && textLength(text) > max) {
        issues.push({ kind: 'too-long', address, message: `${where} ${parts.kind} (${parts.language}): ${textLength(text)} characters, maximum ${max}` });
      }
    }
    for (const kind of kinds) {
      const missing = languages.filter((language) => !getText(entry, kind, language));
      if (missing.length && kind !== 'unit') {
        issues.push({ kind: 'missing-translation', address, message: `${where} ${kind}: missing ${missing.join(', ')}` });
      }
    }
    if (!isValidMultiplier(entry.multiplier)) {
      issues.push({ kind: 'invalid', address, message: `${where}: multiplier "${entry.multiplier}" is not a number` });
    }
    for (const kind of ['read', 'write'] as const) {
      const level = kind === 'read' ? entry.accessRead : entry.accessWrite;
      if (!isValidAccessLevel(level)) {
        issues.push({ kind: 'invalid', address, message: `${where}: ${kind} level "${level}" is not 0, 1 or 2` });
      }
    }
    // An explicit write level below the read level has no effect. A write level that is not set follows the
    // read level silently and is no finding.
    const ownWrite = ownAccessLevel(entry, 'write');
    const readLevel = accessLevel(object, sub, 'read');
    if (ownWrite != null && ownWrite < readLevel) {
      issues.push({ kind: 'invalid', address, message: `${where}: write level ${ownWrite} is below the read level ${readLevel}; the read level applies` });
    }
    const odObject = od?.objects.find((candidate) => candidate.index === address.index);
    if (od && hasTexts(entry) && !odObject?.disabled && usedBy(od, meta, address).length === 0) {
      const inOd = !!entryAt(od, address);
      issues.push({
        kind: inOd ? 'unused' : 'orphaned',
        address,
        message: inOd ? `${where}: not used, the object dictionary refers to other entries of the user interface`
          : `${where}: not in the object dictionary`,
      });
    }
  }
  if (od) {
    for (const { address, object, sub } of metaEntries(od)) {
      const ref = (sub ?? object).metaRef;
      if (!ref) {
        continue;
      }
      if (!parseMetaAddress(ref)) {
        issues.push({ kind: 'invalid', address, message: `${formatMetaAddress(address)}: invalid UI address "${ref}"` });
        continue;
      }
      const target = metaAddressIn(meta, object, sub);
      if (!entryAt(meta, target)) {
        issues.push({ kind: 'dangling-ref', address, message: `${formatMetaAddress(address)}: UI address ${formatMetaAddress(target)} does not exist` });
      } else if (!object.disabled && isHiddenAt(meta, target)) {
        issues.push({ kind: 'dangling-ref', address, message: `${formatMetaAddress(address)}: UI address ${formatMetaAddress(target)} is hidden in the GUI` });
      }
    }
  }
  return issues;
}
