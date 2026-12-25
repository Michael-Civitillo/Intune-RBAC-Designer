// ── Reviewing roles: summary, built-in starting points, compare, "who has?" ────

// ── Role summary ──────────────────────────────────────────────────────────────
function openSummaryDialog(role) {
  const total         = permissionCount(role);
  const highImpact    = highImpactKeys(role).length;
  const findings      = runChecks(role, roles);
  const catsUsed      = categoriesUsed(role);
  const changes       = liveChanges(role);
  const group = groups.find(g => g.id === role.groupId);

  const dialog = openDialog({
    eyebrow: role.service === 'windows365' ? 'Windows 365 role summary' : 'Role summary',
    title: role.name || 'Unnamed role',
    refresh: refreshFor(role, openSummaryDialog),
    body: `
      <div class="summary-stats">
        <div class="stat-card"><div class="stat-num">${total}</div><div class="stat-label">${total === 1 ? 'Permission' : 'Permissions'}</div></div>
        <div class="stat-card"><div class="stat-num">${catsUsed.length}</div><div class="stat-label">${catsUsed.length === 1 ? 'Category' : 'Categories'}</div></div>
        <div class="stat-card${highImpact ? ' warn' : ''}"><div class="stat-num">${highImpact}</div><div class="stat-label">High impact</div></div>
      </div>
      ${group ? `<p class="summary-folder">${FOLDER_ICON(13)} ${escHtml(group.name)}</p>` : ''}
      ${role.description.trim() ? `<p class="summary-description">${escHtml(role.description)}</p>` : ''}
      ${findings.length ? `<button class="summary-checks" id="summary-open-checks">${icon(ICON.alert, 14, 'stroke-width="2.3"')}${plural(findings.length, 'thing', 'things')} to check in this role</button>` : ''}
      ${changes.length ? `<div class="summary-section">
        <h3>Changed since it was imported from Intune${role.live.readAt ? ` on ${escHtml(formatDate(role.live.readAt))}` : ''}</h3>
        ${changesHtml(changes)}
      </div>` : ''}
      ${total === 0 ? '<p class="summary-empty">No permissions selected for this role yet.</p>' : ''}
      ${catsUsed.length > 0 ? `
      <div class="summary-section">
        <h3>Selected permissions by category</h3>
        ${catsUsed.map(cat => {
          const selected = cat.permissions.filter(p => role.permissions.has(permKey(cat.category, p.action)));
          const noted = selected.filter(p => role.notes[permKey(cat.category, p.action)]);
          return `<div class="summary-cat">
            <div class="summary-cat-name">${escHtml(catLabel(cat.category))}<span class="summary-cat-count">${selected.length} of ${cat.permissions.length}</span></div>
            <div class="summary-perms">${selected.map(p =>
              `<span class="perm-chip${isDestructive(cat.category, p.action) ? ' warn' : ''}">${escHtml(p.action)}</span>`).join('')}</div>
            ${noted.length ? `<ul class="summary-notes">${noted.map(p =>
              `<li><strong>${escHtml(p.action)}:</strong> ${escHtml(role.notes[permKey(cat.category, p.action)])}</li>`).join('')}</ul>` : ''}
          </div>`;
        }).join('')}
      </div>` : ''}
      ${unlistedOf(role).length ? `
      <div class="summary-section">
        <h3>${UNLISTED_CATEGORY}</h3>
        <div class="summary-cat">
          <div class="summary-perms">${unlistedOf(role).map(id => `<span class="perm-chip">${escHtml(unlistedName(id))}</span>`).join('')}</div>
        </div>
      </div>` : ''}
      ${role.assignments.length ? `
      <div class="summary-section">
        <h3>Planned assignments</h3>
        ${role.assignments.map(a => `<div class="summary-cat">
          <div class="summary-cat-name">${escHtml(a.name || 'Unnamed assignment')}</div>
          <dl class="summary-assignment">
            <dt>Admin Groups</dt><dd>${escHtml(a.adminGroups.join(', ') || 'None yet')}</dd>
            <dt>Scope (Groups)</dt><dd>${escHtml(a.scopeGroups.join(', ') || 'None yet')}</dd>
            <dt>Scope (Tags)</dt><dd>${escHtml(a.scopeTags.join(', ') || 'None')}</dd>
            ${a.description.trim() ? `<dt>Description</dt><dd>${escHtml(a.description)}</dd>` : ''}
          </dl>
        </div>`).join('')}
      </div>` : ''}`,
  });

  dialog.body.querySelector('#summary-open-checks')?.addEventListener('click', () => openChecksDialog(role));
}

