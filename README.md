# Intune RBAC Designer

A local, zero-install app for designing Microsoft Intune custom RBAC roles. Run the Windows exe, or open `index.html` in any browser — no server, no installer, no accounts.

Built for Intune admins who need to think through role permissions before committing them in the portal, share designs with teammates, or document what each role actually does.

![The role editor: roles in folders on the left, and the permissions of the open role on the right](docs/screenshots/overview-light.png)

**On this page:** [Download](#download-for-windows) · [Getting started](#getting-started) · [What it does](#what-it-does) · [Working with your Intune tenant](#working-with-your-intune-tenant) · [Building the Windows app](#building-the-windows-app)

## Download for Windows

1. Go to the [latest release](https://github.com/Michael-Civitillo/intune-rbac-designer/releases/latest) and download **Intune-RBAC-Designer-…-win-x64.exe**.
2. Double-click it. That's it — nothing is installed and you don't need admin rights.

Good to know:

- **Starting takes 10–15 seconds.** The exe is a single portable file that unpacks itself each time it starts; a small "Starting…" window shows while it does.
- **Windows may warn you.** The app isn't code signed, so SmartScreen can show "Windows protected your PC". Choose **More info**, then **Run anyway**. Some organizations block unsigned apps entirely; if yours does, use the browser version below.
- **Your work is kept.** Roles are saved on your PC (under `%APPDATA%\Intune RBAC Designer`) and are there the next time you open the app, even if you move or re-download the exe.
- **Exports go to Downloads**, and the file is highlighted in Explorer when it's ready.
- **It stays offline.** The app makes no network connections.
- Windows 10 or 11, 64-bit.

---

## Getting started

1. **Start the app.** Run the [Windows exe](#download-for-windows), or download this repo and open `index.html` in Chrome, Edge or Safari. There is no `npm install`, no config and no account.
2. **Create a role.** Click **New role** for a blank one. The arrow next to it has more: **From a built-in role** copies one of Microsoft's roles for you to trim down, **Windows 365 role** starts one for managing Cloud PCs, and **Import from a file** brings in a backup or roles exported from Intune.
3. **Name it and say what it's for.** The name and a short description go at the top of the role. To group roles, make folders such as *Service desk* or *Windows* with the folder button next to **New role**, then drag roles into them.
4. **Tick the permissions it needs.** Click anywhere on a permission to tick it. Press `/` to search, and switch **All** to **Selected** to see only what the role grants.
5. **Read the markers under the role's name.** **to check** lists likely mistakes, most with a one-click fix. **new** lists permissions Microsoft has added since you last reviewed the role. **changes** lists what differs from the live role, if it came from Intune.
6. **Plan who gets it.** On the **Assignments** tab, record the admin groups, scope groups and scope tags. **Admin group access** then shows what each group ends up with.
7. **Share it.** **Export Excel** makes a workbook, **Export image** makes a picture of every role side by side, and **Create in Intune** writes a script that builds the role in your tenant, or updates it if it is already there.
8. **Keep a copy.** **Backup and import** saves everything to one file, and reads it back in on any PC.

Everything is saved automatically as you go.

---

## What it does

### Build a role

**Design roles visually** — Browse all 53 Intune permission categories (pulled from Microsoft Learn), check off the exact permissions each role needs, and see a live count as you go.

**Start from a built-in role** — Open the arrow next to **New role** and pick one of Microsoft's nine built-in roles (Help Desk Operator, Read Only Operator, and so on). You get an editable copy with the same permissions, ready to trim down.

<p align="center"><img src="docs/screenshots/built-in-roles.png" width="720" alt="Picking one of Microsoft's nine built-in roles as a starting point"></p>

**Windows 365 roles** — Custom roles for Cloud PCs are a separate kind of role in Intune, with permissions of their own. Choose **Windows 365 role** in the menu next to **New role** to get Microsoft's list of 107. Everything else works the same way: checks, comparing, exports and creating the role in your tenant.

**Describe and justify it** — Give each role a description, and add a note to any granted permission saying why the role needs it. Both travel with the summary and the Excel export, which makes change requests easier.

**Plan the assignments** — The **Assignments** tab records who would get the role and over what: Admin Groups, Scope (Groups) and Scope (Tags), named the way Intune's assignment wizard names them. A role can have several.

![The Assignments tab, with admin groups, scope groups and scope tags for each planned assignment](docs/screenshots/assignments.png)

**Organize with folders** — Group roles by team (Windows, macOS, Mobile, Security, etc.). Drag roles between folders or drop them into "No folder" to reorganize on the fly. Hover a folder to add a role to it, rename it, or delete it.

**Descriptions right in the list** — Every permission shows Microsoft's description under its name, and clicking anywhere on a row ticks it. Long descriptions fold to three lines with a **Show more**. Prefer a denser list? Switch **Descriptions** off and hover a permission to read its description in a tooltip instead.

**Search and filter** — Search matches permission names, descriptions and category names, highlights what it found, and opens the matching categories for you. Press `/` to jump to the search box and `Esc` to clear it. Switch from **All** to **Selected** to review just what a role grants.

![Searching for "password": matches are highlighted in permission names and descriptions across every category](docs/screenshots/search.png)

**Clone roles** — Duplicate an existing role as a starting point instead of building from scratch.

### Review it

**Checks** — The app points out likely mistakes: permissions to change something without the Read that lets an admin open it, requirements Microsoft states outright (for example, remote actions also need visibility of devices), roles that can change role assignments, deprecated permissions, half-finished assignments, and permissions saved by a newer version of the app that this one doesn't recognise. A pill on the role shows the count, most findings have a one-click fix, and nothing is ever blocked.

<p align="center"><img src="docs/screenshots/checks.png" width="640" alt="The checks for a role: two warnings, one with a one-click fix, and a note about high-impact permissions"></p>

**See what's new** — When Microsoft adds permissions, roles designed before then show a **New** marker with a filter for just those permissions. Decide whether the role needs them, then choose **Mark as reviewed**.

![The New filter, showing the two permissions Microsoft added since the role was last reviewed](docs/screenshots/whats-new.png)

**What an admin group can really do** — Roles are designed one at a time, but Intune adds up every role an admin holds. By default it also [merges permissions in the same category](https://learn.microsoft.com/intune/fundamentals/role-based-access-control/scope-tags#permission-behavior-across-role-assignments) and applies them under every scope tag involved, so a group that may only read apps at one site and manage them at another can manage them at both. **Admin group access** works this out from your planned assignments: what each group gets, where that is more than you planned, and which role it comes from. Pick several groups to see what someone in all of them can do. Intune's own report on this only covers roles that are already live.

<p align="center"><img src="docs/screenshots/admin-group-access.png" width="720" alt="Admin group access: a group holding two roles gets to create, delete and update apps under a scope tag where it was planned to only read them"></p>

**Compare roles** — Pick two or more roles and see them side by side, with a switch to show only where they differ. **Built-in role** adds one of Microsoft's, the closest match first, which is a quick way to find out whether you need a custom role at all. The comparison can be saved as an image, with or without what the roles have in common.

![Three roles compared side by side, showing only the permissions where they differ](docs/screenshots/compare.png)

**Who has a permission?** — Flip the question round: search for a permission such as *Wipe* and see every role that grants it. Click a role to open it at that exact permission.

<p align="center"><img src="docs/screenshots/who-has.png" width="720" alt="A search for lock, listing each matching permission and the roles that grant it"></p>

**Role summary** — Hit **Summary** on any role to get a quick overview: how many permissions are selected, how many categories they span, how many are high impact, plus the notes, checks and planned assignments.

<p align="center"><img src="docs/screenshots/summary.png" width="560" alt="The summary of a role: permission, category and high-impact counts, then the selected permissions by category"></p>

### Share it and keep it

**Undo instead of "Are you sure?"** — Deleting a role or folder happens straight away, with an **Undo** button in the notification that puts it back exactly where it was. Importing roles and restoring a backup can be undone too, and what you have done to your roles in the meantime stays.

**Export to Excel** — One workbook with a sheet per role, the planned assignments, what each admin group ends up with, what has changed in roles that are live in Intune, and a summary. Selected permissions are highlighted green and carry their notes, and every sheet can be filtered. Ready to share with your team or attach to a change request.

**Export comparison image** — Generate a side-by-side PNG of all roles showing which permissions each one has selected. Useful for reviews and documentation.

**Backup and restore** — **Backup and import** saves everything to one file, and brings a file back in either alongside your current roles or in place of them. Use it to move between PCs or hand a design to a colleague. Choose the file, or drop it onto the open dialog. A file is checked as it is read: anything in it the app can't understand is skipped and reported, never quietly dropped.

<p align="center"><img src="docs/screenshots/backup-import.png" width="720" alt="Backup and import, after choosing a backup file: the app says what is in it and offers to add or replace"></p>

**Create the role in Intune** — **Create in Intune** writes a PowerShell script, or the JSON for Microsoft Graph, that creates the role for you. It can also bring in the roles that already exist in your tenant. Both need Intune's internal permission IDs, which the app learns once from your tenant; see [Working with your Intune tenant](#working-with-your-intune-tenant).

**Update a role that is already live** — A role you import from Intune stays linked to the live one. Change it here, and the app lists what is different and writes a script that updates it. The script stops if somebody else has changed the role in the meantime, and asks before it saves anything.

<p align="center"><img src="docs/screenshots/update-in-intune.png" width="720" alt="Update in Intune: the changes made to a role since it was imported, above the PowerShell script that applies them"></p>

<p align="center"><img src="docs/screenshots/create-in-intune.png" width="720" alt="Create in Intune: a PowerShell script that creates the role, with the planned assignments listed as comments"></p>

### Everyday comforts

**Resizable sidebar** — Drag the right edge of the sidebar to make the role column wider or narrower. From the keyboard, tab to the edge and use the arrow keys. A name that is still too long shows in full when you point at it. The width is remembered between sessions; double-click the edge, or press Enter on it, to reset it.

**High-impact permission guardrail** — Permissions like *Wipe*, *Retire*, *Clean PC*, *Offboard*, *Reset passcode*, *Delete* on managed devices, both Remote Help *unattended control* permissions, and those that delete or roll back a Cloud PC carry a **High impact** badge. When you grant one, the app asks you to confirm before it's added. If you're sure you want to keep moving fast, tick "Don't show this warning again in this window" and the prompt is suppressed for the rest of the session.

<p align="center"><img src="docs/screenshots/destructive-warning.png" width="480" alt="The confirmation shown before a high-impact permission such as Wipe is added"></p>

**Dark mode** — Follows your system setting, including when it changes while the app is open, until you pick a theme yourself with the button at the top of the sidebar.

![The same editor in dark mode](docs/screenshots/dark-mode.png)

**Keyboard, screen readers and contrast themes** — Everything can be reached and used from the keyboard, with a clear outline on whatever has focus. Closing a dialog or menu puts you back on the button that opened it. Categories are headings a screen reader can jump between, and each checkbox is announced by its name, with the description after it. Windows contrast themes and the setting that turns animations off are both respected.

**Small screens** — On a narrow window the role list tucks into a slide-out panel and the role's header and toolbar rearrange to fit, down to phone width. In a short window, or zoomed in, the page scrolls as a whole, so the permissions stay within reach.

**Persists locally** — Everything saves automatically on your own machine. Your roles are there next time you open the app.

---

## How it works

Everything is vanilla HTML, CSS, and JavaScript. No frameworks, no build pipeline.

| File | What it does |
|---|---|
| `index.html` | App shell and layout |
| `styles.css` | Full token-based theming (light + dark) |
| `app.js` | All app logic — state, rendering, drag-and-drop |
| `permissions.js` | All 53 Intune permission categories and descriptions |
| `windows365-permissions.js` | The same for Windows 365 roles: 31 categories |
| `built-in-roles.js` | Microsoft's nine built-in roles, used as starting points |
| `assignments.js` | The Assignments tab |
| `checks.js` | The sanity checks and their rules |
| `review.js` | Summary, built-in role picker, compare view, "who has a permission?" |
| `access.js` | What an admin group can do, once all its roles are added up |
| `intune.js` | Reading roles exported from Intune, and writing the scripts that create or update them |
| `data.js` | Backup and restore, and bringing files in |
| `export-excel.js` | Excel export via SheetJS |
| `export-image.js` | Comparison PNG via html2canvas |
| `vendor/` | SheetJS and html2canvas, bundled so everything works offline |
| `desktop/main.js` | The Windows app's shell: a window around the same page |

The only dependencies are SheetJS and html2canvas. Both are checked in under `vendor/` (versions, licenses and checksums are in `vendor/README.md`), so nothing is loaded from a CDN and exports work offline.

The screenshots on this page are taken from made-up sample roles by `scripts/readme-screenshots.js`. After changing the UI, run it again to retake them all (it needs [Playwright](https://playwright.dev/) with Chromium).

---

To run the tests (Node.js 22 or newer, nothing to install):

```
node scripts/logic-test.js         # importing, merging, updating, exports
node scripts/powershell-test.js    # runs the generated scripts against a stand-in for Microsoft Graph
```

The second one uses whichever PowerShell it finds. GitHub Actions runs both on every push, with Windows PowerShell 5.1 as well as PowerShell 7.

---

## Building the Windows app

The exe is the same page wrapped in [Electron](https://www.electronjs.org/). You don't need to build it yourself: GitHub Actions does it on every push (`.github/workflows/windows-app.yml`), tests the result on a real Windows machine, and attaches the exe to the run under **Artifacts**.

**To publish a release**, no git is needed:

1. On GitHub, open **Actions → Windows app → Run workflow**.
2. Type the version, for example `1.1.0`, and run it.

A few minutes later the tested exe and its checksum are on a new release page, tagged `v1.1.0`. A version such as `1.2.0-beta.1` is marked as a pre-release, so the download link at the top of this page stays with the last full release. A version can only be released once; if it has been, the run stops and says so. Pushing a tag does the same thing, if you prefer:

```
git tag v1.1.0
git push origin v1.1.0
```

To build locally on Windows instead (Node.js 22 or newer):

```
npm ci
npm run dist        # writes dist/Intune-RBAC-Designer-<version>-win-x64.exe
npm start           # or just run the app without packaging it
```

The exe is unsigned. To remove the SmartScreen warning it needs a code-signing certificate, which electron-builder can use once you have one.

---

## Permissions data

The `permissions.js` file contains all Intune custom role permission scopes pulled directly from the Microsoft Learn documentation. Categories include Device Management, Mobile Apps, Managed Devices, Endpoint Security, Policy Sets, and 48 others.

**Last synced with Microsoft Learn: November 2026** (Intune service release 2611) — 255 permissions across 53 categories. Changes picked up in that sync:

- **Android Enterprise** — new *Manage zero touch enrollment* permission (2607). Access to the Google zero-touch portal no longer needs *Update app sync*.
- **Android Enterprise** — *Enrollment time device membership assignment* is now *Enrollment time device membership assignment for Android Enterprise*.
- **Remote Help app** — new *Windows unattended control remote sign-in* permission (2608).
- **Remote Help app** — *Unattended control* is now *Android unattended control*.

Permission names and descriptions are Microsoft's wording, so what you see here is what you'll look for in the Intune admin center. That includes a few quirks in *Remote tasks*, such as the trailing period on *Sync devices.* and *Get FileVault key.*

If Microsoft adds new permissions in a future update, edit `permissions.js` to add them — the rest of the app picks them up automatically. Give each new one an `added: "YYYY-MM-DD"` date and move `CATALOG_DATE` forward, and existing roles will flag it as **New** for review. If Microsoft renames one, add it to `PERMISSION_RENAMES` at the bottom of the same file: roles saved under the old name are carried over to the new one the next time the app loads.

The Windows 365 list in `windows365-permissions.js` comes from Microsoft's [Windows 365 role reference](https://learn.microsoft.com/windows-365/enterprise/role-based-access) (last synced December 2026: 107 permissions across 31 categories) and is kept up to date the same way.

The built-in roles in `built-in-roles.js` come from Microsoft's [built-in role permissions](https://learn.microsoft.com/intune/fundamentals/role-based-access-control/ref-built-in-roles) reference.

---

## Working with your Intune tenant

Intune identifies every permission by an internal ID, and Microsoft doesn't publish those IDs as a list. The app needs them to write a role Intune will accept, and to read roles exported from Intune. Your tenant can list them, and the app only needs that list once.

1. With an account that can read Intune role settings, get the list. In [Graph Explorer](https://developer.microsoft.com/graph/graph-explorer), run a GET request for `https://graph.microsoft.com/beta/deviceManagement/resourceOperations` and copy the response. Or in PowerShell:

   ```
   Connect-MgGraph -Scopes "DeviceManagementRBAC.Read.All"
   Invoke-MgGraphRequest -Method GET -Uri "https://graph.microsoft.com/beta/deviceManagement/resourceOperations" -OutputType Json | Set-Content resourceOperations.json -Encoding UTF8
   ```

2. In the app, open **Backup and import** and choose the file, or paste the text. The app matches each entry to its permission by name and tells you how many it matched.

From then on, **Create in Intune** on any role gives you a PowerShell script or Graph JSON. The script creates the role definition, unless a role of that name already exists. Assignments are still made in the admin center, and your planned ones are listed in the script as comments.

### Importing and updating roles

Export `https://graph.microsoft.com/beta/deviceManagement/roleDefinitions` the same way and bring that file in. You choose which roles to import. New ones arrive in an "Imported from Intune" folder. One with the same name as a role you designed in the app is linked to it instead of being added a second time.

A linked role shows **In Intune** under its name, or the number of **changes** made since the import. **Update in Intune** then writes a script that:

1. checks that the live role is still as you imported it, and stops if somebody has changed it since,
2. lists the changes and asks before saving them,
3. reads the role back to make sure they arrived, and
4. offers to save a fresh export, for you to bring back into the app.

Importing a role again brings it up to date: what changed in Intune comes in, and what you changed in the app is kept. If a role has permissions the app doesn't list, they are named, kept, and sent along with every update, and they count when roles are compared or exported.

To make another role instead of changing the live one, switch on **As a new role**. For the same tenant it needs a name of its own.

### Multi Admin Approval

If role changes need a second administrator's approval in your tenant, the script asks for a reason, sends the request and waits. Another administrator approves it in the admin center under **Tenant administration → Multi Admin Approval → Received requests**, and the script finishes the change. You can also close it, run it again later, and enter the request ID it gave you. If your account can't see the request, the script asks you to press Enter once it has been approved.

### Windows 365 roles

These need no permission IDs from your tenant to get started: Microsoft documents their pattern. To import existing ones, export `https://graph.microsoft.com/beta/roleManagement/cloudPC/roleDefinitions`. Reading them takes a permission of its own: sign in with `Connect-MgGraph -Scopes "RoleManagement.Read.CloudPC"`, or consent to that one in Graph Explorer. Importing them also teaches the app the exact IDs your tenant uses, and brings in Microsoft's own *Cloud PC Administrator* and *Cloud PC Reader* as starting points.

Nothing is sent anywhere by the app itself. It stays offline: you run the Graph requests, and you run the script.

---

## Local storage

Roles and folders are saved to `localStorage` under the key `intuneRbacRoles`. To back up your work or move it to another machine, use **Backup and import** in the sidebar: it saves one file and reads it back in.

The Windows app and the browser version each keep their own copy; they don't share roles. A backup file is how you move between them. Two browser tabs do share theirs, and keep up with each other.

If the storage is ever full, or the browser is set to keep sites from storing anything, a bar across the top says that your changes aren't being saved, and offers to save them as a backup file.

Data format is versioned — the app handles migrating from older saves automatically.

If saved data ever can't be read, the app says so when it starts, loads everything it can, and sets the original aside instead of overwriting it. **Backup and import** then offers it back as a file. If there is no room for that, nothing is saved over the original until you have saved it as a file and confirmed that you have it.

---

## License

Released under the [MIT License](LICENSE) © Michael Civitillo.
