/*
    CANopen Editor Web
    Copyright (C) 2026

    This program is free software: you can redistribute it and/or modify
    it under the terms of the GNU General Public License as published by
    the Free Software Foundation, either version 3 of the License, or
    (at your option) any later version.
*/

import { describe, expect, it } from 'vitest';
import { createEntry } from '../model/device';
import { previewValue } from './preview-value';

/** A BOOLEAN output as the user interface keeps it: the value texts, the unit, nothing else. */
function output(texts: Record<string, string>) {
  return createEntry({ index: 0x2000, subIndex: 1, name: 'Output 1', objectType: 'VAR', dataType: 'BOOLEAN', texts });
}

/** The object dictionary entry behind it: it holds the data type, the multiplier and the default value. */
function od(defaultValue: string, multiplier = '1', dataType = 'BOOLEAN') {
  return createEntry({ index: 0x2000, subIndex: 1, name: 'Output 1', objectType: 'VAR', dataType, multiplier, defaultValue });
}

describe('value of an entry in the preview', () => {
  it('shows the text of the value the object holds', () => {
    const entry = output({ 'value.0:de': 'Aus', 'value.1:de': 'Ein' });
    expect(previewValue(entry, od('0'), 0, 'de', 'de')).toBe('Aus');
    expect(previewValue(entry, od('1'), 1, 'de', 'de')).toBe('Ein');
  });

  it('shows the number where the value has no text, not the text of another value', () => {
    // the text of 0 was removed: 0 must not show the text of 1
    const entry = output({ 'value.1:de': 'Ein' });
    expect(previewValue(entry, od('0'), 0, 'de', 'de')).toBe('0');
    expect(previewValue(entry, od('1'), 1, 'de', 'de')).toBe('Ein');
  });

  it('keeps the unit behind the number', () => {
    const entry = output({ 'value.1:de': 'Ein', 'unit:de': 'V' });
    expect(previewValue(entry, od('0'), 0, 'de', 'de')).toBe('0 V');
    expect(previewValue(entry, od('1'), 1, 'de', 'de')).toBe('Ein');
  });

  it('takes the text of the fallback language where the shown one has none', () => {
    const entry = output({ 'value.0:de': 'Aus' });
    expect(previewValue(entry, od('0'), 0, 'en', 'de')).toBe('Aus');
  });

  it('scales a number by the multiplier of the object dictionary entry', () => {
    const entry = createEntry({ index: 0x2100, name: 'Temperature', objectType: 'VAR', dataType: 'INTEGER16', texts: { 'unit:de': '°C' } });
    const source = od('250', '0.1', 'INTEGER16');
    expect(previewValue(entry, source, 250, 'de', 'de')).toBe('25.0 °C');
  });

  it('compares a value text with the raw value, rounded as the display rounds it', () => {
    const entry = createEntry({ index: 0x2100, name: 'Temperature', objectType: 'VAR', dataType: 'REAL32', texts: { 'value.2:de': 'zwei' } });
    const source = od('1.5', '1', 'REAL32');
    expect(previewValue(entry, source, 1.5, 'de', 'de')).toBe('zwei');
  });

  it('shows nothing for a value that is marked silent', () => {
    const entry = output({ 'value.1:de': 'Ein', 'unit:de': 'V' });
    entry.blankValues = [0];
    // neither the text of another value, nor the number, nor the unit
    expect(previewValue(entry, od('0'), 0, 'de', 'de')).toBe('');
    expect(previewValue(entry, od('1'), 1, 'de', 'de')).toBe('Ein');
  });

  it('samples the first text while the value of the object is unknown', () => {
    const entry = output({ 'value.1:de': 'Ein' });
    expect(previewValue(entry, od('0'), null, 'de', 'de')).toBe('Ein');
  });
});
