// tests/ui/test_bd_per_state.spec.js — BD 按 state 各一份 (e2e)
// 1141 ブリューナク:通常/改造 = 黒雷イーリス=ブロンテ (攻撃力等 3.5倍)、極弐 = 獄黑雷ケイオス=ブロンテ (7倍)
// 全部走真实点击 (state tab / 训练行 state 按钮 / BD 开关)、不直接调 setTrField

import { test, expect } from '@playwright/test';

const BASE = 1141;
const VID = 114101;
const NAME_A = '黒雷イーリス=ブロンテ';
const NAME_B = '獄黑雷ケイオス=ブロンテ';
const EXPECT = { 極弐: [NAME_B, '7倍', 7], 改造: [NAME_A, '3.5倍', 3.5], 通常: [NAME_A, '3.5倍', 3.5] };

async function waitHenseiReady(page) {
  await page.goto('/pages/hensei.html');
  await page.waitForFunction(() => getComputedStyle(document.getElementById('slots-grid')).display === 'grid', null, { timeout: 10000 });
}

async function henseiWith1141(page) {
  await waitHenseiReady(page);
  await page.evaluate((id) => window.setChara(0, id), VID);
  await page.waitForTimeout(800);
}

const clickState = (page, s) => page.locator(`#slot-0 button[onclick="setTrField(0,'state','${s}')"]`).click();
const clickBd = (page) => page.locator(`#slot-0 button[onclick^="setTrField(0,'bd_on'"]`).click();
const atk = (page) => page.evaluate(() => window.__lastStats[0].stats['攻撃力']);
const panelAtkRows = async (page) =>
  (await page.locator('#col0c .skill-item').allInnerTexts()).map((t) => t.replace(/\s+/g, '')).filter((t) => t.startsWith('攻×'));

test('魔剣页:BD 卡片在各 state tab 内、切 tab 跟着变', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/pages/characters.html');
  await page.waitForFunction(() => window.state?.allChars?.length > 0, null, { timeout: 10000 });
  const vid = await page.evaluate((b) => window.state.allChars.find((c) => c.sort_id === b)?.id, BASE);
  await page.evaluate((id) => window.selectChar(id), vid);
  for (const [s, [name, txt]] of Object.entries(EXPECT)) {
    await page.locator(`#chara-detail .state-tab[data-state="${s}"]`).click();
    await expect(page.locator('#chara-detail .bd-name:visible')).toHaveText([name]);
    await expect(page.locator('#chara-detail .bd-effect:visible')).toHaveText([new RegExp(`${txt}$`)]);
  }
  expect(errors).toEqual([]);
});

test('hensei 详情弹窗:BD 卡片在各 state tab 内、切 tab 跟着变', async ({ page }) => {
  await waitHenseiReady(page);
  await page.evaluate((id) => window.openDetailModal(id), VID);
  for (const [s, [name, txt]] of Object.entries(EXPECT)) {
    await page.locator(`.dm-state-tab[data-state="${s}"]`).click();
    await expect(page.locator('.dm-bd-name:visible')).toHaveText([name]);
    await expect(page.locator('.dm-bd-eff:visible')).toHaveText([new RegExp(`${txt}$`)]);
  }
});

test('hensei 槽:每个 state 开 BD → 攻撃力 与 装備パネル 按该 state 的 BD 倍率', async ({ page }) => {
  await henseiWith1141(page);
  for (const [s, [, , mul]] of Object.entries(EXPECT)) {
    await clickState(page, s);
    const off = await atk(page);
    await clickBd(page);
    const on = await atk(page);
    expect(on / off, `${s} 攻撃力倍率`).toBeCloseTo(mul, 3);
    expect(await panelAtkRows(page), `${s} 装備パネル`).toEqual([`攻×${mul}全`]);
    await clickBd(page);
  }
});

test('hensei 槽:BD ON 状态下切 state、倍率跟着切 (不残留上一个 state 的 BD)', async ({ page }) => {
  await henseiWith1141(page);
  const base = {};
  for (const s of Object.keys(EXPECT)) {
    await clickState(page, s);
    base[s] = await atk(page);
  }
  await clickState(page, '極弐');
  await clickBd(page);
  for (const s of ['極弐', '通常', '改造', '極弐']) {
    await clickState(page, s);
    expect((await atk(page)) / base[s], `BD ON 中切到 ${s}`).toBeCloseTo(EXPECT[s][2], 3);
    expect(await panelAtkRows(page), `BD ON 中切到 ${s} 的装備パネル`).toEqual([`攻×${EXPECT[s][2]}全`]);
  }
});
