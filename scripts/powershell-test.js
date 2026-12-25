// Runs the PowerShell that the app writes, for real, against a stand-in for Microsoft Graph.
// These scripts change who can do what in someone's tenant, so reading them isn't enough.
//
//   node scripts/powershell-test.js              uses every PowerShell it can find
//   node scripts/powershell-test.js --require    fails if there is none (for the build)
//
// Each test starts a small web server that behaves the way Microsoft documents: roles in pages,
// 404 for a role that is gone, and Multi Admin Approval with its reason, request ID and wait.
// The Microsoft.Graph.Authentication module isn't needed: scripts/graph-stand-in.ps1 provides
// the three commands the script takes from it. To use the real module instead, put the folder
// it was saved to in GRAPH_MODULES.

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { loadApp } = require('./load-app');

// ── The stand-in for Graph ────────────────────────────────────────────────────
const PATHS = { intune: '/beta/deviceManagement/roleDefinitions', windows365: '/beta/roleManagement/cloudPC/roleDefinitions' };
const PAGE = 2;
// The permissions Microsoft lists for reading and for changing each kind of role. Any one will do.
const NEEDS = {
  intune: { read: ['DeviceManagementRBAC.Read.All', 'DeviceManagementRBAC.ReadWrite.All'], change: ['DeviceManagementRBAC.ReadWrite.All'] },
  windows365: {
    read: ['RoleManagement.Read.CloudPC', 'CloudPC.Read.All', 'RoleManagement.ReadWrite.CloudPC', 'CloudPC.ReadWrite.All', 'RoleManagement.Read.All'],
    change: ['DeviceManagementRBAC.ReadWrite.All', 'CloudPC.ReadWrite.All', 'RoleManagement.ReadWrite.CloudPC'],
  },
};

// `hidden`: this account isn't shown the approval requests it makes
// `deaf`: once something has been changed, roles can't be read any more
function startGraph({ intune = [], windows365 = [], approval = null, approved = null, hidden = false, deaf = false } = {}) {
  const roles = { intune: new Map(intune.map(r => [r.id, r])), windows365: new Map(windows365.map(r => [r.id, r])) };
  const requests = new Map();   // approval request ID -> { method, url, body, polls, status }
  const log = [];
  let made = 0;
  if (approved) requests.set(approved.id, { ...approved, status: 'approved', polls: 0 });

  const server = http.createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', d => { body += d; });
    req.on('end', () => {
      const url  = new URL(req.url, 'http://graph');
      const send = (status, data, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', ...headers }); res.end(data === undefined ? undefined : JSON.stringify(data)); };
      const fail = (status, message, headers) => send(status, { error: { code: 'BadRequest', message } }, headers);
      if (req.method !== 'GET') log.push({ method: req.method, url: url.pathname, body, headers: req.headers });

      if (url.pathname === '/beta/deviceManagement/operationApprovalRequests') {
        const id = /requestId eq '([^']+)'/.exec(url.searchParams.get('$filter') || '')?.[1];
        const found = requests.get(id);
        if (found && found.status === 'needsApproval' && ++found.polls > 2) found.status = approval;
        return send(200, { value: found && !hidden ? [{ id, status: found.status }] : [] });
      }

      const service = Object.keys(PATHS).find(s => url.pathname.startsWith(PATHS[s]));
      if (!service) return fail(404, `Nothing at ${url.pathname}`);
      const store = roles[service], id = url.pathname.slice(PATHS[service].length + 1);

      // Only the stand-in for the module says what was granted
      const granted = req.headers['x-granted-scopes'], needs = NEEDS[service][req.method === 'GET' ? 'read' : 'change'];
      if (granted !== undefined && !needs.some(scope => granted.split(' ').includes(scope))) return fail(403, `Insufficient privileges to ${req.method} ${service} roles with: ${granted}`);
      if (deaf && req.method === 'GET' && log.length) return fail(500, 'Something went wrong');   // not a 503: the real module would keep trying

      if (req.method === 'GET') {
        if (id) return store.has(id) ? send(200, store.get(id)) : fail(404, 'Resource not found');
        const from = Number(url.searchParams.get('$skiptoken') || 0), all = [...store.values()];
        return send(200, {
          '@odata.context': `https://graph.microsoft.com/beta/$metadata#${PATHS[service].slice(6)}`,
          value: all.slice(from, from + PAGE),
          ...(from + PAGE < all.length ? { '@odata.nextLink': `http://${req.headers.host}${PATHS[service]}?$skiptoken=${from + PAGE}` } : {}),
        });
      }

      if (approval) {
        const code = req.headers['x-msft-approval-code'], reason = req.headers['x-msft-approval-justification'];
        if (!code && !reason) return fail(400, 'The x-msft-approval-justification header is required for this operation.');
        if (!code) {
          const requestId = `aabb1234-5678-4012-abcd-${String(++made).padStart(12, '0')}`;
          requests.set(requestId, { method: req.method, url: url.pathname, body, status: 'needsApproval', polls: 0, reason: Buffer.from(reason, 'base64').toString('utf8') });
          return fail(412, `{"Message":"Approval Required. x-msft-approval-code: ${requestId}"}`, { 'x-msft-approval-code': requestId });
        }
        const request = requests.get(code);
        if (!request || request.status !== 'approved') return fail(400, 'The approval code is not valid.');
        if (request.method !== req.method || request.url !== url.pathname || request.body !== body) return fail(400, 'This is not the request that was approved.');
        request.status = 'completed';
      }

      const change = JSON.parse(body);
      if (req.method === 'POST') {
        const role = { ...change, id: `99999999-0000-4000-8000-${String(++made).padStart(12, '0')}`, isBuiltIn: false };
        store.set(role.id, role);
        return send(201, role);
      }
      if (!store.has(id)) return fail(404, 'Resource not found');
      store.set(id, { ...store.get(id), ...change });
      return service === 'intune' ? send(200, store.get(id)) : send(204);
    });
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({
    base: `http://127.0.0.1:${server.address().port}/`, log, requests,
    roles: service => [...roles[service].values()], stop: () => server.close(),
  })));
}

