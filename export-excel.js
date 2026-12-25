// ── Excel export ──────────────────────────────────────────────────────────────
// One sheet per role. Then, where there is something to put in them: the planned assignments,
// what each admin group ends up with, and what has changed in roles that are live in Intune.
// A summary closes the book.

// An emoji is stored as two halves. Text that was once cut in the middle of one has half of it left,
// and that is enough to make a file that Excel can't open.
function wholeText(value) { return typeof value === 'string' ? value.replace(/\p{Surrogate}/gu, '\ufffd') : value; }

// Excel sheet names: 31 characters at most, none of : \ / ? * [ ], no apostrophe at either
// end, not "History" (Excel reserves it), and no two alike
function uniqueSheetName(name, taken) {
  const trimQuotes = text => text.replace(/^['\s]+|['\s]+$/g, '');
  const cut = (text, length) => text.slice(0, length).replace(/[\ud800-\udbff]$/, '');   // no half emoji
  let base = trimQuotes(cut(trimQuotes(wholeText(name || 'Unnamed Role').replace(/[:\\\/\?\*\[\]]/g, '')), 31)) || 'Role';
  if (base.toLowerCase() === 'history') base = 'History role';
  let candidate = base;
  for (let n = 2; taken.has(candidate.toLowerCase()); n++) {
    const suffix = ` (${n})`;
    candidate = cut(base, 31 - suffix.length) + suffix;
  }
  taken.add(candidate.toLowerCase());
  return candidate;
}

