import { describe, expect, it } from 'vitest';
import { PREVIEW_PIN, PREVIEW_PIN_MAX, PinEntry } from './pin-entry';

describe('PIN entry of the lock in the preview', () => {
  const enter = (entry: PinEntry, digits: string) => {
    for (const digit of digits) {
      entry.press(digit);
    }
  };

  it('starts closed and without an entry', () => {
    const entry = new PinEntry();
    expect(entry.open()).toBe(false);
    expect(entry.digits()).toBe('');
    expect(entry.dots()).toEqual([]);
  });

  it('opens with an empty entry, also after an entry was left half way', () => {
    const entry = new PinEntry();
    enter(entry, '12');
    entry.begin();
    expect(entry.open()).toBe(true);
    expect(entry.dots()).toEqual([]);
  });

  it('takes no more digits than the pad allows', () => {
    const entry = new PinEntry();
    enter(entry, '12345678901234567890');
    expect(entry.digits().length).toBe(PREVIEW_PIN_MAX);
    expect(entry.dots().length).toBe(PREVIEW_PIN_MAX);
  });

  it('does not open the lock while more digits are entered than the PIN has', () => {
    const entry = new PinEntry();
    entry.begin();
    enter(entry, PREVIEW_PIN + '5');
    expect(entry.submit()).toBe(false);
    expect(entry.open()).toBe(true);
    expect(entry.error()).toBe('PIN falsch');
  });

  it('removes the last digit', () => {
    const entry = new PinEntry();
    enter(entry, '12');
    entry.backspace();
    expect(entry.digits()).toBe('1');
    entry.backspace();
    entry.backspace();
    expect(entry.digits()).toBe('');
  });

  it('leaves the pad when the PIN is right', () => {
    const entry = new PinEntry();
    entry.begin();
    enter(entry, PREVIEW_PIN);
    expect(entry.submit()).toBe(true);
    expect(entry.open()).toBe(false);
    expect(entry.digits()).toBe('');
    expect(entry.error()).toBe('');
  });

  it('asks again after a wrong PIN and keeps the pad open', () => {
    const entry = new PinEntry();
    entry.begin();
    enter(entry, '1235');
    expect(entry.submit()).toBe(false);
    expect(entry.open()).toBe(true);
    expect(entry.digits()).toBe('');
    expect(entry.error()).toBe('PIN falsch');
    // the next digit clears the message
    entry.press('1');
    expect(entry.error()).toBe('');
  });

  it('asks again when the entry is shorter than the PIN', () => {
    const entry = new PinEntry();
    entry.begin();
    enter(entry, '123');
    expect(entry.submit()).toBe(false);
    expect(entry.error()).toBe('PIN falsch');
  });

  it('forgets the entry when it is left', () => {
    const entry = new PinEntry();
    entry.begin();
    enter(entry, '12');
    entry.leave();
    expect(entry.open()).toBe(false);
    expect(entry.digits()).toBe('');
    expect(entry.error()).toBe('');
  });
});
