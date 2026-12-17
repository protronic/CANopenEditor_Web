/*
    CANopen Editor Web
    Copyright (C) 2026

    This program is free software: you can redistribute it and/or modify
    it under the terms of the GNU General Public License as published by
    the Free Software Foundation, either version 3 of the License, or
    (at your option) any later version.
*/

import { Component, ElementRef, HostListener, computed, inject, input, model, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MATCH_LIMIT, ObjectRow, objectRow, objectRows } from '../menu-editor/object-rows';
import { MetaLinkService } from '../state/meta-link.service';
import { OpenDevice, ProjectStore } from '../state/project.store';
import {
  MULTI_SEPARATOR_MAX_LENGTH,
  MenuMultiObject,
  addMultiObjectItems,
  moveMultiObjectItem,
  removeMultiObjectItem,
  setMultiObjectLabel,
  setMultiObjectSeparator,
} from '../xdd/menu';
import { MetaAddress, sameAddress } from '../xdd/meta';

/**
 * Floating window of a multi object, in the manner of the colors window: it can be dragged by its title bar
 * and closed. A multi object is one row of a menu that shows the values of several linked entries next to a
 * label of its own, with a text between two values — here its labels, its entries and that separator are
 * set. The window follows the changes it makes itself; the entries are mutated in place, so the tab that
 * holds the menu sees them too.
 */
@Component({
  selector: 'app-menu-multi',
  standalone: true,
  imports: [FormsModule],
  templateUrl: './menu-multi.components.html',
  styleUrl: './menu-multi.components.scss',
})
export class MenuMultiComponent {
  /** Multi object whose labels, entries and separator are edited. */
  readonly multi = input.required<MenuMultiObject>();
  /** Device the menu belongs to; its revision tells when the user interface changed. */
  readonly device = input.required<OpenDevice>();
  /** Languages the labels are set in, as the Localization tab defines them. */
  readonly languages = input<string[]>(['en']);
  /** Language the texts of the entries are shown in. */
  readonly language = input('en');
  /** Language a label falls back to while it is empty. */
  readonly fallback = input('en');
  readonly closed = output<void>();
  /** Asks the app to show the Localization tab; the object is requested through MetaLinkService. */
  readonly showMeta = output<void>();

  /** Position of the window; held by the tab, so it keeps its place while it is closed. */
  readonly x = model(0);
  readonly y = model(0);
  /** Emitted when the user drags the window; from then on it keeps the place it was put at. */
  readonly moved = output<void>();