function exportToExcel(roles) {
  if (!roles || roles.length === 0) {
    showToast('No roles to export.', 'error');
    return;
  }
  try {
    const bytes = styleWorkbook(buildWorkbook(roles));
    downloadFile(`Intune-RBAC-Roles-${todayStamp()}.xlsx`, bytes, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    showToast('Excel file saved.', 'success');
  } catch (err) {
    console.error(err);
    showToast("The Excel file couldn't be created. Nothing was exported.", 'error');
  }
}

// ── Building the sheets ───────────────────────────────────────────────────────
// Adds a table: a header row, then `rows`. `widths` are in characters. `styleRow(row)` may
// name a style for a whole row (see EXCEL_STYLES); columns listed in `wrap` wrap long text,
// and those in `center` are centred.
function addTableSheet(wb, sheetName, header, rows, { widths, wrap = [], center = [], styleRow = () => null }) {
  const ws = XLSX.utils.aoa_to_sheet([header, ...rows].map(row => row.map(wholeText)));
  ws['!cols'] = widths.map(wch => ({ wch }));
  if (rows.length) ws['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rows.length, c: header.length - 1 } }) };
  XLSX.utils.book_append_sheet(wb, ws, sheetName);

  const styles = new Map();   // cell address -> style name
  header.forEach((_text, c) => styles.set(XLSX.utils.encode_cell({ r: 0, c }), 'header'));
  rows.forEach((row, r) => {
    const rowStyle = styleRow(row);
    row.forEach((_value, c) => {
      const name = `${rowStyle || 'plain'}${wrap.includes(c) ? 'Wrap' : center.includes(c) ? 'Center' : ''}`;
      if (name !== 'plain') styles.set(XLSX.utils.encode_cell({ r: r + 1, c }), name);
    });
  });
  wb.cellStyles = wb.cellStyles || new Map();
  wb.cellStyles.set(sheetName, styles);
}

function buildWorkbook(roles) {
  const wb = XLSX.utils.book_new();
  // Names this workbook uses for sheets of its own
  const taken = new Set(['summary', 'assignments', 'admin groups', 'changes']);

  roles.forEach(role => {
    const rows = serviceOf(role).categories.flatMap(cat => cat.permissions.map(perm => {
      const key = permKey(cat.category, perm.action);
      const selected = role.permissions.has(key);
      return [catLabel(cat.category), perm.action, perm.description, selected ? 'Yes' : '', selected ? (role.notes[key] || '') : ''];
    }));
    unlistedOf(role).forEach(id => rows.push([UNLISTED_CATEGORY, unlistedName(id), unlistedOrigin(id), 'Yes', role.notes[id] || '']));
    addTableSheet(wb, uniqueSheetName(role.name, taken), ['Category', 'Action', 'Description', 'Selected', 'Notes'], rows, {
      widths: [40, 38, 80, 10, 50],
      wrap: [1, 2, 4],
      center: [3],
      styleRow: row => (row[3] ? 'selected' : null),
    });
  });

  const assignmentRows = roles.flatMap(role => role.assignments.map(a => [
    role.name || 'Unnamed', a.name || 'Unnamed assignment',
    a.adminGroups.join(', '), a.scopeGroups.join(', '), a.scopeTags.join(', '), a.description || '',
  ]));
  if (assignmentRows.length) {
    addTableSheet(wb, 'Assignments', ['Role Name', 'Assignment', 'Admin Groups', 'Scope (Groups)', 'Scope (Tags)', 'Description'], assignmentRows, {
      widths: [35, 30, 40, 40, 30, 50],
      wrap: [2, 3, 4, 5],
    });
  }

  const groupRows = groupAccessRows(roles);
  if (groupRows.length) {
    addTableSheet(wb, 'Admin Groups', ['Admin Group', 'Category', 'Scope Tag', 'Permissions Planned', 'Added By Merging', 'Roles'], groupRows, {
      widths: [35, 38, 26, 50, 50, 45],
      wrap: [1, 3, 4, 5],
      styleRow: row => (row[4] ? 'attention' : null),
    });
  }

  const changeRows = roles.flatMap(role => liveChanges(role).map(change => {
    const { category = '', action = change.text } = change.key ? splitKey(change.key) : {};
    const note = change.key ? role.notes[change.key] : '';
    return [role.name || 'Unnamed', { add: 'Added', remove: 'Removed', edit: 'Changed' }[change.kind], catLabel(category), action,
      change.key && isDestructive(category, action) ? 'Yes' : '', note || ''];
  }));
  if (changeRows.length) {
    addTableSheet(wb, 'Changes', ['Role Name', 'Since Import From Intune', 'Category', 'Permission', 'High Impact', 'Notes'], changeRows, {
      widths: [35, 24, 38, 45, 12, 50],
      wrap: [3, 5],
      center: [4],
    });
  }

  // Two of the columns only appear when there is something to say in them
  const summary = [
    { title: 'Role Name', width: 35, value: role => role.name || 'Unnamed' },
    { title: 'Kind', width: 14, value: role => serviceOf(role).name, skip: roles.every(r => r.service === roles[0].service) },
    { title: 'Total Permissions Selected', width: 28, center: true, value: role => role.permissions.size },
    { title: "Permissions Not In This App's List", width: 34, center: true, value: role => unlistedOf(role).length, skip: !unlistedIn(roles).length },
    { title: 'Categories With Permissions', width: 28, center: true, value: role => categoriesUsed(role).length },
    { title: 'High Impact Permissions', width: 24, center: true, value: role => highImpactKeys(role).length },
    { title: 'Things To Check', width: 16, center: true, value: role => runChecks(role, roles).length },
    { title: 'Planned Assignments', width: 20, center: true, value: role => role.assignments.length },
    { title: 'Folder', width: 24, value: role => groups.find(g => g.id === role.groupId)?.name || '' },
    { title: 'Description', width: 60, wrap: true, value: role => role.description || '' },
  ].filter(column => !column.skip);
  const which = flag => summary.flatMap((column, i) => (column[flag] ? [i] : []));
  addTableSheet(wb, 'Summary', summary.map(c => c.title), roles.map(role => summary.map(c => c.value(role))),
    { widths: summary.map(c => c.width), wrap: which('wrap'), center: which('center') });

  return wb;
}

// One row for each admin group, category and scope tag: what was planned there, what Intune's merging
// adds to it (see access.js), and which roles all of that comes from
function groupAccessRows(roles) {
  return analyseGroups(roles).flatMap(({ group, tags, cells }) => {
    const listed = ALL_CATEGORIES.map(cat => ({
      category: cat.category,
      items: cat.permissions.map(p => {
        const key = permKey(cat.category, p.action);
        return { name: p.action, cell: cells.get(key), in: role => role.permissions.has(key) };
      }),
    }));
    const unlisted = {
      category: UNLISTED_CATEGORY,
      items: unlistedIn(group.grants.map(g => g.role)).map(id => ({ name: unlistedName(id), cell: cells.get(permKey('', id)), in: role => unlistedOf(role).includes(id) })),
    };
    return [...listed, unlisted].flatMap(({ category, items }) => tags.flatMap(tag => {
      const planned = items.filter(i => i.cell?.get(tag.key) === true), merged = items.filter(i => i.cell?.get(tag.key) === false);
      if (!planned.length && !merged.length) return [];
      const reaches = assignment => !assignment.scopeTags.length || assignment.scopeTags.some(t => sameName(t) === tag.key);
      const from = group.grants.filter(({ role, assignment }) => (reaches(assignment) && planned.some(i => i.in(role))) || merged.some(i => i.in(role)));
      const names = list => list.map(i => i.name).join(', ');
      return [[group.name, category, tag.key === EVERYWHERE ? 'None (everything)' : tag.name, names(planned), names(merged),
        [...new Set(from.map(({ role }) => role.name || 'Unnamed'))].join(', ')]];
    }));
  });
}

// ── Formatting ────────────────────────────────────────────────────────────────
// The community edition of SheetJS writes values, column widths and filters, but no fonts,
// fills or frozen panes. An .xlsx is a zip of XML files, and SheetJS can reopen its own, so
// the formatting is added there: a stylesheet, and a style number on each cell that has one.
const EXCEL_FONTS = [
  '<font><sz val="11"/><color theme="1"/><name val="Calibri"/><family val="2"/><scheme val="minor"/></font>',
  '<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/><family val="2"/><scheme val="minor"/></font>',
];
const EXCEL_FILLS = ['none', 'gray125', '0F3460', 'D5F5E3', 'FDEBD0'];   // Excel reserves the first two
const EXCEL_STYLES = {
  plain:          { font: 0, fill: 0 },
  plainWrap:      { font: 0, fill: 0, wrap: true },
  plainCenter:    { font: 0, fill: 0, center: true },
  header:         { font: 1, fill: 2, wrap: true },
  selected:       { font: 0, fill: 3 },
  selectedWrap:   { font: 0, fill: 3, wrap: true },
  selectedCenter: { font: 0, fill: 3, center: true },
  attention:      { font: 0, fill: 4 },
  attentionWrap:  { font: 0, fill: 4, wrap: true },
};

function excelStylesheet() {
  const fills = EXCEL_FILLS.map(f => (/^[0-9A-F]{6}$/.test(f)
    ? `<fill><patternFill patternType="solid"><fgColor rgb="FF${f}"/><bgColor indexed="64"/></patternFill></fill>`
    : `<fill><patternFill patternType="${f}"/></fill>`));
  const formats = Object.values(EXCEL_STYLES).map(s =>
    `<xf numFmtId="0" fontId="${s.font}" fillId="${s.fill}" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1">` +
    `<alignment vertical="top"${s.center ? ' horizontal="center"' : ''}${s.wrap ? ' wrapText="1"' : ''}/></xf>`);
  const list = (tag, items) => `<${tag} count="${items.length}">${items.join('')}</${tag}>`;
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    list('fonts', EXCEL_FONTS) + list('fills', fills) +
    list('borders', ['<border><left/><right/><top/><bottom/><diagonal/></border>']) +
    list('cellStyleXfs', ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>']) +
    list('cellXfs', formats) +
    list('cellStyles', ['<cellStyle name="Normal" xfId="0" builtinId="0"/>']) +
    '</styleSheet>';
}

// Returns the finished .xlsx file as bytes
function styleWorkbook(wb) {
  const { CFB } = XLSX;
  const zip = CFB.read(new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx', compression: true })), { type: 'buffer' });
  const styleNumber = Object.keys(EXCEL_STYLES);

  // Rewrites one file inside the zip. It has to be there: if a future SheetJS lays its files
  // out differently, failing here is better than quietly saving a workbook without formatting.
  function rewrite(path, change) {
    const entry = CFB.find(zip, path);
    if (!entry) throw new Error(`${path} is missing from the workbook`);
    const xml = new TextEncoder().encode(change(new TextDecoder().decode(new Uint8Array(entry.content))));
    entry.content = xml;
    entry.size = xml.length;
  }

  rewrite('/xl/styles.xml', excelStylesheet);
  wb.SheetNames.forEach((name, i) => {
    const styles = wb.cellStyles.get(name);
    rewrite(`/xl/worksheets/sheet${i + 1}.xml`, xml => xml
      .replace(/<c r="([A-Z]+[0-9]+)"/g, (cell, address) => (styles.has(address) ? `${cell} s="${styleNumber.indexOf(styles.get(address))}"` : cell))
      // Keep the header row in view while scrolling
      .replace('<sheetView workbookViewId="0"/>',
        '<sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView>'));
  });

  return new Uint8Array(CFB.write(zip, { fileType: 'zip', type: 'array', compression: true }));
}
