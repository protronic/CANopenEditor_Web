import { Component, ElementRef, HostListener, effect, inject } from '@angular/core';
import { DraggableDirective } from '../draggable.directive';
import { DialogService } from '../state/dialog.service';

@Component({
  selector: 'app-dialog-host',
  standalone: true,
  imports: [DraggableDirective],
  templateUrl: './dialog-host.components.html',
})
export class DialogHostComponent {
  readonly dialogs = inject(DialogService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  constructor() {
    effect(() => {
      if (this.dialogs.current()) {
        requestAnimationFrame(() => {
          const input = this.host.nativeElement.querySelector<HTMLInputElement>('.dialog-input');
          if (input) {
            input.focus();
            input.select();
          } else {
            this.host.nativeElement.querySelector<HTMLButtonElement>('.dialog-ok')?.focus();
          }
        });
      }
    });
  }

  /** "OK" returns the entered text for a prompt. */
  ok(): void {
    const input = this.host.nativeElement.querySelector<HTMLInputElement>('.dialog-input');
    this.dialogs.close(this.dialogs.current()?.kind === 'prompt' ? input?.value ?? '' : true);
  }

  @HostListener('document:keydown.escape', ['$event'])
  cancel(event: Event): void {
    const dialog = this.dialogs.current();
    if (dialog) {
      event.stopPropagation();
      this.dialogs.close(dialog.kind !== 'confirm' && dialog.kind !== 'prompt');
    }
  }
}
