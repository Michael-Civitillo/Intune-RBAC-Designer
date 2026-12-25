// ── What an admin group can really do ─────────────────────────────────────────
// Roles are designed one at a time, but Intune adds up everything an admin holds. This works out
// the total from the planned assignments.
//
// How Intune combines them, according to Microsoft
// (https://learn.microsoft.com/intune/fundamentals/role-based-access-control/scope-tags and
// .../overview, "Multiple role assignments"):
//   - By default, permissions in the same category are merged across an admin's assignments, and
//     apply under every scope tag those assignments use. A group that may only read apps at one
//     site and manage them at another can then manage them at both.
//   - Assign permissions are the exception. They stay with their own assignment's scope groups.
//   - An assignment without scope tags is not limited to any: it reaches everything.
//   - With the Scoped permissions setting on, each assignment's permissions stay under its own
//     scope tags. It is an opt-in preview that is to become the default.
// Microsoft says this about Intune roles only, so Windows 365 roles are shown as they are assigned.

const EVERYWHERE = '';   // stands in for a scope tag where an assignment has none

// Group and tag names are typed by hand, so differences in case or spacing don't count
const sameName = name => name.trim().replace(/\s+/g, ' ').toLowerCase();

// The admin groups named in planned assignments, with what each is given:
// [{ key, name, grants: [{ role, assignment }] }]
function adminGroups(allRoles) {
  const found = new Map();
  allRoles.forEach(role => role.assignments.forEach(assignment => {
    new Map(assignment.adminGroups.map(name => [sameName(name), name])).forEach((name, key) => {
      if (!found.has(key)) found.set(key, { key, name, grants: [] });
      found.get(key).grants.push({ role, assignment });
    });
  }));
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
}

// Adds up a list of grants. Returns:
//   tags    [{ key, name }], EVERYWHERE last
//   cells   permKey -> Map(tag key -> true if a role gives it there, false if only merging does).
//           A permission the app doesn't list has the key permKey('', its ID or name), and is only there
//           as it was assigned: what merging does to it can't be told.
//   extras  what merging adds: [{ tag, category, planned: [action], gained: [action], limits: [role], from: [role] }]
//   mixed   whether some of the Intune assignments have scope tags and others have none
function combineGrants(grants) {
  const tagKeys = a => (a.scopeTags.length ? a.scopeTags.map(sameName) : [EVERYWHERE]);
  const tagNames = new Map();
  grants.forEach(({ assignment }) => assignment.scopeTags.forEach(t => { if (!tagNames.has(sameName(t))) tagNames.set(sameName(t), t); }));
  if (grants.some(({ assignment }) => !assignment.scopeTags.length)) tagNames.set(EVERYWHERE, 'Everywhere');
  const allTags = [...tagNames.keys()];

  const cells = new Map();
  const givers = new Map();    // category -> [{ role, keys, tags }]
  grants.forEach(({ role, assignment }) => {
    const tags = tagKeys(assignment);
    const reach = tags.includes(EVERYWHERE) ? allTags : tags;
    role.permissions.forEach(key => {
      if (!cells.has(key)) cells.set(key, new Map());
      reach.forEach(tag => cells.get(key).set(tag, true));
      const { category } = splitKey(key);
      if (!givers.has(category)) givers.set(category, []);
      const list = givers.get(category);
      let giver = list.find(g => g.role === role && g.assignment === assignment);
      if (!giver) { giver = { role, assignment, tags, keys: [] }; list.push(giver); }
      giver.keys.push(key);
    });
    unlistedOf(role).forEach(id => {
      const key = permKey('', id);
      if (!cells.has(key)) cells.set(key, new Map());
      reach.forEach(tag => cells.get(key).set(tag, true));
    });
  });

  const extras = [];
  givers.forEach((list, category) => {
    if (PERM_INDEX.get(list[0].keys[0])?.service !== 'intune') return;
    const keys = sortKeys(new Set(list.flatMap(g => g.keys)));
    [...new Set(list.flatMap(g => g.tags))].forEach(tag => {
      const gained = keys.filter(key => !cells.get(key).has(tag) && !/^assign\b/i.test(splitKey(key).action));
      if (!gained.length) return;
      extras.push({
        tag, category,
        planned: keys.filter(key => cells.get(key).has(tag)).map(key => splitKey(key).action),
        gained:  gained.map(key => splitKey(key).action),
        limits:  [...new Set(list.filter(g => g.tags.includes(tag)).map(g => g.role))],
        from:    [...new Set(list.filter(g => g.keys.some(key => gained.includes(key))).map(g => g.role))],
      });
    });
  });
  // Only now, so that what merging adds under one tag isn't taken for a grant under the next. What
  // it adds to an assignment without scope tags reaches everything, just as that assignment does.
  extras.forEach(e => e.gained.forEach(action => {
    const cell = cells.get(permKey(e.category, action));
    (e.tag === EVERYWHERE ? allTags : [e.tag]).forEach(tag => { if (!cell.has(tag)) cell.set(tag, false); });
  }));

  const intune = grants.filter(g => g.role.service === 'intune');
  return {
    tags: allTags.sort((a, b) => (a === EVERYWHERE) - (b === EVERYWHERE)).map(key => ({ key, name: tagNames.get(key) })),
    cells,
    extras,
    mixed: intune.some(g => g.assignment.scopeTags.length) && intune.some(g => !g.assignment.scopeTags.length),
  };
}

