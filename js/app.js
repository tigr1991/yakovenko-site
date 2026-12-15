import { buildModel, parentsOf, spouseFamilies, siblingsOf, lint } from './gedcom.js';
import { kinshipResolver } from './kinship.js';

const params = new URLSearchParams(location.search);
const CONFIG = window.FT_CONFIG || {};
const PUBLIC_BUILD = !!CONFIG.public;
const DATA_BASE = params.get('data') || CONFIG.dataBase || '../data/';
const GED_URL = DATA_BASE + (params.get('ged') || 'tree.ged');
const DEFAULT_ROOT = params.get('root') || localStorage.getItem('ft-root') || CONFIG.root || 'I27';

const state = {
  model: null, text: '', kin: () => null, root: DEFAULT_ROOT,
  publicMode: PUBLIC_BUILD || localStorage.getItem('ft-public') === '1',
  view: 'tree', current: null, chart: null, sort: { key: 'birth', dir: 1 },
};

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const mediaUrl = p => /^https?:/.test(p) ? p : DATA_BASE + p.split('/').map(encodeURIComponent).join('/');

// ---------- Загрузка и автообновление ----------
async function load(initial = false) {
  let text;
  try {
    const r = await fetch(GED_URL, { cache: 'no-store' });
    if (!r.ok) throw new Error(`${r.status} ${r.statusText}`);
    text = await r.text();
  } catch (e) {
    if (initial) document.body.insertAdjacentHTML('afterbegin', `<div class="fatal">Не удалось загрузить <code>${esc(GED_URL)}</code>: ${esc(e.message)}.<br>Запустите локальный сервер из корня проекта: <code>python3 -m http.server 8000</code> и откройте <code>http://localhost:8000/viewer/</code></div>`);
    return;
  }
  if (text === state.text) return;
  state.text = text;
  state.model = buildModel(text);
  if (!state.model.people[state.root]) state.root = Object.keys(state.model.people)[0];
  state.kin = kinshipResolver(state.model, state.root);
  renderAll();
  if (!initial) toast('Данные обновлены из tree.ged');
}
if (!PUBLIC_BUILD) setInterval(() => document.visibilityState === 'visible' && load(), 2500);
else {
  document.querySelector('.switch').style.display = 'none';
  document.querySelector('.tabs [data-view=check]').style.display = 'none';
}

function renderAll() {
  const m = state.model;
  const ppl = Object.values(m.people);
  $('#stats').textContent = `${ppl.length} чел. · ${Object.keys(m.families).length} семей · ${Object.keys(m.sources).length} источн. · GEDCOM ${m.header.version}`;
  $('#root-name').textContent = displayName(state.root);
  const issues = lint(m);
  $('#issues-count').textContent = issues.filter(i => i.level !== 'hyp').length || '';
  renderTree();
  renderPeople(); renderTimeline(); renderSources(); renderCheck(issues);
  if (state.current && m.people[state.current]) openPerson(state.current, { keepTree: true });
}

// ---------- Утилиты отображения ----------
const isHidden = id => state.publicMode && state.model.people[id]?.private;
function displayName(id) {
  const p = state.model.people[id];
  if (!p) return id;
  return isHidden(id) ? 'Скрыто' : p.name.full;
}
function lifespan(p, { long = false } = {}) {
  if (isHidden(p.id)) return '';
  const b = p.birth?.date, d = p.death?.date;
  const fmt = x => (long ? x.text : x.short || x.text);
  const bt = b ? fmt(b) : '';
  const dt = d ? (d.raw ? fmt(d) : '?') : p.deceased ? '?' : '';
  if (!bt && !d?.raw) return '';
  if (!dt) return long ? `род. ${bt}` : `${bt} –`;
  return `${bt || '?'} – ${dt}`;
}
function initials(p) {
  if (isHidden(p.id)) return '·';
  return ((p.name.given || '')[0] || '') + ((p.name.surname || '')[0] || '');
}
function hue(str) { let h = 0; for (const c of str || '') h = (h * 31 + c.charCodeAt(0)) % 360; return h; }
function avatar(p, size = '') {
  if (p.photo && !isHidden(p.id)) return `<span class="avatar ${size}"><img src="${esc(mediaUrl(p.photo))}" alt=""></span>`;
  return `<span class="avatar ${size} sex-${p.sex}" style="--h:${hue(p.name.surname)}">${esc(initials(p))}</span>`;
}
function places(p) { return [...new Set(p.events.map(e => e.place).filter(Boolean))]; }
function personLink(id, extra = '') {
  const p = state.model.people[id];
  if (!p) return esc(id);
  return `<a href="#p=${esc(id)}" class="plink" data-person="${esc(id)}">${esc(displayName(id))}</a>${extra}`;
}
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), 2200);
}

