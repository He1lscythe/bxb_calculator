// tests/unit/test_stats_calc.mjs — stats-calc (s1〜s8 stage 链) 单测
// 跑: node --test tests/unit/test_stats_calc.mjs
import { test } from 'node:test';
import assert from 'node:assert';
import {
  computeStats,
  computeStatsBlaze,
  baseStats,
  applyStaged,
  collectEffects,
  orderServerFold,
  conditionFactor,
  baseParameter,
  repelRate,
  mkTr,
  mpRate,
  AWAKENING_MAX,
  AWAKENING_FULL_MULT,
} from '../../shared/stats-calc.js';
import { readFileSync } from 'node:fs';
import {
  soulMultiplier, soulLvCap, computeBlazeGaugePoints,
  elementMatchupMult, guildBossElementMult, activeGuildBoss, BK_DAMAGE_CUT_MULT,
} from '../../shared/hensei-helpers.js';

// ============================================================
// mock helpers
// ============================================================
function mockChara(over = {}) {
  const { bd_skill = { effects: [] }, ...rest } = over;
  const m = {
    id: 1001, name: 'TEST', rarity: 4,
    element_id: 1, weapon_type_id: 1,
    tags: [], omoide: [],
    states: {
      '通常': {
        stats: {
          initial_hp: 6000, max_hp: 15000,
          initial_attack: 5000, max_attack: 13000,
          initial_defense: 2000, max_defense: 5000,
          initial_break: 400, max_break: 1000,
          initial_speed: 9, max_speed: 22,
          max_mature: 60, initial_max_level: 60, max_max_level: 250, max_lp: 9,
          initial_slot: 3,
        },
        weapon_skills: [],
        hit_counts: [3, 3, 14],
        bd_skill,
      },
    },
    ...rest,
  };
  return { _master: m, id: m.id, name: m.name };
}
function mockSoul(over = {}) {
  const m = {
    id: 100, name: 'TEST_SOUL', rarity: 5, max_level: 10,
    skills: [], element_affinity: {}, weapon_affinity: {},
    ...over,
  };
  return { _master: m, id: m.id, name: m.name };
}
function mockCrystal(over = {}) {
  const m = {
    id: 200, name: 'TEST_CR', rarity: 5, parameter: 'Attack', math_type: 'Multiply',
    initial_value: 1.01, max_value: 1.30, max_level: 20,
    element_id: 0, weapon_type_id: 0, conditional_parameter: false,
    ...over,
  };
  return { _master: m, id: m.id, name: m.name };
}
function mockBg(over = {}) {
  const m = {
    id: 300, name: 'TEST_BG', rarity: 5,
    skills: [],
    ...over,
  };
  return { _master: m, _skills: m.skills, id: m.id, name: m.name };
}
function mockMasou(over = {}) {
  return {
    id: 400, name: 'TEST_MASOU', effects: [],
    ...over,
  };
}

function buildCtx(slots, opts = {}) {
  // slots: [{chara: charaObj | null, soul, bg, masou, crystals: [{id, lv}, ...], tr}]
  // opts.enemy, opts.allGuildTitles, opts.allGuildEmblems — enemy mods 用
  const allCharas = slots.filter((s) => s?.chara).map((s) => s.chara);
  const allSouls = slots.filter((s) => s?.soul).map((s) => s.soul);
  const allBGs = slots.filter((s) => s?.bg).map((s) => s.bg);
  const allMasou = slots.filter((s) => s?.masou).map((s) => s.masou);
  const allCrystals = [];
  slots.forEach((s) => (s?.crystals || []).forEach((c) => c && allCrystals.push(c.obj)));
  const team = slots.map((s) => ({
    chara: s?.chara?.id ?? null,
    soul: s?.soul?.id ?? null,
    bg: s?.bg?.id ?? null,
    masou: s?.masou?.id ?? null,
    crystals: (s?.crystals || []).map((c) => c ? { id: c.obj.id, lv: c.lv ?? 1 } : null),
    tr: s?.tr || mkTr(),
  }));
  return {
    team, allCharas, allSouls, allBGs, allMasou, allCrystals,
    allGuildTitles: opts.allGuildTitles || [],
    allGuildEmblems: opts.allGuildEmblems || [],
    allGuildBosses: opts.allGuildBosses || [],
    enemy: opts.enemy || { element: 0, bk: false },
  };
}

// ============================================================
// 1. baseParameter — HP-curve prefix strip
// ============================================================
test('baseParameter strip HP-curve prefix', () => {
  assert.strictEqual(baseParameter('Attack'), 'Attack');
  assert.strictEqual(baseParameter('Vitality_Attack'), 'Attack');
  assert.strictEqual(baseParameter('RemHP_Defense'), 'Defense');
  assert.strictEqual(baseParameter('Break_Attack'), 'Attack');
  assert.strictEqual(baseParameter('FellDown_Speed'), 'Speed');
  assert.strictEqual(baseParameter('Enemy_BreakAttack'), 'Attack');
});

// ============================================================
// 2. conditionFactor — HP-curve / Break / FellDown / Enemy_Break
// ============================================================
test('conditionFactor: 通常 parameter → 1', () => {
  assert.strictEqual(conditionFactor('Attack', 100, false, false), 1);
  assert.strictEqual(conditionFactor('Defense', 50, false, false), 1);
});
test('conditionFactor: Vitality_* = hp/100', () => {
  assert.strictEqual(conditionFactor('Vitality_Attack', 100, false, false), 1);
  assert.strictEqual(conditionFactor('Vitality_Attack', 50, false, false), 0.5);
  assert.strictEqual(conditionFactor('Vitality_Attack', 0, false, false), 0);
});
test('conditionFactor: RemHP_* = (100-hp)/100', () => {
  assert.strictEqual(conditionFactor('RemHP_Attack', 100, false, false), 0);
  assert.strictEqual(conditionFactor('RemHP_Attack', 30, false, false), 0.7);
  assert.strictEqual(conditionFactor('RemHP_Attack', 0, false, false), 1);
});
test('conditionFactor: Break_* hard gate at hp<=50 (含等号、 IsBreak = HpRate ≤ 0.5)', () => {
  assert.strictEqual(conditionFactor('Break_Attack', 49, false, false), 1);
  assert.strictEqual(conditionFactor('Break_Attack', 50, false, false), 1);   // 50 也算破損
  assert.strictEqual(conditionFactor('Break_Attack', 51, false, false), 0);
  assert.strictEqual(conditionFactor('Break_Attack', 100, false, false), 0);
});
test('conditionFactor: FellDown_* hard gate', () => {
  assert.strictEqual(conditionFactor('FellDown_Attack', 100, true, false), 1);
  assert.strictEqual(conditionFactor('FellDown_Attack', 100, false, false), 0);
});
test('conditionFactor: Enemy_Break* hard gate', () => {
  assert.strictEqual(conditionFactor('Enemy_BreakAttack', 100, false, true), 1);
  assert.strictEqual(conditionFactor('Enemy_BreakAttack', 100, false, false), 0);
});

// ============================================================
// 3. applyStaged — stage 链公式
// ============================================================
test('applyStaged: empty effects → base 不变 (但 ceil)', () => {
  const v = applyStaged(10000, 'Attack', []);
  assert.strictEqual(v, 10000);
});
test('applyStaged: omoide Add (stage 1)', () => {
  const eff = [{ _source: 'omoide', base_parameter: 'Attack', math_type: 'Addition', value: 500, condition_factor: 1 }];
  // base 10000 + 500 = 10500、floor 10500、no other → ceil 10500
  assert.strictEqual(applyStaged(10000, 'Attack', eff), 10500);
});
test('applyStaged: masou Add + Mul (stage 2 floor)', () => {
  const eff = [
    { _source: 'masou', base_parameter: 'Attack', math_type: 'Addition', value: 100, condition_factor: 1 },
    { _source: 'masou', base_parameter: 'Attack', math_type: 'Multiply', value: 1.5, condition_factor: 1 },
  ];
  // 10000 + 100 = 10100、×1.5 = 15150、floor 15150、ceil 15150
  assert.strictEqual(applyStaged(10000, 'Attack', eff), 15150);
});
test('applyStaged: masou 静的 Mul 走 s2b、server-fold floor 在后 (2026-06-10)', () => {
  // base 1001 × 1.5 = 1501.5 → s2c floor → 1501 (floor 在 mul 后、ceil 前)
  const eff = [
    { _source: 'masou', parameter: 'Attack', base_parameter: 'Attack', math_type: 'Multiply', value: 1.5, condition_factor: 1 },
  ];
  assert.strictEqual(applyStaged(1001, 'Attack', eff), 1501);
});
test('applyStaged: masou HP-curve (Vitality_) 走 s4a 非 s2b — floor 时机可区分', () => {
  // Vitality_Attack 是 client 动态、不能 server-fold:
  //   s2c floor(1001)=1001 → s4a ×1.5 = 1501.5 → 出口 ceil 1502 (若误入 s2b 会 floor 成 1501)
  const eff = [
    { _source: 'masou', parameter: 'Vitality_Attack', base_parameter: 'Attack', math_type: 'Multiply', value: 1.5, condition_factor: 1 },
  ];
  assert.strictEqual(applyStaged(1001, 'Attack', eff), 1502);
});
test('applyStaged: chara_skill Mul (stage 3)', () => {
  const eff = [{ _source: 'chara_skill', base_parameter: 'Attack', math_type: 'Multiply', value: 1.2, condition_factor: 1 }];
  // 10000 × 1.2 = 12000
  assert.strictEqual(applyStaged(10000, 'Attack', eff), 12000);
});
test('applyStaged: chara_skill Add (stage 4)', () => {
  const eff = [{ _source: 'chara_skill', base_parameter: 'Attack', math_type: 'Addition', value: 300, condition_factor: 1 }];
  assert.strictEqual(applyStaged(10000, 'Attack', eff), 10300);
});
test('applyStaged: 4 stage 全配 + floor 后 stage 3 mul', () => {
  const eff = [
    { _source: 'omoide', base_parameter: 'Attack', math_type: 'Addition', value: 500, condition_factor: 1 },
    { _source: 'masou', base_parameter: 'Attack', math_type: 'Addition', value: 100, condition_factor: 1 },
    { _source: 'masou', base_parameter: 'Attack', math_type: 'Multiply', value: 1.1, condition_factor: 1 },
    { _source: 'crystal', base_parameter: 'Attack', math_type: 'Multiply', value: 1.3, condition_factor: 1 },
    { _source: 'soul', base_parameter: 'Attack', math_type: 'Addition', value: 200, condition_factor: 1 },
  ];
  // base 10000
  // + 500 (omoide Add) = 10500
  // + 100 (masou Add) = 10600
  // × 1.1 (masou Mul) = 11660
  // floor → 11660
  // × 1.3 (crystal Mul) = 15158
  // + 200 (soul Add) = 15358
  // ceil → 15358
  assert.strictEqual(applyStaged(10000, 'Attack', eff), 15358);
});
test('applyStaged: condition_factor 衰减 Mul (stage 3)', () => {
  // Vitality_Attack ×1.5、hp=50 → factor=0.5 → effective ×1.25
  const eff = [{
    _source: 'chara_skill', base_parameter: 'Attack',
    math_type: 'Multiply', value: 1.5, condition_factor: 0.5,
  }];
  // 10000 × (1 + (1.5-1) × 0.5) = 10000 × 1.25 = 12500
  assert.strictEqual(applyStaged(10000, 'Attack', eff), 12500);
});
test('applyStaged: 多 mul 累乘 (stage 3)', () => {
  const eff = [
    { _source: 'crystal', base_parameter: 'Attack', math_type: 'Multiply', value: 1.2, condition_factor: 1 },
    { _source: 'bg', base_parameter: 'Attack', math_type: 'Multiply', value: 1.1, condition_factor: 1 },
  ];
  // 10000 × 1.2 × 1.1 = 13200
  assert.strictEqual(applyStaged(10000, 'Attack', eff), 13200);
});
test('applyStaged: filter by base_parameter (不同 stat 不串)', () => {
  const eff = [
    { _source: 'chara_skill', base_parameter: 'Defense', math_type: 'Multiply', value: 2, condition_factor: 1 },
  ];
  assert.strictEqual(applyStaged(10000, 'Attack', eff), 10000);
});

// ============================================================
// 4. repelRate — 独立通道
// ============================================================
// 独立概率 OR: rate = (1 − Π(1 − min(v,100)/100)) × 100
// ( —— 不是线性累加)
const _mez = (...vals) =>
  vals.map((v, i) => ({
    _source: i ? 'crystal' : 'soul',
    base_parameter: 'Mez',
    math_type: 'Repel_Percent',
    value: v,
    condition_factor: 1,
  }));
const _near = (got, want, msg) =>
  assert.ok(Math.abs(got - want) < 1e-9, `${msg}: expected ${want}, got ${got}`);

test('repelRate: 单条 = 原值', () => {
  _near(repelRate(_mez(50), 'Mez'), 50, '50');
  _near(repelRate(_mez(10), 'Mez'), 10, '10');
});
test('repelRate: 50 & 50 → 75 (线性累加会算成 100)', () => {
  _near(repelRate(_mez(50, 50), 'Mez'), 75, '50&50');
});
test('repelRate: 10 & 10 → 19 (线性累加会算成 20)', () => {
  _near(repelRate(_mez(10, 10), 'Mez'), 19, '10&10');
});
test('repelRate: 50 & 30 → 65 (线性累加会算成 80)', () => {
  _near(repelRate(_mez(50, 30), 'Mez'), 65, '50&30');
});
test('repelRate: 有一条 100 → 饱和 100', () => {
  assert.strictEqual(repelRate(_mez(100, 50), 'Mez'), 100);
  assert.strictEqual(repelRate(_mez(50, 100), 'Mez'), 100);
});
test('repelRate: v > 100 clamp 到 100', () => {
  assert.strictEqual(repelRate(_mez(150), 'Mez'), 100);
});
test('repelRate: 负值 / null 不贡献', () => {
  _near(repelRate(_mez(-30, 50), 'Mez'), 50, '负值');
  _near(repelRate(_mez(null, 50), 'Mez'), 50, 'null');
});
test('repelRate: condition_factor 衰减、cf=0 不发动', () => {
  const half = _mez(50);
  half[0].condition_factor = 0.5;                       // 50 × 0.5 = 25%
  _near(repelRate(half, 'Mez'), 25, 'cf 0.5');
  const off = _mez(50, 50);
  off[0].condition_factor = 0;
  _near(repelRate(off, 'Mez'), 50, 'cf 0 → 只剩另一条');
});
test('repelRate: OR 与顺序无关 + 别的 parameter 不混入', () => {
  _near(repelRate(_mez(80, 10, 50), 'Mez'), repelRate(_mez(50, 80, 10), 'Mez'), '顺序');
  const mixed = [..._mez(50), { base_parameter: 'Stun', math_type: 'Repel_Percent', value: 50, condition_factor: 1 }];
  _near(repelRate(mixed, 'Mez'), 50, '只算 Mez');
  _near(repelRate(mixed, 'Stun'), 50, '只算 Stun');
});
test('repelRate: 无命中 → 0', () => {
  assert.strictEqual(repelRate([], 'Mez'), 0);
  assert.strictEqual(
    repelRate([{ base_parameter: 'Mez', math_type: 'Multiply', value: 50, condition_factor: 1 }], 'Mez'),
    0,
  );
});

