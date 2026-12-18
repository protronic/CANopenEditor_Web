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
  setSdoDataType,
  setSdoDecimals,
  setSdoIndex,
  setSdoNodeId,
  setSdoObjectLabel,
  setSdoSub,
  sdoLabel,
} from '../xdd/menu';
import { formatMetaAddress, parseMetaAddress } from '../xdd/meta';

/**
 * Floating editor of a remote SDO object. The remote node has no entry in the local user interface, so
 * the node ID, address and data type are entered here instead of being picked from the object list.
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
