/*
    CANopen Editor Web
    Copyright (C) 2026

    This program is free software: you can redistribute it and/or modify
    it under the terms of the GNU General Public License as published by
    the Free Software Foundation, either version 3 of the License, or
    (at your option) any later version.
*/

import { computed, signal } from '@angular/core';

/** The PIN the lock of the preview accepts; the display has no setting for it yet. */
export const PREVIEW_PIN = '1234';
/** Digits the pad takes at most; a longer entry than the PIN simply does not open the lock. */
export const PREVIEW_PIN_MAX = 16;

/**
 * Entry of the PIN of the lock: the digits pressed so far, the message after a wrong entry and whether
 * the pad is shown. The pad only opens the lock, so it is left by the right PIN — with true as the
 * answer of submit() — or by cancelling.
 */
export class PinEntry {
  /** True while the pad replaces the menu of the preview. */
  readonly open = signal(false);
  /** Digits pressed so far, at most PREVIEW_PIN_MAX. */
  readonly digits = signal('');
  /** Told under the field after a wrong entry. */
  readonly error = signal('');
  /** One dot per pressed digit; the PIN itself stays hidden. */
  readonly dots = computed(() => [...this.digits()]);

  constructor(private readonly code: string = PREVIEW_PIN) {}

  /** Shows the pad with an empty entry. */
  begin(): void {
    this.digits.set('');
    this.error.set('');
    this.open.set(true);
  }

  /** Closes the pad and forgets what was entered. */
  leave(): void {
    this.open.set(false);
    this.digits.set('');
    this.error.set('');
  }

  /** Adds a digit; digits beyond PREVIEW_PIN_MAX are ignored. */
  press(digit: string): void {
    if (this.digits().length >= PREVIEW_PIN_MAX) {
      return;
    }
    this.digits.update((value) => value + digit);
    this.error.set('');
  }

  /** Removes the last digit. */
  backspace(): void {
    this.digits.update((value) => value.slice(0, -1));
    this.error.set('');
  }

  /** Takes the entry over: the right PIN leaves the pad, a wrong one is cleared and asked for again. */
  submit(): boolean {
    if (this.digits() === this.code) {
      this.leave();
      return true;
    }
    this.digits.set('');
    this.error.set('PIN falsch');
    return false;
  }
}