// ============================================================
// 5. baseStats — lv × 熟度 × 觉醒
// ============================================================
test('baseStats: lv 1 jukudo 1 awakening 0 → initial', () => {
  const c = mockChara();
  const tr = { ...mkTr(), state: '通常', level: 1, jukudo: 1, awakening: 0 };
  const b = baseStats(c, tr);
  // 公式 (lerp):
  //   base = initial + (max - initial) × (lv - 1) / (max_max_level - 1)
  //   lv=1 → initial、lv=max_max_level → max
  // 攻撃力 lv=1: 5000 + (13000-5000) × 0/249 = 5000
  assert.strictEqual(b.Attack, 5000);
});
test('baseStats: lv max_max jukudo high → max', () => {
  const c = mockChara();
  const tr = { ...mkTr(), state: '通常', level: 250, jukudo: 60, awakening: 0 };
  const b = baseStats(c, tr);
  // lv = 250 = max_max、base = max - 0 = 13000
  // jukudo 60 → cap = min(250, 60 + 59*5) = min(250, 355) = 250
  assert.strictEqual(b.Attack, 13000);
});
test('baseStats: awakening 满 → ×AWAKENING_FULL_MULT (按属性各查各的倍率)', () => {
  const c = mockChara();
  const awkMax = AWAKENING_MAX[4]; // SS=9
  const tr = { ...mkTr(), state: '通常', level: 250 + awkMax * 5, jukudo: 60, awakening: awkMax };
  const b = baseStats(c, tr);
  // base at cap 250 = max_*、awk 满后各属性乘各自倍率:
  //   HP 15000×1.33 / Attack 13000×1.43 / Defense 5000×1.28 / GuardBreak 1000×1.46
  const M = AWAKENING_FULL_MULT[4];
  assert.ok(Math.abs(b.HP - 15000 * M.HP) < 1, `HP expected ~${15000 * M.HP}, got ${b.HP}`);
  assert.ok(Math.abs(b.Attack - 13000 * M.Attack) < 1, `Attack expected ~${13000 * M.Attack}, got ${b.Attack}`);
  assert.ok(Math.abs(b.Defense - 5000 * M.Defense) < 1, `Defense expected ~${5000 * M.Defense}, got ${b.Defense}`);
  assert.ok(Math.abs(b.GuardBreak - 1000 * M.GuardBreak) < 1, `GuardBreak expected ~${1000 * M.GuardBreak}, got ${b.GuardBreak}`);
});
test('baseStats: 転速 Speed 不吃觉醒段 (cap 处封顶、awakening 无加成)', () => {
  const c = mockChara(); // initial_speed 9 / max_speed 22 / max_max_level 250
  const awkMax = AWAKENING_MAX[4];
  // 熟度 60 → cap = min(250, 60+59*5) = 250、lv 拉到 cap + 觉醒*5 满
  const capped = { ...mkTr(), state: '通常', level: 250, jukudo: 60, awakening: 0 };
  const awakened = { ...mkTr(), state: '通常', level: 250 + awkMax * 5, jukudo: 60, awakening: awkMax };
  const bCap = baseStats(c, capped);
  const bAwk = baseStats(c, awakened);
  // Speed 封顶 = max_speed = 22 (lv=cap=max_max_level → t=1)
  assert.strictEqual(bCap.Speed, 22);
  // 觉醒满、Speed 仍 22 (不放大); 但 Attack 仍吃觉醒段放大 → 对照
  assert.strictEqual(bAwk.Speed, 22);
  assert.ok(bAwk.Attack > bCap.Attack, 'Attack 仍吃觉醒段、应大于 cap 值');
});

// ============================================================
// 6. computeStats 集成 — chara + soul + crystal effect 全走完
// ============================================================
test('computeStats: chara base only', () => {
  const c = mockChara();
  const slots = [{ chara: c, tr: { ...mkTr(), level: 250, jukudo: 60 } }, null, null];
  const ctx = buildCtx(slots);
  const r = computeStats(c, ctx.team[0].tr, 0, ctx);
  assert.ok(r);
  assert.strictEqual(r.stats['攻撃力'], 13000);
  assert.strictEqual(r.stats['HP'], 15000);
});
test('computeStats: chara + crystal Attack ×1.30', () => {
  const c = mockChara();
  const cr = mockCrystal({ parameter: 'Attack', math_type: 'Multiply', initial_value: 1.30, max_value: 1.30, max_level: 1 });
  const slots = [{
    chara: c, crystals: [{ obj: cr, lv: 1 }],
    tr: { ...mkTr(), level: 250, jukudo: 60 },
  }, null, null];
  const ctx = buildCtx(slots);
  const r = computeStats(c, ctx.team[0].tr, 0, ctx);
  // base 13000 × 1.30 = 16900
  assert.strictEqual(r.stats['攻撃力'], 16900);
});
test('computeStats: chara_meta marriage ×1.05', () => {
  const c = mockChara();
  const slots = [{
    chara: c, tr: { ...mkTr(), level: 250, jukudo: 60, marriage: 2 },
  }, null, null];
  const ctx = buildCtx(slots);
  const r = computeStats(c, ctx.team[0].tr, 0, ctx);
  // base 13000 × 1.05 = 13650
  assert.strictEqual(r.stats['攻撃力'], 13650);
});
test('computeStats: 結婚倍率也吃 転速 (schema.md §結婚 攻防HP BK speed 5 项)', () => {
  const c = mockChara();
  const mk = (marriage) => {
    const ctx = buildCtx([{
      chara: c, tr: { ...mkTr(), level: 250, jukudo: 60, marriage },
    }, null, null]);
    return computeStats(c, ctx.team[0].tr, 0, ctx).speed.latestRecover;
  };
  const plain = mk(0);
  assert.ok(plain > 0, `未結婚 転速 应 > 0、got ${plain}`);
  // Speed 不走 applyStaged、結婚倍率进 _computeSpeed 的 Mul 池
  // (无 soul → partnerFactor 1.0、无 Add → latestRecover = mult × base.Speed)
  assert.ok(Math.abs(mk(1) - plain * 1.03) < 1e-9, `花無: expected ${plain * 1.03}, got ${mk(1)}`);
  assert.ok(Math.abs(mk(2) - plain * 1.05) < 1e-9, `花有: expected ${plain * 1.05}, got ${mk(2)}`);
});
test('computeStats: chara_meta LP 危機 ×1.5', () => {
  const c = mockChara();
  const slots = [{
    chara: c, tr: { ...mkTr(), level: 250, jukudo: 60, lp: 2 },
  }, null, null];
  const ctx = buildCtx(slots);
  const r = computeStats(c, ctx.team[0].tr, 0, ctx);
  // base 13000 × 1.5 = 19500
  assert.strictEqual(r.stats['攻撃力'], 19500);
});
test('computeStats: chara_meta 燃心 + LP 累乘', () => {
  const c = mockChara();
  const slots = [{
    chara: c, tr: { ...mkTr(), level: 250, jukudo: 60, moeshin: true, lp: 1 },
  }, null, null];
  const ctx = buildCtx(slots);
  const r = computeStats(c, ctx.team[0].tr, 0, ctx);
  // base 13000 × 1.3 (燃心) × 1.1 (LP=1) = 18590
  assert.strictEqual(r.stats['攻撃力'], 18590);
});
test('computeStats: BD ON → bd_skill.effects 加入', () => {
  const c = mockChara({
    bd_skill: {
      effects: [
        { parameter: 'Attack', math_type: 'Multiply', value: 50, value_scaling: 0, range: 'All' },
      ],
    },
  });
  const slots = [{
    chara: c, tr: { ...mkTr(), level: 250, jukudo: 60, bd_on: true },
  }, null, null];
  const ctx = buildCtx(slots);
  const r = computeStats(c, ctx.team[0].tr, 0, ctx);
  // base 13000 × 50 = 650000
  assert.strictEqual(r.stats['攻撃力'], 650000);
});
test('computeStats: BD OFF → bd_skill.effects 不加', () => {
  const c = mockChara({
    bd_skill: {
      effects: [
        { parameter: 'Attack', math_type: 'Multiply', value: 50, value_scaling: 0, range: 'All' },
      ],
    },
  });
  const slots = [{
    chara: c, tr: { ...mkTr(), level: 250, jukudo: 60, bd_on: false },
  }, null, null];
  const ctx = buildCtx(slots);
  const r = computeStats(c, ctx.team[0].tr, 0, ctx);
  assert.strictEqual(r.stats['攻撃力'], 13000);
});
test('computeStats: BD 按 tr.state 取 (極弐 与通常不同、如 1141 3.5倍 → 7倍)', () => {
  const atkBd = (v) => ({ cost: 5, effects: [{ parameter: 'Attack', math_type: 'Multiply', value: v, range: 'All' }] });
  const c = mockChara({ bd_skill: atkBd(3.5) });
  c._master.states['極弐'] = { ...c._master.states['通常'], bd_skill: atkBd(7) };
  const run = (state) => {
    const ctx = buildCtx([{ chara: c, tr: { ...mkTr(), state, level: 250, jukudo: 60, bd_on: true } }, null, null]);
    return computeStats(c, ctx.team[0].tr, 0, ctx).stats['攻撃力'];
  };
  assert.strictEqual(run('通常'), 13000 * 3.5);
  assert.strictEqual(run('極弐'), 13000 * 7);
});
test('computeStats: HP-curve Vitality_Attack hp=50 → ×0.5 衰减', () => {
  const c = mockChara({
    states: {
      '通常': {
        ...mockChara()._master.states['通常'],
        weapon_skills: [{
          parameter: 'Vitality_Attack', math_type: 'Multiply', value: 2, value_scaling: 0, range: 'Single',
        }],
      },
    },
  });
  const slots = [{
    chara: c, tr: { ...mkTr(), level: 250, jukudo: 60, hp: 50 },
  }, null, null];
  const ctx = buildCtx(slots);
  const r = computeStats(c, ctx.team[0].tr, 0, ctx);
  // Vitality_Attack ×2、hp=50 → factor=0.5 → effective 1 + (2-1)×0.5 = 1.5
  // base 13000 × 1.5 = 19500
  assert.strictEqual(r.stats['攻撃力'], 19500);
});

// ============================================================
// 7. soul lv 公式 (v1 sourceMult)
// ============================================================
test('soulMultiplier: 5★ Lv1 → 1.01', () => {
  assert.strictEqual(soulMultiplier(5, 1), 1.01);
});
test('soulMultiplier: 5★ Lv50 (maxNoAwk) → 1.5', () => {
  assert.strictEqual(soulMultiplier(5, 50), 1.5);
});
test('soulMultiplier: 5★ Lv75 (满觉醒) → 1.8', () => {
  const v = soulMultiplier(5, 75);
  assert.ok(Math.abs(v - 1.8) < 1e-9, `expected 1.8, got ${v}`);
});
test('soulMultiplier: 4★ Lv75 → 1.5', () => {
  const v = soulMultiplier(4, 75);
  assert.ok(Math.abs(v - 1.5) < 1e-9, `expected 1.5, got ${v}`);
});
test('soulLvCap: 4★ max_level=10 awakening 5 → 35; awakening 7 (rarity max) → 45', () => {
  assert.strictEqual(soulLvCap({ rarity: 4, max_level: 10 }, 5), 35);
  assert.strictEqual(soulLvCap({ rarity: 4, max_level: 10 }, 7), 45);
});
test('soulLvCap: 1★ max_level=10 awakening 13 (max) → 75 (hard cap)', () => {
  assert.strictEqual(soulLvCap({ rarity: 1, max_level: 10 }, 13), 75);
});

test('computeStats: soul effect × sourceMult (Mul 一刀切)', () => {
  const c = mockChara();
  // soul rarity 5、max_level 10、Lv 50 (maxNoAwk) → sourceMult = 1.5
  const s = mockSoul({
    rarity: 5, max_level: 10,
    skills: [
      { parameter: 'Attack', math_type: 'Multiply', value: 2.0, value_scaling: 0, range: 'All', element_condition: 0, weapon_type_condition: 0 },
    ],
  });
  const slots = [{
    chara: c, soul: s,
    tr: { ...mkTr(), level: 250, jukudo: 60, soul_lv: 50 },
  }, null, null];
  const ctx = buildCtx(slots);
  const r = computeStats(c, ctx.team[0].tr, 0, ctx);
  // soul effect.value (2) × sourceMult (1.5) = 3.0
  // base 13000 × 3.0 = 39000
  assert.strictEqual(r.stats['攻撃力'], 39000);
});

// ============================================================
// 8. LP 4 档 ()
// ============================================================
test('LP tier 3 (lp=0 残血) 普通 → ×2.0', () => {
  const c = mockChara();
  const slots = [{
    chara: c, tr: { ...mkTr(), level: 250, jukudo: 60, lp: 3 },
  }, null, null];
  const ctx = buildCtx(slots);
  const r = computeStats(c, ctx.team[0].tr, 0, ctx);
  // base 13000 × 2.0 = 26000
  assert.strictEqual(r.stats['攻撃力'], 26000);
});
test('LP tier 3 + bd_on → 仍用普通表 ×2.0 (hensei 算普通攻击、不切 Blaze)', () => {
  const c = mockChara();
  const slots = [{
    chara: c, tr: { ...mkTr(), level: 250, jukudo: 60, lp: 3, bd_on: true },
  }, null, null];
  const ctx = buildCtx(slots);
  const r = computeStats(c, ctx.team[0].tr, 0, ctx);
  // base 13000 × 2.0 = 26000 (bd_on 不切表、永远普通表)
  assert.strictEqual(r.stats['攻撃力'], 26000);
});

