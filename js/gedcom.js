// Минимальный парсер GEDCOM 7 (подходит и для 5.5.1) и модель данных для просмотрщика.

/** Разбирает текст GEDCOM в дерево узлов {level, xref, tag, value, children}. */
export function parseGedcom(text) {
  const root = { level: -1, tag: 'ROOT', value: '', children: [] };
  const stack = [root];
  const lines = text.replace(/^﻿/, '').split(/\r\n|\r|\n/);
  const re = /^\s*(\d+)\s+(?:(@[^@\s]+@)\s+)?([A-Za-z0-9_]+)(?: (.*))?$/;
  lines.forEach((line, i) => {
    if (!line.trim()) return;
    const m = re.exec(line);
    if (!m) { console.warn(`GEDCOM: строка ${i + 1} не распознана:`, line); return; }
    const level = Number(m[1]);
    let value = m[4] ?? '';
    if (value.startsWith('@@')) value = value.slice(1);
    else if (/^@[^@\s]+@$/.test(value)) value = value.slice(1, -1); // указатель @I1@ → I1
    const node = { level, xref: m[2] ? m[2].slice(1, -1) : null, tag: m[3], value, children: [], line: i + 1 };
    if (node.tag === 'CONT' || node.tag === 'CONC') {
      const parent = stack[stack.length - 1].level === level - 1 ? stack[stack.length - 1] : null;
      if (parent) { parent.value += (node.tag === 'CONT' ? '\n' : '') + value; return; }
    }
    while (stack.length && stack[stack.length - 1].level >= level) stack.pop();
    stack[stack.length - 1].children.push(node);
    stack.push(node);
  });
  return root.children;
}

const first = (n, tag) => n?.children.find(c => c.tag === tag);
const all = (n, tag) => (n?.children || []).filter(c => c.tag === tag);
const val = (n, tag) => first(n, tag)?.value ?? '';

