// ── The bridge to Intune ──────────────────────────────────────────────────────
// The app never connects to a tenant. It reads files exported from one, and writes a script (or
// JSON) that somebody runs against one.
//
// A role that came from Intune stays linked to the live role it was made from:
//
//   role.live = { id, name, description, actions: { actionId: permKey | null }, readAt }
//
// That is the live role as it was when last imported. Comparing it with the role as it is now
// gives the changes made here, and lets the update script notice if somebody else has changed
// the live role in the meantime. `actions` lists everything Intune said the role allows. Those
// the permission list doesn't have are null there and are carried along in `role.unlisted`, so
// that updating a role never strips a permission just because the app can't show it.

const GRAPH_IDS_KEY = 'intuneRbacGraphIds';
const GRAPH_ROOT    = 'https://graph.microsoft.com/';
const GRAPH_BASE    = `${GRAPH_ROOT}beta/deviceManagement`;
const IMPORT_FOLDER = 'Imported from Intune';

// Where Microsoft Graph keeps each kind of custom role, what it takes to read and change them there,
// and how it writes down what one allows
const ROLE_API = {
  intune: {
    path: 'beta/deviceManagement/roleDefinitions',
    toRead: 'DeviceManagementRBAC.Read.All', toChange: 'DeviceManagementRBAC.ReadWrite.All',
    type: { '@odata.type': '#microsoft.graph.deviceAndAppManagementRoleDefinition' },
    onCreate: { isBuiltIn: false },
    allow: ids => [{
      '@odata.type': 'microsoft.graph.rolePermission',
      resourceActions: [{
        '@odata.type': 'microsoft.graph.resourceAction',
        allowedResourceActions: ids,
        notAllowedResourceActions: [],
      }],
    }],
  },
  windows365: {
    path: 'beta/roleManagement/cloudPC/roleDefinitions',
    toRead: 'RoleManagement.Read.CloudPC', toChange: 'RoleManagement.ReadWrite.CloudPC',
    type: {},
    onCreate: {},
    allow: ids => [{ allowedResourceActions: ids }],
  },
};

// ── Permission IDs ────────────────────────────────────────────────────────────
// Graph identifies every permission by an ID. For Intune's, Microsoft publishes no list: they are
// learned once from the tenant (GET /deviceManagement/resourceOperations) and kept locally.
// Windows 365's follow a documented pattern, so they can be worked out.
//
//   ids:    permKey -> ID
//   others: ID -> [category, permission, permKey?], for what the tenant lists under a name that the
//           app doesn't have. The permKey is there if the description is that of a permission the
//           app does have. Then it is a guess that the two are one, and `ids` may have it too.
let graphIds = { ids: {}, others: {}, loadedAt: null, source: '' };

function normName(text) {
  return String(text || '').toLowerCase().replace(/\s+/g, ' ').trim().replace(/\.$/, '');
}

const CATALOG_BY_NAME = new Map();   // "category|action" -> permKey
const CATALOG_BY_DESC = new Map();   // "category|description" -> permKey (fallback)
PERM_INDEX.forEach((perm, key) => {
  if (perm.service !== 'intune') return;
  CATALOG_BY_NAME.set(`${normName(perm.category)}|${normName(perm.action)}`, key);
  CATALOG_BY_DESC.set(`${normName(perm.category)}|${normName(perm.description)}`, key);
});
// A tenant may still use a name Microsoft has since changed
PERMISSION_RENAMES.forEach(({ category, from, to }) => {
  const oldName = `${normName(category)}|${normName(from)}`;
  if (!CATALOG_BY_NAME.has(oldName)) CATALOG_BY_NAME.set(oldName, permKey(category, to));
});

function loadGraphIds() {
  try {
    const saved = JSON.parse(stored(GRAPH_IDS_KEY));
    if (!saved || !saved.ids || typeof saved.ids !== 'object') return;
    const named = {}, others = {}, listed = saved.others || {};
    // An update of the app may have brought a permission's new name
    const nameNow = key => [...migratePermissions([key])][0];
    Object.entries(saved.ids).forEach(([key, id]) => {
      if (!isActionId(id) || (Array.isArray(listed[id]) && listed[id][2])) return;
      if (nameNow(key) === key || !named[nameNow(key)]) named[nameNow(key)] = id;
    });
    // Or the permission itself, which the tenant's list already had
    Object.entries(listed).forEach(([id, name]) => {
      if (!isActionId(id) || !Array.isArray(name) || name.length < 2 || !name.every(text => typeof text === 'string')) return;
      const [category, action, alike] = name;
      const key = CATALOG_BY_NAME.get(`${normName(category)}|${normName(action)}`);
      if (key && !named[key]) named[key] = id;
      else others[id] = alike ? [category, action, nameNow(alike)] : [category, action];
    });
    graphIds = { ...settleIds(named, others), loadedAt: saved.loadedAt || null, source: saved.source || '' };
  } catch { /* keep the empty default */ }
}

// Returns whether that worked. If not, it is tried again with the next save of the roles.
let idsUnsaved = false;
function saveGraphIds() {
  idsUnsaved = !persist(GRAPH_IDS_KEY, JSON.stringify(graphIds));
  return !idsUnsaved;
}

// How many of Intune's permissions have a known ID
function graphIdCount() {
  let n = 0;
  PERM_INDEX.forEach((perm, key) => { if (perm.service === 'intune' && graphIds.ids[key]) n++; });
  return n;
}

// IDs end up in a script, so only the shape Microsoft uses is accepted
function isActionId(id) { return typeof id === 'string' && /^[A-Za-z0-9][\w./:-]{0,199}$/.test(id); }
function cleanActionIds(list) { return Array.isArray(list) ? [...new Set(list.filter(isActionId))] : []; }

// Graph answers { value: [...] }. After some tooling that is a bare array or a single object, and
// this app's own script saves an array of such answers, one for each page.
function asList(data) {
  const isPage = d => d && typeof d === 'object' && Array.isArray(d.value);
  if (Array.isArray(data)) return data.flatMap(d => (isPage(d) ? d.value : [d]));
  if (isPage(data)) return data.value;
  return data && typeof data === 'object' ? [data] : [];
}

// Whether an answer from Graph, or the last of several, says that it goes on
function hasMorePages(data) {
  const last = Array.isArray(data) ? data[data.length - 1] : data;
  return !!(last && last['@odata.nextLink']);
}

// Finds the permission each entry stands for, by its name
function readResourceOperations(data) {
  const named = {}, others = {};
  asList(data).filter(op => op && isActionId(op.id)).forEach(op => {
    const category = op.resourceName || op.resource;
    const key = CATALOG_BY_NAME.get(`${normName(category)}|${normName(op.actionName)}`);
    if (key) { named[key] = op.id; return; }
    const alike = CATALOG_BY_DESC.get(`${normName(category)}|${normName(op.description)}`);
    others[op.id] = [oneLine(category) || '?', oneLine(op.actionName) || op.id, ...(alike ? [alike] : [])];
  });
  return { ...settleIds(named, others), incomplete: hasMorePages(data) };
}