// ============================================================
// 9. HitCount 逐段 ( server 预折叠)
// ============================================================
test('HitCount Add: 全段 +5 → 每段 +5、其他段 0 不参与', () => {
  const c = mockChara({
    states: {
      '通常': {
        ...mockChara()._master.states['通常'],
        hit_counts: [3, 3, 14],
        weapon_skills: [
          { parameter: 'HitCount', math_type: 'Addition', value: 5, value_scaling: 0, range: 'Single' },
        ],
      },
    },
  });
  const slots = [{ chara: c, tr: { ...mkTr(), level: 250, jukudo: 60 } }, null, null];
  const ctx = buildCtx(slots);
  const r = computeStats(c, ctx.team[0].tr, 0, ctx);
  // 每段都 +5: [3+5, 3+5, 14+5] = [8, 8, 19]
  assert.deepStrictEqual(r.hits, [8, 8, 19]);
});
test('HitCount Mul ×2 → 每段 ×2', () => {
  const c = mockChara({
    states: {
      '通常': {
        ...mockChara()._master.states['通常'],
        hit_counts: [3, 3, 14],
        weapon_skills: [
          { parameter: 'HitCount', math_type: 'Multiply', value: 2, value_scaling: 0, range: 'Single' },
        ],
      },
    },
  });
  const slots = [{ chara: c, tr: { ...mkTr(), level: 250, jukudo: 60 } }, null, null];
  const ctx = buildCtx(slots);
  const r = computeStats(c, ctx.team[0].tr, 0, ctx);
  assert.deepStrictEqual(r.hits, [6, 6, 28]);
});
test('HitCount values [0, 2, 0] → 只 2撃目 +2', () => {
  const c = mockChara({
    states: {
      '通常': {
        ...mockChara()._master.states['通常'],
        hit_counts: [3, 3, 14],
        weapon_skills: [
          { parameter: 'HitCount', math_type: 'Addition', value: 0, value_scaling: 0, values: [0, 2, 0], range: 'Single' },
        ],
      },
    },
  });
  const slots = [{ chara: c, tr: { ...mkTr(), level: 250, jukudo: 60 } }, null, null];
  const ctx = buildCtx(slots);
  const r = computeStats(c, ctx.team[0].tr, 0, ctx);
  assert.deepStrictEqual(r.hits, [3, 5, 14]);
});
test('HitCount base 0 段不参与 (1 段攻击 chara)', () => {
  const c = mockChara({
    states: {
      '通常': {
        ...mockChara()._master.states['通常'],
        hit_counts: [10, 0, 0],
        weapon_skills: [
          { parameter: 'HitCount', math_type: 'Addition', value: 3, value_scaling: 0, range: 'Single' },
        ],
      },
    },
  });
  const slots = [{ chara: c, tr: { ...mkTr(), level: 250, jukudo: 60 } }, null, null];
  const ctx = buildCtx(slots);
  const r = computeStats(c, ctx.team[0].tr, 0, ctx);
  // 段 0: 10+3=13、段 1/2: 0 不参与
  assert.deepStrictEqual(r.hits, [13, 0, 0]);
});

// ============================================================
// 10. omoide Mul → stage 3 
// ============================================================
test('omoide Add → stage 1、Mul → stage 3 (用户 picks 2 slot)', () => {
  // 模拟 2 omoide slot、用户在 picker 各选 1 个 (Add slot 0、Mul slot 1)
  //  1 slot 1 effect、stats-calc 读 trSlot.omoide_picks = { slotIdx: skillId }
  const c = mockChara();
  c._omoide_slots = [
    {
      affection_threshold: 10,
      weapon_skills: [
        { id: 901, parameter: 'Attack', math_type: 'Addition', value: 500, range: 'Single' },
      ],
    },
    {
      affection_threshold: 20,
      weapon_skills: [
        { id: 902, parameter: 'Attack', math_type: 'Multiply', value: 1.5, range: 'Single' },
      ],
    },
  ];
  const slots = [{
    chara: c,
    tr: { ...mkTr(), level: 250, jukudo: 60, affinity: 100, omoide_picks: { 0: 901, 1: 902 } },
  }, null, null];
  const ctx = buildCtx(slots);
  const r = computeStats(c, ctx.team[0].tr, 0, ctx);
  // base 13000
  // stage 1 omoide Add (slot 0 picked 901): +500 → 13500
  // stage 2 (无 masou): 13500、floor 13500
  // stage 3 other Mul (slot 1 picked 902、omoide_mul): ×1.5 = 20250
  // stage 4 (无 Add): 20250、ceil 20250
  assert.strictEqual(r.stats['攻撃力'], 20250);
});

// 転速 的 omoide Add 属于 server-fold 段 (`speed = speed + Σ slot_speed_add`)
test('転速: omoide Speed Add 折进 recover (Mul 之前) + server-fold floor', () => {
  const c = mockChara();   // base.Speed = max_speed = 22 (lv250/熟度60 → t=1)
  c._omoide_slots = [
    { affection_threshold: 10, weapon_skills: [{ id: 901, parameter: 'Speed', math_type: 'Addition', value: 10.5, range: 'Single' }] },
    { affection_threshold: 20, weapon_skills: [{ id: 902, parameter: 'Speed', math_type: 'Multiply', value: 1.5, range: 'Single' }] },
  ];
  const ctx = buildCtx([{
    chara: c, tr: { ...mkTr(), level: 250, jukudo: 60, affinity: 100, omoide_picks: { 0: 901, 1: 902 } },
  }, null, null]);
  const r = computeStats(c, ctx.team[0].tr, 0, ctx);
  // server-fold: floor(22 + 10.5) = 32   ← Add 在 Mul 之前、且取整
  // client:      addAcc 0 + partner 1.0 × mul 1.5 × 32 = 48
  // 反例: 旧实现(Add 在最后) = 10.5 + 1.5×22 = 43.5;不 floor = 32.5×1.5 = 48.75
  assert.strictEqual(r.speed.latestRecover, 48);
});
test('転速: 非 omoide 的 Speed Add 仍留在 client 段 (Mul 之后)', () => {
  const c = mockChara();
  c._master.states['通常'].weapon_skills = [
    { id: 90010, name: 'spd', parameter: 'Speed', math_type: 'Addition', value: 10, range: 'Single' },
  ];
  c._omoide_slots = [
    { affection_threshold: 10, weapon_skills: [{ id: 903, parameter: 'Speed', math_type: 'Multiply', value: 1.5, range: 'Single' }] },
  ];
  const ctx = buildCtx([{
    chara: c, tr: { ...mkTr(), level: 250, jukudo: 60, affinity: 100, omoide_picks: { 0: 903 } },
  }, null, null]);
  const r = computeStats(c, ctx.team[0].tr, 0, ctx);
  // recover = floor(22) = 22 (无 omoide Add)、chara_skill Add 走 addAcc
  // 10 + 1.0 × 1.5 × 22 = 43   (若误折进 recover → floor(32)×1.5 = 48)
  assert.strictEqual(r.speed.latestRecover, 43);
});

test('omoide picks 为空 → 不激活任何 omoide buff', () => {
  // 同样的 _omoide_slots、但 tr.omoide_picks 空 → stat = base 13000
  const c = mockChara();
  c._omoide_slots = [
    { affection_threshold: 10, weapon_skills: [{ id: 901, parameter: 'Attack', math_type: 'Addition', value: 500 }] },
  ];
  const slots = [{
    chara: c, tr: { ...mkTr(), level: 250, jukudo: 60, affinity: 100 },  // 无 omoide_picks
  }, null, null];
  const ctx = buildCtx(slots);
  const r = computeStats(c, ctx.team[0].tr, 0, ctx);
  assert.strictEqual(r.stats['攻撃力'], 13000);
});

test('omoide picks 解锁 gated by affection', () => {
  // affection_threshold > tr.affinity → 即使 pick 了也不激活
  const c = mockChara();
  c._omoide_slots = [
    { affection_threshold: 5000, weapon_skills: [{ id: 901, parameter: 'Attack', math_type: 'Addition', value: 500 }] },
  ];
  const slots = [{
    chara: c, tr: { ...mkTr(), level: 250, jukudo: 60, affinity: 100, omoide_picks: { 0: 901 } },
  }, null, null];
  const ctx = buildCtx(slots);
  const r = computeStats(c, ctx.team[0].tr, 0, ctx);
  // affinity 100 < threshold 5000、slot 锁定 → 不激活
  assert.strictEqual(r.stats['攻撃力'], 13000);
});

test('omoide scaling fallback: description 含「熟度」 + value_scaling 空 → 0.003 × jukudo Mul (不减 1)', () => {
  // 用户实测: 实测 value_scaling 全空、description 含「熟度UP...」时 真值 = 0.003 / jukudo
  // 公式 jukudo 不减 1 (jukudo=1 时也有 0.003 加成)
  const c = mockChara();
  c._omoide_slots = [
    {
      affection_threshold: 0,
      weapon_skills: [
        {
          id: 901, parameter: 'Attack', math_type: 'Multiply', value: 1.5, value_scaling: null,
          description: '攻撃力UP【熟度UPにつれてさらに効果値UP】', range: 'Single',
        },
      ],
    },
  ];
  const slots = [{
    chara: c, tr: { ...mkTr(), level: 250, jukudo: 60, affinity: 90000, omoide_picks: { 0: 901 } },
  }, null, null];
  const ctx = buildCtx(slots);
  const r = computeStats(c, ctx.team[0].tr, 0, ctx);
  // base 13000 (Attack 满)
  // omoide Mul effect: value = 1.5 + 0.003 × 60 = 1.68 (jukudo 不减 1)
  // stage 3 (omoide_mul → other Mul): 13000 × 1.68 = 21840
  assert.strictEqual(r.stats['攻撃力'], 21840);
});

test('omoide scaling fallback: jukudo=1 也加 0.003 (公式 jukudo 不减 1、验证边界)', () => {
  const c = mockChara();
  c._omoide_slots = [
    {
      affection_threshold: 0,
      weapon_skills: [
        {
          id: 901, parameter: 'Attack', math_type: 'Addition', value: 1000, value_scaling: null,
          description: 'パッシブ【熟度UPにつれて...】', range: 'Single',
        },
      ],
    },
  ];
  const slots = [{
    chara: c, tr: { ...mkTr(), level: 1, jukudo: 1, affinity: 90000, omoide_picks: { 0: 901 } },
  }, null, null];
  const ctx = buildCtx(slots);
  const r = computeStats(c, ctx.team[0].tr, 0, ctx);
  // base Attack at lv 1 jukudo 1 awakening 0 (新 lerp 公式):
  //   _baseStatRaw(initial=5000, max=13000, max_max=250, lv=1, cap=60, rarity=4):
  //     t = (1-1) / (250-1) = 0
  //     base = 5000 + (13000-5000) × 0 = 5000
  //   floor → 5000
  // omoide Add scaling fallback: value = 1000 + 0.003 × 1 = 1000.003 (jukudo 不减 1、验证 jukudo=1 时也加 0.003)
  // stage 1 omoide Add: 5000 + 1000.003 = 6000.003
  // stage 2 終 server-fold floor  → 6000
  assert.strictEqual(r.stats['攻撃力'], 6000);
});

test('omoideEffectiveScaling helper: description 含「熟度」+ scaling null → 0.003', async () => {
  const { omoideEffectiveScaling } = await import('../../shared/hensei-helpers.js');
  assert.strictEqual(omoideEffectiveScaling({ value_scaling: null, description: '熟度UPで効果値UP' }), 0.003);
  assert.strictEqual(omoideEffectiveScaling({ value_scaling: 0, description: '熟度' }), 0.003);
  // 真值优先 (重新实测后)
  assert.strictEqual(omoideEffectiveScaling({ value_scaling: 0.008, description: '熟度' }), 0.008);
  // 无熟度描述 → 0
  assert.strictEqual(omoideEffectiveScaling({ value_scaling: 0, description: '攻撃力UP' }), 0);
  assert.strictEqual(omoideEffectiveScaling({ value_scaling: null, description: '' }), 0);
  // 空 sk
  assert.strictEqual(omoideEffectiveScaling(null), 0);
});

// ============================================================
// 11. Stage 6: Enemy_Break ( step 48/49)
// ============================================================
test('computeStats: Enemy_BreakAttack Mul ×2、enemy.bk=true → Attack ×2 (stage 5 单独)', () => {
  const c = mockChara({
    states: {
      '通常': {
        ...mockChara()._master.states['通常'],
        weapon_skills: [
          { parameter: 'Enemy_BreakAttack', math_type: 'Multiply', value: 2, value_scaling: 0, range: 'Single' },
        ],
      },
    },
  });
  const slots = [{
    chara: c, tr: { ...mkTr(), level: 250, jukudo: 60 },
  }, null, null];
  const ctx = buildCtx(slots);
  ctx.enemy.bk = true;
  const r = computeStats(c, ctx.team[0].tr, 0, ctx);
  // base 13000、stage 6 Enemy_Break Mul ×2 = 26000、stage 7 inline ×3 (enemy.bk gate) = 78000
  assert.strictEqual(r.stats['攻撃力'], 78000);
});

test('computeStats: Enemy_BreakAttack enemy.bk=false → factor=0、不生效', () => {
  const c = mockChara({
    states: {
      '通常': {
        ...mockChara()._master.states['通常'],
        weapon_skills: [
          { parameter: 'Enemy_BreakAttack', math_type: 'Multiply', value: 2, value_scaling: 0, range: 'Single' },
        ],
      },
    },
  });
  const slots = [{
    chara: c, tr: { ...mkTr(), level: 250, jukudo: 60 },
  }, null, null];
  const ctx = buildCtx(slots);
  ctx.enemy.bk = false;
  const r = computeStats(c, ctx.team[0].tr, 0, ctx);
  // base 13000、Enemy_Break factor=0 跳过、应该 = 13000
  assert.strictEqual(r.stats['攻撃力'], 13000);
});

test('computeStats: Stage 6 Enemy_Break 在 Stage 5 其他 Add 之后、Stage 7 ×3 在最末', () => {
  // 顺序 (新 6 stage + inline ×3): other Add → Enemy_Break Mul → Enemy_Break Add → ×3 → ceil
  const c = mockChara({
    states: {
      '通常': {
        ...mockChara()._master.states['通常'],
        weapon_skills: [
          { parameter: 'Attack', math_type: 'Addition', value: 1000, value_scaling: 0, range: 'Single' },              // stage 5 other Add
          { parameter: 'Enemy_BreakAttack', math_type: 'Multiply', value: 2, value_scaling: 0, range: 'Single' },     // stage 6 Mul
          { parameter: 'Enemy_BreakAttack', math_type: 'Addition', value: 500, value_scaling: 0, range: 'Single' },   // stage 6 Add
        ],
      },
    },
  });
  const slots = [{
    chara: c, tr: { ...mkTr(), level: 250, jukudo: 60 },
  }, null, null];
  const ctx = buildCtx(slots);
  ctx.enemy.bk = true;
  const r = computeStats(c, ctx.team[0].tr, 0, ctx);
  // base 13000
  // stage 5 other Add: + 1000 = 14000
  // stage 6 enemy Mul: × 2 = 28000
  // stage 6 enemy Add: + 500 = 28500
  // stage 7 inline ×3 (enemy.bk gate): × 3 = 85500
  // ceil → 85500
  assert.strictEqual(r.stats['攻撃力'], 85500);
});

