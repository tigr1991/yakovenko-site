// Русские термины родства относительно выбранного человека («точки отсчёта»).
import { parentsOf, spouseFamilies } from './gedcom.js';

function ancestors(model, id) {
  const dist = new Map([[id, 0]]);
  const queue = [id];
  while (queue.length) {
    const cur = queue.shift();
    for (const p of parentsOf(model, cur)) {
      if (!dist.has(p)) { dist.set(p, dist.get(cur) + 1); queue.push(p); }
    }
  }
  return dist;
}

const ADJ = { 2: 'двоюродн', 3: 'троюродн', 4: 'четвероюродн' };
const adj = (n, f) => (n <= 1 ? '' : (ADJ[n] || `${n}-юродн`) + (f ? 'ая ' : 'ый '));
const pra = n => 'пра'.repeat(Math.max(0, n));

function bloodLabel(up, down, sex) {
  const f = sex === 'F';
  const g = (m, w) => (f ? w : sex === 'M' ? m : `${m}/${w}`);
  if (up === 0 && down === 0) return 'точка отсчёта';
  if (down === 0) return up === 1 ? g('отец', 'мать') : pra(up - 2) + g('дедушка', 'бабушка');
  if (up === 0) return down === 1 ? g('сын', 'дочь') : pra(down - 2) + g('внук', 'внучка');
  if (up === down) return adj(up, f) + g('брат', 'сестра');
  if (up > down) {
    const gap = up - down, c = down;
    if (gap === 1) return adj(c, f) + g('дядя', 'тётя');
    return adj(c + 1, f) + pra(gap - 2) + g('дедушка', 'бабушка');
  }
  const gap = down - up, c = up;
  if (gap === 1) return adj(c, f) + g('племянник', 'племянница');
  return adj(c, f) + pra(gap - 2) + g('внучатый племянник', 'внучатая племянница');
}

function genitiveWord(w) {
  const special = { дочь: 'дочери', мать: 'матери', отец: 'отца' };
  for (const [k, v] of Object.entries(special)) if (w.endsWith(k)) return w.slice(0, -k.length) + v;
  if (/ый$/.test(w)) return w.replace(/ый$/, 'ого');
  if (/ая$/.test(w)) return w.replace(/ая$/, 'ой');
  if (/[кхг]а$/.test(w)) return w.replace(/а$/, 'и');
  if (/а$/.test(w)) return w.replace(/а$/, 'ы');
  if (/я$/.test(w)) return w.replace(/я$/, 'и');
  if (/[бвгджзклмнпрстфхцчшщ]$/.test(w)) return w + 'а';
  return w;
}
const genitive = label => label.split(' ').map(genitiveWord).join(' ');

/** Возвращает функцию id → термин родства относительно rootId (или null). */
export function kinshipResolver(model, rootId) {
  const cache = new Map();
  const rootAnc = rootId && model.people[rootId] ? ancestors(model, rootId) : null;

  function blood(fromAnc, targetId) {
    const tAnc = ancestors(model, targetId);
    let best = null;
    for (const [a, up] of fromAnc) {
      if (!tAnc.has(a)) continue;
      const down = tAnc.get(a);
      if (!best || up + down < best.up + best.down) best = { up, down };
    }
    return best ? bloodLabel(best.up, best.down, model.people[targetId].sex) : null;
  }

  return function kin(targetId) {
    if (!rootAnc) return null;
    if (cache.has(targetId)) return cache.get(targetId);
    const t = model.people[targetId];
    let label = blood(rootAnc, targetId);
    if (!label) {
      const fem = t.sex === 'F';
      // супруг(а) кровного родственника
      for (const { spouse } of spouseFamilies(model, targetId)) {
        if (!spouse) continue;
        if (spouse === rootId) { label = fem ? 'жена' : t.sex === 'M' ? 'муж' : 'супруг(а)'; break; }
        const sl = blood(rootAnc, spouse);
        if (!sl) continue;
        if (sl === 'сын' && fem) label = 'невестка';
        else if (sl === 'дочь' && t.sex === 'M') label = 'зять';
        else if (sl === 'отец' && fem) label = 'мачеха';
        else if (sl === 'мать' && t.sex === 'M') label = 'отчим';
        else label = (fem ? 'жена ' : t.sex === 'M' ? 'муж ' : 'супруг(а) ') + genitive(sl);
        break;
      }
    }
    if (!label) {
      // кровный родственник супруга(и)
      for (const { spouse } of spouseFamilies(model, rootId)) {
        if (!spouse) continue;
        const sl = blood(ancestors(model, spouse), targetId);
        if (!sl || sl === 'точка отсчёта') continue;
        const sp = model.people[spouse];
        const rootMale = model.people[rootId].sex === 'M';
        if (sl === 'отец') label = rootMale ? 'тесть' : 'свёкор';
        else if (sl === 'мать') label = rootMale ? 'тёща' : 'свекровь';
        else label = sl + ' ' + (sp.sex === 'F' ? 'жены' : sp.sex === 'M' ? 'мужа' : 'супруга(и)');
        break;
      }
    }
    cache.set(targetId, label);
    return label;
  };
}
