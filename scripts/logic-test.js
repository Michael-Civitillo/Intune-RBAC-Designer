// Tests the parts of the app where a mistake would do harm without being seen: what an import
// keeps, what an update would change in a live role, and what the exports say.
//
//   node scripts/logic-test.js

const assert = require('assert');
const { loadApp } = require('./load-app');

const tests = [];
function test(name, fn) { tests.push([name, fn]); }

// ── A small tenant to import from ─────────────────────────────────────────────
const ID = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
// Every permission in the app's list, as a tenant would describe it, plus one the list doesn't have
const operations = loadApp().run(() => PERMISSIONS_DATA.flatMap(c => c.permissions.map(p => ({
  id: `Microsoft.Intune_${c.category.replace(/\W/g, '')}_${p.action.replace(/\W/g, '')}`,
  resourceName: c.category, actionName: p.action, description: p.description,
}))));
const EXTRA = { id: 'Microsoft.Intune_Brandnew_Read', resourceName: 'Brand new', actionName: 'Read', description: 'New.' };
const APPS = action => `Microsoft.Intune_Mobileapps_${action}`;
const roleDef = (n, name, ids, more = {}) => ({
  id: ID(n), displayName: name, description: 'As in Intune', isBuiltIn: false,
  rolePermissions: [{ actions: ids, resourceActions: [{ allowedResourceActions: ids, notAllowedResourceActions: [] }] }],
  ...more,
});

// An app that knows the tenant's permission IDs
function appWithIds(saved = {}) {
  const app = loadApp({ saved });
  app.run(ops => {
    const read = readResourceOperations({ value: ops });
    graphIds = { ids: read.ids, others: read.others, loadedAt: '2026-01-01T00:00:00Z', source: 'test' };
    saveGraphIds();
  }, [...operations, EXTRA]);
  return app;
}
const importInto = (app, ...defs) => app.run(value => { importRoleDefinitions(readRoleDefinitions({ value })); return lastToast.text; }, defs);
const first = app => app.run(() => ({ ...serializeRole(roles[0]), changes: liveChanges(roles[0]).map(c => `${c.kind} ${c.text}`) }));

// ── The permission lists ──────────────────────────────────────────────────────
test('both permission lists are complete and don\'t collide', () => {
  const r = loadApp().run(() => ({
    intune: [SERVICES.intune.categories.length, SERVICES.intune.total],
    windows365: [SERVICES.windows365.categories.length, SERVICES.windows365.total],
    distinct: PERM_INDEX.size,
  }));
  assert.deepStrictEqual(r, { intune: [53, 255], windows365: [31, 107], distinct: 362 });
});

test('every permission named in the code exists', () => {
  const missing = loadApp().run(() => [
    ...DESTRUCTIVE_PERMISSIONS,
    ...BUILT_IN_ROLES.flatMap(builtInKeys),
    ...[...READ_PAIRS].flatMap(([category, pairs]) => pairs.flatMap(p => [permKey(p.of || category, p.read), ...p.writes.map(a => permKey(category, a))])),
  ].filter(key => !PERM_INDEX.has(key)));
  assert.deepStrictEqual(missing, []);
});

test('what can wipe, reset or let go of a device asks first', () => {
  const asked = loadApp().run(() => ['Wipe', 'Retire', 'Clean PC', 'Offboard', 'Reset passcode'].filter(a => !isDestructive('Remote tasks', a)));
  assert.deepStrictEqual(asked, []);
});

// ── Saving and loading ────────────────────────────────────────────────────────
test('a second window takes over what the first one saved', () => {
  const app = loadApp({ saved: { intuneRbacRoles: { version: 4, groups: [], roles: [{ id: 'a', name: 'Shared', permissions: [] }] } } });
  const saved = app.run(() => {
    const other = JSON.parse(localStorage.getItem(STORAGE_KEY));
    other.roles.push({ id: 'b', name: 'Made in the other window', permissions: [] });
    localStorage.setItem(STORAGE_KEY, JSON.stringify(other));
    followOtherWindow();
    roles[0].name = 'Renamed here';
    saveState();
    // Clearing the site's data elsewhere must not empty this window too
    localStorage.removeItem(STORAGE_KEY);
    followOtherWindow();
    saveState();
    return { active: getActiveRole().name, names: JSON.parse(localStorage.getItem(STORAGE_KEY)).roles.map(r => r.name) };
  });
  assert.deepStrictEqual(saved, { active: 'Renamed here', names: ['Renamed here', 'Made in the other window'] });
});

test('a save the browser refuses breaks nothing, and is known about', () => {
  const app = loadApp();
  const r = app.run(() => {
    roles.push(makeRole({ id: 'a', name: 'A' })); saveState();
    const real = localStorage.setItem;
    localStorage.setItem = () => { throw new Error('QuotaExceededError'); };
    roles[0].name = 'B'; saveState();
    graphIds.ids['Mobile apps||Read'] = 'M_Read'; saveGraphIds();
    const during = [saveProblem, idsUnsaved];
    followOtherWindow();       // what is stored is older than what is here
    const kept = [roles[0].name, graphIds.ids['Mobile apps||Read']];
    localStorage.setItem = real;
    saveState();
    return { during, kept, after: [saveProblem, idsUnsaved], stored: [JSON.parse(localStorage.getItem(STORAGE_KEY)).roles[0].name, JSON.parse(localStorage.getItem(GRAPH_IDS_KEY)).ids] };
  });
  assert.deepStrictEqual(r, { during: ['full', true], kept: ['B', 'M_Read'], after: ['', false], stored: ['B', { 'Mobile apps||Read': 'M_Read' }] });
});