// A permission that has been renamed can still be told by its description, but only where nothing
// else comes into question: an ID on the wrong permission would have a script grant something
// nobody asked for.
function settleIds(named, others) {
  const taken = new Set(Object.values(named)), alike = new Map();
  const rest  = Object.entries(others).filter(([id]) => !taken.has(id));
  rest.forEach(([id, [, , key]]) => {
    if (key && !named[key]) alike.set(key, [...(alike.get(key) || []), id]);
  });
  const ids = { ...named };
  alike.forEach((candidates, key) => { if (candidates.length === 1) ids[key] = candidates[0]; });
  return { ids, others: Object.fromEntries(rest) };
}

// Adds a file to what is known already. Returns whether that could be saved.
//
// An ID stays the same when Microsoft renames what it stands for, so a permission that was found by
// its name once keeps its ID, unless the file has the name for another one. Guesses are made again
// over all that is known.
function addGraphIds(read, source) {
  const byName   = known => Object.entries(known.ids).filter(([, id]) => !Object.hasOwn(known.others, id));
  const inFile   = new Set([...Object.values(read.ids), ...Object.keys(read.others)]);
  const namedNow = new Set(byName(read).map(([, id]) => id));
  const fromList = byName(graphIds).filter(([key]) => PERM_INDEX.get(key)?.service !== 'windows365');
  // A file with nearly all the IDs known so far is a newer list, and what it no longer has is gone.
  // Any other is taken for one page of several.
  const known  = [...fromList.map(([, id]) => id), ...Object.keys(graphIds.others)];
  const newer  = !read.incomplete && known.filter(id => inFile.has(id)).length > known.length * 0.9;
  const gone   = new Set(newer ? known.filter(id => !inFile.has(id)) : []);
  const named  = Object.fromEntries([...byName(graphIds).filter(([, id]) => !gone.has(id) && !namedNow.has(id)), ...byName(read)]);
  const others = Object.fromEntries([...Object.entries(graphIds.others).filter(([id]) => !gone.has(id)), ...Object.entries(read.others)]);
  graphIds = { ...settleIds(named, others), loadedAt: new Date().toISOString(), source };
  return saveGraphIds();
}

// Windows 365: Microsoft.CloudPC/<resource>/<action>. The tenant's own spelling is compared
// without spaces, punctuation or case.
const squash = text => String(text).toLowerCase().replace(/[^a-z0-9]/g, '');
const WINDOWS_365_KEYS = new Map();   // "resource/action", squashed -> permKey
WINDOWS_365_PERMISSIONS.forEach(cat => cat.permissions.forEach(p => {
  [cat.label, cat.resource].filter(Boolean).forEach(name =>
    WINDOWS_365_KEYS.set(`${squash(name)}/${squash(p.action)}`, permKey(cat.category, p.action)));
}));

function windows365Key(id) {
  const parts = /^Microsoft\.CloudPC\/([^/]+)\/([^/]+)$/i.exec(id);
  return parts ? WINDOWS_365_KEYS.get(`${squash(parts[1])}/${squash(parts[2])}`) : undefined;
}

// Every Windows 365 ID seen in a tenant is remembered: the exact ID beats one that was worked out
function learnWindows365Ids(ids) {
  let learned = false;
  ids.forEach(id => {
    const key = windows365Key(id);
    if (key && graphIds.ids[key] !== id) { graphIds.ids[key] = id; learned = true; }
  });
  if (learned) saveGraphIds();
}

// Returns a function that gives the permission an ID stands for. Without one, that is null if the
// tenant lists the ID as something else, and undefined if nothing is known about it.
function keyFinder(service) {
  if (service === 'windows365') return windows365Key;
  const keys = new Map(Object.keys(graphIds.others).map(id => [id.toLowerCase(), null]));
  Object.entries(graphIds.ids).forEach(([key, id]) => {
    if (PERM_INDEX.get(key)?.service === service) keys.set(String(id).toLowerCase(), key);
  });
  return id => keys.get(id.toLowerCase());
}

// The IDs that stand for a permission: one, or none while there is no way to know it. `guessed`
// means it was worked out from the pattern and no tenant has confirmed it yet.
function idsForKey(key, role) {
  const live = liveIdsForKey(key, role);
  if (live.length) return { ids: live, guessed: false };
  if (graphIds.ids[key]) return { ids: [graphIds.ids[key]], guessed: false };
  const { service, category, action } = PERM_INDEX.get(key) || {};
  const resource = service === 'windows365' && WINDOWS_365_PERMISSIONS.find(c => c.category === category).resource;
  return resource ? { ids: [`Microsoft.CloudPC/${resource}/${action}`], guessed: true } : { ids: [], guessed: false };
}

// The IDs a permission had in the live role when it was imported. More than one if Intune lists it
// under two spellings; an update has to send them all, or it would take one away.
function liveIdsForKey(key, role) {
  return role.live ? Object.keys(role.live.actions).filter(id => role.live.actions[id] === key) : [];
}

// What a role has that the permission list doesn't: permissions known only by their ID, and those
// that a newer version of the app saved by name. The two can be told apart, as an ID has no "||".
function unlistedOf(role) { return [...(role.unlisted || []), ...(role.unknown || [])]; }

// What to call one of them
function unlistedName(id) {
  if (id.includes('||')) return permName(id);
  return Object.hasOwn(graphIds.others, id) ? graphIds.others[id].slice(0, 2).join(' – ') : id;
}

// Where one of them came from
function unlistedOrigin(id) { return id.includes('||') ? 'Saved by a newer version of this app.' : 'Came with the role from Intune.'; }

// Where the views and exports put such permissions, after everything the list does have
const UNLISTED_CATEGORY = "Not in this app's list";
function unlistedIn(someRoles) { return [...new Set(someRoles.flatMap(unlistedOf))]; }

// Puts everything a role holds under the name its ID has now, after other IDs have been loaded or
// the app has been updated. What it could only hold as an ID until then becomes an ordinary tick.
// Returns whether that changed anything.
function recognise(role, known) {
  const nameOf = namer(role, known);
  let changed = false;
  if (role.live) {
    const had = role.live.actions, now = nameActions(Object.keys(had), nameOf);
    changed = Object.keys(had).some(id => had[id] !== now[id]);
    if (changed) followLive(role, now);
  }
  const found = role.unlisted.filter(id => nameOf(id));
  role.unlisted = role.unlisted.filter(id => !found.includes(id));
  found.forEach(id => hold(role, id, nameOf(id)));
  return changed || found.length > 0;
}

