/*
    CANopen Editor Web
    Copyright (C) 2026

    This program is free software: you can redistribute it and/or modify
    it under the terms of the GNU General Public License as published by
    the Free Software Foundation, either version 3 of the License, or
    (at your option) any later version.
*/

import { Component, ElementRef, HostListener, computed, effect, inject, input, output, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DeviceDocument, OdEntry } from '../model/device';
import { DraggableDirective } from '../draggable.directive';
import { DialogService } from '../state/dialog.service';
import { MetaLinkService, OdSelection } from '../state/meta-link.service';
import { OpenDevice, ProjectStore } from '../state/project.store';
import {
  ACCESS_LEVELS,
  AccessKind,
  DEFAULT_MAX_LENGTH,
  MetaAddress,
  MetaIssue,
  TEXT_KINDS,
  TEXT_KIND_LABELS,
  TextKind,
  accessLevel,
  checkMeta,
  displayText,
  entryAt,
  fallbackOf,
  formatMetaAddress,
  getText,
  hasWriteAccess,
  isComplex,
  isExportOff,
  isHidden,
  isValidAccessLevel,
  isValidMultiplier,
  numberOf,
  languagesOf,
  maxLength,
  metaAddressIn,
  metaEntries,
  ownAccessLevel,
  parseMetaAddress,
  parseValue,
  removeMetaEntry,
  sameAddress,
  setAccessLevel,
  setExportOff,
  setHidden,
  setText,
  setValueTexts,
  syncWithOd,
  textLength,
  usedBy,
  valueTexts,
} from '../xdd/meta';

/** Choice of the "Read level" / "Write level" selects that stands for "not set" at a sub entry. */
const ACCESS_INHERIT = 'inherit';

interface AccessOption {
  value: string;
  label: string;
}

interface ListRow {
  key: string;
  address: MetaAddress;
  entry: OdEntry;
  isSub: boolean;
  /** ARRAY/RECORD object: its sub entries follow and can be folded away. */
  isHead: boolean;
  /** Hidden in the list (own mark or inherited from the object). */
  hidden: boolean;
  /** Hidden by its own mark, not only because its object is hidden. */
  hiddenOwn: boolean;
  /** True if the entry is left out of the firmware export (meta.c/meta.h). */
  exportOff: boolean;
  /** Effective access levels as "read/write", e.g. "0/1"; empty if both are 0. */
  access: string;
  addressText: string;
  name: string;
  text: string;
  issue: boolean;
  /** Head rows: number of listed sub entries and whether one of them has a finding. */
  subCount: number;
  subIssue: boolean;
}

interface ValueRow {
  value: string;
  texts: Record<string, string>;
}

/** Display texts (meta texts) of the object dictionary entries, see docs/meta-texts.md in CANopenEditor. */
@Component({
  selector: 'app-meta-editor',
  standalone: true,
  imports: [FormsModule, DraggableDirective],
  templateUrl: './meta-editor.components.html',
  styleUrl: './meta-editor.components.scss',
})
export class MetaEditorComponent {
  /** Device whose tab shows the editor: an object dictionary or a meta project. */
  readonly device = input.required<OpenDevice>();
  /** True while the tab is visible. */
  readonly active = input(false);
  /** Asks the app to show the object dictionary tab of a device. */
  readonly showOd = output<OpenDevice>();

  readonly kinds = TEXT_KINDS;
  readonly kindLabels = TEXT_KIND_LABELS;
  readonly lengthKinds = ['label', 'tooltip', 'unit', 'value'];
  readonly fromManufacturer = 0x2000;
  readonly isExportOff = isExportOff;