test('a window never saves over something it hasn\'t seen', () => {
  const app = loadApp();
  const r = app.run(() => {
    roles.push(makeRole({ id: 'a', name: 'A' })); saveState();
    const real = localStorage.setItem;
    localStorage.setItem = () => { throw new Error('QuotaExceededError'); };
    roles[0].name = 'Changed here'; saveState();
    localStorage.setItem = real;
    // Meanwhile there is room again, and another window makes use of it
    const other = JSON.parse(localStorage.getItem(STORAGE_KEY)); other.roles.push({ id: 'b', name: 'From the other window', permissions: [] });
    localStorage.setItem(STORAGE_KEY, JSON.stringify(other));
    followOtherWindow();
    roles[0].description = 'More'; saveState();
    return { problem: saveProblem, here: roles.map(r => r.name), stored: JSON.parse(localStorage.getItem(STORAGE_KEY)).roles.map(r => r.name) };
  });
  assert.deepStrictEqual(r, { problem: 'overtaken', here: ['Changed here'], stored: ['A', 'From the other window'] });
});

test('saved permission IDs follow a permission that was renamed', () => {
  const app = loadApp({ saved: { intuneRbacGraphIds: { ids: { 'Remote Help app||Unattended control': 'RH_Unattended', 'Mobile apps||Read': 'M Read; bad' }, others: {}, loadedAt: null } } });
  assert.deepStrictEqual(app.run(() => graphIds.ids), { 'Remote Help app||Android unattended control': 'RH_Unattended' });
});

test('a save from an earlier version loads as Intune roles', () => {
  const app = loadApp({ saved: { intuneRbacRoles: { version: 3, groups: [], roles: [{ id: 'a', name: 'Old', permissions: ['Mobile apps||Read', 'Gone||Read'] }] } } });
  const role = first(app);
  assert.strictEqual(role.service, 'intune');
  assert.deepStrictEqual(role.permissions, ['Mobile apps||Read', 'Gone||Read']);
  assert.strictEqual(role.live, undefined);
});

test('service, link and unlisted permissions survive saving, loading and a backup', () => {
  const app = appWithIds();
  importInto(app, roleDef(1, 'Apps', [APPS('Read'), EXTRA.id]));
  const before = first(app);
  assert.deepStrictEqual(before.unlisted, [EXTRA.id]);
  const again = loadApp({ saved: Object.fromEntries(app.store) });
  assert.deepStrictEqual(first(again), before);
  const restored = loadApp();
  restored.run(data => restoreBackup(readBackup(data), 'replace'), app.run(() => buildBackup()));
  assert.deepStrictEqual({ ...first(restored), id: '' }, { ...before, id: '' });
});

test('a hostile file can\'t smuggle anything in', () => {
  const role = loadApp().run(() => {
    const evil = "x'\n'@; Remove-Item C:\\ #";
    const r = reviveRole({ name: 'Bad', service: 'constructor', permissions: ['Windows 365: Roles||Read'], unlisted: [evil, 5, 'Microsoft.Intune_Ok_Read'],
      live: { id: '00000000-0000-4000-8000-000000000001', name: 'N', actions: { [evil]: 'a||b', 'Microsoft.Intune_Ok_Read': null }, readAt: evil } });
    const noLinks = [{ id: evil, actions: {} }, { id: ['00000000-0000-4000-8000-000000000001'], actions: {} }, 'x', { id: 5 }].map(live => reviveRole({ live }).live);
    return { service: r.service, permissions: r.permissions, unknown: r.unknown, unlisted: r.unlisted, actions: r.live.actions, readAt: r.live.readAt, noLinks };
  });
  assert.deepStrictEqual(role, {
    service: 'intune', permissions: [], unknown: ['Windows 365: Roles||Read'],   // not a permission an Intune role can have
    unlisted: ['Microsoft.Intune_Ok_Read'], actions: { 'Microsoft.Intune_Ok_Read': null }, readAt: null, noLinks: [null, null, null, null],
  });
});

// ── Importing roles ───────────────────────────────────────────────────────────
test('an import keeps the link, and permissions the list doesn\'t have', () => {
  const app = appWithIds();
  assert.strictEqual(importInto(app, roleDef(1, 'Apps', [APPS('Read'), EXTRA.id])), '1 role imported.');
  const role = first(app);
  assert.deepStrictEqual(role.permissions, ['Mobile apps||Read']);
  assert.deepStrictEqual(role.unlisted, [EXTRA.id]);
  assert.strictEqual(role.live.id, ID(1));
  assert.deepStrictEqual(role.changes, []);
});

test('importing again takes over changes from Intune and keeps the ones made here', () => {
  const app = appWithIds();
  importInto(app, roleDef(1, 'Apps', [APPS('Read'), APPS('Create'), APPS('Delete')]));
  // Here: add Update, drop Delete, reword the description
  app.run(() => { const p = roles[0].permissions; p.add('Mobile apps||Update'); p.delete('Mobile apps||Delete'); roles[0].description = 'Mine'; roles[0].notes['Mobile apps||Read'] = 'why'; });
  // In Intune, meanwhile: rename, add Assign and something unlisted, drop Create
  const toast = importInto(app, roleDef(1, 'Apps team', [APPS('Read'), APPS('Delete'), APPS('Assign'), EXTRA.id], { description: 'Theirs' }));
  assert.strictEqual(toast, '1 role brought up to date.');
  const role = first(app);
  assert.strictEqual(app.run(() => roles.length), 1);
  assert.strictEqual(role.name, 'Apps team');
  assert.strictEqual(role.description, 'Mine');
  assert.deepStrictEqual(role.permissions.sort(), ['Mobile apps||Assign', 'Mobile apps||Read', 'Mobile apps||Update']);
  assert.deepStrictEqual(role.unlisted, [EXTRA.id]);
  assert.deepStrictEqual(role.notes, { 'Mobile apps||Read': 'why' });
  assert.deepStrictEqual(role.changes, ['edit Description changed', 'add Mobile apps – Update', 'remove Mobile apps – Delete']);
});

