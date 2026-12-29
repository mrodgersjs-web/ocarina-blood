/* Crisp native-DPI SVG overlay UI for the WebGL2 Ocarina renderer.
 * Title, 2-tap File Select, HUD (hearts / rupees / magic / A-B-C buttons / context text),
 * stylized zone minimap silhouette, Pause subscreen, dialogue, Ocarina and Game Over.
 */

import { ZONE_DATA } from './zone-data.js';

const HEART_PATH = 'M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z';
const RUPEE_PATH = 'M12 2l6 8-6 12-6-12 6-8zm0 3.5L8.6 10l3.4 6.9 3.4-6.9L12 5.5z';
const TRIFORCE = '<svg viewBox="0 0 64 60" width="100%" height="100%"><defs><linearGradient id="tg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffe873"/><stop offset="1" stop-color="#c9922c"/></linearGradient></defs><polygon points="32,3 46,27 18,27" fill="url(#tg)"/><polygon points="17,30 32,57 2,57" fill="url(#tg)"/><polygon points="47,30 62,57 32,57" fill="url(#tg)"/><polygon points="32,14 39,26 25,26" fill="#141017" opacity="0.4"/></svg>';
const CONTEXT_LABELS = ['', 'ROLL', 'ATTACK', 'CHECK', 'SPEAK', 'OPEN', 'CLIMB', 'GRAB', 'DROP', 'THROW', 'SWIM', 'MOUNT', 'PUT AWAY'];

