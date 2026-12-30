/* Beam workbench 1.1: ribbon, model outline and viewport of the Beam Lab.
   It moves existing controls of foundations_ui.js to new places and shows values that the page already holds.
   The only numbers made here are the two ends of the stress legend: the extreme fibres at the largest |M| of each sign. */
(() => {
  'use strict';
  const host = document.querySelector('#foundations');
  if (!host || !window.BeamLab || host.querySelector('.bl-ribbon')) return;
  const $ = s => host.querySelector(s), SEC = BeamSections;
  const make = (tag, cls, html = '') => { const e = document.createElement(tag); e.className = cls; e.innerHTML = html; return e; };
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const num = (v, k = 4) => String(Number(Number(v).toPrecision(k)));
  const plural = (k, one) => `${k} ${one}${k === 1 ? '' : 's'}`;

  // Inline engineering icons: thin outline, tinted faces, solid arrow heads.
  const T = 'fill="currentColor" fill-opacity=".2"', S = 'fill="currentColor" stroke="none"', bar = `<path d="M3 18.500h18v3H3Z" ${T}/>`;
  const down = (x, a, b = 16.5) => `<path d="M${x} ${a}V${b - 3}"/><path d="M${x} ${b}l-2.300-4.400h4.600Z" ${S}/>`;
  const ART = {
    pin: `<path d="m12 4-7 11.500h14Z" ${T}/><circle cx="12" cy="4" r="1.700" ${S}/><path d="M3 18.500h18M6 18.500l-2 3m7-3-2 3m7-3-2 3m7-3-2 3"/>`,
    roller: `<path d="m12 3-6.500 10.500h13Z" ${T}/><circle cx="8.500" cy="16.500" r="2.200" ${T}/><circle cx="15.500" cy="16.500" r="2.200" ${T}/><path d="M3 21h18"/>`,
    fixed: `<path d="M3.500 3H8v18H3.500Z" ${T}/><path d="M8 9.500h13v5H8Z" ${T}/><path d="m8 5-4 4m4 1-4 4m4 1-4 4"/>`,
    hinge: `<path d="M2 10.500h6v3H2Zm14 0h6v3h-6Z" ${T}/><circle cx="12" cy="12" r="3.700" ${T}/><circle cx="12" cy="12" r="1" ${S}/>`,
    point: `<path d="M12 2.500v9.500" stroke-width="2.400"/><path d="M12 17 7.800 10.500h8.400Z" ${S}/>${bar}`,
    moment: `<path d="M6 16.500A7.600 7.600 0 1 1 17.600 16.900" stroke-width="2.200"/><path d="m15 20.500 6.200-3.300-5.900-4Z" ${S}/><circle cx="12" cy="11.500" r="1.500" ${S}/>`,
    rectangle: `<path d="M4 4h16v9H4Z" ${T} stroke="none"/><path d="M4 4h16"/>${down(5, 4)}${down(12, 4)}${down(19, 4)}${bar}`,
    triangle: `<path d="M3 14 20 3.500v10.500Z" ${T} stroke="none"/><path d="M3 14 20 3.500"/>${down(19, 4)}${down(12, 9)}${bar}`,
    'triangle-root': `<path d="M21 14 4 3.500v10.500Z" ${T} stroke="none"/><path d="M21 14 4 3.500"/>${down(5, 4)}${down(12, 9)}${bar}`,
    trapezoid: `<path d="M4 9 20 3.500V14H4Z" ${T} stroke="none"/><path d="M4 9 20 3.500"/>${down(5, 9)}${down(12, 6.4)}${down(19, 4)}${bar}`,
    elliptic: `<path d="M4 14V3.500C12.500 3.500 19.500 7 20.500 14Z" ${T} stroke="none"/><path d="M4 3.500C12.500 3.500 19.500 7 20.500 14"/>${down(5, 4)}${down(12, 5.6)}${bar}`,
    parabolic: `<path d="M4 3.500c2 6.500 8 10.500 17 10.500H4Z" ${T} stroke="none"/><path d="M4 3.500c2 6.500 8 10.500 17 10.500"/>${down(5, 5)}${down(12, 11.6)}${bar}`,
    clear: `<path d="M6 8h12l-1 13H7Z" ${T}/><path d="M4 7.500h16M9.500 7V4h5v3M10 11v7m4-7v7"/>`,
    remove: '<path d="m5.500 5.500 13 13m0-13-13 13" stroke-width="2.800"/>',
    select: `<path d="m6 3 12.500 10-5.700.700 3.200 6.200-2.700 1.400-3.200-6.300L6 19Z" ${T}/>`,
    undo: '<path d="M8.500 4.500 4 9l4.500 4.500M4.500 9H14a5.800 5.800 0 0 1 0 11.500h-3" stroke-width="2.200"/>',
    redo: '<path d="M15.500 4.500 20 9l-4.500 4.500M19.500 9H10a5.800 5.800 0 0 0 0 11.500h3" stroke-width="2.200"/>',
    open: `<path d="M3 19.500V5h6.500l2 2.500H19V11"/><path d="m3 19.500 3.500-8.500H22l-3.500 8.500Z" ${T}/>`,
    save: `<path d="M4 4h13.500L20 6.500V20H4Z" ${T}/><path d="M8 4v5h7.500V4M7.500 20v-7h9v7"/>`,
    solve: `<path d="m7 3.500 13 8.500-13 8.500Z" ${S}/>`,
    geometry: `<path d="M3 9.500 6 6.500h15l-3 3Zm15 0 3-3v6l-3 3ZM3 9.500h15v6H3Z" ${T}/>`,
    material: `<circle cx="12" cy="12" r="8.500" ${T}/><path d="M6 6a16 16 0 0 0 12 12M3.700 10.500a16 16 0 0 0 9.800 9.800M10.500 3.700a16 16 0 0 0 9.800 9.800"/>`,
    section: `<path d="M5 4h14v4h-5v8h5v4H5v-4h5V8H5Z" ${T}/>`,
    stability: `<path d="M12 3 20 6v6c0 5-3.500 7.700-8 9-4.500-1.300-8-4-8-9V6Z" ${T}/><path d="m8.500 12 2.700 2.700 4.600-5"/>`,
    solution: `<path d="M3.500 4v16.500H21"/><path d="M6 17c3-11 6-11 8.500-5.500S19 14.500 21 7" stroke-width="2"/>`
  };
  const svg = kind => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ART[kind]}</svg>`;
  function tool(button, kind, label, tone) {
    button.className = 'bl-tool'; button.dataset.tone = tone; button.innerHTML = `${svg(kind)}<span>${label}</span>`;
    return button;
  }
  const named = (box, name) => { if (typeof name === 'string') { const s = make('span', 'bl-rname'); s.textContent = name; name = s; } else name.classList.add('bl-rname'); box.append(name); return box; };
  const pair = (...buttons) => { const e = make('div', 'bl-rpair'); e.append(...buttons); return e; };

  const app = $('.bl-app'), model = $('.bl-model'), run = $('.bl-run'), picture = $('#beamPicture');
  const file = $('.bl-file-tools'), place = $('[aria-label="Place on the beam"]'), loads = $('.bl-load-tools'), head = $('.bl-card-head');
  const deflected = $('#beamShowDefl'), scale = $('#beamLoadScale').closest('label'), selected = $('#beamSelection'), selectedRow = selected.closest('.bl-row');

  /* ribbon */
  const ribbon = make('section', 'bl-card bl-ribbon'), groups = make('div', 'bl-rgroups'), edit = make('div', 'bl-toolbar bl-edit-tools'), analysis = make('div', 'bl-analysis', '<span class="bl-rname">Analysis</span>');
  ribbon.setAttribute('aria-label', 'Tools and analysis'); edit.setAttribute('role', 'toolbar'); edit.setAttribute('aria-label', 'Edit the model');
  const status = $('#beamFileStatus');
  file.replaceChildren(pair(tool($('#beamOpenJson'), 'open', 'Open JSON', 'file'), tool($('#beamSaveJson'), 'save', 'Save JSON', 'neutral')));
  named(file, 'Study file');
  for (const [kind, label] of [['pin', 'Pin'], ['roller', 'Roller'], ['fixed', 'Fixed'], ['hinge', 'Hinge']]) tool($(`[data-place="${kind}"]`), kind, label, 'support');
  tool($('#beamClearSupports'), 'clear', 'Clear all supports', 'support');
  place.querySelector(':scope > span').className = 'sr-only';
  named(place, $('#beamModelTitle'));
  for (const [kind, label] of [['point', 'Point force'], ['moment', 'Couple'], ['rectangle', 'Uniform'], ['triangle', 'Triangle →'], ['triangle-root', 'Triangle ←'], ['trapezoid', 'Trapezoid'], ['elliptic', 'Elliptic'], ['parabolic', 'Parabolic']]) tool($(`[data-place="load:${kind}"]`), kind, label, 'load');
  tool($('#beamClearPicture'), 'clear', 'Clear all loads', 'load');
  edit.append(pair(tool($('#beamUndo'), 'undo', 'Undo', 'neutral'), tool($('#beamRedo'), 'redo', 'Redo', 'neutral')),
    pair(tool($('#beamStopPlacing'), 'select', 'Cancel / select', 'neutral'), tool($('#beamDeleteSelected'), 'remove', 'Delete selected', 'danger')));
  named(edit, 'Edit');
  named(loads, loads.querySelector(':scope > span'));
  groups.append(file, place, loads, edit); for (const g of groups.children) g.classList.add('bl-rgroup');
  const hints = make('div', 'bl-hints'); hints.append($('.bl-start-guide > span'), $('.bl-intro'), status);
  ribbon.append(groups, analysis); app.prepend(ribbon, hints);
  $('#beamSolve').innerHTML = `${svg('solve')}<span>Solve</span>`;

  /* Solve sits in the ribbon; on narrow windows it stays in the bar at the bottom, always in reach. */
  const actions = $('.bl-run-actions'), auto = $('.bl-auto'), wide = window.matchMedia('(min-width: 1024px)');
  const settle = () => { if (wide.matches) analysis.append(auto, actions); else run.append(actions, auto); analysis.hidden = !wide.matches; };
  settle(); if (wide.addEventListener) wide.addEventListener('change', settle);

  /* stage */
  const stage = make('div', 'bl-stage'), tools = make('div', 'bl-stage-bar'), scene = make('div', 'bl-stage-view'), key = make('div', 'bl-legend'), foot = make('div', 'bl-stage-foot', '<span class="bl-stage-state"></span><span class="bl-stage-units">Units: mm, N, MPa</span>');
  const views = make('div', 'bl-views', [['stress', 'Bending stress'], ['strength', 'Strength check'], ['material', 'Material']].map(([k, t]) => `<button type="button" data-view="${k}">${t}</button>`).join(''));
  views.setAttribute('role', 'group'); views.setAttribute('aria-label', 'Colours of the beam');
  picture.before($('#beamStatus'), stage); tools.append(views, deflected, scale); scene.append(key, picture); foot.lastElementChild.before(selected); stage.append(tools, scene, foot);
  stage.after($('#beamKpis'), $('#beamPictureNote'), $('#beamGraphicHelp'));
  deflected.className = ''; selectedRow.remove(); model.append($('#beamModelSub')); head.remove();
  let view = 'stress', chosen = false;
  function show(next) {
    view = next; stage.dataset.beamView = view;
    for (const b of views.children) b.setAttribute('aria-pressed', String(b.dataset.view === view));
    update();
  }
  views.onclick = e => { const b = e.target.closest('[data-view]'); if (b) { chosen = true; show(b.dataset.view); } };
  // Whoever enters a strength wants to see its colours; a view that was chosen by hand stays.
  $('#beamStrength')?.addEventListener('change', e => { if (!chosen && view === 'stress' && e.target.matches('[data-strength-kind] input') && e.target.value) show('strength'); });

  /* model outline */
  const outline = make('section', 'bl-outline', '<h2>Outline</h2><ul>' + [['geometry', 'Geometry'], ['material', 'Material'], ['section', 'Cross-section'], ['supports', 'Supports', 'pin'], ['loads', 'Loads', 'point'], ['stability', 'Stability'], ['solution', 'Solution']]
    .map(([k, t, icon = k]) => `<li data-row="${k}"><button type="button"><i aria-hidden="true"></i>${svg(icon)}<span>${t}</span><small></small></button></li>`).join('') + '</ul>');
  outline.setAttribute('aria-label', 'Model outline'); run.after(outline);
  const inputs = [...host.querySelectorAll('.bl-side > .bl-acc')];
  const targets = { geometry: () => inputs[0], material: () => inputs[0], section: () => inputs[1], supports: () => inputs[2], loads: () => inputs[3], stability: () => $('#beamSupportStatus'), solution: () => $('.bl-results') };
  outline.onclick = e => {
    const row = e.target.closest('[data-row]'); if (!row) return;
    const target = targets[row.dataset.row](), section = target.closest('details'); if (section) section.open = true;
    target.scrollIntoView({ block: 'nearest', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    const focus = row.dataset.row === 'material' ? $('#beamGeometry [name="E"]') : target.querySelector('summary, [role="tab"][aria-selected="true"]'); if (focus) focus.focus({ preventScroll: true });
  };

  const text = s => { const e = $(s); return e ? e.value.trim() : ''; };
  const title = (name, ...lines) => `<b>${name}</b>${lines.map(t => `<span>${t}</span>`).join('')}`, colours = rows => `<ul>${rows.map(([c, t]) => `<li style="--key:${c}">${t}</li>`).join('')}</ul>`;
  /** Title block of the viewport with the colours in use. The scale is linear between the two extreme stresses. */
  function legend(st, solved) {
    if (view === 'material') {
      const p = (() => { try { return SEC.properties(st.model.section); } catch (e) { return null; } })();
      if (st.blankSetup || !p) return title('Material', 'Enter the material and the cross-section at the left.');
      const E = v => `E ${esc(num(v))} MPa`;
      return title('Material', esc(p.label)) + colours(p.shape === 'layered' ? [['#c9a86c', `Material 2, upper layer<br>${E(p.modulusRatio * st.model.E)}`], ['#a5aeb7', `Material 1, lower layer<br>${E(st.model.E)}`]] : [['#b8bfc6', E(st.model.E)]]);
    }
    if (view === 'strength') return title('Strength check', 'Longitudinal stress') + colours([['#19815c', 'within limits'], ['#bc7900', 'margin not shown'], ['#be3041', 'limit reached'], ['#748395', 'not checked']]);
    if (!solved) return title('Bending stress σ', st.blankSetup ? 'Enter length, material, mesh and section at the left.' : st.model.supports.length ? 'The colours appear on the beam after Solve.' : 'Place supports and loads, then press Solve.');
    const r = st.solved.result, p = SEC.properties(r.section), unit = SEC.stressProfile(p, 1, 3).map(q => q.sigma), M = [Math.min(...r.moment), Math.max(...r.moment)];
    const ends = [Math.min(...unit), Math.max(...unit)].flatMap(s => M.map(m => s * m)), low = Math.min(0, ...ends), high = Math.max(0, ...ends), most = Math.max(-low, high);
    if (!(most > 0)) return title('Bending stress σ', 'Unit: MPa', 'No bending stress: the beam carries no load.');
    const decimals = 3 - Math.floor(Math.log10(most)), write = v => (v < 0 ? '−' : '') + (decimals > 6 || decimals < -1 ? Math.abs(v).toExponential(2) : Math.abs(v).toFixed(Math.max(0, decimals)));
    const at = v => 100 * (v - low) / (high - low), mix = (c, t) => `color-mix(in srgb, ${c} ${(100 * t).toFixed(1)}%, #cdd2d7)`;
    const tick = (v, t = '') => `<li style="--p:${at(v).toFixed(2)}%">${v === 0 ? '0' : write(v)}${t}</li>`, end = (v, a, b) => `<li style="--p:${at(v).toFixed(2)}%"><b>${v === 0 ? '0' : write(v)} ${a}</b><small>${b}</small></li>`;
    return title('Bending stress σ', 'Unit: MPa', 'Last solved model') + `<div class="bl-scale" style="--ramp:${mix('#265eb8', -low / most)} 0%,#cdd2d7 ${at(0).toFixed(2)}%,${mix('#c4303e', high / most)} 100%"><i></i><ol>${end(high, 'Max', 'tension')}${high > 0 && low < 0 ? tick(high / 2) + tick(0) + tick(low / 2) : ''}${end(low, 'Min', 'compr.')}</ol></div>`;
  }
  function update() {
    const st = window.BeamLab.state(), chip = $('#beamChip').classList, solved = chip.contains('ok') && !!st.solved, bad = chip.contains('bad');
    const L = text('#beamGeometry [name="length"]'), E = text('#beamGeometry [name="E"]'), density = text('#beamGeometry [name="density"]'), mesh = text('#beamGeometry [name="elements"]');
    const m = st.model, badge = $('#beamSectionBadge').textContent, held = m.supports.length, stability = $('#beamSupportStatus').classList, q = m.loads.length, own = $('#beamSelfWeight').checked;
    let section = badge; try { if (badge) section = SEC.describe(m.section).replace(/ \(b × h\)| \(B × H\)/, ''); } catch (e) { /* the badge is enough */ }
    const rows = {
      geometry: [L && mesh ? 'ok' : 'todo', L ? `${L} mm${mesh ? ` · ${mesh} elements` : ''}` : 'enter the length'],
      material: [E && density ? 'ok' : 'todo', E ? `E ${E} MPa` : 'enter E and density'],
      section: [badge ? 'ok' : 'todo', section || 'choose a shape'],
      supports: [held ? 'ok' : 'todo', [held > 2 ? plural(held, 'support') : m.supports.map(s => s.kind).join(' · '), m.hinges.length ? plural(m.hinges.length, 'hinge') : ''].filter(Boolean).join(' · ') || 'none'],
      loads: [q || own ? 'ok' : 'info', [q ? plural(q, 'load') : '', own ? 'self-weight' : ''].filter(Boolean).join(' · ') || 'none'],
      stability: stability.contains('ok') ? ['ok', 'stable'] : stability.contains('bad') ? ['bad', 'see message'] : ['info', 'waiting for supports'],
      solution: solved ? ['ok', `max |v| ${num(st.solved.result.maxima.deflection)} mm`] : bad ? ['bad', 'not solved'] : ['run', st.solved ? 'inputs changed' : 'not solved']
    };
    for (const [key, [state, note]] of Object.entries(rows)) {
      const row = outline.querySelector(`[data-row="${key}"]`), small = row.querySelector('small');
      row.dataset.state = state; small.textContent = note; small.title = note;
    }
    const flag = foot.querySelector('.bl-stage-state'); flag.dataset.state = solved ? 'solved' : bad ? 'bad' : 'open'; flag.textContent = solved ? 'Solved' : 'Not solved';
    key.innerHTML = legend(st, solved);
  }
  window.BeamWorkbench = { update, view: show };
  show(view);
  window.dispatchEvent(new Event('resize'));
})();