test('a role designed here is linked to the live one of the same name, not duplicated', () => {
  const app = appWithIds();
  app.run(() => { roles.push(makeRole({ name: 'Kiosk Support', permissions: new Set(['Mobile apps||Read', 'Mobile apps||Update']) })); });
  assert.strictEqual(importInto(app, roleDef(7, 'kiosk support', [APPS('Read'), EXTRA.id])), '1 role linked to its live role.');
  const role = first(app);
  assert.strictEqual(app.run(() => roles.length), 1);
  assert.deepStrictEqual(role.unlisted, [EXTRA.id], 'an update must not strip what the app cannot show');
  assert.strictEqual(role.description, 'As in Intune', 'an empty description must not blank the live one');
  assert.deepStrictEqual(role.changes, ['edit Renamed from "kiosk support"', 'add Mobile apps – Update']);
});

test('built-in roles come in as unlinked copies, and undo puts everything back', () => {
  const app = appWithIds();
  importInto(app, roleDef(1, 'Mine', [APPS('Read')]));
  const state = app.run(() => roles.map(serializeRole));
  const undone = app.run(value => {
    let undo; const old = showToast; showToast = (_t, _k, action) => { undo = action.onClick; };
    importRoleDefinitions(readRoleDefinitions({ value })); showToast = old;
    const during = roles.map(r => [r.name, !!r.live]);
    undo();
    return { during, after: roles.map(serializeRole) };
  }, [roleDef(1, 'Mine v2', [APPS('Create')]), roleDef(2, 'Help Desk Operator', [APPS('Read')], { isBuiltIn: true })]);
  assert.deepStrictEqual(undone.during, [['Mine v2', true], ['Help Desk Operator', false]]);
  assert.deepStrictEqual(undone.after, state);
});

test('a permission that becomes known turns into an ordinary tick, not into a change', () => {
  const app = appWithIds();
  importInto(app, roleDef(1, 'Apps', [APPS('Read'), EXTRA.id]));
  const saved = Object.fromEntries(app.store);
  // The next version of the app has the permission in its list
  const ids = JSON.parse(saved.intuneRbacGraphIds);
  const next = loadApp({ saved });
  const role = next.run((id, others) => {
    PERM_INDEX.set('Brand new||Read', { service: 'intune', category: 'Brand new', action: 'Read', description: 'New.' });
    CATALOG_BY_NAME.set('brand new|read', 'Brand new||Read');
    graphIds.others = others; saveGraphIds();
    loadGraphIds(); recogniseUnlisted();
    return { ...serializeRole(roles[0]), changes: liveChanges(roles[0]).length };
  }, EXTRA.id, ids.others);
  assert.deepStrictEqual(role.permissions.sort(), ['Brand new||Read', 'Mobile apps||Read']);
  assert.strictEqual(role.unlisted, undefined);
  assert.strictEqual(role.changes, 0);
});

test('a permission removed while it was only an ID stays removed once the app learns what it is', () => {
  const app = appWithIds();
  const removal = () => app.run(() => ({ permissions: [...roles[0].permissions], changes: liveChanges(roles[0]).map(c => `${c.kind} ${c.text}`) }));
  app.run(() => { delete graphIds.ids['Mobile apps||Delete']; });
  const def = roleDef(1, 'Apps', [APPS('Read'), APPS('Delete')]);
  importInto(app, def);
  app.run(() => { roles[0].unlisted = []; });
  app.run(id => { graphIds.ids['Mobile apps||Delete'] = id; recogniseUnlisted(); }, APPS('Delete'));
  const expected = { permissions: ['Mobile apps||Read'], changes: ['remove Mobile apps – Delete'] };
  assert.deepStrictEqual(removal(), expected);
  importInto(app, def);
  assert.deepStrictEqual(removal(), expected, 'importing the same role again must not put it back');
  // The same if the app learns it from the import itself
  const other = appWithIds();
  other.run(() => { delete graphIds.ids['Mobile apps||Delete']; });
  importInto(other, def);
  other.run((id, def) => { roles[0].unlisted = []; graphIds.ids['Mobile apps||Delete'] = id; importRoleDefinitions(readRoleDefinitions({ value: [def] })); }, APPS('Delete'), def);
  assert.deepStrictEqual(other.run(() => [...roles[0].permissions]), ['Mobile apps||Read']);
});