// ============================================================
// 12. Stage 3: LP × (step 4 位置、BlazeAttack 之后、其他 Mul 之前)
// ============================================================
test('computeStats: Stage 3 LP × 在 BlazeAttack 后、其他 Mul 前 (普通表 HpCheck)', () => {
  const c = mockChara({
    states: {
      '通常': {
        ...mockChara()._master.states['通常'],
        weapon_skills: [
          { parameter: 'Attack', math_type: 'Addition', value: 1, value_scaling: 0, range: 'Single' },  // stage 5 other Add
        ],
      },
    },
  });
  const slots = [{
    chara: c, tr: { ...mkTr(), level: 250, jukudo: 60, lp: 2 },
  }, null, null];
  const ctx = buildCtx(slots);
  const r = computeStats(c, ctx.team[0].tr, 0, ctx);
  // base 13000
  // stage 3 LP (HpCheck tier 2): × 1.5 = 19500
  // stage 5 other Add: + 1 = 19501
  // ceil → 19501
  assert.strictEqual(r.stats['攻撃力'], 19501);
});

// ============================================================
// 13. computeStatsBlaze: BD 攻击伤害 (LpCheck 表)
// ============================================================
test('computeStatsBlaze: lp=3 残血 → LpCheck ×5.0 (vs computeStats HpCheck ×2.0)', () => {
  const c = mockChara();
  const slots = [{
    chara: c, tr: { ...mkTr(), level: 250, jukudo: 60, lp: 3 },
  }, null, null];
  const ctx = buildCtx(slots);
  const rNormal = computeStats(c, ctx.team[0].tr, 0, ctx);
  const rBlaze = computeStatsBlaze(c, ctx.team[0].tr, 0, ctx);
  // 普通: base 13000 × 2.0 = 26000
  // BD: base 13000 × 5.0 = 65000
  assert.strictEqual(rNormal.stats['攻撃力'], 26000);
  assert.strictEqual(rBlaze.stats['攻撃力'], 65000);
  assert.strictEqual(rNormal._is_blaze, false);
  assert.strictEqual(rBlaze._is_blaze, true);
});

test('computeStatsBlaze: lp=1 + bd_on 不影响表选择 (bd_on 只 toggle bd_skill.effects)', () => {
  const c = mockChara();
  // bd_on 任意值、computeStats 用普通表、computeStatsBlaze 用 LpCheck 表
  const slotsA = [{ chara: c, tr: { ...mkTr(), level: 250, jukudo: 60, lp: 1, bd_on: false } }, null, null];
  const slotsB = [{ chara: c, tr: { ...mkTr(), level: 250, jukudo: 60, lp: 1, bd_on: true } }, null, null];
  const ctxA = buildCtx(slotsA);
  const ctxB = buildCtx(slotsB);
  // computeStats: 不管 bd_on、永远 HpCheck tier 1 = ×1.1
  assert.strictEqual(computeStats(c, ctxA.team[0].tr, 0, ctxA).stats['攻撃力'], 14300);  // 13000 × 1.1
  assert.strictEqual(computeStats(c, ctxB.team[0].tr, 0, ctxB).stats['攻撃力'], 14300);  // 13000 × 1.1
  // computeStatsBlaze: 不管 bd_on、永远 LpCheck tier 1 = ×1.3
  assert.strictEqual(computeStatsBlaze(c, ctxA.team[0].tr, 0, ctxA).stats['攻撃力'], 16900);  // 13000 × 1.3
  assert.strictEqual(computeStatsBlaze(c, ctxB.team[0].tr, 0, ctxB).stats['攻撃力'], 16900);
});

// ============================================================
// 12. Speed (転速)
//     latestRecover = add_acc + (PartnerLevel/100 + 1) × mul_acc × recover
// ============================================================
function _addSpeedSkills(c, skills) {
  const m = c._master;
  m.states['通常'].weapon_skills = skills;
  return c;
}

test('Speed: 无 effect → latestRecover = recover (= base.Speed)', () => {
  const c = mockChara();
  const slots = [{ chara: c, tr: { ...mkTr(), level: 250, jukudo: 60 } }, null, null];
  const ctx = buildCtx(slots);
  const r = computeStats(c, ctx.team[0].tr, 0, ctx);
  // base.Speed = max_speed=22 (lv 满) → latestRecover = 22 (无 soul、partnerFactor=1.0)
  assert.strictEqual(Math.round(r.speed.latestRecover), 22);
});

test('Speed × Mul ×2 → latestRecover = recover × 2', () => {
  const c = _addSpeedSkills(mockChara(), [
    { parameter: 'Speed', math_type: 'Multiply', value: 2.0, range: 'Single' },
  ]);
  const slots = [{ chara: c, tr: { ...mkTr(), level: 250, jukudo: 60 } }, null, null];
  const ctx = buildCtx(slots);
  const r = computeStats(c, ctx.team[0].tr, 0, ctx);
  assert.strictEqual(Math.round(r.speed.latestRecover), 44);  // 22 × 2
});

test('Speed + Add 10 → latestRecover = recover + 10', () => {
  const c = _addSpeedSkills(mockChara(), [
    { parameter: 'Speed', math_type: 'Addition', value: 10, range: 'Single' },
  ]);
  const slots = [{ chara: c, tr: { ...mkTr(), level: 250, jukudo: 60 } }, null, null];
  const ctx = buildCtx(slots);
  const r = computeStats(c, ctx.team[0].tr, 0, ctx);
  assert.strictEqual(Math.round(r.speed.latestRecover), 32);  // 22 + 10
});

test('Speed + partner soul Lv 50 → ×1.5 partnerFactor', () => {
  const c = mockChara();
  const s = mockSoul({ max_level: 50, skills: [] });
  const slots = [{
    chara: c, soul: s,
    tr: { ...mkTr(), level: 250, jukudo: 60, soul_lv: 50 },
  }, null, null];
  const ctx = buildCtx(slots);
  const r = computeStats(c, ctx.team[0].tr, 0, ctx);
  // partnerFactor = 50/100 + 1 = 1.5、latestRecover = 1.5 × 22 = 33
  assert.strictEqual(Math.round(r.speed.latestRecover), 33);
});

test('Speed cooldownFrames = max(1, ceil(6000/latestRecover)) + setFrames=1 ( 条件 B)', () => {
  const c = mockChara();
  const slots = [{ chara: c, tr: { ...mkTr(), level: 250, jukudo: 60 } }, null, null];
  const ctx = buildCtx(slots);
  const r = computeStats(c, ctx.team[0].tr, 0, ctx);
  // base.Speed = 22 → cooldown = ceil(6000/22) = ceil(272.7) = 273fr、setFrames = 1fr (Begin→IsWait set)
  assert.strictEqual(r.speed.cooldownFrames, 273);
  assert.strictEqual(r.speed.setFrames, 1);
});

test('Speed cooldown 下限 1fr (latestRecover ≥ 6000 时 progress 一帧跨 100)', () => {
  const c = _addSpeedSkills(mockChara(), [
    { parameter: 'Speed', math_type: 'Multiply', value: 10000, range: 'Single' },  // 巨大 recover
  ]);
  const slots = [{ chara: c, tr: { ...mkTr(), level: 250, jukudo: 60 } }, null, null];
  const ctx = buildCtx(slots);
  const r = computeStats(c, ctx.team[0].tr, 0, ctx);
  // recover = 22 × 10000 = 220000 ≥ 6000、ceil(6000/220000) = 1、下限 1fr
  assert.strictEqual(r.speed.cooldownFrames, 1);
});

test('Break_Speed gate by HP (HP=50 触发、HP=51 不触发)', () => {
  const c = _addSpeedSkills(mockChara(), [
    { parameter: 'Break_Speed', math_type: 'Multiply', value: 2.0, range: 'Single' },
  ]);
  const slotsHi = [{ chara: c, tr: { ...mkTr(), level: 250, jukudo: 60, hp: 51 } }, null, null];
  const slotsLo = [{ chara: c, tr: { ...mkTr(), level: 250, jukudo: 60, hp: 50 } }, null, null];
  const rHi = computeStats(c, buildCtx(slotsHi).team[0].tr, 0, buildCtx(slotsHi));
  const rLo = computeStats(c, buildCtx(slotsLo).team[0].tr, 0, buildCtx(slotsLo));
  assert.strictEqual(Math.round(rHi.speed.latestRecover), 22);  // 不触发
  assert.strictEqual(Math.round(rLo.speed.latestRecover), 44);  // 触发 ×2
});

// ============================================================
// 13. MotionSpeed (攻速)
//     effective_motion_speed_i = motion_speed_i × boost_mul_acc + boost_add_acc
// ============================================================
// 注: r.motionSpeed = { speeds: [m1, m2, m3], durationsMs: [ms1, ms2, ms3] }
// durationsMs 需 chara state.motion_durations (npc_motions.json)、test mockChara 默认 0、durationsMs 全 0
// 单测只验 speeds (倍率)
test('MotionSpeed: 无 effect → speeds = [m1, m2, m3] 原值', () => {
  const c = mockChara();
  c._master.states['通常'].motion_speed = 4;
  c._master.states['通常'].motion_speed2 = 4;
  c._master.states['通常'].motion_speed3 = 1;
  const slots = [{ chara: c, tr: { ...mkTr(), level: 250, jukudo: 60 } }, null, null];
  const ctx = buildCtx(slots);
  const r = computeStats(c, ctx.team[0].tr, 0, ctx);
  assert.deepStrictEqual(r.motionSpeed.speeds, [4, 4, 1]);
});

test('MotionSpeed × Mul ×1.5 → speeds × 1.5', () => {
  const c = _addSpeedSkills(mockChara(), [
    { parameter: 'MotionSpeed', math_type: 'Multiply', value: 1.5, range: 'Single' },
  ]);
  c._master.states['通常'].motion_speed = 4;
  c._master.states['通常'].motion_speed2 = 4;
  c._master.states['通常'].motion_speed3 = 1;
  const slots = [{ chara: c, tr: { ...mkTr(), level: 250, jukudo: 60 } }, null, null];
  const ctx = buildCtx(slots);
  const r = computeStats(c, ctx.team[0].tr, 0, ctx);
  assert.deepStrictEqual(r.motionSpeed.speeds.map((v) => +v.toFixed(2)), [6, 6, 1.5]);
});

test('MotionSpeed 段下限 2fr (含 +1 register、 条件 A floor)', () => {
  const c = mockChara();
  c._master.states['通常'].motion_speed = 100;   // 巨大 motion_speed → effective < 1fr
  c._master.states['通常'].motion_speed2 = 100;
  c._master.states['通常'].motion_speed3 = 100;
  c._master.states['通常'].motion_durations = [1.3333, 2.2, 3.375];
  const slots = [{ chara: c, tr: { ...mkTr(), level: 250, jukudo: 60 } }, null, null];
  const ctx = buildCtx(slots);
  const r = computeStats(c, ctx.team[0].tr, 0, ctx);
  // 1 + max(1, ceil(dur×60/speed)):
  // ceil(1.3333×60/100)=1 → 1+max(1,1)=2
  // ceil(2.2×60/100)=2 → 1+max(1,2)=3
  // ceil(3.375×60/100)=3 → 1+max(1,3)=4
  assert.deepStrictEqual(r.motionSpeed.durationsFrames, [2, 3, 4]);
});

test('MotionSpeed durationsFrames = 1 + max(1, ceil(dur×60/speed)) ( 条件 A)', () => {
  const c = mockChara();
  c._master.states['通常'].motion_speed = 4;
  c._master.states['通常'].motion_speed2 = 2;
  c._master.states['通常'].motion_speed3 = 1;
  c._master.states['通常'].motion_durations = [1.3333, 2.2, 3.375];   // sec
  const slots = [{ chara: c, tr: { ...mkTr(), level: 250, jukudo: 60 } }, null, null];
  const ctx = buildCtx(slots);
  const r = computeStats(c, ctx.team[0].tr, 0, ctx);
  // 1 + max(1, ceil(dur×60/speed)):
  // 1 + ceil(1.3333×60/4)=1+20=21
  // 1 + ceil(2.2×60/2)=1+66=67
  // 1 + ceil(3.375×60/1)=1+203=204
  assert.deepStrictEqual(r.motionSpeed.durationsFrames, [21, 67, 204]);
});

test('Vitality_MotionSpeed × HP (HP=100 满激活 speeds 大、HP=0 不激活)', () => {
  const c = _addSpeedSkills(mockChara(), [
    { parameter: 'Vitality_MotionSpeed', math_type: 'Multiply', value: 2.0, range: 'Single' },
  ]);
  c._master.states['通常'].motion_speed = 4;
  c._master.states['通常'].motion_speed2 = 4;
  c._master.states['通常'].motion_speed3 = 1;
  const slots100 = [{ chara: c, tr: { ...mkTr(), level: 250, jukudo: 60, hp: 100 } }, null, null];
  const slots0 = [{ chara: c, tr: { ...mkTr(), level: 250, jukudo: 60, hp: 0 } }, null, null];
  const r100 = computeStats(c, buildCtx(slots100).team[0].tr, 0, buildCtx(slots100));
  const r0 = computeStats(c, buildCtx(slots0).team[0].tr, 0, buildCtx(slots0));
  // 公式: mulAcc *= 1 + (value-1) × cf
  // HP=100 cf=1: mulAcc = 1 + (2-1)*1 = 2.0、speeds = [8, 8, 2]
  // HP=0 cf=0: mulAcc = 1 + (2-1)*0 = 1.0、speeds = [4, 4, 1]
  assert.ok(r100.motionSpeed.speeds[0] > r0.motionSpeed.speeds[0], 'HP=100 speeds > HP=0');
  assert.deepStrictEqual(r100.motionSpeed.speeds, [8, 8, 2]);
  assert.deepStrictEqual(r0.motionSpeed.speeds, [4, 4, 1]);
});

// ============================================================
// 14. enemy bar 字段接 stats-calc (element / mode / difficulty / bkRes / advWeapons / guildTitle / emblems / bd_cap)
// ============================================================
// mockChara element_id=1 (火) / weapon_type_id=1 (长剣)
test('enemy element matchup: 火 vs 水 mode=normal → ×0.5 Attack', () => {
  const c = mockChara();
  const slots = [{ chara: c, tr: { ...mkTr(), level: 250, jukudo: 60 } }, null, null];
  const ctx = buildCtx(slots, { enemy: { element: 2, bk: false, mode: 'normal' } });
  const r = computeStats(c, ctx.team[0].tr, 0, ctx);
  // base Attack 13000 × 0.5 = 6500
  assert.strictEqual(r.stats['攻撃力'], 6500);
});