function zoneSilhouetteSvg(zoneId, tel) {
  const meta = ZONE_DATA.meta[zoneId] || ZONE_DATA.meta[0];
  const name = (ZONE_DATA.zoneNames[zoneId] || 'HYRULE').toUpperCase();
  const minX = meta.min_x_dm / 10, maxX = meta.max_x_dm / 10;
  const minZ = meta.min_z_dm / 10, maxZ = meta.max_z_dm / 10;
  const W = 100, H = 88;
  const spanX = Math.max(1, maxX - minX);
  const spanZ = Math.max(1, maxZ - minZ);
  const px = tel ? tel.link_x : 0;
  const pz = tel ? tel.link_z : 0;
  const nx = 6 + ((px - minX) / spanX) * (W - 12);
  const ny = 12 + ((pz - minZ) / spanZ) * (H - 12);
  const yaw = tel ? ((tel.link_yaw_u16 >>> 0) / 65536) * 360 : 0;
  const isDungeon = zoneId >= 21 && zoneId <= 32;
  const palette = {
    forest: ['#14351f', '#7fd08a'], town: ['#1d2a42', '#d6b04f'], desert: ['#3c2d18', '#f0c06a'],
    snow: ['#1a3350', '#b8e3ff'], lava: ['#2a1512', '#ff8a3a'], cave: ['#1d2030', '#b79ce8'],
  };
  let theme = 'forest';
  if (zoneId === 3 || zoneId === 4 || zoneId === 13 || zoneId === 16 || zoneId === 20) theme = 'forest';
  if (zoneId === 5 || zoneId === 6 || zoneId === 7 || zoneId === 8 || zoneId === 9) theme = 'town';
  if (zoneId === 17 || zoneId === 18 || zoneId === 19 || zoneId === 20) theme = 'desert';
  if (zoneId === 14 || zoneId === 15 || zoneId === 24) theme = 'snow';
  if (zoneId === 10 || zoneId === 12 || zoneId === 27 || zoneId === 32) theme = 'lava';
  if (isDungeon) theme = zoneId === 27 || zoneId === 32 ? 'lava' : zoneId === 24 ? 'snow' : (zoneId === 21 || zoneId === 26 ? 'forest' : 'cave');
  const bg = palette[theme][0], stroke = palette[theme][1];
  let shapes = '';
  // Header plaque with zone name
  shapes += `<rect x="1" y="1" width="98" height="11" rx="3" fill="#07111f" stroke="#cba64d" stroke-width="0.8"/>`;
  shapes += `<text x="50" y="8.2" text-anchor="middle" font-size="5.6" font-family="Helvetica,Arial,sans-serif" font-weight="700" letter-spacing="0.5" fill="#ffe6a6">${name}</text>`;
  if (isDungeon) {
    // room silhouette: central chamber + side wings + corridor
    shapes += `<rect x="2" y="12" width="96" height="86" rx="4" fill="#071322" stroke="#cba64d" stroke-width="1"/>`;
    shapes += `<path d="M28 22 H72 V42 H88 V60 H72 V78 H28 V60 H12 V42 H28 Z" fill="${bg}" stroke="${stroke}" stroke-width="1.8" stroke-linejoin="round"/>`;
    shapes += `<rect x="42" y="34" width="16" height="28" rx="2" fill="#0d2036" stroke="#8fb6e8" stroke-width="1"/>`;
    shapes += `<circle cx="50" cy="48" r="2.4" fill="${stroke}"/>`;
    // boss / map / compass / chest markers
    const cx = 50, cy = 68;
    shapes += `<g transform="translate(${cx} ${cy})"><circle r="5" fill="#3a1420" stroke="#e25656" stroke-width="1.2"/><path d="M-2.6 -1 L2.6 -1 M-1.2 -1 L-1.2 2.4 M1.2 -1 L1.2 2.4" stroke="#ffd8d8" stroke-width="1" fill="none"/></g>`;
    if (tel && tel.compass) shapes += `<g transform="translate(86 22)"><circle r="6" fill="#0c1c33" stroke="#ffd86a" stroke-width="1.2"/><path d="M0 -4.5 L1.6 0 L0 4.5 L-1.6 0 Z" fill="#ffd86a"/><text x="0" y="0.6" text-anchor="middle" font-size="3.2" fill="#12233a" font-weight="700">N</text></g>`;
    if (tel && tel.dungeon_map) shapes += `<g transform="translate(14 46)"><rect x="-5" y="-4" width="10" height="8" rx="1.5" fill="#4a2f1b" stroke="#ffd86a" stroke-width="1.1"/><path d="M-5 -1 H5" stroke="#ffd86a" stroke-width="1.1"/></g>`;
    if (tel && tel.boss_key) shapes += `<g transform="translate(14 70)"><path d="M0 -5 L4.4 0 L4.4 4 L0 5.6 L-4.4 4 L-4.4 0 Z" fill="#e8c552" stroke="#fff2b0" stroke-width="0.8"/><text x="0" y="2.4" text-anchor="middle" font-size="5" font-weight="800" fill="#4a2f10">K</text></g>`;
    shapes += `<circle cx="22" cy="22" r="2.6" fill="#f1c84b"/><circle cx="78" cy="22" r="2.6" fill="#f1c84b"/><circle cx="22" cy="78" r="2.6" fill="#f1c84b"/><circle cx="78" cy="78" r="2.6" fill="#f1c84b"/>`;
  } else {
    shapes += `<rect x="2" y="12" width="96" height="86" rx="5" fill="#071322" stroke="#cba64d" stroke-width="1"/>`;
    // organic zone silhouette outline (deterministic per zone)
    const cx = 50, cy = 55;
    const rx = Math.min(44, 18 + (maxX - minX) / 5.5);
    const ry = Math.min(40, 16 + (maxZ - minZ) / 5.5);
    const pts = [];
    for (let i = 0; i < 28; i++) {
      const a = (i / 28) * Math.PI * 2;
      const bump = 1 + 0.10 * Math.sin(a * 3 + zoneId) + 0.06 * Math.sin(a * 5 + zoneId * 2.3);
      pts.push(`${(cx + Math.cos(a) * rx * bump).toFixed(1)},${(cy + Math.sin(a) * ry * bump).toFixed(1)}`);
    }
    shapes += `<polygon points="${pts.join(' ')}" fill="${bg}" stroke="${stroke}" stroke-width="1.9" stroke-linejoin="round"/>`;
    // water bodies inside silhouette
    const waters = (ZONE_DATA.waters || []).filter((w) => w.zone_id === zoneId);
    for (const w of waters.slice(0, 4)) {
      const x = 6 + ((w.min_x_dm / 10 - minX) / spanX) * (W - 12);
      const y = 12 + ((w.min_z_dm / 10 - minZ) / spanZ) * (H - 12);
      const ww = Math.max(3, ((w.max_x_dm - w.min_x_dm) / 10 / spanX) * (W - 12));
      const hh = Math.max(3, ((w.max_z_dm - w.min_z_dm) / 10 / spanZ) * (H - 12));
      const wcol = w.kind === 'VOL_LAVA' ? '#e6521f' : (zoneId === 14 || zoneId === 15 || zoneId === 24 ? '#7fd9ff' : '#2f7fd4');
      shapes += `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${ww.toFixed(1)}" height="${hh.toFixed(1)}" rx="3" fill="${wcol}" opacity="0.82"/>`;
    }
    // roads (slab paths) as subtle bright ribbons
    const slabs = (ZONE_DATA.slabs || []).filter((s) => s.zone_id === zoneId && s.pat === 'PAT_SAND');
    for (const sl of slabs.slice(0, 5)) {
      const x = 6 + ((sl.min_x_dm / 10 - minX) / spanX) * (W - 12);
      const y = 12 + ((sl.min_z_dm / 10 - minZ) / spanZ) * (H - 12);
      const w = Math.max(2, ((sl.max_x_dm - sl.min_x_dm) / 10 / spanX) * (W - 12));
      const h = Math.max(2, ((sl.max_z_dm - sl.min_z_dm) / 10 / spanZ) * (H - 12));
      shapes += `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" rx="1.2" fill="#d7a75c" opacity="0.62"/>`;
    }
    // landmark icons (trees/houses/arches) placed from a small per-zone curated list
    const landmarkMaps = {
      0: [[18, 38, 'tree'], [82, 30, 'house'], [22, 62, 'house'], [74, 80, 'tree'], [64, 16, 'tree'], [50, 78, 'exit']],
      3: [[50, 18, 'castle'], [50, 78, 'house'], [22, 30, 'tree'], [80, 28, 'mountain'], [78, 76, 'exit'], [18, 72, 'lake']],
      5: [[50, 50, 'fountain'], [24, 30, 'house'], [76, 32, 'house'], [26, 72, 'stall'], [74, 70, 'stall'], [50, 18, 'castle']],
      6: [[50, 50, 'altar'], [30, 34, 'column'], [70, 34, 'column'], [50, 80, 'exit']],
      8: [[74, 26, 'windmill'], [26, 58, 'house'], [64, 64, 'house'], [50, 42, 'well'], [50, 84, 'exit']],
      10: [[50, 88, 'exit'], [78, 24, 'mountain'], [22, 46, 'cave'], [50, 40, 'torch']],
      14: [[50, 18, 'waterfall'], [50, 56, 'pool'], [24, 72, 'column'], [76, 72, 'column'], [50, 84, 'exit']],
      16: [[50, 50, 'lake'], [50, 86, 'exit'], [78, 28, 'house'], [22, 78, 'tree']],
    };
    const lm = landmarkMaps[zoneId] || [[50, 84, 'exit'], [28, 34, 'tree'], [72, 34, 'tree']];
    for (const [lx, ly, kind] of lm) {
      shapes += landmarkIcon(lx, ly, kind);
    }
    // exit markers from portal table (cap 6)
    const portals = (ZONE_DATA.portals || []).filter((p) => p.zone_id === zoneId).slice(0, 6);
    for (const pt of portals) {
      const ex = 6 + (((pt.min_x_dm + pt.max_x_dm) / 20 - minX) / spanX) * (W - 12);
      const ey = 12 + (((pt.min_z_dm + pt.max_z_dm) / 20 - minZ) / spanZ) * (H - 12);
      shapes += `<g transform="translate(${ex.toFixed(1)} ${ey.toFixed(1)})"><circle r="3.1" fill="#f1c84b" stroke="#5a3b10" stroke-width="0.8"/><path d="M-1.4 0 H1.4 M0.4 -1.3 L1.5 0 L0.4 1.3" stroke="#3b2500" stroke-width="0.9" fill="none" stroke-linecap="round"/></g>`;
    }
    // structures hints (first 8) as tiny colored dots
    const structs = (ZONE_DATA.structs || []).filter((s) => s.zone_id === zoneId).slice(0, 8);
    for (const st of structs) {
      const sx = 6 + ((st.cx_dm / 10 - minX) / spanX) * (W - 12);
      const sy = 12 + ((st.cz_dm / 10 - minZ) / spanZ) * (H - 12);
      const col2 = st.pat === 'PAT_WOOD' ? '#c9955a' : st.pat === 'PAT_GRASS' ? '#4eae52' : '#c7d0d8';
      shapes += `<rect x="${(sx - 1.3).toFixed(1)}" y="${(sy - 1.3).toFixed(1)}" width="2.6" height="2.6" rx="0.5" fill="${col2}" opacity="0.85"/>`;
    }
  }
  // player arrow with glow + heading cone
  const arrow = `<g transform="translate(${nx.toFixed(1)} ${ny.toFixed(1)}) rotate(${yaw.toFixed(1)})" filter="url(#glowMap)"><circle r="2.2" fill="#49e6ff" opacity="0.22"/><polygon points="0,-6.6 4.8,4.8 0,2.2 -4.8,4.8" fill="#49e6ff" stroke="#eaffff" stroke-width="1.1"/></g>`;
  return `<svg viewBox="0 0 100 100" class="gl-minimap-svg"><defs><filter id="glowMap" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="1.1" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>${shapes}${arrow}</svg>`;
}