test('an export that was cut short is never taken for roles that lost their permissions', () => {
  // What ConvertTo-Json really makes of one role with two permissions, by how deep it was told to go
  const role = permissions => ({ id: ID(1), displayName: 'Apps', description: 'As in Intune', isBuiltIn: false, ...permissions });
  const actions = [APPS('Read'), APPS('Create')], joined = actions.join(' ');
  const cut = {
    'depth 2, objects':  role({ rolePermissions: '', permissions: '' }),
    'depth 2, tables':   role({ rolePermissions: 'System.Collections.Hashtable', permissions: 'System.Collections.Hashtable' }),
    'depth 3, objects':  role({ rolePermissions: ['@{actions=System.Object[]; resourceActions=System.Object[]}'] }),
    'depth 4, tables':   role({ rolePermissions: [{ actions: joined, resourceActions: 'System.Collections.Hashtable' }] }),
    'depth 5, objects':  role({ rolePermissions: [{ actions, resourceActions: ['@{allowedResourceActions=System.Object[]; notAllowedResourceActions=System.Object[]}'] }] }),
    'depth 6, objects':  role({ rolePermissions: [{ actions, resourceActions: [{ allowedResourceActions: joined, notAllowedResourceActions: '' }] }] }),
    'no permissions asked for': role({}),
  };
  const app = appWithIds();
  importInto(app, roleDef(1, 'Apps', actions));
  Object.entries(cut).forEach(([how, def]) => {
    const r = app.run(def => { const defs = readRoleDefinitions({ value: [def] }); importRoleDefinitions(defs); return { cut: defs[0].cut, permissions: roles[0].permissions.size }; }, def);
    assert.deepStrictEqual(r, { cut: true, permissions: 2 }, how);
  });
  assert.deepStrictEqual(app.run((one, none) => [detectImport({ value: [one] }), detectImport({ value: ['@{id=1; displayName=Apps}'] }), detectImport({ value: [none] })], cut['depth 2, objects'], cut['no permissions asked for']),
    ['roleDefinitions', 'cut', 'unknown']);
  // A role that really has no permissions, and a list of one that some tool wrote without its brackets
  const fine = app.run((none, one) => readRoleDefinitions({ value: [none, one] }).map(d => [d.cut, Object.keys(d.actions).length]),
    role({ rolePermissions: [] }), role({ rolePermissions: { actions, resourceActions: { allowedResourceActions: actions, notAllowedResourceActions: null } } }));
  assert.deepStrictEqual(fine, [[false, 0], [false, 2]]);
});

test('files are read in whichever encoding PowerShell wrote them', async () => {
  const text = '[{"displayName":"Zo\u00eb \u2013 Helpdesk"}]';
  const read = bytes => loadApp().raw(async bytes => JSON.stringify(await readTextFile(new Blob([new Uint8Array(bytes)]))), [...bytes]).then(JSON.parse);
  const utf16 = Buffer.from(`\ufeff${text}`, 'utf16le');
  assert.deepStrictEqual(await read(Buffer.from(text)), { text, guessed: false });
  assert.deepStrictEqual(await read(Buffer.from(`\ufeff${text}`)), { text, guessed: false });
  assert.deepStrictEqual(await read(utf16), { text, guessed: false });
  assert.deepStrictEqual(await read(Buffer.from(utf16).swap16()), { text, guessed: false });
  // Set-Content without -Encoding, in Windows PowerShell on a Western European PC
  assert.deepStrictEqual(await read(Buffer.from([...text].map(c => (c === '\u2013' ? 0x96 : c.charCodeAt(0))))), { text, guessed: true });
});

test('undo takes back an import or a restore, and nothing done since', () => {
  const app = appWithIds();
  const state = `() => ({ roles: roles.map(r => r.name + ': ' + r.description), folders: groups.map(g => g.name), active: getActiveRole()?.name })`;
  const withUndo = (setup, since) => app.run(`(defs) => {
    roles = []; groups = []; activeRoleId = null;
    const g = ensureGroup('Mine');
    roles.push(makeRole({ id: 'one', name: 'One', description: 'before', groupId: g.id }), makeRole({ id: 'two', name: 'Two', description: 'before' }));
    activeRoleId = 'two'; saveState();
    let undo; const real = showToast; showToast = (text, type, action) => { undo = action.onClick; };
    (${setup})(defs);
    showToast = real;
    (${since})();
    undo();
    return (${state})();
  }`, [roleDef(1, 'One', [APPS('Read')]), roleDef(2, 'New one', [APPS('Read')])]);
  const importing = 'defs => importRoleDefinitions(readRoleDefinitions({ value: defs }))';
  const replacing = `() => restoreBackup(readBackup({ app: 'intune-rbac-designer', groups: [{ id: 'b', name: 'From the backup' }], roles: [{ id: 'one', name: 'Restored', description: 'x', groupId: 'b', permissions: [] }] }), 'replace')`;
  const adding    = replacing.replace("'replace'", "'merge'");
  const nothing   = '() => {}';
  const before    = { roles: ['One: before', 'Two: before'], folders: ['Mine'], active: 'Two' };
  [importing, replacing, adding].forEach(change => assert.deepStrictEqual(withUndo(change, nothing), before, change));

  const making = "() => { roles.push(makeRole({ id: 'since', name: 'Made since' })); activeRoleId = 'since'; }";
  [importing, replacing, adding].forEach(change => assert.deepStrictEqual(withUndo(change, making),
    { roles: [...before.roles, 'Made since: '], folders: ['Mine'], active: 'Made since' }, change));
  // An edit to a role the import didn't touch, and a role moved into a folder that came with it
  assert.deepStrictEqual(withUndo(importing, "() => { const two = roles.find(r => r.id === 'two'); two.description = 'since'; two.groupId = groups.find(g => g.name === IMPORT_FOLDER).id; }"),
    { roles: ['One: before', 'Two: since'], folders: ['Mine', 'Imported from Intune'], active: 'Two' });
  // A backup made by this app has the same roles and folders in it, under the same IDs
  const own = "() => { const file = JSON.parse(JSON.stringify(buildBackup())); restoreBackup(readBackup(file), 'replace'); }";
  assert.deepStrictEqual(withUndo(own, nothing), before);
  assert.deepStrictEqual(withUndo(own, "() => { roles.push(makeRole({ id: 'since', name: 'Made since', groupId: groups[0].id })); }"),
    { roles: [...before.roles, 'Made since: '], folders: ['Mine'], active: 'Two' });
  // A folder that is gone again leaves its role without one, not lost
  assert.strictEqual(app.run(() => roles.every(r => !r.groupId || groups.some(g => g.id === r.groupId))), true);
});