test('enemy element matchup: 火 vs 風 mode=normal → Attack ×2.0、BK 走 EBD 弱点格 ×1.5', () => {
  const c = mockChara();
  const slots = [{ chara: c, tr: { ...mkTr(), level: 250, jukudo: 60 } }, null, null];
  const ctx = buildCtx(slots, { enemy: { element: 3, bk: false, mode: 'normal' } });
  const r = computeStats(c, ctx.team[0].tr, 0, ctx);
  assert.strictEqual(r.stats['攻撃力'], 26000);   // 13000 × 2
  // 1000 × 1.5 × 10 × 0.1f = 1500.0000224 → ceil 1501 (0.1f 加宽成 double 比 0.1 略大、游戏也 +1)
  assert.strictEqual(r.stats['ブレイク力'], 1501);
});

test('EBD 4 格: 弱点 × 敵BK → ×1.8 / ×1.2 / ×1.5 / ×0.1', () => {
  const run = (element, bk) => {
    const c = mockChara();   // 火属性
    const ctx = buildCtx([{ chara: c, tr: { ...mkTr(), level: 250, jukudo: 60 } }, null, null], { enemy: { element, bk, mode: 'normal' } });
    return computeStats(c, ctx.team[0].tr, 0, ctx).stats['ブレイク力'];
  };
  // 風 = 火の弱点 (rate > 1)、水 = 非弱点;base ブレイク力 1000
  assert.strictEqual(run(3, true), Math.ceil(1000 * 1.5 * Math.fround(1.2) * 10 * Math.fround(0.1)));
  assert.strictEqual(run(2, true), Math.ceil(1000 * Math.fround(1.2) * 10 * Math.fround(0.1)));
  assert.strictEqual(run(3, false), Math.ceil(1000 * 1.5 * 10 * Math.fround(0.1)));
  assert.strictEqual(run(2, false), Math.ceil(1000 * Math.fround(0.1)));
  assert.strictEqual(run(2, false), 101, '非弱点・非BK = ×0.1 (+ 0.1f 的 ε → ceil 101)');
  for (const [el, bk, x] of [[3, true, 1.8], [2, true, 1.2], [3, false, 1.5], [2, false, 0.1]]) {
    assert.ok(Math.abs(run(el, bk) - 1000 * x) <= 1, `${el}/${bk} ≈ ×${x}`);
  }
});

test('enemy element matchup: 火 vs 風 mode=guildbattle → ×15.0 Attack', () => {
  const c = mockChara();
  const slots = [{ chara: c, tr: { ...mkTr(), level: 250, jukudo: 60 } }, null, null];
  const ctx = buildCtx(slots, { enemy: { element: 3, bk: false, mode: 'guildbattle', difficulty: 'Normal' } });
  const r = computeStats(c, ctx.team[0].tr, 0, ctx);
  assert.strictEqual(r.stats['攻撃力'], 13000 * 15);  // 195000
});

test('enemy mode=normal 时 difficulty / advWeapons / guildTitle 全 ignored', () => {
  const c = mockChara();
  const slots = [{ chara: c, tr: { ...mkTr(), level: 250, jukudo: 60 } }, null, null];
  const advWeaponsSet = new Set([1]);  // chara weapon_type_id=1
  const ctx = buildCtx(slots, {
    enemy: {
      element: 6, bk: false, mode: 'normal',
      difficulty: 'Hard',                    // 应被忽略
      advantageWeapons: advWeaponsSet,        // 应被忽略
      guildTitle: 999,                        // 应被忽略
    },
    allGuildTitles: [{ id: 999, effects: [{ bunrui: [1], scope: 1, condition: 0, bairitu: 2.0, calc_type: 0 }] }],
  });
  const r = computeStats(c, ctx.team[0].tr, 0, ctx);
  // normal mode 时 element=6 vs 6 K=0 → ×1、bd_cap=0 → 1 + 0 = 1、其他 ignored
  assert.strictEqual(r.stats['攻撃力'], 13000);
});

test('enemy difficulty Hard guildbattle → Attack × 0.1', () => {
  const c = mockChara();
  const slots = [{ chara: c, tr: { ...mkTr(), level: 250, jukudo: 60 } }, null, null];
  const ctx = buildCtx(slots, {
    enemy: { element: 4, bk: false, mode: 'guildbattle', difficulty: 'Hard' },
  });
  const r = computeStats(c, ctx.team[0].tr, 0, ctx);
  // element 火(1) vs 光(4) guildbattle K=0 → ×1.0、difficulty Hard ×0.1
  // 13000 × 1 × 0.1 = 1300
  assert.strictEqual(r.stats['攻撃力'], 1300);
});

test('enemy bk + bkResistance high + guildbattle → 额外 ×2 (合计 ×6)', () => {
  const c = mockChara();
  const slots = [{ chara: c, tr: { ...mkTr(), level: 250, jukudo: 60 } }, null, null];
  const ctxNorm = buildCtx(slots, {
    enemy: { element: 6, bk: true, mode: 'guildbattle', difficulty: 'Normal', bkResistance: 'normal' },
  });
  const ctxHigh = buildCtx(slots, {
    enemy: { element: 6, bk: true, mode: 'guildbattle', difficulty: 'Normal', bkResistance: 'high' },
  });
  // normal: 13000 × 15 (element 6vs6 guildbattle K=3) × 3 (stage 7 inline) = 585000
  // high: 同样 × 额外 ×2 = 1170000
  const rN = computeStats(c, ctxNorm.team[0].tr, 0, ctxNorm);
  const rH = computeStats(c, ctxHigh.team[0].tr, 0, ctxHigh);
  assert.strictEqual(rH.stats['攻撃力'], rN.stats['攻撃力'] * 2);
});

test('bkResistance very_high (極高) 只是标记: 计算同 normal、不带 BK時被ダメ減', () => {
  const c = mockChara();
  const slots = [{ chara: c, tr: { ...mkTr(), level: 250, jukudo: 60 } }, null, null];
  const atk = (enemy) => {
    const ctx = buildCtx(slots, { enemy: { element: 6, bk: true, mode: 'guildbattle', difficulty: 'Normal', ...enemy } });
    return computeStats(c, ctx.team[0].tr, 0, ctx).stats['攻撃力'];
  };
  assert.strictEqual(atk({ bkResistance: 'very_high' }), atk({ bkResistance: 'normal' }));
  assert.strictEqual(atk({ bkResistance: 'very_high', bkDamageCut: true }), atk({ bkResistance: 'normal', bkDamageCut: true }));
});

test('elementMatchupMult normal: 火>風>水>火 三角 ×2 / ×0.5、光闇互克 ×2、無 全 ×1', () => {
  const want = [
    [1, 0.5, 2, 1, 1, 1],
    [2, 1, 0.5, 1, 1, 1],
    [0.5, 2, 1, 1, 1, 1],
    [1, 1, 1, 1, 2, 1],
    [1, 1, 1, 2, 1, 1],
    [1, 1, 1, 1, 1, 1],
  ];
  for (let s = 1; s <= 6; s++)
    for (let t = 1; t <= 6; t++) assert.strictEqual(elementMatchupMult(s, t, 'normal'), want[s - 1][t - 1], `${s}→${t}`);
});

// ギルバト boss 预设 (data/guildbosses.json)
const GUILD_BOSSES =JSON.parse(readFileSync(new URL('../../data/guildbosses.json', import.meta.url), 'utf8'));
const gb = (id) => GUILD_BOSSES.find((b) => b.id === id);

test('guildbosses.json: id = 年月×10+前半1/後半2、name = 年月-前半|後半-boss、七罪王 → guildbattle_special', () => {
  const ids = GUILD_BOSSES.map((b) => b.id);
  assert.strictEqual(new Set(ids).size, ids.length);
  assert.deepStrictEqual(ids, [...ids].sort((a, b) => b - a));
  for (const b of GUILD_BOSSES) {
    const m = b.name.match(/^(\d{4})-(\d{2})-(前半|後半)-(.+)$/);
    assert.ok(m, b.name);
    assert.strictEqual(b.id, +(m[1] + m[2]) * 10 + (m[3] === '前半' ? 1 : 2), b.name);
    assert.strictEqual(m[4], b.boss, b.name);
    assert.strictEqual(b.mode, b.boss.startsWith('"七罪王"') ? 'guildbattle_special' : 'guildbattle', b.name);
  }
});

test('guildbosses.json: negative_value × element_cut 跟 element_rule 对应的硬编码表一致 (flat = 全 15)', () => {
  for (const b of GUILD_BOSSES) {
    for (let s = 1; s <= 6; s++) {
      const want = b.element_rule === 'flat' ? 15
        : elementMatchupMult(s, b.element, b.element_rule === 'seven' ? 'guildbattle_special' : 'guildbattle');
      assert.strictEqual(guildBossElementMult(b, s), want, `${b.name} 属性${s}`);
    }
  }
  assert.strictEqual(gb(2026102).element_rule, 'flat');
  assert.strictEqual(gb(2026102).bk_damage_scale, BK_DAMAGE_CUT_MULT);
  assert.ok(GUILD_BOSSES.every((b) => [1, BK_DAMAGE_CUT_MULT].includes(b.bk_damage_scale)));
  assert.strictEqual(gb(2026041).combo_cap, 44);
  assert.strictEqual(gb(2026091).bk_resistance, 'high');
  // 極高 = 技能里有「ブレイク時の被ダメージを大幅減」,只有 2026-10 後半 ルークスリア
  assert.deepStrictEqual(GUILD_BOSSES.filter((b) => b.bk_resistance === 'very_high').map((b) => b.id), [2026102]);
  assert.ok(GUILD_BOSSES.every((b) => ['normal', 'high', 'very_high'].includes(b.bk_resistance)));
  assert.deepStrictEqual(gb(2026092).advantage_weapons, [1, 8, 11]);
  // 2022 早期有利武器写在行動パターン「種別【長剣・杖棒・戦斧・大鎌】…被ダメージが上昇」
  assert.deepStrictEqual(gb(2022051).advantage_weapons, [1, 4, 7, 12]);
});

test('activeGuildBoss: 选了 boss 且 boss.mode 与当前副本一致才生效', () => {
  assert.strictEqual(activeGuildBoss({ mode: 'guildbattle_special', guildBoss: 2026102 }, GUILD_BOSSES), gb(2026102));
  assert.strictEqual(activeGuildBoss({ mode: 'guildbattle', guildBoss: 2026092 }, GUILD_BOSSES), gb(2026092));
  assert.strictEqual(activeGuildBoss({ mode: 'guildbattle_special', guildBoss: null }, GUILD_BOSSES), null);
  assert.strictEqual(activeGuildBoss({ mode: 'guildbattle', guildBoss: 2026102 }, GUILD_BOSSES), null);
  assert.strictEqual(activeGuildBoss({ mode: 'guildbattle_special', guildBoss: 2026092 }, GUILD_BOSSES), null);
  assert.strictEqual(activeGuildBoss({ mode: 'guildbattle', guildBoss: 1 }, GUILD_BOSSES), null);
});

test('七罪王 boss: ルークスリア 火 ×15、BK時被ダメ減 BK ×3×0.07;「-」回到硬编码表 (火 vs 無 ×0.01、无 ×0.07)', () => {
  const c = mockChara();
  const slots = [{ chara: c, tr: { ...mkTr(), level: 250, jukudo: 60 } }, null, null];
  const atk = (enemy) => {
    const ctx = buildCtx(slots, {
      allGuildBosses: GUILD_BOSSES,
      enemy: { element: 6, mode: 'guildbattle_special', difficulty: 'Normal', bkResistance: 'normal', ...enemy },
    });
    return computeStats(c, ctx.team[0].tr, 0, ctx).stats;
  };
  assert.strictEqual(atk({ bk: false, guildBoss: 2026102 })['攻撃力'], 13000 * 15);
  assert.ok(Math.abs(atk({ bk: true, guildBoss: 2026102, bkDamageCut: true })['攻撃力'] - 13000 * 15 * 3 * 0.07) <= 1);
  const plain = atk({ bk: true, guildBoss: null })['攻撃力'];
  assert.ok(Math.abs(plain - 13000 * 0.01 * 3) <= 1, `「-」 ${plain}`);
  // ブレイク力 (base 1000):ルークスリア 下火属性也算弱点 (×1.5)、「-」时非弱点 (×0.1)
  assert.ok(Math.abs(atk({ bk: false, guildBoss: 2026102 })['ブレイク力'] - 1500) <= 1);
  assert.ok(Math.abs(atk({ bk: false, guildBoss: null })['ブレイク力'] - 100) <= 1);
});

test('七罪王 boss: グーラ (光) 闇 ×15、火 ×0.01、BK 不乘 0.07', () => {
  const run = (elem, bk) => {
    const c = mockChara({ element_id: elem });
    const slots = [{ chara: c, tr: { ...mkTr(), level: 250, jukudo: 60 } }, null, null];
    const ctx = buildCtx(slots, {
      allGuildBosses: GUILD_BOSSES,
      enemy: { element: 4, bk, mode: 'guildbattle_special', difficulty: 'Normal', bkResistance: 'normal', guildBoss: 2026041 },
    });
    return computeStats(c, ctx.team[0].tr, 0, ctx).stats['攻撃力'];
  };
  assert.strictEqual(run(5, false), 13000 * 15);
  assert.ok(Math.abs(run(1, false) - 130) <= 1);
  assert.strictEqual(run(5, true), 13000 * 15 * 3);
});

test('enemy bkDamageCut: bk + guild 才 ×0.07 (不依赖 boss);普通副本 / 非 BK 不乘', () => {
  const c = mockChara();
  const slots = [{ chara: c, tr: { ...mkTr(), level: 250, jukudo: 60 } }, null, null];
  const atk = (enemy) => {
    const ctx = buildCtx(slots, { enemy: { element: 6, difficulty: 'Normal', bkResistance: 'normal', ...enemy } });
    return computeStats(c, ctx.team[0].tr, 0, ctx).stats['攻撃力'];
  };
  for (const mode of ['guildbattle', 'guildbattle_special', 'normal']) {
    const off = atk({ mode, bk: true, bkDamageCut: false });
    const on = atk({ mode, bk: true, bkDamageCut: true });
    if (mode === 'normal') assert.strictEqual(on, off, mode);
    else assert.ok(Math.abs(on - off * BK_DAMAGE_CUT_MULT) <= 1, `${mode} ${on} ${off}`);
    assert.strictEqual(atk({ mode, bk: false, bkDamageCut: true }), atk({ mode, bk: false, bkDamageCut: false }), mode);
  }
});