  private readonly store = inject(ProjectStore);
  private readonly link = inject(MetaLinkService);
  private readonly dialogs = inject(DialogService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly meta = computed(() => this.store.metaOf(this.device()));
  readonly od = computed(() => {
    const meta = this.meta();
    return meta ? this.store.odOf(meta) : this.device();
  });
  /** Changes whenever the meta project or the object dictionary changes. */
  private readonly revision = computed(() => `${this.meta()?.revision ?? 0}/${this.od()?.revision ?? 0}`);

  readonly languages = computed(() => {
    this.revision();
    const meta = this.meta();
    const list = meta ? languagesOf(meta.document) : [];
    return list.length ? list : ['en'];
  });
  readonly fallback = computed(() => {
    this.revision();
    const meta = this.meta();
    return meta ? fallbackOf(meta.document) || this.languages()[0] : 'en';
  });
  readonly issues = computed<MetaIssue[]>(() => {
    this.revision();
    const meta = this.meta();
    const od = this.od();
    return meta ? checkMeta(meta.document, od && od !== meta ? od.document : null) : [];
  });

  view: 'entry' | 'table' = 'entry';
  language = '';
  filter = '';
  /** Also list the entries that are not shown on the display. */
  showHidden = false;
  /** Context menu of the entry list (right click): position and entry. */
  menu: { x: number; y: number; entry: OdEntry } | null = null;
  /** Indexes of the ARRAY/RECORD objects whose sub entries are folded away. */
  collapsed = new Set<number>();
  showIssues = false;
  selected: MetaAddress | null = null;
  extra = new Set<string>();
  tableKind: TextKind = 'label';
  onlyMissing = false;
  valueRows: ValueRow[] = [];

  createOpen = false;
  createFrom = 0x2000;
  createLanguages = 'de, en';
  createFallback = 'de';
  createSource = 'en';
  createLabelLength = DEFAULT_MAX_LENGTH['label'];

  settingsOpen = false;
  settingsLanguages = '';
  settingsFallback = '';
  settingsLengths: Record<string, number> = {};
  settingsSource = '';

  /** The user changed the selection in this editor since it was opened. */
  private userSelected = false;
  private wasActive = false;
  private seenMeta: DeviceDocument | null = null;
  private seenRequest = 0;

  constructor() {
    effect(() => {
      const active = this.active();
      const meta = this.meta();
      const request = this.link.metaRequest();
      untracked(() => {
        if (meta?.document !== this.seenMeta) {
          this.seenMeta = meta?.document ?? null;
          this.selected = null;
          this.extra.clear();
          this.collapsed = new Set<number>();
          this.language = this.fallback();
          if (active && this.wasActive) {
            this.followOd(); // e.g. a meta project was just created or opened
          }
        }
        if (!this.languages().includes(this.language)) {
          this.language = this.fallback();
        }
        if (active && !this.wasActive) {
          this.followOd();
        } else if (!active && this.wasActive) {
          this.leave();
        }
        this.wasActive = active;
        // e.g. "Edit" in the menu editor: show exactly this entry
        if (active && meta && request && request.nonce !== this.seenRequest && request.document === meta.document) {
          this.seenRequest = request.nonce;
          this.extra.clear();
          this.filter = '';
          this.selectAddress(request.address, true);
          setTimeout(() => this.host.nativeElement.querySelector('.meta-list tr.selected')?.scrollIntoView({ block: 'nearest' }));
        }
      });
    });
  }

  // -------------------------------------------------------------------------------- list

  private rowCache: { key: string; rows: ListRow[]; hidden: number } = { key: '', rows: [], hidden: 0 };

  /**
   * All entries that pass the filter text and the "Hidden" switch, in address order. An object is listed with
   * its matching sub entries even if it does not match itself; the selected entry stays listed while it is hidden.
   */
  private allRows(): ListRow[] {
    return this.listed().rows;
  }

  private listed(): { rows: ListRow[]; hidden: number } {
    const meta = this.meta();
    if (!meta) {
      return { rows: [], hidden: 0 };
    }
    const selectedKey = this.selected ? formatMetaAddress(this.selected) : '';
    const filter = this.filter.trim().toLowerCase();
    const key = [meta.id, this.revision(), filter, this.language, this.fallback(), this.showHidden, selectedKey].join('|');
    if (this.rowCache.key === key) {
      return this.rowCache;
    }
    const issueKeys = new Set(this.issues().map((issue) => formatMetaAddress(issue.address)));
    const rows: ListRow[] = [];
    let hiddenCount = 0;
    let head: ListRow | null = null;
    let headListed = false;
    for (const { address, object, sub } of metaEntries(meta.document)) {
      const entry = sub ?? object;
      const addressText = formatMetaAddress(address);
      const hidden = isHidden(object, sub);
      if (hidden) {
        hiddenCount++;
      }
      const row: ListRow = {
        key: addressText,
        address,
        entry,
        isSub: sub != null,
        isHead: sub == null && isComplex(object),
        hidden,
        hiddenOwn: entry.hidden || (!sub && object.disabled),
        exportOff: isExportOff(entry) || (sub != null && isExportOff(object)),
        access: this.accessText(object, sub),
        addressText: sub ? `:${addressText.slice(-2)}` : addressText.replace(/:00$/, ''),
        name: entry.name,
        text: displayText(entry, 'label', this.language, this.fallback()),
        issue: issueKeys.has(addressText),
        subCount: 0,
        subIssue: false,
      };
      if (!sub) {
        head = row;
        headListed = false;
      }
      if (hidden && !this.showHidden && addressText !== selectedKey) {
        continue;
      }
      if (sub && head) {
        head.subCount++;
        head.subIssue = head.subIssue || row.issue;
      }
      if (filter && !(row.addressText.toLowerCase().includes(filter) || row.key.toLowerCase().includes(filter)
        || row.name.toLowerCase().includes(filter) || Object.values(entry.texts).some((text) => text.toLowerCase().includes(filter)))) {
        continue;
      }
      if (sub && head && !headListed) {
        rows.push(head);
      }
      headListed = true;
      rows.push(row);
    }
    this.rowCache = { key, rows, hidden: hiddenCount };
    return this.rowCache;
  }

  /** Rows of the list: without the sub entries of collapsed objects. A filter text lists its matches anyway. */
  rows(): ListRow[] {
    const all = this.allRows();
    if (this.filtering() || !this.collapsed.size) {
      return all;
    }
    return all.filter((row) => !row.isSub || !this.collapsed.has(row.address.index));
  }

  tableRows(): ListRow[] {
    const languages = this.languages();
    return this.allRows().filter((row) => !this.onlyMissing
      || (languages.some((l) => getText(row.entry, this.tableKind, l)) && languages.some((l) => !getText(row.entry, this.tableKind, l))));
  }

  /** Number of entries that are not shown on the display. */
  hiddenCount(): number {
    return this.listed().hidden;
  }

  filtering(): boolean {
    return this.filter.trim() !== '';
  }

  // -------------------------------------------------------------------------------- folding

  isCollapsed(row: ListRow): boolean {
    return !this.filtering() && this.collapsed.has(row.address.index);
  }

  canCollapse(): boolean {
    return this.allRows().some((row) => row.isHead && !this.collapsed.has(row.address.index));
  }

  toggle(event: Event, row: ListRow): void {
    event.stopPropagation();
    if (this.collapsed.delete(row.address.index)) {
      return;
    }
    this.collapsed.add(row.address.index);
    this.selectHeadOfFolded();
  }

  collapseAll(): void {
    this.collapsed = new Set(this.allRows().filter((row) => row.isHead).map((row) => row.address.index));
    this.selectHeadOfFolded();
  }

  expandAll(): void {
    this.collapsed = new Set<number>();
  }

  /** A selected sub entry that was just folded away hands the selection to its object. */
  private selectHeadOfFolded(): void {
    const selected = this.selected;
    if (selected && this.collapsed.has(selected.index) && this.allRows().some((row) => row.isSub && sameAddress(row.address, selected))) {
      this.extra.clear();
      this.selected = { index: selected.index, sub: null };
      this.loadValueRows();
    }
  }

  isSelected(address: MetaAddress): boolean {
    return sameAddress(this.selected, address);
  }

  clickRow(event: MouseEvent, row: ListRow): void {
    if ((event.ctrlKey || event.metaKey) && this.selected) {
      if (!this.extra.delete(row.key) && !this.isSelected(row.address)) {
        this.extra.add(row.key);
      }
      return;
    }
    if (event.shiftKey && this.selected) {
      const rows = this.rows();
      const from = rows.findIndex((r) => this.isSelected(r.address));
      const to = rows.indexOf(row);
      if (from >= 0 && to >= 0) {
        this.extra = new Set(rows.slice(Math.min(from, to), Math.max(from, to) + 1).map((r) => r.key).filter((key) => key !== rows[from].key));
        return;
      }
    }
    this.extra.clear();
    this.selectAddress(row.address, true);
  }

  selectAddress(address: MetaAddress, byUser: boolean): void {
    if (address.sub != null) {
      this.collapsed.delete(address.index); // a selected sub entry is always listed
    }
    this.selected = address;
    this.userSelected = this.userSelected || byUser;
    this.loadValueRows();
    if (byUser) {
      this.view = 'entry';
    }
  }

  entry(): OdEntry | null {
    this.revision();
    const meta = this.meta();
    return meta && this.selected ? entryAt(meta.document, this.selected) : null;
  }

  addressText(): string {
    return this.selected ? formatMetaAddress(this.selected) : '';
  }

  // -------------------------------------------------------------------------------- texts

  text(entry: OdEntry, kind: string, language: string): string {
    return getText(entry, kind, language);
  }

  setEntryText(entry: OdEntry, kind: string, language: string, value: string): void {
    setText(entry, kind, language, value);
    this.touch();
  }

  maxOf(kind: string): number {
    const meta = this.meta();
    return meta ? maxLength(meta.document.textInfo, kind) : DEFAULT_MAX_LENGTH[kind] ?? 0;
  }

  length(entry: OdEntry, kind: string, language: string): number {
    return textLength(getText(entry, kind, language));
  }

  tooLong(entry: OdEntry, kind: string, language: string): boolean {
    const max = this.maxOf(kind);
    return max > 0 && this.length(entry, kind, language) > max;
  }

  /** Whether the selected entry is shown on the display, and if not, why. */
  visibility(): { hidden: boolean; inherited: boolean; hint: string; note: string } {
    this.revision();
    const meta = this.meta();
    const selected = this.selected;
    const object = meta && selected ? meta.document.objects.find((entry) => entry.index === selected.index) : undefined;
    const shownHint = 'Exported to the firmware (meta.c). Untick to leave the entry out of the export; it stays in the list.';
    if (!object || !selected) {
      return { hidden: false, inherited: false, hint: shownHint, note: '' };
    }
    const sub = isComplex(object) && selected.sub != null ? object.subObjects.find((entry) => entry.subIndex === selected.sub) ?? null : null;
    const where = formatMetaAddress({ index: object.index, sub: null }).replace(/:00$/, '');
    if (object.disabled) {
      const note = `Object ${where} is disabled: it is not part of the firmware and its texts are not exported.`;
      return { hidden: true, inherited: true, hint: note, note };
    }
    if (sub && isExportOff(object)) {
      const note = `Object ${where} is not exported to the firmware, so its sub entries are not either. Tick "Export to firmware (meta.c)" at the object to change that.`;
      return { hidden: true, inherited: true, hint: note, note };
    }
    if (isHidden(object, sub)) {
      return {
        hidden: true,
        inherited: false,
        hint: 'Hidden in the list. Show it again with right-click → Show in the object dictionary.',
        note: !sub && isComplex(object)
          ? 'This object and its sub entries are hidden in the list.'
          : 'This entry is hidden in the list.',
      };
    }
    return { hidden: false, inherited: false, hint: shownHint, note: '' };
  }

  /** Includes the selected entry (and the entries selected with it) in the firmware export, or leaves them out. */
  setFirmwareExport(on: boolean): void {
    const entry = this.entry();
    if (!entry) {
      return;
    }
    const targets = [entry, ...this.allRows().filter((row) => this.extra.has(row.key)).map((row) => row.entry)];
    targets.forEach((target) => setExportOff(target, !on));
    this.touch();
  }

  // -------------------------------------------------------------------------------- access levels

  /** Effective levels of an entry as "read/write" for the list; empty if everyone may read and write. */
  private accessText(object: OdEntry, sub: OdEntry | null): string {
    const read = accessLevel(object, sub, 'read');
    const write = accessLevel(object, sub, 'write');
    return read === 0 && write === 0 ? '' : `${read}/${write}`;
  }

  /** The selected entry with its object; `sub` is set for a sub entry of an ARRAY/RECORD. */
  private selectedParts(): { object: OdEntry; sub: OdEntry | null } | null {
    const meta = this.meta();
    const selected = this.selected;
    const object = meta && selected ? meta.document.objects.find((entry) => entry.index === selected.index) : undefined;
    if (!object || !selected) {
      return null;
    }
    if (!isComplex(object) || selected.sub == null) {
      return { object, sub: null };
    }
    const sub = object.subObjects.find((entry) => entry.subIndex === selected.sub);
    return sub ? { object, sub } : null;
  }

  /** State of the "Read level" and "Write level" selects for the selected entry. */
  accessInfo(): {
    read: string; write: string; readOptions: AccessOption[]; writeOptions: AccessOption[];
    writable: boolean; writeHint: string; note: string;
  } {
    this.revision();
    const parts = this.selectedParts();
    const writeHint = 'Level a user needs to change the value on a display or web page. It is at least the read level.';
    if (!parts) {
      return { read: '0', write: '0', readOptions: [], writeOptions: [], writable: false, writeHint, note: '' };
    }
    const { object, sub } = parts;
    const entry = sub ?? object;
    const read = accessLevel(object, sub, 'read');
    const write = accessLevel(object, sub, 'write');
    const options = (kind: AccessKind): AccessOption[] => {
      const stored = kind === 'read' ? entry.accessRead : entry.accessWrite;
      const result: AccessOption[] = [];
      if (sub) {
        // the level the sub entry has if it sets none itself
        const fromObject = ownAccessLevel(object, kind) ?? 0;
        result.push({ value: ACCESS_INHERIT, label: `as object (${kind === 'read' ? fromObject : Math.max(read, fromObject)})` });
      }
      for (const level of ACCESS_LEVELS) {
        result.push({ value: String(level), label: level === 0 ? '0 – everyone' : String(level) });
      }
      if (!isValidAccessLevel(stored)) {
        result.push({ value: stored, label: `"${stored}" – invalid` });
      }
      return result;
    };
    const value = (kind: AccessKind): string => {
      const stored = kind === 'read' ? entry.accessRead : entry.accessWrite;
      if (!isValidAccessLevel(stored)) {
        return stored;
      }
      return stored === '' ? (sub ? ACCESS_INHERIT : '0') : String(Number(stored));
    };
    // an ARRAY/RECORD object sets the default for its sub entries, so its write level can always be set
    const writable = (!sub && isComplex(object)) || hasWriteAccess(entry);
    const writeLevel = value('write');
    return {
      read: value('read'),
      write: writeLevel,
      readOptions: options('read'),
      writeOptions: options('write'),
      writable,
      writeHint: writable ? writeHint : 'This entry cannot be written (see its access in the object dictionary), so a write level has no effect.',
      note: writable && isValidAccessLevel(writeLevel) && Number(writeLevel) < read && writeLevel !== ACCESS_INHERIT
        ? `Changing the value needs level ${write}: the write level is at least the read level.`
        : '',
    };
  }

  /**
   * Sets the read or write level of the selected entry and of the entries selected with it. `choice` is a level
   * ("0", "1", "2") or "as object". Level 0 is the default and stored as "not set", except at a sub entry of an
   * ARRAY/RECORD, where it overrides the level of the object.
   */
  setAccess(kind: AccessKind, choice: string): void {
    const parts = this.selectedParts();
    if (!parts || !(choice === ACCESS_INHERIT || ACCESS_LEVELS.some((level) => String(level) === choice))) {
      return;
    }
    const targets = [
      { entry: parts.sub ?? parts.object, isSub: parts.sub != null, isHead: !parts.sub && isComplex(parts.object) },
      ...this.allRows().filter((row) => this.extra.has(row.key)).map((row) => ({ entry: row.entry, isSub: row.isSub, isHead: row.isHead })),
    ];
    targets.forEach((target, position) => {
      // a write level has no effect on an entry that cannot be written: leave those of a multi-selection alone
      if (kind === 'write' && position > 0 && !target.isHead && !hasWriteAccess(target.entry)) {
        return;
      }
      setAccessLevel(target.entry, kind, choice === ACCESS_INHERIT || (choice === '0' && !target.isSub) ? '' : choice);
    });
    this.touch();
  }

  openRowMenu(event: MouseEvent, row: ListRow): void {
    event.preventDefault();
    event.stopPropagation();
    // like a left click: right click on an unselected entry moves the selection to it,
    // right click inside the selection keeps it
    if (!this.isSelected(row.address) && !this.extra.has(row.key)) {
      this.extra.clear();
      this.selectAddress(row.address, false);
    }
    this.menu = { x: event.clientX, y: event.clientY, entry: row.entry };
  }

  /** Entries of the context menu: the clicked entry, the first selected entry and the entries selected with it. */
  private menuTargets(): OdEntry[] {
    if (!this.menu) {
      return [];
    }
    const primary = this.entry();
    const extra = this.allRows().filter((row) => this.extra.has(row.key)).map((row) => row.entry);
    return [...new Set([...(primary ? [primary] : []), ...extra, this.menu.entry])];
  }

  canShow(): boolean {
    return this.menuTargets().some((entry) => entry.hidden);
  }

  canHide(): boolean {
    return this.menuTargets().some((entry) => !entry.hidden);
  }

  /** Shows or hides the clicked entry and the entries selected with it in the lists. */
  setRowHidden(hidden: boolean): void {
    const targets = this.menuTargets();
    this.menu = null;
    if (!targets.length) {
      return;
    }
    const primary = this.entry();
    const before = this.allRows(); // list before the change, including the entries about to leave
    const index = before.findIndex((row) => row.entry === primary);
    targets.forEach((entry) => setHidden(entry, hidden));
    if (hidden && !this.showHidden) {
      this.extra.clear();
      // the selected entry leaves the list: continue with the nearest visible entry
      if (primary && targets.includes(primary)) {
        this.selectNearest(before, index, targets);
      }
    }
    this.touch();
  }

  /** Shows or removes the hidden entries; a selected hidden entry hands over to the nearest visible one. */
  setShowHidden(show: boolean): void {
    const before = this.allRows();
    const index = before.findIndex((row) => this.isSelected(row.address));
    this.showHidden = show;
    if (!show) {
      this.extra.clear();
      if (before[index]?.hidden) {
        this.selectNearest(before, index, []);
      }
    }
  }

  /** Selects the visible row nearest to the given position, leaving out the entries that just left the list. */
  private selectNearest(rows: ListRow[], index: number, exclude: OdEntry[]): void {
    const start = Math.max(index, 0);
    let next: ListRow | undefined;
    for (let distance = 0; distance < rows.length && !next; distance++) {
      next = [rows[start + distance], rows[start - distance]]
        .find((row) => row && !row.hidden && !exclude.includes(row.entry));
    }
    if (next) {
      this.selectAddress(next.address, true);
    } else {
      this.selected = null;
    }
  }

  @HostListener('document:click')
  closeMenu(): void {
    this.menu = null;
  }

  setTooltipExport(entry: OdEntry, on: boolean): void {
    entry.textExport = on
      ? [...entry.textExport.filter((kind) => kind !== 'tooltip'), 'tooltip']
      : entry.textExport.filter((kind) => kind !== 'tooltip');
    this.touch();
  }

  setMultiplier(entry: OdEntry, value: string): void {
    entry.multiplier = value.trim();
    this.touch();
  }

  multiplierValid(entry: OdEntry): boolean {
    return isValidMultiplier(entry.multiplier);
  }

  /** What the multiplier does to the limits of the entry, or to a sample raw value. */
  valueHint(entry: OdEntry): string {
    if (!entry.multiplier || !this.multiplierValid(entry)) {
      return 'Displayed value = raw value × multiplier';
    }
    const unit = displayText(entry, 'unit', this.language, this.fallback());
    const suffix = unit ? ' ' + unit : '';
    const low = numberOf(entry.lowLimit);
    const high = numberOf(entry.highLimit);
    if (low != null && high != null) {
      return `Raw ${entry.lowLimit} … ${entry.highLimit} is shown as ${this.formatRaw(entry, low)} … ${this.formatRaw(entry, high)}${suffix}`;
    }
    return `Raw 100 is shown as ${this.formatRaw(entry, 100)}${suffix}`;
  }

  private formatRaw(entry: OdEntry, raw: number): string {
    const valid = !!entry.multiplier && this.multiplierValid(entry);
    const decimals = valid ? Math.min(9, (entry.multiplier.split(/e/i)[0].split('.')[1] ?? '').length) : 0;
    return (raw * (valid ? Number(entry.multiplier) : 1)).toFixed(decimals);
  }

  isMultiline(kind: string): boolean {
    return kind === 'tooltip' || kind === 'description';
  }

  /** Rows of a text area for browsers that do not size it by its content. */
  rowsFor(entry: OdEntry, kind: string, language: string): number {
    const text = getText(entry, kind, language);
    const lines = text.split('\n').reduce((sum, line) => sum + 1 + Math.floor(line.length / 48), 0);
    return Math.max(kind === 'description' ? 3 : 2, Math.min(12, lines));
  }

  /** A text that exists in another language but not in this one; units fall back by design. */
  isMissing(entry: OdEntry, kind: string, language: string): boolean {
    return kind !== 'unit' && !getText(entry, kind, language)
      && this.languages().some((other) => other !== language && !!getText(entry, kind, other));
  }

  placeholderFor(entry: OdEntry, kind: string, language: string): string {
    return language !== this.fallback() ? getText(entry, kind, this.fallback()) : '';
  }

  canCopyFallback(entry: OdEntry, kind: string, language: string): boolean {
    return kind !== 'unit' && language !== this.fallback() && !getText(entry, kind, language) && !!getText(entry, kind, this.fallback());
  }

  copyFallback(entry: OdEntry, kind: string, language: string): void {
    this.setEntryText(entry, kind, language, getText(entry, kind, this.fallback()));
  }

  /** Object type, data type, access and limits of the entry, as copied from the object dictionary. */
  structureInfo(entry: OdEntry): string {
    if (entry.subObjects.length && (entry.objectType === 'ARRAY' || entry.objectType === 'RECORD')) {
      return `${entry.objectType} · ${entry.subObjects.length} sub entries`;
    }
    const parts: string[] = [entry.dataType === 'UNKNOWN' ? entry.objectType : entry.dataType];
    const access: Record<string, string> = { const: 'const', read: 'ro', write: 'wo', readWrite: 'rw', readWriteInput: 'rw', readWriteOutput: 'rw' };
    if (access[entry.access]) {
      parts.push(access[entry.access]);
    }
    if (entry.lowLimit || entry.highLimit) {
      parts.push(`${entry.lowLimit || '…'} … ${entry.highLimit || '…'}`);
    }
    return parts.join(' · ');
  }

  /** The texts as a display would show them in the selected language, with fallback. */
  preview(entry: OdEntry): { label: string; labelOverflow: string; labelFromFallback: boolean; value: string; tooltip: string } {
    const language = this.language;
    const fallback = this.fallback();
    const own = getText(entry, 'label', language);
    const full = Array.from(own || getText(entry, 'label', fallback));
    const max = this.maxOf('label');
    const label = (max > 0 ? full.slice(0, max) : full).join('');
    const labelOverflow = max > 0 ? full.slice(max).join('') : '';
    const unit = displayText(entry, 'unit', language, fallback);
    let value = unit;
    const complex = entry.subObjects.length > 0 && (entry.objectType === 'ARRAY' || entry.objectType === 'RECORD');
    const first = valueTexts(entry)[0];
    if (first) {
      value = first.texts[language] || first.texts[fallback] || String(first.value);
    } else if (!complex && /^(INTEGER|UNSIGNED|REAL)/.test(entry.dataType)) {
      const sample = numberOf(entry.highLimit) ?? (numberOf(entry.defaultValue) || 100);
      value = this.formatRaw(entry, sample) + (unit ? ' ' + unit : '');
    }
    return { label, labelOverflow, labelFromFallback: !own && !!label, value, tooltip: displayText(entry, 'tooltip', language, fallback) };
  }

  // -------------------------------------------------------------------------------- stepping through the entries

  canStep(delta: number): boolean {
    const rows = this.rows();
    const at = rows.findIndex((row) => this.isSelected(row.address));
    return at >= 0 && at + delta >= 0 && at + delta < rows.length;
  }

  /** Selects the previous or next entry of the list; the focused field stays the same. */
  step(delta: number): void {
    const rows = this.rows();
    const at = rows.findIndex((row) => this.isSelected(row.address));
    const next = at >= 0 ? rows[at + delta] : undefined;
    if (!next) {
      return;
    }
    this.extra.clear();
    this.selectAddress(next.address, true);
    setTimeout(() => this.host.nativeElement.querySelector('.meta-list tr.selected')?.scrollIntoView({ block: 'nearest' }));
  }

  onDetailKey(event: KeyboardEvent): void {
    if (event.altKey && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault();
      this.step(event.key === 'ArrowDown' ? 1 : -1);
    }
  }

  // -------------------------------------------------------------------------------- value texts

  private loadValueRows(): void {
    const entry = this.entry();
    this.valueRows = entry ? valueTexts(entry).map((row) => ({ value: String(row.value), texts: { ...row.texts } })) : [];
  }

  private writeValueRows(entry: OdEntry): void {
    const rows = this.valueRows
      .map((row) => ({ value: parseValue(row.value), texts: row.texts }))
      .filter((row): row is { value: number; texts: Record<string, string> } => row.value != null);
    setValueTexts(entry, rows);
    this.touch();
  }

  validValue(i: number): boolean {
    const row = this.valueRows[i];
    const value = parseValue(row.value);
    return value != null && this.valueRows.filter((other) => parseValue(other.value) === value).length === 1;
  }

  rowTooLong(row: ValueRow, language: string): boolean {
    const max = this.maxOf('value.0');
    return max > 0 && textLength(row.texts[language] ?? '') > max;
  }

  setRowValue(entry: OdEntry, i: number, value: string): void {
    this.valueRows[i].value = value;
    this.writeValueRows(entry);
  }

  setRowText(entry: OdEntry, i: number, language: string, text: string): void {
    this.valueRows[i].texts = { ...this.valueRows[i].texts, [language]: text };
    this.writeValueRows(entry);
  }

  addRow(entry: OdEntry): void {
    const used = this.valueRows.map((row) => parseValue(row.value)).filter((value): value is number => value != null);
    const next = used.length ? Math.max(...used) + 1 : 0;
    this.valueRows = [...this.valueRows, { value: String(next), texts: {} }];
    this.writeValueRows(entry);
  }

  removeRow(entry: OdEntry, i: number): void {
    this.valueRows = this.valueRows.filter((_, index) => index !== i);
    this.writeValueRows(entry);
  }

  /** Distinct value text lists of the meta project, most used first. */
  private readonly allValueLists = computed(() => {
    this.revision();
    const meta = this.meta();
    const lists = new Map<string, { rows: { value: number; texts: Record<string, string> }[]; count: number }>();
    for (const { object, sub } of meta ? metaEntries(meta.document) : []) {
      const rows = valueTexts(sub ?? object);
      if (!rows.length) {
        continue;
      }
      const signature = valueSignature(rows);
      const known = lists.get(signature);
      if (known) {
        known.count += 1;
      } else {
        lists.set(signature, { rows, count: 1 });
      }
    }
    return [...lists.entries()].map(([signature, list]) => ({ signature, ...list })).sort((a, b) => b.count - a.count);
  });

  /** Value text lists of other entries that can be taken over, e.g. "Aus / Ein (8×)". */
  valueLists(): { label: string; rows: { value: number; texts: Record<string, string> }[] }[] {
    const entry = this.entry();
    const own = entry ? valueSignature(valueTexts(entry)) : '';
    const fallback = this.fallback();
    return this.allValueLists()
      .filter((list) => list.signature !== own)
      .map((list) => ({
        label: `${list.rows.map((row) => row.texts[this.language] || row.texts[fallback] || String(row.value)).join(' / ')} (${list.count}×)`,
        rows: list.rows,
      }));
  }

  async useValueList(entry: OdEntry, event: Event): Promise<void> {
    const select = event.target as HTMLSelectElement;
    const list = this.valueLists()[Number(select.value)];
    select.value = '';
    if (!list) {
      return;
    }
    if (this.valueRows.length && !(await this.dialogs.confirm(`Replace the ${this.valueRows.length} value texts of this entry?`))) {
      return;
    }
    setValueTexts(entry, list.rows);
    this.loadValueRows();
    this.touch();
  }

  async copyValuesToSelection(entry: OdEntry): Promise<void> {
    const meta = this.meta();
    if (!meta) {
      return;
    }
    const targets = this.allRows().filter((row) => this.extra.has(row.key)).map((row) => row.entry);
    if (!(await this.dialogs.confirm(`Replace the value texts of ${targets.length} selected entries with these ${this.valueRows.length} value texts?`))) {
      return;
    }
    const rows = valueTexts(entry);
    for (const target of targets) {
      setValueTexts(target, rows);
    }
    this.touch();
  }

  // -------------------------------------------------------------------------------- object dictionary

  users(): { object: OdEntry; sub: OdEntry | null }[] {
    this.revision();
    const meta = this.meta();
    const od = this.od();
    if (!meta || !od || !this.selected) {
      return [];
    }
    return usedBy(od.document, meta.document, this.selected);
  }

  userAddress(object: OdEntry, sub: OdEntry | null): string {
    return sub ? `0x${object.index.toString(16).toUpperCase().padStart(4, '0')}:${sub.subIndex.toString(16).toUpperCase().padStart(2, '0')}`
      : `0x${object.index.toString(16).toUpperCase().padStart(4, '0')}`;
  }

  showInOd(object: OdEntry, sub: OdEntry | null): void {
    const od = this.od();
    if (!od) {
      return;
    }
    this.userSelected = false;
    this.link.requestOdSelection(od.document, object.index, sub ? sub.subIndex : null);
    this.showOd.emit(od);
  }

  /** Entries can be removed if they are not in the object dictionary (which would add them again on sync). */
  canRemove(): boolean {
    const meta = this.meta();
    const od = this.od();
    if (!meta || !this.selected) {
      return false;
    }
    return !od || od === meta || !entryAt(od.document, this.selected);
  }

  async removeSelected(): Promise<void> {
    const meta = this.meta();
    if (!meta || !this.selected) {
      return;
    }
    if (!(await this.dialogs.confirm(`Remove ${formatMetaAddress(this.selected)} and its texts from ${meta.fileName}?`))) {
      return;
    }
    removeMetaEntry(meta.document, this.selected);
    this.selected = null;
    this.extra.clear();
    this.valueRows = [];
    this.touch();
  }

  /** Object dictionary whose selection is coupled with this editor, if it is open. */
  private coupledOd(): OpenDevice | null {
    const meta = this.meta();
    const od = this.od();
    return meta && od && od !== meta ? od : null;
  }

  /** On entering the tab: select the meta entry of the entry selected in the object dictionary view. */
  private followOd(): void {
    this.userSelected = false;
    const meta = this.meta();
    const device = this.coupledOd();
    const selection = device ? this.link.odSelection(device.document) : null;
    if (!meta || !device || !selection || selection.index == null) {
      if (meta && !this.selected) {
        const first = metaEntries(meta.document)[0];
        if (first) {
          this.selectAddress(first.address, false);
        }
      }
      return;
    }
    const found = this.odEntries(device.document, selection);
    if (!found) {
      return;
    }
    const { object, sub } = found;
    const address = metaAddressIn(meta.document, object, sub);
    if (entryAt(meta.document, address)) {
      this.selectAddress(address, false);
    } else if (!this.selected || !entryAt(meta.document, this.selected)) {
      // the selected OD entry has no texts (e.g. a communication object): start with the first entry
      const first = metaEntries(meta.document)[0];
      if (first) {
        this.selectAddress(first.address, false);
      }
    } else {
      this.loadValueRows();
    }
  }

  /**
   * Entry selected in the object dictionary view. A meta address typed into its field but not applied yet
   * replaces the stored one, so the texts of the chosen meta address are shown.
   */
  private odEntries(document: DeviceDocument, selection: OdSelection): { object: OdEntry; sub: OdEntry | null } | null {
    const object = selection.index != null ? document.objects.find((entry) => entry.index === selection.index) : undefined;
    if (!object) {
      return null;
    }
    const sub = selection.subIndex != null ? object.subObjects.find((entry) => entry.subIndex === selection.subIndex) ?? null : null;
    const typed = selection.metaRef;
    if (typed === undefined || (typed !== '' && !parseMetaAddress(typed))) {
      return { object, sub };
    }
    return sub ? { object, sub: { ...sub, metaRef: typed } } : { object: { ...object, metaRef: typed }, sub: null };
  }

  /** On leaving the tab: let the object dictionary view follow a selection made here. */
  private leave(): void {
    const meta = this.meta();
    const device = this.coupledOd();
    if (!this.userSelected || !meta || !device || !this.selected) {
      return;
    }
    this.userSelected = false;
    const selection = this.link.odSelection(device.document);
    const current = selection ? this.odEntries(device.document, selection) : null;
    if (current && sameAddress(metaAddressIn(meta.document, current.object, current.sub), this.selected)) {
      return;
    }
    const user = usedBy(device.document, meta.document, this.selected)[0];
    if (user) {
      this.link.requestOdSelection(device.document, user.object.index, user.sub ? user.sub.subIndex : null);
    }
  }

  // -------------------------------------------------------------------------------- meta project

  metaFileHint(): string {
    const name = this.device().fileName.replace(/\.(xdd|xml)$/i, '');
    return `${name}.xui`;
  }

  openCreate(): void {
    this.createOpen = true;
  }

  create(event: Event): void {
    event.preventDefault();
    const languages = splitList(this.createLanguages);
    if (!languages.length) {
      void this.dialogs.warning('Enter at least one language, e.g. "de, en".');
      return;
    }
    const fallback = this.createFallback.trim() || languages[0];
    if (!languages.includes(fallback)) {
      void this.dialogs.warning('The fallback language must be one of the languages.');
      return;
    }
    this.createOpen = false;
    this.store.createMeta(this.device().id, {
      fromIndex: this.createFrom,
      languages,
      fallbackLanguage: fallback,
      sourceLanguage: this.createSource.trim(),
      sourceFileName: this.device().fileName,
      maxLabelLength: Math.max(0, Math.floor(Number(this.createLabelLength)) || 0),
    });
  }

  async openMetaFile(): Promise<void> {
    const api = (window as any).electronAPI;
    if (api?.openFileDialog) {
      const filePath = await api.openFileDialog({ title: 'Open user interface', format: 'xui' });
      if (!filePath) {
        return;
      }
      try {
        const xml = await api.readFile(filePath);
        this.openMetaXml(filePath.split(/[\\/]/).pop() || 'ui.xui', xml, filePath);
      } catch {
        void this.dialogs.error('The file could not be loaded.');
      }
      return;
    }
    (document.querySelector('app-meta-editor input[type="file"]') as HTMLInputElement | null)?.click();
  }

  openMetaFromInput(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) {
      return;
    }
    void file.text().then((xml) => this.openMetaXml(file.name, xml, null));
  }