// ---------- Дерево ----------
function chartData() {
  const m = state.model;
  return Object.values(m.people).map(p => ({
    id: p.id,
    data: { gender: p.sex === 'F' ? 'F' : 'M' },
    rels: {
      parents: parentsOf(m, p.id),
      spouses: spouseFamilies(m, p.id).map(s => s.spouse).filter(Boolean),
      children: spouseFamilies(m, p.id).flatMap(s => s.children),
    },
  }));
}
function cardHtml(d) {
  const p = state.model.people[d.data.id];
  if (!p) return '';
  const kin = state.kin(p.id);
  const srcCount = new Set([...p.sources, ...p.events.flatMap(e => e.sources)].map(c => c.id)).size;
  const place = isHidden(p.id) ? '' : places(p)[0] || '';
  return `<div class="fc-card sex-${p.sex} ${p.deceased ? 'dead' : ''} ${isHidden(p.id) ? 'hidden-person' : ''}" title="${esc(p.name.full)}">
    ${avatar(p)}
    <div class="fc-text">
      ${kin ? `<div class="fc-kin">${esc(kin)}</div>` : ''}
      <div class="fc-name">${isHidden(p.id) ? 'Скрыто' : `${esc(p.name.given)} ${esc(p.name.rest || '')}`}</div>
      ${isHidden(p.id) ? '' : `<div class="fc-surname">${esc(p.name.surname)}${p.names.length > 1 ? `<span class="fc-alt"> (${esc(p.names.slice(1).map(n => n.surname).join(', '))})</span>` : ''}</div>`}
      <div class="fc-meta">${esc(lifespan(p))}${place ? ` · ${esc(place)}` : ''}</div>
    </div>
    <div class="fc-badges">${p.deceased ? '<span title="Умер(ла)">†</span>' : ''}${p.private ? '<span title="Скрыт при публикации">🔒</span>' : ''}${srcCount ? `<span class="fc-src" title="Источников: ${srcCount}">${srcCount}</span>` : ''}</div>
  </div>`;
}
function renderTree() {
  const data = chartData();
  if (!state.chart) {
    const chart = f3.createChart('#FamilyChart', data)
      .setTransitionTime(700)
      .setCardXSpacing(280)
      .setCardYSpacing(150)
      .setShowSiblingsOfMain(true)
      .setSingleParentEmptyCard(false);
    const card = chart.setCardHtml()
      .setCardInnerHtmlCreator(cardHtml)
      .setMiniTree(true)
      .setOnHoverPathToMain()
      .setOnCardClick((e, d) => focusPerson(d.data.id, { open: true }));
    state.chart = chart; state.card = card;
    chart.updateMainId(state.model.people[state.root] ? state.root : data[0].id);
    chart.updateTree({ initial: true, tree_position: 'fit' });
  } else {
    const main = state.chart.getMainDatum()?.id;
    state.chart.updateData(data);
    if (main && state.model.people[main]) state.chart.updateMainId(main);
    state.chart.updateTree({ tree_position: 'inherit' });
  }
}
function focusPerson(id, { open = false } = {}) {
  if (!state.model.people[id]) return;
  if (state.view !== 'tree') switchView('tree');
  state.chart.updateMainId(id);
  state.chart.updateTree({ tree_position: 'main_to_middle' });
  if (open) openPerson(id, { keepTree: true });
}

