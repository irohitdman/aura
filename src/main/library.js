// The Library: everything saved with ⌘S and friends, kept on this Mac only.
const fs = require('fs');
const path = require('path');
const { JsonStore, dir } = require('./store');
const { uid } = require('./state');
const { complementaryHex, typefaceProfile, classifyWebsite } = require('./typefaces');
const { embedText, cosineSimilarity } = require('./ai');

const KINDS = {
  website: 'Websites',
  illustration: 'Illustrations',
  image: 'Images',
  type: 'Typography',
  colour: 'Colors',
  area: 'Areas',
  note: 'Notes'
};

function normalizeUrlKey(raw) {
  try {
    const u = new URL(String(raw || '').trim());
    const host = u.hostname.replace(/^www\./i, '').toLowerCase();
    const p = u.pathname.replace(/\/+$/, '') || '';
    const keepParams = [];
    for (const [k, v] of u.searchParams.entries()) {
      if (/^(utm_|fbclid|gclid|mc_|ref$|source$)/i.test(k)) continue;
      keepParams.push([k, v]);
    }
    keepParams.sort((a, b) => a[0].localeCompare(b[0]));
    const qs = keepParams.length ? '?' + keepParams.map(([k, v]) => `${k}=${v}`).join('&') : '';
    return `${host}${p}${qs}`;
  } catch (_) {
    return String(raw || '').trim().toLowerCase().replace(/\/+$/, '');
  }
}

const HUES = [
  [0, 'red'], [20, 'orange'], [45, 'yellow'], [70, 'lime'], [140, 'green'], [170, 'teal'], [188, 'cyan'],
  [205, 'blue'], [245, 'indigo'], [290, 'violet'], [320, 'pink'], [345, 'red']
];
function describeColour(hex) {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
  if (![r, g, b].every(Number.isFinite)) return [];
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  const words = [];
  if (l < 0.12) words.push('black', 'dark');
  else if (l > 0.93) words.push('white', 'light');
  else if (s < 0.12) words.push(l < 0.45 ? 'dark' : 'light', 'grey', 'gray', 'neutral');
  if (s >= 0.12 && l >= 0.12 && l <= 0.93) {
    let h = 0;
    if (d) {
      if (mx === r) h = 60 * (((g - b) / d) % 6);
      else if (mx === g) h = 60 * ((b - r) / d + 2);
      else h = 60 * ((r - g) / d + 4);
    }
    if (h < 0) h += 360;
    let name = 'red';
    for (const [deg, nm] of HUES) if (h >= deg) name = nm;
    words.push(name);
    if (name === 'orange' && l < 0.4) words.push('brown');
    if (l > 0.75) words.push('pastel', 'light');
    else if (l < 0.3) words.push('deep', 'dark');
    else if (s < 0.35) words.push('muted');
    if (s > 0.7) words.push('bright', 'vivid');
    if (h < 70 || h >= 300) words.push('warm');
    else if (h >= 140 && h < 270) words.push('cool');
  }
  return words;
}

function classifyColourRich(hex, cssVar = '') {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(String(hex || '').slice(i, i + 2), 16) / 255);
  if (![r, g, b].every(Number.isFinite)) return { tags: [], bestInk: '#111111', ratio: 1, wcag: 'AA' };
  const lin = v => v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  const lum = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  const ratioWhite = 1.05 / (lum + 0.05);
  const ratioDark = (lum + 0.05) / 0.05;
  const useWhite = ratioWhite >= ratioDark;
  const bestRatio = Number((useWhite ? ratioWhite : ratioDark).toFixed(1));
  const wcag = bestRatio >= 7 ? 'AAA' : bestRatio >= 4.5 ? 'AA' : 'Large text';
  const tags = [...new Set([
    ...describeColour(hex),
    useWhite ? 'dark surface' : 'light surface',
    bestRatio >= 7 ? 'high contrast' : '',
    ...(cssVar ? [String(cssVar).replace(/^--+/, '').replace(/[-_]+/g, ' ')] : [])
  ].filter(Boolean))];
  return { tags, bestInk: useWhite ? '#FFFFFF' : '#111111', ratio: bestRatio, wcag, cssVar: cssVar || '' };
}

function classifyTypeTraits(type = {}, typeMeta = {}) {
  const traits = [];
  const px = parseFloat(type.size || 0);
  if (px >= 32) traits.push('display');
  else if (px >= 20) traits.push('heading');
  else if (px > 0 && px <= 12.5) traits.push('caption');
  else if (px > 0) traits.push('body');
  const wt = parseInt(type.weight || 0, 10);
  if (wt && wt <= 300) traits.push('light');
  else if (wt >= 700) traits.push('bold');
  else if (wt >= 600) traits.push('semibold');
  else if (wt === 500) traits.push('medium');
  if (/italic|oblique/i.test(type.style || '')) traits.push('italic');
  const src = String(typeMeta.sourceLabel || '').toLowerCase();
  if (typeMeta.free || /google fonts|fontshare|fontsource|open source/.test(src)) traits.push('free font');
  if (src === 'google fonts') traits.push('google fonts');
  else if (src === 'fontshare') traits.push('fontshare');
  else if (src === 'adobe fonts') traits.push('adobe fonts');
  else if (src === 'system') traits.push('system font');
  return traits;
}

function classifyFont(f) {
  const n = (f.family + ' ' + (f.stack || '')).toLowerCase();
  if (/mono|code|courier|menlo/.test(n)) return ['mono', 'monospace'];
  if (/serif/.test(n) && !/sans/.test(n)) return ['serif'];
  if (/display|grotesk|grotesque/.test(n)) return ['sans', 'grotesk'];
  return ['sans'];
}

const STOP_SHORT = new Set(['in', 'on', 'of', 'to', 'at', 'by', 'or', 'is', 'it', 'as', 'an', 'we', 'be', 'so', 'no', 'up', 'go', 'do', 'if', 'my', 'me', 'us', 'he', 'vs', 'and', 'the', 'for', 'with', 'from', 'that', 'this']);
const KEEP_2 = new Set(['3d', '2d', 'ui', 'ux', 'ai', 'ar', 'vr']);
function addWords(set, text) {
  String(text || '').toLowerCase().split(/[^a-z0-9]+/).forEach(w => {
    if (!w || STOP_SHORT.has(w)) return;
    if (w.length > 2 || KEEP_2.has(w)) set.add(w);
  });
}