// ── Start from a built-in role ────────────────────────────────────────────────
function builtInKeys(template) {
  return Object.entries(template.permissions).flatMap(([category, actions]) => actions.map(a => permKey(category, a)));
}

function createRoleFromBuiltIn(template) {
  const role = addRole(makeRole({
    name: `${template.name} (custom)`,
    description: `Based on Microsoft's built-in ${template.name} role.`,
    permissions: new Set(builtInKeys(template)),
    // Anything Microsoft added after its built-in role reference was written is worth a look
    reviewed: BUILT_IN_ROLES_DATE,
  }));
  showToast(`Created from ${template.name}. Untick what this role doesn't need.`, 'success');
  return role;
}

function openBuiltInDialog() {
  const dialog = openDialog({
    eyebrow: 'New role',
    title: 'Start from a built-in role',
    size: 'lg',
    footer: '<button class="btn btn-secondary" data-close>Cancel</button>',
    body: `
      <p class="dialog-lead">Pick the Microsoft role closest to what you need. You get an editable copy with the same permissions, ready to trim down. Permission lists are from Microsoft's reference of ${escHtml(formatDate(BUILT_IN_ROLES_DATE))}.</p>
      <div class="template-list">
        ${BUILT_IN_ROLES.map((t, i) => {
          const keys = builtInKeys(t);
          return `<button class="template-card" data-index="${i}">
            <span class="template-name">${escHtml(t.name)}</span>
            <span class="template-desc">${escHtml(t.description)}</span>
            <span class="template-meta">${plural(keys.length, 'permission', 'permissions')} in ${plural(Object.keys(t.permissions).length, 'category', 'categories')}</span>
          </button>`;
        }).join('')}
      </div>`,
  });

  dialog.body.querySelectorAll('.template-card').forEach(card => {
    card.addEventListener('click', () => {
      closeDialog();
      createRoleFromBuiltIn(BUILT_IN_ROLES[Number(card.dataset.index)]);
    });
  });
}

// ── Compare roles ─────────────────────────────────────────────────────────────
let compareIds      = null;  // Set of role ids picked for comparison; null until first opened
let compareDiffOnly = true;

// Microsoft's built-in roles, in the shape of a role as far as comparing goes
const BUILT_IN_FOR_COMPARE = BUILT_IN_ROLES.map(t => ({
  id: `builtin:${t.name}`, name: t.name, builtIn: true, service: 'intune', permissions: new Set(builtInKeys(t)),
}));

// The built-in roles by how well they could do the job of `role`: those that cover the most of
// it come first, and of two that cover as much, the one that gives away less besides.
// Returns [{ builtIn, shared, extra }], counting permissions.
function closestBuiltIns(role) {
  return BUILT_IN_FOR_COMPARE.map(builtIn => {
    const shared = [...builtIn.permissions].filter(key => role.permissions.has(key)).length;
    return { builtIn, shared, extra: builtIn.permissions.size - shared };
  }).sort((a, b) => b.shared - a.shared || a.extra - b.extra);
}

function defaultCompareIds() {
  const active = getActiveRole() || roles[0];
  // Intune and Windows 365 roles have nothing in common to compare
  const alike  = roles.filter(r => r.service === active.service);
  if (alike.length === 1 && active.service === 'intune') return new Set([active.id, closestBuiltIns(active)[0].builtIn.id]);
  if (alike.length <= 6) return new Set(alike.map(r => r.id));
  const peers  = alike.filter(r => r.groupId === active.groupId);
  return new Set((peers.length >= 2 ? peers : alike.slice(0, 4)).map(r => r.id));
}

