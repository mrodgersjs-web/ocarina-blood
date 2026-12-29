import { FORMAL_PROPERTIES } from './constants.mjs';

const VALID_PROPS = new Set(FORMAL_PROPERTIES);

export class TestRegistry {
  constructor() {
    this._tests = [];
    this._byId = new Map();
  }

  add({ id, tier, features, area, properties, title, profile = 'node_wasm', fn }) {
    if (!id || typeof id !== 'string') {
      throw new Error(`Invalid test id: ${id}`);
    }
    if (this._byId.has(id)) {
      throw new Error(`Duplicate test id registered: ${id}`);
    }
    if (![1, 2, 3, 4].includes(tier)) {
      throw new Error(`Test ${id}: invalid tier ${tier}`);
    }
    if (!Array.isArray(features) || features.length === 0) {
      throw new Error(`Test ${id}: features must be non-empty array`);
    }
    for (const f of features) {
      if (!Number.isInteger(f) || f < 1 || f > 40) {
        throw new Error(`Test ${id}: invalid feature number ${f}`);
      }
    }
    if (!area || typeof area !== 'string') {
      throw new Error(`Test ${id}: missing area`);
    }
    if (!Array.isArray(properties) || properties.length === 0) {
      throw new Error(`Test ${id}: properties must be non-empty array`);
    }
    for (const p of properties) {
      if (!VALID_PROPS.has(p)) {
        throw new Error(`Test ${id}: invalid property "${p}"`);
      }
    }
    if (!title || typeof title !== 'string') {
      throw new Error(`Test ${id}: missing title`);
    }
    if (typeof fn !== 'function') {
      throw new Error(`Test ${id}: fn must be a function`);
    }
    const entry = Object.freeze({
      id,
      layer: 'wasm',
      tier,
      features: Object.freeze([...features]),
      area,
      properties: Object.freeze([...properties]),
      profile,
      title,
      fn,
    });
    this._tests.push(entry);
    this._byId.set(id, entry);
    return entry;
  }

  all() {
    return this._tests;
  }

  get(id) {
    return this._byId.get(id) || null;
  }

  filter({ tier = 'all', feature = null, pattern = null } = {}) {
    return this._tests.filter((t) => {
      if (tier !== 'all' && t.tier !== Number(tier)) return false;
      if (feature !== null && !t.features.includes(Number(feature))) return false;
      if (pattern !== null) {
        const needle = String(pattern).toLowerCase();
        if (
          !t.id.toLowerCase().includes(needle) &&
          !t.title.toLowerCase().includes(needle) &&
          !t.area.toLowerCase().includes(needle)
        ) {
          return false;
        }
      }
      return true;
    });
  }

  toDescriptors(list = this._tests) {
    return list.map((t) => ({
      id: t.id,
      layer: t.layer,
      tier: t.tier,
      features: [...t.features],
      area: t.area,
      properties: [...t.properties],
      profile: t.profile,
      title: t.title,
    }));
  }

  summary(list = this._tests) {
    const byTier = { 1: 0, 2: 0, 3: 0, 4: 0 };
    const byFeature = {};
    for (const t of list) {
      byTier[t.tier] = (byTier[t.tier] || 0) + 1;
      for (const f of t.features) {
        byFeature[f] = (byFeature[f] || 0) + 1;
      }
    }
    return {
      layer: 'wasm',
      total: list.length,
      byTier,
      byFeature,
      tests: this.toDescriptors(list),
    };
  }
}