function normalizeUserTags(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  const seen = new Set();
  for (const raw of list) {
    const clean = String(raw || '').trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 32);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out.slice(0, 24);
}

function normalizeCollectionIds(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  const seen = new Set();
  for (const raw of list) {
    const id = String(raw || '').trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out.slice(0, 24);
}

function tagsFor(save, collectionMap) {
  const t = new Set();
  t.add(save.kind); t.add(KINDS[save.kind] ? KINDS[save.kind].toLowerCase() : save.kind);
  if (save.host) save.host.split('.').forEach(p => p.length > 2 && t.add(p.toLowerCase()));
  addWords(t, save.title);
  const look = save.look || {};
  if (look.colours && look.colours.length) {
    t.add(look.dark ? 'dark' : 'light');
    if (look.dark) t.add('night').add('black');
    else t.add('white');
    look.colours.forEach(c => describeColour(c.hex).forEach(w => t.add(w)));
  }
  (look.faces || []).forEach(f => {
    addWords(t, f.family);
    classifyFont(f).forEach(w => t.add(w));
  });
  if (look.values && look.values.motion && look.values.motion !== 'Still') {
    const mot = look.values.motion.toLowerCase();
    t.add(mot).add('motion').add('animated');
    if (mot === 'webgl') t.add('3d').add('webgl').add('interactive').add('canvas').add('shader');
    if (mot === 'canvas') t.add('interactive').add('canvas');
  }
  (look.techTags || []).forEach(tg => addWords(t, tg));
  if (look.style) {
    addWords(t, look.style.name);
    (look.style.tags || []).forEach(tg => addWords(t, tg));
  }
  const ill = save.illustration || look.illustration;
  if (ill) {
    if (save.kind === 'illustration') t.add('illustration').add('visual').add('graphic').add('artwork');
    addWords(t, ill.style);
    addWords(t, ill.medium);
    addWords(t, ill.how);
  }
  if (save.website) {
    addWords(t, save.website.category);
    addWords(t, save.website.styleName);
    if (save.website.madeBy) addWords(t, save.website.madeBy);
    (save.website.tags || []).forEach(tg => addWords(t, tg));
  }
  if (save.type) {
    addWords(t, save.type.family);
    classifyFont(save.type).forEach(w => t.add(w));
    const prof = save.typeMeta || typefaceProfile(save.type);
    (prof.tags || []).forEach(tg => addWords(t, tg));
    (prof.pairings || []).forEach(p => addWords(t, p));
    classifyTypeTraits(save.type, prof).forEach(tg => addWords(t, tg));
    t.add('font').add('typeface').add('type').add('typography');
  }
  if (save.colour) {
    describeColour(save.colour).forEach(w => t.add(w));
    if (save.colourMeta && Array.isArray(save.colourMeta.tags)) {
      save.colourMeta.tags.forEach(tg => addWords(t, tg));
    }
    if (save.cssVar) addWords(t, save.cssVar);
    const comp = save.complementary || complementaryHex(save.colour);
    if (comp && comp.hex) describeColour(comp.hex).forEach(w => t.add(w));
  }
  if (save.image) {
    t.add('image').add('photo').add('visual');
    addWords(t, save.image.alt);
    addWords(t, save.image.caption);
    addWords(t, save.image.aspect);
    addWords(t, save.image.format);
  }
  if (save.areaMeta) {
    t.add('area').add('snapshot').add('capture');
    addWords(t, save.areaMeta.uiPattern);
    (save.areaMeta.regions || []).forEach(rg => addWords(t, rg));
    addWords(t, save.areaMeta.textSample);
    addWords(t, save.areaMeta.aspect);
  }
  if (save.kind === 'note') {
    t.add('note').add('notes').add('writing');
    addWords(t, save.noteBody);
  }
  (save.aiTags || []).forEach(tg => addWords(t, tg));
  (save.userTags || []).forEach(tg => {
    t.add(tg.toLowerCase());
    addWords(t, tg);
  });
  if (save.spaceName) t.add(save.spaceName.toLowerCase());
  (save.collectionIds || []).forEach(cid => {
    const cname = collectionMap && collectionMap.get(cid);
    if (cname) addWords(t, cname);
  });
  return [...t];
}

function autoTagsFor(save) {
  const out = [];
  const seen = new Set();
  const push = (v) => {
    const s = String(v || '').trim().toLowerCase();
    if (!s || seen.has(s)) return;
    seen.add(s);
    out.push(s);
  };
  const look = save.look || {};
  (save.aiTags || []).forEach(push);
  (save.website && save.website.tags ? save.website.tags : []).forEach(push);
  if (save.kind === 'type' && save.typeMeta) {
    (save.typeMeta.tags || []).forEach(push);
    classifyTypeTraits(save.type || {}, save.typeMeta).forEach(push);
  }
  if (save.kind === 'colour' && save.colourMeta) {
    (save.colourMeta.tags || []).forEach(push);
  }
  if (save.kind === 'area' && save.areaMeta) {
    if (save.fullPage) push('full page');
    (save.areaMeta.regions || []).forEach(push);
    if (save.areaMeta.aspect) push(save.areaMeta.aspect);
  }
  if (save.kind === 'image' && save.image) {
    if (save.image.format) push(save.image.format);
    if (save.image.aspect) push(save.image.aspect);
  }
  if (save.kind === 'illustration' && save.illustration) {
    if (save.illustration.style) push(save.illustration.style);
    if (save.illustration.medium) push(save.illustration.medium);
    if (save.illustration.aspect) push(save.illustration.aspect);
  }
  (look.techTags || []).forEach(push);
  if (look.values && look.values.motion && look.values.motion !== 'Still') {
    const mot = look.values.motion.toLowerCase();
    if (mot === 'webgl') { push('3d'); push('webgl'); push('interactive'); }
    else if (mot === 'canvas') { push('canvas'); push('interactive'); }
    else push(mot);
  }
  if (look.colours && look.colours.length) push(look.dark ? 'dark' : 'light');
  if (save.website && save.website.category) push(save.website.category);
  if (look.style && look.style.name && (!save.website || !save.website.aiTagged)) push(look.style.name);
  (look.style && look.style.tags ? look.style.tags : []).forEach(push);
  return out.slice(0, 14);
}

function enrichSave(save, collectionMap) {
  if (!save) return save;
  if (save.kind === 'look') save.kind = 'website';
  if (save.kind === 'page') { save.kind = 'area'; save.fullPage = true; }
  if (save.kind === 'website') {
    const freshWeb = classifyWebsite(save);
    const curWeb = save.website || {};
    if (curWeb.aiTagged || curWeb.userCategory) {
      const merged = Object.assign({}, freshWeb, curWeb);
      merged.tags = [...new Set([...(curWeb.tags || []), ...(freshWeb.tags || [])])].slice(0, 14);
      if (curWeb.userCategory && curWeb.category) merged.category = curWeb.category;
      save.website = merged;
    } else {
      save.website = Object.assign({}, curWeb, freshWeb, { madeBy: curWeb.madeBy || freshWeb.madeBy });
    }
    // Enforce category hygiene on auto tags so Design Studios / Showcases / Tools
    // don't leak "portfolio" or "personal" into search results.
    const catLower = String((save.website && save.website.category) || '').toLowerCase();
    const dropAuto = new Set();
    if (catLower && catLower !== 'portfolio' && catLower !== '3d & interactive' && catLower !== 'web reference') {
      dropAuto.add('portfolio');
      dropAuto.add('portfolios');
      dropAuto.add('personal');
    }
    if (catLower === 'portfolio') {
      dropAuto.add('studio');
      dropAuto.add('studios');
      dropAuto.add('agency');
    }
    if (dropAuto.size) {
      if (Array.isArray(save.website.tags)) {
        save.website.tags = save.website.tags.filter(tg => !dropAuto.has(String(tg || '').toLowerCase()));
      }
      if (Array.isArray(save.aiTags)) {
        save.aiTags = save.aiTags.filter(tg => !dropAuto.has(String(tg || '').toLowerCase()));
      }
    }
  }
  const isBadFontUrl = (u) => !u || /fontsinuse\.com\/search/i.test(u) || /\.(woff2?|ttf|otf|eot)(\?|$)/i.test(u);
  if (save.kind === 'type' || save.type) {
    const baseFace = Object.assign({}, save.type || { family: save.title });
    if (isBadFontUrl(baseFace.url)) delete baseFace.url;
    const freshProf = typefaceProfile(baseFace);
    const oldMeta = save.typeMeta && !isBadFontUrl(save.typeMeta.url) ? save.typeMeta : null;
    if (oldMeta && oldMeta.classification === 'Serif' && freshProf.classification !== 'Serif') {
      save.typeMeta = Object.assign({}, oldMeta, freshProf);
    } else if (oldMeta && (!oldMeta.sourceLabel || oldMeta.whereToFind === 'Fonts In Use')) {
      save.typeMeta = Object.assign({}, oldMeta, freshProf);
    } else {
      save.typeMeta = Object.assign({}, freshProf, oldMeta || {});
    }
    if (isBadFontUrl(save.typeMeta.url)) save.typeMeta.url = freshProf.url;
    if (save.kind === 'type' && save.typeMeta.family) save.title = save.typeMeta.family;
  }
  if (save.kind === 'colour' && save.colour) {
    save.complementary = save.complementary || complementaryHex(save.colour);
    save.colourMeta = classifyColourRich(save.colour, save.cssVar || '');
  }
  if (save.look && Array.isArray(save.look.faces)) {
    save.look.faces = save.look.faces.map(f => {
      const cleanF = Object.assign({}, f);
      if (isBadFontUrl(cleanF.url)) delete cleanF.url;
      const freshProf = typefaceProfile(cleanF);
      const oldProf = cleanF.profile && !isBadFontUrl(cleanF.profile.url) ? cleanF.profile : null;
      const profile = (oldProf && oldProf.classification === 'Serif' && freshProf.classification !== 'Serif')
        ? Object.assign({}, oldProf, freshProf)
        : Object.assign({}, freshProf, oldProf || {});
      return Object.assign(cleanF, { url: profile.url || '', profile });
    });
  }
  if ((save.kind === 'illustration' || save.kind === 'image') && (!save.aiTags || !save.aiTags.length)) {
    const ill = save.illustration || (save.look && save.look.illustration) || {};
    const styleTags = (save.look && save.look.style && save.look.style.tags) || [];
    const raw = [];
    if (ill.style) raw.push(ill.style);
    if (ill.medium) raw.push(ill.medium);
    styleTags.forEach(x => raw.push(x));
    save.aiTags = [...new Set(raw.filter(Boolean))].slice(0, 6);
  }
  save.userTags = normalizeUserTags(save.userTags);
  save.hiddenTags = normalizeUserTags(save.hiddenTags);
  save.collectionIds = normalizeCollectionIds(save.collectionIds);
  if (collectionMap) {
    save.collectionIds = save.collectionIds.filter(id => collectionMap.has(id));
  }
  const hiddenSet = new Set(save.hiddenTags);
  save.autoTags = autoTagsFor(save).filter(tg => !hiddenSet.has(tg.toLowerCase()));
  save.tags = tagsFor(save, collectionMap).filter(tg => !hiddenSet.has(tg.toLowerCase()));
  return save;
}

class Library {
  constructor() {
    this.root = path.join(dir(), 'library');
    fs.mkdirSync(this.root, { recursive: true });
    this.index = new JsonStore('library', { saves: [], boards: [] });
    if (!Array.isArray(this.index.data.boards)) this.index.data.boards = [];
    this.embeddings = new JsonStore('library-embeddings', { vectors: {}, provider: '' });
    if (!this.embeddings.data.vectors) this.embeddings.data.vectors = {};
    this.trash = new Map();
  }
  _collectionMap() {
    const map = new Map();
    for (const b of (this.index.data.boards || [])) {
      if (b && b.id && b.name) map.set(b.id, b.name);
    }
    return map;
  }
  all() { const cm = this._collectionMap(); return this.index.data.saves.map(s => enrichSave(s, cm)); }
  get(id) { const hit = this.index.data.saves.find(s => s.id === id); return hit ? enrichSave(hit, this._collectionMap()) : undefined; }
  file(id, name) { return path.join(this.root, id, name); }

  collections() {
    const boards = Array.isArray(this.index.data.boards) ? this.index.data.boards : [];
    const counts = new Map();
    for (const s of this.all()) {
      for (const cid of (s.collectionIds || [])) counts.set(cid, (counts.get(cid) || 0) + 1);
    }
    return boards.map(b => ({
      id: b.id,
      name: b.name,
      kind: b.kind || '',
      created: b.created || 0,
      count: counts.get(b.id) || 0
    }));
  }

  createCollection(name, kind = '') {
    const clean = String(name || '').trim().replace(/\s+/g, ' ').slice(0, 48);
    if (!clean) return null;
    if (!Array.isArray(this.index.data.boards)) this.index.data.boards = [];
    const existing = this.index.data.boards.find(b => b.name.toLowerCase() === clean.toLowerCase());
    if (existing) {
      if (!existing.kind && kind && KINDS[kind]) {
        existing.kind = kind;
        this.index.save();
      }
      return this.collections().find(c => c.id === existing.id);
    }
    const board = { id: uid('c'), name: clean, kind: KINDS[kind] ? kind : '', created: Date.now() };
    this.index.data.boards.unshift(board);
    this.index.save();
    return Object.assign({}, board, { count: 0 });
  }

  renameCollection(id, name) {
    const clean = String(name || '').trim().replace(/\s+/g, ' ').slice(0, 48);
    const board = (this.index.data.boards || []).find(b => b.id === id);
    if (!board || !clean) return null;
    board.name = clean;
    this.all();
    this.index.save();
    return this.collections().find(c => c.id === id);
  }

  deleteCollection(id) {
    const boards = this.index.data.boards || [];
    const next = boards.filter(b => b.id !== id);
    if (next.length === boards.length) return false;
    this.index.data.boards = next;
    for (const s of this.index.data.saves) {
      if (Array.isArray(s.collectionIds)) s.collectionIds = s.collectionIds.filter(cid => cid !== id);
    }
    this.all();
    this.index.save();
    return true;
  }

  toggleCollection(saveIds, collectionId, forceOn) {
    const cm = this._collectionMap();
    if (!cm.has(collectionId)) return null;
    const ids = Array.isArray(saveIds) ? saveIds : [saveIds];
    const items = ids.map(id => this.index.data.saves.find(s => s.id === id)).filter(Boolean);
    if (!items.length) return null;
    const allHave = items.every(s => Array.isArray(s.collectionIds) && s.collectionIds.includes(collectionId));
    const add = forceOn !== undefined ? !!forceOn : !allHave;
    for (const s of items) {
      const cur = normalizeCollectionIds(s.collectionIds);
      s.collectionIds = add
        ? [...new Set([...cur, collectionId])]
        : cur.filter(cid => cid !== collectionId);
      enrichSave(s, cm);
    }
    this.index.save();
    return { collections: this.collections(), added: add, saves: items };
  }

  findDuplicate(save) {
    if (!save) return null;
    const kind = save.kind === 'look' ? 'website' : save.kind;
    if (kind === 'area' || kind === 'page') return null;
    const saves = this.index.data.saves || [];
    if (kind === 'website') {
      const key = normalizeUrlKey(save.url);
      if (!key) return null;
      return saves.find(s => (s.kind === 'website' || s.kind === 'look') && normalizeUrlKey(s.url) === key) || null;
    }
    if (kind === 'type') {
      const fam = String((save.type && save.type.family) || save.title || '').trim().toLowerCase();
      if (!fam) return null;
      return saves.find(s => s.kind === 'type' && String((s.type && s.type.family) || (s.typeMeta && s.typeMeta.family) || s.title || '').trim().toLowerCase() === fam) || null;
    }
    if (kind === 'colour') {
      const hex = String(save.colour || '').trim().toUpperCase();
      if (!hex) return null;
      return saves.find(s => s.kind === 'colour' && String(s.colour || '').trim().toUpperCase() === hex) || null;
    }
    if (kind === 'image') {
      const src = String((save.image && save.image.src) || '').trim();
      if (!src) return null;
      return saves.find(s => s.kind === 'image' && s.image && String(s.image.src || '').trim() === src) || null;
    }
    if (kind === 'illustration') {
      const src = String((save.illustration && save.illustration.src) || '').trim();
      const svg = String((save.illustration && save.illustration.svgMarkup) || '').trim();
      if (!src && !svg) return null;
      return saves.find(s => s.kind === 'illustration' && s.illustration && (
        (src && String(s.illustration.src || '').trim() === src) ||
        (svg && String(s.illustration.svgMarkup || '').trim() === svg)
      )) || null;
    }
    if (kind === 'note' && save.noteId) {
      return saves.find(s => s.kind === 'note' && s.noteId === save.noteId) || null;
    }
    return null;
  }

  allTags() {
    const counts = new Map();
    for (const s of this.all()) {
      const combined = [...(s.userTags || []), ...(s.autoTags || [])];
      for (const raw of combined) {
        const tg = String(raw || '').trim().toLowerCase();
        if (!tg || tg.length < 2) continue;
        counts.set(tg, (counts.get(tg) || 0) + 1);
      }
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([tg]) => tg);
  }

  upsertNote({ noteId, title = '', html = '', text = '', spaceId = '', spaceName = '' } = {}) {
    if (!noteId) return null;
    const cm = this._collectionMap();
    const existing = this.index.data.saves.find(s =>
      s.kind === 'note' && (
        s.noteId === noteId ||
        s.id === noteId ||
        (s.url && s.url.includes('id=' + noteId))
      )
    );
    const cleanTitle = String(title || '').trim().slice(0, 60) || 'Untitled note';
    const cleanBody = String(text || html.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
    if (existing) {
      existing.noteId = existing.noteId || noteId;
      existing.title = cleanTitle;
      existing.noteBody = cleanBody;
      existing.noteHtml = html;
      existing.updatedAt = Date.now();
      enrichSave(existing, cm);
      this.index.save();
      return existing;
    }
    const rec = enrichSave({
      id: uid('s'),
      kind: 'note',
      noteId,
      url: 'aura://note/?id=' + noteId,
      host: 'aura://note',
      title: cleanTitle,
      noteBody: cleanBody,
      noteHtml: html,
      spaceId,
      spaceName,
      created: Date.now(),
      updatedAt: Date.now()
    }, cm);
    this.index.data.saves.unshift(rec);
    this.index.save();
    return rec;
  }

  bulkUpdate(ids, { addTags, collectionId, spaceId, spaceName } = {}) {
    const idSet = new Set(Array.isArray(ids) ? ids : []);
    if (!idSet.size) return 0;
    const cm = this._collectionMap();
    const normAdd = normalizeUserTags(addTags);
    let updated = 0;
    for (const s of this.index.data.saves) {
      if (!idSet.has(s.id)) continue;
      if (normAdd.length) {
        s.userTags = normalizeUserTags([...(s.userTags || []), ...normAdd]);
      }
      if (collectionId && cm.has(collectionId)) {
        const cur = normalizeCollectionIds(s.collectionIds);
        if (!cur.includes(collectionId)) s.collectionIds = [...cur, collectionId];
      }
      if (spaceId) {
        s.spaceId = spaceId;
        if (spaceName) s.spaceName = spaceName;
      }
      enrichSave(s, cm);
      updated++;
    }
    if (updated > 0) this.index.save();
    return updated;
  }

  add(save, image) {
    const id = uid('s');
    const folder = path.join(this.root, id);
    fs.mkdirSync(folder, { recursive: true });
    const cm = this._collectionMap();
    const rec = enrichSave(Object.assign({ id, created: Date.now() }, save), cm);
    if (rec.illustration && rec.illustration.svgMarkup) {
      try { fs.writeFileSync(path.join(folder, 'art.svg'), rec.illustration.svgMarkup, 'utf8'); } catch (_) {}
    }
    if (image && !image.isEmpty()) {
      fs.writeFileSync(path.join(folder, 'shot.png'), image.toPNG());
      const size = image.getSize();
      const w = Math.min(720, size.width);
      const thumb = image.resize({ width: w, quality: 'good' });
      fs.writeFileSync(path.join(folder, 'thumb.jpg'), thumb.toJPEG(82));
      rec.hasShot = true;
      rec.size = size;
    }
    rec.tags = tagsFor(rec, cm);
    this.index.data.saves.unshift(rec);
    this.index.save();
    return rec;
  }

  update(id, patch) {
    const s = this.index.data.saves.find(x => x.id === id);
    if (!s) return null;
    const cm = this._collectionMap();
    Object.assign(s, patch);
    enrichSave(s, cm);
    s.tags = tagsFor(s, cm);
    this.index.save();
    return s;
  }

  remove(id) {
    const saves = this.index.data.saves;
    const i = saves.findIndex(s => s.id === id);
    if (i < 0) return false;
    const [rec] = saves.splice(i, 1);
    this.index.save();
    const timer = setTimeout(() => {
      this.trash.delete(id);
      fs.rm(path.join(this.root, id), { recursive: true, force: true }, () => {});
    }, 6500);
    this.trash.set(id, { rec, index: i, timer });
    return true;
  }

  restore(id) {
    const entry = this.trash.get(id);
    if (!entry) return null;
    clearTimeout(entry.timer);
    this.trash.delete(id);
    const list = this.index.data.saves;
    const idx = Math.max(0, Math.min(list.length, entry.index));
    list.splice(idx, 0, entry.rec);
    this.index.save();
    return enrichSave(entry.rec);
  }

  // "Describe it, any words": tiered field scoring + category-intent precision + parsed intent metadata.
  searchWithMeta(q, kind, spaceId, collectionId) {
    let list = this.all();
    if (collectionId) list = list.filter(s => Array.isArray(s.collectionIds) && s.collectionIds.includes(collectionId));
    if (kind && kind !== 'all') list = list.filter(s => s.kind === kind);
    if (spaceId) list = list.filter(s => s.spaceId === spaceId);
    const rawQ = String(q || '').toLowerCase().trim();
    const NATURAL_STOP = new Set([
      'on', 'the', 'a', 'an', 'with', 'and', 'of', 'in', 'from', 'that', 'my', 'for', 'to', 'by', 'at', 'as', 'is', 'are', 'was', 'were',
      'be', 'been', 'being', 'it', 'its', 'this', 'these', 'those', 'or', 'but', 'if', 'about', 'into', 'over', 'after', 'under',
      'show', 'me', 'find', 'get', 'give', 'list', 'open', 'look', 'looking', 'search', 'want', 'need', 'can', 'could', 'please',
      'some', 'any', 'all', 'something', 'anything', 'stuff', 'things', 'thing', 'one', 'ones', 'where', 'which', 'what', 'who',
      'like', 'feel', 'feels', 'feeling', 'looks', 'looking', 'similar', 'kind', 'sort', 'style', 'styled', 'using', 'used', 'uses',
      'have', 'has', 'had', 'saved', 'save', 'bookmarked', 'bookmark', 'remember', 'recall', 'really', 'very', 'pretty', 'just',
      'made', 'built', 'featuring', 'features', 'feature', 'having', 'maybe', 'probably', 'also', 'there', 'here', 'their', 'them',
      'website', 'websites', 'site', 'sites', 'page', 'pages', 'web', 'accent', 'accents', 'tone', 'tones', 'vibe', 'vibes', 'mood'
    ]);
    const words = rawQ.split(/[^a-z0-9#]+/).filter(w => w && !NATURAL_STOP.has(w) && (w.length > 1 || w === 'x'));
    if (!words.length) return { items: list, intentChips: [], matchReasons: {} };

    const ALIASES = {
      white: ['white', 'light'],
      light: ['light', 'white'],
      black: ['black', 'dark', 'night'],
      dark: ['dark', 'black', 'night'],
      portfolio: ['portfolio', 'portfolios'],
      portfolios: ['portfolio', 'portfolios'],
      font: ['font', 'fonts', 'typeface', 'typefaces', 'typography', 'type'],
      fonts: ['font', 'fonts', 'typeface', 'typefaces', 'typography', 'type'],
      typeface: ['typeface', 'typefaces', 'font', 'fonts', 'typography', 'type'],
      type: ['type', 'typography', 'typeface', 'font'],
      animation: ['animation', 'animated', 'motion', 'kinetic'],
      animated: ['animated', 'animation', 'motion', 'kinetic'],
      motion: ['motion', 'animated', 'animation', 'kinetic'],
      '3d': ['3d', 'webgl', 'threejs', 'spline', 'shader'],
      webgl: ['webgl', '3d', 'shader', 'threejs'],
      interactive: ['interactive', 'interaction', 'webgl', 'canvas', 'motion', '3d'],
      interaction: ['interaction', 'interactive', 'webgl', 'canvas', 'motion'],
      minimal: ['minimal', 'minimalism', 'minimalist', 'clean'],
      minimalist: ['minimalist', 'minimal', 'minimalism'],
      clean: ['clean', 'minimal', 'minimalist', 'sleek'],
      site: ['site', 'website', 'websites'],
      sites: ['site', 'website', 'websites'],
      websites: ['website', 'websites'],
      color: ['color', 'colour', 'colors', 'colours', 'palette'],
      colour: ['colour', 'color', 'colors', 'colours', 'palette'],
      colors: ['color', 'colour', 'colors', 'colours', 'palette'],
      colours: ['colour', 'color', 'colors', 'colours', 'palette'],
      studio: ['studio', 'studios', 'agency'],
      studios: ['studio', 'studios', 'agency'],
      agency: ['agency', 'studio', 'studios'],
      illustration: ['illustration', 'illustrations', 'artwork', 'graphic'],
      illustrations: ['illustration', 'illustrations', 'artwork', 'graphic'],
      image: ['image', 'images', 'photo'],
      images: ['image', 'images', 'photo']
    };
    const CATEGORY_TERMS = new Set([
      'portfolio', 'portfolios', 'studio', 'studios', 'agency',
      'showcase', 'editorial', 'typography', 'devtools', 'ecommerce', 'webapp', 'saas'
    ]);
    const CATEGORY_LABELS = {
      portfolio: 'Portfolio',
      portfolios: 'Portfolio',
      studio: 'Design Studio',
      studios: 'Design Studio',
      agency: 'Design Studio',
      showcase: 'Design Showcase',
      editorial: 'Editorial',
      typography: 'Typography',
      devtools: 'Dev Tool',
      ecommerce: 'Commerce',
      webapp: 'Web App',
      saas: 'Product & SaaS'
    };
    const TONE_TERMS = new Set(['dark', 'light', 'black', 'white', 'night', 'warm', 'cool', 'pastel', 'muted', 'bright', 'vivid', 'deep']);
    const TYPE_TERMS = new Set(['serif', 'sans', 'mono', 'monospace', 'grotesk', 'grotesque', 'display', 'italic']);
    const isCategoryQuery = words.some(w => CATEGORY_TERMS.has(w));

    const intentChips = words.map(w => {
      if (w.startsWith('#')) return { token: w, type: 'color', label: `Color: ${w.toUpperCase()}` };
      if (CATEGORY_TERMS.has(w)) return { token: w, type: 'category', label: `Category: ${CATEGORY_LABELS[w] || w}` };
      if (TONE_TERMS.has(w)) return { token: w, type: 'tone', label: w.charAt(0).toUpperCase() + w.slice(1) };
      if (TYPE_TERMS.has(w)) return { token: w, type: 'type', label: `Type: ${w.charAt(0).toUpperCase() + w.slice(1)}` };
      return { token: w, type: 'tag', label: w };
    });

    const variantsFor = (w) => {
      const base = ALIASES[w] || [w];
      const out = [...base];
      if (w.length > 4 && w.endsWith('s') && !out.includes(w.slice(0, -1))) out.push(w.slice(0, -1));
      return out;
    };
    const withinOneEdit = (a, b) => {
      if (a === b) return true;
      if (Math.abs(a.length - b.length) > 1) return false;
      let i = 0, j = 0, edits = 0;
      while (i < a.length && j < b.length) {
        if (a[i] === b[j]) { i++; j++; continue; }
        edits++;
        if (edits > 1) return false;
        if (a.length > b.length) i++;
        else if (b.length > a.length) j++;
        else { i++; j++; }
      }
      return edits + (a.length - i) + (b.length - j) <= 1;
    };
    const toWordSet = (...parts) => {
      const set = new Set();
      for (const p of parts) {
        if (Array.isArray(p)) p.forEach(x => addWords(set, x));
        else addWords(set, p);
      }
      return set;
    };
    const hasWordIn = (set, v, allowFuzzy = false) => {
      if (set.has(v)) return 1;
      if (v.length >= 4 && [...set].some(t => t.startsWith(v))) return 0.8;
      if (allowFuzzy && v.length >= 5 && [...set].some(t => withinOneEdit(v, t))) return 0.7;
      return 0;
    };

    const cm = this._collectionMap();
    const scored = [];
    for (const s of list) {
      const look = s.look || {};
      const userTagList = (s.userTags || []).map(x => String(x || '').toLowerCase());
      const userWordSet = toWordSet(userTagList);
      const catRaw = String((s.website && s.website.category) || '').trim();
      const catText = catRaw.toLowerCase();
      const catWordSet = toWordSet(catText);
      const kindWordSet = toWordSet(s.kind, KINDS[s.kind] || '');
      const styleWordSet = toWordSet(
        s.aiTags || [],
        (s.website && s.website.styleName) || '',
        (look.style && look.style.name) || '',
        (look.style && look.style.tags) || [],
        (s.website && s.website.tags) || [],
        s.autoTags || []
      );
      const metaWordSet = toWordSet(
        s.title || '',
        s.host ? String(s.host).split('.') : [],
        (s.collectionIds || []).map(id => cm.get(id) || ''),
        s.spaceName || '',
        (s.website && s.website.madeBy) || ''
      );
      const attrWordSet = new Set(s.tags || []);
      const descText = [
        s.note || '',
        (s.website && s.website.aiSummary) || '',
        s.aiSummary || '',
        look.description || '',
        look.keywords || ''
      ].join(' ').toLowerCase();
      const weakText = look.signals
        ? [...(look.signals.navLabels || []), ...(look.signals.headings || []), look.signals.textSample || ''].join(' ').toLowerCase()
        : '';

      let totalScore = 0;
      let matchedAll = true;
      let strongCategoryHit = false;
      let bestReason = '';
      let bestReasonScore = -1;

      for (const w of words) {
        const variants = variantsFor(w);
        let wordScore = 0;
        let wordReason = '';
        let isStrongForThisWord = false;

        if (w.startsWith('#') && JSON.stringify(look || s.colour || '').toLowerCase().includes(w)) {
          wordScore = 6;
          wordReason = `Color · ${w.toUpperCase()}`;
          isStrongForThisWord = true;
        } else {
          for (const v of variants) {
            if (userTagList.includes(v) || hasWordIn(userWordSet, v, true)) {
              if (10 > wordScore) { wordScore = 10; wordReason = `Your tag · ${w}`; }
              isStrongForThisWord = true;
            }
            const catHit = hasWordIn(catWordSet, v, true);
            if (catHit) {
              const sc = 9 * catHit;
              if (sc > wordScore) { wordScore = sc; wordReason = `Category · ${catRaw || w}`; }
              isStrongForThisWord = true;
            }
            if (hasWordIn(kindWordSet, v, false)) {
              if (8 > wordScore) { wordScore = 8; wordReason = `Type · ${KINDS[s.kind] || s.kind}`; }
              isStrongForThisWord = true;
            }
            const stHit = hasWordIn(styleWordSet, v, true);
            if (stHit) {
              const sc = 6 * stHit;
              if (sc > wordScore) {
                wordScore = sc;
                wordReason = `Tag · ${w}`;
              }
              if (CATEGORY_TERMS.has(w)) isStrongForThisWord = true;
            }
            const metaHit = hasWordIn(metaWordSet, v, true);
            if (metaHit) {
              const sc = 4 * metaHit;
              if (sc > wordScore) { wordScore = sc; wordReason = `Title / host`; }
            }
            const attrHit = hasWordIn(attrWordSet, v, false);
            if (attrHit) {
              const sc = 3 * attrHit;
              if (sc > wordScore) { wordScore = sc; wordReason = `Attr · ${w}`; }
            }
            if (wordScore < 1.5 && descText) {
              const re = new RegExp('(?:^|[^a-z0-9])' + v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?:$|[^a-z0-9])');
              if (re.test(descText)) {
                wordScore = 1.5;
                wordReason = s.note && s.note.toLowerCase().includes(v) ? 'Note match' : 'Summary match';
              }
            }
            if (wordScore < 0.5 && weakText) {
              const re = new RegExp('(?:^|[^a-z0-9])' + v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?:$|[^a-z0-9])');
              if (re.test(weakText)) {
                wordScore = 0.5;
                wordReason = 'Page text';
              }
            }
          }
        }

        if (!wordScore) { matchedAll = false; continue; }
        if (CATEGORY_TERMS.has(w) && isStrongForThisWord) strongCategoryHit = true;
        if (wordScore > bestReasonScore) { bestReasonScore = wordScore; bestReason = wordReason; }
        totalScore += wordScore;
      }

      if (totalScore > 0 && (matchedAll || (words.length >= 3 && strongCategoryHit))) {
        if (words.length >= 2 && (catText.includes(rawQ) || String(s.title || '').toLowerCase().includes(rawQ))) {
          totalScore += 4;
        }
        // Boost saves that matched every meaningful word over partial natural-language hits
        if (matchedAll) totalScore += 6;
        scored.push({ score: totalScore, strongCategoryHit, reason: bestReason, item: s });
      }
    }

    // Strict category-intent lock: when searching e.g. "portfolio" and real Portfolio
    // matches exist, hide weak-mention-only sites (like Design Studios mentioning "portfolio").
    const finalList = (isCategoryQuery && scored.some(x => x.strongCategoryHit))
      ? scored.filter(x => x.strongCategoryHit)
      : scored;

    finalList.sort((a, b) => b.score - a.score || b.item.created - a.item.created);
    const matchReasons = {};
    for (const x of finalList) {
      if (x.reason) matchReasons[x.item.id] = x.reason;
    }
    return { items: finalList.map(x => x.item), intentChips, matchReasons };
  }

  search(q, kind, spaceId, collectionId) {
    return this.searchWithMeta(q, kind, spaceId, collectionId).items;
  }

  embeddingTextFor(s) {
    if (!s) return '';
    const look = s.look || {};
    const faces = (look.faces || []).slice(0, 3).map(f => `${f.family} (${(f.profile && f.profile.classification) || 'type'})`).join(', ');
    const cols = (look.colours || []).slice(0, 4).map(c => `${c.role || 'color'} ${describeColour(c.hex).slice(0, 2).join(' ')} ${c.hex}`).join(', ');
    return [
      s.kind ? `Kind: ${KINDS[s.kind] || s.kind}` : '',
      s.website && s.website.category ? `Category: ${s.website.category}` : '',
      s.website && s.website.styleName ? `Style: ${s.website.styleName}` : '',
      s.title ? `Title: ${s.title}` : '',
      s.host ? `Site: ${s.host}` : '',
      look.dark === true ? 'Mood: dark background' : look.dark === false ? 'Mood: light background' : '',
      faces ? `Typography: ${faces}` : '',
      cols ? `Palette: ${cols}` : '',
      Array.isArray(s.aiTags) && s.aiTags.length ? `Tags: ${s.aiTags.join(', ')}` : '',
      Array.isArray(s.userTags) && s.userTags.length ? `User tags: ${s.userTags.join(', ')}` : '',
      s.website && s.website.aiSummary ? `Summary: ${s.website.aiSummary}` : '',
      s.note ? `Note: ${s.note}` : '',
      s.noteBody ? `Note text: ${s.noteBody.slice(0, 600)}` : ''
    ].filter(Boolean).join('. ');
  }

  _textHash(text) {
    let h = 2166136261;
    for (let i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(36);
  }

  async ensureEmbeddings(aiConfig = {}, embedFn = embedText, { limit = 30 } = {}) {
    const key = String(aiConfig.apiKey || '').trim();
    const prov = String(aiConfig.provider || 'gemini').toLowerCase();
    if (!key || (prov !== 'gemini' && prov !== 'openai')) return 0;
    if (this.embeddings.data.provider && this.embeddings.data.provider !== prov) {
      this.embeddings.data.vectors = {};
    }
    this.embeddings.data.provider = prov;
    const vecs = this.embeddings.data.vectors;
    const saves = this.all();
    let added = 0;
    for (const s of saves) {
      if (added >= limit) break;
      const txt = this.embeddingTextFor(s);
      if (!txt) continue;
      const hash = this._textHash(txt);
      const cur = vecs[s.id];
      if (cur && cur.hash === hash && Array.isArray(cur.v) && cur.v.length) continue;
      const v = await embedFn({ provider: prov, apiKey: key, text: txt, taskType: 'RETRIEVAL_DOCUMENT' });
      if (Array.isArray(v) && v.length) {
        vecs[s.id] = { hash, v };
        added++;
      }
    }
    if (added > 0) this.embeddings.save();
    return added;
  }

  async semanticSearch(q, kind, spaceId, collectionId, aiConfig = {}, embedFn = embedText, { minScore = 0.42 } = {}) {
    const base = this.searchWithMeta(q, kind, spaceId, collectionId);
    const key = String(aiConfig.apiKey || '').trim();
    const prov = String(aiConfig.provider || 'gemini').toLowerCase();
    const rawQ = String(q || '').trim();
    if (!rawQ || !key || (prov !== 'gemini' && prov !== 'openai')) {
      return Object.assign({}, base, { semanticCount: 0 });
    }
    const qVec = await embedFn({ provider: prov, apiKey: key, text: rawQ, taskType: 'RETRIEVAL_QUERY' });
    if (!Array.isArray(qVec) || !qVec.length) {
      return Object.assign({}, base, { semanticCount: 0 });
    }

    // Respect strict category-intent lock: never pollute an exact category search
    // (like "portfolio") with semantically adjacent Design Studios.
    const CATEGORY_TERMS = /\b(portfolio|portfolios|studio|studios|agency|editorial|showcase|typography|devtools|ecommerce|webapp|saas)\b/i;
    if (CATEGORY_TERMS.test(rawQ) && base.items.length > 0) {
      return Object.assign({}, base, { semanticCount: 0 });
    }

    let pool = this.all();
    if (collectionId) pool = pool.filter(s => Array.isArray(s.collectionIds) && s.collectionIds.includes(collectionId));
    if (kind && kind !== 'all') pool = pool.filter(s => s.kind === kind);
    if (spaceId) pool = pool.filter(s => s.spaceId === spaceId);

    const existingIds = new Set(base.items.map(s => s.id));
    const vecs = this.embeddings.data.vectors || {};
    const semHits = [];
    for (const s of pool) {
      if (existingIds.has(s.id)) continue;
      const entry = vecs[s.id];
      if (!entry || !Array.isArray(entry.v)) continue;
      const sim = cosineSimilarity(qVec, entry.v);
      if (sim >= minScore) semHits.push({ sim, item: s });
    }
    semHits.sort((a, b) => b.sim - a.sim);
    const matchReasons = Object.assign({}, base.matchReasons);
    for (const h of semHits) {
      matchReasons[h.item.id] = `Semantic · ${Math.round(h.sim * 100)}%`;
    }
    return {
      items: [...base.items, ...semHits.map(h => h.item)],
      intentChips: base.intentChips,
      matchReasons,
      semanticCount: semHits.length
    };
  }

  counts(collectionId) {
    let list = this.all();
    if (collectionId) list = list.filter(s => Array.isArray(s.collectionIds) && s.collectionIds.includes(collectionId));
    const c = { all: list.length };
    for (const k of Object.keys(KINDS)) c[k] = 0;
    for (const s of list) c[s.kind] = (c[s.kind] || 0) + 1;
    return c;
  }

  flushTrash() {
    for (const [id, entry] of this.trash.entries()) {
      clearTimeout(entry.timer);
      try { fs.rmSync(path.join(this.root, id), { recursive: true, force: true }); } catch (_) {}
    }
    this.trash.clear();
  }
}

function lookToCss(look, name) {
  const lines = [`/* ${name || look.host || 'Saved look'}, saved in Aura */`, ':root {'];
  const used = {};
  (look.colours || []).forEach(c => {
    let k = '--' + c.role.toLowerCase().replace(/[^a-z]+/g, '-');
    used[k] = (used[k] || 0) + 1;
    if (used[k] > 1) k += '-' + used[k];
    lines.push(`  ${k}: ${c.hex};`);
  });
  (look.faces || []).forEach(f => {
    lines.push(`  --font-${f.role.toLowerCase()}: ${f.stack};`);
  });
  if (look.values) {
    if (look.values.radius && look.values.radius !== '0') lines.push(`  --radius: ${look.values.radius.split('/')[0].replace('px', '')}px;`);
    if (look.values.measure && look.values.measure !== 'Fluid') lines.push(`  --measure: ${look.values.measure};`);
  }
  lines.push('}');
  const vars = Object.entries(look.vars || {});
  if (vars.length) {
    lines.push('', '/* The page\'s own custom properties */', ':root {');
    vars.slice(0, 40).forEach(([k, v]) => lines.push(`  ${k}: ${v};`));
    lines.push('}');
  }
  return lines.join('\n');
}

module.exports = { Library, KINDS, lookToCss, describeColour };
