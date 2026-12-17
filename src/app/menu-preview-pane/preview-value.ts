/*
    CANopen Editor Web
    Copyright (C) 2026

    This program is free software: you can redistribute it and/or modify
    it under the terms of the GNU General Public License as published by
    the Free Software Foundation, either version 3 of the License, or
    (at your option) any later version.
*/

import { OdEntry } from '../model/device';
import { displayText, isValidMultiplier, valueTexts } from '../xdd/meta';

/**
 * Value of an entry as the display shows it. The text of a value list wins, but only the text of the value
 * the object holds: a value the user interface has no text for shows its number, as the firmware does with
 * `value_text_of()` in ui_menu.c. The first text of the list is no substitute for it — after removing the
 * text of 0 the display shows 0, not the text of 1.
 *
 * `value` is the number the object holds (the default of the object dictionary entry); null where it is
 * unknown, e.g. without an object dictionary. Then the preview samples the first text that is not marked
 * silent, because it cannot tell which text belongs to the value.
 *
 * The number is scaled by the multiplier and followed by the unit; the value texts are compared with the
 * raw value, as the display compares them. A value marked `blank` shows nothing at all.
 */
export function previewValue(entry: OdEntry, source: OdEntry, value: number | null, language: string, fallback: string): string {
  const unit = displayText(entry, 'unit', language, fallback);
  const texts = valueTexts(entry);
  // the display compares the value rounded away from zero, so a REAL32 value text of 2 matches 1.5
  const raw = value == null ? null : (value < 0 ? Math.ceil(value - 0.5) : Math.floor(value + 0.5));
  const row = raw == null ? texts.find((sample) => !sample.blank) : texts.find((used) => used.value === raw);
  if (row) {
    // a silent value shows nothing at all: no text, no number, no unit
    if (row.blank) {
      return '';
    }
    return row.texts[language] || row.texts[fallback] || String(row.value);
  }

  if (value != null && /^(INTEGER|UNSIGNED|REAL)/.test(source.dataType)) {
    const valid = isValidMultiplier(source.multiplier);
    const decimals = valid ? Math.min(9, (source.multiplier.split(/e/i)[0].split('.')[1] ?? '').length) : 0;
    return (value * (valid ? Number(source.multiplier) : 1)).toFixed(decimals) + (unit ? ' ' + unit : '');
  }
  return source.defaultValue + (unit ? ' ' + unit : '');
}