test('a copy of a linked role is a role of its own', () => {
  const app = appWithIds();
  importInto(app, roleDef(1, 'Apps', [APPS('Read'), EXTRA.id]));
  const copy = app.run(() => { duplicateRole(roles[0].id); return { ...serializeRole(roles[1]), plan: rolePlan(roles[1]).body }; });
  assert.strictEqual(copy.live, undefined);
  assert.deepStrictEqual(copy.plan.rolePermissions[0].resourceActions[0].allowedResourceActions, [APPS('Read'), EXTRA.id]);
});

test('adding a backup never leaves two roles linked to one live role', () => {
  const app = appWithIds();
  importInto(app, roleDef(1, 'Apps', [APPS('Read')]));
  const links = app.run(() => { restoreBackup(readBackup(buildBackup()), 'merge'); return roles.map(r => !!r.live); });
  assert.deepStrictEqual(links, [true, false]);
});

// ── What an update sends ──────────────────────────────────────────────────────
test('an update sends the whole role, including what the app can\'t show', () => {
  const app = appWithIds();
  importInto(app, roleDef(1, 'Apps', [APPS('Read'), APPS('Delete'), EXTRA.id]));
  const plan = app.run(() => {
    roles[0].permissions.delete('Mobile apps||Delete');
    roles[0].permissions.add('Mobile apps||Create');
    const { body, before, update, missing } = rolePlan(roles[0]);
    return { body, before, update, missing, request: graphRequest(rolePlan(roles[0])) };
  });
  const allowed = def => def.rolePermissions[0].resourceActions[0].allowedResourceActions;
  assert.deepStrictEqual(allowed(plan.body), [APPS('Create'), APPS('Read'), EXTRA.id]);
  assert.deepStrictEqual(allowed(plan.before), [APPS('Read'), APPS('Delete'), EXTRA.id]);
  assert.deepStrictEqual(plan.request, { method: 'PATCH', url: `https://graph.microsoft.com/beta/deviceManagement/roleDefinitions/${ID(1)}` });
  assert.strictEqual('isBuiltIn' in plan.body, false);
});

test('an update still works after the permission IDs were forgotten', () => {
  const app = appWithIds();
  importInto(app, roleDef(1, 'Apps', [APPS('Read')]));
  const plan = app.run(() => {
    graphIds = { ids: {}, others: {}, loadedAt: null, source: '' };
    roles[0].permissions.add('Mobile apps||Create');
    const p = rolePlan(roles[0]);
    return { ids: p.body.rolePermissions[0].resourceActions[0].allowedResourceActions, missing: p.missing, changes: p.changes, work: hasWork(p) };
  });
  // A change that can't be sent isn't announced as one either
  assert.deepStrictEqual(plan, { ids: [APPS('Read')], missing: ['Mobile apps||Create'], changes: [], work: false });
});

test('a permission Intune lists under two IDs keeps both', () => {
  const app = loadApp();
  const both = ['Microsoft.CloudPC/OnPremisesConnections/Read', 'Microsoft.CloudPC/AzureNetworkConnections/Read'];
  app.run(value => importRoleDefinitions(readRoleDefinitions({ value })), [{ id: ID(1), displayName: 'C', isBuiltIn: false, rolePermissions: [{ allowedResourceActions: both }] }]);
  const plan = app.run(() => { roles[0].description = 'x'; const p = rolePlan(roles[0]); return { ids: p.body.rolePermissions[0].allowedResourceActions, changes: p.changes.length }; });
  assert.deepStrictEqual(plan, { ids: both, changes: 1 });
});

test('a role from a newer version of the app can be brought up to date in this one', () => {
  const app = appWithIds();
  // The newer version knew the extra permission by name
  app.run((id, extra, read) => {
    roles.push(reviveRole({ name: 'Apps', description: 'As in Intune', permissions: ['Mobile apps||Read', 'Brand new||Read'],
      live: { id, name: 'Apps', description: 'As in Intune', actions: { [read]: 'Mobile apps||Read', [extra]: 'Brand new||Read' } } }));
  }, ID(1), EXTRA.id, APPS('Read'));
  const ids = () => app.run(() => rolePlan(roles[0]).body.rolePermissions[0].resourceActions[0].allowedResourceActions);
  assert.deepStrictEqual([first(app).changes, ids()], [[], [APPS('Read'), EXTRA.id]]);
  importInto(app, roleDef(1, 'Apps', [APPS('Read'), EXTRA.id]));
  assert.deepStrictEqual([first(app).changes, ids()], [[], [APPS('Read'), EXTRA.id]]);
});

test('a linked role can be made again under another name', () => {
  const app = appWithIds();
  importInto(app, roleDef(1, 'Apps', [APPS('Read')]));
  const plan = name => app.run(name => { const p = rolePlan(roles[0], { asNew: true, name }); return [graphRequest(p).method, p.title, p.body.displayName, buildPowerShell([p]).includes(`Name = '${p.title}'`)]; }, name);
  assert.deepStrictEqual(plan('Apps for the North'), ['POST', 'Apps for the North', 'Apps for the North', true]);
  assert.deepStrictEqual(plan('   '), ['POST', 'Apps', 'Apps', true]);
  // Without asking for a new one, the name in the box doesn't count
  assert.strictEqual(app.run(() => rolePlan(roles[0], { name: 'Other' }).body.displayName), 'Apps');
});

