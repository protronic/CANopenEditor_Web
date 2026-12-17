import { Component, inject, input, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { BAUD_OPTIONS, BaudRates, DeviceDocument } from '../model/device';
import { DialogService } from '../state/dialog.service';
import { granularityMessage, pdoGranularityIssues } from '../xdd/pdo';
import { usedHeartbeatConsumers } from '../xdd/heartbeat';

@Component({
  selector: 'app-device-info',
  standalone: true,
  imports: [FormsModule],
  templateUrl: './device-info.components.html',
})
export class DeviceInfoComponent {
  readonly document = input.required<DeviceDocument>();
  readonly changed = output<void>();
  readonly visibleBauds = BAUD_OPTIONS.filter((option) => option.key !== 'b100');

  set<K extends keyof DeviceDocument>(key: K, value: DeviceDocument[K]): void {
    this.document()[key] = value;
    this.changed.emit();
  }

  readonly numberFields = {
    granularity: { label: 'Granularity', min: 1, max: 64 },
    nrOfNgMonitoredNodes: { label: 'No of monitored nodes', min: 0, max: 127 },
  } as const;
  private readonly dialogs = inject(DialogService);

  /** Invalid input is never replaced silently: a warning offers the correction, Cancel keeps the old value. */
  /** Sets "No of monitored nodes" to the number of used entries of 0x1016. */
  refreshMonitoredNodes(): void {
    const value = Math.min(127, usedHeartbeatConsumers(this.document()));
    if (value !== this.document().nrOfNgMonitoredNodes) {
      this.document().nrOfNgMonitoredNodes = value;
      this.changed.emit();
    }
  }

  async setNumber(key: 'granularity' | 'nrOfNgMonitoredNodes', input: HTMLInputElement): Promise<void> {
    const { label, min, max } = this.numberFields[key];
    const text = input.value.trim();
    const parsed = text === '' ? Number.NaN : Number(text);
    let value: number | null = parsed;
    if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
      const rule = `"${label}" allows only whole numbers from ${min} to ${max}.`;
      if (Number.isFinite(parsed)) {
        const corrected = Math.min(max, Math.max(min, Math.round(parsed)));
        value = (await this.dialogs.confirm(`${rule} Change the value ${text} to ${corrected}?`, 'Warning')) ? corrected : null;
      } else {
        await this.dialogs.warning(rule);
        value = null;
      }
    }
    if (value == null) {
      input.value = String(this.document()[key]);
      input.focus();
      return;
    }
    input.value = String(value);
    if (value !== this.document()[key]) {
      this.document()[key] = value;
      this.changed.emit();
      const issues = key === 'granularity' ? pdoGranularityIssues(this.document()) : [];
      if (issues.length > 0) {
        void this.dialogs.warning(granularityMessage(value, issues, 'Adjust the PDO mapping or the granularity.'));
      }
      const consumers = key === 'nrOfNgMonitoredNodes' ? usedHeartbeatConsumers(this.document()) : 0;
      if (value < consumers) {
        void this.dialogs.warning(`0x1016 Consumer heartbeat time monitors ${consumers} nodes, `
          + `but "No of monitored nodes" is ${value}.`);
      }
    }
  }

  setBaud(key: keyof BaudRates, value: boolean): void {
    this.document().baudRates[key] = value;
    this.changed.emit();
  }

  stamp(date: string, time: string): string {
    return [date, time].filter((part) => part).join(' ');
  }

  setStamp(
    dateKey: 'fileCreationDate' | 'fileModificationDate',
    timeKey: 'fileCreationTime' | 'fileModificationTime',
    value: string,
  ): void {
    const text = value.trim();
    const split = text.indexOf(' ');
    if (split === -1) {
      this.document()[dateKey] = text;
      this.document()[timeKey] = '';
    } else {
      this.document()[dateKey] = text.slice(0, split);
      this.document()[timeKey] = text.slice(split + 1);
    }
    this.changed.emit();
  }
}
