/*
    CANopen Editor Web
    Copyright (C) 2026

    This program is free software: you can redistribute it and/or modify
    it under the terms of the GNU General Public License as published by
    the Free Software Foundation, either version 3 of the License, or
    (at your option) any later version.
*/

import { existsSync, readFileSync } from 'node:fs';

/**
 * Reads a fixture file from a sibling checkout (e.g. ../Tests, ../EDSEditorGUI); null when it is not
 * present. Tests that need the fixture are skipped in that case (it.skipIf / describe.skipIf).
 */
export function readFixture(path: string): string | null {
  return existsSync(path) ? readFileSync(path, 'utf8') : null;
}