test('a role with no changes isn\'t touched', () => {
  const app = appWithIds();
  importInto(app, roleDef(1, 'Apps', [APPS('Read')]), roleDef(2, 'Other', [APPS('Read')]));
  const script = app.run(() => { roles[1].permissions.add('Mobile apps||Create'); return buildPowerShell(roles.map(r => rolePlan(r))); });
  assert.match(script, /# {3}Leave "Apps" alone/);
  assert.strictEqual(script.match(/^ +Id = /gm).length, 1);
  assert.ok(!script.includes(ID(1)));
});

// ── Windows 365 ───────────────────────────────────────────────────────────────
const cloudDef = (n, name, actions, more = {}) => ({
  id: ID(n), displayName: name, description: '', isBuiltIn: false, rolePermissions: [{ allowedResourceActions: actions.map(a => `Microsoft.CloudPC/${a}`), condition: null }], ...more,
});

test('Windows 365 roles import without any permission IDs, and are kept apart', () => {
  const app = loadApp();
  importInto(app, cloudDef(1, 'Cloud PC support', ['CloudPCs/Read', 'OnPremisesConnections/Read', 'Roles/Read', 'Unheard/Of']));
  const role = first(app);
  assert.strictEqual(role.service, 'windows365');
  assert.deepStrictEqual(role.permissions, ['Windows 365: CloudPCs||Read', 'Windows 365: Azure Network Connections||Read', 'Windows 365: Roles||Read']);
  assert.deepStrictEqual(role.unlisted, ['Microsoft.CloudPC/Unheard/Of']);
});

test('Windows 365 IDs follow Microsoft\'s pattern until the tenant gives the exact ones', () => {
  const app = loadApp();
  const plan = () => app.run(() => {
    const role = makeRole({ service: 'windows365', name: 'W', permissions: new Set(['Windows 365: Azure Network Connections||Read', 'Windows 365: Provisioning Policies (Agents)||Read']) });
    const p = rolePlan(role);
    return { body: p.body, missing: p.missing, guessed: p.guessed, request: graphRequest(p) };
  });
  assert.deepStrictEqual(plan(), {
    body: { displayName: 'W', description: '', rolePermissions: [{ allowedResourceActions: ['Microsoft.CloudPC/OnPremisesConnections/Read'] }] },
    missing: ['Windows 365: Provisioning Policies (Agents)||Read'], guessed: true,
    request: { method: 'POST', url: 'https://graph.microsoft.com/beta/roleManagement/cloudPC/roleDefinitions' },
  });
  app.run(value => readRoleDefinitions({ value }), [cloudDef(9, 'Cloud PC Administrator', ['OnPremisesConnections/Read', 'ProvisioningPoliciesAgents/Read'], { isBuiltIn: true })]);
  assert.deepStrictEqual(plan().missing, []);
  assert.strictEqual(plan().guessed, false);
});

test('files made by the update script can be read back', () => {
  const app = appWithIds();
  const n = app.run(pages => readRoleDefinitions(pages).length, [
    { '@odata.context': 'https://graph.microsoft.com/beta/$metadata#deviceManagement/roleDefinitions', value: [roleDef(1, 'A', [APPS('Read')])], '@odata.nextLink': 'x' },
    { value: [roleDef(2, 'B', [APPS('Read')])] },
  ]);
  assert.strictEqual(n, 2);
  const kind = app.run(pages => [detectImport(pages), readRoleDefinitions(pages)[0].service], [{ '@odata.context': '#roleManagement/cloudPC/roleDefinitions', value: [cloudDef(3, 'Empty', [])] }]);
  assert.deepStrictEqual(kind, ['roleDefinitions', 'windows365']);
});

// ── What an admin group can do ────────────────────────────────────────────────
// Microsoft's own example: read-only at Headquarters, everything at Regional Office
const access = (...list) => loadApp().run(defs => {
  roles = defs.map(([name, permissions, adminGroups, scopeTags, service]) => makeRole({
    name, service, permissions: new Set(permissions), assignments: [makeAssignment({ name: `${name} assignment`, adminGroups, scopeTags, scopeGroups: ['Users'] })],
  }));
  return adminGroups(roles).map(g => {
    const { extras, mixed, tags } = combineGrants(g.grants);
    return { group: g.name, mixed, tags: tags.map(t => t.name), extras: extras.map(e => `${placeName(e.tag, tags)}: ${e.category}: ${e.planned.join('+')} gains ${e.gained.join('+')} from ${e.from.map(r => r.name).join('+')}`),
      findings: roles.map(r => runChecks(r, roles).filter(f => f.group === g.key).length) };
  });
}, list);
const apps = (...actions) => actions.map(a => `Mobile apps||${a}`);

test('Microsoft\'s example of merged permissions is caught, on the role that is exceeded', () => {
  assert.deepStrictEqual(access(
    ['HQ', apps('Read'), ['App Admins'], ['Headquarters']],
    ['Regional', apps('Assign', 'Create', 'Delete', 'Read', 'Update'), ['app  admins '], ['Regional Office']],
  ), [{
    group: 'App Admins', mixed: false, tags: ['Headquarters', 'Regional Office'],
    extras: ['under the Headquarters tag: Mobile apps: Read gains Create+Delete+Update from Regional'],   // Assign stays where it was given
    findings: [1, 0],
  }]);
});

test('nothing is merged across categories, one shared tag, or different groups', () => {
  const none = list => list.map(g => g.extras).flat();
  assert.deepStrictEqual(none(access(['A', apps('Read'), ['G'], ['X']], ['B', ['Filters||Delete'], ['G'], ['Y']])), []);
  assert.deepStrictEqual(none(access(['A', apps('Read'), ['G'], ['X']], ['B', apps('Delete'), ['G'], ['x']])), []);
  assert.deepStrictEqual(none(access(['A', apps('Read'), ['G'], ['X']], ['B', apps('Delete'), ['H'], ['Y']])), []);
});

test('an assignment without scope tags reaches everything', () => {
  const [g] = access(['Open', apps('Read'), ['G'], []], ['Tagged', apps('Read', 'Delete'), ['G'], ['Y']]);
  assert.deepStrictEqual(g.extras, ['everywhere: Mobile apps: Read gains Delete from Tagged']);
  assert.deepStrictEqual(g.tags, ['Y', 'Everywhere']);
  assert.strictEqual(g.mixed, true);
});

test('what merging adds to an assignment without scope tags shows under every tag', () => {
  const app = loadApp();
  const r = app.run(() => {
    const give = (name, permissions, scopeTags) => makeRole({ name, permissions: new Set(permissions), assignments: [makeAssignment({ adminGroups: ['G'], scopeGroups: ['All users'], scopeTags })] });
    roles = [give('One', ['Mobile apps||Read'], []), give('Two', ['Mobile apps||Read', 'Mobile apps||Delete', 'Mobile apps||Assign'], ['Y']), give('Three', ['Filters||Read'], ['Z'])];
    saveState();
    const [{ cells, extras }] = analyseGroups(roles);
    const sheet = groupAccessRows(roles).filter(row => row[1] === 'Mobile apps').map(row => row.slice(2, 5));
    return { del: Object.fromEntries(cells.get('Mobile apps||Delete')), assign: Object.fromEntries(cells.get('Mobile apps||Assign')), filters: Object.fromEntries(cells.get('Filters||Read')), extras: extras.map(e => [e.tag, e.gained]), sheet };
  });
  assert.deepStrictEqual(r.del, { y: true, z: false, '': false });
  assert.deepStrictEqual(r.assign, { y: true }, 'Assign is never merged');
  assert.deepStrictEqual(r.filters, { z: true }, 'nor is anything in another category');
  assert.deepStrictEqual(r.extras, [['', ['Delete']]]);
  assert.deepStrictEqual(r.sheet, [['Y', 'Assign, Delete, Read', ''], ['Z', 'Read', 'Delete'], ['None (everything)', 'Read', 'Delete']]);
});

test('merging that only lets a group see more is a note, not a warning', () => {
  const level = more => loadApp().run(extra => {
    const role = (name, permissions, tag) => makeRole({ name, permissions: new Set(permissions), assignments: [makeAssignment({ name, adminGroups: ['G'], scopeGroups: ['U'], scopeTags: [tag] })] });
    roles = [role('A', ['Managed devices||Read'], 'X'), role('B', ['Managed devices||Read', extra], 'Y')];
    return runChecks(roles[0], roles).find(f => f.group).level;
  }, more);
  assert.deepStrictEqual([level('Managed devices||View reports'), level('Managed devices||Update')], ['info', 'warn']);
});

test('Windows 365 permissions are never claimed to merge', () => {
  const [g] = access(['A', ['Windows 365: CloudPCs||Read'], ['G'], ['X'], 'windows365'], ['B', ['Windows 365: CloudPCs||Restore'], ['G'], ['Y'], 'windows365']);
  assert.deepStrictEqual(g.extras, []);
});

// ── Comparing with built-in roles ─────────────────────────────────────────────
test('a copy of a built-in role is closest to that role', () => {
  const r = loadApp().run(() => BUILT_IN_ROLES.map(t => { const [m] = closestBuiltIns(makeRole({ permissions: new Set(builtInKeys(t)) })); return [t.name, m.builtIn.name, m.extra]; }));
  r.forEach(([name, closest, extra]) => assert.deepStrictEqual([closest, extra], [name, 0]));
});

test('the closest built-in role is the one that covers the most, not the smallest', () => {
  const [best] = loadApp().run(() => closestBuiltIns(makeRole({ permissions: new Set(['Remote tasks||Reboot now', 'Remote tasks||Sync devices.', 'Remote tasks||Remote lock', 'Managed devices||Read', 'Organization||Read']) })).map(m => m.builtIn.name));
  assert.strictEqual(best, 'Help Desk Operator');
});

test('permissions the app doesn\'t list count wherever roles are compared or written down', () => {
  const app = appWithIds();
  importInto(app, roleDef(1, 'With', [APPS('Read'), EXTRA.id]), roleDef(2, 'Without', [APPS('Read')]));
  const r = app.run(() => {
    const [one, two] = roles;
    one.assignments.push(makeAssignment({ adminGroups: ['G'], scopeGroups: ['All users'], scopeTags: ['X'] }));
    saveState();
    const { sections, differing, shared } = compareRows(roles);
    const wb = buildWorkbook(roles);
    const rows = name => XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, defval: '' });
    return {
      differing, shared, last: sections[sections.length - 1], counts: [permissionCount(one), permissionCount(two)],
      own: rows('With').slice(1).filter(row => row[3]).map(row => row.slice(0, 2)),
      groups: rows('Admin Groups').slice(1).map(row => row.slice(1, 5)),
      summary: rows('Summary').map(row => row.slice(0, 3)),
    };
  });
  const NAME = 'Brand new – Read', PLACE = "Not in this app's list";
  assert.deepStrictEqual([r.differing, r.shared, r.counts], [1, 1, [2, 1]]);
  assert.deepStrictEqual(r.last, { category: PLACE, rows: [{ category: PLACE, action: NAME, cells: [true, false], differs: true }] });
  assert.deepStrictEqual(r.own, [['Mobile apps', 'Read'], [PLACE, NAME]]);
  assert.deepStrictEqual(r.groups, [['Mobile apps', 'X', 'Read', ''], [PLACE, 'X', NAME, '']]);
  assert.deepStrictEqual(r.summary, [['Role Name', 'Total Permissions Selected', "Permissions Not In This App's List"], ['With', 1, 1], ['Without', 1, 0]]);
});

