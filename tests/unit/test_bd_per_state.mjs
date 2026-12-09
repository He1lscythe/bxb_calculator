// tests/unit/test_bd_per_state.mjs — BD 按 state 各一份 (極弐 的 BD 与通常不同、如 1141 3.5倍 → 7倍)
// 覆盖:chara-adapter (wiki shape) / chara-spec 排序 / stats-calc (真实数据)
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { adaptCharaList } from '../../shared/chara-adapter.js';
import { CHARA_SPEC } from '../../shared/chara-spec.js';
import { computeStats, mkTr } from '../../shared/stats-calc.js';

const DATA = path.resolve(import.meta.dirname, '../../data');
const load = (n) => JSON.parse(fs.readFileSync(path.join(DATA, n), 'utf-8'));

const mkBd = (name, cost, hit, v) => ({
  id: 1, name, description: `${name}の説明`, cost, hit_count: hit,
  effects: [{ parameter: 'Attack', math_type: 'Multiply', value: v, range: 'All', duration: 'Wave', duration_value: 1 }],
});
const mkRaw = () => ({
  id: 9001, name: 'T', rarity: 3, element_id: 1, weapon_type_id: 1, tags: [],
  states: {
    '通常': { variant_id: 900101, stats: {}, hit_counts: [1, 1, 1], weapon_skills: [], bd_skill: mkBd('BD通常', 3, 10, 2) },
    '極弐': { variant_id: 900103, stats: {}, hit_counts: [1, 1, 1], weapon_skills: [], bd_skill: mkBd('BD極弐', 5, 20, 4) },
  },
});

test('chara-adapter: bd_skill 进各 state (wiki shape)、无顶层 bd_skill', () => {
  const w = adaptCharaList([mkRaw()], [])[0];
  assert.strictEqual(w.bd_skill, undefined);
  assert.strictEqual(w.states['通常'].bd_skill.name, 'BD通常');
  assert.strictEqual(w.states['極弐'].bd_skill.name, 'BD極弐');
  assert.strictEqual(w.states['通常'].bd_skill.effect_text, '【消費レベル:3】BD通常の説明');
  assert.strictEqual(w.states['極弐'].bd_skill.effect_text, '【消費レベル:5】BD極弐の説明');
  assert.strictEqual(w.states['極弐'].bd_skill.bdhit, 20);
});

test('chara-spec: BDコスト / BDヒット 排序取 best state (極弐) 的 BD', () => {
  const w = adaptCharaList([mkRaw()], [])[0];
  assert.strictEqual(CHARA_SPEC.sortFns['BDコスト'](w), 5);
  assert.strictEqual(CHARA_SPEC.sortFns.__bdhit_max(w), 20);
  const noKyoku = mkRaw();
  delete noKyoku.states['極弐'];
  const w2 = adaptCharaList([noKyoku], [])[0];
  assert.strictEqual(CHARA_SPEC.sortFns['BDコスト'](w2), 3);
  assert.strictEqual(CHARA_SPEC.sortFns.__bdhit_max(w2), 10);
});

test('真实数据 1141: wiki shape 各 state 的 BD 名/说明', () => {
  const c = adaptCharaList(load('characters.json'), load('chara_revise.json')).find((x) => x._master.id === 1141);
  for (const s of ['通常', '改造']) {
    assert.strictEqual(c.states[s].bd_skill.name, '黒雷イーリス=ブロンテ');
    assert.match(c.states[s].bd_skill.effect_text, /3\.5倍$/);
  }
  assert.strictEqual(c.states['極弐'].bd_skill.name, '獄黑雷ケイオス=ブロンテ');
  assert.match(c.states['極弐'].bd_skill.effect_text, /7倍$/);
});

test('真实数据 1141: hensei BD ON 攻撃力 通常/改造 ×3.5、極弐 ×7', () => {
  const c = adaptCharaList(load('characters.json'), load('chara_revise.json')).find((x) => x._master.id === 1141);
  const empty = () => ({ chara: null, soul: null, bg: null, masou: null, crystals: [], tr: mkTr() });
  const atk = (state, bd_on) => {
    const tr = { ...mkTr(), state, level: 1, jukudo: 1, bd_on };
    const ctx = {
      team: [{ chara: c.id, soul: null, bg: null, masou: null, crystals: [], tr }, empty(), empty()],
      allCharas: [c], allSouls: [], allBGs: [], allMasou: [], allCrystals: [],
      allGuildTitles: [], allGuildEmblems: [], allGuildBosses: [], enemy: { element: 0, bk: false },
    };
    return computeStats(c, tr, 0, ctx).stats['攻撃力'];
  };
  for (const [s, mul] of [['通常', 3.5], ['改造', 3.5], ['極弐', 7]]) {
    const off = atk(s, false), on = atk(s, true);
    assert.ok(off > 0, `${s} base`);
    assert.ok(Math.abs(on / off - mul) < 1e-3, `${s} BD 倍率 ${on}/${off} 应为 ×${mul}`);
  }
});
