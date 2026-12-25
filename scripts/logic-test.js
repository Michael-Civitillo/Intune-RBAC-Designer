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
// The IDs that a script would send for it
const sent = app => app.run(() => rolePlan(roles[0]).body.rolePermissions[0].resourceActions[0].allowedResourceActions);
const undoLast = app => app.run(() => { lastToast.action.onClick(); });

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
test('permissions Microsoft has renamed are found again in older saves, notes and links included', () => {
  const app = loadApp();
  const renames = app.run(() => PERMISSION_RENAMES.map(r => [permKey(r.category, r.from), permKey(r.category, r.to)]));
  assert.ok(renames.length);
  const saved = { version: 3, groups: [], roles: [{
    id: 'a', name: 'Old', permissions: renames.map(([from]) => from), notes: Object.fromEntries(renames.map(([from], i) => [from, `why ${i}`])),
    live: { id: ID(1), name: 'Old', description: '', actions: Object.fromEntries(renames.map(([from], i) => [`M_${i}`, from])) },
  }] };
  const r = loadApp({ saved: { intuneRbacRoles: saved } }).run(() => ({ permissions: [...roles[0].permissions], unknown: roles[0].unknown, notes: roles[0].notes, changes: liveChanges(roles[0]).length }));
  const names = renames.map(([, to]) => to);
  assert.deepStrictEqual(r.permissions.sort(), [...names].sort());
  assert.deepStrictEqual(r.notes, Object.fromEntries(names.map((to, i) => [to, `why ${i}`])));
  assert.deepStrictEqual([r.unknown, r.changes], [[], 0]);
});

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

test('damaged data is never saved over before it has been kept somewhere', () => {
  const damaged = '{"version":4,"roles":[oops';
  const run = (saved, room) => loadApp({ saved }).run((damaged, room) => {
    const real = localStorage.setItem;
    localStorage.setItem(STORAGE_KEY, damaged);
    localStorage.setItem = (key, text) => { if (key === UNREADABLE_KEY && !room) throw new Error('QuotaExceededError'); real(key, text); };
    const files = []; downloadFile = (name, text) => { files.push(text); };
    loadProblem = ''; loadState();
    roles.push(makeRole({ name: 'New' })); saveState();
    const original = () => localStorage.getItem(STORAGE_KEY) === damaged;
    const before = { problem: saveProblem, original: original(), aside: localStorage.getItem(UNREADABLE_KEY), said: loadProblem.includes('has been kept') };
    if (saveProblem) {
      // Asking for the file doesn't mean that it arrived: the original stays until the user says so
      confirmSaveProblem(); solveSaveProblem(); saveState();
      if (saveProblem !== 'handedOver' || !original()) return 'saved over it too early';
      confirmSaveProblem();
    }
    return { ...before, files, after: [saveProblem, (JSON.parse(localStorage.getItem(STORAGE_KEY)).roles || []).map(r => r.name)] };
  }, damaged, room);
  assert.deepStrictEqual(run({}, true), { problem: '', original: false, aside: damaged, said: true, files: [], after: ['', ['New']] });
  assert.deepStrictEqual(run({}, false), { problem: 'unreadable', original: true, aside: null, said: false, files: [damaged], after: ['', ['New']] });
  // Something else is there already, from the time before
  assert.deepStrictEqual(run({ 'intuneRbacRoles.unreadable': 'earlier' }, true), { problem: 'unreadable', original: true, aside: 'earlier', said: false, files: [damaged], after: ['', ['New']] });
});

test('a browser that lets no site store anything still gets a working app', () => {
  const r = loadApp({ blocked: true }).run(() => {
    roles.push(makeRole({ name: 'A' })); saveState(); saveGraphIds(); followOtherWindow();
    return { problem: saveProblem, roles: roles.map(r => r.name), backup: buildBackup().roles.length, descriptions: (loadViewPrefs(), showDescriptions) };
  });
  assert.deepStrictEqual(r, { problem: 'blocked', roles: ['A'], backup: 1, descriptions: true });
});

test('two windows that know different IDs don\'t keep correcting each other', () => {
  const r = appWithIds().run((id, read, other) => {
    roles.push(reviveRole({ id: 'a', name: 'R', permissions: [other], live: { id, name: 'R', description: '', actions: { [read]: other } } }));
    const theirs = JSON.stringify({ version: SAVE_VERSION, groups: [], roles: roles.map(serializeRole) });
    roles = []; saveState(); saveGraphIds();
    localStorage.setItem(STORAGE_KEY, theirs);
    followOtherWindow();
    return { shown: [...roles[0].permissions], left: localStorage.getItem(STORAGE_KEY) === theirs, canSave: (saveState(), saveProblem === '') };
  }, ID(1), APPS('Read'), 'Mobile apps||Update');
  assert.deepStrictEqual(r, { shown: ['Mobile apps||Read'], left: true, canSave: true });
});

