/*
    CANopen Editor Web
    Copyright (C) 2026

    This program is free software: you can redistribute it and/or modify
    it under the terms of the GNU General Public License as published by
    the Free Software Foundation, either version 3 of the License, or
    (at your option) any later version.
*/

import { Component, computed, effect, inject, input, model, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DataTypeName } from '../model/device';
import { OpenDevice, ProjectStore } from '../state/project.store';
import {
  MenuSdoObject,
  SDO_DATA_TYPES,
  SDO_DECIMALS_MAX,
  SDO_NODE_ID_MAX,
  SDO_NODE_ID_MIN,
  isSdoNodeIdSource,
  setSdoDataType,
  setSdoDecimals,
  setSdoIndex,
  setSdoNodeId,
  setSdoNodeIdObject,
  setSdoObjectLabel,
  setSdoSub,
  sdoLabel,
} from '../xdd/menu';
import { entryAt, formatMetaAddress, parseMetaAddress } from '../xdd/meta';
import { objectRow, objectRows } from '../menu-editor/object-rows';

/** One option of the node ID source select: the fixed value or a local UNSIGNED8 object. */
interface NodeIdSourceOption {
  /** '' for the fixed value, else the formatted address of the source object. */
  key: string;
  label: string;
  /** Why the current source cannot be used; only set for the option of an invalid current source. */
  problem?: 'dangling' | 'wrong-type';
}

/**
 * Floating editor of a remote SDO object. The remote value has no entry in the local user interface, so
 * its address and data type are configured here. The server node ID is either entered as a fixed value or
 * picked from a readable local UNSIGNED8 object.
 */
@Component({
  selector: 'app-menu-sdo',
  standalone: true,
  imports: [FormsModule],
  templateUrl: './menu-sdo.components.html',
  styleUrl: './menu-sdo.components.scss',
})
export class MenuSdoComponent {
  /** SDO object whose configuration is edited. */
  readonly sdo = input.required<MenuSdoObject>();
  /** Device the menu belongs to; its revision tells when the user interface changed. */
  readonly device = input.required<OpenDevice>();
  /** Languages the labels are set in, as the Localization tab defines them. */
  readonly languages = input<string[]>(['en']);
  /** Language the label is shown in. */
  readonly language = input('en');
  /** Language a label falls back to while it is empty. */
  readonly fallback = input('en');
  readonly closed = output<void>();

  /** Position of the window; held by the tab, so it keeps its place while it is closed. */
  readonly x = model(0);
  readonly y = model(0);
  /** Emitted when the user drags the window; from then on it keeps the place it was put at. */
  readonly moved = output<void>();

  private readonly store = inject(ProjectStore);

  readonly dataTypes = SDO_DATA_TYPES;
  readonly nodeMin = SDO_NODE_ID_MIN;
  readonly nodeMax = SDO_NODE_ID_MAX;
  readonly decimalsMax = SDO_DECIMALS_MAX;
  readonly indexInvalid = signal(false);

  /** Changes whenever the user interface is touched; the menu objects are mutated in place. */
  private readonly revision = computed(() => this.store.metaOf(this.device())?.revision ?? 0);

  /** What the window shows next to its title: the label or the technical SDO name. */
  readonly subject = computed(() => {
    this.revision();
    return sdoLabel(this.sdo(), this.language(), this.fallback());
  });

  /** Key of the selected node ID source option: '' for the fixed value, else the source address. */
  readonly nodeIdSourceKey = computed(() => {
    this.revision();
    const source = this.sdo().nodeIdObject;
    return source ? formatMetaAddress(source) : '';
  });

  /**
   * Options of the node ID source select: "Fixed value" and every readable UNSIGNED8 object of the
   * user interface. The current source stays as an option even when it dangles, has the wrong type or
   * is hidden in the GUI lists — clearly marked, so it can be corrected.
   */
  readonly nodeIdSourceOptions = computed<NodeIdSourceOption[]>(() => {
    this.revision();
    const document = this.store.metaOf(this.device())?.document;
    const current = this.sdo().nodeIdObject;
    const options: NodeIdSourceOption[] = [{ key: '', label: 'Fixed value' }];
    if (document) {
      const language = this.language();
      const fallback = this.fallback();
      for (const row of objectRows(document, language, fallback)) {
        if (isSdoNodeIdSource(document, row.address)) {
          options.push({ key: row.key, label: `${row.addressText} — ${row.text || row.name}` });
        }
      }
    }
    if (current) {
      const key = formatMetaAddress(current);
      if (!options.some((option) => option.key === key)) {
        const entry = document ? entryAt(document, current) : null;
        if (!document || !entry) {
          options.push({ key, label: `${key} — no entry in the user interface (any more)`, problem: 'dangling' });
        } else if (!isSdoNodeIdSource(document, current)) {
          options.push({ key, label: `${key} — ${entry.name} is no readable UNSIGNED8 value`, problem: 'wrong-type' });
        } else {
          /* a valid source that objectRows leaves out is hidden in the GUI lists */
          const row = objectRow(document, current, this.language(), this.fallback());
          options.push({ key, label: `${row.addressText} — ${row.text || row.name} (hidden in the GUI lists)` });
        }
      }
    }
    return options;
  });

  constructor() {
    /* the same window can be reused for another row: an error of the previous index does not follow it */
    effect(() => {
      this.sdo();
      this.indexInvalid.set(false);
    });
  }

  /** Index as hexadecimal text, without the sub-index (that has its own field). */
  indexText(): string {
    return formatMetaAddress({ index: this.sdo().index, sub: null });
  }

  /** True for the data types whose display format needs decimal places. */
  isReal(): boolean {
    const type = this.sdo().dataType;
    return type === 'REAL32' || type === 'REAL64';
  }

  setLabel(language: string, value: string): void {
    setSdoObjectLabel(this.sdo(), language, value);
    this.touch();
  }

  setNodeId(value: number | string | null): void {
    if (setSdoNodeId(this.sdo(), Number(value))) {
      this.touch();
    }
  }

  /**
   * Selects the node ID source; '' chooses the fixed value and clears only the source, so the retained
   * node ID applies again. Any other key is the address of a local UNSIGNED8 object.
   */
  setNodeIdSource(key: string): void {
    if (!key) {
      setSdoNodeIdObject(this.sdo(), null);
      this.touch();
      return;
    }
    const address = parseMetaAddress(key);
    const meta = this.store.metaOf(this.device());
    if (address && meta && setSdoNodeIdObject(this.sdo(), address, meta.document)) {
      this.touch();
    }
  }

  /** Takes a hexadecimal index on change, so typing an incomplete address does not destroy it. */
  setIndex(event: Event): void {
    const address = parseMetaAddress((event.target as HTMLInputElement).value);
    const valid = !!address && setSdoIndex(this.sdo(), address.index);
    this.indexInvalid.set(!valid);
    if (valid) {
      this.touch();
    }
  }

  setSub(value: number | string | null): void {
    if (setSdoSub(this.sdo(), Number(value))) {
      this.touch();
    }
  }

  setDataType(value: DataTypeName): void {
    if (setSdoDataType(this.sdo(), value)) {
      this.touch();
    }
  }

  setDecimals(value: number | string | null): void {
    if (setSdoDecimals(this.sdo(), Number(value))) {
      this.touch();
    }
  }

  /** Drags the window by its title bar. */
  startMove(event: PointerEvent): void {
    if ((event.target as HTMLElement).closest('button, input, select')) {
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
    const meta = this.store.metaOf(this.device());
    this.store.touch(meta ? meta.id : this.device().id);
  }
}
