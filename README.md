# CANopenEditor_Web

Angular-based user interface for the CANopen object dictionary. It is a reimplementation of the desktop application CANopenEditor (https://github.com/CANopenNode/CANopenEditor).

Only the XDD file format (CiA 311) is natively supported for reading and writing. XDD 1.0 files can be opened. When saved, the file is converted into a normalized XDD 1.1 format containing the device identity, file information, object dictionary, baud rates, and network features. Any other XML fragments are not preserved.

Importing from and exporting to other formats is possible using the command-line tool EDSSharp; see the releases at https://github.com/protronic/CANopenEditor/releases.

An Electron app with import and export functionality can be created; see [ELECTRON.md](ELECTRON.md). In development
(`npm run electron:dev` / `npm run electron:start`), a missing EDSSharp binary is downloaded automatically from the
CANopenEditor releases, and the file browser opens in the last used directory. The file browser lists a
symbolic link that points to a directory as the folder it points to — marked with an arrow and *Folder
(link)* in the type column — so it can be entered like the directory itself; a link to a file keeps its
name and is marked the same way.

## User interface (display texts)

The tab **Localization** maintains translatable texts for the entries of the object dictionary: a short
label for touch displays, tooltip and description for web pages, unit, value texts (e.g. 0 = Off, 1 = On)
and a multiplier for the displayed value. The texts are kept in a **user interface file** `<name>.xui`,
a copy of the object dictionary in XDD 1.1 with the texts as `CO_text:*` properties (format:
[docs/meta-texts.md](https://github.com/protronic/CANopenEditor/blob/main/docs/meta-texts.md) in
CANopenEditor, where it is called meta project).

- *Create user interface from OD* copies the objects (by default from 0x2000) and prefills the labels with
  the names. *Sync with OD* adds new objects later; texts are kept. *Max. label* (32 characters by
  default, also under *Settings*) is the length from which a label is reported as too long.
- In the list, every object starts with a line; ARRAYs and RECORDs have a darker row and their sub
  entries a colored guide. The arrow in front of an object folds its sub entries away (*Collapse all* /
  *Expand all* for the whole list; a filter text lists its matches anyway). The rightmost column *FW*
  shows whether the entry is exported into the firmware (meta.c / meta.h): a check mark if yes, a dash
  if not; sub entries inherit the mark of their object.
- The checkbox *Export to firmware (meta.c)* in the entry switches the firmware export on or off; the
  texts are kept either way. With several entries selected (Ctrl / Shift + click) it applies to all of
  them. Visibility in the list is a separate property: right-click an entry (*Show* / *Hide*) to switch
  it; hidden entries leave the list and the checks, *Hidden (n)* above the list shows them again, grayed.
  Sub-index 0 (*Highest sub-index supported*) starts hidden.
- The field *UI address* in the object dictionary lets several entries share texts, e.g. all RPDO
  communication parameters use the texts of 0x1400.
  Below the field, entries with a similar name or label are offered (*Similar:*, the bars show how
  similar the name is, the tooltip which texts the entry would get); while typing, the field lists them
  first, followed by all entries with texts. The tag next to the field shows whose texts apply: green for
  the texts of another entry, red if the user interface has no such entry.
- An open user interface is listed below its object dictionary as *User interface*. A user interface file
  only has the *Localization* and the *Menu Structure* tab; a device file shows all tabs. The menu
  structure (main menu, submenus and their entries) is stored in the user interface file as `CO_menu*`
  and exported into meta.c / meta.h by EDSSharp `protronic-v4.2.3.14` or newer.
  Save and Close apply to the selected file.
- A menu of the tree can be dragged with the mouse: over the narrow upper or lower edge of a row it lands
  in front of that menu or behind it, and a line shows where; over the rest of the row it becomes that
  menu's submenu, and the row shows a frame and a tint instead. Sorting on purpose needs a pointer on the
  edge, everywhere else the menu goes onto the row it was dropped on. What the menus allow decides the
  rest: the main menu is no drag source, a menu cannot go into itself or into one of its own submenus, and
  the move has to fit into *Max. depth*. A target that cannot take the menu over the whole row only sorts,
  and while the pointer rests on the middle of such a row a tooltip below the row tells why — a menu that
  brings its own submenus needs one level below the target, so it does not fit below a menu that already
  sits on the deepest level.
- The toolbar of the *Menu Structure* tab sets the preview window: *Display size* in pixels, *PAR* and
  *Font size*. PAR is the pixel aspect ratio of the display (0.5 to 2, default 1): the pixel grid stays as
  wide as the display size, and the screen is drawn `scaleX(PAR)` wider inside a window that grows with
  it, so a display whose pixels are not square shows the menu stretched the way the hardware does. At
  PAR 1 the window is exactly as it was before. PAR is stored in the user interface file as `CO_menuPar`
  (absent for 1) and exported as `.par` of the data table, which the native target of the display project
  uses to stretch its SDL window the same way; display size is a view setting of the editor and is not
  stored, the font size is stored as `menuFontSize` of the user interface.
- *Add link* in the context menu of a menu (and next to *Add submenu* in the toolbar) adds an entry that
  opens another menu. A link has the settings of a submenu — labels, order, colors, PIN — but neither
  entries nor submenus of its own, and no menu can be moved into it. Its *Target menu* is chosen in the
  detail pane from the menus of the tree; only menus that hold entries are offered, because a link has
  nothing another entry could open. The list shows each menu with its label, and the choice takes that
  label over, so the entry carries the name of the menu it opens. The tree shows the target next to the
  label and marks a link without one, and the preview opens the target on a click — with the sticky menus
  above it, as if it had been entered one level at a time, so a shortcut never shows less than the way
  through the menus. The target is stored as `"link"` in the `CO_menu:<id>` property of the user interface
  file, and *Export C* writes `.link = true` with `.target` as the position of that menu in the table of the
  display (the display project `H5-LVGL-Display` shows it that way, sticky menus above it included). A link
  that names no menu, or one that is not in the structure any more, opens nothing: the export lists it as a
  point that needs attention.
- *Add multi object* — the button at the right end of the search row of a menu — adds an entry that shows
  the values of several objects next to a label of its own. It stands in the object list of the menu like a
  linked object and is sorted with the others by dragging; the address column names it *multi object*, the
  name column carries its label and, in brackets, the addresses it shows. A double click or the pencil
  opens its window: the label per language, the separator the display writes between two values and the
  objects, chosen from the same list of objects and sorted by dragging as well. A multi object belongs to
  one menu and is stored with it in the `CO_menu:<id>` property — the `items` of a menu hold the addresses
  of its linked objects and the records of its multi objects (`\"multi\":true` with labels, addresses and
  separator) in display order — so an object may stand in the menu itself and in several multi objects at
  the same time; a link holds none, and deleting a menu deletes them with it. The preview shows the row as
  the display would: its label, then the values of its objects with the separator between them. *Export C*
  writes it into `menu_multis[]` (`.labels` per language, `.items` as the addresses it shows, `.separator`)
  and names it in the `rows` of its menu with `UI_MENU_ROW_MULTI`, so the display shows the row where the
  editor put it. A row of a multi object only reads: a click selects it and marks it like an entry, but it
  opens no menu.
- *Add SDO object* — the button next to *Add multi object* — adds a row whose value is read with an SDO
  upload from another CANopen node instead of the local object dictionary. Its window edits a label per
  language, the server *Node ID* (1 to 127), the remote *Index* and *Subindex*, the *Data type*, and the
  decimal places of REAL32/REAL64 values. Supported types are BOOLEAN, signed and unsigned 8-, 16-, 32-
  and 64-bit integers, REAL32/REAL64, and VISIBLE_STRING. The *Node ID source* select chooses where the
  node ID comes from: *Fixed value* uses the numeric *Node ID* input, and every readable UNSIGNED8 object
  of the user interface (a VAR or a sub entry of an ARRAY/RECORD) can supply it instead — the numeric
  input is disabled then and keeps its value only for older editors, not as a runtime fallback. The display
  reads the source object when an SDO request starts; its runtime value must be 1 to 127, otherwise the row
  stays blank. A current source that dangles, has the wrong
  type or is hidden stays selectable and is marked, so it can be corrected. The row stands in the same
  object list and is sorted with the other entries by dragging; its address column says *SDO object*, and
  the name column shows the remote node — the fixed ID, or `@0x...` with the address of the source
  object —, the remote address and the type. The record is stored in the `items` of its `CO_menu:<id>`
  property as `"sdo":true` with `nodeId`, `address`, `dataType`, `decimals` and `labels`; a node ID
  source adds the optional `nodeIdObject` with the address of the local object (a VAR without
  sub-index, a sub entry with it), and files without it remain unchanged. The web preview shows the
  configured row but no live value, because the browser has no CAN bus. *Export C* writes the remote item
  into `menu_items[]` with `.node_id` and `.data_size`, and names its row with `UI_MENU_ROW_SDO`; with a
  node ID source it writes `.node_id = UI_MENU_NODE_ID_FROM_OD` plus `.node_id_index` and `.node_id_sub`
  of the source object instead of the fixed `.node_id`. An invalid remote configuration — also a source
  that is missing, no readable UNSIGNED8 entry or a complex parent — is omitted from the C export with a
  warning. The display queries visible SDO rows once when their menu is opened; a row is read-only. A
  communication reset invalidates cached values and queues visible rows again.
- Every menu except the main menu has the checkbox *Require PIN to display* in the *Menu Structure* tab:
  it marks the menus the display should ask for its PIN before it shows them, and the tree marks such a
  menu with the closed lock of the preview. The mark is stored in the
  `CO_menu:<id>` property of the user interface file (`"requirePin":true`) and is left out when it is not
  set. The preview keeps such a menu hidden until the PIN was entered: its entry is missing in the parent
  menu, so nothing behind the lock is shown before. The lock in the head of the preview asks for the PIN
  and releases all of them at once, a second press hides them again; the main menu is always shown and
  cannot be marked, and a mark in the file is dropped on load. *Export C* writes the mark as
  `.require_pin` of the menu, and the display then keeps the row of such a menu hidden while its lock is
  closed.
- Every menu, the main menu included, has the field *UI Template* in the *Menu Structure* tab: the name
  (1 to 31 characters of `A-Z`, `a-z`, `0-9`, `_`) of a fixed layout the display firmware shows this menu
  with instead of the generated list. It is stored in the `CO_menu:<id>` property (`"uiTemplate":"tile"`)
  and left out when it is empty. The editor does not know the templates; the preview keeps showing the
  generated list, which is also what a display without this template shows, and marks the menu with the name.
- *Export C* in the toolbar of the *Menu Structure* tab writes `ui_menu_data.c` for a display firmware
  instead: the menus with their layout (orientation, anchor, alignment, sticky, spacings, the mark for the
  PIN), the texts of the linked entries (labels per language, unit, multiplier, value texts, data type) and
  the multi objects with their label per language, their addresses and their separator, and the SDO
  objects with their remote node (fixed or from a local UNSIGNED8 object), address, data type and
  decimals. The
  tables match `ui_menu.h` of the display project, which builds and operates the menu from them and
  reads local values from its own object dictionary and remote values with SDO. A menu names the rows it
  shows in display order in `rows_*`: a linked entry (`UI_MENU_ROW_ITEM`), a multi object
  (`UI_MENU_ROW_MULTI`) or an SDO object (`UI_MENU_ROW_SDO`), so all three stand in the order the tree
  shows them.
  A row of the value table (`ui_menu_value_t`) carries the value, its texts per language and `blank`; the
  flag is written for every row (`false` where the value is not marked), so an export says what it means.
  The data table also carries `.par`, the pixel aspect ratio of the display (`1.0f` for square pixels).
  The export is self-contained; meta.c is not needed.
  A menu with a *UI Template* gets the line `.ui_template = "<name>",` after its `.name`
  (`const char * ui_template;` in `ui_menu_node_t`, `NULL` means no template); the line is left out for
  a menu without a name, so such an export is unchanged.
  Colors are exported per role as 0xRRGGBB: a menu writes the roles it sets itself, the defaults of the
  user interface are always written in full — a role nobody set arrives as the palette of the preview.
  A display therefore takes the role of the menu first, then the default, and its own palette only for a
  table that carries no color at all.
  The dialog after the export keeps apart what needs attention — a link without an entry, an entry
  without a label, an empty or too large structure — from notes that need no fix, such as more languages
  than the tables hold.
- The entry view shows a preview in the selected language (with fallback), marks missing translations
  and too long texts, and offers the fallback text as a start (`= de`). `Alt+↓` / `Alt+↑` move to the
  next or previous entry while the cursor stays in the same field, which is quick for translating.
- Value texts of another entry (e.g. Off / On) can be taken over with *Use the value texts of…*.
- A row of the value texts can be marked *blank*: the display then shows nothing for that value, neither
  a text nor the number, and the unit is left out too. The mark wins over the texts, so the text fields of
  the row are locked while it is set; the flag is stored as `CO_blankValues` in the user interface file.
  In a multi object such a value takes no place and leaves no separator behind, and the preview of the
  menu shows the empty value, as the display does.
- The selection follows between *Object Dictionary* and *Localization*: the tab *Localization* (or
  *Texts...* next to the field) shows the entry at the UI address of the selected object dictionary
  entry, also while the address is only typed and not applied yet. *Used by* jumps back.
- Entries that are no longer in the object dictionary can be removed with *Remove entry*.
- *Checks* lists missing translations, too long texts and unknown UI addresses.
- In the desktop app a `<name>.xui` (or an older `<name>_meta.xdd`) next to an opened file is opened with
  it, and exporting a user interface to C writes `meta.c` / `meta.h` (EDSSharp exporter `CanOpenNodeMeta` —
  requires a current EDSSharp release; the app reports an error if the bundled converter does not know it).
  A `.xui` file opened on its own is always treated as user interface.