// Rows the chosen roles disagree on, and rows they all share
function compareRows(chosen) {
  const sections = [];
  let differing = 0, shared = 0;
  ALL_CATEGORIES.forEach(cat => {
    const rows = [];
    cat.permissions.forEach(p => {
      const key   = permKey(cat.category, p.action);
      const cells = chosen.map(r => r.permissions.has(key));
      const count = cells.filter(Boolean).length;
      if (count === 0) return;               // nobody has it: nothing to compare
      const differs = count !== chosen.length;
      differs ? differing++ : shared++;
      rows.push({ category: cat.category, action: p.action, cells, differs });
    });
    if (rows.length) sections.push({ category: cat.category, rows });
  });
  // Without these, two roles that do differ could be called the same
  const unlisted = unlistedIn(chosen).map(id => {
    const cells   = chosen.map(r => unlistedOf(r).includes(id));
    const differs = cells.includes(false);
    differs ? differing++ : shared++;
    return { category: UNLISTED_CATEGORY, action: unlistedName(id), cells, differs };
  });
  if (unlisted.length) sections.push({ category: UNLISTED_CATEGORY, rows: unlisted });
  return { sections, differing, shared };
}

// How many permissions a role has in all, with those the app doesn't list
function permissionCount(role) { return role.permissions.size + unlistedOf(role).length; }

