import { Injectable, computed, inject, signal } from '@angular/core';
import { DeviceDocument, ensureXddName, formatDate, formatTime } from '../model/device';
import { createEmptyDocument } from '../model/device';
import { parseXdd, writeXdd } from '../xdd/xdd-codec';
import { CloneRow, cloneObjects } from '../xdd/clone';
import { DialogService } from './dialog.service';
import { InsertRow, buildInsertRows, insertSelected, profileUrl } from '../xdd/profiles';
import { pdoSlots } from '../xdd/pdo';
import { syncMonitoredNodes, trackHeartbeatConsumers } from '../xdd/heartbeat';

/** Handle returned by the browser's showSaveFilePicker; structurally compatible with FileSystemFileHandle. */
export interface SaveFileHandle {
  readonly name: string;
  createWritable(): Promise<{ write(data: string): Promise<void>; close(): Promise<void> }>;
}

export interface OpenDevice {
  id: string;
  fileName: string;
  /** Full path if the file was opened from disk or saved; null for new/imported devices */
  filePath: string | null;
  /** Browser: handle from showSaveFilePicker, so Save can write back without showing the picker again */
  fileHandle: SaveFileHandle | null;
  dirty: boolean;
  document: DeviceDocument;
  /** Counts changes to the document, so views recompute derived data only after a change. */
  revision: number;
}

const NEW_EMPTY = 'Empty project';
const NEW_DS301 = 'DS301 profile';
const DS301_PROFILE = 'DS301_profile.xpd';

@Injectable({ providedIn: 'root' })
export class ProjectStore {
  readonly devices = signal<OpenDevice[]>([]);
  readonly selectedId = signal<string | null>(null);

  private readonly dialogs = inject(DialogService);

  readonly selected = computed(() => this.devices().find((device) => device.id === this.selectedId()) ?? null);

  select(id: string): void {
    this.selectedId.set(id);
  }

  async newDevice(): Promise<void> {
    const choice = await this.dialogs.choose(
      'Create an empty project or a project with the DS301 profile?',
      [NEW_EMPTY, NEW_DS301] as const,
      'New project',
    );
    if (!choice) {
      return;
    }
    const document = createEmptyDocument();
    if (choice === NEW_DS301) {
      try {
        const response = await fetch(profileUrl(DS301_PROFILE));
        if (!response.ok) {
          throw new Error();
        }
        const profile = parseXdd(await response.text());
        insertSelected(document, buildInsertRows([{ name: DS301_PROFILE, document: profile }], document, [0], new Map(), true));
      } catch {
        void this.dialogs.error(`${DS301_PROFILE} could not be loaded.`);
        return;
      }
    }
    this.add(this.create(document, 'project.xdd', true, null));
  }

  openXml(fileName: string, xml: string, filePath: string | null = null): void {
    this.open(fileName, xml, filePath, false);
  }

  /**
   * Opens a file imported from a non-XDD format. The device starts dirty,
   * so closing it always asks about the unsaved changes.
   */
  openImported(fileName: string, xml: string, filePath: string | null = null): void {
    this.open(fileName, xml, filePath, true);
  }

  private open(fileName: string, xml: string, filePath: string | null, dirty: boolean): void {
    try {
      const document = parseXdd(xml);
      const safeName = ensureXddName(fileName, document.productName);
      document.fileName = safeName;
      this.add(this.create(document, safeName, dirty, filePath));
    } catch (error) {
      void this.dialogs.error(error instanceof Error ? error.message : 'The XDD file could not be read.');
    }
  }

  insertObjects(id: string, rows: InsertRow[], overwrite = false): number | null {
    const device = this.devices().find((entry) => entry.id === id);
    if (!device) {
      return null;
    }
    const inserted = insertSelected(device.document, rows, overwrite);
    this.touch(id);
    return inserted;
  }

  cloneInto(id: string, rows: CloneRow[], offsets: number[]): number | null {
    const device = this.devices().find((entry) => entry.id === id);
    if (!device) {
      return null;
    }
    const cloned = cloneObjects(device.document, rows, offsets);
    this.touch(id);
    return cloned;
  }

  touch(id: string): void {
    const document = this.devices().find((device) => device.id === id)?.document;
    if (document) {
      countPdos(document);
      syncMonitoredNodes(document);
    }
    this.devices.update((list) => list.map((device) => device.id === id ? { ...device, dirty: true, revision: device.revision + 1 } : device));
  }

  close(id: string): void {
    const remaining = this.devices().filter((device) => device.id !== id);
    this.devices.set(remaining);
    if (this.selectedId() === id) {
      this.selectedId.set(remaining[0]?.id ?? null);
    }
  }

  /** File name proposed when saving the device. */
  saveName(device: OpenDevice): string {
    return ensureXddName(device.fileName, device.document.productName);
  }

  /** XDD of the device; `fileName` (e.g. chosen in the save dialog) replaces its file name. */
  serialize(device: OpenDevice, fileName = device.fileName): { fileName: string; xml: string } {
    const now = new Date();
    if (!device.document.fileCreationDate) {
      device.document.fileCreationDate = formatDate(now);
      device.document.fileCreationTime = formatTime(now);
    }
    device.document.fileModificationDate = formatDate(now);
    device.document.fileModificationTime = formatTime(now);
    const name = ensureXddName(fileName, device.document.productName);
    device.document.fileName = name;
    device.document.schemaVersion = '1.1';
    return { fileName: name, xml: writeXdd(device.document, now) };
  }

  markSaved(id: string, fileName: string, filePath: string | null = null, fileHandle: SaveFileHandle | null = null): void {
    this.devices.update((list) => list.map((device) => (
      device.id === id ? { ...device, dirty: false, fileName, filePath, fileHandle, revision: device.revision + 1 } : device
    )));
  }

  private add(device: OpenDevice): void {
    this.devices.update((list) => [...list, device]);
    this.selectedId.set(device.id);
  }

  private create(document: DeviceDocument, fileName: string, dirty: boolean, filePath: string | null = null): OpenDevice {
    countPdos(document);
    trackHeartbeatConsumers(document);
    return {
      id: globalThis.crypto.randomUUID(),
      fileName,
      filePath,
      fileHandle: null,
      dirty,
      document,
      revision: 0,
    };
  }
}

function countPdos(document: DeviceDocument): void {
  document.nrOfRxPdo = pdoSlots(document, 'rx').length;
  document.nrOfTxPdo = pdoSlots(document, 'tx').length;
}