test('enemy advantageWeapons (chara weapon ∈ set) + guildbattle → Attack × 2.0', () => {
  const c = mockChara();
  const slots = [{ chara: c, tr: { ...mkTr(), level: 250, jukudo: 60 } }, null, null];
  const ctxNo = buildCtx(slots, {
    enemy: { element: 6, bk: false, mode: 'guildbattle', difficulty: 'Normal', advantageWeapons: new Set([99]) },
  });
  const ctxYes = buildCtx(slots, {
    enemy: { element: 6, bk: false, mode: 'guildbattle', difficulty: 'Normal', advantageWeapons: new Set([1]) },
  });
  const rNo = computeStats(c, ctxNo.team[0].tr, 0, ctxNo);
  const rYes = computeStats(c, ctxYes.team[0].tr, 0, ctxYes);
  assert.strictEqual(rYes.stats['攻撃力'], rNo.stats['攻撃力'] * 2);
});

test('enemy bd_cap=4 → Attack × 1.5 (1 + floor(4/2)×0.25)', () => {
  const c = mockChara();
  const slots = [{ chara: c, tr: { ...mkTr(), level: 250, jukudo: 60 } }, null, null];
  const ctx0 = buildCtx(slots, { enemy: { element: 6, bk: false, mode: 'normal', bd_cap: 0 } });
  const ctx4 = buildCtx(slots, { enemy: { element: 6, bk: false, mode: 'normal', bd_cap: 4 } });
  const r0 = computeStats(c, ctx0.team[0].tr, 0, ctx0);
  const r4 = computeStats(c, ctx4.team[0].tr, 0, ctx4);
  assert.strictEqual(r0.stats['攻撃力'], 13000);
  assert.strictEqual(r4.stats['攻撃力'], 19500);   // 13000 × 1.5
});

test('enemy bd_cap=4.5 → 跟 bd_cap=4 同倍率 (floor 公式 floor(4.5/2)=2)', () => {
  const c = mockChara();
  const slots = [{ chara: c, tr: { ...mkTr(), level: 250, jukudo: 60 } }, null, null];
  const ctx = buildCtx(slots, { enemy: { element: 6, bk: false, mode: 'normal', bd_cap: 4.5 } });
  const r = computeStats(c, ctx.team[0].tr, 0, ctx);
  // floor(4.5/2) = 2、1 + 2×0.25 = 1.5、13000 × 1.5 = 19500
  assert.strictEqual(r.stats['攻撃力'], 19500);
});

test('enemy guildTitle effects[] (guildbattle) → Attack ×1.5', () => {
  const c = mockChara();
  const slots = [{ chara: c, tr: { ...mkTr(), level: 250, jukudo: 60 } }, null, null];
  const ctx = buildCtx(slots, {
    enemy: { element: 6, bk: false, mode: 'guildbattle', difficulty: 'Normal', guildTitle: 100 },
    allGuildTitles: [{
      id: 100, name: 'test',
      effects: [{ bunrui: [1], scope: 1, condition: 0, bairitu: 1.5, calc_type: 0 }],
    }],
  });
  const r = computeStats(c, ctx.team[0].tr, 0, ctx);
  // element 火(1) vs 無(6) guildbattle K=2 → ×10、guildTitle Attack Mul ×1.5
  // 13000 × 10 × 1.5 = 195000
  assert.strictEqual(r.stats['攻撃力'], 195000);
});

test('emblem guild_only=false 在 mode=normal 时也生效 (全局)', () => {
  const c = mockChara();
  const slots = [{ chara: c, tr: { ...mkTr(), level: 250, jukudo: 60 } }, null, null];
  const ctx = buildCtx(slots, {
    enemy: {
      element: 6, bk: false, mode: 'normal',
      emblems: [{ id: 200, level: 25 }, null, null, null],
    },
    allGuildEmblems: [{
      id: 200, name: 'test', guild_only: false, rarity: 1,  // rarity=1 lvMax=25
      effects: [{ bunrui: [1], scope: 1, condition: 0, bairitu: 1.0625, calc_type: 0 }],
    }],
  });
  const r = computeStats(c, ctx.team[0].tr, 0, ctx);
  // bairitu lv=25 max=25 → 1.0625 (满级)、Attack Mul × 1.0625
  assert.strictEqual(r.stats['攻撃力'], Math.ceil(13000 * 1.0625));
});

test('emblem guild_only=true 在 mode=normal 时不生效', () => {
  const c = mockChara();
  const slots = [{ chara: c, tr: { ...mkTr(), level: 250, jukudo: 60 } }, null, null];
  const emblem = {
    id: 200, name: 'test', guild_only: true, rarity: 1,
    effects: [{ bunrui: [1], scope: 1, condition: 0, bairitu: 2.0, calc_type: 0 }],
  };
  const ctxN = buildCtx(slots, {
    enemy: { element: 6, bk: false, mode: 'normal', emblems: [{ id: 200, level: 25 }, null, null, null] },
    allGuildEmblems: [emblem],
  });
  const ctxG = buildCtx(slots, {
    enemy: { element: 6, bk: false, mode: 'guildbattle', difficulty: 'Normal', emblems: [{ id: 200, level: 25 }, null, null, null] },
    allGuildEmblems: [emblem],
  });
  const rN = computeStats(c, ctxN.team[0].tr, 0, ctxN);
  const rG = computeStats(c, ctxG.team[0].tr, 0, ctxG);
  // normal mode: emblem 不生效、Attack = 13000 (element 火 vs 無 K=0)
  assert.strictEqual(rN.stats['攻撃力'], 13000);
  // guildbattle: element 火(1) vs 無(6) K=2 → ×10 + emblem Attack ×2 = 13000 × 10 × 2 = 260000
  assert.strictEqual(rG.stats['攻撃力'], 260000);
});

test('emblem level scaling 中间值 → 线性插值 bairitu', () => {
  const c = mockChara();
  const slots = [{ chara: c, tr: { ...mkTr(), level: 250, jukudo: 60 } }, null, null];
  const emblem = {
    id: 200, name: 'test', guild_only: false, rarity: 1,  // lvMax=25
    effects: [{ bunrui: [1], scope: 1, condition: 0, bairitu: 1.50, calc_type: 0 }],  // 满级 ×1.5
  };
  // lv 13 (中点)、bairitu_eff = (1.5-1) × (13-1) / (25-1) + 1 = 0.5 × 12 / 24 + 1 = 1.25
  const ctx = buildCtx(slots, {
    enemy: { element: 6, bk: false, mode: 'normal', emblems: [{ id: 200, level: 13 }, null, null, null] },
    allGuildEmblems: [emblem],
  });
  const r = computeStats(c, ctx.team[0].tr, 0, ctx);
  assert.strictEqual(r.stats['攻撃力'], Math.ceil(13000 * 1.25));   // 16250
});

// ============================================================
// 15. BlazeGaugeMaxLevel → bdCapMax (wiki main:js/stats-calc.js L444-449)
//     bdCapMax = max(9, floor((10 + Σadd) × (1 + Σmul)) - 1)
// ============================================================
test('bdCapMax: 无 BlazeGaugeMaxLevel skill → 默认 9', () => {
  const c = mockChara();
  const slots = [{ chara: c, tr: { ...mkTr(), level: 250, jukudo: 60 } }, null, null];
  const ctx = buildCtx(slots);
  const r = computeStats(c, ctx.team[0].tr, 0, ctx);
  assert.strictEqual(r.bdCapMax, 9);
});

test('bdCapMax: chara skill BlazeGaugeMaxLevel Add +13 → floor((9+13)×1) = 22 (chara 1658 实测)', () => {
  const c = mockChara();
  c._master.states['通常'].weapon_skills = [
    { id: 90002, name: 'Masterpiece', parameter: 'BlazeGaugeMaxLevel', math_type: 'Addition', value: 13, range: 'Single' },
  ];
  const slots = [{ chara: c, tr: { ...mkTr(), level: 250, jukudo: 60 } }, null, null];
  const ctx = buildCtx(slots);
  const r = computeStats(c, ctx.team[0].tr, 0, ctx);
  // (9 + 13) × 1 = 22、floor 22
  assert.strictEqual(r.bdCapMax, 22);
});

test('bdCapMax: chara skill BlazeGaugeMaxLevel Mul ×1.5 → floor(9×1.5) = 13', () => {
  const c = mockChara();
  c._master.states['通常'].weapon_skills = [
    { id: 90003, name: 'test', parameter: 'BlazeGaugeMaxLevel', math_type: 'Multiply', value: 1.5, range: 'Single' },
  ];
  const slots = [{ chara: c, tr: { ...mkTr(), level: 250, jukudo: 60 } }, null, null];
  const ctx = buildCtx(slots);
  const r = computeStats(c, ctx.team[0].tr, 0, ctx);
  // (9 + 0) × 1.5 = 13.5、floor 13
  assert.strictEqual(r.bdCapMax, 13);
});

test('bdCapMax: Mul + Add 组合 → floor((9+5)×1.5) = 21', () => {
  const c = mockChara();
  c._master.states['通常'].weapon_skills = [
    { id: 1, parameter: 'BlazeGaugeMaxLevel', math_type: 'Addition', value: 5, range: 'Single' },
    { id: 2, parameter: 'BlazeGaugeMaxLevel', math_type: 'Multiply', value: 1.5, range: 'Single' },
  ];
  const slots = [{ chara: c, tr: { ...mkTr(), level: 250, jukudo: 60 } }, null, null];
  const ctx = buildCtx(slots);
  const r = computeStats(c, ctx.team[0].tr, 0, ctx);
  // (9 + 5) × 1.5 = 21、floor 21
  assert.strictEqual(r.bdCapMax, 21);
});

test('bdCapMax: 负 buff (Mul ×0.5) 不能掉破 9 默认 (max(9, _) 保底)', () => {
  const c = mockChara();
  c._master.states['通常'].weapon_skills = [
    { id: 1, parameter: 'BlazeGaugeMaxLevel', math_type: 'Multiply', value: 0.5, range: 'Single' },  // 减半
  ];
  const slots = [{ chara: c, tr: { ...mkTr(), level: 250, jukudo: 60 } }, null, null];
  const ctx = buildCtx(slots);
  const r = computeStats(c, ctx.team[0].tr, 0, ctx);
  // (9 + 0) × 0.5 = 4.5、floor 4、max(9, 4) = 9
  assert.strictEqual(r.bdCapMax, 9);
});

// ============================================================
// 16. 初始 BlazeGauge (chara skill parameter=BlazeGauge、mode 1 直接 / mode 2 队伍属性 count)
// ============================================================
test('initialBlazeGauge mode 1 (target_element_id=0): chara 装 skill +100 → +1 gauge', () => {
  const c = mockChara();
  c._master.states['通常'].weapon_skills = [
    { id: 92501, parameter: 'BlazeGauge', math_type: 'Addition', value: 100, range: 'Single', target_element_id: 0 },
  ];
  const slots = [{ chara: c, tr: { ...mkTr(), level: 250, jukudo: 60 } }, null, null];
  const ctx = buildCtx(slots);
  const r = computeStats(c, ctx.team[0].tr, 0, ctx);
  assert.strictEqual(r.initialBlazeGauge, 100);
  assert.strictEqual(r.initialBdCap, 1);
});

test('initialBlazeGauge mode 2 (target_element_id=1): 队伍 3 火 chara × 150 = 450 → 4.5 gauge (不 floor)', () => {
  const c1 = mockChara({ id: 1001, element_id: 1 });   // 火
  c1._master.states['通常'].weapon_skills = [
    { id: 80598, parameter: 'BlazeGauge', math_type: 'Addition', value: 150, range: 'All', target_element_id: 1 },
  ];
  const c2 = mockChara({ id: 1002, element_id: 1 });   // 火 (空 skill)
  c2._master.states['通常'].weapon_skills = [];
  const c3 = mockChara({ id: 1003, element_id: 1 });   // 火 (空 skill)
  c3._master.states['通常'].weapon_skills = [];
  const slots = [
    { chara: c1, tr: { ...mkTr(), level: 250, jukudo: 60 } },
    { chara: c2, tr: { ...mkTr(), level: 250, jukudo: 60 } },
    { chara: c3, tr: { ...mkTr(), level: 250, jukudo: 60 } },
  ];
  const ctx = buildCtx(slots);
  const r = computeStats(c1, ctx.team[0].tr, 0, ctx);
  // mode 2: 3 火 chara × 150 = 450
  assert.strictEqual(r.initialBlazeGauge, 450);
  assert.strictEqual(r.initialBdCap, 4.5);  // 不 floor、保留小数
});

test('initialBlazeGauge mode 2: 队伍只 1 火 (其他水) → 150 × 1 = 150 → 1 gauge', () => {
  const c1 = mockChara({ id: 1001, element_id: 1 });   // 火
  c1._master.states['通常'].weapon_skills = [
    { id: 80598, parameter: 'BlazeGauge', math_type: 'Addition', value: 150, range: 'All', target_element_id: 1 },
  ];
  const c2 = mockChara({ id: 1002, element_id: 2 });   // 水
  c2._master.states['通常'].weapon_skills = [];
  const slots = [
    { chara: c1, tr: { ...mkTr(), level: 250, jukudo: 60 } },
    { chara: c2, tr: { ...mkTr(), level: 250, jukudo: 60 } },
    null,
  ];
  const ctx = buildCtx(slots);
  const r = computeStats(c1, ctx.team[0].tr, 0, ctx);
  // mode 2: 只 1 火 (c1 自己)、150 × 1 = 150
  assert.strictEqual(r.initialBlazeGauge, 150);
  assert.strictEqual(r.initialBdCap, 1.5);   // 150/100 = 1.5、不 floor
});

test('initialBlazeGauge mode 1 + mode 2 混合: +100 (mode 1) + 2×150 (mode 2、2 火) = 400', () => {
  const c1 = mockChara({ id: 1001, element_id: 1 });
  c1._master.states['通常'].weapon_skills = [
    { id: 92501, parameter: 'BlazeGauge', math_type: 'Addition', value: 100, range: 'Single', target_element_id: 0 },
    { id: 80598, parameter: 'BlazeGauge', math_type: 'Addition', value: 150, range: 'All', target_element_id: 1 },
  ];
  const c2 = mockChara({ id: 1002, element_id: 1 });
  c2._master.states['通常'].weapon_skills = [];
  const slots = [
    { chara: c1, tr: { ...mkTr(), level: 250, jukudo: 60 } },
    { chara: c2, tr: { ...mkTr(), level: 250, jukudo: 60 } },
    null,
  ];
  const ctx = buildCtx(slots);
  const r = computeStats(c1, ctx.team[0].tr, 0, ctx);
  // mode 1: 100、mode 2: 2 火 × 150 = 300、合 400
  assert.strictEqual(r.initialBlazeGauge, 400);
  assert.strictEqual(r.initialBdCap, 4);  // 400/100=4 整数、无小数
});

