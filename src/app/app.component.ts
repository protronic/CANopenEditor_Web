import { Component, computed, signal, OnInit, OnDestroy, effect, HostListener } from '@angular/core';
import { DeviceInfoComponent } from './device-info.component';
import { DialogHostComponent } from './dialog-host.component';
import { InsertProfileComponent } from './insert-profile.component';
import { MenuEditorComponent } from './menu-editor.component';
import { MetaEditorComponent } from './meta-editor.component';
import { ObjectDictionaryComponent } from './object-dictionary.component';
import { PdoViewComponent } from './pdo-view.component';
import { isUiFileName } from './model/device';
import { DialogService } from './state/dialog.service';
import { OpenDevice, ProjectStore, SaveFileHandle } from './state/project.store';
import { ConverterService, LoadConvertedFileEvent, ExportFileEvent } from './services/converter.service';
import { Subscription } from 'rxjs';
import { writeXdd } from './xdd/xdd-codec';

type EditorTab = 'info' | 'od' | 'rx' | 'tx' | 'meta' | 'menu';

type SaveFilePickerWindow = Window & {
  showSaveFilePicker?: (options: {
    suggestedName: string;
    types: { description: string; accept: Record<string, string[]> }[];
  }) => Promise<SaveFileHandle>;
};

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [DialogHostComponent, DeviceInfoComponent, InsertProfileComponent, MenuEditorComponent, MetaEditorComponent, ObjectDictionaryComponent, PdoViewComponent],
  template: `
    <div class="shell">
      @if (!converter.isElectron) {
      <header class="top">
        <div class="brand">
          <span class="mark">OD</span>
          <div>
            <strong>Object Dictionary Editor</strong>
            <small>XDD</small>
          </div>
        </div>
        <div class="actions">
          <button type="button" (click)="store.newDevice()">New</button>
          <button type="button" (click)="openFile()">Open</button>
          <button type="button" (click)="save()" [disabled]="!store.selected()">Save</button>
          <button type="button" (click)="saveAs()" [disabled]="!store.selected()">Save as</button>
          <span style="width: 16px; display: inline-block;"></span>
          <button type="button" class="quiet" (click)="loadExample()">Example</button>
          <button type="button" (click)="profileOpen.set(true)" [disabled]="!store.selected()">Insert Profile</button>
          <input #picker hidden type="file" multiple accept=".xdd,.xui,application/xml" (change)="openFileFromInput($event)" />
        </div>
      </header>
      }

      <div class="workspace">
        <aside>
          <h2>Devices</h2>
          @for (row of deviceRows(); track row.device.id) {
            @let device = row.device;
            <div class="device" [class.active]="device.id === store.selectedId()" [class.dirty]="device.dirty" [class.child]="row.child"
                 (click)="store.select(device.id)">
              <div>
                @if (row.child) {
                  <strong>↳ User interface</strong>
                } @else {
                  <strong>{{ device.document.productName || 'Unnamed' }}@if (device.document.textInfo.metaProject) { <span class="meta-badge">UI</span> }</strong>
                }
                <small>{{ device.fileName }}{{ device.dirty ? ' · modified' : '' }}</small>
              </div>
              <button type="button" (click)="close(device, $event)" aria-label="Close file">×</button>
            </div>
          } @empty {
            <p class="hint">No device open.</p>
          }
        </aside>

        <main>
          @if (store.selected(); as device) {
            <div class="main-head">
              <div class="tabs">
                @if (!device.document.textInfo.metaProject) {
                  <button type="button" [class.active]="tab() === 'info'" (click)="setTab('info')">Device Info</button>
                  <button type="button" [class.active]="tab() === 'od'" (click)="setTab('od')">Object Dictionary</button>
                  <button type="button" [class.active]="tab() === 'tx'" (click)="setTab('tx')">TX PDO Mapping</button>
                  <button type="button" [class.active]="tab() === 'rx'" (click)="setTab('rx')">RX PDO Mapping</button>
                }
                <button type="button" [class.active]="tab() === 'meta'" (click)="setTab('meta')">Localization</button>
                <button type="button" [class.active]="tab() === 'menu'" (click)="setTab('menu')">Menu Structure</button>
              </div>
              <span class="schema">Opened as XDD {{ device.document.schemaVersion }}. Save writes XDD 1.1</span>
            </div>
            <div class="pane" [hidden]="tab() !== 'info'">
              <app-device-info [document]="device.document" (changed)="store.touch(device.id)" />
            </div>
            <div class="pane" [hidden]="tab() !== 'od'">
              <app-object-dictionary [document]="device.document" [revision]="device.revision" [metaDocument]="store.metaOf(device)?.document ?? null"
                                     (changed)="store.touch(device.id)" (openMeta)="setTab('meta')" />
            </div>
            <div class="pane" [hidden]="tab() !== 'rx'">
              <app-pdo-view direction="rx" [document]="device.document" [revision]="device.revision" (changed)="store.touch(device.id)" />
            </div>
            <div class="pane" [hidden]="tab() !== 'tx'">
              <app-pdo-view direction="tx" [document]="device.document" [revision]="device.revision" (changed)="store.touch(device.id)" />
            </div>
            <div class="pane" [hidden]="tab() !== 'meta'">
              <app-meta-editor [device]="device" [active]="tab() === 'meta'" (showOd)="showOd($event)" />
            </div>
            <div class="pane" [hidden]="tab() !== 'menu'">
              <app-menu-editor [device]="device" (showMeta)="setTab('meta')" />
            </div>
          } @else {
            <section class="empty">
              <h2>Object Dictionary Editor</h2>
              <p>Edit device information, the object dictionary, and PDO mapping.</p>
              <p>Only the <strong>XDD</strong> file format is natively read and written.</p>
              <p class="hint">Tip: Drag &amp; drop an XDD, XPD, EDS, DCF or XDC file onto the window to import it.</p>
              <div class="actions">
                <button type="button" (click)="store.newDevice()">New</button>
                <button type="button" (click)="openFile()">Open</button>
                <button type="button" (click)="loadExample()">Open example XDD</button>
              </div>
            </section>
          }
        </main>
      </div>
      @if (profileOpen()) {
        <app-insert-profile (closed)="profileOpen.set(false)" (inserted)="setTab('od')" />
      }
      <app-dialog-host />
      @if (dragActive()) {
        <div class="drop-overlay"><div class="drop-hint">Drop XDD / XPD / EDS / DCF / XDC to import</div></div>
      }
    </div>
  `,
})
export class AppComponent implements OnInit, OnDestroy {
  private readonly tabs = signal<Record<string, EditorTab>>({});
  readonly tab = computed<EditorTab>(() => {
    const device = this.store.selected();
    if (!device) {
      return 'info';
    }
    // A meta project only holds display texts: it has no object dictionary or PDO views of its own.
    if (device.document.textInfo.metaProject) {
      return this.tabs()[device.id] === 'menu' ? 'menu' : 'meta';
    }
    return this.tabs()[device.id] || 'info';
  });
  /** Open files; a meta project is listed directly below its object dictionary. */
  readonly deviceRows = computed(() => {
    const devices = this.store.devices();
    const rows: { device: OpenDevice; child: boolean }[] = [];
    const placed = new Set<string>();
    for (const device of devices) {
      if (placed.has(device.id)) {
        continue;
      }
      if (device.document.textInfo.metaProject) {
        const od = this.store.odOf(device);
        if (od && od !== device && this.store.metaOf(od) === device) {
          continue; // listed below its object dictionary
        }
      }
      rows.push({ device, child: false });
      placed.add(device.id);
      const meta = device.document.textInfo.metaProject ? null : this.store.metaOf(device);
      if (meta && meta !== device && !placed.has(meta.id)) {
        rows.push({ device: meta, child: true });
        placed.add(meta.id);
      }
    }
    return rows;
  });
  readonly profileOpen = signal(false);
  readonly dragActive = signal(false);