  private readonly store = inject(ProjectStore);
  private readonly link = inject(MetaLinkService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  /** Longest separator the field takes; the display cuts a longer one the same way. */
  readonly separatorMax = MULTI_SEPARATOR_MAX_LENGTH;

  /** Search text of the entry list, whether the matches are shown, and the match the keys are on. */
  readonly query = signal('');
  readonly pickerOpen = signal(false);
  readonly activeMatch = signal(0);

  /** Dragged row of the entries of the multi object and where it would be dropped. */
  readonly dragItem = signal<number | null>(null);
  readonly dropItem = signal<{ index: number; after: boolean } | null>(null);

  /** Changes whenever the user interface is touched; the menu objects are mutated in place. */
  private readonly revision = computed(() => this.store.metaOf(this.device())?.revision ?? 0);

  /** The entries of the multi object as rows of its list, in display order. */
  readonly rows = computed<ObjectRow[]>(() => {
    this.revision();
    const document = this.store.metaOf(this.device())?.document;
    return document
      ? this.multi().items.map((address) => objectRow(document, address, this.language(), this.fallback()))
      : [];
  });

  /** All entries of the user interface that the search may offer. */
  private readonly allRows = computed<ObjectRow[]>(() => {
    this.revision();
    const document = this.store.metaOf(this.device())?.document;
    return document ? objectRows(document, this.language(), this.fallback()) : [];
  });

  /** The matches of the search, as many as the list of the menu offers. */
  readonly matches = computed<ObjectRow[]>(() => {
    const query = this.query().trim().toLowerCase();
    const rows = this.allRows();
    return (query ? rows.filter((row) => row.search.includes(query)) : rows).slice(0, MATCH_LIMIT);
  });

  /** True while the search finds more entries than it shows. */
  readonly moreMatches = computed(() => {
    const query = this.query().trim().toLowerCase();
    const rows = this.allRows();
    return (query ? rows.filter((row) => row.search.includes(query)) : rows).length > MATCH_LIMIT;
  });

  /** What the window shows next to its title: the label of the row, or the note that it has none yet. */
  readonly subject = computed(() => {
    this.revision();
    const labels = this.multi().labels;
    return labels[this.language()] || labels[this.fallback()] || '(no label)';
  });

  /** Sets the label of the row in one language. */
  setLabel(language: string, value: string): void {
    setMultiObjectLabel(this.multi(), language, value);
    this.touch();
  }

  /** Sets the text the display writes between two values. */
  setSeparator(value: string): void {
    setMultiObjectSeparator(this.multi(), value);
    this.touch();
  }

  /** True if an entry is already shown by this multi object. */
  linked(address: MetaAddress): boolean {
    return this.multi().items.some((item) => sameAddress(item, address));
  }

  /** Click on a match: adds it to the multi object, or takes it out again; the list stays open for more. */
  toggleMatch(row: ObjectRow): void {
    const index = this.multi().items.findIndex((item) => sameAddress(item, row.address));
    if (index >= 0) {
      this.remove(index);
      return;
    }
    if (addMultiObjectItems(this.multi(), [row.address]) > 0) {
      this.touch();
    }
  }

  /** Removes the entry at a position; the entry itself stays in the user interface. */
  remove(position: number): void {
    if (removeMultiObjectItem(this.multi(), position)) {
      this.touch();
    }
  }

  /**
   * Shows the entry in the Localization tab, where its texts are edited. The window stays open, so the row
   * stays at hand while the texts are changed and the next entry can be picked right away.
   */
  edit(row: ObjectRow): void {
    const meta = this.store.metaOf(this.device());
    if (!meta || row.dangling) {
      return;
    }
    this.link.requestMetaSelection(meta.document, row.address);
    this.showMeta.emit();
  }

  /** Takes a typed search over: the matches are shown again, starting at the first one. */
  onQuery(value: string): void {
    this.query.set(value);
    this.pickerOpen.set(true);
    this.activeMatch.set(0);
  }

  /** Keys of the search field: the arrows move through the matches, Enter takes the one under the keys. */
  onKey(event: KeyboardEvent): void {
    const matches = this.matches();
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      this.pickerOpen.set(true);
      const next = this.activeMatch() + (event.key === 'ArrowDown' ? 1 : -1);
      this.activeMatch.set(Math.min(Math.max(next, 0), Math.max(matches.length - 1, 0)));
      setTimeout(() => this.host.nativeElement.querySelector('.mmu-match.active')?.scrollIntoView({ block: 'nearest' }));
    }
    else if (event.key === 'Enter') {
      event.preventDefault();
      const match = this.matches()[this.activeMatch()];
      if (this.pickerOpen() && match) {
        this.toggleMatch(match);
      }
    }
    else if (event.key === 'Escape') {
      this.pickerOpen.set(false);
    }
  }

  @HostListener('document:click', ['$event'])
  onDocumentClick(event: Event): void {
    if (this.pickerOpen() && !(event.target as HTMLElement | null)?.closest?.('.mmu-picker')) {
      this.pickerOpen.set(false);
    }
  }

  // -------------------------------------------------------------------------------- drag & drop

  onDragStart(event: DragEvent, position: number): void {
    event.stopPropagation();
    this.dragItem.set(position);
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', String(position)); // Firefox starts a drag only with data
    }
  }

  onDragOver(event: DragEvent, position: number): void {
    if (this.dragItem() == null) {
      return;
    }
    event.preventDefault();
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    this.dropItem.set({ index: position, after: event.clientY > rect.top + rect.height / 2 });
  }

  onDrop(event: DragEvent, position: number): void {
    const from = this.dragItem();
    const after = this.dropItem()?.index === position && this.dropItem()?.after;
    this.endDrag();
    if (from == null) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    let to = after ? position + 1 : position;
    if (from < to) {
      to--; // the dragged row is taken out first
    }
    if (moveMultiObjectItem(this.multi(), from, to)) {
      this.touch();
    }
  }

  endDrag(): void {
    this.dragItem.set(null);
    this.dropItem.set(null);
  }

  /** Drags the window by its title bar. */
  startMove(event: PointerEvent): void {
    if ((event.target as HTMLElement).closest('button, input')) {
      return;
    }
    event.preventDefault();
    const startX = event.clientX - this.x();
    const startY = event.clientY - this.y();
    let reported = false;
    const move = (e: PointerEvent) => {
      this.x.set(Math.max(0, e.clientX - startX));
      this.y.set(Math.max(0, e.clientY - startY));
      if (!reported) {
        reported = true;
        this.moved.emit();
      }
    };
    const up = () => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
    };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
  }

  private touch(): void {
    // the menu lives in the user interface (meta project), and it is that file that changed; the device
    // passed in may be the object dictionary the user interface is linked to
    const meta = this.store.metaOf(this.device());
    this.store.touch(meta ? meta.id : this.device().id);
  }
}
