# Workbench

The window's frame and what moves in it: the panes, the views and the URL
that names them, each project's workspace and how it's saved, the keymap,
editor groups and tabs, and the command palette. Every gesture here is an
intent (./architecture.md § Intents). What the tabs show is elsewhere:
files in ./files.md, terminals in ./terminals.md, projects in
./projects.md.

## The frame

`Dashboard` lays the app out as a grid: the **nav** on the left, an icon
rail (`DashboardNav`); the **sidebar** beside it (`Sidebar`); the main area
— the editor area (`EditorAreaView`, its groups side by side) on every
route but about and `/tabs` (`is_workbench_route`), which render whole
there, as a page not found does — with the **panel** under it
(`TerminalPanel`, ./terminals.md); and the **auxbar** on the right
(`Auxbar`, empty until a view of its own — a chat beside the editor is
planned), over the **status bar** (`StatusBar`).

## Views and the rail

The app's views are one registry (`VIEWS` in `views.ts`, a `ViewName`
each): its label, icon, default home — the sidebar or a tab of the editor
area — the kind of `id` its tab takes, and whether it's an experimental
page behind futuremode. The rail shows the logo (home, and futuremode's
switch), the sidebar's views (`SidebarViewName`: the file explorer, the
chats, and the projects), futuremode's pages in futuremode, then at its
foot the other pages (`RAIL_PAGE_VIEW_NAMES` — all but home and settings,
and about, which home links) and settings; the palette lists every view
but the experimental.

A click on a sidebar view's icon shows it in the sidebar and focuses it,
or hides the sidebar when it shows that view already
(`sidebar_toggle {view}`, VS Code's activity bar); a link to a sidebar
view (`create_sidebar_link_onclick`) and the palette's go-to show and
focus it too. Each asks through `Ui.pending_sidebar_focus`, which
`Sidebar` takes once the DOM has moved, so a link its own view removes
still hands the focus on. The workspace keeps the sidebar's view
(`Workspace.sidebar_view`).

## Locations and the URL

The URL names the window's location — the active group's focused tab
(`location.ts`):

- `/chats/<id>` and `/terminals/<id>`
- a view's `/<view>` (`/settings`) or, by id, `/prompts/<id>`,
  `/models/<name>`, `/providers/<name>`
- a file's `/files/<path under the project root>`, else
  `/files/~/<path under the home>` or `/files//<absolute path>`, each
  segment percent-encoded
- `/`, an empty editor area, which shows home

The routes render nothing of their own, and a malformed chat, prompt, or
terminal id matches no route (`src/params.ts`), so it is SvelteKit's 404,
rendered whole, as an unknown path is. `LocationSync` keeps the URL and the
window one.

**State first, the URL following.** A new focused tab is written as a real
navigation (`goto` without `reset` — the routes swap nothing, the focus
and scroll stay):

- a new history entry when a `navigation` intent made it
  (`IntentActionSpec.history`: `tab_open`, `tab_select`, `view_show`,
  `project_activate`, `path_open`, …; `Frontend.take_location_push`), or
  when another intent marks it for history (`Frontend.mark_location_push`:
  showing a terminal an editor tab holds, another project's included, and
  moving a terminal into the editor);
- in place for anything else — a close, a deletion, a load.

One write at a time: none while a navigation is under way (a `goto` then
would abort it, and a replace landing before an earlier push would eat the
entry before it), the latest state written once it ends, a push if any
navigation intent asked for one meanwhile.

**The URL moving** — back, forward, a reload, a pasted link, a link
clicked — is applied as `zzz <path>` would be: the tab selected where it's
open in the active group, else opened as a preview (a terminal's tab is
found in any group of the shown workspace, and opens permanent —
./terminals.md § Terminal tabs); `/` beside open tabs selects home's tab.
The browser's back and forward are the one history. A bare `/files`,
`/chats`, or `/projects` isn't a location but a request: it shows that view
in the sidebar, then the URL is rewritten in place to the location.

**Links.** The dashboard is `data-sveltekit-reset="false"`, so a plain
link's navigation keeps the panes' scroll too. Most links call their
intent rather than navigating, the URL following:

- to a view (`create_view_link_onclick`: the logo, the rail's pages and
  settings, the prompt list, home's links to about and its sections, the
  status bar's jobs, a file's prompt references)
- to a sidebar view (`create_sidebar_link_onclick`: home's chats, the
  prompts tutorial's chats link, the project list's and the explorer's
  projects links)
- to a chat (`create_chat_link_onclick`, its input asking for the focus)
- to a model's or provider's tab (`create_tab_link_onclick`: `ModelLink`,
  `ProviderLink`)

The rest (a few in prose, the model menu's link) navigate, the URL applied
as above. The intent links' hrefs, and the model menu's, carry the window's
project (`to_tab_href`, `to_view_href`), so a modified click's new browser
tab opens in it; the prose links' are bare paths.

**`view_show`** shows a page in a tab — a prompt by its id, home only
beside other tabs — or goes to a page outside the workbench (about, tabs);
from about, tabs, or a page not found, `view_show`, `tab_open`, and
`path_open` go to the tab they opened, which would otherwise open out of
sight; the sidebar's views are `sidebar_toggle`'s, a chat's tab
`tab_open`'s. The chat and prompt lists highlight the focused tab's
(`Chats.selected_id`, `Prompts.selected_id`), none while anything else is
focused.

## The status bar

The status bar holds, left to right:

- the sidebar's toggle
- the project switcher (the active project, its popover the open projects,
  `ProjectList`)
- the notice about the URL's project, when the window didn't switch to it
  (`Projects.url_notice`)
- the active project's git status (`StatusBarGit` — a checkout's, or a
  registry's focused entry, polled alone through `project_status`'s `key`
  while shown and the tab visible, so a big registry's other entries cost
  nothing, a click reading it again)
- the count of unfinished jobs, queued or running
- the recorder, from a recording's start until it's saved, then what went
  wrong, if anything did (`RecorderIndicator`)
- the connection (`StatusBarConnection`, with a reconnect button once the
  server closed this socket as the account's oldest over the limit, which
  never reopens on its own)
- the panel's toggle, with the count of running terminals
- the auxbar's toggle

## Panes

Each pane shows and hides by its intent (`nav_toggle`, `sidebar_toggle`,
`auxbar_toggle`, `panel_toggle`). The sidebar, the auxbar, and the panel
(`Workspace.panes`) each sit beside a `PaneSplitter` — a focusable
separator a drag or the arrow keys along its axis resize (Shift for a
bigger step, Home and End to the bounds, a double click back to the
initial size): a side pane's width, the panel's height. A drag previews
its size in the component (`PaneSizing`) and calls `pane_resize` only as it
ends, so the recent intents hold one entry per resize; the workspace
clamps each size to `PANE_SIZES`.

The three share one focus model (`create_pane_focus`): showing a pane
doesn't itself move the focus (a gesture that shows a sidebar view,
§ Views and the rail, or a terminal asks for it), and a pane hiding with
the focus in it gives the focus back to where it came from, else blurs it.
The panes' visibility and sizes persist with the workspace.