  private subscriptions = new Subscription();

  constructor(
    readonly store: ProjectStore,
    private readonly dialogs: DialogService,
    readonly converter: ConverterService
  ) {
    this.setupConverterEvents();
    
    // Notify main process when file open state changes
    effect(() => {
      const hasFile = !!this.store.selected();
      if ((window as any).electronAPI) {
        (window as any).electronAPI.setFileOpenState(hasFile);
      }
    });
  }

  ngOnInit(): void {
    (window as any).getCurrentXddContent = () => {
      const device = this.store.selected();
      if (device) {
        return this.store.serialize(device, 'device.xdd').xml;
      }
      return null;
    };
    // Object dictionary of the selected meta project, for the meta addresses in the C export (Electron)
    (window as any).getMetaSourceXddContent = () => {
      const device = this.store.selected();
      const od = device && device.document.textInfo.metaProject ? this.store.odOf(device) : null;
      return od && od !== device ? writeXdd(od.document) : null;
    };
  }

  ngOnDestroy(): void {
    this.subscriptions.unsubscribe();
    (window as any).getCurrentXddContent = null;
    (window as any).getMetaSourceXddContent = null;
  }

  private setupConverterEvents(): void {
    this.subscriptions.add(
      this.converter.loadConvertedFile$.subscribe((event: LoadConvertedFileEvent) => {
        this.loadConvertedFile(event.path);
      })
    );

    // Handle menu actions from Electron main process
    const electronAPI = (window as any).electronAPI;
    if (electronAPI?.onMenuAction) {
      electronAPI.onMenuAction((action: string) => {
        switch (action) {
          case 'new':
            this.store.newDevice();
            break;
          case 'open':
            void this.openFile();
            break;
          case 'save':
            void this.save();
            break;
          case 'saveAs':
            void this.saveAs();
            break;
          case 'insertProfile':
            this.profileOpen.set(true);
            break;
        }
      });
    }
  }