// Adds a permission to a role: as a tick if the app has it, or else as what is known of it
function hold(role, id, key) {
  if (!key) { if (!role.unlisted.includes(id)) role.unlisted.push(id); }
  else if (PERM_INDEX.get(key)?.service === role.service) role.permissions.add(key);
  else if (!role.unknown.includes(key)) role.unknown.push(key);
}

function recogniseAll() {
  const changed = roles.filter(role => recognise(role)).length > 0;
  if (changed) saveState();
  return changed;
}

// Returns a function that gives the permission an ID in a role stands for, or null. The IDs loaded
// now decide. One they don't have keeps the name it had; `known` can have a better one for it.
function namer(role, known = {}) {
  const findKey = keyFinder(role.service);
  const own     = (from, id) => (Object.hasOwn(from, id) ? from[id] : null);
  return id => {
    const listed = findKey(id);
    return listed !== undefined ? listed : own(known, id) || own(role.live ? role.live.actions : {}, id);
  };
}
const nameActions = (ids, nameOf) => Object.fromEntries(ids.map(id => [id, nameOf(id)]));

// Moves a linked role on to another record of its live role, { actionId: permKey | null }: what
// Intune has now, or the same under other names. What is new comes in, what is gone goes, and
// about the rest it stays as it was decided here. That goes by ID, because the names can change.
function followLive(role, now) {
  const before = role.live.actions;
  const held   = id => role.unlisted.includes(id) || role.permissions.has(before[id]) || role.unknown.includes(before[id]);
  // Intune may have a permission under a second ID. What was decided about the one goes for the
  // other, and more so if it had a name at the time.
  const names  = { ...nameActions(Object.keys(before), namer(role)), ...now };
  const sameAs = new Map();
  Object.keys(before).forEach(id => { if (names[id]) sameAs.set(names[id], [...(sameAs.get(names[id]) || []), id]); });
  const wanted = id => {
    const all   = sameAs.get(names[id]) || (Object.hasOwn(before, id) ? [id] : []);
    const named = all.filter(other => before[other]);
    return !all.length || (named.length ? named : all).some(held);
  };
  const comesIn = Object.keys(now).filter(wanted);

  const came = new Set(Object.values(before));
  role.permissions = new Set([...role.permissions].filter(key => !came.has(key)));
  role.unknown     = role.unknown.filter(key => !came.has(key));
  role.unlisted    = role.unlisted.filter(id => !Object.hasOwn(before, id) && !Object.hasOwn(now, id));
  comesIn.forEach(id => hold(role, id, now[id]));
  role.live = { ...role.live, actions: now };
}

// ── Reading roles exported from a tenant ──────────────────────────────────────
const ROLE_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

// Reads GET /deviceManagement/roleDefinitions, or /roleManagement/cloudPC/roleDefinitions for
// Windows 365. Returns [{ id, service, name, description, builtIn, actions, cut }], with
// `actions` as in role.live.
//
// `cut` marks a role whose permissions aren't all there. PowerShell's ConvertTo-Json only goes two
// levels deep unless it is told otherwise, and writes a line of text for whatever is below that.
// Taken as it stands, such a role would seem to have lost permissions.
function readRoleDefinitions(data) {
  let cut = false;
  const list = v => {
    if (v == null) return [];
    if (typeof v !== 'object') { cut = true; return []; }
    return Array.isArray(v) ? v : [v];
  };
  const objects = v => list(v).filter(x => {
    if (x && typeof x === 'object') return true;
    if (x != null) cut = true;
    return false;
  });
  const parts  = def => [...objects(def.rolePermissions), ...objects(def.permissions)];
  const nested = (part, field) => objects(part.resourceActions).flatMap(ra => list(ra[field]));
  const source = (Array.isArray(data) ? data[0] : data) || {};
  const isWindows365File = /cloudpc/i.test(source['@odata.context'] || '');

  const found = asList(data).filter(def => def && typeof def.displayName === 'string').map(def => {
    cut = def.rolePermissions == null && def.permissions == null;
    const denied = new Set(parts(def).flatMap(p => nested(p, 'notAllowedResourceActions')).map(String));
    const ids = cleanActionIds(parts(def)
      .flatMap(p => [...list(p.actions), ...list(p.allowedResourceActions), ...nested(p, 'allowedResourceActions')])
      .filter(id => !denied.has(String(id))));
    return {
      id: typeof def.id === 'string' && ROLE_ID.test(def.id) ? def.id.toLowerCase() : null,
      service: isWindows365File || ids.some(id => /^Microsoft\.CloudPC\//i.test(id)) ? 'windows365' : 'intune',
      name: oneLine(def.displayName),
      description: typeof def.description === 'string' ? def.description : '',
      builtIn: !!(def.isBuiltIn || def.isBuiltInRoleDefinition),
      ids, cut,
    };
  });

  learnWindows365Ids(found.filter(d => d.service === 'windows365').flatMap(d => d.ids));
  const findKey = { intune: keyFinder('intune'), windows365: keyFinder('windows365') };
  return found.map(({ ids, ...def }) => ({
    ...def,
    actions: Object.fromEntries(ids.map(id => [id, findKey[def.service](id) || null])),
  }));
}

const listedKeys   = actions => Object.values(actions).filter(Boolean);
const unlistedIds  = actions => Object.keys(actions).filter(id => !actions[id]);
const sameText     = (a, b) => a.replace(/\r\n?/g, '\n').trim() === b.replace(/\r\n?/g, '\n').trim();

function liveFrom(def) {
  return { id: def.id, name: def.name, description: def.description, actions: def.actions, readAt: new Date().toISOString() };
}

// The link as read back from saved data or a backup. As everywhere, nothing in there is trusted.
function reviveLive(raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || !ROLE_ID.test(raw.id)) return null;
  if (!raw.actions || typeof raw.actions !== 'object') return null;
  return {
    id: raw.id.toLowerCase(),
    name: oneLine(raw.name),
    description: typeof raw.description === 'string' ? raw.description : '',
    actions: Object.fromEntries(Object.entries(raw.actions)
      .filter(([id]) => isActionId(id))
      .map(([id, key]) => [id, typeof key === 'string' ? [...migratePermissions([key])][0] : null])),
    readAt: typeof raw.readAt === 'string' && !isNaN(new Date(raw.readAt)) ? raw.readAt : null,
  };
}

