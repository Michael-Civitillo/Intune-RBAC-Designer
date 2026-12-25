function buildComparisonTable(roles, differencesOnly) {
  const container = document.getElementById('comparison-render');
  container.innerHTML = '';

  const h2 = document.createElement('h2');
  h2.textContent = 'Intune RBAC Role Comparison';
  container.appendChild(h2);

  const sub = document.createElement('p');
  sub.className = 'render-subtitle';
  sub.textContent = `Generated ${new Date().toLocaleDateString('en-US', { year:'numeric', month:'long', day:'numeric' })} · ${plural(roles.length, 'role', 'roles')}${differencesOnly ? ' · only the permissions they differ in' : ''}`;
  container.appendChild(sub);

  const table = document.createElement('table');

  // Header row
  const thead = document.createElement('thead');
  const headerRow = document.createElement('tr');

  const catTh = document.createElement('th');
  catTh.textContent = 'Category';
  catTh.style.width = '160px';
  headerRow.appendChild(catTh);

  const actionTh = document.createElement('th');
  actionTh.textContent = 'Permission';
  actionTh.style.width = '200px';
  headerRow.appendChild(actionTh);

  roles.forEach(role => {
    const th = document.createElement('th');
    th.className = 'role-col';
    th.textContent = role.name || 'Unnamed';
    th.style.maxWidth = '100px';
    th.style.wordBreak = 'break-word';
    headerRow.appendChild(th);
  });

  thead.appendChild(headerRow);
  table.appendChild(thead);

  // Body rows
  const tbody = document.createElement('tbody');

  // Only permissions that at least one role has; the category is named on the first of them
  compareRows(roles).sections.forEach(({ category, rows }) => {
    rows.filter(row => row.differs || !differencesOnly).forEach((row, idx) => {
      const tr = document.createElement('tr');

      const catTd = document.createElement('td');
      catTd.className = 'cat-cell';
      catTd.textContent = idx === 0 ? category : '';
      catTd.style.fontWeight = idx === 0 ? '600' : '400';
      if (idx !== 0) catTd.style.borderTop = 'none';
      tr.appendChild(catTd);

      const actionTd = document.createElement('td');
      actionTd.textContent = row.action;
      tr.appendChild(actionTd);

      row.cells.forEach(selected => {
        const td = document.createElement('td');
        td.className = 'check-cell';
        td.classList.add(selected ? 'yes' : 'no');
        td.textContent = selected ? '✓' : '—';
        tr.appendChild(td);
      });

      tbody.appendChild(tr);
    });
  });

  table.appendChild(tbody);
  container.appendChild(table);
}

// Twice the size on screen, for sharp text, or as much less as it takes to stay within what a
// browser can draw. Below its normal size the text would be hard to read.
function imageScale(width, height) {
  const MAX_SIDE = 16000, MAX_AREA = 250e6;   // pixels; Chrome and Edge stop at 16384 and 268 million
  const scale = Math.min(2, MAX_SIDE / width, MAX_SIDE / height, Math.sqrt(MAX_AREA / (width * height)));
  if (scale < 0.9) throw new Error(`Too many roles for one picture (${width} x ${height})`);
  return scale;
}

async function exportComparisonImage(roles, differencesOnly = false) {
  if (!roles || roles.length === 0) {
    showToast('No roles to compare.', 'error');
    return;
  }

  buildComparisonTable(roles, differencesOnly);

  const container = document.getElementById('comparison-render');
  // Temporarily make visible for rendering
  container.style.left = '0';
  container.style.top = '0';
  container.style.position = 'fixed';
  container.style.zIndex = '-1';

  try {
    const canvas = await html2canvas(container, {
      backgroundColor: '#ffffff',
      scale: imageScale(container.offsetWidth, container.offsetHeight),
      useCORS: true,
      logging: false
    });

    container.style.left = '-9999px';
    container.style.position = 'fixed';
    container.style.zIndex = 'auto';

    // Null if the picture is too large after all: some browsers allow less than others
    const picture = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    if (!picture) throw new Error(`The browser can't make a picture of ${canvas.width} x ${canvas.height}`);
    downloadFile(`Intune-RBAC-Comparison-${todayStamp()}.png`, picture, 'image/png');
    showToast('Comparison image saved.', 'success');
  } catch (err) {
    container.style.left = '-9999px';
    console.error(err);
    showToast("The image couldn't be created. Try comparing fewer roles.", 'error');
  }
}