test('initialBlazeGauge 无 BlazeGauge skill → 0', () => {
  const c = mockChara();
  const slots = [{ chara: c, tr: { ...mkTr(), level: 250, jukudo: 60 } }, null, null];
  const ctx = buildCtx(slots);
  const r = computeStats(c, ctx.team[0].tr, 0, ctx);
  assert.strictEqual(r.initialBlazeGauge, 0);
  assert.strictEqual(r.initialBdCap, 0);
});

// ============================================================
// 17. BlazeGaugePointRate pipeline ( 单一公式)
//   pts[i] = floor(100 × F) (i<9)、floor(100 × (1.4 × k) × F) (i≥9、k = i−8)
//   F = Π 魔剣 skill × Π (魂 value × soulMultiplier(rarity, lv))
// ============================================================
test('blazeGaugePoints: 无 rate skill → 基表 (F=1)', () => {
  const c = mockChara();
  const slots = [{ chara: c, tr: { ...mkTr(), level: 250, jukudo: 60 } }, null, null];
  const ctx = buildCtx(slots);
  const r = computeStats(c, ctx.team[0].tr, 0, ctx);
  assert.strictEqual(r.blazeGaugePoints[0], 100);
  assert.strictEqual(r.blazeGaugePoints[9], 140);   // 生长段起点
  assert.strictEqual(r.blazeGaugePoints[11], 419);  // 1.4 × 3 = 4.1999… 的 IEEE 误差、floor 后比 420 少 1
});

test('blazeGaugePoints: 单一公式的基表 == 力試し 实测的 61 项', () => {
  //  的实测数组 (F = 1)
  const measured = [
    100, 100, 100, 100, 100, 100, 100, 100, 100, 140, 280, 419, 560, 700, 839, 979, 1120, 1260, 1400, 1539,
    1679, 1820, 1959, 2100, 2240, 2379, 2520, 2660, 2800, 2940, 3079, 3219, 3359, 3500, 3640, 3779, 3919, 4059,
    4200, 4340, 4480, 4620, 4759, 4900, 5040, 5180, 5320, 5459, 5600, 5740, 5880, 6020, 6159, 6299, 6439, 6580,
    6719, 6859, 7000, 7139, 7280,
  ];
  assert.deepStrictEqual(computeBlazeGaugePoints(1, []), measured);
});

test('blazeGaugePoints: 魂的 L(level) = soulMultiplier (5★ Lv50 → ×1.5、不再恒 ×1.01)', () => {
  const pts = computeBlazeGaugePoints(1, [{ value: 0.25, lv: 50, rarity: 5 }]);
  assert.strictEqual(pts[0], Math.floor(100 * 0.25 * 1.5));
  assert.strictEqual(pts[9], Math.floor(100 * 1.4 * 0.25 * 1.5));
});

test('blazeGaugePoints: 只 chara skill Mul ×0.5 → 基表 × 0.5、floor', () => {
  const c = mockChara();
  c._master.states['通常'].weapon_skills = [
    { id: 80440, parameter: 'BlazeGaugePointRate', math_type: 'Multiply', value: 0.5, range: 'Single' },
  ];
  const slots = [{ chara: c, tr: { ...mkTr(), level: 250, jukudo: 60 } }, null, null];
  const ctx = buildCtx(slots);
  const r = computeStats(c, ctx.team[0].tr, 0, ctx);
  // floor(100×0.5)=50、floor(140×0.5)=70、floor(100×4.1999…×0.5)=209
  assert.strictEqual(r.blazeGaugePoints[0], 50);
  assert.strictEqual(r.blazeGaugePoints[9], 70);
  assert.strictEqual(r.blazeGaugePoints[11], 209);
});

test('blazeGaugePoints: soul rate skill ×0.25 (Lv1 → L=1.01)', () => {
  const c = mockChara();
  const soul = mockSoul({
    skills: [{ id: 1, parameter: 'BlazeGaugePointRate', math_type: 'Multiply', value: 0.25, range: 'Single' }],
  });
  const slots = [{ chara: c, soul, tr: { ...mkTr(), level: 250, jukudo: 60, soul_lv: 1 } }, null, null];
  const ctx = buildCtx(slots);
  const r = computeStats(c, ctx.team[0].tr, 0, ctx);
  // i=11 → 100 × 4.1999… × 0.25 × 1.01 = 106.05 → floor 106 (F 带 1.01、IEEE 的 −ε 不再落到整数边界上)
  assert.strictEqual(r.blazeGaugePoints[11], Math.floor(420 * 0.25 * 1.01));
  // i=0: 100 × 0.2525 = 25.25 → floor 25
  assert.strictEqual(r.blazeGaugePoints[0], 25);
});

test('initialBdCap: cumsum 反查 totalGauge > 900 时不再是 /100 (Lv 10+ 阈值变 140/280/...)', () => {
  const c = mockChara();
  // 加 12 个 BlazeGauge skill 各 +100 = 1200 BlazeGauge points
  c._master.states['通常'].weapon_skills = Array.from({ length: 12 }, (_, i) => ({
    id: 1000 + i, parameter: 'BlazeGauge', math_type: 'Addition', value: 100, range: 'Single', target_element_id: 0,
  }));
  const slots = [{ chara: c, tr: { ...mkTr(), level: 250, jukudo: 60 } }, null, null];
  const ctx = buildCtx(slots);
  const r = computeStats(c, ctx.team[0].tr, 0, ctx);
  // 基表 cum=[100,200,...,900 (i=8),1040 (i=9),1320 (i=10),...]
  // totalGauge=1200 在 cum[9]=1040 和 cum[10]=1320 之间
  // bd_cap = 10 + (1200-1040)/280 = 10 + 0.5714... ≈ 10.571
  assert.strictEqual(r.initialBlazeGauge, 1200);
  // bd_cap 应≈ 10.57、不是 1200/100=12
  assert.ok(r.initialBdCap > 10 && r.initialBdCap < 11, `expected 10..11、got ${r.initialBdCap}`);
});

test('blazeGaugePoints: chara ×0.5 + soul ×0.5 混合 → F = 0.5 × 0.5 × 1.01', () => {
  const c = mockChara();
  c._master.states['通常'].weapon_skills = [
    { id: 1, parameter: 'BlazeGaugePointRate', math_type: 'Multiply', value: 0.5, range: 'Single' },
  ];
  const soul = mockSoul({
    skills: [{ id: 2, parameter: 'BlazeGaugePointRate', math_type: 'Multiply', value: 0.5, range: 'Single' }],
  });
  const slots = [{ chara: c, soul, tr: { ...mkTr(), level: 250, jukudo: 60, soul_lv: 1 } }, null, null];
  const ctx = buildCtx(slots);
  const r = computeStats(c, ctx.team[0].tr, 0, ctx);
  // i=0: 100 × 0.5 × 0.5 × 1.01 = 25.25 → floor 25
  assert.strictEqual(r.blazeGaugePoints[0], 25);
  // i=9: 140 × 0.2525 = 35.35 → floor 35
  assert.strictEqual(r.blazeGaugePoints[9], 35);
});

// ============================================================
// 倍率 round5 (2026-06-20): 所有 Multiply 倍率计算前先四舍五入到 5 位小数
// ============================================================
test('倍率 round5: Multiply 1.894815 → 用 1.89482 (DamageLimit floor×2^31 放大可见)', () => {
  // DamageLimit = floor((2^31-1) × Π倍率)、base 巨大 + floor 不 ceil → 5 位舍入差异可观测
  const c = mockChara({
    states: {
      '通常': {
        ...mockChara()._master.states['通常'],
        weapon_skills: [
          { parameter: 'DamageLimitBreak', math_type: 'Multiply', value: 1.894815, value_scaling: 0, range: 'Single' },
        ],
      },
    },
  });
  const ctx = buildCtx([{ chara: c, tr: { ...mkTr(), level: 250, jukudo: 60 } }, null, null]);
  const r = computeStats(c, ctx.team[0].tr, 0, ctx);
  const DEFAULT = 2147483647;
  assert.strictEqual(r.damageLimit, Math.floor(DEFAULT * 1.89482));       // round5 后
  assert.notStrictEqual(r.damageLimit, Math.floor(DEFAULT * 1.894815));   // ≠ 未 round 的全精度
});

// ============================================================
// bd_skill 战斗时生效 → server-fold 顺序排最后 (2026-06-20)
// ============================================================
test('orderServerFold: bd_skill 排在所有 buff 最后 (战斗时生效、在 魂/bg/结晶 之后)', () => {
  const mk = (src, slot = 0) => ({ _source: src, _src_slot: slot, base_parameter: 'HitCount' });
  const list = [mk('bd_skill'), mk('chara_skill'), mk('soul'), mk('crystal'), mk('bg'), mk('omoide')];
  const ordered = orderServerFold(list, 0);
  assert.strictEqual(ordered[ordered.length - 1]._source, 'bd_skill', 'bd 必须是最后一个');
  const bdIdx = ordered.findIndex((e) => e._source === 'bd_skill');
  for (const s of ['soul', 'bg', 'crystal', 'chara_skill', 'omoide']) {
    assert.ok(ordered.findIndex((e) => e._source === s) < bdIdx, `${s} 应排在 bd 之前`);
  }
});

// ============================================================
// MP rate: 攻撃力/ブレイク力 × rate
// ============================================================
test('mpRate: ratio≥0.5→1、ratio 0→1/21、null→满、maxMp 0→1', () => {
  assert.strictEqual(mpRate(null, 230), 1);            // null = 满 (默认)
  assert.strictEqual(mpRate(230, 230), 1);             // ratio 1
  assert.strictEqual(mpRate(115, 230), 1);             // ratio 0.5 边界
  assert.ok(Math.abs(mpRate(0, 230) - 1 / 21) < 1e-9);  // ratio 0 → 1/21 (旧 have_mp=false)
  assert.ok(Math.abs(mpRate(57.5, 230) - (1 - (20 / 21) * Math.sqrt(0.5))) < 1e-9); // ratio 0.25
  assert.strictEqual(mpRate(100, 0), 1);               // 无 mp 数据 → 1
});

// ============================================================
// 専属条件 override (mp_not_full) + Rise_AttackRate 放大器 (2026-06-23)
// ============================================================
function _charaWithSkills(skills, over = {}) {
  const c = mockChara(over);
  c._master.states['通常'].weapon_skills = skills;
  return c;
}

test('skill override: 気高き悪食 (60009) Attack×3 — MP 満→不生效 / 未満→×3', () => {
  const skill = { id: 60009, parameter: 'Attack', math_type: 'Multiply', value: 3.0, value_scaling: 0, range: 'Single' };
  const build = (mp) => {
    const c = _charaWithSkills([{ ...skill }], { mp: 100 });
    const tr = mkTr(); tr.mp = mp; tr.hp = 100;
    return buildCtx([{ chara: c, tr }]);
  };
  const cFull = build(100); // 満
  const eFull = collectEffects(cFull.team, 0, cFull).filter((e) => e._source === 'chara_skill' && e.base_parameter === 'Attack');
  assert.strictEqual(eFull.length, 0, 'MP 満 → 気高き悪食 不生效');
  const cLow = build(50); // 未満 (ratio 0.5、mpRate 不罚但本技能触发)
  const eLow = collectEffects(cLow.team, 0, cLow).filter((e) => e._source === 'chara_skill' && e.base_parameter === 'Attack');
  assert.strictEqual(eLow.length, 1);
  assert.strictEqual(eLow[0].value, 3.0, 'MP 未満 → ×3');
});

test('Rise_AttackRate (80004) 放大 chara_skill Attack ×1.2 → ×3.0 (倍率直接 ×2.5)', () => {
  const c = _charaWithSkills([
    { id: 80004, parameter: 'Rise_AttackRate', math_type: 'Multiply', value: 2.5, value_scaling: 0, range: 'Single' },
    { id: 88888, parameter: 'Attack', math_type: 'Multiply', value: 1.2, value_scaling: 0, range: 'Single' },
  ]);
  const ctx = buildCtx([{ chara: c, tr: mkTr() }]);
  const atk = collectEffects(ctx.team, 0, ctx).filter((e) => e._source === 'chara_skill' && e.parameter === 'Attack');
  assert.strictEqual(atk.length, 1);
  assert.ok(Math.abs(atk[0].value - 3.0) < 1e-9, '1.2 × 2.5 = 3.0');
});

test('Rise_AttackRate 控制组: 无 Rise → Attack 不放大 (×1.2)', () => {
  const c = _charaWithSkills([
    { id: 88888, parameter: 'Attack', math_type: 'Multiply', value: 1.2, value_scaling: 0, range: 'Single' },
  ]);
  const ctx = buildCtx([{ chara: c, tr: mkTr() }]);
  const atk = collectEffects(ctx.team, 0, ctx).filter((e) => e._source === 'chara_skill' && e.parameter === 'Attack');
  assert.ok(Math.abs(atk[0].value - 1.2) < 1e-9);
});

// ============================================================
// soul weapon_base_id — 装备者(source)门槛、range=All 全队吃 (2026-06-24)
// ============================================================
test('soul weapon_base_id (All): 门槛判装备者、队友也吃 / 装备者不符 → 全员不吃', () => {
  const soulSkill = { id: 99001, parameter: 'Attack', math_type: 'Multiply', value: 1.13, range: 'All', weapon_base_id: 1551 };
  const soul = mockSoul({ skills: [soulSkill] });
  // slot0 装 シュレディンガー(1551) + 该 soul、slot1 队友是别的魔剣(1002)
  const ctxHit = buildCtx([
    { chara: mockChara({ id: 1551 }), soul, tr: mkTr() },
    { chara: mockChara({ id: 1002 }), tr: mkTr() },
    null,
  ]);
  const eMate = collectEffects(ctxHit.team, 1, ctxHit).filter((e) => e._source === 'soul' && e.parameter === 'Attack');
  assert.strictEqual(eMate.length, 1, '装备者=1551 → range=All 队友(slot1)也吃到');
  // 装备者≠1551 (soul 挂在 1003 身上)、即使队友恰好是 1551 → 不激活 (旧实现会误判 target)
  const ctxMiss = buildCtx([
    { chara: mockChara({ id: 1003 }), soul, tr: mkTr() },
    { chara: mockChara({ id: 1551 }), tr: mkTr() },
    null,
  ]);
  const eMate2 = collectEffects(ctxMiss.team, 1, ctxMiss).filter((e) => e._source === 'soul' && e.parameter === 'Attack');
  assert.strictEqual(eMate2.length, 0, '装备者≠1551 → 不激活 (不再误判接收方是 1551)');
  const eSelf2 = collectEffects(ctxMiss.team, 0, ctxMiss).filter((e) => e._source === 'soul' && e.parameter === 'Attack');
  assert.strictEqual(eSelf2.length, 0, '装备者≠1551 → 装备者自身也不激活');
});