// ── Excel ─────────────────────────────────────────────────────────────────────
test('the workbook carries its formatting', () => {
  const app = appWithIds();
  importInto(app, roleDef(1, 'Apps', [APPS('Read'), APPS('Create')]));
  const file = app.raw(() => {
    roles[0].permissions.add('Mobile apps||Delete');
    roles[0].assignments.push(makeAssignment({ adminGroups: ['G'], scopeTags: ['X'] }));
    const zip = XLSX.CFB.read(styleWorkbook(buildWorkbook(roles)), { type: 'buffer' });
    const text = p => new TextDecoder().decode(new Uint8Array(XLSX.CFB.find(zip, p).content));
    const styles = Object.keys(EXCEL_STYLES);
    const sheet = text('/xl/worksheets/sheet1.xml');
    return JSON.stringify({
      sheets: [...text('/xl/workbook.xml').matchAll(/<sheet name="([^"]+)"/g)].map(m => m[1]),
      colours: ['0F3460', 'D5F5E3'].every(c => text('/xl/styles.xml').includes(c)),
      header: new RegExp(`<c r="A1" s="${styles.indexOf('header')}"`).test(sheet),
      green: (sheet.match(new RegExp(` s="${styles.indexOf('selected')}"`, 'g')) || []).length,
      frozen: sheet.includes('state="frozen"'),
    });
  });
  assert.deepStrictEqual(JSON.parse(file), { sheets: ['Apps', 'Assignments', 'Admin Groups', 'Changes', 'Summary'], colours: true, header: true, green: 3, frozen: true });
});

