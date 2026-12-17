import { Component, OnInit, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { OdEntry, hex4 } from '../model/device';
import { DialogService } from '../state/dialog.service';
import { ProjectStore } from '../state/project.store';
import { CloneRow, buildCloneRows } from '../xdd/clone';
import { DraggableDirective } from '../draggable.directive';
import { parseOffsets } from '../xdd/profiles';

@Component({
  selector: 'app-clone-objects',
  standalone: true,
  imports: [FormsModule, DraggableDirective],
  templateUrl: './clone-objects.components.html',
})
export class CloneObjectsComponent implements OnInit {
  readonly objects = input.required<OdEntry[]>();
  readonly closed = output<void>();
  readonly cloned = output<void>();
  readonly hex = hex4;
  readonly rows = signal<CloneRow[]>([]);
  readonly offsets = signal<number[]>([1]);
  readonly message = signal('');
  targetId = '';
  offsetText = '1';
  private readonly unchecked = new Set<number>();

  constructor(readonly store: ProjectStore, private readonly dialogs: DialogService) {
    this.targetId = store.selectedId() ?? store.devices()[0]?.id ?? '';
  }

  ngOnInit(): void {
    this.rebuild();
  }

  setTarget(id: string): void {
    this.targetId = id;
    this.rebuild();
  }

  setOffset(text: string): void {
    this.offsetText = text;
    this.rebuild();
  }

  isChecked(row: CloneRow): boolean {
    return !this.unchecked.has(row.entry.index);
  }

  toggle(row: CloneRow): void {
    if (this.unchecked.has(row.entry.index)) {
      this.unchecked.delete(row.entry.index);
    } else {
      this.unchecked.add(row.entry.index);
    }
  }

  uncheckAll(): void {
    this.rows().forEach((row) => this.unchecked.add(row.entry.index));
  }

  canInsert(): boolean {
    return this.rows().some((row) => !row.conflict && this.isChecked(row));
  }

  insert(): void {
    const rows = this.rows().filter((row) => !row.conflict && this.isChecked(row));
    const count = this.store.cloneInto(this.targetId, rows, this.offsets());
    if (count == null) {
      void this.dialogs.warning('Select a target device.');
      return;
    }
    this.cloned.emit();
    this.closed.emit();
  }

  private rebuild(): void {
    const offsets = parseOffsets(this.offsetText);
    const target = this.store.devices().find((device) => device.id === this.targetId)?.document;
    if (!offsets) {
      this.message.set('Syntax error in Index Offset.');
      this.rows.set([]);
      return;
    }
    this.message.set('');
    this.offsets.set(offsets);
    this.rows.set(target ? buildCloneRows(this.objects(), target, offsets) : []);
  }
}