test('a window follows another one as soon as it hears of it, unless it has something unsaved', () => {
  const theirs = name => JSON.stringify({ version: 4, groups: [], roles: [{ id: 'a', name, permissions: [] }] });
  const names = app => app.run(() => roles.map(r => r.name));
  ['storage', 'focus'].forEach(event => {
    const app = loadApp();
    app.run(() => { initOtherWindow(); roles.push(makeRole({ name: 'Mine' })); saveState(); });
    app.store.set('intuneRbacRoles', theirs('Theirs'));
    app.tell(event, { key: 'something else' });
    assert.deepStrictEqual(names(app), [event === 'focus' ? 'Theirs' : 'Mine'], event);
    app.tell(event, { key: 'intuneRbacRoles' });
    assert.deepStrictEqual(names(app), ['Theirs'], event);
    // While a save was refused, what is here is the only copy there is
    app.run(() => { setSaveProblem('full'); });
    app.store.set('intuneRbacRoles', theirs('Later'));
    app.tell(event, { key: 'intuneRbacRoles' });
    assert.deepStrictEqual(names(app), ['Theirs'], event);
  });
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

test('a tenant\'s list may still have a permission\'s old name, and a damaged one is read as far as it goes', () => {
  const app = loadApp();
  const [{ category, from, to }] = app.run(() => PERMISSION_RENAMES);
  assert.deepStrictEqual(app.run(op => readResourceOperations({ value: [op] }).ids, { id: 'M_1', resourceName: category, actionName: from }), { [`${category}||${to}`]: 'M_1' });
  assert.deepStrictEqual(app.run(op => readResourceOperations({ value: [op] }).ids, { id: 'M_1', resourceName: category, actionName: to }), { [`${category}||${to}`]: 'M_1' });
  const others = { 'not an ID': ['a', 'b'], M_2: 'x', M_3: ['a'], M_4: ['a', 5], M_5: ['Odd', 'One'] };
  const damaged = loadApp({ saved: { intuneRbacGraphIds: { ids: { 'Mobile apps||Read': 'not an ID', 'Mobile apps||Delete': 'M_1' }, others } } });
  assert.deepStrictEqual(damaged.run(() => [graphIds.ids, graphIds.others]), [{ 'Mobile apps||Delete': 'M_1' }, { M_5: ['Odd', 'One'] }]);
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

test('what a role is like survives a restart, down to when it was reviewed', () => {
  const app = appWithIds();
  const before = app.run(() => {
    groups = [{ id: 'g', name: 'Desk', collapsed: true }];
    roles = [makeRole({ id: 'a', name: 'A', groupId: 'g', reviewed: '2026-08-01', description: 'x', permissions: new Set(['Mobile apps||Read', 'Audit data||Read']), notes: { 'Mobile apps||Read': 'why' },
      assignments: [makeAssignment({ name: 'EMEA', description: 'first', adminGroups: ['Desk'], scopeGroups: ['All users'], scopeTags: ['EMEA'] })] })];
    saveState();
    return { role: serializeRole(roles[0]), groups, categories: categoriesUsed(roles[0]).map(c => c.category), fresh: newPermissionKeys(roles[0]).length };
  });
  assert.deepStrictEqual(before.categories, ['Audit data', 'Mobile apps']);
  assert.strictEqual(before.fresh, 1);
  const after = loadApp({ saved: { intuneRbacRoles: app.run(() => localStorage.getItem(STORAGE_KEY)) } })
    .run(() => ({ role: serializeRole(roles[0]), groups, categories: categoriesUsed(roles[0]).map(c => c.category), fresh: newPermissionKeys(roles[0]).length }));
  assert.deepStrictEqual(after, before);
  // A date that isn't one counts as never reviewed
  assert.deepStrictEqual(loadApp({ saved: { intuneRbacRoles: { ...JSON.parse(app.run(() => localStorage.getItem(STORAGE_KEY))), roles: [{ ...before.role, reviewed: 'yesterday' }] } } }).run(() => roles[0].reviewed === serviceOf(roles[0]).baseline), true);
});

test('IDs from a file are only taken if they look like the app\'s own', () => {
  const r = loadApp().run(() => {
    const bad = '"><img src=x onerror=alert(1)>', { groups, roles } = reviveAll({ groups: [null, 'x', { id: bad, name: 'G' }, { id: 'fine-1', name: 'H' }], roles: [{ id: bad, name: 'A', groupId: bad, assignments: [{ id: bad }] }, { id: 'fine_2', name: 'B', groupId: 'fine-1' }] });
    const safe = id => /^[A-Za-z0-9_-]+$/.test(id);
    return { groups: groups.map(g => [g.name, safe(g.id)]), roles: roles.map(r => [r.name, safe(r.id), r.assignments.every(a => safe(a.id)), groups.find(g => g.id === r.groupId)?.name]), kept: [groups[1].id, roles[1].id] };
  });
  assert.deepStrictEqual(r, { groups: [['G', true], ['H', true]], roles: [['A', true, true, 'G'], ['B', true, true, 'H']], kept: ['fine-1', 'fine_2'] });
});

test('a role\'s icon has whole characters in it', () => {
  assert.deepStrictEqual(loadApp().run(() => ['Service desk', '\u{1F527} Tools', 'apps', ' ', ''].map(initials)), ['SD', '\u{1F527}T', 'A', '?', '?']);
});

// ── New permissions ───────────────────────────────────────────────────────────
test('a permission is new to a role until it has been reviewed, and only if it came later', () => {
  const r = loadApp().run(() => {
    const dated = [...PERM_INDEX].filter(([, p]) => p.service === 'intune' && p.added).map(([key, p]) => [key, p.added]);
    const [key, added] = dated.sort((a, b) => a[1].localeCompare(b[1]))[0];
    const dayBefore = new Date(new Date(added) - 864e5).toISOString().slice(0, 10);
    const isNew = reviewed => newPermissionKeys(makeRole({ reviewed })).includes(key);
    const old = reviveRole({ id: 'a', name: 'Saved before reviews existed', permissions: [] });
    roles = [old]; activeRoleId = 'a';
    const before = newPermissionKeys(old).length;
    let undo; showToast = (_t, _k, action) => { undo = action.onClick; };
    markReviewed(old);
    const after = newPermissionKeys(old).length;
    undo();
    return { dayBefore: isNew(dayBefore), thatDay: isNew(added), made: newPermissionKeys(makeRole()).length, all: before === dated.length, after, undone: newPermissionKeys(old).length === before };
  });
  assert.deepStrictEqual(r, { dayBefore: true, thatDay: false, made: 0, all: true, after: 0, undone: true });
});

// ── The checks ────────────────────────────────────────────────────────────────
const findings = (permissions, service = 'intune') => loadApp().run((permissions, service) => {
  roles = [makeRole({ name: 'R', service, permissions: new Set(permissions) })];
  return Object.fromEntries(runChecks(roles[0], roles).map(f => [f.id, f.fix?.add || null]));
}, permissions, service);

test('changing something without being able to see it is caught, and only then', () => {
  assert.deepStrictEqual(findings(['Mobile apps||Create', 'Mobile apps||Delete']), { 'read:Mobile apps:Read': ['Mobile apps||Read'] });
  assert.deepStrictEqual(findings(['Mobile apps||Create', 'Mobile apps||Read']), {});
  assert.deepStrictEqual(findings(['Mobile apps||Read']), {});
  // Devices, profiles and tokens each have a Read of their own
  assert.deepStrictEqual(findings(['Enrollment programs||Delete token', 'Enrollment programs||Read device']), { 'read:Enrollment programs:Read token': ['Enrollment programs||Read token'] });
  // For Windows 365 role assignments it is in another category
  assert.deepStrictEqual(findings(['Windows 365: Role Assignments||Delete'], 'windows365'), { 'read:Windows 365: Role Assignments:Read': ['Windows 365: Roles||Read'] });
  assert.deepStrictEqual(findings(['Windows 365: Role Assignments||Delete', 'Windows 365: Roles||Read'], 'windows365'), {});
});

test('what Microsoft says goes together is asked for, and only what is missing', () => {
  const seen = ['Managed devices||Read', 'Organization||Read'];
  assert.deepStrictEqual(findings(['Remote tasks||Reboot now']), { 'needs:remote-task-visibility': seen });
  assert.deepStrictEqual(findings(['Remote tasks||Reboot now', seen[0]]), { 'needs:remote-task-visibility': [seen[1]] });
  assert.deepStrictEqual(findings(['Remote tasks||Reboot now', ...seen]), {});
  assert.deepStrictEqual(findings(['Managed devices||Set primary user', 'Managed devices||Read']), { 'needs:set-primary-user': ['Managed devices||Update'] });
});

test('two roles of the same name are pointed out, however they are written', () => {
  const found = names => loadApp().run(names => {
    roles = names.map(name => makeRole({ name }));
    return runChecks(roles[0], roles).map(f => f.id).filter(id => id.startsWith('name'));
  }, names);
  assert.deepStrictEqual(found(['Desk', 'Other', ' desk ']), ['name-duplicate']);
  assert.deepStrictEqual(found(['Desk', 'Other']), []);
  assert.deepStrictEqual(found([' ', ' ']), ['name-missing']);
});

test('an assignment without scope tags is pointed out where others have them', () => {
  const found = (...plans) => loadApp().run(plans => {
    roles = plans.map(([admins, tags], i) => makeRole({ name: `R${i}`, permissions: new Set(['Mobile apps||Read']), assignments: [makeAssignment({ name: `A${i}`, adminGroups: admins, scopeGroups: ['x'], scopeTags: tags })] }));
    return runChecks(roles[0], roles).filter(f => f.id === 'assignment:untagged').map(f => f.title);
  }, plans);
  assert.deepStrictEqual(found([['G'], []], [['H'], ['HQ']]), ['Assignment "A0" has no scope tags']);
  assert.deepStrictEqual(found([['G'], []], [['H'], []]), []);
  assert.deepStrictEqual(found([['G'], ['HQ']], [['H'], []]), []);
  assert.deepStrictEqual(found([[], []], [['H'], ['HQ']]), []);
});

test('permissions from a newer version are said to stay where they do, and shown everywhere', () => {
  const app = appWithIds();
  const r = app.run((id, read) => {
    const plain = makeRole({ name: 'Plain', permissions: new Set(['Mobile apps||Read']) });
    const newer = makeRole({ name: 'Newer', permissions: new Set(['Mobile apps||Read']), unknown: ['Mobile apps||Zap', 'Mobile apps||Zip'], live: { id, name: 'Newer', description: '', actions: { [read]: 'Mobile apps||Read', M_Zap: 'Mobile apps||Zap' } } });
    roles = [plain, newer];
    const text = role => runChecks(role, roles).find(f => f.id === 'unknown-permissions').detail;
    const { sections, differing } = compareRows(roles);
    return { live: text(newer), design: text({ ...newer, live: null }), differing, rows: sections.at(-1).rows.map(x => [x.action, x.cells]), counts: roles.map(permissionCount) };
  }, ID(1), APPS('Read'));
  assert.match(r.live, /An update in Intune leaves the 1 that the live role has as it is\./);
  assert.match(r.design, /a script that creates the role leaves them out\.$/);
  assert.deepStrictEqual([r.differing, r.rows, r.counts], [2, [['Mobile apps – Zap', [false, true]], ['Mobile apps – Zip', [false, true]]], [1, 3]]);
});

test('every one-click fix settles its finding, and undoing it puts the role back', () => {
  const r = loadApp().run(() => {
    const role = makeRole({
      name: 'Messy', unknown: ['Gone||Read'], unlisted: ['Odd_1', 'Odd_2'],
      permissions: new Set(['Mobile apps||Create', 'Managed devices||Set primary user', 'Remote tasks||Reboot now', 'Roles||Create', 'Telecom expenses||Read']),
    });
    roles = [role];
    const plain = () => JSON.stringify({ ...serializeRole(role), permissions: serializeRole(role).permissions.sort() });
    const start = plain();
    return runChecks(role, roles).filter(f => f.fix).map(f => {
      const undo = applyCheckFix(role, f);
      const settled = !runChecks(role, roles).some(g => g.id === f.id), changed = plain() !== start;
      undo();
      return [f.id, settled, changed, plain() === start];
    });
  });
  assert.ok(r.length >= 6, JSON.stringify(r));
  r.forEach(([id, ...result]) => assert.deepStrictEqual(result, [true, true, true], id));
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
    loadGraphIds(); recogniseAll();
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
  app.run(id => { graphIds.ids['Mobile apps||Delete'] = id; recogniseAll(); }, APPS('Delete'));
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

test('importing again keeps a removal and a new name, whatever the app knows the permissions by', () => {
  // By name at first, and only by ID the next time
  const app = appWithIds();
  const def = roleDef(1, 'Apps', [APPS('Read'), APPS('Delete')]);
  importInto(app, def);
  app.run(() => { roles[0].permissions.delete('Mobile apps||Delete'); roles[0].name = 'My apps'; graphIds = { ids: {}, others: {}, loadedAt: null, source: '' }; });
  importInto(app, def);
  assert.deepStrictEqual(first(app).changes, ['edit Renamed from "Apps"', 'remove Mobile apps – Delete']);
  assert.deepStrictEqual(app.run(() => rolePlan(roles[0]).body.rolePermissions[0].resourceActions[0].allowedResourceActions), [APPS('Read')]);
  // Known to a newer version of the app, and removed with the button in the checks
  const older = appWithIds();
  older.run((id, extra, read) => {
    roles.push(reviveRole({ name: 'Apps', description: 'As in Intune', permissions: ['Mobile apps||Read', 'Brand new||Read'],
      live: { id, name: 'Apps', description: 'As in Intune', actions: { [read]: 'Mobile apps||Read', [extra]: 'Brand new||Read' } } }));
    applyCheckFix(roles[0], runChecks(roles[0], roles).find(f => f.id === 'unknown-permissions'));
  }, ID(1), EXTRA.id, APPS('Read'));
  importInto(older, roleDef(1, 'Apps', [APPS('Read'), EXTRA.id]));
  assert.deepStrictEqual(first(older).changes, ['remove Brand new – Read']);
});

test('a removed permission doesn\'t come back under a second ID', () => {
  const app = appWithIds();
  const cloud = ids => ({ id: ID(1), displayName: 'C', description: '', rolePermissions: [{ allowedResourceActions: ids }] });
  const [one, two] = ['Microsoft.CloudPC/OnPremisesConnections/Read', 'Microsoft.CloudPC/AzureNetworkConnections/Read'];
  importInto(app, cloud([one, 'Microsoft.CloudPC/CloudPCs/Read']));
  app.run(() => { roles[0].permissions.delete('Windows 365: Azure Network Connections||Read'); });
  importInto(app, cloud([one, two, 'Microsoft.CloudPC/CloudPCs/Read']));
  assert.deepStrictEqual(first(app).permissions, ['Windows 365: CloudPCs||Read']);
  // Nor when the app was updated and only now knows that second ID
  const updated = loadApp();
  updated.run((id, one, two) => {
    const key = 'Windows 365: Azure Network Connections||Read';
    roles.push(reviveRole({ name: 'C', service: 'windows365', permissions: [], unlisted: [two], live: { id, name: 'C', description: '', actions: { [one]: key, [two]: null } } }));
    recogniseAll();
  }, ID(1), one, two);
  assert.deepStrictEqual([first(updated).permissions, first(updated).unlisted, first(updated).changes], [[], undefined, ['remove Azure Network Connections – Read']]);
});

test('importing again corrects a name if the list says that the ID is something else', () => {
  const wipe = 'Remote tasks||Wipe';
  const again = ids => loadApp().run((wipe, ids, id) => {
    // An earlier list had led the app to take M_New for Wipe
    roles.push(reviveRole({ name: 'R', description: '', permissions: [wipe], live: { id, name: 'R', description: '', actions: { M_New: wipe } } }));
    graphIds = { ids: {}, others: {}, loadedAt: null, source: '', ...ids };
    importRoleDefinitions(readRoleDefinitions({ value: [{ id, displayName: 'R', description: '', rolePermissions: [{ actions: ['M_New'] }] }] }));
    const plan = rolePlan(roles[0]);
    return [[...roles[0].permissions], roles[0].unlisted, plan.changes.length];
  }, wipe, ids, ID(1));
  assert.deepStrictEqual(again({ ids: { [wipe]: 'M_Wipe' }, others: { M_New: ['Remote tasks', 'Wipe it all'] } }), [[], ['M_New'], 0]);
  assert.deepStrictEqual(again({ others: { M_New: ['Remote tasks', 'Wipe it all'] } }), [[], ['M_New'], 0]);
  // The list just doesn't have the ID here, perhaps because it is gone and Wipe has a new one
  assert.deepStrictEqual(again({ ids: { [wipe]: 'M_Wipe' } }), [[wipe], [], 0]);
  assert.deepStrictEqual(again({}), [[wipe], [], 0]);
});

test('nothing is lost and nothing comes back, in whatever order things happen', () => {
  // Random imports, edits, restarts and lists of IDs, some of them wrong, against a model that only
  // knows what was decided about each ID
  const failure = loadApp().run(() => {
    let seed = 1;
    const rnd = n => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) % n; };
    const KEYS = ['Read', 'Create', 'Update', 'Delete', 'Assign', 'Relate'].map(a => permKey('Mobile apps', a));
    const ALL  = ['M_0', 'M_1', 'M_2', 'M_3', 'M_4', 'M_5', 'M_6', 'M_7', 'M_8'];   // the first six are for the KEYS
    const some = percent => new Set(ALL.filter(() => rnd(100) < percent));
    const bring = live => importRoleDefinitions(readRoleDefinitions({ value: [{ id: '00000000-0000-4000-8000-000000000001', displayName: 'R', description: '', rolePermissions: [{ actions: [...live] }] }] }));
    // Around a list with a wrong guess in it, everything is listed. Otherwise two IDs could go by one name.
    let wasWrong = false;
    const loadList = () => {
      const wrong = rnd(3) === 0, whole = wrong || wasWrong, known = some(whole ? 100 : 75), [a, b] = [rnd(6), rnd(ALL.length)];
      const ids = Object.fromEntries(KEYS.map((k, i) => [k, ALL[i]]).filter(([, id]) => known.has(id)));
      if (wrong) { Object.keys(ids).forEach(k => { if (ids[k] === ALL[b]) delete ids[k]; }); ids[KEYS[a]] = ALL[b]; }
      const others = Object.fromEntries(ALL.filter(id => !Object.values(ids).includes(id) && (whole || rnd(2))).map(id => [id, ['Mobile apps', `Odd ${id}`]]));
      graphIds = { ids, others, loadedAt: null, source: '' };
      wasWrong = wrong;
    };

    for (let run = 0; run < 2000; run++) {
      roles = []; groups = [];
      const live = some(50), want = new Set(live), byHand = new Set(), log = [];
      loadList(); bring(live);
      for (let step = 0; step < 7; step++) {
        const r = roles[0], id = ALL[rnd(ALL.length)], key = KEYS[rnd(KEYS.length)], what = rnd(7);
        const stands = Object.keys(r.live.actions).filter(x => r.live.actions[x] === key);
        if (what === 0 && r.permissions.delete(key)) { stands.forEach(x => want.delete(x)); byHand.delete(key); log.push(`untick ${key}`); }
        else if (what === 0) { r.permissions.add(key); stands.forEach(x => want.add(x)); if (!stands.length) byHand.add(key); log.push(`tick ${key}`); }
        else if (what === 1) { r.unlisted.forEach(x => want.delete(x)); r.unlisted = []; log.push('remove the unlisted ones'); }
        else if (what === 2) { loadList(); recogniseAll(); log.push(`IDs ${JSON.stringify(graphIds.ids)}`); }
        else if (what === 3) { roles = JSON.parse(JSON.stringify(roles.map(serializeRole))).map(x => reviveRole(x)); recogniseAll(); log.push('restart'); }
        else if (what === 4) { bring(live); log.push('import'); }
        else { if (live.delete(id)) want.delete(id); else { live.add(id); want.add(id); } bring(live); log.push(`Intune ${live.has(id) ? 'adds' : 'drops'} ${id}, import`); }

        const names = roles[0].live.actions, sent = rolePlan(roles[0]).body.rolePermissions[0].resourceActions[0].allowedResourceActions;
        // A tick made by hand stands for a live ID from the moment that the app knows the two are one
        Object.keys(names).forEach(x => { if (byHand.delete(names[x])) want.add(x); });
        const wrong = Object.keys(names).filter(x => sent.includes(x) !== want.has(x));
        const extra = sent.filter((x, i) => sent.indexOf(x) !== i || (!(x in names) && ![...byHand].some(k => graphIds.ids[k] === x)));
        if (wrong.length || extra.length) return { wrong, extra, log };
      }
    }
    return null;
  });
  assert.strictEqual(failure, null, JSON.stringify(failure, null, 1));
});

test('an ID only ever goes to the permission it is for', () => {
  const wipe = loadApp().run(() => getPermDescription('Remote tasks', 'Wipe'));
  const entry = (id, actionName, description = wipe) => ({ id, resourceName: 'Remote tasks', actionName, description });
  // Loads one file after another. Returns the ID for Wipe, and what goes by a name of its own.
  const load = (...files) => {
    const add = (app, file) => app.run(file => { addGraphIds(readResourceOperations(file), 'test'); }, Array.isArray(file) ? { value: file } : file);
    const restart = app => loadApp({ saved: { intuneRbacGraphIds: app.run(() => localStorage.getItem('intuneRbacGraphIds')) } });
    const results = [false, true].map(restarting => {
      let app = loadApp();
      files.forEach(file => { add(app, file); if (restarting) app = restart(app); });
      return app.run(() => {
        const used = Object.values(graphIds.ids);
        return [graphIds.ids['Remote tasks||Wipe'] || null, Object.keys(graphIds.others).filter(id => !used.includes(id)).map(id => `${id} = ${unlistedName(id)}`).sort()];
      });
    });
    assert.deepStrictEqual(results[1], results[0], 'the same with a restart after each file');
    return results[0];
  };
  const right = entry('M_Wipe', 'Wipe'), likeIt = entry('M_New', 'Wipe it all'), renamed = entry('M_Wipe', 'Erase');
  const both = ['M_Wipe', ['M_New = Remote tasks – Wipe it all']];
  // Something new that is described the same, before or after the one it isn't, or on another page
  assert.deepStrictEqual(load([right, likeIt]), both);
  assert.deepStrictEqual(load([likeIt, right]), both);
  assert.deepStrictEqual(load([right], [likeIt]), both);
  assert.deepStrictEqual(load([likeIt], [right]), both);
  // Renamed, and nothing else it could be. The same entry twice is still one.
  assert.deepStrictEqual(load([renamed]), ['M_Wipe', []]);
  assert.deepStrictEqual(load([renamed, renamed]), ['M_Wipe', []]);
  assert.deepStrictEqual(load([renamed], [renamed]), ['M_Wipe', []]);
  // Two that it could be, on one page or on two
  const neither = [null, ['M_New = Remote tasks – Wipe it all', 'M_Wipe = Remote tasks – Erase']];
  assert.deepStrictEqual(load([renamed, likeIt]), neither);
  assert.deepStrictEqual(load([renamed], [likeIt]), neither);
  // A guess is dropped once the ID turns out to be something else
  assert.deepStrictEqual(load([likeIt], [entry('M_New', 'Peek', 'Something else.')]), [null, ['M_New = Remote tasks – Peek']]);
  // What was found by its name stays, even if Microsoft changes the name and the description
  assert.deepStrictEqual(load([right], [entry('M_Wipe', 'Peek', 'Something else.')]), ['M_Wipe', []]);
  // Unless the app has that name for another permission
  assert.deepStrictEqual(load([right], [entry('M_Wipe', 'Retire')]), [null, []]);

  // A newer list, in which Wipe has another ID and another name. The old ID is gone.
  const rest = loadApp().run(() => PERMISSIONS_DATA.slice(0, 5).flatMap(c => c.permissions.map((p, i) => ({ id: `M_${c.category.replace(/\W/g, '')}_${i}`, resourceName: c.category, actionName: p.action, description: p.description }))));
  const gone = entry('M_Old', 'Wipe'), goneToo = entry('M_Old', 'Wipe it');
  assert.ok(rest.length > 15);
  assert.deepStrictEqual(load([...rest, gone], [...rest, renamed]), ['M_Wipe', []]);
  assert.deepStrictEqual(load([...rest, goneToo], [...rest, renamed]), ['M_Wipe', []]);
  assert.deepStrictEqual(load([...rest, gone], [...rest]), [null, []]);
  // The second page of a list looks different: it has nothing of what is on the first. And a file
  // that says more pages follow isn't all there is.
  assert.deepStrictEqual(load([...rest, right], [likeIt]), both);
  assert.deepStrictEqual(load([...rest, right], { value: rest, '@odata.nextLink': 'https://graph.microsoft.com/next' }), ['M_Wipe', []]);

  // Earlier versions didn't tell guesses apart, and could have an ID in both places
  const old = loadApp({ saved: { intuneRbacGraphIds: { ids: { 'Remote tasks||Wipe': 'M_Wipe' }, others: { M_Wipe: ['Remote tasks', 'Early name'], M_2: ['Remote tasks', 'Odd'] } } } });
  assert.deepStrictEqual(old.run(() => [graphIds.ids, graphIds.others]), [{ 'Remote tasks||Wipe': 'M_Wipe' }, { M_2: ['Remote tasks', 'Odd'] }]);
});

test('loading better IDs corrects the roles, and what was decided about them stays', () => {
  const [read, update] = ['Mobile apps||Read', 'Mobile apps||Update'];
  const run = change => {
    const app = loadApp();
    // An earlier list had led the app to take M_1 for Read. It is Update.
    app.run(ids => { graphIds.ids = ids; }, { [read]: 'M_1' });
    importInto(app, roleDef(1, 'R', ['M_1', 'M_2']));
    app.run(change);
    app.run((ids, others) => { graphIds = { ids, others, loadedAt: null, source: '' }; recogniseAll(); }, { [read]: 'M_9', [update]: 'M_1' }, { M_2: ['Mobile apps', 'Odd'] });
    return [first(app).permissions, sent(app), first(app).changes];
  };
  assert.deepStrictEqual(run(() => {}), [[update], ['M_1', 'M_2'], []]);
  assert.deepStrictEqual(run(() => { roles[0].permissions.clear(); }), [[], ['M_2'], ['remove Mobile apps – Update']]);
  assert.deepStrictEqual(run(() => { roles[0].unlisted = []; }), [[update], ['M_1'], ['remove Mobile apps – Odd']]);
});

test('an ID by the name of something every object has is only an ID', () => {
  const app = appWithIds();
  importInto(app, roleDef(1, 'Odd', [APPS('Read'), 'constructor', 'toString']));
  const r = app.run(() => {
    const again = reviveAll(JSON.parse(JSON.stringify(buildBackup()))).roles[0];
    again.live.actions.valueOf = 'constructor';
    recognise(again);
    return [roles[0].unlisted.map(unlistedName), again.unlisted, liveChanges(roles[0]).length];
  });
  assert.deepStrictEqual(r, [['constructor', 'toString'], ['constructor', 'toString'], 0]);
});

test('undo leaves a role as it would have been without the import, edits and all', () => {
  const failure = loadApp().run(() => {
    let seed = 5;
    const rnd = n => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) % n; };
    const KEYS = ['Read', 'Create', 'Update', 'Delete', 'Assign', 'Relate'].map(a => permKey('Mobile apps', a));
    graphIds = { ids: Object.fromEntries(KEYS.map((k, i) => [k, `M_${i}`])), others: {}, loadedAt: null, source: '' };
    const define = () => ({ id: '00000000-0000-4000-8000-000000000001', displayName: `Name ${rnd(3)}`, description: `Text ${rnd(3)}`, rolePermissions: [{ actions: [...KEYS.map((_, i) => `M_${i}`), 'Odd_1', 'Odd_2'].filter(() => rnd(2)) }] });
    const plain = r => { const s = serializeRole(r); return JSON.stringify({ ...s, permissions: s.permissions.sort(), unlisted: (s.unlisted || []).sort(), notes: Object.entries(s.notes).sort(), live: s.live && { ...s.live, readAt: '' } }); };

    for (let run = 0; run < 1500; run++) {
      roles = []; groups = [{ id: 'g', name: 'G', collapsed: false }];
      importRoleDefinitions(readRoleDefinitions({ value: [define()] }));
      if (rnd(2)) roles[0].permissions = new Set(KEYS.filter(() => rnd(2)));
      if (rnd(3) === 0) roles[0].live = null;                     // then the import links it by name, or adds another
      const start = roles[0];
      roles = [start];
      const without = reviveRole(JSON.parse(JSON.stringify(serializeRole(start))), new Map([['g', 'g'], [start.groupId, null]]));
      without.id = start.id; start.groupId = without.groupId = null;

      const def = define(); if (rnd(4) === 0 && !start.live) def.displayName = 'Someone else';
      importRoleDefinitions(readRoleDefinitions({ value: [def] }));
      const role = roles.find(r => r.id === start.id), log = [], touched = new Set();
      for (let step = rnd(5); step > 0; step--) {
        const key = KEYS[rnd(KEYS.length)], what = rnd(6);
        const both = edit => { edit(role); edit(without); };
        // Each at most once: ticking and unticking again is no change, whatever was there before
        if (what === 0 && !touched.has(key)) { touched.add(key); const on = !role.permissions.has(key); both(r => (on ? r.permissions.add(key) : r.permissions.delete(key))); log.push(`${on ? 'tick' : 'untick'} ${key}`); }
        if (what === 1) { both(r => { r.notes[key] = `note ${step}`; }); log.push('note'); }
        if (what === 2) { both(r => { r.name = `Renamed ${step}`; }); log.push('rename'); }
        if (what === 3) { both(r => { r.assignments = [...r.assignments, makeAssignment({ id: `a${step}`, name: 'New' })]; }); log.push('assignment'); }
        if (what === 4) { both(r => { r.groupId = 'g'; }); log.push('move'); }
        if (what === 5) { const gone = [...role.unlisted]; both(r => { r.unlisted = r.unlisted.filter(id => !gone.includes(id)); }); log.push('remove the unlisted ones'); }
      }
      lastToast.action.onClick();
      const back = roles.find(r => r.id === start.id);
      if (roles.length !== 1 || plain(back) !== plain(without)) return { log, got: plain(back), expected: plain(without) };
    }
    return null;
  });
  assert.strictEqual(failure, null, JSON.stringify(failure, null, 1));
});

test('undoing a restore brings back assignments, and keeps what was done to them since', () => {
  const r = appWithIds().run(() => {
    const plan = (id, more) => makeAssignment({ id, name: id, ...more });
    const role = makeRole({ name: 'R', assignments: [plan('kept'), plan('edited'), plan('removed-later')] });
    roles = [role];
    const file = JSON.parse(JSON.stringify(buildBackup()));
    // Since that backup: one more, and a group in one of the others
    role.assignments.push(plan('only-here'));
    role.assignments[1].adminGroups = ['SG-One'];
    restoreBackup(readBackup(file), 'replace');
    const now = roles[0].assignments;
    now.push(plan('new'));
    now[1].description = 'why';
    now[1].adminGroups.push('SG-Two');
    roles[0].assignments = now.filter(a => a.id !== 'removed-later');
    lastToast.action.onClick();
    return roles[0].assignments.map(a => [a.id, a.adminGroups.join(), a.description]);
  });
  assert.deepStrictEqual(r, [['kept', '', ''], ['edited', 'SG-One,SG-Two', 'why'], ['only-here', '', ''], ['new', '', '']]);
});

test('undo never leaves a role in a folder that is gone', () => {
  const app = appWithIds();
  const r = app.run(() => {
    groups = [{ id: 'g', name: 'Old', collapsed: false }];
    roles = [makeRole({ id: 'a', name: 'A', groupId: 'g' })];
    const file = JSON.parse(JSON.stringify(buildBackup()));
    file.groups = [{ id: 'h', name: 'New' }]; file.roles[0].groupId = 'h';
    restoreBackup(readBackup(file), 'replace');
    const undo = lastToast.action.onClick;
    // Since then, another role has been put in the folder that came with the backup, and taken out again
    roles.push(makeRole({ id: 'b', name: 'B', groupId: 'h' })); roles[1].groupId = null;
    groups = groups.filter(g => g.id !== 'h'); roles[0].groupId = null;
    undo();
    return { groups: groups.map(g => g.name), roles: roles.map(x => [x.name, x.groupId]) };
  });
  assert.deepStrictEqual(r, { groups: ['Old'], roles: [['A', null], ['B', null]] });
});

test('undo takes back what an import brought in, even if IDs were loaded in between', () => {
  const app = appWithIds();
  const key = 'Mobile apps||Delete', id = APPS('Delete');
  app.run(key => { delete graphIds.ids[key]; }, key);
  importInto(app, roleDef(1, 'Apps', [APPS('Read')]));
  importInto(app, roleDef(1, 'Apps', [APPS('Read'), id]));
  assert.deepStrictEqual(first(app).unlisted, [id]);
  app.run((key, id) => { graphIds.ids[key] = id; recogniseAll(); }, key, id);
  assert.deepStrictEqual(first(app).permissions, ['Mobile apps||Read', key]);
  undoLast(app);
  assert.deepStrictEqual([first(app).permissions, sent(app), first(app).changes], [['Mobile apps||Read'], [APPS('Read')], []]);
});

test('undo doesn\'t bring a removed permission back under the name it had before', () => {
  const [read, update] = ['Mobile apps||Read', 'Mobile apps||Update'];
  const run = (ids, others, remove) => {
    const app = loadApp(), def = roleDef(1, 'R', ['M_1']);
    app.run(ids => { graphIds.ids = ids; }, { [read]: 'M_1' });
    importInto(app, def);
    app.run((ids, others) => { graphIds = { ids, others, loadedAt: null, source: '' }; }, ids, others);
    importInto(app, def);
    app.run(remove);
    undoLast(app);
    return [first(app).permissions, sent(app), first(app).changes];
  };
  assert.deepStrictEqual(run({ [read]: 'M_9', [update]: 'M_1' }, {}, () => { roles[0].permissions.delete('Mobile apps||Update'); }), [[], [], ['remove Mobile apps – Update']]);
  assert.deepStrictEqual(run({}, { M_1: ['Mobile apps', 'Odd'] }, () => { roles[0].unlisted = []; }), [[], [], ['remove Mobile apps – Odd']]);
});

test('undoing a restore keeps a name that the backup didn\'t have yet', () => {
  const app = loadApp();
  importInto(app, roleDef(1, 'Apps', [APPS('Read')]));
  const file = app.run(() => JSON.parse(JSON.stringify(buildBackup())));
  app.run(id => { graphIds.ids['Mobile apps||Read'] = id; recogniseAll(); }, APPS('Read'));
  const restore = file => { graphIds = { ids: {}, others: {}, loadedAt: null, source: '' }; restoreBackup(readBackup(file), 'replace'); };
  app.run(restore, file);
  undoLast(app);
  assert.deepStrictEqual([first(app).permissions, first(app).unlisted, first(app).changes], [['Mobile apps||Read'], undefined, []]);
  // And what is removed in between, while it is only an ID, is removed under its name too
  app.run(restore, file);
  app.run(() => { roles[0].unlisted = []; });
  undoLast(app);
  assert.deepStrictEqual([first(app).permissions, first(app).unlisted, first(app).changes], [[], undefined, ['remove Mobile apps – Read']]);
});

test('a name that only a newer version knows doesn\'t become a tick', () => {
  const r = appWithIds().run(() => {
    const role = makeRole({ name: 'R', unlisted: ['M_New', 'M_Odd'] });
    recognise(role, { M_New: 'Brand new||Read' });
    return [[...role.permissions], role.unknown, role.unlisted];
  });
  assert.deepStrictEqual(r, [[], ['Brand new||Read'], ['M_Odd']]);
});

test('undo knows an edit from an ID that turned out to be something', () => {
  const app = appWithIds();
  const def = roleDef(1, 'Apps', [APPS('Read'), APPS('Delete')]);
  app.run(() => { delete graphIds.ids['Mobile apps||Delete']; });
  importInto(app, def);
  app.run(id => { graphIds.ids['Mobile apps||Delete'] = id; }, APPS('Delete'));   // known from now on, and named by the import
  importInto(app, def);
  app.run(() => { roles[0].permissions.delete('Mobile apps||Delete'); });
  undoLast(app);
  assert.deepStrictEqual([first(app).permissions, sent(app)], [['Mobile apps||Read'], [APPS('Read')]]);
});

test('a copy of a linked role is a role of its own', () => {
  const app = appWithIds();
  importInto(app, roleDef(1, 'Apps', [APPS('Read'), EXTRA.id]));
  const copy = app.run(() => { duplicateRole(roles[0].id); return { ...serializeRole(roles[1]), plan: rolePlan(roles[1]).body }; });
  assert.strictEqual(copy.live, undefined);
  assert.deepStrictEqual(copy.plan.rolePermissions[0].resourceActions[0].allowedResourceActions, [APPS('Read'), EXTRA.id]);
});

test('a backup brings back folders, and what is in them', () => {
  const app = appWithIds();
  const file = app.run(() => {
    groups = [{ id: 'g', name: 'Desk', collapsed: true }, { id: 'h', name: 'Empty', collapsed: false }];
    roles = [makeRole({ id: 'a', name: 'A', groupId: 'g' }), makeRole({ id: 'b', name: 'B' })];
    return JSON.parse(JSON.stringify(buildBackup()));
  });
  const restored = mode => appWithIds().run((file, mode) => {
    groups = [{ id: 'other', name: 'desk', collapsed: false }];
    roles = [makeRole({ name: 'Here', groupId: 'other' })]; activeRoleId = roles[0].id;
    restoreBackup(readBackup(file), mode);
    return { groups: groups.map(g => g.name), roles: roles.map(r => [r.name, groups.find(g => g.id === r.groupId)?.name || null]), open: getActiveRole().name };
  }, file, mode);
  assert.deepStrictEqual(restored('replace'), { groups: ['Desk', 'Empty'], roles: [['A', 'Desk'], ['B', null]], open: 'A' });
  // Alongside, folders of the same name are one
  assert.deepStrictEqual(restored('merge'), { groups: ['desk', 'Empty'], roles: [['Here', 'desk'], ['A', 'desk'], ['B', null]], open: 'A' });
});

test('each kind of file is told apart, and every format this app has saved can be read', () => {
  const app = loadApp();
  const role = { id: 'a', name: 'A', permissions: ['Mobile apps||Read'] };
  const kinds = {
    backup: [{ app: 'intune-rbac-designer', kind: 'backup', roles: [] }, { version: 4, groups: [], roles: [role] }, [role]],
    resourceOperations: [{ value: [{ id: 'M_1', resourceName: 'Mobile apps', actionName: 'Read' }] }, [{ id: 'M_1', resource: 'Mobile apps', actionName: 'Read' }], [{ value: [{ id: 'M_1', resourceName: 'Mobile apps', actionName: 'Read' }] }, { value: [] }]],
    roleDefinitions: [{ value: [roleDef(1, 'A', [])] }, roleDef(1, 'A', []), [roleDef(1, 'A', [])], [{ value: [roleDef(1, 'A', [])] }, { value: [] }]],
    cut: [['@{displayName=A}'], { value: ['System.Object[]'] }],
    unknown: [null, 5, 'x', [], {}, { value: [] }, { roles: 'x' }, [{ name: 'only' }], [{ actionName: 'only' }]],
  };
  Object.entries(kinds).forEach(([kind, files]) => files.forEach(file => assert.strictEqual(app.run(file => detectImport(file), file), kind, JSON.stringify(file))));
  kinds.backup.slice(1).forEach(file => assert.deepStrictEqual(app.run(file => readBackup(file).roles.map(r => [r.name, [...r.permissions]]), file), [['A', ['Mobile apps||Read']]]));
  assert.deepStrictEqual(app.run(file => [readBackup({ ...file, exportedAt: '2026-01-02T03:04:05Z' }).exportedAt, readBackup(file).exportedAt, readBackup([]).exportedAt], kinds.backup[1]), ['2026-01-02T03:04:05Z', null, null]);
  // Whether there is more to come, for one answer or several
  const more = data => app.run(data => hasMorePages(data), data);
  const page = { value: [] }, first = { value: [], '@odata.nextLink': 'https://graph.microsoft.com/next' };
  assert.deepStrictEqual([page, first, [first, page], [page, first], [], null].map(more), [false, true, false, true, false, false]);
});

test('a backup from before the IDs were loaded gets the names known here', () => {
  const before = loadApp();
  importInto(before, roleDef(1, 'Apps', [APPS('Read')]));
  const file = before.run(() => buildBackup());
  assert.deepStrictEqual(file.roles[0].unlisted, [APPS('Read')]);
  const app = appWithIds();
  app.run(file => restoreBackup(readBackup(file), 'replace'), file);
  assert.deepStrictEqual([first(app).permissions, first(app).unlisted, first(app).changes], [['Mobile apps||Read'], undefined, []]);
});

test('adding a backup never leaves two roles linked to one live role', () => {
  const app = appWithIds();
  importInto(app, roleDef(1, 'Apps', [APPS('Read')]));
  const links = app.run(() => { restoreBackup(readBackup(buildBackup()), 'merge'); return roles.map(r => !!r.live); });
  assert.deepStrictEqual(links, [true, false]);
  // Not even if the file itself has two
  ['merge', 'replace'].forEach(mode => {
    const twice = appWithIds();
    importInto(twice, roleDef(1, 'Apps', [APPS('Read')]));
    const linked = twice.run(mode => {
      const file = buildBackup();
      file.roles.push({ ...file.roles[0], id: 'other', name: 'The same again' });
      roles = [];
      restoreBackup(readBackup(file), mode);
      return roles.map(r => !!r.live);
    }, mode);
    assert.deepStrictEqual(linked, [true, false], mode);
  });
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

test('an update says everything it would do, also about permissions the app doesn\'t list', () => {
  // A copy of an imported role takes the place of the original, which has lost the unlisted one since
  const app = appWithIds();
  importInto(app, roleDef(1, 'Apps', [APPS('Read'), EXTRA.id]));
  app.run(() => { duplicateRole(roles[0].id); deleteRole(roles[0].id); roles[0].name = 'Apps'; });
  assert.strictEqual(importInto(app, roleDef(1, 'Apps', [APPS('Read'), APPS('Delete')])), '1 role linked to its live role.');
  const { changes, sends } = app.run(() => { const p = rolePlan(roles[0]); return { changes: p.changes.map(c => `${c.kind} ${c.text}`), sends: p.body.rolePermissions[0].resourceActions[0].allowedResourceActions }; });
  assert.deepStrictEqual(sends, [APPS('Read'), EXTRA.id]);
  assert.deepStrictEqual(changes, [`add ${EXTRA.resourceName} – ${EXTRA.actionName}`, 'remove Mobile apps – Delete']);
});

test('a role without a name is still called something, and only guessed IDs are called guesses', () => {
  const r = appWithIds().run((id, read) => {
    delete graphIds.ids['Audit data||Read'];
    const live = { id, name: 'Live name', description: '', actions: { [read]: 'Mobile apps||Read', 'Microsoft.CloudPC/CloudPCs/Read': 'Windows 365: CloudPCs||Read' } };
    const plan = fields => { const p = rolePlan(makeRole({ name: ' ', ...fields })); return [p.title, p.guessed, p.missing.length]; };
    return [
      plan({ permissions: new Set(['Mobile apps||Read', 'Audit data||Read']) }), plan({ live, permissions: new Set(['Mobile apps||Read']) }),
      plan({ service: 'windows365', permissions: new Set(['Windows 365: CloudPCs||Read']) }), plan({ service: 'windows365', live, permissions: new Set(['Windows 365: CloudPCs||Read']) }),
    ];
  }, ID(1), APPS('Read'));
  assert.deepStrictEqual(r, [['Unnamed role', false, 1], ['Live name', false, 0], ['Unnamed role', true, 0], ['Live name', false, 0]]);
});

test('a script names what it leaves out', () => {
  const app = loadApp();
  const text = app.run(() => {
    graphIds.ids = { 'Mobile apps||Read': 'M_Read' };
    roles = [makeRole({ name: 'A', permissions: new Set(['Mobile apps||Read', 'Mobile apps||Delete', 'Audit data||Read']), unknown: ['Brand new||Read'] })];
    return buildPowerShell([rolePlan(roles[0])]);
  });
  assert.match(text, /#   Create "A" with 1 permission\n#     Left out, because the app doesn't know the ID of these permissions:\n#       Audit data - Read\n#       Mobile apps - Delete\n#     Left out, because this version of the app doesn't recognise it:\n#       Brand new - Read\n/);
});

test('a script asks for what the roles in it need, and is plain ASCII but for its comments', () => {
  const app = appWithIds();
  const script = services => app.run(services => { roles = services.map(service => makeRole({ name: 'Köln – 日本 🔧', service, description: 'Für “alle”' })); return buildPowerShell(roles.map(r => rolePlan(r))); }, services);
  const scopes = text => text.match(/^\$scopes = (.*)$/m)[1];
  assert.strictEqual(scopes(script(['intune'])), "'DeviceManagementRBAC.ReadWrite.All'");
  assert.strictEqual(scopes(script(['windows365'])), "'RoleManagement.ReadWrite.CloudPC'");
  assert.strictEqual(scopes(script(['windows365', 'intune'])), "'RoleManagement.ReadWrite.CloudPC', 'DeviceManagementRBAC.ReadWrite.All'");
  const code = script(['intune', 'windows365']).split('\n').filter(line => !line.startsWith('#')).join('\n');
  assert.ok(/^[\n\x20-\x7e]*$/.test(code), code.match(/.*[^\n\x20-\x7e].*/)?.[0]);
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

test('what a group gets follows every edit, with "everywhere" after its tags', () => {
  const r = loadApp().run(() => {
    const plan = (...tags) => makeAssignment({ adminGroups: ['G'], scopeGroups: ['x'], scopeTags: tags });
    roles = [makeRole({ name: 'A', permissions: new Set(['Mobile apps||Read']), assignments: [plan(), plan('HQ', 'Branch')] })];
    saveState();
    const look = () => analyseGroups(roles).map(g => [g.group.name, g.tags.map(t => t.name), g.cells.size]);
    const first = look();
    roles[0].permissions.add('Mobile apps||Delete'); roles[0].assignments[1].adminGroups = ['H'];
    saveState();
    return [first, look()];
  });
  assert.deepStrictEqual(r, [[['G', ['HQ', 'Branch', 'Everywhere'], 1]], [['G', ['Everywhere'], 2], ['H', ['HQ', 'Branch'], 2]]]);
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

test('merging that lets a group see passwords is a warning, whatever it is called', () => {
  const level = (low, high) => loadApp().run((low, high) => {
    roles = [['Low', low, 'HQ'], ['High', high, 'Lab']].map(([name, keys, tag]) => makeRole({ name, permissions: new Set(keys), assignments: [makeAssignment({ name, adminGroups: ['Desk'], scopeGroups: ['x'], scopeTags: [tag] })] }));
    return runChecks(roles[0], roles).filter(f => f.id.startsWith('merged')).map(f => f.level);
  }, low, high);
  assert.deepStrictEqual(level(['Managed devices||Read'], ['Managed devices||Read', 'Managed devices||Read Bios Password']), ['warn']);
  assert.deepStrictEqual(level(['Remote tasks||Reboot now'], ['Remote tasks||View macOS recovery lock password']), ['warn']);
  assert.deepStrictEqual(level(['Remote tasks||Reboot now'], ['Remote tasks||Get FileVault key.']), ['warn']);
  assert.deepStrictEqual(level(['Managed devices||Update'], ['Managed devices||Read']), ['info']);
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

test('comparing shows who has what, and counts the differences', () => {
  const r = loadApp().run(() => {
    const role = (name, ...keys) => makeRole({ name, permissions: new Set(keys) });
    const { sections, differing, shared } = compareRows([role('A', 'Mobile apps||Read', 'Audit data||Read'), role('B', 'Mobile apps||Read', 'Mobile apps||Delete'), role('C', 'Mobile apps||Read')]);
    return { rows: sections.flatMap(s => s.rows.map(row => [s.category, row.action, row.cells.map(Number).join(''), row.differs])), differing, shared };
  });
  assert.deepStrictEqual(r, { differing: 2, shared: 1, rows: [['Audit data', 'Read', '100', true], ['Mobile apps', 'Delete', '010', true], ['Mobile apps', 'Read', '111', false]] });
});

test('comparing starts with roles that have something in common', () => {
  const start = (roles, active) => loadApp().run((all, active) => {
    roles = all.map(([name, service, groupId]) => makeRole({ id: name, name, service, groupId, permissions: new Set(service === 'intune' ? ['Mobile apps||Read'] : []) }));
    activeRoleId = active;
    return [...defaultCompareIds()];
  }, roles, active);
  const intune = n => Array.from({ length: n }, (_, i) => [`i${i}`, 'intune', i > 4 ? 'g' : null]);
  assert.deepStrictEqual(start([...intune(3), ['c0', 'windows365', null]], 'i0'), ['i0', 'i1', 'i2']);
  // Alone, against the built-in role that is closest; or, if there are none, with nothing
  const alone = start([['i0', 'intune', null], ['c0', 'windows365', null]], 'i0');
  assert.ok(alone.length === 2 && alone[1].startsWith('builtin:'), String(alone));
  assert.deepStrictEqual(start([['i0', 'intune', null], ['c0', 'windows365', null]], 'c0'), ['c0']);
  // Many: the ones in the same folder, or else the first few
  assert.deepStrictEqual(start(intune(8), 'i6'), ['i5', 'i6', 'i7']);
  assert.deepStrictEqual(start([...intune(8), ['alone', 'intune', 'h']], 'alone'), ['i0', 'i1', 'i2', 'i3']);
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
// The rows of each sheet of a workbook, read back from the finished file
const sheets = (app, ...args) => app.run(() => {
  const wb = XLSX.read(styleWorkbook(buildWorkbook(roles)), { type: 'array' });
  return Object.fromEntries(wb.SheetNames.map(name => [name, XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, defval: '' })]));
}, ...args);

test('the workbook says what each role has, why, and where it belongs', () => {
  const app = appWithIds();
  app.run(() => {
    groups = [{ id: 'g', name: 'Service desk', collapsed: false }];
    roles = [
      makeRole({ name: 'One', groupId: 'g', description: 'What for', permissions: new Set(['Mobile apps||Read', 'Remote tasks||Wipe']), notes: { 'Mobile apps||Read': 'why', 'Mobile apps||Delete': 'not ticked' },
        unknown: ['Brand new||Read'], assignments: [makeAssignment({ name: 'EMEA', adminGroups: ['Desk', 'Leads'], scopeGroups: ['All users'], scopeTags: ['EMEA'], description: 'first' })] }),
      makeRole({ name: 'Two' }),
    ];
  });
  const book = sheets(app);
  assert.deepStrictEqual(Object.keys(book), ['One', 'Two', 'Assignments', 'Admin Groups', 'Summary']);
  const [header, ...rows] = book.One;
  assert.deepStrictEqual(header, ['Category', 'Action', 'Description', 'Selected', 'Notes']);
  assert.strictEqual(rows.length, 256);
  const wipe = app.run(() => getPermDescription('Remote tasks', 'Wipe')), read = app.run(() => getPermDescription('Mobile apps', 'Read'));
  assert.deepStrictEqual(rows.filter(r => r[3] || r[4]), [
    ['Mobile apps', 'Read', read, 'Yes', 'why'], ['Remote tasks', 'Wipe', wipe, 'Yes', ''],
    ["Not in this app's list", 'Brand new – Read', 'Saved by a newer version of this app.', 'Yes', ''],
  ]);
  assert.ok(book.Two.slice(1).every(r => !r[3] && !r[4]));
  assert.deepStrictEqual(book.Assignments[1], ['One', 'EMEA', 'Desk, Leads', 'All users', 'EMEA', 'first']);
  const summary = book.Summary.slice(1).map(row => Object.fromEntries(book.Summary[0].map((title, i) => [title, row[i]])));
  assert.deepStrictEqual(summary[0], {
    'Role Name': 'One', 'Total Permissions Selected': 2, "Permissions Not In This App's List": 1, 'Categories With Permissions': 2, 'High Impact Permissions': 1,
    'Things To Check': app.run(() => runChecks(roles[0], roles).length), 'Planned Assignments': 1, Folder: 'Service desk', Description: 'What for',
  });
  assert.deepStrictEqual([summary[1].Folder, summary[1].Description, summary[1]['Total Permissions Selected']], ['', '', 0]);
});

test('the workbook says what has changed since the import, and why', () => {
  const app = appWithIds();
  importInto(app, roleDef(1, 'Apps', [APPS('Read'), APPS('Delete')]));
  app.run(() => { const r = roles[0]; r.name = 'Apps team'; r.permissions.add('Remote tasks||Wipe'); r.permissions.delete('Mobile apps||Delete'); r.notes = { 'Remote tasks||Wipe': 'Ticket 42' }; });
  assert.deepStrictEqual(sheets(app).Changes, [
    ['Role Name', 'Since Import From Intune', 'Category', 'Permission', 'High Impact', 'Notes'],
    ['Apps team', 'Changed', '', 'Renamed from "Apps"', '', ''],
    ['Apps team', 'Added', 'Remote tasks', 'Wipe', 'Yes', 'Ticket 42'],
    ['Apps team', 'Removed', 'Mobile apps', 'Delete', '', ''],
  ]);
});

test('the rows of what a role has are the ones that are highlighted', () => {
  const marked = loadApp().run(() => {
    roles = [makeRole({ name: 'One', permissions: new Set(['Mobile apps||Read']) })];
    const at = PERMISSIONS_DATA.flatMap(c => c.permissions.map(p => permKey(c.category, p.action))).indexOf('Mobile apps||Read') + 2;
    const zip = XLSX.CFB.read(styleWorkbook(buildWorkbook(roles)), { type: 'array' });
    const xml = new TextDecoder().decode(new Uint8Array(XLSX.CFB.find(zip, '/xl/worksheets/sheet1.xml').content));
    const green = Object.keys(EXCEL_STYLES).flatMap((name, i) => (name.startsWith('selected') ? [String(i)] : []));
    const cells = [...xml.matchAll(/<c r="([A-Z]+)([0-9]+)" s="([0-9]+)"/g)].filter(m => green.includes(m[3]));
    return { rows: [...new Set(cells.map(m => Number(m[2])))], expected: [at], columns: cells.map(m => m[1]).join('') };
  });
  assert.deepStrictEqual(marked.rows, marked.expected);
  assert.strictEqual(marked.columns, 'ABCDE');
});

test('the workbook names the roles that give a group what is on each row, and no others', () => {
  const rows = roles => loadApp().run(list => {
    roles = list.map(([name, service, keys, ...tags]) => makeRole({ name, service, permissions: new Set(keys), assignments: [makeAssignment({ adminGroups: ['G'], scopeGroups: ['x'], scopeTags: tags })] }));
    return groupAccessRows(roles).map(r => r.slice(1));
  }, roles);
  const cloud = 'Windows 365: CloudPCs';
  assert.deepStrictEqual(rows([['A', 'windows365', [`${cloud}||Read`], 'HQ'], ['B', 'windows365', [`${cloud}||Restore`], 'Branch']]),
    [[cloud, 'HQ', 'Read', '', 'A'], [cloud, 'Branch', 'Restore', '', 'B']]);
  // Merging takes them to each other's tags, and then both have a part in it
  assert.deepStrictEqual(rows([['A', 'intune', ['Mobile apps||Read'], 'HQ'], ['B', 'intune', ['Mobile apps||Delete'], 'Branch']]),
    [['Mobile apps', 'HQ', 'Read', 'Delete', 'A, B'], ['Mobile apps', 'Branch', 'Delete', 'Read', 'A, B']]);
  // Nothing to merge, and one that reaches everywhere
  assert.deepStrictEqual(rows([['A', 'intune', ['Mobile apps||Read'], 'HQ'], ['B', 'intune', ['Audit data||Read'], 'Branch']]),
    [['Audit data', 'Branch', 'Read', '', 'B'], ['Mobile apps', 'HQ', 'Read', '', 'A']]);
  assert.deepStrictEqual(rows([['A', 'intune', ['Mobile apps||Read'], 'HQ'], ['B', 'intune', ['Mobile apps||Read', 'Mobile apps||Delete']]]),
    [['Mobile apps', 'HQ', 'Delete, Read', '', 'A, B'], ['Mobile apps', 'None (everything)', 'Delete, Read', '', 'B']]);
});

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