function landmarkIcon(x, y, kind) {
  const t = `transform="translate(${x} ${y})"`;
  switch (kind) {
    case 'tree': return `<g ${t}><circle r="3.6" fill="#2c7a38" stroke="#9be29b" stroke-width="0.9"/><rect x="-0.8" y="2.2" width="1.6" height="3.4" fill="#6b4524"/></g>`;
    case 'house': return `<g ${t}><path d="M-4 0 L0 -4.6 L4 0 V4 H-4 Z" fill="#b8874f" stroke="#ffe0a8" stroke-width="0.9"/><rect x="-1" y="1.4" width="2" height="2.4" fill="#2a1c10"/></g>`;
    case 'castle': return `<g ${t}><path d="M-5 4 V-3 H-3 V-5 H-1 V-3 H1 V-5 H3 V-3 H5 V4 Z" fill="#c9d6e8" stroke="#fff5d0" stroke-width="0.9"/><rect x="-1.2" y="-1" width="2.4" height="5" fill="#3b4a6a"/></g>`;
    case 'mountain': return `<g ${t}><polygon points="-6,4 0,-6 6,4" fill="#6e5a54" stroke="#f0d0c0" stroke-width="0.9"/><polygon points="-2,-1 0,-6 2,-1" fill="#c9e0f2"/></g>`;
    case 'lake': return `<g ${t}><ellipse rx="6" ry="3.6" fill="#2f7fd4" stroke="#9fd8ff" stroke-width="0.9"/></g>`;
    case 'fountain': return `<g ${t}><ellipse rx="4.5" ry="4.5" fill="#2f7fd4" stroke="#ffe0a8" stroke-width="1"/><circle r="1.4" fill="#9fe7ff"/></g>`;
    case 'stall': return `<g ${t}><rect x="-4" y="-3" width="8" height="6" rx="1" fill="#c85a3e" stroke="#ffd0a8" stroke-width="0.9"/><path d="M-4 0 H4" stroke="#ffe0a8" stroke-width="0.8"/></g>`;
    case 'altar': return `<g ${t}><rect x="-4" y="-2" width="8" height="4" rx="1" fill="#e8e2d2" stroke="#ffd86a" stroke-width="1"/><circle r="1.6" fill="#79d0ff"/></g>`;
    case 'column': return `<g ${t}><rect x="-1.4" y="-5" width="2.8" height="10" fill="#dcd5c4" stroke="#ffe6a6" stroke-width="0.8"/></g>`;
    case 'windmill': return `<g ${t}><circle r="2.2" fill="#c9c0aa"/><path d="M0 0 L-5 -2 M0 0 L5 2 M0 0 L2 -5 M0 0 L-2 5" stroke="#ffd86a" stroke-width="1.2"/></g>`;
    case 'well': return `<g ${t}><circle r="3" fill="#5b6a78" stroke="#c7d0d8" stroke-width="1"/><circle r="1.4" fill="#2f7fd4"/></g>`;
    case 'cave': return `<g ${t}><path d="M-4 3 V0 A4 4 0 0 1 4 0 V3 Z" fill="#1a1418" stroke="#a08a78" stroke-width="1"/><circle r="1" cx="0" cy="1.5" fill="#ff9a3c"/></g>`;
    case 'torch': return `<g ${t}><rect x="-0.8" y="-1" width="1.6" height="5" fill="#6b4524"/><circle cy="-2.4" r="1.8" fill="#ff9a3c"/></g>`;
    case 'waterfall': return `<g ${t}><rect x="-4" y="-5" width="8" height="5" fill="#24506b"/><rect x="-4" y="0" width="8" height="5" fill="#7fd9ff"/><path d="M0 -5 V5" stroke="#c7f6ff" stroke-width="1.2"/></g>`;
    case 'pool': return `<g ${t}><ellipse rx="7" ry="3.4" fill="#2f7fd4" stroke="#b8e9ff" stroke-width="0.9"/></g>`;
    case 'exit': return `<g ${t}><path d="M-4 0 H4 M1 -2.2 L4 0 L1 2.2" stroke="#ffe0a8" stroke-width="1.4" fill="none" stroke-linecap="round"/></g>`;
    default: return '';
  }
}

export class GlOverlayUi {
  constructor(container, canvas2d) {
    this.container = container;
    this.root = document.createElement('div');
    this.root.id = 'gl-ui';
    this.root.style.cssText = 'position:absolute;pointer-events:none;z-index:3;overflow:hidden;border-radius:4px;';
    container.appendChild(this.root);
    this.mode = -1;
    this.lastZone = -1;
    this.lastMinimapKey = '';
    this.lastHeartKey = '';
    this.fallback = false;
    const style = document.createElement('style');
    style.textContent = GL_UI_CSS;
    document.head.appendChild(style);
    this.root.innerHTML = TEMPLATE;
    const q = (sel) => this.root.querySelector(sel);
    this.el = {
      title: q('.gl-title'), filesel: q('.gl-filesel'), hud: q('.gl-hud'), pause: q('.gl-pause'),
      dialogue: q('.gl-dialogue'), gameover: q('.gl-gameover'), victory: q('.gl-victory'),
      hearts: q('#gl-hearts'), rupees: q('#gl-rupees'), keys: q('#gl-keys'), magic: q('#gl-magic'),
      magicFill: q('#gl-magic-fill'), context: q('#gl-context'), minimap: q('#gl-minimap'),
      zoneName: q('#gl-zone-name'), zbar: q('#gl-zbar'), ocarina: q('#gl-ocarina-staff'),
    };
  }