// ---------- Даты ----------
const MONTHS = { JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6, JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12 };
const MONTHS_NOM = ['', 'январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'];
const MONTHS_GEN = ['', 'января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];

function parseSimpleDate(s) {
  const t = s.trim().replace(/^(GREGORIAN|JULIAN|FRENCH_R|HEBREW)\s+/, '');
  const cal = /^JULIAN/.test(s.trim()) ? 'julian' : null;
  const p = t.split(/\s+/);
  let d = null, m = null, y = null;
  if (p.length === 3) { d = +p[0]; m = MONTHS[p[1]]; y = +p[2]; }
  else if (p.length === 2) { m = MONTHS[p[0]]; y = +p[1]; }
  else if (p.length === 1 && /^\d+$/.test(p[0])) { y = +p[0]; }
  if (!y) return null;
  return { d, m, y, cal };
}
function fmtSimple(o) {
  if (!o) return '';
  const s = o.d ? `${o.d} ${MONTHS_GEN[o.m]} ${o.y}` : o.m ? `${MONTHS_NOM[o.m]} ${o.y}` : `${o.y}`;
  return s + (o.cal === 'julian' ? ' (ст. ст.)' : '');
}

/** Разбирает DATE-узел: {text, sort, year, phrase, approx}. */
export function parseDate(node) {
  if (!node) return null;
  const raw = (node.value || '').trim();
  const phrase = val(node, 'PHRASE') || null;
  const res = { raw, phrase, text: '', sort: null, year: null, approx: false };
  let m;
  if (!raw) { res.text = phrase || 'дата неизвестна'; res.approx = true; return res; }
  if ((m = /^BET (.+) AND (.+)$/.exec(raw))) {
    const a = parseSimpleDate(m[1]), b = parseSimpleDate(m[2]);
    res.text = a && b && a.y === b.y && !a.d && !b.d ? `${a.y}` : `между ${fmtSimple(a)} и ${fmtSimple(b)}`;
    res.sort = a ? a.y + ((a.m || 1) - 1) / 12 : null; res.year = a?.y; res.approx = true;
    if (a && b && a.y !== b.y) res.short = `${a.y}–${b.y}`; else res.short = `~${a?.y}`;
  } else if ((m = /^(ABT|CAL|EST) (.+)$/.exec(raw))) {
    const a = parseSimpleDate(m[2]);
    res.text = `около ${fmtSimple(a)}`; res.sort = a?.y; res.year = a?.y; res.approx = true; res.short = `~${a?.y}`;
  } else if ((m = /^(BEF|AFT) (.+)$/.exec(raw))) {
    const a = parseSimpleDate(m[2]);
    res.text = `${m[1] === 'BEF' ? 'до' : 'после'} ${fmtSimple(a)}`; res.sort = a?.y; res.year = a?.y; res.approx = true;
    res.short = `${m[1] === 'BEF' ? '<' : '>'}${a?.y}`;
  } else if ((m = /^FROM (.+?)(?: TO (.+))?$/.exec(raw)) || (m = /^TO (.+)$/.exec(raw))) {
    const a = parseSimpleDate(m[1]), b = m[2] ? parseSimpleDate(m[2]) : null;
    res.text = `с ${fmtSimple(a)}${b ? ` по ${fmtSimple(b)}` : ''}`; res.sort = a?.y; res.year = a?.y; res.short = `${a?.y}`;
  } else {
    const a = parseSimpleDate(raw);
    res.text = a ? fmtSimple(a) : raw; res.year = a?.y ?? null;
    res.sort = a ? a.y + ((a.m || 1) - 1) / 12 + ((a.d || 1) - 1) / 365 : null; res.short = a ? `${a.y}` : raw;
  }
  return res;
}

// ---------- Модель ----------
const EVENT_LABELS = {
  BIRT: 'Рождение', CHR: 'Крещение', BAPM: 'Крещение', DEAT: 'Смерть', BURI: 'Погребение', CREM: 'Кремация',
  MARR: 'Брак', DIV: 'Развод', ENGA: 'Помолвка', RESI: 'Проживание', OCCU: 'Занятие', EDUC: 'Образование',
  EMIG: 'Эмиграция', IMMI: 'Иммиграция', CENS: 'Перепись', GRAD: 'Окончание учёбы', RETI: 'Выход на пенсию',
  MILI: 'Военная служба', NATU: 'Натурализация', RELI: 'Вероисповедание', TITL: 'Титул', NATI: 'Национальность',
  PROP: 'Имущество', EVEN: 'Событие', FACT: 'Факт', ADOP: 'Усыновление', BARM: 'Бар-мицва', BASM: 'Бат-мицва',
  CONF: 'Конфирмация', FCOM: 'Первое причастие', ORDN: 'Посвящение', PROB: 'Утверждение завещания', WILL: 'Завещание',
  ANUL: 'Аннулирование брака', DIVF: 'Заявление о разводе', MARB: 'Оглашение', MARC: 'Брачный договор', MARL: 'Разрешение на брак', MARS: 'Брачное соглашение',
};
const NAME_TYPES = { BIRTH: 'при рождении', MARRIED: 'в браке', AKA: 'также известен(на) как', IMMIGRANT: 'после иммиграции', MAIDEN: 'девичья', PROFESSIONAL: 'профессиональное', OTHER: 'другое' };
const SKIP_TAGS = new Set(['NAME', 'SEX', 'FAMC', 'FAMS', 'SOUR', 'NOTE', 'SNOTE', 'OBJE', 'RESN', 'REFN', 'UID', 'EXID', 'CHAN', 'CREA', 'ASSO', 'ALIA', 'ANCI', 'DESI', 'SUBM', 'HUSB', 'WIFE', 'CHIL', 'NCHI']);

function citations(node) {
  return all(node, 'SOUR').map(s => ({
    id: s.value,
    page: val(s, 'PAGE'),
    quay: val(s, 'QUAY'),
    note: all(s, 'NOTE').map(n => n.value).join('\n'),
    objects: all(s, 'OBJE').map(o => o.value),
  }));
}
function notes(node, snotes) {
  return [...all(node, 'NOTE').map(n => n.value), ...all(node, 'SNOTE').map(n => snotes[n.value] || '')].filter(Boolean);
}
function parseEvent(node, snotes) {
  const date = parseDate(first(node, 'DATE'));
  const plac = first(node, 'PLAC');
  return {
    tag: node.tag,
    label: node.tag === 'FACT' || node.tag === 'EVEN' ? (val(node, 'TYPE') || EVENT_LABELS[node.tag]) : (EVENT_LABELS[node.tag] || node.tag),
    value: node.value && node.value !== 'Y' ? node.value : '',
    type: val(node, 'TYPE'),
    occurred: node.value === 'Y',
    date,
    place: plac ? plac.value : '',
    placeNotes: notes(plac, snotes),
    cause: val(node, 'CAUS'),
    age: val(node, 'AGE'),
    agency: val(node, 'AGNC'),
    notes: notes(node, snotes),
    sources: citations(node),
    objects: all(node, 'OBJE').map(o => o.value),
    line: node.line,
  };
}
function parseName(n, snotes) {
  const full = n.value.replace(/\//g, '').replace(/\s+/g, ' ').trim();
  const surname = val(n, 'SURN') || (/\/([^/]*)\//.exec(n.value)?.[1] ?? '');
  const given = val(n, 'GIVN') || n.value.replace(/\/[^/]*\//, '').trim();
  return {
    full, surname, given,
    rest: n.value.replace(/\/[^/]*\//, '').replace(given, '').trim(),
    type: val(n, 'TYPE'), typeLabel: NAME_TYPES[val(n, 'TYPE')] || val(n, 'TYPE').toLowerCase(),
    notes: notes(n, snotes), sources: citations(n),
    translations: all(n, 'TRAN').map(t => ({ value: t.value.replace(/\//g, ''), lang: val(t, 'LANG') })),
  };
}

/** Строит модель: люди, семьи, источники, медиа. */
export function buildModel(text) {
  const records = parseGedcom(text);
  const byTag = t => records.filter(r => r.tag === t);
  const snotes = Object.fromEntries(byTag('SNOTE').map(r => [r.xref, r.value]));
  const head = records.find(r => r.tag === 'HEAD');

  const media = {};
  for (const r of byTag('OBJE')) {
    media[r.xref] = {
      id: r.xref,
      files: all(r, 'FILE').map(f => ({ path: f.value, form: val(f, 'FORM'), title: val(f, 'TITL') || val(r, 'TITL') })),
      title: all(r, 'FILE').map(f => val(f, 'TITL')).find(Boolean) || val(r, 'TITL') || '',
      notes: notes(r, snotes),
    };
  }
  const sources = {};
  for (const r of byTag('SOUR')) {
    sources[r.xref] = {
      id: r.xref, title: val(r, 'TITL') || r.xref, author: val(r, 'AUTH'), publ: val(r, 'PUBL'), abbr: val(r, 'ABBR'),
      text: val(r, 'TEXT'), notes: notes(r, snotes), objects: all(r, 'OBJE').map(o => o.value),
      repo: val(r, 'REPO'), www: all(r, 'WWW').map(w => w.value), citedBy: new Set(),
    };
  }
  const repos = Object.fromEntries(byTag('REPO').map(r => [r.xref, { name: val(r, 'NAME'), www: all(r, 'WWW').map(w => w.value) }]));

  const people = {};
  for (const r of byTag('INDI')) {
    const names = all(r, 'NAME').map(n => parseName(n, snotes));
    const events = r.children.filter(c => !SKIP_TAGS.has(c.tag) && (EVENT_LABELS[c.tag] || c.tag === 'FACT')).map(c => parseEvent(c, snotes));
    const p = {
      id: r.xref, names, name: names[0] || { full: '(без имени)', given: '', surname: '' },
      sex: val(r, 'SEX') || 'U', events,
      birth: events.find(e => e.tag === 'BIRT') || null,
      death: events.find(e => e.tag === 'DEAT') || null,
      private: ['PRIVACY', 'CONFIDENTIAL'].some(x => val(r, 'RESN').includes(x)),
      notes: notes(r, snotes), sources: citations(r), objects: all(r, 'OBJE').map(o => o.value),
      famc: all(r, 'FAMC').map(f => ({ id: f.value, pedi: val(f, 'PEDI') })), fams: all(r, 'FAMS').map(f => f.value),
      line: r.line,
    };
    p.deceased = !!p.death;
    p.photo = p.objects.map(o => media[o]).flatMap(m => m?.files || []).find(f => /^image\//.test(f.form) || /\.(jpe?g|png|webp|gif)$/i.test(f.path))?.path || null;
    people[r.xref] = p;
  }
  const families = {};
  for (const r of byTag('FAM')) {
    const events = r.children.filter(c => !SKIP_TAGS.has(c.tag) && (EVENT_LABELS[c.tag] || c.tag === 'FACT')).map(c => parseEvent(c, snotes));
    families[r.xref] = {
      id: r.xref, husb: val(r, 'HUSB') || null, wife: val(r, 'WIFE') || null,
      children: all(r, 'CHIL').map(c => c.value), events,
      marriage: events.find(e => e.tag === 'MARR') || null,
      notes: notes(r, snotes), sources: citations(r), objects: all(r, 'OBJE').map(o => o.value), line: r.line,
    };
  }

  // Кто ссылается на источник
  const markCited = (list, who) => list.forEach(c => sources[c.id]?.citedBy.add(who));
  for (const p of Object.values(people)) { markCited(p.sources, p.id); p.events.forEach(e => markCited(e.sources, p.id)); p.names.forEach(n => markCited(n.sources, p.id)); }
  for (const f of Object.values(families)) {
    const who = [f.husb, f.wife].filter(Boolean);
    [...f.sources, ...f.events.flatMap(e => e.sources)].forEach(c => who.forEach(w => sources[c.id]?.citedBy.add(w)));
  }

  return {
    header: { version: val(first(head, 'GEDC'), 'VERS'), date: val(head, 'DATE'), notes: notes(head, snotes), lang: val(head, 'LANG') },
    people, families, sources, media, repos,
  };
}

// ---------- Родственные связи ----------
export function parentsOf(model, id) {
  return model.people[id].famc.flatMap(fc => { const f = model.families[fc.id]; return f ? [f.husb, f.wife].filter(Boolean) : []; });
}
export function spouseFamilies(model, id) {
  return model.people[id].fams.map(fid => model.families[fid]).filter(Boolean).map(f => ({ family: f, spouse: f.husb === id ? f.wife : f.husb, children: f.children }));
}
export function childrenOf(model, id) { return spouseFamilies(model, id).flatMap(s => s.children); }
export function siblingsOf(model, id) {
  const out = new Map();
  for (const fc of model.people[id].famc) {
    const f = model.families[fc.id]; if (!f) continue;
    f.children.filter(c => c !== id).forEach(c => out.set(c, f.id));
  }
  return [...out.keys()];
}

/** Проверки качества данных. */
export function lint(model) {
  const issues = [];
  const add = (level, id, text) => issues.push({ level, id, text });
  for (const p of Object.values(model.people)) {
    const b = p.birth?.date?.sort, d = p.death?.date?.sort;
    if (b && d && d < b) add('error', p.id, 'Дата смерти раньше даты рождения');
    if (p.death?.date && !p.death.date.raw) add('warn', p.id, `Дата смерти не разобрана: «${p.death.date.phrase || ''}»`);
    for (const n of [...p.notes, ...p.events.flatMap(e => e.notes), ...p.names.flatMap(n => n.notes)])
      if (/гипотез|требует подтверждения|под вопросом|описк|не установлен/i.test(n)) add('hyp', p.id, n);
    for (const e of p.events) if ((e.date || e.place) && !e.sources.length) add('warn', p.id, `${e.label}: нет источника`);
    if (!p.sources.length && !p.events.some(e => e.sources.length)) add('warn', p.id, 'Нет ни одного источника');
    for (const fc of p.famc) {
      const f = model.families[fc.id];
      for (const par of [f?.husb, f?.wife].filter(Boolean)) {
        const pb = model.people[par]?.birth?.date?.sort;
        if (pb && b && b - pb < 14) add('error', p.id, `Родитель ${model.people[par].name.full} старше менее чем на 14 лет`);
      }
    }
  }
  for (const f of Object.values(model.families)) {
    for (const n of f.notes) if (/гипотез|требует подтверждения|не установлен/i.test(n)) add('hyp', f.husb || f.wife, `Семья ${f.id}: ${n}`);
  }
  return issues;
}