test('no name can produce a workbook that Excel won\'t open', () => {
  const app = loadApp();
  const turtle = '\u{1F422}', half = turtle[0];
  const names = [`${'A'.repeat(30)}${turtle}`, `${'A'.repeat(30)}${turtle}`, `${'B'.repeat(26)}${turtle}${turtle}${turtle}`, `C${half}C`, `${half}`, "'History'", '[]'];
  const { sheets, wellFormed } = JSON.parse(app.raw(names => {
    roles = names.map(name => makeRole({ name, description: `${name[name.length - 1]}`, permissions: new Set(['Mobile apps||Read']) }));
    const zip  = XLSX.CFB.read(styleWorkbook(buildWorkbook(roles)), { type: 'buffer' });
    const text = p => new TextDecoder().decode(new Uint8Array(XLSX.CFB.find(zip, p).content));
    const parts = zip.FullPaths.filter(p => p.endsWith('.xml')).map(p => new TextDecoder().decode(new Uint8Array(zip.FileIndex[zip.FullPaths.indexOf(p)].content)));
    return JSON.stringify({
      sheets: [...text('/xl/workbook.xml').matchAll(/<sheet name="([^"]*)" sheetId="\d+"/g)].map(m => m[1]),
      // Every tag is closed, with nothing eaten by half a character before it
      wellFormed: parts.every(xml => { const open = []; for (const [, end, tag, , self] of xml.matchAll(/<(\/?)([\w:]+)((?:\s+[\w:]+="[^"<]*")*)\s*(\/?)>/g)) { if (end) { if (open.pop() !== tag) return false; } else if (!self) open.push(tag); } return !open.length; }),
    });
  }, names));
  assert.strictEqual(sheets.length, names.length + 1, JSON.stringify(sheets));
  assert.strictEqual(new Set(sheets.map(s => s.toLowerCase())).size, sheets.length, 'no two alike');
  sheets.forEach(s => assert.ok(s.length <= 31 && !/\p{Surrogate}/u.test(s), s));
  assert.ok(wellFormed);
});

test('a picture of many roles is drawn smaller, and refused when it couldn\'t be read', () => {
  const app = loadApp();
  const scale = (w, h) => app.run((w, h) => { try { return imageScale(w, h); } catch { return null; } }, w, h);
  assert.strictEqual(scale(1200, 3000), 2);
  // 90 roles that use every permission between them
  const many = scale(7647, 9851);
  assert.ok(many > 1 && 7647 * many <= 16384 && 9851 * many <= 16384 && 7647 * many * 9851 * many <= 268435456, String(many));
  assert.strictEqual(scale(40000, 9851), null);
});

(async () => {
  let failures = 0;
  for (const [name, fn] of tests) {
    try { await fn(); console.log(`ok    ${name}`); }
    catch (err) { failures++; console.log(`FAIL  ${name}\n${String(err.stack || err).split('\n').slice(0, 12).join('\n')}`); }
  }
  console.log(failures ? `\n${failures} test(s) failed` : '\nAll tests passed');
  process.exit(failures ? 1 : 0);
})();