  async saveAs(): Promise<void> {
    const device = this.store.selected();
    if (!device) return;

    if (this.converter.isElectron) {
      const filePath = await (window as any).electronAPI.saveFileDialog({
        title: this.store.isUi(device) ? 'Save as user interface file (.xui)' : 'Save as XDD file',
        format: this.store.isUi(device) ? 'xui' : 'xdd',
        defaultFilename: this.store.saveName(device)
      });
      if (filePath) {
        await this.saveToPath(device, filePath);
      }
      return;
    }

    // Browser: always ask for a file, then remember the handle so Save writes back directly
    let handle: SaveFileHandle | null = null;
    try {
      handle = await this.pickSaveHandle(device);
    } catch (error) {
      if ((error as DOMException).name === 'AbortError') {
        return;
      }
    }
    if (handle) {
      await this.writeToHandle(device, handle);
      return;
    }
    this.download(device);
  }

  private async loadConvertedFile(filePath: string): Promise<void> {
    try {
      const content = await (window as any).electronAPI.readFile(filePath);
      const fileName = filePath.split('/').pop() || 'converted.xdd';
      // Imported from a non-XDD format: no file on disk, Save shows a dialog and Close always asks
      this.store.openImported(fileName, content);
    } catch (error) {
      console.error('Error loading converted file:', error);
      void this.dialogs.error('The converted file could not be loaded.');
    }
  }

  /** Shows the object dictionary tab of a device (e.g. from "Used by" in the user interface). */
  showOd(device: OpenDevice): void {
    this.store.select(device.id);
    this.setTab('od');
  }

  setTab(tab: EditorTab): void {
    const id = this.store.selectedId();
    if (id) {
      this.tabs.update((tabs) => ({ ...tabs, [id]: tab }));
    }
  }

  async openFile(): Promise<void> {
    // In Electron, use custom HTML file browser
    if (this.converter.isElectron) {
      const filePath = await (window as any).electronAPI.openFileDialog({
        title: 'Open XDD or user interface file',
        format: 'xdd'
      });
      if (filePath) {
        await this.loadFileFromPath(filePath);
      }
      return;
    }

    // Browser fallback: trigger hidden file input
    const picker = document.querySelector('input[type="file"]') as HTMLInputElement;
    picker?.click();
  }

  openFileFromInput(event: Event): void {
    const input = event.target as HTMLInputElement;
    const files = Array.from(input.files ?? []);
    input.value = '';
    void this.openPickedFiles(files);
  }

  /**
   * Browser: the page cannot look into the folder of a picked file, so "<name>.xui" is opened
   * along with "<name>.xdd" when both are picked together.
   */
  private async openPickedFiles(files: File[]): Promise<void> {
    for (const file of odFirst(files)) {
      if (!/\.(xdd|xui)$/i.test(file.name)) {
        void this.dialogs.error('Only XDD files (and user interface files, .xui) are read. Other formats are not imported or exported.');
        continue;
      }
      let content: string;
      try {
        content = await file.text();
      } catch {
        void this.dialogs.error('The file could not be read.');
        continue;
      }
      this.openXmlOrUi(file.name, content, null);
    }
  }

  /**
   * Opens an XDD file. A user interface "<name>.xui" is opened along with the open object dictionary
   * "<name>.xdd" that has no user interface yet; the object dictionary stays selected.
   */
  private openXmlOrUi(fileName: string, content: string, filePath: string | null): void {
    if (isUiFileName(fileName)) {
      if (filePath && this.store.devices().some((device) => device.filePath === filePath)) {
        return; // already opened along with its object dictionary
      }
      const name = fileName.replace(/\.[^.]*$/, '').toLowerCase();
      const od = this.store.devices().find((device) => !this.store.isUi(device) && !this.store.metaOf(device)
        && device.fileName.replace(/\.[^.]*$/, '').toLowerCase() === name);
      if (od && this.store.openMetaXml(od.id, fileName, content, filePath) === null) {
        return;
      }
    }
    this.store.openXml(fileName, content, filePath);
  }