## The workspace

The window's layout is its project's: `app.workspace` (`Workspace`,
`workspace.svelte.ts`) is the active project's, one per open project in
`app.workspaces` (`Workspaces`), plus one for the window with no project
active (`Workspaces.unscoped`). It holds the panes' visibility and sizes,
the sidebar's view, the file views' details drawer and diff layout, the
explorer's mode and its tree's expanded folders and active row, the
panel's shown terminal, and the editor area's groups (`EditorGroup`) with
their tabs — so switching project (`project_activate`) swaps all of it,
tabs included. The tutorial flags and the palette stay `Ui`'s, the app's.

- **Hidden** — a hidden project's tabs still hold their files, and the tab
  intents reach a hidden group by its id; `app.editor.groups`
  (`EditorArea`) is every open workspace's, which a file's holds
  (`has_file_tab`), a rename, and a delete follow.
- **New** — a newly opened project's workspace starts as a copy of the
  shown one's layout.
- **Parked** — a closed project's is kept as JSON (`Workspace.to_json`,
  its groups' tabs by address with their view state) and its cells
  disposed, so its tabs let go of their files — a draft stays, dormant —
  and reopening the project restores it: tabs (each with its markdown
  mode, compare, caret, and scroll), selection, layout, and its explorer
  tree's expanded folders and active row; its groups' closed-tab stacks
  aren't kept. A rename follows a parked tab
  (`Workspaces.move_parked_path`); a file deleted while its project is
  closed comes back struck through, its body saying the file is gone, as a
  chat deleted meanwhile does.

### Saved workspaces

Each workspace — the window's with no project too — is saved for the
account in the daemon's database (`workspace_save`, the `zzz_workspace`
table, one per account and root) and resumed on the next load
(`workspace_load`).