  private openMetaXml(fileName: string, xml: string, filePath: string | null): void {
    const error = this.store.openMetaXml(this.device().id, fileName, xml, filePath);
    if (error) {
      void this.dialogs.error(error);
    }
  }

  async sync(): Promise<void> {
    const meta = this.meta();
    const od = this.od();
    if (!meta || !od || od === meta) {
      return;
    }
    const fromIndex = meta.document.objects.some((object) => object.index < 0x2000) ? 0 : 0x2000;
    const result = syncWithOd(meta.document, od.document, fromIndex, this.fallback());
    this.touch();
    const items = [
      ...result.added.map((address) => `added ${formatMetaAddress(address)}`),
      ...result.updated.map((address) => `updated ${formatMetaAddress(address)}`),
      ...result.orphaned.map((address) => `not in the object dictionary (kept): ${formatMetaAddress(address)}`),
    ];
    void this.dialogs.warning(items.length
      ? { text: `${od.fileName} → ${meta.fileName}:`, items }
      : `${meta.fileName} is in line with ${od.fileName}.`, 'Sync with OD');
  }

  openSettings(): void {
    const meta = this.meta();
    if (!meta) {
      return;
    }
    const info = meta.document.textInfo;
    this.settingsLanguages = this.languages().join(', ');
    this.settingsFallback = this.fallback();
    this.settingsLengths = Object.fromEntries(this.lengthKinds.map((kind) => [kind, maxLength(info, kind === 'value' ? 'value.0' : kind)]));
    this.settingsSource = info.metaSource;
    this.settingsOpen = true;
  }