  private async loadFileFromPath(filePath: string): Promise<void> {
    try {
      // In Electron, read file via IPC
      const content = await (window as any).electronAPI.readFile(filePath);
      const fileName = filePath.split('/').pop() || 'file.xdd';
      this.store.openXml(fileName, content, filePath);
    } catch (error) {
      console.error('Error loading file:', error);
      void this.dialogs.error('The file could not be loaded.');
      return;
    }
    await this.openMetaNextTo(filePath);
  }

  /** Opens the user interface "<name>.xui" (or an old "<name>_meta.xdd") next to an opened object dictionary. */
  private async openMetaNextTo(filePath: string): Promise<void> {
    const od = this.store.selected();
    // od.filePath differs when the file could not be opened
    if (!od || od.filePath !== filePath || od.document.textInfo.metaProject || this.store.metaOf(od)) {
      return;
    }
    for (const suffix of ['.xui', '_meta.xdd']) {
      const metaPath = filePath.replace(/(\.[^./\\]*)?$/, suffix);
      if (metaPath === filePath) {
        continue;
      }
      let xml: string;
      try {
        xml = await (window as any).electronAPI.readFile(metaPath);
      } catch {
        continue; // no such file next to the object dictionary
      }
      this.store.openMetaXml(od.id, metaPath.split(/[\\/]/).pop() || 'ui.xui', xml, metaPath);
      return;
    }
  }

  async save(): Promise<void> {
    const device = this.store.selected();
    if (!device) {
      return;
    }

    if (this.converter.isElectron) {
      // If file was opened from disk or already saved, save directly without dialog
      if (device.filePath) {
        await this.saveToPath(device, device.filePath);
        return;
      }
      // Otherwise show save dialog (new or imported file)
      const filePath = await (window as any).electronAPI.saveFileDialog({
        title: this.store.isUi(device) ? 'Save user interface file (.xui)' : 'Save XDD file',
        format: this.store.isUi(device) ? 'xui' : 'xdd',
        defaultFilename: this.store.saveName(device)
      });
      if (filePath) {
        await this.saveToPath(device, filePath);
      }
      return;
    }

    // Browser: if a handle is known from a previous save, write back directly without picker
    if (device.fileHandle) {
      await this.writeToHandle(device, device.fileHandle);
      return;
    }

    // Otherwise ask for a file (new or imported device)
    let handle: SaveFileHandle | null = null;
    try {
      handle = await this.pickSaveHandle(device);
    } catch (error) {
      if ((error as DOMException).name === 'AbortError') {
        return;
      }
    }
    if (handle) {
      await this.writeToHandle(device, handle);
      return;
    }
    this.download(device);
  }

  private async pickSaveHandle(device: OpenDevice): Promise<SaveFileHandle | null> {
    const picker = (window as SaveFilePickerWindow).showSaveFilePicker;
    if (!picker) {
      return null;
    }
    return await picker.call(window, {
      suggestedName: this.store.saveName(device),
      types: [this.store.isUi(device)
        ? { description: 'User interface file', accept: { 'application/xml': ['.xui'] } }
        : { description: 'XDD file', accept: { 'application/xml': ['.xdd'] } }],
    });
  }

  private async writeToHandle(device: OpenDevice, handle: SaveFileHandle): Promise<void> {
    const xml = this.store.serialize(device, handle.name).xml;
    try {
      const writable = await handle.createWritable();
      await writable.write(xml);
      await writable.close();
    } catch {
      void this.dialogs.error(`"${handle.name}" could not be written.`);
      return;
    }
    this.store.markSaved(device.id, handle.name, null, handle);
  }