- **Resuming** — persistence starts with the first session load
  (`Workspaces.start_persistence`, when the account is known): every
  workspace open then resumes, and each made later as it's made — a
  project's open waits for its resume (`Workspaces.resumed`), so what
  `zzz <path>` opens lands in it, and the URL is applied only once no
  resume is pending (`Workspaces.resuming`, `LocationSync`), its location
  winning over the snapshot's selected tab. A resumed snapshot replaces
  the workspace whole.
- **Versions** — a snapshot saved at an older `WORKSPACE_SNAPSHOT_VERSION`,
  or that doesn't parse, is dropped, not migrated
  (`workspace_snapshot.ts`).
- **A failed load is never saved over** — a workspace whose load failed,
  or that a newer version saved, isn't saved over what it couldn't read,
  until a later session load (a reconnect's) retries it, or the project's
  close and reopen does — applying the saved one only if the workspace
  hasn't changed since (its tabs' caret and scroll aside, which a hiding
  view writes; the URL's own tab, opened meanwhile, counts as a change),
  else keeping it and saving it over.
- **What a snapshot holds** — it leaves out chat tabs (chats are page
  memory, so they'd come back dead) and keeps the panel's terminal and
  each terminal tab by its daemon `terminal_id`, bound again only if that
  terminal still runs (a terminal tab whose terminal ended resumes saying
  so, one restarted here is kept by its last id even if the restart
  failed, one that never had a `terminal_id` is left out); a file gone
  since resumes struck through, as a parked tab does.
- **Saving** — saves are debounced (`WORKSPACE_SAVE_DEBOUNCE`, 1 s after
  the last change, a component — `WorkspaceSync` — watching each workspace
  in an effect of its own), skipped when nothing moved, one root's sent
  one after another, sent at once as a project closes and as the page
  hides (the shown tabs' caret and scroll taken first), and not sent over
  `WORKSPACE_DATA_MAX_BYTES` (1 MiB). The last save wins: windows don't
  coordinate, so two on one project overwrite each other's.

### One project per window

The window shows one project: the explorer's roots are the app directory,
the scoped directories, and the active project's root alone
(`Diskfiles.explorer_roots`); the panel lists the terminals the active
project's root holds and those of no open project, but for those an editor
tab shows (`Terminals.listed`, ./terminals.md); new terminals start in the
active project.

### The project in the URL

The URL names the window's project: `?project=` is its root, `~/`-relative
under the daemon's home, without the trailing slash (`?project=~/dev/zzz`;
`project_url.ts`), written with the location by `LocationSync`.

- **A change of the param** — a load, back or forward, a pasted link —
  switches the window, before its location is applied: to the open project
  it names, or — when the page loaded with it — to one it opens first, as
  `?open=` opens one (the param then follows the opened project's root).
- **A project not open**, reached by back or forward (closed since, say),
  isn't reopened on its own: the status bar offers it
  (`Projects.url_notice`, a "reopen" button calling `path_open`), since a
  reopen is the daemon's and every window sees it; the entry keeps naming
  it and its location, so the reopen switches in place and lands on that
  location. A refused one is said there too, the param rewritten in place
  to the window's project, which it keeps either way. A notice lasts until
  the window's project moves; an offer ending without a switch —
  dismissed, or a refused reopen — rewrites the entry in place to the
  window's project.
- **History** — a switch with a gesture behind it (`project_activate`,
  showing another project's terminal, `path_open`) is a new history entry;
  one without (the first project of a load, the next after a close) and a
  link dropping the param rewrite the current entry: a change nobody asked
  for only names where the window already is.
- **`?open=`** — a load with it (what `zzz <path>` lands on) opens what it
  names, its writes replacing that entry, so a reload never opens it
  again.

## The keymap

The global chords are data (`KEYMAP` in `keymap.ts`): each binding is a
chord, the intent it calls, the label the UI shows, and where it applies
(`when`). One handler (`handle_keymap_keydown`) runs them in the capture
phase on `window`:

| chord | intent | applies |
| --- | --- | --- |
| Ctrl+K, Ctrl+Space | `palette_toggle` | anywhere but a terminal taking keys |
| Ctrl+B | `sidebar_toggle` | anywhere but a terminal taking keys |
| Ctrl+J | `panel_toggle` | anywhere but a terminal taking keys |
| Ctrl+Q | `tab_close` with no tab (the active group's selected one) | anywhere but an editable element (any `input`, a checkbox included) or a terminal taking keys |
| Ctrl+Shift+Q | `tab_reopen_closed` | anywhere but an editable element (any `input`, a checkbox included) or a terminal taking keys |
| Ctrl+backslash | `group_split` | anywhere but a terminal taking keys |
| Ctrl+1, Ctrl+2, Ctrl+3 | `group_focus` (the first three groups) | anywhere but a terminal taking keys |
| Ctrl+S, Cmd+S | `file_save` (the active group's selected file tab) | anywhere but a terminal taking keys |
| backtick, `~` | `nav_toggle`, `auxbar_toggle` | anywhere but an editable element (any `input`, a checkbox included) or a terminal taking keys, and only without Ctrl, Alt, or Meta (AltGr typing the symbol aside) |
| Ctrl+backtick | `terminal_toggle` | anywhere, a terminal included |

- **Ctrl+backtick** is the one chord a terminal yields, which
  `TerminalView` passes to its emulator as the host's `pass_key`
  (`is_terminal_yield_key`).
- **Ctrl+S** waits out a modal dialog. It's left to an editor that saves
  itself (`is_save_shortcut_target`, a prompt part's file), and to the
  browser off the workbench or with no file tab selected (a file tab whose
  view doesn't edit, an image's or audio's, takes it and saves nothing).
- **Ctrl+1, 2, 3** are left to the browser's tab switch off the workbench,
  with fewer than two groups, or naming a group past the last.
- **Matching** — a symbol's Shift is part of its character and a letter's
  is matched exactly; no chord acts on a key an input method holds.
- **Under a modal dialog** the palette's, the terminal's, and the tab
  chords are swallowed and do nothing — the palette won't stack on it, the
  inert page would refuse the terminal's focus, and a tab chord would act
  behind it — while the pane toggles still act; the group chords wait it
  out as the tab chords do.
- **Off the workbench** (about, `/tabs`, a page not found) the tab chords
  and the split are swallowed and do nothing too: the editor area is
  hidden there, and a close or reopen would act on tabs out of sight.

The palette shows each command's chords from the same table, as the panes'
buttons do in their titles.

## Editor groups

Editor groups sit side by side in a row (`EditorAreaView`), each its share
of the width (`EditorGroup.size`, the shares summing to 1), with a
splitter between each two (`group_resize`).

- **Splitting** (`group_split`, Ctrl+backslash or a tab's menu) opens the
  tab — the selected one by default — in a new group to the right, as VS
  Code does, so it then shows in both: a file in two groups is one cell
  and one draft, and closing a tab asks about the draft only for its last
  tab. A group with no tab doesn't split.
- **The active group** (`Workspace.active_group`) is where tabs open, what
  the tab intents address by default, what the URL names, and the one
  whose view alone takes the page's markdown mode chords; a pointer or the
  focus coming into a group makes it active (`group_focus`).
- **Moving a tab** — a tab dragged onto another group's strip or view
  moves there with its view state (`tab_move` with `to_group`), an address
  shown there already selecting that tab instead.
- **Closing** — a group closes with its last tab — unless it's the only
  one — its share and closed-tab stack going to its neighbor, the stack on
  top.
- **Saved** — a saved workspace keeps the row; a group of only chat tabs
  resumes as none.

## Tabs

A group's tabs are `EditorTab` cells (`Workspace` → `EditorGroup` →
`EditorTab`; `EditorArea.active_group` is the shown workspace's active
group), VS Code style, each addressed by a tagged address (`TabAddress`):
`{kind: 'file', path}`, `{kind: 'chat', id}`, `{kind: 'terminal', id}`, or
`{kind: 'view', view, id?}`. What a kind holds, asks before closing, and
shows — its body, its strip label and markers, its context menu — is the
kind registry's (`EDITOR_TAB_KINDS` in `editor_tab_kinds.ts`, the
components in `editor_tab_views.ts`).

- **Addressing** — the tab intents address a group by its id (`group`, the
  active one when omitted; an unknown id refuses `not_found`). An address
  has at most one tab in a group.
- **Preview and permanent** — a single click opens a reusable _preview_
  tab; editing or an explicit open promotes it to permanent, as a send
  promotes a chat's (`EditorArea.handle_modified`).
- **Order, history, and reopening** — tab order, recent-tab history, and
  reopen-closed-tab state live on the group. Reopening a closed tab skips
  (and drops) entries whose address is open again and reopens the next, as
  a permanent tab, like VS Code's "reopen closed editor". Closing all tabs
  pushes them onto the reopen stack above the earlier closed ones
  (reopening one by one restores their order); the stack keeps the 50 most
  recent.
- **Back and forward** are the browser's: the URL names the focused tab
  (§ Locations and the URL), so its history is the one history of the tabs
  visited.

By kind:

- **File** — its body picks a viewer by content kind (`DISKFILE_VIEWERS`).
  What a file's tab shows, the question a draft's last tab asks before
  closing, and a tab whose file isn't here are ./files.md (§ File views,
  § Closing a file's tab, § A tab with no file). A file tab without the
  backend's filesystem says so in its body, and the other kinds still show.
- **Terminal** — a terminal's tab is its one view, always permanent and in
  at most one group: ./terminals.md § Terminal tabs.
- **View** — one of the editor's views (`EditorViewName` — not the
  sidebar's files, chats, and projects, nor about and tabs, outside the
  workbench), its `id` naming a prompt by its Uuid or a model or provider
  by its name (`VIEWS`' `id`), which `tab_open` checks
  (`to_view_tab_id_error`). Each prompt has its own tab
  (`{view: 'prompts', id}`, the prompt list beside it).
- **Chat** — like a view, it holds nothing and asks nothing before
  closing.

A chat, prompt, model, or provider that isn't there opens a tab saying so;
a deleted chat's or prompt's tabs close (`EditorArea.remove_address`), and
a parked tab whose chat or thing is gone reads struck through. A chat or
prompt made on purpose (a "new" button, a duplicate) opens pinned
(`Chats.show`, `Prompts.show`).

## The command palette

Ctrl+K or Ctrl+Space opens the command palette (`CommandPalette`, the
`palette_toggle` intent) from anywhere, a text field included (not while an
input method holds the key), but a terminal view taking keys, which keeps
both chords (a shell's kill-line and NUL), and not over another modal
dialog; inside it, either chord, Escape, or a click outside closes it —
through the dialog's own close, which returns the focus, as does
`palette_toggle {show: false}` from code.

**Commands.** It lists the commands the app's state can fill the input of
(`create_palette_commands`); a command with nothing to act on is left
out, and so is one for what is current already, such as the view shown:

- the selected tab's close, pin, reveal, rename, save, compare and the
  diff's layout, split, and markdown modes; reopen when there's a closed
  tab; a focus for each other editor group — none of these off the
  workbench, where the tabs are hidden
- the explorer's other mode, the panels, the details drawer
- the terminals: a new one, each preset, each terminal to show or to move
  between the panel and the editor
- "collapse all folders", or "expand all folders" once nothing is expanded
  (tree commands that aren't intents — expanded folders are view state)
- the other open projects (`project_activate`)
- the views but the one shown where it lives — the sidebar's, the selected
  tab's, not the URL's (`view_show`, `is_view_shown`)

**Filtering and running.** Typing filters by the label — a match at its
start first, then at a word's start, then inside a word — and the recently
used lead (`recent_intents`). Focus stays in the input, which names the
active command by `aria-activedescendant`; a press anywhere on the palette
but the input leaves it there, and a new query or a switch of what it
lists starts the list at the top; Up and Down move it, Enter or a click
runs it, after closing the palette, so the command acts on the page as it
was and lands in the recent intents after the close.

**Go to a file.** "go to a file" switches the palette, still open, to the
indexed files by path — under the explorer's roots
(`Diskfiles.explorer_roots`: the app directory, the scoped directories,
the window's project), the home directory as `~`, a match at a name's
start first — at most `PALETTE_FILES_MAX` of them with a count of the
rest; one opens in a preview tab unless the active group has it open
already (`tab_open`), and Backspace in an empty filter goes back to the
commands.

`Picker`'s filter input names its active item the same way
(`SortableList`'s `listbox`), and the file picker's rows stay out of the
Tab order, the filter input keeping the focus.

## Known limitations

- **Saved workspaces** — the last save wins: windows don't coordinate, so
  two on one project overwrite each other's layout. Chat tabs aren't
  saved, and a snapshot from another version of the schema is dropped, not
  migrated (§ Saved workspaces)
- **A parked workspace forgets its closed tabs** — a closed project's
  workspace keeps its tabs and layout but not its groups' reopen stacks
  (§ The workspace)