// ── Running a script ──────────────────────────────────────────────────────────
// `copied`: pasted into an editor that saves plain UTF-8. Windows PowerShell 5.1 takes that for the PC's
// own code page; here the misreading is done beforehand, so that every version gets to see it.
function run(engine, script, graph, answers = [], { copied = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'intune-script-'));
  const file = path.join(dir, 'script.ps1');
  if (copied) script = new TextDecoder('windows-1252').decode(Buffer.from(script, 'utf8'));
  fs.writeFileSync(file, '\ufeff' + script);   // as the app saves it
  fs.writeFileSync(path.join(dir, 'answers.txt'), JSON.stringify(answers));
  return new Promise(resolve => {
    // The real module keeps its settings in the home folder, where parallel tests would collide
    const env = process.env.GRAPH_MODULES ? { ...process.env, HOME: dir, USERPROFILE: dir } : process.env;
    const child = spawn(engine, ['-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'graph-stand-in.ps1'), file, graph.base, path.join(dir, 'answers.txt')], { cwd: dir, env });
    let out = '';
    child.stdout.setEncoding('utf8'); child.stdout.on('data', d => { out += d; });
    child.stderr.setEncoding('utf8'); child.stderr.on('data', d => { out += d; });
    const timer = setTimeout(() => child.kill(), 90_000);
    child.on('close', code => {
      clearTimeout(timer);
      const files = Object.fromEntries(fs.readdirSync(dir).filter(f => f.endsWith('.json')).map(f => [f, fs.readFileSync(path.join(dir, f), 'utf8')]));
      fs.rmSync(dir, { recursive: true, force: true });
      // Windows PowerShell wraps long lines to the width of the window, so line breaks mean nothing
      resolve({ code, files, out: out.replace(/\x1b\[[0-9;]*m/g, '').replace(/\s+/g, ' ') });
    });
  });
}

// ── Roles to work with ────────────────────────────────────────────────────────
const ID = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const APPS = a => `Microsoft.Intune_Mobileapps_${a}`;
const EXTRA = 'Microsoft.Intune_Brandnew_Read';
const liveRole = (n, name, ids, description = 'As in Intune') => ({
  id: ID(n), displayName: name, description, isBuiltIn: false,
  rolePermissions: [{ actions: ids, resourceActions: [{ allowedResourceActions: ids, notAllowedResourceActions: [] }] }],
});
const cloudRole = (n, name, ids) => ({ id: ID(n), displayName: name, description: '', isBuiltIn: false, rolePermissions: [{ allowedResourceActions: ids, condition: null }] });
const allowed = role => role.rolePermissions.flatMap(p => p.allowedResourceActions || p.resourceActions.flatMap(a => a.allowedResourceActions)).sort();

function app() {
  const a = loadApp();
  a.run(() => {
    PERMISSIONS_DATA.forEach(c => c.permissions.forEach(p => { graphIds.ids[permKey(c.category, p.action)] = `Microsoft.Intune_${c.category.replace(/\W/g, '')}_${p.action.replace(/\W/g, '')}`; }));
  });
  return a;
}
const scriptFor = a => a.run(() => buildPowerShell(roles.map(r => rolePlan(r))));
// An app that has imported `defs`, after which `edit` changed something
function edited(defs, edit) {
  const a = app();
  a.run(value => importRoleDefinitions(readRoleDefinitions({ value })), defs);
  a.run(edit);
  return a;
}
const addAndRemove = () => { roles[0].permissions.add('Mobile apps||Create'); roles[0].permissions.delete('Mobile apps||Delete'); roles[0].description = 'New text'; };
const LIVE = liveRole(1, 'App team', [APPS('Read'), APPS('Delete'), EXTRA]);
const WANTED = [APPS('Create'), APPS('Read'), EXTRA].sort();

// ── The tests ─────────────────────────────────────────────────────────────────
const tests = {
  async 'creates both kinds of role, and never a second one'(ps) {
    const a = app();
    const names = ["O'Brien\u2019s $(Remove-Item x) '@ \"team\" `n", 'Zo\u00eb \u2013 \u65e5\u672c'];
    a.run(([one, two]) => {
      roles.push(makeRole({ name: one, description: "Line one\n'@\n& calc.exe\n\u2018@", permissions: new Set(['Mobile apps||Read', 'Mobile apps||Create']),
        assignments: [makeAssignment({ name: "x'\n& calc.exe", adminGroups: ['Admins'] })] }));
      roles.push(makeRole({ name: two, service: 'windows365', permissions: new Set(['Windows 365: CloudPCs||Read', 'Windows 365: Azure Network Connections||Read']) }));
    }, names);
    const graph = await startGraph({ intune: [liveRole(1, 'A', []), liveRole(2, 'B', []), liveRole(3, 'C', [])] });
    const script = scriptFor(a);
    const once = await run(ps, script, graph, ['n']);
    assert.match(once.out, /Saved, and checked\..*Saved, and checked\./, once.out);
    const [made] = graph.roles('intune').slice(3), [cloud] = graph.roles('windows365');
    assert.strictEqual(made.displayName, names[0]);
    assert.strictEqual(made.description, "Line one\n'@\n& calc.exe\n\u2018@");
    assert.deepStrictEqual(allowed(made), [APPS('Create'), APPS('Read')]);
    assert.strictEqual(cloud.displayName, names[1]);
    assert.deepStrictEqual(allowed(cloud), ['Microsoft.CloudPC/CloudPCs/Read', 'Microsoft.CloudPC/OnPremisesConnections/Read']);
    const twice = await run(ps, script, graph);
    assert.match(twice.out, /already exists.*already exists/, twice.out);
    assert.strictEqual(graph.log.length, 2, 'the second run must not send anything');
    graph.stop();
  },

  async 'survives being copied into an editor'(ps) {
    const names = ["K\u00f6ln's \\ \u201cDesk\u201d \u2013 \u65e5\u672c", 'Zo\u00eb'];
    const a = edited([{ ...LIVE, displayName: names[0] }], () => { roles[0].permissions.add('Mobile apps||Create'); });
    a.run(name => { roles.push(makeRole({ name, description: 'F\u00fcr alle', permissions: new Set(['Mobile apps||Read']) })); }, names[1]);
    const graph = await startGraph({ intune: [{ ...LIVE, displayName: names[0] }] });
    const { out } = await run(ps, scriptFor(a), graph, ['y', 'n'], { copied: true });
    assert.match(out, /Saved, and checked\..*Saved, and checked\./, out);
    assert.deepStrictEqual(graph.roles('intune').map(r => r.displayName), names);
    assert.strictEqual(graph.roles('intune')[1].description, 'F\u00fcr alle');
    // And it still finds a role of that name
    const again = await run(ps, a.run(name => buildPowerShell([rolePlan(roles.find(r => r.name === name))]), names[1]), graph, [], { copied: true });
    assert.match(again.out, /already exists/, again.out);
    graph.stop();
  },

  async 'doesn\'t call a change a failure because it can\'t be checked'(ps) {
    const a = edited([LIVE], addAndRemove);
    a.run(() => { roles.push(makeRole({ name: 'Cloud', service: 'windows365', permissions: new Set(['Windows 365: CloudPCs||Read']) })); });
    const graph = await startGraph({ intune: [LIVE], deaf: true });
    const { out } = await run(ps, a.run(() => buildPowerShell([rolePlan(roles[0])])), graph, ['y', 'y']);
    assert.match(out, /App team: Intune accepted the change, but it couldn't be read back to check it: Graph answered 500\. Something went wrong/, out);
    assert.match(out, /The file couldn't be saved: .* The changes to your roles are not affected\./, out);
    assert.deepStrictEqual(allowed(graph.roles('intune')[0]), WANTED);
    graph.stop();
  },

  async 'updates a live role, and saves a file the app can read'(ps) {
    const a = edited([LIVE], addAndRemove);
    const graph = await startGraph({ intune: [liveRole(8, 'X', []), liveRole(9, 'Y', []), LIVE] });
    const { out, files } = await run(ps, scriptFor(a), graph, ['maybe', 'y', 'y']);
    assert.match(out, /\* Description changed \+ Mobile apps \S+ Create - Mobile apps \S+ Delete/, out);
    assert.match(out, /Saved, and checked\./, out);
    assert.deepStrictEqual(graph.log.map(l => `${l.method} ${l.url}`), [`PATCH ${PATHS.intune}/${ID(1)}`]);
    const role = graph.roles('intune')[2];
    assert.deepStrictEqual(allowed(role), WANTED);
    assert.strictEqual(role.description, 'New text');
    // Bringing that file back in settles the change
    const after = a.run(text => { importRoleDefinitions(readRoleDefinitions(parseJson(text)).filter(d => d.name === 'App team')); return { toast: lastToast.text, changes: liveChanges(roles[0]).length, count: roles.length }; }, files['intune-roles.json']);
    assert.deepStrictEqual(after, { toast: '1 role brought up to date.', changes: 0, count: 1 });
    graph.stop();
  },

  async 'updates a Windows 365 role'(ps) {
    const live = cloudRole(5, 'Cloud desk', ['Microsoft.CloudPC/CloudPCs/Read', 'Microsoft.CloudPC/Unheard/Of']);
    const a = edited([live], () => { roles[0].permissions.add('Windows 365: CloudPCs||Reboot'); });
    const graph = await startGraph({ windows365: [live] });
    const { out } = await run(ps, scriptFor(a), graph, ['y', 'n']);
    assert.match(out, /Saved, and checked\./, out);
    assert.deepStrictEqual(allowed(graph.roles('windows365')[0]), ['Microsoft.CloudPC/CloudPCs/Read', 'Microsoft.CloudPC/CloudPCs/Reboot', 'Microsoft.CloudPC/Unheard/Of']);
    graph.stop();
  },

  async 'leaves a role alone that somebody else changed, that is gone, or when told no'(ps) {
    const a = edited([LIVE], addAndRemove);
    const script = scriptFor(a);
    const changed = await startGraph({ intune: [liveRole(1, 'App team', [APPS('Read'), APPS('Assign'), EXTRA])] });
    const gone    = await startGraph({ intune: [] });
    const told    = await startGraph({ intune: [LIVE] });
    const [one, two, three] = await Promise.all([run(ps, script, changed), run(ps, script, gone), run(ps, script, told, ['n'])]);
    assert.match(one.out, /somebody has changed this role/, one.out);
    assert.match(one.out, /\+ Microsoft\.Intune_Mobileapps_Assign - Microsoft\.Intune_Mobileapps_Delete/, one.out);
    assert.match(two.out, /not in this tenant any more/, two.out);
    assert.match(three.out, /Left as it was/, three.out);
    [changed, gone, told].forEach(g => { assert.strictEqual(g.log.length, 0); g.stop(); });
  },

  async 'asks for a reason and waits where changes need approval'(ps) {
    const a = edited([LIVE], addAndRemove);
    a.run(() => { roles.push(makeRole({ name: 'Second', permissions: new Set(['Mobile apps||Read']) })); });
    const graph = await startGraph({ intune: [LIVE], approval: 'approved' });
    // yes to the update, then a reason, then Enter to give the same reason for the next role
    const { out } = await run(ps, scriptFor(a), graph, ['y', 'Ticket 42, Zo\u00eb', '', 'n']);
    assert.match(out, /Approved\. Saved, and checked\..*Approved\. Saved, and checked\./, out);
    assert.deepStrictEqual([...graph.requests.values()].map(r => [r.reason, r.status]), [['Ticket 42, Zo\u00eb', 'completed'], ['Ticket 42, Zo\u00eb', 'completed']]);
    assert.deepStrictEqual(allowed(graph.roles('intune')[0]), WANTED);
    assert.strictEqual(graph.roles('intune').length, 2);
    graph.stop();
  },

  async 'asks, rather than waiting for ever, when it can\'t see the request'(ps) {
    const a = edited([LIVE], addAndRemove);
    const graph = await startGraph({ intune: [LIVE], approval: 'approved', hidden: true });
    // yes to the update, a reason, Enter once it has been approved
    const { out } = await run(ps, scriptFor(a), graph, ['y', 'Because', '', 'n']);
    assert.match(out, /can't be looked up from here: this account can't see it\. Press Enter once it has been approved: Saved, and checked\./, out);
    assert.deepStrictEqual(allowed(graph.roles('intune')[0]), WANTED);
    graph.stop();
  },

  async 'isn\'t put off by spaces in a live name'(ps) {
    const spaced = { ...LIVE, displayName: ' App  team ' };
    const a = edited([spaced], addAndRemove);
    const graph = await startGraph({ intune: [spaced] });
    const { out } = await run(ps, scriptFor(a), graph, ['y', 'n']);
    assert.match(out, /Saved, and checked\./, out);
    assert.deepStrictEqual(allowed(graph.roles('intune')[0]), WANTED);
    // But a different name is still somebody else's change
    const renamed = await startGraph({ intune: [{ ...LIVE, displayName: 'App teams' }] });
    const stopped = await run(ps, scriptFor(a), renamed);
    assert.match(stopped.out, /somebody has changed this role.*\* Name: App teams/, stopped.out);
    assert.strictEqual(renamed.log.length, 0);
    [graph, renamed].forEach(g => g.stop());
  },

  async 'makes another role beside a live one, under another name'(ps) {
    const a = edited([LIVE], addAndRemove);
    const graph = await startGraph({ intune: [LIVE] });
    const as = name => run(ps, a.run(name => buildPowerShell([rolePlan(roles[0], { asNew: true, name })]), name), graph, name === 'App team' ? [] : ['n']);
    const same = await as('App team');
    assert.match(same.out, /already exists in this tenant, so nothing was created.*give this one a different name/, same.out);
    assert.strictEqual(graph.log.length, 0);
    const other = await as('App team North');
    assert.match(other.out, /Saved, and checked\./, other.out);
    assert.deepStrictEqual(graph.roles('intune').map(r => [r.displayName, allowed(r).length]), [['App team', 3], ['App team North', 3]]);
    graph.stop();
  },

  async 'stops when a request is rejected, and picks up one that was approved earlier'(ps) {
    const a = edited([LIVE], addAndRemove);
    const script = scriptFor(a);
    const no = await startGraph({ intune: [LIVE], approval: 'rejected' });
    const rejected = await run(ps, script, no, ['y', 'Please']);
    assert.match(rejected.out, /approval request is rejected/, rejected.out);
    assert.deepStrictEqual(allowed(no.roles('intune')[0]), allowed(LIVE));
    // Same request, approved while nobody was waiting
    const sent = no.log[0];
    const later = await startGraph({ intune: [LIVE], approval: 'approved', approved: { id: 'aabb1234-5678-4012-abcd-0000000000ff', method: sent.method, url: sent.url, body: sent.body } });
    const resumed = await run(ps, script, later, ['y', 'aabb1234-5678-4012-abcd-0000000000ff', 'n']);
    assert.match(resumed.out, /Saved, and checked\./, resumed.out);
    assert.deepStrictEqual(allowed(later.roles('intune')[0]), WANTED);
    [no, later].forEach(g => g.stop());
  },
};

(async () => {
  const wanted = process.env.POWERSHELL ? [process.env.POWERSHELL] : ['pwsh', 'powershell'];
  const engines = wanted.map(engine => {
    const found = spawnSync(engine, ['-NoLogo', '-NoProfile', '-Command', '$PSVersionTable.PSVersion.ToString()'], { encoding: 'utf8' });
    return found.status === 0 ? { engine, version: found.stdout.trim() } : null;
  }).filter(Boolean);
  if (!engines.length) {
    const required = process.argv.includes('--require');
    console.log(`${required ? 'FAIL  ' : ''}No PowerShell found, so the scripts weren't run.`);
    process.exit(required ? 1 : 0);
  }

  let failures = 0;
  await Promise.all(engines.flatMap(({ engine, version }) => Object.entries(tests).map(async ([name, test]) => {
    try { await test(engine); console.log(`ok    PowerShell ${version}: ${name}`); }
    catch (err) { failures++; console.log(`FAIL  PowerShell ${version}: ${name}\n${String(err.stack || err).split('\n').slice(0, 45).join('\n')}`); }
  })));
  console.log(failures ? `\n${failures} test(s) failed` : '\nAll tests passed');
  process.exit(failures ? 1 : 0);
})();