$('#depth-up').onchange = e => { state.chart.setAncestryDepth(e.target.value ? +e.target.value : Infinity); state.chart.updateTree({ tree_position: 'fit' }); };
$('#depth-down').onchange = e => { state.chart.setProgenyDepth(e.target.value ? +e.target.value : Infinity); state.chart.updateTree({ tree_position: 'fit' }); };
$('#show-siblings').onchange = e => { state.chart.setShowSiblingsOfMain(e.target.checked); state.chart.updateTree({ tree_position: 'inherit' }); };
$('#btn-fit').onclick = () => state.chart.updateTree({ tree_position: 'fit' });
let horizontal = false;
$('#btn-orient').onclick = () => {
  horizontal = !horizontal;
  if (horizontal) state.chart.setOrientationHorizontal().setCardXSpacing(130).setCardYSpacing(320);
  else state.chart.setOrientationVertical().setCardXSpacing(280).setCardYSpacing(150);
  state.chart.updateTree({ tree_position: 'fit' });
};

// ---------- Карточка человека ----------
function openPerson(id, { keepTree = false } = {}) {
  const m = state.model, p = m.people[id];
  if (!p) return;
  state.current = id;
  history.replaceState(null, '', `#p=${id}`);
  const cites = [];
  const cite = list => list.map(c => {
    const key = c.id + '|' + c.page;
    let n = cites.findIndex(x => x.key === key) + 1;
    if (!n) { cites.push({ key, ...c }); n = cites.length; }
    return `<sup><a href="#cite-${n}" class="cite" data-cite="${n}" title="${esc((m.sources[c.id]?.title || c.id) + (c.page ? ' — ' + c.page : ''))}">${n}</a></sup>`;
  }).join('');

  if (isHidden(id)) {
    $('#panel-body').innerHTML = `<div class="p-head">${avatar(p, 'xl')}<div><h2>Скрыто</h2><p class="muted">Данные живого человека не показываются в публичном режиме.</p></div></div>`;
    showPanel(); return;
  }

  // события жизни + семейные события
  const items = p.events.map(e => ({ ...e, who: null }));
  for (const { family, spouse, children } of spouseFamilies(m, id)) {
    for (const e of family.events) items.push({ ...e, with: spouse, family });
    if (!family.events.length && spouse) items.push({ tag: 'UNION', label: 'Союз', with: spouse, family, notes: family.notes, sources: family.sources, date: null });
    for (const c of children) {
      const ch = m.people[c];
      if (ch?.birth?.date && !isHidden(c)) items.push({ tag: 'CHILD', label: ch.sex === 'F' ? 'Рождение дочери' : ch.sex === 'M' ? 'Рождение сына' : 'Рождение ребёнка', with: c, date: ch.birth.date, sources: [], notes: [] });
    }
  }
  const order = { BIRT: 0, DEAT: 90, BURI: 95 };
  items.sort((a, b) => (a.date?.sort ?? (order[a.tag] === 0 ? -1e9 : order[a.tag] ? 1e9 + order[a.tag] : 5e8)) - (b.date?.sort ?? (order[b.tag] === 0 ? -1e9 : order[b.tag] ? 1e9 + order[b.tag] : 5e8)));

  const eventHtml = e => {
    const phrase = e.date?.phrase && e.date.phrase !== e.date.text ? `<div class="ev-phrase">в источнике: «${esc(e.date.phrase)}»</div>` : '';
    return `<li class="ev ev-${e.tag}">
      <div class="ev-dot"></div>
      <div class="ev-body">
        <div class="ev-title"><b>${esc(e.label)}</b>${e.value && e.tag !== 'FACT' ? ` — ${esc(e.value)}` : ''}${e.with ? ` · ${personLink(e.with)}` : ''}${cite(e.sources || [])}</div>
        ${e.date ? `<div class="ev-date ${e.date.approx ? 'approx' : ''}">${esc(e.date.text)}</div>` : e.occurred ? '<div class="ev-date approx">дата неизвестна</div>' : ''}
        ${phrase}
        ${e.place ? `<div class="ev-place">📍 ${esc(e.place)}${e.placeNotes?.length ? ` <span class="muted">(${esc(e.placeNotes.join('; '))})</span>` : ''}</div>` : ''}
        ${e.cause ? `<div class="ev-extra">Причина: ${esc(e.cause)}</div>` : ''}
        ${e.age ? `<div class="ev-extra">Возраст: ${esc(e.age.replace('y', ' лет'))}</div>` : ''}
        ${(e.notes || []).map(n => `<div class="note ${/гипотез|подтвержд|вопрос|описк|не установлен/i.test(n) ? 'note-hyp' : ''}">${esc(n)}</div>`).join('')}
      </div></li>`;
  };

  const parents = parentsOf(m, id), sibs = siblingsOf(m, id), unions = spouseFamilies(m, id);
  const mini = pid => {
    const q = m.people[pid]; if (!q) return '';
    const kin = state.kin(pid);
    return `<button class="mini" data-person="${esc(pid)}">${avatar(q, 'sm')}<span><b>${esc(displayName(pid))}</b><small>${esc([kin, lifespan(q)].filter(Boolean).join(' · '))}</small></span></button>`;
  };
  const famNotes = unions.flatMap(u => u.family.notes.map(n => ({ n, f: u.family }))).concat(p.famc.flatMap(fc => (m.families[fc.id]?.notes || []).map(n => ({ n, f: m.families[fc.id] }))));

  const mediaIds = [...new Set([...p.objects, ...p.events.flatMap(e => e.objects)])];
  const kin = state.kin(id);

  const body = `
    <div class="p-head">
      ${avatar(p, 'xl')}
      <div>
        ${kin ? `<div class="pill">${esc(kin)}</div>` : ''}
        <h2>${esc(p.name.full)}</h2>
        ${p.names.length > 1 ? `<ul class="alt-names">${p.names.map(n => `<li>${esc(n.full)}${n.typeLabel ? ` <span class="muted">— ${esc(n.typeLabel)}</span>` : ''}${cite(n.sources)}${n.notes.map(x => `<div class="note small">${esc(x)}</div>`).join('')}</li>`).join('')}</ul>` : p.name.notes.map(x => `<div class="note small">${esc(x)}</div>`).join('')}
        <div class="p-life">${esc(lifespan(p, { long: true }))}</div>
        <div class="p-flags">
          ${p.deceased ? '<span class="flag">† умер(ла)</span>' : ''}
          ${p.private ? '<span class="flag flag-lock">🔒 скрыт при публикации</span>' : ''}
          <span class="flag mono">${esc(p.id)}</span>
        </div>
      </div>
    </div>
    <div class="p-actions">
      <button data-focus="${esc(id)}">◎ В центр дерева</button>
      <button data-root="${esc(id)}" ${id === state.root ? 'disabled' : ''}>⚑ Сделать точкой отсчёта</button>
    </div>

    <section><h3>Жизнь</h3><ul class="events">${items.map(eventHtml).join('') || '<li class="muted">Событий нет</li>'}</ul></section>

    ${p.notes.length || famNotes.length ? `<section><h3>Заметки</h3>
      ${p.notes.map(n => `<div class="note ${/гипотез|подтвержд|вопрос|описк|не установлен|отождеств/i.test(n) ? 'note-hyp' : ''}">${esc(n)}</div>`).join('')}
      ${famNotes.map(({ n, f }) => `<div class="note"><span class="muted">Семья ${esc([f.husb, f.wife].filter(Boolean).map(displayName).join(' и '))}:</span> ${esc(n)}</div>`).join('')}
    </section>` : ''}

    <section><h3>Семья</h3>
      ${parents.length ? `<h4>Родители</h4><div class="minis">${parents.map(mini).join('')}</div>` : '<h4>Родители</h4><p class="muted small">не указаны</p>'}
      ${sibs.length ? `<h4>Братья и сёстры</h4><div class="minis">${sibs.map(mini).join('')}</div>` : ''}
      ${unions.map(u => `
        <h4>${u.spouse ? (m.people[u.spouse]?.sex === 'F' ? 'Жена' : m.people[u.spouse]?.sex === 'M' ? 'Муж' : 'Супруг(а)') : 'Семья'}${u.family.marriage?.date ? ` <span class="muted">· брак ${esc(u.family.marriage.date.text)}</span>` : ''}${cite(u.family.sources)}</h4>
        ${u.spouse ? `<div class="minis">${mini(u.spouse)}</div>` : ''}
        ${u.children.length ? `<h5>Дети</h5><div class="minis">${u.children.map(mini).join('')}</div>` : ''}`).join('')}
    </section>

    ${mediaIds.length ? `<section><h3>Фото и документы</h3><div class="gallery">${mediaIds.map(mid => mediaThumb(mid)).join('')}</div></section>` : ''}

    <section><h3>Источники</h3>${cite(p.sources) && ''}
      ${cites.length ? `<ol class="cites">${cites.map((c, i) => {
        const s = m.sources[c.id];
        return `<li id="cite-${i + 1}"><b>${esc(s?.title || c.id)}</b>${c.page ? `<div class="muted">${esc(c.page)}</div>` : ''}${c.note ? `<div class="note small">${esc(c.note)}</div>` : ''}
          <div class="cite-media">${(s?.objects || []).concat(c.objects || []).map(mid => mediaThumb(mid, true)).join('')}</div></li>`;
      }).join('')}</ol>` : '<p class="muted">Источников нет — стоит найти подтверждение.</p>'}
    </section>`;
  $('#panel-body').innerHTML = body;
  showPanel();
}
function showPanel() { $('#panel').classList.add('open'); $('#panel').setAttribute('aria-hidden', 'false'); }
function closePanel() { $('#panel').classList.remove('open'); $('#panel').setAttribute('aria-hidden', 'true'); state.current = null; history.replaceState(null, '', location.pathname + location.search); }
$('#panel-close').onclick = closePanel;