function openCompareDialog() {
  if (!roles.length) {
    showToast('Create a role first. You can then compare it with others, or with the built-in ones.', 'error');
    return;
  }
  const everyone = [...roles, ...BUILT_IN_FOR_COMPARE];
  if (!compareIds) compareIds = defaultCompareIds();
  // Drop roles that have since been deleted
  compareIds = new Set([...compareIds].filter(id => everyone.some(r => r.id === id)));
  if (compareIds.size < 2) compareIds = defaultCompareIds();

  const dialog = openDialog({
    eyebrow: 'Review',
    title: 'Compare roles',
    size: 'xl',
    body: '<div id="compare-root"></div>',
    refresh: openCompareDialog,
  });
  const root = dialog.body.querySelector('#compare-root');

  // Offers the built-in roles, the most similar one first, measured against one of the user's own
  function offerBuiltIns(anchor) {
    const mine  = roles.filter(r => compareIds.has(r.id) && r.service === 'intune');
    const against = mine.find(r => r === getActiveRole()) || mine[0] || roles.find(r => r.service === 'intune');
    const matches = against ? closestBuiltIns(against) : BUILT_IN_FOR_COMPARE.map(builtIn => ({ builtIn }));
    const size    = against ? against.permissions.size : 0;
    openMenu(anchor, matches.filter(m => !compareIds.has(m.builtIn.id)).map((m, i) => ({
      label: m.builtIn.name,
      hint: size
        ? `${i === 0 && m.shared ? 'Closest match: has' : 'Has'} ${m.shared || 'none'} of them, and ${m.extra} more`
        : plural(m.builtIn.permissions.size, 'permission', 'permissions'),
      onSelect: () => { compareIds.add(m.builtIn.id); redraw(root, draw); },
    })), size ? `${against.name || 'Your role'} has ${plural(size, 'permission', 'permissions')}. The built-in roles by how well they cover ${size === 1 ? 'it' : 'them'}:` : '');
  }

  function draw() {
    const chosen = everyone.filter(r => compareIds.has(r.id));
    const { sections, differing, shared } = compareRows(chosen);
    const visible = sections
      .map(s => ({ ...s, rows: compareDiffOnly ? s.rows.filter(r => r.differs) : s.rows }))
      .filter(s => s.rows.length);

    root.innerHTML = `
      <div class="compare-controls">
        <div class="compare-pick" role="group" aria-label="Roles to compare">
          ${[...roles, ...chosen.filter(r => r.builtIn)].map(r => `<button class="chip-toggle${compareIds.has(r.id) ? ' on' : ''}" data-id="${escAttr(r.id)}" aria-pressed="${compareIds.has(r.id)}">
            <span class="role-icon ${hueClass(r.id)}" aria-hidden="true">${escHtml(initials(r.name))}</span><span class="chip-name">${escHtml(r.name || 'Unnamed role')}</span>${r.builtIn ? '<em>Built-in</em>' : ''}</button>`).join('')}
          ${chosen.filter(r => r.builtIn).length < BUILT_IN_FOR_COMPARE.length ? `<button class="chip-add" id="compare-add-builtin" aria-haspopup="menu" aria-expanded="false">${icon(ICON.plus, 12, 'stroke-width="2.6"')}Built-in role</button>` : ''}
        </div>
        <div class="compare-options">
          <label class="switch" title="Hide permissions that every chosen role has">
            <input type="checkbox" id="compare-diff-only" ${compareDiffOnly ? 'checked' : ''}/>
            <span class="switch-track"></span>
            <span>Differences only</span>
          </label>
          <span class="compare-count" id="compare-count">${chosen.length < 2 ? '' : `${plural(differing, 'difference', 'differences')} · ${shared} shared by all`}</span>
          <div class="toolbar-spacer"></div>
          <button class="btn btn-secondary btn-sm" id="compare-export" ${chosen.length < 2 || !visible.length ? 'disabled' : ''}>${icon(ICON.download, 14)} Save as image</button>
        </div>
      </div>
      ${chosen.length < 2
        ? '<div class="compare-empty">Pick at least two roles above.</div>'
        : visible.length === 0
          ? `<div class="compare-empty">${compareDiffOnly && shared ? 'These roles grant exactly the same permissions.' : 'None of these roles has any permissions yet.'}</div>`
          : `<div class="compare-table-wrap" tabindex="0" role="region" aria-label="Comparison"><table class="compare-table">
              <thead><tr>
                <th class="compare-perm-head" scope="col">Permission</th>
                ${chosen.map(r => `<th class="compare-role-head" scope="col"><span>${escHtml(r.name || 'Unnamed role')}</span><em>${r.builtIn ? 'Built-in · ' : ''}${permissionCount(r)}</em></th>`).join('')}
              </tr></thead>
              <tbody>
                ${visible.map(s => `
                  <tr class="compare-cat"><th scope="colgroup" colspan="${chosen.length + 1}">${escHtml(s.category)}</th></tr>
                  ${s.rows.map(row => `<tr class="${row.differs ? 'differs' : ''}">
                    <th scope="row" class="compare-perm">${escHtml(row.action)}${isDestructive(row.category, row.action) ? `<span class="perm-flag">${icon(ICON.alert, 11, 'stroke-width="2.4"')}High impact</span>` : ''}</th>
                    ${row.cells.map(on => `<td class="compare-cell${on ? ' yes' : ''}">${on ? `${icon(ICON.check, 15, 'stroke-width="2.8"')}<span class="visually-hidden">Yes</span>` : ''}</td>`).join('')}
                  </tr>`).join('')}`).join('')}
              </tbody>
            </table></div>`}`;

    root.querySelectorAll('.chip-toggle').forEach(btn => {
      btn.addEventListener('click', () => {
        const { id } = btn.dataset;
        compareIds.has(id) ? compareIds.delete(id) : compareIds.add(id);
        // A built-in role's chip goes when it is dropped; the button that brings it back is next to it
        if (!redraw(root, draw)) root.querySelector('#compare-add-builtin')?.focus();
      });
    });
    root.querySelector('#compare-add-builtin')?.addEventListener('click', e => offerBuiltIns(e.currentTarget));
    root.querySelector('#compare-diff-only').addEventListener('change', e => {
      compareDiffOnly = e.target.checked;
      redraw(root, draw);
    });
    root.querySelector('#compare-export').addEventListener('click', () => exportComparisonImage(chosen, compareDiffOnly));
  }

  draw();
}