// "under the Headquarters tag", or "everywhere" for an assignment without scope tags
function placeName(tag, tags) { return tag === EVERYWHERE ? 'everywhere' : `under the ${tags.find(t => t.key === tag).name} tag`; }

// Every group with what it ends up with: [{ group, tags, cells, extras, mixed }]. This takes all
// roles into account, and the checks of each role ask for it, so it is kept until the next save.
let groupResults = { at: -1, of: null, list: [] };

function analyseGroups(allRoles) {
  if (groupResults.at !== savedCount || groupResults.of !== allRoles) {
    groupResults = { at: savedCount, of: allRoles, list: adminGroups(allRoles).map(group => ({ group, ...combineGrants(group.grants) })) };
  }
  return groupResults.list;
}

// For the checks: groups that get more under this role's own scope tags than this role gives them
function mergedAccess(role, allRoles) {
  return analyseGroups(allRoles)
    .map(({ group, tags, extras }) => ({ group, tags, extras: extras.filter(e => e.limits.includes(role)) }))
    .filter(found => found.extras.length);
}

// ── The dialog ────────────────────────────────────────────────────────────────
let accessGroups = new Set();      // keys of the groups picked; remembered while the app is open
let accessExtrasOnly = false;

function openAccessDialog(groupKey = null) {
  const dialog = openDialog({
    eyebrow: 'Review',
    title: 'Admin group access',
    size: 'lg',
    body: '<div id="access-root"></div>',
    refresh: openAccessDialog,
    onClose: () => fitWatcher.disconnect(),
  });
  const root = dialog.body.querySelector('#access-root');
  const all  = analyseGroups(roles).map(r => r.group);

  if (!all.length) {
    const role = getActiveRole();
    root.innerHTML = `
      <div class="access-none">
        ${icon(ICON.users, 26, 'stroke-width="1.7"')}
        <h3>No admin groups yet</h3>
        <p>Intune adds up all the roles an admin holds. Plan who gets each role on its Assignments tab, and this shows what every group ends up with.</p>
        ${role ? `<button class="btn btn-secondary" id="access-plan">Plan assignments for ${escHtml(role.name || 'this role')}</button>` : ''}
      </div>`;
    root.querySelector('#access-plan')?.addEventListener('click', () => { closeDialog(); showRoleAssignments(role.id); });
    return;
  }

  const broader = new Map(analyseGroups(roles).map(r => [r.group.key, r.extras.length > 0]));
  if (groupKey) accessGroups = new Set([groupKey]);
  accessGroups = new Set([...accessGroups].filter(key => broader.has(key)));
  // Start with a group that needs a look, if there is one
  if (!accessGroups.size) accessGroups.add((all.find(g => broader.get(g.key)) || all[0]).key);

  const roleLink = role => `<button class="link-btn" data-open-role="${escAttr(role.id)}" title="Open this role's assignments">${escHtml(role.name || 'Unnamed role')}</button>`;
  const names    = list => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`);

  function draw() {
    const picked = all.filter(g => accessGroups.has(g.key));
    // One assignment can name several of the picked groups; it still counts once
    const grants = [...new Map(picked.flatMap(g => g.grants).map(g => [g.assignment, g])).values()];
    const { tags, cells, extras, mixed } = combineGrants(grants);
    const heldRoles = new Set(grants.map(g => g.role)).size;
    const merged = [...cells.values()].filter(m => [...m.values()].includes(false)).length;
    if (!merged) accessExtrasOnly = false;

    const sections = ALL_CATEGORIES.map(cat => ({
      category: cat.category,
      rows: cat.permissions.map(p => ({ action: p.action, cell: cells.get(permKey(cat.category, p.action)) }))
        .filter(r => r.cell && (!accessExtrasOnly || [...r.cell.values()].includes(false))),
    })).filter(s => s.rows.length);
    const unlisted = unlistedIn(grants.map(g => g.role));
    if (unlisted.length && !accessExtrasOnly) {
      sections.push({ category: UNLISTED_CATEGORY, rows: unlisted.map(id => ({ action: unlistedName(id), cell: cells.get(permKey('', id)) })) });
    }

    root.innerHTML = `
      <div class="compare-pick" role="group" aria-label="Admin groups">
        ${all.map(g => `<button class="chip-toggle chip-group${accessGroups.has(g.key) ? ' on' : ''}" data-group="${escAttr(g.key)}" aria-pressed="${accessGroups.has(g.key)}">${icon(broader.get(g.key) ? ICON.alert : ICON.users, 13, `class="${broader.get(g.key) ? 'chip-warn' : ''}" stroke-width="2.2"`)}<span class="chip-name">${escHtml(g.name)}</span>${broader.get(g.key) ? '<span class="visually-hidden"> (gets more than planned)</span>' : ''}</button>`).join('')}
      </div>
      <p class="dialog-note access-hint">${all.length > 1 ? 'Pick several groups to see what someone in all of them can do.' : 'Groups come from the Assignments tab of your roles.'}</p>
      ${!picked.length ? '<div class="compare-empty">Pick a group above.</div>' : `

      <section class="access-section">
        <h3>${picked.length === 1 ? `${escHtml(picked[0].name)} holds` : `Someone in ${escHtml(names(picked.map(g => g.name)))} holds`} ${plural(heldRoles, 'role', 'roles')}</h3>
        <ul class="access-grants">
          ${grants.map(({ role, assignment: a }) => `<li>
            <span class="role-icon ${hueClass(role.id)}" aria-hidden="true">${escHtml(initials(role.name))}</span>
            <div>
              ${roleLink(role)}${role.service === 'windows365' ? '<em class="service-tag">Windows 365</em>' : ''}
              <span>${escHtml(a.name || 'Unnamed assignment')} · over ${escHtml(a.scopeGroups.length ? names(a.scopeGroups) : 'no groups yet')} · ${a.scopeTags.length ? `${a.scopeTags.length === 1 ? 'tag' : 'tags'} ${escHtml(names(a.scopeTags))}` : 'no scope tags, so everything'}</span>
            </div>
          </li>`).join('')}
        </ul>
      </section>

      ${extras.length ? `
      <section class="access-section">
        <div class="access-broader">
          <h3>${icon(ICON.alert, 15, 'stroke-width="2.3"')}More than planned</h3>
          <p>By default Intune merges permissions in the same category across a person's assignments, and applies them under every scope tag those assignments use. So here:</p>
          <ul>
            ${extras.map(e => `<li>
              <strong>${escHtml(catLabel(e.category))}</strong> ${escHtml(placeName(e.tag, tags))}: planned as ${escHtml(names(e.planned.map(inProse)))}.
              ${picked.length === 1 ? 'The group' : 'They'} also ${picked.length === 1 ? 'gets' : 'get'} <strong>${escHtml(names(e.gained.map(inProse)))}</strong>, from ${names(e.from.map(roleLink))}.
            </li>`).join('')}
          </ul>
          <p>To prevent it, give the roles to groups that share no members, or turn on <strong>Scoped permissions</strong> in Intune (Tenant administration &gt; Roles &gt; Settings). That can't be turned off again, so run the Permissions Assessment Report on the same page first.</p>
        </div>
      </section>` : ''}
      ${mixed ? `<div class="data-message warn">Some of these assignments have scope tags and others have none. Microsoft notes that an admin in that position may only see devices that carry one of the tags, so try this combination out before relying on it.</div>` : ''}

      <section class="access-section">
        <div class="access-head">
          <h3>Everything ${picked.length === 1 ? 'the group' : 'they'} can do</h3>
          <span class="compare-count">${plural(cells.size, 'permission', 'permissions')}${merged ? `, ${merged} reaching further than planned` : ''}</span>
          <div class="toolbar-spacer"></div>
          ${merged ? `<label class="switch"><input type="checkbox" id="access-extras" ${accessExtrasOnly ? 'checked' : ''}/><span class="switch-track"></span><span>Only what merging adds</span></label>` : ''}
        </div>
        ${!sections.length ? '<div class="compare-empty">None of these roles has any permissions yet.</div>' : `
        <div class="compare-table-wrap" tabindex="0" role="region" aria-label="Permissions by scope tag"><table class="compare-table access-table">
          <thead><tr>
            <th class="compare-perm-head" scope="col">Permission</th>
            ${tags.map(t => `<th class="compare-role-head" scope="col" title="${escAttr(t.key === EVERYWHERE ? 'From an assignment without scope tags' : `Objects with the scope tag ${t.name}`)}"><span>${escHtml(t.name)}</span><em>${t.key === EVERYWHERE ? 'no scope tag' : 'scope tag'}</em></th>`).join('')}
          </tr></thead>
          <tbody>
            ${sections.map(s => `
              <tr class="compare-cat"><th scope="colgroup" colspan="${tags.length + 1}">${escHtml(s.category)}</th></tr>
              ${s.rows.map(r => `<tr>
                <th scope="row" class="compare-perm">${escHtml(r.action)}${isDestructive(s.category, r.action) ? `<span class="perm-flag">${icon(ICON.alert, 11, 'stroke-width="2.4"')}High impact</span>` : ''}</th>
                ${tags.map(t => {
                  const given = r.cell.get(t.key);
                  return given === undefined ? '<td class="compare-cell"></td>'
                    : given ? `<td class="compare-cell yes">${icon(ICON.check, 15, 'stroke-width="2.8"')}<span class="visually-hidden">Given</span></td>`
                    : '<td class="compare-cell merged"><span>Merged in</span></td>';
                }).join('')}
              </tr>`).join('')}`).join('')}
          </tbody>
        </table></div>`}
        ${unlisted.length ? '<p class="dialog-note">Permissions this app doesn\'t list are shown as assigned. It can\'t tell what Intune\'s merging does to them.</p>' : ''}
        ${grants.some(g => g.role.service === 'windows365') ? '<p class="dialog-note">Windows 365 permissions are shown as assigned. Microsoft doesn\'t document how they combine.</p>' : ''}
        <p class="dialog-note">Worked out from Microsoft's documentation and the assignments planned here. It doesn't know about assignments that are only in Intune.</p>
      </section>`}`;

    root.querySelectorAll('[data-group]').forEach(btn => btn.addEventListener('click', () => {
      const key = btn.dataset.group;
      accessGroups.has(key) ? accessGroups.delete(key) : accessGroups.add(key);
      redraw(root, draw);
    }));
    root.querySelector('#access-extras')?.addEventListener('change', e => {
      accessExtrasOnly = e.target.checked;
      redraw(root, draw);
    });
    root.querySelectorAll('[data-open-role]').forEach(btn => btn.addEventListener('click', () => {
      closeDialog();
      showRoleAssignments(btn.dataset.openRole);
    }));

    fitWatcher.disconnect();
    const table = root.querySelector('.compare-table-wrap');
    if (table) fitWatcher.observe(table);
  }

  draw();
}

// Marks a table that is no wider than the dialog: it needs no scrolling box of its own
const fitWatcher = new ResizeObserver(entries => entries.forEach(({ target }) => {
  target.classList.remove('fits');
  target.classList.toggle('fits', target.scrollWidth <= target.clientWidth);
}));

// Opens a role on its Assignments tab
function showRoleAssignments(roleId) {
  activeRoleId = roleId;
  editorTab = 'assignments';
  render();
  revealActiveRole();
  closeSidebar();
  document.getElementById('tab-assignments')?.focus();
}