function mediaThumb(mid, compact = false) {
  const o = state.model.media[mid];
  if (!o) return '';
  return o.files.map(f => {
    const isImg = /^image\//.test(f.form) || /\.(jpe?g|png|webp|gif)$/i.test(f.path);
    const isPdf = /pdf/.test(f.form) || /\.pdf$/i.test(f.path);
    const title = f.title || o.title || f.path;
    return `<button class="thumb ${compact ? 'compact' : ''}" data-media="${esc(f.path)}" data-title="${esc(title)}" data-kind="${isImg ? 'img' : isPdf ? 'pdf' : 'file'}">
      ${isImg ? `<img src="${esc(mediaUrl(f.path))}" alt="" loading="lazy">` : `<span class="doc-icon">${isPdf ? 'PDF' : 'FILE'}</span>`}
      <span class="thumb-title">${esc(title)}</span></button>`;
  }).join('');
}

// ---------- Лайтбокс ----------
function openLightbox(path, title, kind) {
  const url = mediaUrl(path);
  $('#lightbox-title').textContent = title;
  $('#lightbox-open').href = url;
  $('#lightbox-body').innerHTML = kind === 'img'
    ? `<img src="${esc(url)}" alt="${esc(title)}" class="zoomable">`
    : kind === 'pdf' ? `<iframe src="${esc(url)}" title="${esc(title)}"></iframe>`
      : `<p><a href="${esc(url)}" target="_blank">${esc(path)}</a></p>`;
  $('#lightbox').hidden = false;
}
$('#lightbox-close').onclick = () => ($('#lightbox').hidden = true);
$('#lightbox').addEventListener('click', e => {
  if (e.target.id === 'lightbox' || e.target.id === 'lightbox-body') $('#lightbox').hidden = true;
  if (e.target.classList.contains('zoomable')) e.target.classList.toggle('zoomed');
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') { if (!$('#lightbox').hidden) $('#lightbox').hidden = true; else closePanel(); }
});

