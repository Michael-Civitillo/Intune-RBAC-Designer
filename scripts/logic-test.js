// Tests the parts of the app where a mistake would do harm without being seen: what an import
// keeps, what an update would change in a live role, and what the exports say.
//
//   node scripts/logic-test.js

const assert = require('assert');
const { loadApp } = require('./load-app');

let failures = 0;
function test(name, fn) {
  try { fn(); console.log(`ok    ${name}`); }
  catch (err) { failures++; console.log(`FAIL  ${name}\n${String(err.stack || err).split('\n').slice(0, 12).join('\n')}`); }
}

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

// ── Saving and loading ────────────────────────────────────────────────────────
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

console.log(failures ? `\n${failures} test(s) failed` : '\nAll tests passed');
process.exit(failures ? 1 : 0);
