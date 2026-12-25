// Starts the packaged desktop app and does what a first-time user would: create a role,
// tick a permission, export, close, reopen. Run by CI against the Windows build.
//
//   node scripts/smoke-test.js "dist/win-unpacked/Intune RBAC Designer.exe"

const { execFileSync } = require('child_process');
const { _electron: electron } = require('playwright-core');
const fs = require('fs');
const os = require('os');
const path = require('path');

const exe = process.argv[2];
if (!exe || !fs.existsSync(exe)) {
  console.error('usage: node scripts/smoke-test.js <path to the packaged exe>');
  process.exit(2);
}

let failures = 0;
function check(name, ok, detail = '') {
  if (!ok) failures++;
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
}

// A profile of its own: the test creates and clears data, and must never do that to the
// roles someone has saved in the real app on this machine.
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'intune-rbac-designer-test-'));

async function launch() {
  const app = await electron.launch({
    executablePath: exe,
    timeout: 90_000,
    env: { ...process.env, INTUNE_RBAC_DESIGNER_PROFILE: profile },
  });
  // Exports are revealed in Explorer once saved; a test run should not pop windows open
  await app.evaluate(({ shell }) => { shell.showItemInFolder = () => {}; }).catch(() => {});
  const page = await app.firstWindow();
  await page.waitForSelector('#btn-new-role', { timeout: 60_000 });
  return { app, page };
}

// Clicks an export button and waits for a new, fully written file matching `pattern` in `dir`
async function nextExport(dir, pattern, trigger) {
  const before = new Set(fs.readdirSync(dir));
  await trigger();
  let lastSize = -1;
  for (let i = 0; i < 120; i++) {
    await new Promise(r => setTimeout(r, 500));
    const fresh = fs.readdirSync(dir).find(f => !before.has(f) && pattern.test(f));
    if (!fresh) continue;
    const size = fs.statSync(path.join(dir, fresh)).size;
    if (size > 0 && size === lastSize) return path.join(dir, fresh);
    lastSize = size;
  }
  return null;
}