// ============================================================
// 「Xと同編成で」override — 队伍含指定魔剣才激活 (2026-06-24)
// ============================================================
test('同編成 override (60067): 練刀･七詩村正(1518)在队 → Attack×1.5、不在 → 不生效', () => {
  const skill = { id: 60067, parameter: 'Attack', math_type: 'Multiply', value: 1.5, value_scaling: 0, range: 'Single' };
  const src = _charaWithSkills([{ ...skill }]); // id 1001
  const has = buildCtx([
    { chara: src, tr: mkTr() },
    { chara: mockChara({ id: 1518, name: '練刀･七詩村正' }), tr: mkTr() },
    null,
  ]);
  const eHas = collectEffects(has.team, 0, has).filter((e) => e._source === 'chara_skill' && e.parameter === 'Attack');
  assert.strictEqual(eHas.length, 1, '伙伴在队 → 60067 生效');
  assert.ok(Math.abs(eHas[0].value - 1.5) < 1e-9, '同編成成立 → ×1.5');
  const no = buildCtx([
    { chara: src, tr: mkTr() },
    { chara: mockChara({ id: 1002 }), tr: mkTr() },
    null,
  ]);
  const eNo = collectEffects(no.team, 0, no).filter((e) => e._source === 'chara_skill' && e.parameter === 'Attack');
  assert.strictEqual(eNo.length, 0, '伙伴不在队 → 60067 不生效');
});

test('同編成 override (80182, range=All): 司書王使･阿形(1605)在队 → 味方全体 HitCount+1', () => {
  const skill = { id: 80182, parameter: 'HitCount', math_type: 'Addition', value: 1, value_scaling: 0, range: 'All' };
  const src = _charaWithSkills([{ ...skill }]); // id 1001
  const has = buildCtx([
    { chara: src, tr: mkTr() },
    { chara: mockChara({ id: 1605, name: '司書王使･阿形' }), tr: mkTr() },
    null,
  ]);
  // range=All → 队友(slot1)也应吃到
  const eMate = collectEffects(has.team, 1, has).filter((e) => e._source === 'chara_skill' && e.base_parameter === 'HitCount');
  assert.strictEqual(eMate.length, 1, '伙伴在队 + range=All → 队友也吃到 +1');
  const no = buildCtx([
    { chara: src, tr: mkTr() },
    { chara: mockChara({ id: 1002 }), tr: mkTr() },
    null,
  ]);
  const eNo = collectEffects(no.team, 1, no).filter((e) => e._source === 'chara_skill' && e.base_parameter === 'HitCount');
  assert.strictEqual(eNo.length, 0, '伙伴不在队 → 不生效');
});

// ============================================================
// 2026-09-26 跟 参考文档 (doccheck 后) 对齐
// ============================================================
const _lv250 = (over = {}) => ({ ...mkTr(), level: 250, jukudo: 60, ...over });
const _atk = (skills, tr = _lv250(), over = {}) => {
  const c = _charaWithSkills(skills, over);
  const ctx = buildCtx([{ chara: c, tr }, null, null]);
  return computeStats(c, ctx.team[0].tr, 0, ctx);
};

test('HP 曲線: 同一池先连乘再插值 () — 两条 Vitality ×3、HP50% → ×5 (逐条会是 ×4)', () => {
  const vit = { parameter: 'Vitality_Attack', math_type: 'Multiply', value: 3, value_scaling: 0, range: 'Single' };
  const r = _atk([{ ...vit, id: 1 }, { ...vit, id: 2 }], _lv250({ hp: 50 }));
  assert.strictEqual(r.stats['攻撃力'], 13000 * (1 + 0.5 * (9 - 1)));
});

test('HP 曲線: 不同 parameter 各自成池 (Vitality 和 RemHP 分开插值)', () => {
  const r = _atk([
    { id: 1, parameter: 'Vitality_Attack', math_type: 'Multiply', value: 3, value_scaling: 0, range: 'Single' },
    { id: 2, parameter: 'RemHP_Attack', math_type: 'Multiply', value: 3, value_scaling: 0, range: 'Single' },
  ], _lv250({ hp: 50 }));
  assert.strictEqual(r.stats['攻撃力'], 13000 * 2 * 2);
});

test('FellDown: 系数 = 倒下的队友 / (出战人数 − 1) ( FellDownRate)', () => {
  const fd = { id: 1, parameter: 'FellDown_Attack', math_type: 'Multiply', value: 2, value_scaling: 0, range: 'Single' };
  const run = (mateHp, teamSize = 3, selfHp = 100) => {
    const c = _charaWithSkills([fd]);
    const ctx = buildCtx([
      { chara: c, tr: _lv250({ hp: selfHp }) },
      { chara: mockChara({ id: 1002 }), tr: _lv250({ hp: mateHp[0] }) },
      { chara: mockChara({ id: 1003 }), tr: _lv250({ hp: mateHp[1] }) },
    ]);
    ctx.teamSize = teamSize;
    return computeStats(c, ctx.team[0].tr, 0, ctx).stats['攻撃力'];
  };
  assert.strictEqual(run([0, 100]), 13000 * 1.5, '3 人里倒 1 → r = 1/2');
  assert.strictEqual(run([0, 0]), 13000 * 2, '倒 2 → r = 1');
  assert.strictEqual(run([100, 100]), 13000, '没人倒 → 不发动');
  assert.strictEqual(run([0, 100], 2), 13000 * 2, '2 人编成、1 号位以外只有 1 人且倒下 → r = 1');
  assert.strictEqual(run([0, 0], 3, 0), 13000, '自己倒下 → HpEmpty 旁路、不发动');
});

test('Rise: 只放大 is_original_skill=true (魔剣技能 + 結婚),結晶 / 魂不放大 ()', () => {
  const rise = { id: 80004, parameter: 'Rise_AttackRate', math_type: 'Multiply', value: 2.5, value_scaling: 0, range: 'Single' };
  const c = _charaWithSkills([rise]);
  const mate = _charaWithSkills([{ id: 7, parameter: 'Attack', math_type: 'Multiply', value: 1.2, value_scaling: 0, range: 'All' }], { id: 1002 });
  const cr = mockCrystal({ parameter: 'Attack', math_type: 'Multiply', initial_value: 1.3, max_value: 1.3, max_level: 1 });
  const soul = mockSoul({ skills: [{ id: 9, parameter: 'Attack', math_type: 'Multiply', value: 1.1, range: 'Single' }] });
  const ctx = buildCtx([
    { chara: c, soul, crystals: [{ obj: cr, lv: 1 }], tr: _lv250({ marriage: 2, soul_lv: 1 }) },
    { chara: mate, tr: _lv250() },
    null,
  ]);
  const effs = collectEffects(ctx.team, 0, ctx);
  const val = (pred) => effs.find(pred)?.value;
  assert.ok(Math.abs(val((e) => e._source === 'chara_skill' && e._src_slot === 1) - 3.0) < 1e-9, '队友 range=All 的魔剣技能 ×2.5');
  assert.ok(Math.abs(val((e) => e._src_name === '結婚' && e.parameter === 'Attack') - 2.625) < 1e-9, '結婚 ×2.5');
  assert.ok(Math.abs(val((e) => e._source === 'crystal') - 1.3) < 1e-9, '結晶不放大');
  assert.ok(Math.abs(val((e) => e._source === 'soul' && e.parameter === 'Attack') - 1.1 * soulMultiplier(5, 1)) < 1e-9, '魂不放大');
});

test('ダメ上限: Mul 池和 Add 池分开、floor(D × ΠMul + ΣAdd) 跟 effect 顺序无关 ()', () => {
  const r = _atk([
    { id: 1, parameter: 'DamageLimitBreak', math_type: 'Addition', value: 1e9, value_scaling: 0, range: 'Single' },
    { id: 2, parameter: 'DamageLimitBreak', math_type: 'Multiply', value: 2, value_scaling: 0, range: 'Single' },
  ]);
  assert.strictEqual(r.damageLimit, Math.floor(2147483647 * 2 + 1e9));
});

test('画: 画级 element_ids / 技能级 element_id 按装备者判、不符不生效 ( -4)', () => {
  const run = (charaElem) => {
    const c = mockChara({ element_id: charaElem });
    const bg = mockBg({
      element_ids: [2], weapon_type_ids: [],
      skills: [{ id: 1, parameter: 'Attack', math_type: 'Multiply', value: 1.25, value_scaling: 0, range: 'Single', element_id: 2, weapon_type_id: 0 }],
    });
    const ctx = buildCtx([{ chara: c, bg, tr: _lv250() }, null, null]);
    return computeStats(c, ctx.team[0].tr, 0, ctx).stats['攻撃力'];
  };
  assert.strictEqual(run(1), 13000, '火属性魔剣装水限定画 → 不生效');
  assert.strictEqual(run(2), 16250, '水属性魔剣 → ×1.25');
});

test('ソウル相性: 只乘攻撃力、不乘ブレイク力 (EBD 不查魂的相性表)', () => {
  const c = mockChara();
  const soul = mockSoul({ element_affinity: { 1: { positive_value: 1.9, negative_value: 1.135 } } });
  const ctx = buildCtx([{ chara: c, soul, tr: _lv250({ soul_lv: 1 }) }, null, null]);
  const r = computeStats(c, ctx.team[0].tr, 0, ctx);
  assert.strictEqual(r.stats['攻撃力'], Math.ceil(13000 * 1.9));
  // 跟不装魂一样 = 1000 × EBD 非弱点・非BK 格 (×0.1f)
  assert.strictEqual(r.stats['ブレイク力'], Math.ceil(1000 * Math.fround(0.1)));
});

test('燃心: server-fold 倍率、攻撃力和防御力都吃', () => {
  const r = _atk([], _lv250({ moeshin: true }));
  assert.strictEqual(r.stats['攻撃力'], 16900);
  assert.strictEqual(r.stats['防御力'], 6500);
});

test('MP 不足: 在 Add 池之后乘 (EAD step 50)', () => {
  const eff = [
    { _source: 'chara_skill', parameter: 'Attack', base_parameter: 'Attack', math_type: 'Addition', value: 1000, condition_factor: 1 },
    { _source: 'chara_meta', parameter: 'Attack', base_parameter: 'Attack', math_type: 'Multiply', value: 0.5, condition_factor: 1, _mp: true },
  ];
  assert.strictEqual(applyStaged(10000, 'Attack', eff), (10000 + 1000) * 0.5);
});

test('AllTarget: ×Total 的全体化倍率、攻撃力和ブレイク力都吃', () => {
  const r = _atk([{ id: 1, parameter: 'AllTarget', math_type: 'Multiply', value: 0.6, value_scaling: 0, range: 'Single' }]);
  assert.strictEqual(r.stats['攻撃力'], 7800);
  assert.strictEqual(r.stats['ブレイク力'], Math.ceil(600 * Math.fround(0.1)));   // 1000 × 0.6、再 × EBD 格 0.1f
});

test('BD: range=Single 的転速 buff 不生效、攻速 buff 生效 (BuffSkillValue 只认 All)', () => {
  const mk = (effects) => {
    const c = mockChara({ bd_skill: { cost: 3, effects } });
    c._master.states['通常'].motion_speed = 1;
    const ctx = buildCtx([{ chara: c, tr: _lv250({ bd_on: true }) }, null, null]);
    return computeStats(c, ctx.team[0].tr, 0, ctx);
  };
  const base = mk([]);
  const sp = mk([{ parameter: 'Speed', math_type: 'Multiply', value: 2, range: 'Single' }]);
  assert.strictEqual(sp.speed.latestRecover, base.speed.latestRecover, 'Single 転速 BD 不生效');
  const ms = mk([{ parameter: 'MotionSpeed', math_type: 'Multiply', value: 2, range: 'Single' }]);
  assert.strictEqual(ms.motionSpeed.speeds[0], base.motionSpeed.speeds[0] * 2, 'Single 攻速 BD 走 IndividualBuff、生效');
  const all = mk([{ parameter: 'Speed', math_type: 'Multiply', value: 2, range: 'All' }]);
  assert.strictEqual(all.speed.latestRecover, base.speed.latestRecover * 2, 'All 転速 BD 生效');
});

test('攻速: 没有 Add 池 (只乘 Mul)', () => {
  const c = _charaWithSkills([{ id: 1, parameter: 'MotionSpeed', math_type: 'Addition', value: 1, value_scaling: 0, range: 'Single' }]);
  c._master.states['通常'].motion_speed = 1.5;
  const ctx = buildCtx([{ chara: c, tr: _lv250() }, null, null]);
  assert.strictEqual(computeStats(c, ctx.team[0].tr, 0, ctx).motionSpeed.speeds[0], 1.5);
});

test('転速: 魔装 Speed Mul 折进 server 的 speed、floor 之后才进 client 段 ()', () => {
  const c = mockChara();
  const masou = mockMasou({ effects: [{ parameter: 'Speed', math_type: 'Multiply', value: 1.05 }] });
  const ctx = buildCtx([{ chara: c, masou, tr: _lv250() }, null, null]);
  // base.Speed 22 × 1.05 = 23.1 → floor 23 (旧实现在 client 段乘 → 23.1)
  assert.strictEqual(computeStats(c, ctx.team[0].tr, 0, ctx).speed.latestRecover, 23);
});

test('魔装: Attack / Defense 以外的 parameter 不 server-fold (以 -7 走 client)', () => {
  const eff = [{ _source: 'masou', parameter: 'GuardBreak', base_parameter: 'GuardBreak', math_type: 'Multiply', value: 1.5, condition_factor: 1 }];
  // 1001 × 1.5 = 1501.5:server-fold 会先 floor 成 1501、client 段则到出口才 ceil 成 1502
  assert.strictEqual(applyStaged(1001, 'GuardBreak', eff), 1502);
  assert.strictEqual(applyStaged(1001, 'Attack', eff.map((e) => ({ ...e, parameter: 'Attack', base_parameter: 'Attack' }))), 1501);
});

test('魂 HitCount: 属性条件按被作用的魔剣判 (server 预折叠)', () => {
  const soul = mockSoul({
    skills: [{ id: 1, parameter: 'HitCount', math_type: 'Addition', value: 0, values: [1, 1, 1], range: 'All', element_condition: 2 }],
  });
  const ctx = buildCtx([
    { chara: mockChara(), soul, tr: _lv250({ soul_lv: 1 }) },          // 装备者火属性
    { chara: mockChara({ id: 1002, element_id: 2 }), tr: _lv250() },   // 水属性队友
    null,
  ]);
  const hits = (slot) => collectEffects(ctx.team, slot, ctx).filter((e) => e._source === 'soul' && e.base_parameter === 'HitCount').length;
  assert.strictEqual(hits(1), 1, '水属性队友吃到');
  assert.strictEqual(hits(0), 0, '火属性装备者自己不吃');
});

console.log('\n[test_stats_calc] all tests defined');