  setFallback() {
    this.fallback = true;
    this.root.style.display = 'none';
  }

  layout(left, top, width, height) {
    if (this.fallback) return;
    this.root.style.left = left + 'px';
    this.root.style.top = top + 'px';
    this.root.style.width = width + 'px';
    this.root.style.height = height + 'px';
    this.root.style.setProperty('--u', (height / 240) + 'px');
  }

  _showOnly(name) {
    const layers = ['title', 'filesel', 'hud', 'pause', 'dialogue', 'gameover', 'victory'];
    for (const l of layers) {
      const el = this.el[l];
      if (!el) continue;
      const on = l === name || ((l === 'dialogue' || l === 'gameover' || l === 'victory') && name === l);
      el.dataset.on = on ? '1' : '0';
    }
    if (name === 'hud') this.el.hud.dataset.on = '1';
  }

  sync(tel) {
    if (this.fallback) return;
    const mode = tel ? tel.mode | 0 : 0;
    if (mode !== this.mode) {
      this.mode = mode;
      if (mode === 0) this._showOnly('title');
      else if (mode === 1) this._showOnly('filesel');
      else if (mode === 3) this._showOnly('pause');
      else if (mode === 6) this._showOnly('gameover');
      else if (mode === 7) this._showOnly('victory');
      else if (mode === 4) this._showOnly('dialogue');
      else this._showOnly('hud');
      if (mode === 4) this.el.hud.dataset.on = '1';
    }
    if (!tel) return;
    if (mode >= 2 && mode <= 5) this._syncHud(tel);
    const oca = this.el.ocarina;
    if (oca) oca.dataset.on = (mode === 5 || tel.ocarina_active) ? '1' : '0';
    const zbar = this.el.zbar;
    if (zbar) zbar.dataset.on = (tel.z_target_active > 0) ? '1' : '0';
  }

  _syncHud(tel) {
    const hpQ = tel.hp_quarters >>> 0;
    const maxQ = Math.max(4, tel.max_hp_quarters >>> 0);
    const hearts = Math.min(18, Math.ceil(maxQ / 4));
    const key = hpQ + ':' + maxQ;
    if (this.lastHeartKey !== key) {
      this.lastHeartKey = key;
      let html = '';
      for (let i = 0; i < hearts; i++) {
        const frac = Math.max(0, Math.min(1, (hpQ - i * 4) / 4));
        const fill = frac > 0 ? 'url(#hg' + i + ')' : '#20304a';
        html += `<svg viewBox="0 0 24 24" class="gl-heart ${frac <= 0 ? 'empty' : ''}"><defs><linearGradient id="hg${i}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ff7a86"/><stop offset="1" stop-color="#c81f36"/></linearGradient></defs><path d="${HEART_PATH}" fill="${fill}" stroke="#ffe1e6" stroke-width="1.1"/></svg>`;
      }
      this.el.hearts.innerHTML = html;
    }
    this.el.rupees.textContent = String(tel.rupees >>> 0);
    const keys = tel.keys >>> 0;
    this.el.keys.innerHTML = keys > 0 ? '<span class="gl-key-ico">◆</span><span>' + keys + '</span>' : '';
    const hasMagic = (tel.magic_tier > 0) || (tel.magic > 0);
    this.el.magic.style.display = hasMagic ? '' : 'none';
    if (hasMagic) {
      const maxM = tel.magic_tier >= 2 ? 96 : 48;
      this.el.magicFill.style.width = Math.max(0, Math.min(100, (tel.magic / maxM) * 100)) + '%';
    }
    const ctx = CONTEXT_LABELS[tel.a_context_action | 0] || '';
    if (this.el.context.textContent !== (ctx || 'ATTACK')) this.el.context.textContent = ctx || 'ATTACK';
    const zone = tel.zone_id | 0;
    if (this.lastZone !== zone) {
      this.lastZone = zone;
      this.el.zoneName.textContent = (ZONE_DATA.zoneNames[zone] || 'Hyrule').toUpperCase();
      this.lastMinimapKey = '';
    }
  }

  syncMinimap(tel) {
    if (this.fallback || !tel) return;
    const zone = tel.zone_id | 0;
    if (this.mode >= 2 && this.mode <= 5) {
      const key = zone + ':' + Math.round(tel.link_x * 2) + ':' + Math.round(tel.link_z * 2) + ':' + Math.round((tel.link_yaw_u16 >>> 0) / 512) + ':' + (tel.compass ? 1 : 0) + ':' + (tel.dungeon_map ? 1 : 0) + ':' + (tel.boss_key ? 1 : 0);
      if (key !== this.lastMinimapKey) {
        this.lastMinimapKey = key;
        this.el.minimap.innerHTML = zoneSilhouetteSvg(zone, tel);
      }
    }
  }
}