// ── What has changed ──────────────────────────────────────────────────────────
// Changes made here since the role was last imported, in the order they are shown:
// [{ kind: 'edit' | 'add' | 'remove', text, key? }]. Empty if it matches, or isn't linked.
function liveChanges(role) {
  if (!role.live) return [];
  const before = new Set(listedKeys(role.live.actions));
  const now    = new Set([...role.permissions, ...role.unknown]);
  const change = (kind, key) => ({ kind, key, text: permName(key) });
  return [
    ...(oneLine(role.name) && oneLine(role.name) !== role.live.name ? [{ kind: 'edit', text: `Renamed from "${role.live.name}"` }] : []),
    ...(sameText(role.description, role.live.description) ? [] : [{ kind: 'edit', text: 'Description changed' }]),
    ...sortKeys([...now].filter(k => !before.has(k))).map(key => change('add', key)),
    ...role.unlisted.filter(id => !Object.hasOwn(role.live.actions, id)).map(id => ({ kind: 'add', text: unlistedName(id) })),
    ...sortKeys([...before].filter(k => !now.has(k))).map(key => change('remove', key)),
    ...unlistedIds(role.live.actions).filter(id => !role.unlisted.includes(id)).map(id => ({ kind: 'remove', text: unlistedName(id) })),
  ];
}

// How many things changed in Intune between the last import and this one
function countLiveDrift(live, def) {
  const before = Object.keys(live.actions), now = Object.keys(def.actions);
  return before.filter(id => !now.includes(id)).length + now.filter(id => !before.includes(id)).length
    + (live.name === def.name ? 0 : 1) + (sameText(live.description, def.description) ? 0 : 1);
}

// ── Importing ─────────────────────────────────────────────────────────────────
// What importing a role would do:
//   'refresh'  it is linked to a role that is already here
//   'link'     a role of that name was designed here, and is not linked to anything yet
//   'add'      it is new
function importPlan(def) {
  if (def.builtIn || !def.id) return { action: 'add', role: null };
  const linked = roles.find(r => r.live && r.live.id === def.id);
  if (linked) return { action: 'refresh', role: linked };
  const namesake = roles.find(r => !r.live && r.service === def.service && r.name.trim().toLowerCase() === def.name.toLowerCase());
  return namesake ? { action: 'link', role: namesake } : { action: 'add', role: null };
}

// Brings a linked role up to date. What changed in Intune since the last import is taken over;
// what was changed here is kept. The two can't conflict: a permission is either held or not, so if
// both sides changed one, they changed it to the same thing.
function refreshedRole(role, def) {
  const next = {
    ...role,
    permissions: new Set(role.permissions), unlisted: [...role.unlisted], unknown: [...role.unknown],
    notes: { ...role.notes }, assignments: structuredClone(role.assignments),
  };
  followLive(next, nameActions(Object.keys(def.actions), namer(role)));
  next.live = { ...liveFrom(def), actions: next.live.actions };
  if (oneLine(role.name) === role.live.name) next.name = def.name;
  if (sameText(role.description, role.live.description)) next.description = def.description;
  return next;
}

// Links a role designed here to the live role it was used to create. The design stays as it is:
// wherever the two differ now shows up as a change.
function linkedRole(role, def) {
  return {
    ...role,
    notes: { ...role.notes }, assignments: structuredClone(role.assignments),
    unlisted: [...new Set([...role.unlisted, ...unlistedIds(def.actions)])],
    description: role.description.trim() ? role.description : def.description,
    live: liveFrom(def),
  };
}

function importRoleDefinitions(defs) {
  const whole = defs.filter(def => !def.cut);
  if (!whole.length) return;
  const count = { add: 0, refresh: 0, link: 0 };
  const undo = undoable(() => {
    let firstId = null;
    whole.forEach(def => {
      const { action, role: existing } = importPlan(def);
      let role;
      if (existing) {
        role = action === 'refresh' ? refreshedRole(existing, def) : linkedRole(existing, def);
        roles[roles.indexOf(existing)] = role;
      } else {
        const folder = ensureGroup(IMPORT_FOLDER);
        folder.collapsed = false;
        role = makeRole({
          service: def.service,
          name: def.name,
          groupId: folder.id,
          description: def.description,
          permissions: new Set(listedKeys(def.actions)),
          unlisted: unlistedIds(def.actions),
          // Microsoft's own roles can't be changed, so a copy of one is a new role
          live: def.builtIn || !def.id ? null : liveFrom(def),
          // A role that already exists in a tenant predates whatever Microsoft has added since
          reviewed: serviceById(def.service).baseline,
        });
        roles.push(role);
      }
      count[action]++;
      firstId = firstId || role.id;
    });
    activeRoleId = firstId || activeRoleId;
  });
  const done = [
    [count.add,     'imported'],
    [count.refresh, 'brought up to date'],
    [count.link,    count.link === 1 ? 'linked to its live role' : 'linked to their live roles'],
  ].filter(([n]) => n).map(([n, what], i) => `${i ? n : plural(n, 'role', 'roles')} ${what}`).join(', ');
  showToast(`${done}.`, 'success', { label: 'Undo', onClick: undo });
}

// ── What to send ──────────────────────────────────────────────────────────────
function roleTitle(role) { return oneLine(role.name) || role.live?.name || 'Unnamed role'; }

// Everything needed to create or update one role. With `asNew` a role that is linked to a live one
// is created all the same, under another `name` if there is one.
function rolePlan(role, { asNew = false, name = '' } = {}) {
  const update  = !!role.live && !asNew;
  const title   = (asNew && oneLine(name)) || roleTitle(role);
  const api     = ROLE_API[role.service];
  const ids     = [], missing = [], unknown = [];
  let guessed   = false;
  sortKeys(role.permissions).forEach(key => {
    const found = idsForKey(key, role);
    found.ids.length ? ids.push(...found.ids) : missing.push(key);
    guessed = guessed || found.guessed;
  });
  // A permission saved by a newer version of the app is left out of a new role, because it can't
  // be checked here. In an update it stays if the live role has it.
  role.unknown.forEach(key => {
    const live = update ? liveIdsForKey(key, role) : [];
    live.length ? ids.push(...live) : unknown.push(key);
  });
  ids.push(...role.unlisted);

  const define = (name, description, allowed) => ({
    ...api.type, displayName: name, description, rolePermissions: api.allow(allowed),
  });
  const body = define(title, role.description.trim(), ids);
  return {
    role, update, missing, unknown, guessed, title,
    path: api.path,
    count: ids.length,
    // Only what is really sent: a change that has to be left out must not be reported as made
    changes: update ? liveChanges(role).filter(c => !missing.includes(c.key) && !unknown.includes(c.key)) : [],
    body: update ? body : { ...body, ...api.onCreate },
    before: update ? define(role.live.name, role.live.description, Object.keys(role.live.actions)) : null,
  };
}

function hasWork(plan) { return !plan.update || plan.changes.length > 0; }

function buildGraphJson(plans) {
  const todo = plans.filter(hasWork);
  if (todo.length === 1) return JSON.stringify(todo[0].body, null, 2);
  return JSON.stringify(todo.map(p => ({ ...graphRequest(p), body: p.body })), null, 2);
}