(async () => {
  let { app, page } = await launch();
  const pageErrors = [];
  page.on('pageerror', e => pageErrors.push(String(e)));

  check('window title', (await page.title()) === 'Intune RBAC Designer', await page.title());
  const userData = await app.evaluate(({ app }) => app.getPath('userData'));
  check('runs in its own test profile', path.resolve(userData) === path.resolve(profile), userData);
  if (path.resolve(userData) !== path.resolve(profile)) {
    console.error('Refusing to continue: the app is not using the test profile.');
    await app.close();
    process.exit(1);
  }
  check('app version matches package.json',
    (await app.evaluate(({ app }) => app.getVersion())) === require('../package.json').version);

  const loaded = await page.evaluate(() => ({
    categories: PERMISSIONS_DATA.length,
    xlsx: typeof XLSX !== 'undefined' && typeof XLSX.writeFile === 'function',
    html2canvas: typeof html2canvas === 'function',
  }));
  check('permission catalogue loaded', loaded.categories === 53, `${loaded.categories} categories`);
  check('bundled export libraries loaded', loaded.xlsx && loaded.html2canvas, JSON.stringify(loaded));

  // Every script the page asks for has to be inside the packaged app
  const features = await page.evaluate(() => ({
    builtInRoles: typeof BUILT_IN_ROLES === 'undefined' ? 0 : BUILT_IN_ROLES.length,
    windows365: typeof WINDOWS_365_PERMISSIONS === 'undefined' ? 0 : WINDOWS_365_PERMISSIONS.length,
    missing: ['runChecks', 'renderAssignmentsTab', 'openCompareDialog', 'openFindDialog', 'openAccessDialog', 'openDataDialog', 'openIntuneExportDialog']
      .filter(name => typeof window[name] !== 'function'),
  }));
  check('all feature scripts are in the build', features.builtInRoles === 9 && features.windows365 === 31 && features.missing.length === 0, JSON.stringify(features));

  // Start from a clean slate so the test is repeatable on a developer machine too
  await page.evaluate(() => { localStorage.clear(); });
  await page.reload();
  await page.waitForSelector('#btn-empty-new-role');

  await page.click('#btn-empty-new-role');
  await page.fill('#role-name-input', 'Smoke Test Role');
  await page.click('.category-block[data-cat="Audit data"] .category-name');
  await page.click('.category-block[data-cat="Audit data"] .perm-row[data-action="Read"] .perm-action');
  const stats = (await page.textContent('#perm-stats')).replace(/\s+/g, ' ').trim();
  check('create a role and tick a permission', stats.startsWith('1 of 255 permissions selected'), stats);

  // Filling in an assignment with nothing but Tab in between
  await page.click('#tab-assignments');
  await page.click('#btn-add-assignment');
  await page.focus('[data-field="adminGroups"] .chip-text');
  for (const [name, stops] of [['SG-Admins', 1], ['SG-Devices', 3], ['North', 2]]) {
    await page.keyboard.type(name);
    for (let i = 0; i < stops; i++) await page.keyboard.press('Tab');
  }
  const typed = await page.evaluate(() => JSON.parse(localStorage.getItem('intuneRbacRoles')).roles[0].assignments[0]);
  check('names left with Tab are saved', JSON.stringify([typed.adminGroups, typed.scopeGroups, typed.scopeTags]) === '[["SG-Admins"],["SG-Devices"],["North"]]', JSON.stringify(typed));
  await page.click('.assign-delete');
  await page.click('#tab-permissions');

  // Leaving a box redraws what is around it. A click that does the leaving still has to arrive.
  const press = async (selector) => {
    const box = await page.locator(selector).boundingBox();
    await page.mouse.move(box.x + 20, box.y + box.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(80);   // about as long as a finger takes
    await page.mouse.up();
  };
  const row = (action, part) => `.perm-row[data-cat="Managed devices"][data-action="${action}"] ${part}`;
  await page.evaluate(() => { ['Query', 'Read'].forEach(a => togglePermission('Managed devices', a)); render(); });
  await page.hover(row('Query', '.perm-title'));
  await page.click(row('Query', '.perm-note-add'));
  await press(row('Read', '.perm-desc'));   // with nothing typed, the rows below jump the furthest
  await page.waitForTimeout(100);
  check('a click that leaves a note arrives', await page.evaluate(() => !getActiveRole().permissions.has('Managed devices||Read')));
  await page.evaluate(() => { togglePermission('Managed devices', 'Query'); createRole('Second'); });
  await page.click('#btn-new-group');
  await page.waitForSelector('.group-rename-input');
  await page.keyboard.type('Named');
  await press('.role-item:not(.active) .role-name');
  await page.waitForTimeout(100);
  const opened = await page.evaluate(() => [groups[0].name, getActiveRole().name]);
  check('a click that leaves a folder name arrives', opened.join() === 'Named,Smoke Test Role', opened.join());
  await page.evaluate(() => { deleteGroup(groups[0].id); deleteRole(roles.find(r => r.name === 'Second').id); hideToast(); });

  // Zoomed in as far as people do on a small laptop, the permissions still have to be within reach
  const reach = await app.evaluate(async ({ BrowserWindow }) => {
    const [win] = BrowserWindow.getAllWindows(), size = win.getContentSize();
    win.setContentSize(1366, 700);
    win.webContents.setZoomFactor(2);
    await new Promise(r => setTimeout(r, 400));
    const seen = await win.webContents.executeJavaScript(`(() => {
      const panel = document.getElementById('main-panel'), pane = document.getElementById('permissions-pane');
      panel.scrollTop = 1e6;
      const seen = Math.min(innerHeight, pane.getBoundingClientRect().bottom) - pane.getBoundingClientRect().top;
      panel.scrollTop = 0;
      return Math.round(seen);
    })()`);
    win.webContents.setZoomFactor(1);
    win.setContentSize(...size);
    return seen;
  });
  check('the permissions are within reach at 200% zoom', reach >= 120, `${reach} px of the list`);

  // A dialog that opens without taking the keyboard leaves it stranded on the page behind. Windows'
  // setting to turn animations off has broken this before.
  for (const reducedMotion of ['no-preference', 'reduce']) {
    await page.emulateMedia({ reducedMotion });
    // From fully closed: one that is still fading out can take the keyboard either way
    await page.waitForFunction(() => getComputedStyle(document.getElementById('dialog-body')).visibility === 'hidden');
    await page.click('#btn-summary');
    check(`a dialog takes the keyboard (motion: ${reducedMotion})`,
      await page.evaluate(() => document.getElementById('dialog-box').contains(document.activeElement)));
    await page.keyboard.press('Escape');
    check(`and gives it back (motion: ${reducedMotion})`,
      await page.evaluate(() => document.activeElement.id === 'btn-summary'));
  }
  await page.emulateMedia({ reducedMotion: null });

  // Storage that is full. The app has to say that it can't save, and until when.
  await page.evaluate(() => {
    window.realSetItem = Storage.prototype.setItem;
    Storage.prototype.setItem = () => { throw new DOMException('Full', 'QuotaExceededError'); };
  });
  await page.fill('#role-name-input', 'Never saved');
  check('a save that is refused is said out loud', await page.isVisible('#save-problem'));
  await page.evaluate(() => { Storage.prototype.setItem = window.realSetItem; });
  await page.fill('#role-name-input', 'Smoke Test Role');
  check('until saving works again', !(await page.isVisible('#save-problem')));

  check('served from its own origin', (await page.evaluate(() => location.origin)) === 'app://designer',
    await page.evaluate(() => location.href));

  // Saved roles must be there on every single reload, not just most of them
  let missing = 0;
  for (let i = 0; i < 30; i++) {
    await page.reload();
    await page.waitForSelector('#btn-new-role');
    if ((await page.locator('.role-item').count()) !== 1) missing++;
  }
  check('roles survive 30 reloads in a row', missing === 0, `${missing} reloads came up empty`);

  const online = await page.evaluate(() =>
    fetch('https://example.com/', { mode: 'no-cors' }).then(() => 'reached', () => 'blocked'));
  check('app makes no network requests', online === 'blocked', online);

  const downloads = await app.evaluate(({ app }) => app.getPath('downloads'));
  fs.mkdirSync(downloads, { recursive: true });

  await page.click('#btn-data');
  const backup = await nextExport(downloads, /^Intune-RBAC-Designer-backup-.*\.json$/, () => page.click('#data-backup'));
  let backedUp = [];
  try { backedUp = JSON.parse(fs.readFileSync(backup, 'utf8')).roles.map(r => r.name); } catch { /* reported below */ }
  check('backup file lands in Downloads', backedUp.length === 1 && backedUp[0] === 'Smoke Test Role', String(backup));
  await page.keyboard.press('Escape');

  const xlsx = await nextExport(downloads, /^Intune-RBAC-Roles-.*\.xlsx$/, () => page.click('#btn-export-excel'));
  check('Excel export lands in Downloads',
    !!xlsx && fs.readFileSync(xlsx).subarray(0, 2).toString() === 'PK', String(xlsx));

  const png = await nextExport(downloads, /^Intune-RBAC-Comparison-.*\.png$/, () => page.click('#btn-export-image'));
  check('comparison image lands in Downloads',
    !!png && fs.readFileSync(png).subarray(1, 4).toString() === 'PNG', String(png));

  // A Downloads folder that takes no files, as when security software guards it
  if (process.platform === 'win32') {
    const locked = fs.mkdtempSync(path.join(os.tmpdir(), 'intune-rbac-designer-locked-'));
    execFileSync('icacls', [locked, '/deny', '*S-1-1-0:(WD,AD)']);
    await app.evaluate(({ app, dialog }, dir) => {
      app.setPath('downloads', dir);
      global.told = [];
      dialog.showMessageBox = async (...args) => { global.told.push(args[args.length - 1].message); return { response: 0 }; };
    }, locked);
    await page.click('#btn-export-excel');
    let told = [];
    for (let i = 0; i < 40 && !told.length; i++) {
      await new Promise(r => setTimeout(r, 250));
      told = await app.evaluate(() => global.told);
    }
    const claims = await page.evaluate(() => document.getElementById('toast').classList.contains('show'));
    check('a file that can\'t be written is owned up to', told.length === 1 && /\.xlsx wasn't saved\.$/.test(told[0]) && !claims, JSON.stringify({ told, claims }));
    await app.evaluate(({ app }, dir) => { app.setPath('downloads', dir); }, downloads);
    execFileSync('icacls', [locked, '/remove:d', '*S-1-1-0']);
    fs.rmSync(locked, { recursive: true, force: true });
  }

  await page.screenshot({ path: path.join(path.dirname(exe), '..', 'smoke-test.png') }).catch(() => {});
  check('no script errors', pageErrors.length === 0, pageErrors.join(' | '));

  // Closed the way a person does it, in the middle of typing something
  await page.hover('.perm-row[data-cat="Audit data"][data-action="Read"] .perm-title');
  await page.click('.perm-row[data-cat="Audit data"][data-action="Read"] .perm-note-add');
  await page.keyboard.type('Ticket 42');
  const closed = app.waitForEvent('close');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
  await closed;

  // Roles are saved on this PC and must still be there next time
  ({ app, page } = await launch());
  const names = await page.$$eval('.role-item .role-name', els => els.map(e => e.textContent));
  check('roles are still there after a restart', names.length === 1 && names[0] === 'Smoke Test Role', JSON.stringify(names));
  const note = await page.evaluate(() => roles[0]?.notes['Audit data||Read']);
  check('and so is what was being typed', note === 'Ticket 42', String(note));
  await page.evaluate(() => { localStorage.clear(); });
  await app.close();

  for (const file of [backup, xlsx, png]) if (file && fs.existsSync(file)) fs.unlinkSync(file);
  fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });

  console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
  process.exit(failures ? 1 : 0);
})().catch(err => {
  console.error(err);
  process.exit(1);
});