const TEMPLATE = `
<div class="gl-layer gl-title" data-on="1">
  <div class="gl-title-crest">${TRIFORCE}</div>
  <div class="gl-title-kicker">THE LEGEND OF ZELDA</div>
  <div class="gl-title-main">OCARINA <span>TIME</span></div>
  <div class="gl-title-sub">BLOOD EDITION</div>
  <div class="gl-crest-emblem"><svg viewBox="0 0 200 66" class="gl-emblem-svg">
    <defs><linearGradient id="gsw" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff4c4"/><stop offset="0.5" stop-color="#d8ab4c"/><stop offset="1" stop-color="#6e4a14"/></linearGradient>
    <linearGradient id="gsh" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3f78e4"/><stop offset="1" stop-color="#12346e"/></linearGradient></defs>
    <g transform="translate(100 33)">
      <path d="M-52 -21 L52 21 M52 -21 L-52 21" stroke="url(#gsw)" stroke-width="4.8" stroke-linecap="round"/>
      <path d="M-56 -23 L-46 -18 M56 23 L46 18 M56 -23 L46 -18 M-56 23 L-46 18" stroke="#ffe27e" stroke-width="2.2"/>
      <path d="M0 -30 L3 -14 L10 -14 L3 -7 L5 2 L0 -2 L-5 2 L-3 -7 L-10 -14 L-3 -14 Z" fill="url(#gsw)" stroke="#4a2f10" stroke-width="1.4"/>
      <path d="M-28 2 C-28 -11 -19 -17 -13 -17 L13 -17 C19 -17 28 -11 28 2 C28 15 13 23 0 28 C-13 23 -28 15 -28 2 Z" fill="url(#gsh)" stroke="url(#gsw)" stroke-width="2.6"/>
      <polygon points="0,-9 7,-2 0,13 -7,-2" fill="#eccb58"/>
      <circle cx="0" cy="0" r="2.6" fill="#d33c3c"/>
    </g></svg></div>
  <div class="gl-title-rule"></div>
  <div class="gl-title-foot">CLEAN-ROOM WEBGL2 · BLOOD WASM</div>
  <div class="gl-press-start">PRESS START</div>
</div>

<div class="gl-layer gl-filesel">
  <div class="gl-fs-panel">
    <div class="gl-fs-head">SELECT A FILE</div>
    <div class="gl-fs-cards">
      <div class="gl-fs-card is-active">
        <div class="gl-fs-num">FILE 1</div>
        <div class="gl-fs-name">LINK</div>
        <div class="gl-fs-hearts"><span class="gl-fs-h"></span><span class="gl-fs-h"></span><span class="gl-fs-h"></span></div>
        <div class="gl-fs-tag">NEW QUEST</div>
        <div class="gl-fs-go">A · START QUEST</div>
      </div>
      <div class="gl-fs-card"><div class="gl-fs-num">FILE 2</div><div class="gl-fs-empty">EMPTY</div></div>
      <div class="gl-fs-card"><div class="gl-fs-num">FILE 3</div><div class="gl-fs-empty">EMPTY</div></div>
    </div>
    <div class="gl-fs-keys"><b>START</b> title→file <span>·</span> <b>A</b> play now <span>·</span> <b>B</b> back</div>
    <div class="gl-fs-note">2-tap start · safe default name LINK</div>
  </div>
</div>

<div class="gl-layer gl-hud">
  <div class="gl-hud-top">
    <div class="gl-hearts" id="gl-hearts"></div>
    <div class="gl-status">
      <div class="gl-rupee"><svg viewBox="0 0 24 24" class="gl-ico"><path d="${RUPEE_PATH}" fill="#28c95e" stroke="#b6ffd0" stroke-width="1.2"/></svg><span id="gl-rupees">0</span></div>
      <div class="gl-keys" id="gl-keys"></div>
      <div class="gl-magic" id="gl-magic"><div class="gl-magic-bar"><i id="gl-magic-fill"></i></div></div>
    </div>
  </div>
  <div class="gl-hud-buttons">
    <div class="gl-btn-wrap c"><div class="gl-cbtn">C</div><div class="gl-bitem">OCARINA</div></div>
    <div class="gl-btn-wrap b"><div class="gl-btn bbtn">B</div><div class="gl-bitem">SWORD</div></div>
    <div class="gl-btn-wrap a"><div class="gl-btn abtn">A</div><div class="gl-context" id="gl-context">ATTACK</div></div>
  </div>
  <div class="gl-minimap" id="gl-minimap"></div>
  <div class="gl-zone-name" id="gl-zone-name">KOKIRI FOREST</div>
  <div class="gl-zbar" id="gl-zbar"><i></i><i></i></div>
  <div class="gl-ocarina-staff" id="gl-ocarina-staff"><div class="gl-staff-title">OCARINA</div><div class="gl-staff-notes">D4 · F4 · A4 · B4 · D5</div></div>
</div>

<div class="gl-layer gl-pause">
  <div class="gl-pause-wrap">
    <div class="gl-pause-title">PAUSE</div>
    <div class="gl-pause-tabs">
      <div class="gl-ptab active"><span>ITEMS</span></div>
      <div class="gl-ptab"><span>EQUIP</span></div>
      <div class="gl-ptab"><span>QUEST</span></div>
      <div class="gl-ptab"><span>MAP</span></div>
    </div>
    <div class="gl-pause-grid">
      <div class="gl-icell"><div class="gl-ico-bow"></div><label>BOW</label></div>
      <div class="gl-icell"><div class="gl-ico-hook"></div><label>HOOKSHOT</label></div>
      <div class="gl-icell"><div class="gl-ico-bomb"></div><label>BOMBS</label></div>
      <div class="gl-icell"><div class="gl-ico-oca"></div><label>OCARINA</label></div>
      <div class="gl-icell"><div class="gl-ico-sword"></div><label>MASTER SWORD</label></div>
      <div class="gl-icell"><div class="gl-ico-shield"></div><label>HYLIAN SHIELD</label></div>
      <div class="gl-icell"><div class="gl-ico-tunic"></div><label>KOKIRI TUNIC</label></div>
      <div class="gl-icell"><div class="gl-ico-stone"></div><label>SPIRITUAL STONES</label></div>
    </div>
    <div class="gl-pause-foot">START · CLOSE  ·  A / B · SELECT</div>
  </div>
</div>

<div class="gl-layer gl-dialogue"><div class="gl-dlg-box"><div class="gl-dlg-name">NAVI</div><div class="gl-dlg-text">Hey! Listen!</div><div class="gl-dlg-adv">▼</div></div></div>
<div class="gl-layer gl-gameover"><div class="gl-go-title">GAME OVER</div><div class="gl-go-sub">PRESS A TO CONTINUE</div></div>
<div class="gl-layer gl-victory"><div class="gl-vic-title">HYRULE IS SAVED</div><div class="gl-vic-sub">THE END</div></div>
`;