  private download(device: OpenDevice): void {
    const result = this.store.serialize(device);
    const blob = new Blob([result.xml], { type: 'application/xml' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = result.fileName;
    anchor.click();
    URL.revokeObjectURL(url);
    this.store.markSaved(device.id, result.fileName);
  }

  private async saveToPath(device: OpenDevice, filePath: string): Promise<void> {
    const fileName = filePath.split('/').pop() || 'device.xdd';
    const xml = this.store.serialize(device, fileName).xml;
    try {
      await (window as any).electronAPI.writeFile(filePath, xml);
      this.store.markSaved(device.id, fileName, filePath);
    } catch (error) {
      console.error('Error saving file:', error);
      void this.dialogs.error('The file could not be saved.');
    }
  }

  async close(device: OpenDevice, event: Event): Promise<void> {
    event.stopPropagation();
    const name = device.document.productName || device.fileName;
    if (device.dirty && !(await this.dialogs.choose(`"${name}" has unsaved changes. Close file?`, ['Close without saving']))) {
      return;
    }
    this.store.close(device.id);
    this.tabs.update(({ [device.id]: _, ...rest }) => rest);
  }

  @HostListener('window:dragover', ['$event'])
  onDragOver(event: DragEvent): void {
    if (!event.dataTransfer?.types.includes('Files')) {
      return; // a drag inside the page (e.g. rows of the menu editor), not a file
    }
    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = 'copy';
    }
    this.dragActive.set(true);
  }

  @HostListener('window:dragleave', ['$event'])
  onDragLeave(event: DragEvent): void {
    if (!event.relatedTarget) {
      this.dragActive.set(false);
    }
  }

  @HostListener('window:drop', ['$event'])
  onDrop(event: DragEvent): void {
    event.preventDefault();
    this.dragActive.set(false);
    void this.onDropFiles(event);
  }

  private async onDropFiles(event: DragEvent): Promise<void> {
    // object dictionaries first, so a user interface dropped with its object dictionary is opened along with it
    const files = odFirst(Array.from(event.dataTransfer?.files ?? []));
    for (const file of files) {
      await this.importDroppedFile(file);
    }
  }

  private async importDroppedFile(file: File): Promise<void> {
    const ext = (file.name.split('.').pop() || '').toLowerCase();
    const electronAPI = (window as any).electronAPI;

    if (ext === 'xdd' || ext === 'xml' || ext === 'xui') {
      const content = await file.text();
      let filePath: string | null = null;
      if (this.converter.isElectron && electronAPI?.getPathForFile) {
        try {
          filePath = await electronAPI.getPathForFile(file);
        } catch {
          filePath = null;
        }
      }
      // Dropped from disk: keep path so Save writes back directly
      this.openXmlOrUi(file.name, content, filePath);
      if (filePath) {
        await this.openMetaNextTo(filePath);
      }
      return;
    }

    if (ext === 'xpd') {
      // XPD is handled internally like XDD (path kept), but starts dirty so Close always asks
      const content = await file.text();
      let filePath: string | null = null;
      if (this.converter.isElectron && electronAPI?.getPathForFile) {
        try {
          filePath = await electronAPI.getPathForFile(file);
        } catch {
          filePath = null;
        }
      }
      this.store.openImported(file.name, content, filePath);
      return;
    }

    if (ext === 'eds' || ext === 'dcf' || ext === 'xdc') {
      if (!this.converter.isElectron || !electronAPI?.importDroppedFile) {
        void this.dialogs.error('EDS/DCF/XDC import is only available in the desktop app.');
        return;
      }
      try {
        const filePath = await electronAPI.getPathForFile(file);
        if (!filePath) {
          throw new Error('The file path could not be determined.');
        }
        const result = await electronAPI.importDroppedFile({ filePath, format: ext });
        // Imported from a non-XDD format: no file on disk, Save shows a dialog and Close always asks
        this.store.openImported(file.name, result.content);
      } catch (error: any) {
        console.error('Import failed:', error);
        void this.dialogs.error(`"${file.name}" could not be imported: ${error?.message || String(error)}`);
      }
      return;
    }

    void this.dialogs.error(`"${file.name}" is not a supported file (XDD, XUI, XPD, EDS, DCF, XDC).`);
  }

  async loadExample(): Promise<void> {
    try {
      const response = await fetch('demo_io.xdd');
      if (!response.ok) {
        throw new Error('Example not found');
      }
      this.store.openXml('demo_io.xdd', await response.text());
    } catch {
      void this.dialogs.error('The example XDD could not be loaded.');
      return;
    }
    const od = this.store.selected();
    try {
      const response = await fetch('demo_io.xui');
      if (od && response.ok) {
        this.store.openMetaXml(od.id, 'demo_io.xui', await response.text(), null);
      }
    } catch {
      // the example works without display texts
    }
  }
}

/** Object dictionaries before user interface files (.xui). */
function odFirst(files: File[]): File[] {
  return [...files].sort((a, b) => Number(isUiFileName(a.name)) - Number(isUiFileName(b.name)));
}