// ---------- Делегирование кликов ----------
document.addEventListener('click', e => {
  const el = e.target.closest('[data-person],[data-focus],[data-root],[data-media],[data-cite]');
  if (!el) return;
  if (el.dataset.media) { e.preventDefault(); return openLightbox(el.dataset.media, el.dataset.title, el.dataset.kind); }
  if (el.dataset.cite) { e.preventDefault(); return $(`#cite-${el.dataset.cite}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
  if (el.dataset.focus) return focusPerson(el.dataset.focus);
  if (el.dataset.root) return setRoot(el.dataset.root);
  if (el.dataset.person) {
    e.preventDefault();
    if (state.view === 'tree') focusPerson(el.dataset.person, { open: true }); else openPerson(el.dataset.person);
  }
});
function setRoot(id) {
  state.root = id; localStorage.setItem('ft-root', id);
  state.kin = kinshipResolver(state.model, id);
  toast(`Точка отсчёта: ${displayName(id)}`);
  renderAll();
}
$('#root-chip').onclick = () => { focusPerson(state.root, { open: true }); };

// ---------- Поиск ----------
function searchIndex(p) {
  return [p.names.map(n => n.full + ' ' + n.translations.map(t => t.value).join(' ')).join(' '), places(p).join(' '), p.id].join(' ').toLowerCase().replace(/ё/g, 'е');
}
$('#search').addEventListener('input', e => {
  const q = e.target.value.trim().toLowerCase().replace(/ё/g, 'е');
  const ul = $('#search-results');
  if (!q) { ul.hidden = true; return; }
  const words = q.split(/\s+/);
  const hits = Object.values(state.model.people).filter(p => !isHidden(p.id) && words.every(w => searchIndex(p).includes(w))).slice(0, 12);
  ul.innerHTML = hits.map(p => `<li data-person="${esc(p.id)}">${avatar(p, 'sm')}<span><b>${esc(p.name.full)}</b><small>${esc([state.kin(p.id), lifespan(p), places(p)[0]].filter(Boolean).join(' · '))}</small></span></li>`).join('') || '<li class="muted">Ничего не найдено</li>';
  ul.hidden = false;
});
$('#search').addEventListener('keydown', e => { if (e.key === 'Enter') $('#search-results li[data-person]')?.click(); });
document.addEventListener('click', e => { if (!e.target.closest('.search')) $('#search-results').hidden = true; });

// ---------- Вкладки ----------
function switchView(v) {
  state.view = v;
  document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('active', b.dataset.view === v));
  document.querySelectorAll('.screen').forEach(s => s.classList.toggle('active', s.id === `view-${v}`));
  if (v === 'tree') state.chart?.updateTree({ tree_position: 'inherit' }); else closePanel();
}
document.querySelectorAll('.tabs button').forEach(b => (b.onclick = () => switchView(b.dataset.view)));

$('#public-mode').checked = state.publicMode;
$('#public-mode').onchange = e => { state.publicMode = e.target.checked; localStorage.setItem('ft-public', state.publicMode ? '1' : '0'); renderAll(); };

// ---------- Люди ----------
function renderPeople() {
  const m = state.model;
  const all = Object.values(m.people).filter(p => !isHidden(p.id));
  const counts = {};
  for (const p of Object.values(m.people)) for (const s of new Set(p.names.map(n => n.surname).filter(Boolean))) {
    const key = s.replace(/(ова|ева|ина|ая)$/, m2 => ({ ова: 'ов', ева: 'ев', ина: 'ин', ая: 'ий' }[m2]));
    counts[key] = (counts[key] || 0) + 1;
  }
  const max = Math.max(...Object.values(counts));
  $('#surname-bars').innerHTML = Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([s, n]) =>
    `<button class="sbar" data-surname="${esc(s)}"><span>${esc(s)}</span><i style="width:${(n / max) * 100}%"></i><b>${n}</b></button>`).join('');
  document.querySelectorAll('.sbar').forEach(b => (b.onclick = () => { $('#people-filter').value = b.dataset.surname; renderPeopleRows(); }));
  renderPeopleRows();
}
function renderPeopleRows() {
  const m = state.model;
  const q = $('#people-filter').value.trim().toLowerCase().replace(/ё/g, 'е');
  const st = $('#people-status').value;
  const srcN = p => new Set([...p.sources, ...p.events.flatMap(e => e.sources)].map(c => c.id)).size;
  let rows = Object.values(m.people).filter(p => !isHidden(p.id))
    .filter(p => !q || searchIndex(p).includes(q))
    .filter(p => !st || (st === 'dead' ? p.deceased : !p.deceased));
  const key = { name: p => p.name.surname + p.name.given, birth: p => p.birth?.date?.sort ?? 9999, kin: p => state.kin(p.id) || 'я', src: p => -srcN(p) }[state.sort.key];
  rows.sort((a, b) => (key(a) > key(b) ? 1 : key(a) < key(b) ? -1 : 0) * state.sort.dir);
  $('#people-body').innerHTML = rows.map(p => `<tr data-person="${esc(p.id)}">
    <td><div class="cell-name">${avatar(p, 'sm')}<span><b>${esc(p.name.full)}</b>${p.names.length > 1 ? `<small>${esc(p.names.slice(1).map(n => n.full).join('; '))}</small>` : ''}</span></div></td>
    <td>${esc(lifespan(p))}</td><td>${esc(places(p).join('; '))}</td><td>${esc(state.kin(p.id) || '')}</td>
    <td>${srcN(p) || '<span class="warn">—</span>'}${p.private ? ' 🔒' : ''}</td></tr>`).join('');
}
$('#people-filter').oninput = renderPeopleRows;
$('#people-status').onchange = renderPeopleRows;
document.querySelectorAll('.people-table th[data-sort]').forEach(th => (th.onclick = () => {
  state.sort = { key: th.dataset.sort, dir: state.sort.key === th.dataset.sort ? -state.sort.dir : 1 };
  renderPeopleRows();
}));

// ---------- Хронология ----------
function renderTimeline() {
  const m = state.model;
  const ev = [];
  for (const p of Object.values(m.people)) if (!isHidden(p.id)) for (const e of p.events) if (e.date?.sort) ev.push({ e, who: [p.id] });
  for (const f of Object.values(m.families)) for (const e of f.events) if (e.date?.sort && ![f.husb, f.wife].some(isHidden)) ev.push({ e, who: [f.husb, f.wife].filter(Boolean) });
  ev.sort((a, b) => a.e.date.sort - b.e.date.sort);
  let decade = null;
  $('#timeline').innerHTML = ev.map(({ e, who }) => {
    const d = Math.floor(e.date.year / 10) * 10;
    const head = d !== decade ? `<h3 class="decade">${d}-е</h3>` : '';
    decade = d;
    return `${head}<div class="tl-row tl-${e.tag}"><span class="tl-date ${e.date.approx ? 'approx' : ''}">${esc(e.date.text)}</span>
      <span class="tl-what"><b>${esc(e.label)}</b> — ${who.map(w => personLink(w)).join(' и ')}${e.place ? ` <span class="muted">· ${esc(e.place)}</span>` : ''}</span></div>`;
  }).join('') || '<p class="muted">Нет датированных событий.</p>';
}

// ---------- Источники ----------
function renderSources() {
  const m = state.model;
  $('#sources').innerHTML = Object.values(m.sources).map(s => `
    <article class="source">
      <div class="source-media">${s.objects.map(o => mediaThumb(o)).join('')}</div>
      <div class="source-body">
        <div class="mono muted">${esc(s.id)}</div>
        <h3>${esc(s.title)}</h3>
        ${s.author ? `<p><span class="muted">Автор:</span> ${esc(s.author)}</p>` : ''}
        ${s.publ ? `<p><span class="muted">Публикация:</span> ${esc(s.publ)}</p>` : ''}
        ${s.www.map(u => `<p><a href="${esc(u)}" target="_blank" rel="noopener">${esc(u)}</a></p>`).join('')}
        ${s.notes.map(n => `<div class="note">${esc(n)}</div>`).join('')}
        <h4>Ссылаются (${s.citedBy.size})</h4>
        <div class="chips">${[...s.citedBy].filter(id => !isHidden(id)).map(id => personLink(id)).join('')}</div>
      </div>
    </article>`).join('');
}

// ---------- Проверка ----------
function renderCheck(issues) {
  const groups = [['error', 'Ошибки'], ['warn', 'Нет источника / неполные данные'], ['hyp', 'Гипотезы и открытые вопросы']];
  $('#check').innerHTML = groups.map(([lvl, title]) => {
    const list = issues.filter(i => i.level === lvl);
    return `<section class="check-group check-${lvl}"><h3>${title} <span class="count">${list.length}</span></h3>
      ${list.length ? `<ul>${list.map(i => `<li>${i.id ? personLink(i.id) + ': ' : ''}${esc(i.text)}</li>`).join('')}</ul>` : '<p class="muted">Нет</p>'}</section>`;
  }).join('');
}

// ---------- Старт ----------
await load(true);
const hp = new URLSearchParams(location.hash.slice(1)).get('p');
if (hp && state.model?.people[hp]) focusPerson(hp, { open: true });
window.addEventListener('hashchange', () => {
  const id = new URLSearchParams(location.hash.slice(1)).get('p');
  if (id && id !== state.current && state.model?.people[id]) {
    if (state.view === 'tree') focusPerson(id, { open: true }); else openPerson(id);
  }
});