const GL_UI_CSS = `
#gl-ui { font-family: 'Iowan Old Style', 'Palatino Linotype', Georgia, serif; color: #fff; }
#gl-ui .gl-layer { position: absolute; inset: 0; display: none; }
#gl-ui .gl-layer[data-on="1"] { display: block; }
#gl-ui .gl-title { background: radial-gradient(ellipse at 50% 78%, rgba(255,170,80,0.18), rgba(8,10,26,0.62) 62%, rgba(4,6,18,0.88)); }
#gl-ui .gl-title-crest { position:absolute; left:50%; top:6%; width:calc(var(--u)*14); height:calc(var(--u)*14); transform:translateX(-50%); filter:drop-shadow(0 0 calc(var(--u)*2) rgba(255,205,80,0.75)); }
#gl-ui .gl-title-kicker { position:absolute; left:0; right:0; top:25%; text-align:center; font-size:calc(var(--u)*4.1); letter-spacing:calc(var(--u)*0.75); color:#f6e3b0; text-shadow:0 1px 2px #000; }
#gl-ui .gl-title-main { position:absolute; left:0; right:0; top:31%; text-align:center; font-size:calc(var(--u)*9.2); font-weight:700; letter-spacing:calc(var(--u)*0.35); color:#fff7df; text-shadow:0 calc(var(--u)*0.5) calc(var(--u)*2) rgba(60,30,0,0.9), 0 0 calc(var(--u)*3) rgba(255,190,80,0.45); }
#gl-ui .gl-title-main span { display:block; font-size:calc(var(--u)*5.2); letter-spacing:calc(var(--u)*1.1); color:#ffd77a; margin-top:calc(var(--u)*-0.4); }
#gl-ui .gl-title-sub { position:absolute; left:0; right:0; top:52%; text-align:center; font-size:calc(var(--u)*2.9); letter-spacing:calc(var(--u)*1.2); color:#9fd6ff; }
#gl-ui .gl-crest-emblem { position:absolute; left:50%; top:59%; width:calc(var(--u)*40); height:calc(var(--u)*13.2); transform:translateX(-50%); filter:drop-shadow(0 0 calc(var(--u)*1.6) rgba(255,205,90,0.6)); }
#gl-ui .gl-emblem-svg { width:100%; height:100%; display:block; }
#gl-ui .gl-title-rule { display:none; height:1px; background:linear-gradient(90deg,transparent,#e8c05e,transparent); }
#gl-ui .gl-title-foot { position:absolute; left:0; right:0; top:72.5%; text-align:center; font-size:calc(var(--u)*1.75); letter-spacing:calc(var(--u)*0.4); color:#c9b68a; }
#gl-ui .gl-press-start { position:absolute; left:0; right:0; top:79%; text-align:center; font-size:calc(var(--u)*4.1); letter-spacing:calc(var(--u)*0.55); color:#fff; text-shadow:0 0 calc(var(--u)*2.5) rgba(255,215,100,0.9); animation:gl-pulse 1.6s ease-in-out infinite; }
@keyframes gl-pulse { 0%,100% { opacity:0.98; } 50% { opacity:0.45; } }
#gl-ui .gl-filesel { background: rgba(6,10,22,0.34); }
#gl-ui .gl-fs-panel { position:absolute; left:50%; top:14%; width:calc(var(--u)*148); transform:translateX(-50%); padding:calc(var(--u)*5) calc(var(--u)*5) calc(var(--u)*4); border-radius:calc(var(--u)*2.4); background:linear-gradient(180deg, rgba(18,37,78,0.93), rgba(10,22,52,0.95)); border:calc(var(--u)*0.55) solid #d6b04f; box-shadow:0 0 calc(var(--u)*6) rgba(0,0,0,0.65), inset 0 0 calc(var(--u)*3) rgba(255,215,110,0.14); }
#gl-ui .gl-fs-head { text-align:center; font-size:calc(var(--u)*4.2); letter-spacing:calc(var(--u)*0.6); color:#ffe39a; margin-bottom:calc(var(--u)*3); text-shadow:0 1px 2px #000; }
#gl-ui .gl-fs-cards { display:flex; gap:calc(var(--u)*2.6); justify-content:center; }
#gl-ui .gl-fs-card { flex:1; min-height:calc(var(--u)*42); border-radius:calc(var(--u)*1.6); background:linear-gradient(180deg, rgba(31,59,120,0.7), rgba(16,34,76,0.85)); border:calc(var(--u)*0.35) solid rgba(150,190,255,0.45); padding:calc(var(--u)*2.4); text-align:center; }
#gl-ui .gl-fs-card.is-active { border-color:#ffd86a; background:linear-gradient(180deg, rgba(52,92,176,0.88), rgba(22,48,108,0.92)); box-shadow:0 0 calc(var(--u)*4) rgba(255,215,90,0.45); }
#gl-ui .gl-fs-num { font-size:calc(var(--u)*2.3); letter-spacing:calc(var(--u)*0.4); color:#9fcaf5; }
#gl-ui .gl-fs-name { font-size:calc(var(--u)*5.2); font-weight:700; color:#fff; margin:calc(var(--u)*1.2) 0; }
#gl-ui .gl-fs-hearts { display:flex; justify-content:center; gap:calc(var(--u)*0.8); }
#gl-ui .gl-fs-h { width:calc(var(--u)*3.2); height:calc(var(--u)*3.2); background:#e9364a; clip-path:polygon(50% 100%,0 45%,10% 12%,35% 12%,50% 28%,65% 12%,90% 12%,100% 45%); }
#gl-ui .gl-fs-tag { margin-top:calc(var(--u)*1.2); font-size:calc(var(--u)*1.9); letter-spacing:calc(var(--u)*0.35); color:#ffd77a; }
#gl-ui .gl-fs-go { margin-top:calc(var(--u)*1); font-size:calc(var(--u)*1.7); color:#bfe9ff; }
#gl-ui .gl-fs-empty { margin-top:calc(var(--u)*16); font-size:calc(var(--u)*2.4); color:#8ba4c7; letter-spacing:calc(var(--u)*0.5); }
#gl-ui .gl-fs-keys { margin-top:calc(var(--u)*3); text-align:center; font-size:calc(var(--u)*1.9); color:#dce9ff; }
#gl-ui .gl-fs-keys b { color:#ffd86a; }
#gl-ui .gl-fs-keys span { opacity:0.5; }
#gl-ui .gl-fs-note { text-align:center; font-size:calc(var(--u)*1.65); color:#9db6d8; margin-top:calc(var(--u)*1); }
#gl-ui .gl-hud-top { position:absolute; left:calc(var(--u)*3); top:calc(var(--u)*2.6); display:flex; align-items:flex-start; gap:calc(var(--u)*3); }
#gl-ui .gl-hearts { display:flex; gap:calc(var(--u)*0.55); }
#gl-ui .gl-heart { width:calc(var(--u)*5.8); height:calc(var(--u)*5.8); filter:drop-shadow(0 1px 1px rgba(0,0,0,0.8)); }
#gl-ui .gl-status { display:flex; flex-direction:column; gap:calc(var(--u)*0.7); font-family: 'Helvetica Neue', Arial, sans-serif; font-weight:700; text-shadow:0 1px 2px #000; }
#gl-ui .gl-rupee { display:flex; align-items:center; gap:calc(var(--u)*0.8); font-size:calc(var(--u)*3.8); color:#eafff2; }
#gl-ui .gl-ico { width:calc(var(--u)*4.2); height:calc(var(--u)*4.2); }
#gl-ui .gl-keys { display:flex; align-items:center; gap:calc(var(--u)*0.7); font-size:calc(var(--u)*2.5); color:#ffe8a0; }
#gl-ui .gl-key-ico { color:#f2c94c; }
#gl-ui .gl-magic { padding-top:calc(var(--u)*0.3); }
#gl-ui .gl-magic-bar { width:calc(var(--u)*22); height:calc(var(--u)*2.0); border-radius:calc(var(--u)*0.9); background:rgba(8,20,44,0.9); border:1px solid #9fd6ff; overflow:hidden; }
#gl-ui .gl-magic-bar i { display:block; height:100%; background:linear-gradient(90deg,#39c6ff,#7ef2ff); }
#gl-ui .gl-hud-buttons { position:absolute; right:calc(var(--u)*3); top:calc(var(--u)*2.6); display:flex; gap:calc(var(--u)*1.7); align-items:flex-start; font-family:'Helvetica Neue',Arial,sans-serif; }
#gl-ui .gl-btn-wrap { display:flex; flex-direction:column; align-items:center; gap:calc(var(--u)*0.5); }
#gl-ui .gl-btn { width:calc(var(--u)*8.8); height:calc(var(--u)*8.8); border-radius:50%; display:flex; align-items:center; justify-content:center; font-size:calc(var(--u)*4.1); font-weight:800; color:#fff; text-shadow:0 1px 2px #000; box-shadow: inset 0 calc(var(--u)*-0.8) calc(var(--u)*1) rgba(0,0,0,0.45), inset 0 calc(var(--u)*0.5) calc(var(--u)*0.8) rgba(255,255,255,0.45), 0 2px 4px rgba(0,0,0,0.6); }
#gl-ui .abtn { background: radial-gradient(circle at 35% 28%, #6fb6ff, #1657c9 70%); border:calc(var(--u)*0.35) solid #bfe2ff; }
#gl-ui .bbtn { background: radial-gradient(circle at 35% 28%, #6fe77a, #158a35 70%); border:calc(var(--u)*0.35) solid #c4ffd0; }
#gl-ui .gl-cbtn { width:calc(var(--u)*4.2); height:calc(var(--u)*4.2); border-radius:50%; background: radial-gradient(circle at 35% 28%, #ffe987, #c9941c 70%); border:1px solid #fff2c0; font-size:calc(var(--u)*2.1); font-weight:800; color:#3b2500; display:flex; align-items:center; justify-content:center; }
#gl-ui .gl-bitem { font-size:calc(var(--u)*1.8); letter-spacing:calc(var(--u)*0.15); color:#f2ead0; text-shadow:0 1px 1px #000; }
#gl-ui .gl-context { font-size:calc(var(--u)*2.1); font-weight:800; letter-spacing:calc(var(--u)*0.25); color:#eaf6ff; text-shadow:0 1px 2px #000; }
#gl-ui .gl-minimap { position:absolute; right:calc(var(--u)*3); bottom:calc(var(--u)*3); width:calc(var(--u)*38); height:calc(var(--u)*38); filter:drop-shadow(0 2px 4px rgba(0,0,0,0.7)); }
#gl-ui .gl-minimap-svg { width:100%; height:100%; display:block; }
#gl-ui .gl-zone-name { position:absolute; left:calc(var(--u)*3); bottom:calc(var(--u)*5); font-size:calc(var(--u)*2.8); letter-spacing:calc(var(--u)*0.5); color:#f7e9c2; text-shadow:0 1px 2px #000, 0 0 6px rgba(0,0,0,0.7); }
#gl-ui .gl-zbar { position:absolute; inset:0; display:none; }
#gl-ui .gl-zbar[data-on="1"] { display:block; }
#gl-ui .gl-zbar i { position:absolute; left:0; right:0; height:calc(var(--u)*8); background:#05060c; }
#gl-ui .gl-zbar i:first-child { top:0; }
#gl-ui .gl-zbar i:last-child { bottom:0; }
#gl-ui .gl-ocarina-staff { position:absolute; left:50%; top:calc(var(--u)*14); transform:translateX(-50%); padding:calc(var(--u)*2) calc(var(--u)*5); border-radius:calc(var(--u)*1.6); background:linear-gradient(180deg, rgba(18,62,112,0.86), rgba(8,28,64,0.9)); border:1px solid #8fe0ff; box-shadow:0 0 calc(var(--u)*4) rgba(90,200,255,0.45); display:none; text-align:center; }
#gl-ui .gl-ocarina-staff[data-on="1"] { display:block; }
#gl-ui .gl-staff-title { font-size:calc(var(--u)*2.6); letter-spacing:calc(var(--u)*0.7); color:#bfe9ff; }
#gl-ui .gl-staff-notes { font-size:calc(var(--u)*2.2); color:#fff; margin-top:calc(var(--u)*0.6); }
#gl-ui .gl-pause { background: rgba(5,9,20,0.45); }
#gl-ui .gl-pause-wrap { position:absolute; left:50%; top:8%; width:calc(var(--u)*158); transform:translateX(-50%); padding:calc(var(--u)*4); border-radius:calc(var(--u)*2.4); background:linear-gradient(180deg, rgba(17,38,82,0.95), rgba(9,20,50,0.97)); border:calc(var(--u)*0.6) solid #d4ae4c; box-shadow:0 0 calc(var(--u)*8) rgba(0,0,0,0.7); }
#gl-ui .gl-pause-title { text-align:center; font-size:calc(var(--u)*4.4); letter-spacing:calc(var(--u)*1.1); color:#ffe39a; margin-bottom:calc(var(--u)*2.4); }
#gl-ui .gl-pause-tabs { display:flex; gap:calc(var(--u)*1.4); justify-content:center; margin-bottom:calc(var(--u)*3); }
#gl-ui .gl-ptab { padding:calc(var(--u)*0.9) calc(var(--u)*2.2); border-radius:calc(var(--u)*0.9); background:rgba(20,44,92,0.8); border:1px solid rgba(140,180,240,0.5); font-family:'Helvetica Neue',Arial,sans-serif; font-size:calc(var(--u)*1.9); color:#cfe6ff; letter-spacing:calc(var(--u)*0.3); }
#gl-ui .gl-ptab.active { background:linear-gradient(180deg,#3a6fc9,#1a418f); border-color:#ffd86a; color:#fff; box-shadow:0 0 calc(var(--u)*2.4) rgba(255,215,90,0.4); }
#gl-ui .gl-pause-grid { display:grid; grid-template-columns:repeat(4, 1fr); gap:calc(var(--u)*1.8); }
#gl-ui .gl-icell { padding:calc(var(--u)*1.8) calc(var(--u)*1); border-radius:calc(var(--u)*1.2); background:linear-gradient(180deg, rgba(35,70,138,0.78), rgba(15,32,76,0.85)); border:1px solid rgba(150,190,255,0.4); text-align:center; font-family:'Helvetica Neue',Arial,sans-serif; }
#gl-ui .gl-icell label { display:block; margin-top:calc(var(--u)*1); font-size:calc(var(--u)*1.5); color:#e6f1ff; letter-spacing:calc(var(--u)*0.15); }
#gl-ui .gl-ico-bow, #gl-ui .gl-ico-hook, #gl-ui .gl-ico-bomb, #gl-ui .gl-ico-oca, #gl-ui .gl-ico-sword, #gl-ui .gl-ico-shield, #gl-ui .gl-ico-tunic, #gl-ui .gl-ico-stone { height:calc(var(--u)*10); border-radius:calc(var(--u)*1); }
#gl-ui .gl-ico-bow { background: radial-gradient(circle at 50% 45%, #f2e8c6 0 18%, transparent 20%), linear-gradient(135deg, transparent 38%, #e8dfbd 39% 45%, transparent 46%); }
#gl-ui .gl-ico-hook { background: radial-gradient(circle at 70% 30%, #58c7f5 0 18%, transparent 20%), linear-gradient(45deg, transparent 42%, #8fe3ff 43% 48%, transparent 49%); }
#gl-ui .gl-ico-bomb { background: radial-gradient(circle at 50% 62%, #2b3442 0 34%, #5a6675 35% 41%, transparent 42%), radial-gradient(circle at 64% 28%, #ff9a3c 0 9%, transparent 10%); }
#gl-ui .gl-ico-oca { background: linear-gradient(180deg, #bfe2ff, #3a86c8 45% 70%, #1d5a8c); border-radius:calc(var(--u)*1.6); }
#gl-ui .gl-ico-sword { background: linear-gradient(135deg, transparent 38%, #ffe07a 39% 43%, #8b6d2c 44% 46%, transparent 47%), linear-gradient(225deg, transparent 38%, #ffe07a 39% 43%, #8b6d2c 44% 46%, transparent 47%); }
#gl-ui .gl-ico-shield { background: linear-gradient(180deg, #3b6fd6, #1a3f88); border-radius:calc(var(--u)*1.6) calc(var(--u)*1.6) 50% 50%; border:1px solid #e6c152; }
#gl-ui .gl-ico-tunic { background: linear-gradient(180deg, #59c96a, #1f7a3a); border-radius:calc(var(--u)*1.6) calc(var(--u)*1.6) 40% 40%; }
#gl-ui .gl-ico-stone { background: linear-gradient(180deg, #6fe0a0 0 33%, #59a6f2 34% 66%, #f2b14c 67% 100%); border-radius:50%; }
#gl-ui .gl-pause-foot { text-align:center; margin-top:calc(var(--u)*2.6); font-family:'Helvetica Neue',Arial,sans-serif; font-size:calc(var(--u)*1.8); letter-spacing:calc(var(--u)*0.3); color:#bcd3ef; }
#gl-ui .gl-dlg-box { position:absolute; left:calc(var(--u)*9); right:calc(var(--u)*9); bottom:calc(var(--u)*8); padding:calc(var(--u)*3) calc(var(--u)*4); border-radius:calc(var(--u)*2); background:linear-gradient(180deg, rgba(12,24,52,0.93), rgba(6,14,34,0.95)); border:calc(var(--u)*0.45) solid #c9a64b; box-shadow:0 0 calc(var(--u)*5) rgba(0,0,0,0.65); }
#gl-ui .gl-dlg-name { font-size:calc(var(--u)*2.4); color:#ffd86a; letter-spacing:calc(var(--u)*0.5); }
#gl-ui .gl-dlg-text { font-size:calc(var(--u)*3.1); color:#f6f1e4; margin-top:calc(var(--u)*0.8); }
#gl-ui .gl-dlg-adv { text-align:right; font-size:calc(var(--u)*2.3); color:#ffd86a; }
#gl-ui .gl-gameover { background: rgba(4,3,8,0.5); }
#gl-ui .gl-go-title { position:absolute; left:0; right:0; top:38%; text-align:center; font-size:calc(var(--u)*10); font-weight:800; color:#c3152b; letter-spacing:calc(var(--u)*0.8); text-shadow:0 0 calc(var(--u)*3) rgba(200,20,40,0.7); }
#gl-ui .gl-go-sub { position:absolute; left:0; right:0; top:60%; text-align:center; font-size:calc(var(--u)*3.4); letter-spacing:calc(var(--u)*0.6); color:#f0e4c8; }
#gl-ui .gl-victory { background: rgba(5,8,20,0.35); }
#gl-ui .gl-vic-title { position:absolute; left:0; right:0; top:34%; text-align:center; font-size:calc(var(--u)*8); font-weight:700; letter-spacing:calc(var(--u)*0.6); color:#ffe6a6; text-shadow:0 0 calc(var(--u)*4) rgba(255,200,80,0.6); }
#gl-ui .gl-vic-sub { position:absolute; left:0; right:0; top:56%; text-align:center; font-size:calc(var(--u)*4); letter-spacing:calc(var(--u)*1.2); color:#bfe9ff; }
`;
