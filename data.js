// ── Backup, restore, and bringing files in ────────────────────────────────────
//
// Three kinds of JSON can be brought in, and the app tells them apart by shape:
//   - a backup made by this app (or a raw copy of its saved data)
//   - Intune's permission IDs: GET /deviceManagement/resourceOperations
//   - roles from a tenant:     GET /deviceManagement/roleDefinitions, or for Windows 365
//                              GET /roleManagement/cloudPC/roleDefinitions
// What the last two mean is worked out in intune.js.

// ── Recognising what a file is ────────────────────────────────────────────────
function detectImport(data) {
  if (!data || typeof data !== 'object') return 'unknown';
  const looksLikeRoles = list => Array.isArray(list) && list.some(r => r && typeof r === 'object' && Array.isArray(r.permissions) && 'name' in r);
  if (!Array.isArray(data) && data.app === 'intune-rbac-designer' && Array.isArray(data.roles)) return 'backup';
  if (!Array.isArray(data) && looksLikeRoles(data.roles)) return 'backup';   // a raw copy of this app's saved data
  if (Array.isArray(data) && data.length && looksLikeRoles(data)) return 'backup'; // the oldest saved format

  const list = asList(data);
  if (list.length && list.every(x => x && typeof x.actionName === 'string' && ('resourceName' in x || 'resource' in x))) return 'resourceOperations';
  if (list.length && list.some(x => x && typeof x.displayName === 'string' && ('rolePermissions' in x || 'permissions' in x))) return 'roleDefinitions';
  // What PowerShell writes for things it didn't go into (see readRoleDefinitions)
  if (list.some(x => typeof x === 'string' && /^(@\{|System\.)/.test(x))) return 'cut';
  return 'unknown';
}

const CUT_SHORT = `<strong>This file was cut short,</strong> so the permissions in it can't be read and nothing was imported.
  It happens when PowerShell's ConvertTo-Json isn't told how deep to go. Export the file again with one of the commands below, or add <em>-Depth 10</em>.`;

// The text of a file. Usually that is UTF-8, but Windows PowerShell writes UTF-16 with ">" and, with
// a plain Set-Content, the PC's own code page. Which one it was can't be told from the file, so it is
// read as Western European and `guessed` says that the names need a look.
async function readTextFile(file) {
  const bytes  = new Uint8Array(await file.arrayBuffer());
  const decode = (encoding, options) => new TextDecoder(encoding, options).decode(bytes);
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return { text: decode('utf-16le'), guessed: false };
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return { text: decode('utf-16be'), guessed: false };
  try { return { text: decode('utf-8', { fatal: true }), guessed: false }; }
  catch { return { text: decode('windows-1252'), guessed: true }; }
}

function parseJson(text) {
  return JSON.parse(String(text).replace(/^﻿/, '').trim());
}

// ── Backup and restore ────────────────────────────────────────────────────────
function buildBackup() {
  return {
    app: 'intune-rbac-designer',
    kind: 'backup',
    version: SAVE_VERSION,
    exportedAt: new Date().toISOString(),
    catalogDate: CATALOG_DATE,
    groups: groups.map(g => ({ id: g.id, name: g.name, collapsed: !!g.collapsed })),
    roles: roles.map(serializeRole),
  };
}

function saveBackupFile() {
  downloadFile(`Intune-RBAC-Designer-backup-${todayStamp()}.json`, JSON.stringify(buildBackup(), null, 2));
  showToast('Backup saved.', 'success');
}

// A backup is someone else's file as far as the app is concerned: everything in it goes
// through the same checks as saved data (see reviveRole), and ids are never taken on trust.
function readBackup(data) {
  const revived = reviveAll(data);
  return {
    exportedAt: !Array.isArray(data) && typeof data.exportedAt === 'string' ? data.exportedAt : null,
    groups: revived.groups,
    roles: revived.roles,
    skipped: revived.skipped,
  };
}

// `role` as it was before a change, with the edits made to it since then. `changed` is a copy of what
// the change made of it, and `now` what has become of that.
function withEditsSince(role, changed, now) {
  const items = (was, then, since) => {
    const had = new Set(then), has = new Set(since);
    return [...new Set([...[...was].filter(x => has.has(x) || !had.has(x)), ...[...has].filter(x => !had.has(x))])];
  };
  // A field goes back to what it was unless it has been edited. In a list, that is up to each entry.
  const carry = (was, then, since, fields) => ({
    ...was,
    ...Object.fromEntries(fields.map(f => [f, Array.isArray(was[f]) ? items(was[f], then[f], since[f]) : then[f] === since[f] ? was[f] : since[f]])),
  });

  const notes = { ...role.notes };
  Object.keys({ ...changed.notes, ...now.notes }).forEach(key => {
    if (changed.notes[key] === now.notes[key]) return;
    if (now.notes[key]) notes[key] = now.notes[key]; else delete notes[key];
  });
  const find = (from, a) => from.assignments.find(x => x.id === a.id);
  const assignments = role.assignments.filter(a => find(now, a) || !find(changed, a)).map(a => {
    const then = find(changed, a), since = find(now, a);
    return then && since ? carry(a, then, since, ['name', 'description', 'adminGroups', 'scopeGroups', 'scopeTags']) : a;
  }).concat(now.assignments.filter(a => !find(changed, a) && !find(role, a)));
  return {
    ...carry(role, changed, now, ['name', 'description', 'groupId', 'reviewed', 'unlisted', 'unknown']),
    permissions: new Set(items(role.permissions, changed.permissions, now.permissions)),
    notes, assignments,
  };
}

// Makes a change to many roles at once, and returns a function that takes it back. That undoes
// what the change did and nothing else: whatever was made or edited since then stays.
function undoable(change) {
  const before = { roles: roles.slice(), groups: groups.slice(), active: activeRoleId };
  change();
  const after = { roles: roles.slice(), groups: groups.slice(), active: activeRoleId };
  // The roles that took the place of an earlier one, as they are now
  const copies = new Map(after.roles.filter(r => !before.roles.includes(r) && before.roles.some(b => b.id === r.id)).map(r => [r, {
    ...r, permissions: new Set(r.permissions), notes: { ...r.notes }, assignments: structuredClone(r.assignments),
  }]));
  searchQuery = ''; filterMode = 'all';
  saveState();
  render();
  revealActiveRole();

  return () => {
    // `now` without what the change brought in, and with what it took out back in its old place
    const takeBack = (now, was, became, wanted = () => false) => {
      const kept = now.filter(x => was.includes(x) || !became.includes(x) || wanted(x));
      const back = was.filter(x => kept.includes(x) || !became.includes(x));
      return [...back, ...kept.filter(x => !back.includes(x))];
    };
    const replaced = new Map(roles.filter(r => copies.has(r)).map(r => [r.id, r]));
    roles = takeBack(roles, before.roles, after.roles).map(r => {
      const now = replaced.get(r.id);
      if (!now) return r;
      // They are compared by name. An ID can have got another one since, and that isn't an edit, so
      // it has to go by the same name in all three.
      const three = [r, copies.get(now), now];
      const names = Object.assign({}, ...three.map(x => Object.fromEntries(Object.entries(x.live?.actions || {}).filter(([, key]) => key))));
      three.forEach(x => recognise(x, names));
      return withEditsSince(...three);
    });
    // A folder that came with the change stays if something has been put in it since. (One from a
    // backup made here has the ID of a folder that is coming back, and isn't needed for that.)
    groups = takeBack(groups, before.groups, after.groups,
      g => !before.groups.some(b => b.id === g.id) && roles.some(r => r.groupId === g.id));
    roles.forEach(r => { if (!groups.some(g => g.id === r.groupId)) r.groupId = null; });
    // Back to the role that was open, unless another has been opened since
    if (activeRoleId === after.active || !getActiveRole()) activeRoleId = (roles.find(r => r.id === before.active) || roles[0])?.id || null;
    saveState();
    render();
    revealActiveRole();
  };
}

function restoreBackup(backup, mode) {
  const undo = undoable(() => {
    if (mode === 'replace') {
      groups = backup.groups;
      roles  = backup.roles;
    } else {
      // Add alongside what is here: folders are matched by name, roles always arrive as new ones.
      // Only one role can stand for a live role in Intune, and the one already here keeps doing so.
      const folderFor = new Map(backup.groups.map(g => [g.id, ensureGroup(g.name).id]));
      const linked    = new Set(roles.filter(r => r.live).map(r => r.live.id));
      backup.roles.forEach(r => roles.push({
        ...r, id: uid(), groupId: folderFor.get(r.groupId) || null,
        live: r.live && !linked.has(r.live.id) ? r.live : null,
      }));
    }
    roles.forEach(role => recognise(role));   // the backup may be from before the IDs were loaded
    activeRoleId = (mode === 'replace' ? roles[0] : roles[roles.length - backup.roles.length])?.id || activeRoleId;
  });
  showToast(mode === 'replace'
    ? `Restored ${plural(backup.roles.length, 'role', 'roles')} from the backup.`
    : `Added ${plural(backup.roles.length, 'role', 'roles')} from the backup.`, 'success', { label: 'Undo', onClick: undo });
}

// ── "Backup and import" dialog ────────────────────────────────────────────────
function openDataDialog() {
  let open = true;
  const dialog = openDialog({
    eyebrow: 'Your data',
    title: 'Backup and import',
    size: 'lg',
    footer: '<button class="btn btn-secondary" data-close>Close</button>',
    onClose: () => {
      open = false;
      // The dialog element is shared, so its drop handlers must not outlive this dialog
      const box = document.getElementById('dialog-box');
      box.ondragover = box.ondragleave = box.ondrop = null;
      box.classList.remove('is-dragover');
    },
    body: `
      <section class="data-section">
        <h3>Save a backup</h3>
        <p>Everything in one file: roles, folders, descriptions, notes and planned assignments. Use it to keep a copy, move to another PC, or hand your design to a colleague.</p>
        <button class="btn btn-secondary" id="data-backup" ${roles.length ? '' : 'disabled'}>${icon(ICON.download, 15)} Save backup file</button>
      </section>

      ${stored(UNREADABLE_KEY) === null ? '' : `
      <section class="data-section" id="data-recover">
        <h3>Saved data that couldn't be read</h3>
        <p>When the app last started, some of what was saved on this PC couldn't be read. It was set aside rather than deleted. Save it as a file to keep it or to send to whoever supports this app, then remove it from here.</p>
        <div class="data-actions">
          <button class="btn btn-secondary" id="data-recover-save">${icon(ICON.download, 15)} Save it as a file</button>
          <button class="btn btn-ghost" id="data-recover-discard">Remove it</button>
        </div>
      </section>`}

      <section class="data-section">
        <h3>Bring in a file</h3>
        <p>A backup from this app, roles exported from Intune, or Intune's permission IDs. The app works out which it is. You can also drop a file anywhere on this window.</p>
        <div class="data-actions">
          <button class="btn btn-secondary" id="data-choose">${icon(ICON.upload, 15)} Choose a file</button>
          <button class="btn btn-ghost" id="data-paste-toggle" aria-expanded="false" aria-controls="data-paste">Paste text instead</button>
        </div>
        <div class="data-paste" id="data-paste" hidden>
          <textarea id="data-paste-text" rows="5" placeholder="Paste the JSON here" aria-label="JSON to import" spellcheck="false"></textarea>
          <button class="btn btn-secondary btn-sm" id="data-paste-go">Read pasted text</button>
        </div>
        <div id="data-result" role="status"></div>
      </section>

      <section class="data-section">
        <h3>Intune permission IDs</h3>
        <p>Intune refers to each permission by an internal ID. Your tenant can list them, and the app only needs that list once. Windows 365 roles don't need it.</p>
        <div id="data-graph-status"></div>
        ${HOW_TO_GET_IDS}
        <div class="data-actions"><button class="btn btn-ghost btn-sm" id="data-forget-ids" hidden>Forget these IDs</button></div>
      </section>`,
  });

  dialog.body.querySelector('#data-recover-save')?.addEventListener('click', () => {
    downloadUnreadable(stored(UNREADABLE_KEY) || '');
    showToast('File saved.', 'success');
  });
  dialog.body.querySelector('#data-recover-discard')?.addEventListener('click', () => {
    const kept = stored(UNREADABLE_KEY);
    forget(UNREADABLE_KEY);
    dialog.body.querySelector('#data-recover').remove();
    showToast('Removed.', '', { label: 'Undo', onClick: () => {
      if (kept !== null) persist(UNREADABLE_KEY, kept);
      if (open) openDataDialog();   // to have it offered there again
    } });
  });

  const result = dialog.body.querySelector('#data-result');
  const say = (html, kind = '') => {
    result.innerHTML = `<div class="data-message ${kind}">${html}</div>`;
    result.scrollIntoView({ block: 'nearest' });
  };

  function drawGraphStatus() {
    dialog.body.querySelector('#data-graph-status').innerHTML = graphStatusHtml();
    dialog.body.querySelector('#data-forget-ids').hidden = graphIdCount() === 0;
  }

  function offerBackup(backup) {
    const when = backup.exportedAt ? ` saved ${escHtml(formatDate(backup.exportedAt))}` : '';
    const summary = `<strong>Backup${when}</strong> with ${plural(backup.roles.length, 'role', 'roles')}${backup.groups.length ? ` in ${plural(backup.groups.length, 'folder', 'folders')}` : ''}.${backup.skipped ? ` ${plural(backup.skipped, 'entry', 'entries')} in the file couldn't be read and will be skipped.` : ''}`;
    if (!backup.roles.length) { say(`${summary} There is nothing in it to restore.`, 'warn'); return; }
    say(`${summary}
      <div class="data-actions">
        ${roles.length ? '<button class="btn btn-primary btn-sm" data-restore="merge">Add to my roles</button><button class="btn btn-secondary btn-sm" data-restore="replace">Replace my roles</button>'
                       : '<button class="btn btn-primary btn-sm" data-restore="replace">Restore</button>'}
      </div>`);
    result.querySelectorAll('[data-restore]').forEach(btn => {
      btn.addEventListener('click', () => { closeDialog(); restoreBackup(backup, btn.dataset.restore); });
    });
  }

  function takeIds(data, source) {
    const read  = readResourceOperations(data);
    const found = Object.keys(read.ids).length;
    if (!found) { say("That looks like Intune's permission list, but none of its entries matched a permission this app knows.", 'error'); return; }
    const kept = addGraphIds(read, source);
    if (recogniseAll()) render();
    drawGraphStatus();
    say(`<strong>Permission IDs loaded.</strong> Matched ${found} of the ${asList(data).length} entries in the file.
      ${kept ? '' : ' They couldn\'t be saved, though, so they are gone when you close this window.'}
      ${read.incomplete ? ' The file says more pages follow; load those too to get the rest.' : ''}
      You can now use <em>Create in Intune</em> on any role, or bring in a roleDefinitions export.`, 'ok');
  }

  function offerRoleDefinitions(data) {
    const all  = readRoleDefinitions(data);
    const defs = all.filter(d => !d.cut);
    if (!all.length) { say('No roles were found in that file.', 'error'); return; }
    if (!defs.length) { say(CUT_SHORT, 'error'); return; }
    if (!graphIdCount() && defs.some(d => d.service === 'intune')) {
      say("<strong>These are roles exported from Intune.</strong> To read them the app first needs Intune's permission IDs. Load those (see below), then choose this file again.", 'warn');
      return;
    }
    if (recogniseAll()) render();   // reading Windows 365 roles teaches the app their IDs

    const plans = defs.map(importPlan);
    const about = (def, { action, role }) => {
      const drift = action === 'refresh' ? countLiveDrift(role.live, def) : 0;
      const unlisted = unlistedIds(def.actions).length;
      return [
        plural(Object.keys(def.actions).length, 'permission', 'permissions') + (unlisted ? `, ${unlisted} not in this app's list` : ''),
        action === 'refresh' && (drift ? `${plural(drift, 'change', 'changes')} in Intune since you last imported it` : 'unchanged in Intune since you last imported it'),
        action === 'link' && 'will be linked to your role of the same name',
      ].filter(Boolean).join(' · ');
    };
    const known = plans.some(p => p.action !== 'add');
    say(`<strong>${plural(defs.length, 'role', 'roles')} found.</strong> Tick the ones to import.
      ${known ? 'Roles you already have are brought up to date: what changed in Intune comes in, and your own changes are kept.' : ''}
      ${hasMorePages(data) ? '<strong>The file says that more pages follow,</strong> so there may be roles that aren\'t in it. Load those too to get the rest.' : ''}
      ${all.length > defs.length ? `<strong>${plural(all.length - defs.length, 'more role was', 'more roles were')} left out,</strong> because the file doesn't have ${all.length - defs.length === 1 ? 'its' : 'their'} permissions in full.` : ''}
      <ul class="import-list">
        ${defs.map((d, i) => `<li><label>
          <input type="checkbox" data-index="${i}" ${d.builtIn ? '' : 'checked'}/>
          <span class="import-text">
            <span class="import-name">${escHtml(d.name)}${d.builtIn ? '<em>Built-in</em>' : ''}${d.service === 'windows365' ? '<em>Windows 365</em>' : ''}</span>
            <span class="import-meta">${escHtml(about(d, plans[i]))}</span>
          </span>
        </label></li>`).join('')}
      </ul>
      <div class="data-actions"><button class="btn btn-primary btn-sm" id="data-import-roles"></button></div>`);

    const go     = result.querySelector('#data-import-roles');
    const ticked = () => [...result.querySelectorAll('.import-list input:checked')].map(cb => defs[Number(cb.dataset.index)]);
    const count  = () => {
      const n = ticked().length;
      go.textContent = n ? `Import ${plural(n, 'role', 'roles')}` : 'Import';
      go.disabled = !n;
    };
    result.querySelector('.import-list').addEventListener('change', count);
    count();
    go.addEventListener('click', () => {
      const chosen = ticked();
      closeDialog();
      importRoleDefinitions(chosen);
    });
  }

  function showPaste(show) {
    dialog.body.querySelector('#data-paste').hidden = !show;
    dialog.body.querySelector('#data-paste-toggle').setAttribute('aria-expanded', String(show));
  }

  // Reads what was chosen, dropped or pasted, and offers what can be done with it
  async function takeFile(file) {
    const { text, guessed } = await readTextFile(file);
    if (!open) return;
    take(text, file.name);
    if (guessed) result.insertAdjacentHTML('beforeend', `<div class="data-message warn">This file isn't in UTF-8, so accented letters had to be guessed. If a name looks wrong, export the file again with <em>-Encoding UTF8</em>.</div>`);
  }

  function take(text, source) {
    let data;
    try { data = parseJson(text); }
    catch { say("That isn't valid JSON, so it can't be read. If you copied it, make sure you copied all of it.", 'error'); return; }
    try {
      const kind = detectImport(data);
      if (kind !== 'unknown') showPaste(false);   // it has served its purpose, and the answer goes below it
      if (kind === 'backup') offerBackup(readBackup(data));
      else if (kind === 'resourceOperations') takeIds(data, source);
      else if (kind === 'roleDefinitions') offerRoleDefinitions(data);
      else if (kind === 'cut') say(CUT_SHORT, 'error');
      else say("The file is valid JSON, but it isn't a backup from this app, a list of Intune roles, or Intune's permission IDs.", 'error');
    } catch (err) {
      // Whatever is wrong with the file, say so rather than leaving the dialog blank
      console.error(err);
      say("That file looks like the right kind, but something in it couldn't be read, so nothing was imported.", 'error');
    }
  }

  dialog.body.querySelector('#data-backup').addEventListener('click', saveBackupFile);
  dialog.body.querySelector('#data-choose').addEventListener('click', async () => {
    const file = await pickFile();
    if (file) await takeFile(file);
  });
  dialog.body.querySelector('#data-paste-toggle').addEventListener('click', () => {
    showPaste(dialog.body.querySelector('#data-paste').hidden);
    dialog.body.querySelector('#data-paste-text').focus();   // does nothing while it is hidden
  });
  dialog.body.querySelector('#data-paste-go').addEventListener('click', () => {
    const text = dialog.body.querySelector('#data-paste-text').value;
    if (text.trim()) take(text, 'pasted text');
  });
  dialog.body.querySelector('#data-forget-ids').addEventListener('click', () => {
    graphIds = { ids: {}, others: {}, loadedAt: null, source: '' };
    saveGraphIds();
    drawGraphStatus();
    say('Permission IDs forgotten.');
  });

  // Dropping a file anywhere on the dialog works too
  dialog.box.ondragover = e => { e.preventDefault(); dialog.box.classList.add('is-dragover'); };
  dialog.box.ondragleave = e => { if (!dialog.box.contains(e.relatedTarget)) dialog.box.classList.remove('is-dragover'); };
  dialog.box.ondrop = async e => {
    e.preventDefault();
    dialog.box.classList.remove('is-dragover');
    const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (file) await takeFile(file);
  };

  drawGraphStatus();
}