  saveSettings(event: Event): void {
    event.preventDefault();
    const meta = this.meta();
    if (!meta) {
      return;
    }
    const languages = splitList(this.settingsLanguages);
    const fallback = this.settingsFallback.trim() || languages[0] || '';
    if (languages.length && !languages.includes(fallback)) {
      void this.dialogs.warning('The fallback language must be one of the languages.');
      return;
    }
    const info = meta.document.textInfo;
    info.languages = languages;
    info.fallbackLanguage = fallback;
    info.maxLength = Object.fromEntries(this.lengthKinds.map((kind) => [kind, Math.max(0, Number(this.settingsLengths[kind]) || 0)]));
    info.metaSource = this.settingsSource.trim();
    info.metaProject = info.metaProject || meta !== this.od();
    this.settingsOpen = false;
    this.touch();
  }

  private touch(): void {
    const meta = this.meta();
    if (meta) {
      this.store.touch(meta.id);
    }
  }
}

function splitList(text: string): string[] {
  return [...new Set(text.split(',').map((part) => part.trim()).filter((part) => part))];
}

function valueSignature(rows: { value: number; texts: Record<string, string> }[]): string {
  return JSON.stringify(rows.map((row) => [row.value, Object.keys(row.texts).sort().map((language) => [language, row.texts[language]])]));
}