function graphRequest(plan) {
  return plan.update
    ? { method: 'PATCH', url: `${GRAPH_ROOT}${plan.path}/${plan.role.live.id}` }
    : { method: 'POST',  url: `${GRAPH_ROOT}${plan.path}` };
}

// ── The PowerShell script ─────────────────────────────────────────────────────
// Everything that comes from a role is written so that it can only ever be data:
//   - in a comment, on one line: a line break would end the comment and turn the rest into a command
//   - in quotes, with quotes doubled
//   - as JSON in a here-string, which only ends at a quote and @ at the start of a line. JSON has
//     no line breaks inside its text.
// Outside comments everything is plain ASCII, with the rest escaped. Windows PowerShell 5.1 misreads a
// file in UTF-8 that doesn't say so, and a script that was copied into an editor often doesn't.
const toAscii   = text => text.replace(/[^\n\x20-\x7e]/g, c => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
const psComment = text => oneLine(text).replace(/ \u2013 /g, ' - ');
const psString  = text => {
  const quoted = oneLine(text).replace(/'/g, "''");
  return toAscii(quoted) === quoted ? `'${quoted}'` : `[regex]::Unescape('${toAscii(quoted.replace(/\\/g, '\\\\'))}')`;
};
const psJson    = (value, indent) => toAscii(JSON.stringify(value, null, indent));

const CHANGE_SIGN = { add: '+', remove: '-', edit: '*' };
const changeLine  = change => `${CHANGE_SIGN[change.kind]} ${psComment(change.text)}`;

function buildPowerShell(plans) {
  const todo = plans.filter(hasWork);
  const idle = plans.filter(p => !hasWork(p));
  const scopes = [...new Set(todo.map(p => ROLE_API[p.role.service].toChange))];
  const lines = [
    `# ${todo.length === 1 ? `${todo[0].update ? 'Updates' : 'Creates'} a custom role` : `Creates or updates ${todo.length} custom roles`} in Intune.`,
    `# Made with Intune RBAC Designer on ${todayStamp()}. Read it through before running it.`,
    '#',
  ];
  todo.forEach(p => {
    lines.push(p.update ? `#   Update "${psComment(p.role.live.name)}":` : `#   Create "${psComment(p.title)}" with ${plural(p.count, 'permission', 'permissions')}`);
    p.changes.forEach(c => lines.push(`#     ${changeLine(c)}`));
    const leftOut = (keys, why) => {
      if (!keys.length) return;
      lines.push(`#     Left out, because ${why}:`);
      keys.forEach(key => lines.push(`#       ${psComment(permName(key))}`));
    };
    leftOut(p.missing, `the app doesn't know the ID of ${p.missing.length === 1 ? 'this permission' : 'these permissions'}`);
    leftOut(p.unknown, `this version of the app doesn't recognise ${p.unknown.length === 1 ? 'it' : 'them'}`);
    if (!p.update) p.role.assignments.forEach(a => lines.push(`#     Planned assignment - ${psComment(describeAssignment(a))}.`));
  });
  idle.forEach(p => lines.push(`#   Leave "${psComment(p.title)}" alone: nothing has changed since it was imported`));
  lines.push(
    '#',
    '# Needs the Microsoft.Graph.Authentication module:',
    '#   Install-Module Microsoft.Graph.Authentication -Scope CurrentUser',
    `# and an account that can use the ${scopes.length === 1 ? `${scopes[0]} permission` : `permissions ${scopes.join(' and ')}`}.`,
    '# For a US government or China tenant, add -Environment USGov, USGovDoD or China to Connect-MgGraph.',
    '#',
    '# This changes role definitions only. Who a role is assigned to is managed in the Intune admin',
    '# center, under Tenant administration > Roles.',
    '',
    '& {',
    '$roles = @(',
  );
  // The text between @' and '@ has to start at the edge of the page; the rest is indented
  todo.forEach(p => {
    lines.push('    @{', `        Name = ${psString(p.update ? p.role.live.name : p.title)}`, `        Path = '${p.path}'`);
    if (p.update) {
      lines.push(
        `        Id = '${p.role.live.id}'`,
        '        Changes = @(', ...p.changes.map(c => `            ${psString(changeLine(c))}`), '        )',
        '        # The role as it was when it was imported into the app',
        "        Before = @'", psJson(p.before), "'@",
      );
    }
    lines.push('        # What is sent to Intune', "        Body = @'", psJson(p.body, 2), "'@", '    }');
  });
  lines.push(')', `$scopes = ${scopes.map(psString).join(', ')}`, '', SCRIPT_LOGIC.trim(), '}', '');
  return lines.join('\n');
}

// The part of the script that is the same for every role. Works in Windows PowerShell 5.1 and in
// PowerShell 7. It is all one block, so it can be pasted into a console as well as run as a file.
const SCRIPT_LOGIC = String.raw`
Set-StrictMode -Off
$ErrorActionPreference = 'Stop'

function Read-Graph($Uri) {
    $status = 0
    $reply = Invoke-MgGraphRequest -Method GET -Uri $Uri -OutputType PSObject -SkipHttpErrorCheck -StatusCodeVariable status
    if ($status -eq 404) { return $null }
    if ($status -notin 200..299) { throw "Graph answered $status. $($reply.error.message)" }
    $reply
}

function Get-AllRoles($Uri) {
    while ($Uri) {
        $page = Read-Graph $Uri
        $page.value
        $Uri = $page.'@odata.nextLink'
    }
}

# The IDs of everything a role allows
function Get-Allowed($Role) {
    $parts = @($Role.rolePermissions) + @($Role.permissions)
    $denied = @($parts | ForEach-Object { $_.resourceActions.notAllowedResourceActions })
    $parts | ForEach-Object { $_.actions; $_.allowedResourceActions; $_.resourceActions.allowedResourceActions } |
        Where-Object { $_ -and $_ -notin $denied } | Sort-Object -Unique
}

# Spaces and line breaks don't count when comparing text: the app tidies them, Intune keeps them
function Get-Text($Text) { ("$Text" -replace '\s+', ' ').Trim() }

# How two roles differ, one line for each difference
function Compare-Role($Before, $After) {
    $old = @(Get-Allowed $Before)
    $new = @(Get-Allowed $After)
    if ((Get-Text $Before.displayName) -ne (Get-Text $After.displayName)) { "* Name: $($After.displayName)" }
    if ((Get-Text $Before.description) -ne (Get-Text $After.description)) { '* Description' }
    $new | Where-Object { $_ -notin $old } | ForEach-Object { "+ $_" }
    $old | Where-Object { $_ -notin $new } | ForEach-Object { "- $_" }
}

function Confirm-Step($Question) {
    do { $answer = Read-Host "  $Question (y/n)" } until ($answer -match '^\s*[yn]')
    $answer -match '^\s*y'
}

# Sends a change. Where Multi Admin Approval protects roles, Intune wants a reason first. It then
# answers with a request ID, and makes the change once another administrator has approved the
# request and it is sent again with that ID.
function Send-Change($Method, $Uri, $Body) {
    $headers = @{}
    while ($true) {
        $status = 0
        $answer = @{}
        $reply = Invoke-MgGraphRequest -Method $Method -Uri $Uri -Body $Body -ContentType 'application/json' -Headers $headers -OutputType PSObject -SkipHttpErrorCheck -StatusCodeVariable status -ResponseHeadersVariable answer
        if ($status -in 200..299) { return $reply }

        $message = "$($reply.error.message)"
        $requestId = $answer.Keys | Where-Object { $_ -eq 'x-msft-approval-code' } | ForEach-Object { $answer[$_] } | Select-Object -First 1
        if ($status -eq 412 -and $requestId -and -not $headers['x-msft-approval-code']) {
            Wait-Approval $requestId
            $headers = @{ 'x-msft-approval-code' = "$requestId" }
        } elseif ($headers.Count -eq 0 -and $message -match 'x-msft-approval|multi.?admin.?approval') {
            $headers = Read-Reason
        } else {
            throw "Graph answered $status. $message"
        }
    }
}

function Read-Reason {
    Write-Host '  In this tenant another administrator has to approve changes to roles (Multi Admin Approval).'
    if ($session.Reason) { Write-Host "  Press Enter to give the same reason as before: $($session.Reason)" }
    do {
        $reason = "$(Read-Host '  Reason for the change, or the ID of a request that is already approved')".Trim()
        if (-not $reason) { $reason = $session.Reason }
    } until ($reason)
    if ($reason -match '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$') { return @{ 'x-msft-approval-code' = $reason } }
    $session.Reason = $reason
    @{ 'x-msft-approval-justification' = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($reason)) }
}

function Wait-Approval($RequestId) {
    Write-Host "  Approval requested. The request ID is $RequestId"
    Write-Host '  Another administrator can approve it in the Intune admin center, under'
    Write-Host '  Tenant administration > Multi Admin Approval > Received requests.'
    Write-Host '  This window waits for that. You can also close it, run the script again once the request is'
    Write-Host '  approved, and enter the request ID.'
    $uri = 'beta/deviceManagement/operationApprovalRequests?$filter=requestId eq ''{0}''' -f $RequestId
    $missed = 0
    while ($true) {
        Start-Sleep -Seconds 15
        $problem = ''
        try {
            $requests = @((Read-Graph $uri).value | Where-Object { $_ })
            if ($requests.Count -gt 1) { $requests = @($requests | Where-Object { $RequestId -in $_.id, $_.requestId }) }
        } catch { $problem = $_.Exception.Message }
        # A request can take a moment to show up. If it still hasn't after a minute, it won't.
        if (-not $problem -and -not $requests -and ++$missed -ge 4) { $problem = 'this account can''t see it.' }
        if ($problem) {
            Write-Host "  The request can't be looked up from here: $problem"
            Read-Host '  Press Enter once it has been approved' | Out-Null
            return
        }
        if (-not $requests) { continue }
        $missed = 0
        $state = "$($requests[0].status)"
        if ($state -eq 'approved') { Write-Host '  Approved.'; return }
        if ($state -in 'rejected', 'cancelled', 'expired', 'completed') { throw "The approval request is $state." }
    }
}

# Reads the role back, so that "saved" means Intune really has it. The change has been made by now, so
# a problem with reading must not look as if it hadn't.
function Confirm-Saved($Uri, $Body) {
    $wanted = $Body | ConvertFrom-Json
    $errors = 0
    foreach ($attempt in 1..5) {
        $outcome = "doesn't show all of it yet."
        try {
            $now = Read-Graph $Uri
            if ($now -and -not (Compare-Role $wanted $now)) { Write-Host '  Saved, and checked.' -ForegroundColor Green; return }
        } catch {
            $outcome = "it couldn't be read back to check it: $($_.Exception.Message)"
            # The Graph module has tried a few times itself by now
            if (++$errors -ge 2) { break }
        }
        Start-Sleep -Seconds 3
    }
    Write-Warning "$($wanted.displayName): Intune accepted the change, but $outcome Look at the role in the admin center."
}

function Update-Role($Role) {
    $uri = "$($Role.Path)/$($Role.Id)"
    $live = Read-Graph $uri
    if (-not $live) { Write-Warning "$($Role.Name): this role is not in this tenant any more. Nothing was changed."; return }
    $since = @(Compare-Role ($Role.Before | ConvertFrom-Json) $live)
    if ($since) {
        Write-Warning "$($Role.Name): somebody has changed this role in Intune since it was imported into the app. Nothing was changed. Import it again, then make a new script."
        $since | ForEach-Object { Write-Host "  $_" }
        return
    }
    $Role.Changes | ForEach-Object { Write-Host "  $_" }
    if (-not (Confirm-Step 'Save these changes to the live role?')) { Write-Host '  Left as it was.'; return }
    Send-Change PATCH $uri $Role.Body | Out-Null
    $session.Saved++
    Confirm-Saved $uri $Role.Body
}

function New-Role($Role) {
    if (Get-AllRoles $Role.Path | Where-Object { (Get-Text $_.displayName) -eq (Get-Text $Role.Name) }) {
        Write-Warning "$($Role.Name): a role with this name already exists in this tenant, so nothing was created. To change that role, import it into the app. To have another one beside it, give this one a different name."
        return
    }
    $created = Send-Change POST $Role.Path $Role.Body
    $session.Saved++
    Confirm-Saved "$($Role.Path)/$($created.id)" $Role.Body
}

Connect-MgGraph -Scopes $scopes
$context = Get-MgContext
Write-Host "Signed in as $($context.Account) to tenant $($context.TenantId)"

$session = @{ Saved = 0; Reason = '' }
foreach ($role in $roles) {
    Write-Host ''
    Write-Host $role.Name -ForegroundColor Cyan
    try {
        if ($role.Id) { Update-Role $role } else { New-Role $role }
    } catch {
        Write-Warning "$($role.Name): $($_.Exception.Message)"
    }
}

# The app only knows what was imported into it last, so offer a fresh export
Write-Host ''
if ($session.Saved -and (Confirm-Step 'Save your roles to a file, to bring the app up to date?')) {
    try {
        foreach ($path in ($roles | ForEach-Object { $_.Path } | Sort-Object -Unique)) {
            $pages = @()
            $uri = $path
            while ($uri) {
                $page = Invoke-MgGraphRequest -Method GET -Uri $uri -OutputType Json
                $pages += $page
                $uri = ($page | ConvertFrom-Json).'@odata.nextLink'
            }
            $file = Join-Path (Get-Location) $(if ($path -like '*cloudPC*') { 'windows-365-roles.json' } else { 'intune-roles.json' })
            "[$($pages -join ',')]" | Set-Content -LiteralPath $file -Encoding UTF8
            Write-Host "  $file"
        }
        Write-Host '  In the app, open Backup and import and choose it there.'
    } catch { Write-Warning "The file couldn't be saved: $($_.Exception.Message) The changes to your roles are not affected." }
}
`;

// ── "Create in Intune" / "Update in Intune" dialog ────────────────────────────
const HOW_TO_GET_IDS = `
  <details class="howto">
    <summary>How do I get these from my tenant?</summary>
    <p>You need an account that can read Intune role settings (the ${ROLE_API.intune.toRead} permission). Either way, bring the result here by choosing the file or pasting the text.</p>
    <p><strong>In a browser:</strong> open Graph Explorer, sign in, run a GET request for the address below, and copy the response.</p>
    <pre class="code"><code>${GRAPH_BASE}/resourceOperations</code></pre>
    <p><strong>In PowerShell:</strong></p>
    <pre class="code"><code>Connect-MgGraph -Scopes "${ROLE_API.intune.toRead}"
Invoke-MgGraphRequest -Method GET -Uri "${GRAPH_BASE}/resourceOperations" -OutputType Json | Set-Content resourceOperations.json -Encoding UTF8</code></pre>
    <p>To bring in the roles that already exist in your tenant, do the same with this address:</p>
    <pre class="code"><code>${GRAPH_ROOT}${ROLE_API.intune.path}</code></pre>
    <p>Windows 365 roles need no permission IDs. They have an address of their own, and reading them takes the ${ROLE_API.windows365.toRead} permission instead:</p>
    <pre class="code"><code>${GRAPH_ROOT}${ROLE_API.windows365.path}</code></pre>
  </details>`;

function graphStatusHtml() {
  const count = graphIdCount(), { total } = SERVICES.intune;
  if (!count) return `<p class="data-status">${icon(ICON.info, 15)}<span>Not loaded yet. They are only needed to create Intune roles in your tenant or to import them from it.</span></p>`;
  const missing = total - count;
  const matched = new Set(Object.values(graphIds.ids));
  const others  = Object.keys(graphIds.others).filter(id => !matched.has(id));
  return `<p class="data-status ok">${icon(ICON.check, 15, 'stroke-width="2.6"')}<span>IDs known for <strong>${count} of ${total}</strong> permissions${graphIds.loadedAt ? `, loaded ${escHtml(formatDate(graphIds.loadedAt))}` : ''}.${missing ? ` ${missing} had no match in your tenant's list.` : ''}${others.length ? ` Your tenant also has ${others.length} this app doesn't list: ${escHtml(others.slice(0, 5).map(unlistedName).join('; '))}${others.length > 5 ? ` and ${others.length - 5} more` : ''}.` : ''}</span></p>`;
}

function changesHtml(changes) {
  const mark = { add: ICON.plus, remove: ICON.minus, edit: ICON.pencil };
  const said = { add: 'Added', remove: 'Removed', edit: 'Changed' };
  return `<ul class="change-list">${changes.map(c => {
    const { category, action } = c.key ? splitKey(c.key) : {};
    return `<li class="change-${c.kind}">${icon(mark[c.kind], 13, 'stroke-width="2.6"')}<span class="visually-hidden">${said[c.kind]}: </span><span>${escHtml(c.text)}</span>${c.key && isDestructive(category, action) ? `<span class="perm-flag">${icon(ICON.alert, 11, 'stroke-width="2.4"')}High impact</span>` : ''}</li>`;
  }).join('')}</ul>`;
}

// `set` has what was set in it before, for showing it again
function openIntuneExportDialog(role, set = {}) {
  if (role.service === 'intune' && !role.live && !graphIdCount()) {
    const dialog = openDialog({
      eyebrow: 'Create in Intune',
      title: role.name || 'Unnamed role',
      size: 'md',
      footer: '<button class="btn btn-secondary" data-close>Not now</button><button class="btn btn-primary" id="intune-load-ids">Load permission IDs</button>',
      body: `
        <p class="dialog-lead">The app can write a PowerShell script, or the JSON for Microsoft Graph, that creates this role in Intune for you.</p>
        <p class="dialog-lead">One thing is needed first. Intune refers to each permission by an internal ID, and those IDs come from your tenant. Load them once and this works for every role from then on.</p>
        ${HOW_TO_GET_IDS}`,
    });
    dialog.footer.querySelector('#intune-load-ids').addEventListener('click', () => openDataDialog());
    return;
  }

  let { format = 'powershell', everyRole = false, asNew = false, newName = roleTitle(role) } = set;
  let text = '';
  const dialog = openDialog({
    eyebrow: role.live ? 'Update in Intune' : 'Create in Intune',
    title: role.name || 'Unnamed role',
    size: 'lg modal-script',
    refresh: refreshFor(role, now => openIntuneExportDialog(now, { format, everyRole, asNew, ...(newName === roleTitle(role) ? {} : { newName }) })),
    body: '<div id="intune-root"></div>',
    footer: '<button class="btn btn-secondary" data-close>Close</button>',
  });
  const root = dialog.body.querySelector('#intune-root');
  // Without IDs an Intune role would be created empty, so those can't take part yet
  const canSend = r => r.service !== 'intune' || r.live || graphIdCount() > 0;
  const sendable = roles.filter(canSend);
  // What was set before may have no switch any more
  everyRole = everyRole && sendable.length > 1;
  asNew     = asNew && !!role.live;

  const some = (list, name) => `${escHtml(list.slice(0, 6).map(name).join('; '))}${list.length > 6 ? ` and ${list.length - 6} more` : ''}`;
  const makePlans = () => (everyRole ? sendable.map(r => rolePlan(r)) : [rolePlan(role, { asNew, name: newName })]);

  // The settings, and under them what they come to
  function draw() {
    const plans   = makePlans();
    const plan    = plans[0];
    const missing = plans.flatMap(p => p.missing);
    const unknown = plans.reduce((n, p) => n + p.unknown.length, 0);
    const kept    = plan.update ? unlistedOf(role).filter(id => Object.hasOwn(role.live.actions, id) || liveIdsForKey(id, role).length) : [];
    const since   = role.live && (role.live.readAt ? `since it was imported on ${escHtml(formatDate(role.live.readAt))}` : 'since it was imported');

    root.innerHTML = `
      ${!everyRole && plan.update ? `
        <div class="live-panel">
          ${plan.changes.length
            ? `<p><strong>${plural(plan.changes.length, 'change', 'changes')}</strong> to this role ${since}:</p>${changesHtml(plan.changes)}`
            : `<p>${missing.length || unknown ? 'Nothing that can be sent' : 'Nothing in this role'} has changed ${since}, so there is nothing to update.</p>`}
          ${kept.length ? `<p class="live-kept">Kept as ${kept.length === 1 ? 'it is' : 'they are'}, although this app doesn't list ${kept.length === 1 ? 'it' : 'them'}: ${some(kept, unlistedName)}.</p>` : ''}
        </div>` : ''}
      <div class="intune-controls">
        <div class="segmented" role="group" aria-label="Format">
          <button data-format="powershell" class="${format === 'powershell' ? 'active' : ''}" aria-pressed="${format === 'powershell'}">PowerShell</button>
          <button data-format="json" class="${format === 'json' ? 'active' : ''}" aria-pressed="${format === 'json'}">Graph JSON</button>
        </div>
        ${sendable.length > 1 ? `<label class="switch"><input type="checkbox" id="intune-all" ${everyRole ? 'checked' : ''}/><span class="switch-track"></span><span>All ${sendable.length} roles</span></label>` : ''}
        ${role.live && !everyRole ? `<label class="switch" title="Leave the live role alone and make another one"><input type="checkbox" id="intune-as-new" ${asNew ? 'checked' : ''}/><span class="switch-track"></span><span>As a new role</span></label>` : ''}
        <div class="intune-actions">
          <button class="btn btn-secondary btn-sm" id="intune-copy">${icon(ICON.copy, 14)} Copy</button>
          <button class="btn btn-primary btn-sm" id="intune-download">${icon(ICON.download, 14)} Save file</button>
        </div>
      </div>
      ${role.live && asNew && !everyRole ? `
        <div class="new-name">
          <label for="intune-new-name">Name of the new role</label>
          <input class="assign-desc" type="text" id="intune-new-name" maxlength="100" value="${escAttr(newName)}" aria-describedby="intune-name-taken" autocomplete="off" spellcheck="false"/>
          <p class="dialog-note" id="intune-name-taken">"${escHtml(role.live.name)}" is taken in the tenant this role came from, so nothing would be created there. Change the name, unless this is for another tenant.</p>
        </div>` : ''}
      <div id="intune-output"></div>`;

    root.querySelectorAll('[data-format]').forEach(btn => btn.addEventListener('click', () => { format = btn.dataset.format; redraw(root, draw); }));
    root.querySelector('#intune-all')?.addEventListener('change', e => { everyRole = e.target.checked; redraw(root, draw); });
    root.querySelector('#intune-as-new')?.addEventListener('change', e => { asNew = e.target.checked; redraw(root, draw); });
    root.querySelector('#intune-new-name')?.addEventListener('input', e => { newName = e.target.value; drawOutput(); });
    root.querySelector('#intune-copy').addEventListener('click', async () => {
      const ok = await copyText(text);
      showToast(ok ? 'Copied.' : "Couldn't copy. Select the text and copy it yourself.", ok ? 'success' : 'error');
    });
    root.querySelector('#intune-download').addEventListener('click', () => {
      const name = makePlans()[0].title;
      const base = everyRole ? 'Intune-roles' : `Intune-role-${name.replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50) || 'role'}`;
      // Windows PowerShell 5.1 needs the byte-order mark to read non-ASCII role names correctly
      if (format === 'powershell') downloadFile(`${base}.ps1`, '\ufeff' + text, 'text/plain');
      else downloadFile(`${base}.json`, text);
      showToast('File saved.', 'success');
    });

    drawOutput();
  }

  function drawOutput() {
    const plans   = makePlans();
    const todo    = plans.filter(hasWork);
    text = !todo.length ? '' : format === 'powershell' ? buildPowerShell(plans) : buildGraphJson(plans);
    root.querySelector('#intune-copy').disabled = root.querySelector('#intune-download').disabled = !text;
    const taken = root.querySelector('#intune-name-taken');
    if (taken) taken.hidden = sameName(plans[0].title) !== sameName(role.live.name);

    const updates = todo.filter(p => p.update).length;
    const missing = plans.flatMap(p => p.missing);
    const unknown = plans.reduce((n, p) => n + p.unknown.length, 0);
    const empty   = todo.filter(p => !p.count).length;
    const guessed = todo.some(p => p.guessed);
    root.querySelector('#intune-output').innerHTML = `
      ${everyRole ? `<p class="dialog-note intune-tally">${[
        todo.length - updates && `${plural(todo.length - updates, 'role', 'roles')} to create`,
        updates && `${plural(updates, 'role', 'roles')} to update`,
        plans.length - todo.length && `${plural(plans.length - todo.length, 'role', 'roles')} unchanged since import`,
        roles.length - sendable.length && `${plural(roles.length - sendable.length, 'role', 'roles')} left out until the permission IDs are loaded`,
      ].filter(Boolean).join(', ')}.</p>` : ''}
      ${missing.length ? `<div class="data-message warn"><strong>${plural(missing.length, 'permission is', 'permissions are')} left out</strong> because the app doesn't know ${missing.length === 1 ? 'its ID' : 'their IDs'}: ${some(missing, permName)}.</div>` : ''}
      ${unknown ? `<div class="data-message warn"><strong>${plural(unknown, 'permission is', 'permissions are')} left out</strong> because this version of the app doesn't recognise ${unknown === 1 ? 'it' : 'them'}. Open the role's checks for the details.</div>` : ''}
      ${empty ? `<div class="data-message warn">${everyRole ? `${plural(empty, 'role has', 'roles have')} no permissions selected.` : 'This role has no permissions selected.'}</div>` : ''}
      ${text ? `<pre class="code code-tall" id="intune-code" tabindex="0" role="region" aria-label="${format === 'powershell' ? 'PowerShell script' : 'Graph JSON'}"><code>${escHtml(text)}</code></pre>` : ''}
      ${text ? `<p class="dialog-note">${format === 'json'
        ? (todo.length === 1
          ? `Send it as the body of a ${graphRequest(todo[0]).method} request to ${graphRequest(todo[0]).url}.`
          : 'One request for each role: the method, the address to send it to, and the body.')
          + (updates ? ' Unlike the script, this doesn\'t check whether somebody else has changed the live role since you imported it.' : '')
        : updates
          ? 'Run it in PowerShell with an account allowed to manage Intune roles. Before it touches a live role it checks that nobody has changed it since you imported it, lists the changes, and asks. Afterwards, import the roles again to bring the app up to date.'
          : 'Run it in PowerShell with an account allowed to manage Intune roles. It creates the role definition; assignments are made in the admin center.'}${
        format === 'powershell' ? ' If role changes need approval in your tenant, it asks for a reason and waits for the approval.' : ''}</p>` : ''}
      ${guessed ? `<p class="dialog-note">Some of these Windows 365 permission IDs follow Microsoft's naming pattern but haven't been confirmed against a tenant. If Intune rejects one, import your tenant's Windows 365 roles: the app then uses the exact IDs.</p>` : ''}`;
  }

  draw();
}