// ── Who has a permission? ─────────────────────────────────────────────────────
function openFindDialog(search = '', highImpactOnly = false) {
  const dialog = openDialog({
    eyebrow: 'Review',
    title: 'Who has a permission?',
    size: 'lg',
    refresh: () => openFindDialog(input.value, impact.checked),
    body: `
      <div class="find-controls">
        <div class="search-wrap">
          ${icon(ICON.search, 15, 'class="search-icon"')}
          <input class="search-input" type="text" id="find-input" placeholder="Search for a permission, for example wipe" aria-label="Search for a permission" autocomplete="off" spellcheck="false"/>
        </div>
        <label class="switch">
          <input type="checkbox" id="find-high-impact"/>
          <span class="switch-track"></span>
          <span>High impact only</span>
        </label>
      </div>
      <p class="find-status" id="find-status" role="status"></p>
      <div class="find-results" id="find-results"></div>`,
  });

  const input   = dialog.body.querySelector('#find-input');
  const impact  = dialog.body.querySelector('#find-high-impact');
  const results = dialog.body.querySelector('#find-results');
  const status  = dialog.body.querySelector('#find-status');

  // Windows 365 permissions only come into it for someone who designs Windows 365 roles
  const categories = [
    ...(roles.some(r => r.service === 'windows365') ? ALL_CATEGORIES : PERMISSIONS_DATA),
    { category: UNLISTED_CATEGORY, permissions: unlistedIn(roles).map(id => ({ action: unlistedName(id), description: unlistedOrigin(id), id })) },
  ];

  function draw() {
    const q = input.value.toLowerCase().trim();
    let matches = 0, granted = 0;
    const sections = categories.map(cat => {
      const catMatches = !!q && cat.category.toLowerCase().includes(q);
      const rows = cat.permissions.map(p => {
        const key     = permKey(cat.category, p.action);
        const holders = roles.filter(r => (p.id ? unlistedOf(r).includes(p.id) : r.permissions.has(key)));
        const textOk  = !q ? holders.length > 0   // with no search, list what is actually granted
          : catMatches || p.action.toLowerCase().includes(q) || p.description.toLowerCase().includes(q);
        if (!textOk || (impact.checked && !isDestructive(cat.category, p.action))) return null;
        matches++;
        if (holders.length) granted++;
        return { p, holders };
      }).filter(Boolean);
      return { category: cat.category, rows };
    }).filter(s => s.rows.length);

    status.textContent = !roles.length ? 'There are no roles yet.'
      : !q ? (matches
          ? `${plural(matches, 'permission is', 'permissions are')} granted by at least one role. Search to look up any other.`
          : impact.checked ? 'No role grants a high-impact permission.' : 'No role grants any permission yet. Search to look one up.')
      : matches ? `${plural(matches, 'permission matches', 'permissions match')}; ${granted} granted by at least one role.`
      : `Nothing matches "${input.value.trim()}".`;

    results.innerHTML = sections.map(s => `
      <div class="find-cat">${highlight(s.category, q)}</div>
      ${s.rows.map(({ p, holders }) => `
        <div class="find-row">
          <div class="find-perm">
            <span class="find-name"><span>${highlight(p.action, q)}</span>${isDestructive(s.category, p.action) ? `<span class="perm-flag">${icon(ICON.alert, 11, 'stroke-width="2.4"')}High impact</span>` : ''}</span>
            <span class="find-desc">${highlight(p.description, q)}</span>
          </div>
          <div class="find-holders">
            ${holders.length
              ? `<span class="find-count">${holders.length} of ${roles.length}</span>` + holders.map(r =>
                  `<button class="holder-chip" data-role="${escAttr(r.id)}" data-category="${escAttr(s.category)}" data-action="${escAttr(p.action)}" title="Open ${escAttr(r.name)} at this permission"><span class="role-icon ${hueClass(r.id)}" aria-hidden="true">${escHtml(initials(r.name))}</span><span class="chip-name">${escHtml(r.name || 'Unnamed role')}</span></button>`).join('')
              : '<span class="find-none">No role</span>'}
          </div>
        </div>`).join('')}`).join('');

    results.querySelectorAll('.holder-chip').forEach(chip => {
      chip.addEventListener('click', () => {
        closeDialog();
        showRolePermission(chip.dataset.role, chip.dataset.category, chip.dataset.action);
      });
    });
  }

  input.value    = search;
  impact.checked = highImpactOnly;
  input.addEventListener('input', draw);
  impact.addEventListener('change', draw);
  draw();
  input.focus();
}
