# 项目结构

> 文档索引: [docs/README.md](README.md)

按 `master_tables/` 重建的项目结构。

**baseline** (2026-09-07): `npm test` 319/319 全绿、`npx playwright test` 93/93、
`npm run lint` 0 problem、5 类 image 覆盖率 100% (chara/masou/crystal/bg/soul)。

---

## 数据 pipeline

```
BxB/master_tables/master_data/<latest>/*.json   (master 数据、ground truth、git worktree)
    │
    ▼
scripts/master_to_business/build_*.py            (12 个 build_*.py、含 build_all 编排、详见下方)
    │
    ▼
data/*.json    (业务 JSON: master + revise + audit)
    │
    ▼  +  data/*_revise.json  (4 bucket: chara / soul / crystal / masou)
    │     │
    │     ▼
shared/*-adapter.js                              (deepApply(master, revise))
    │
    ▼
js/*-list.js / *-render.js / hensei.html         (viewer 渲染 + hensei 计算)
```

**关键模块**:
- master 数据来源: [scripts/master_to_business/paths.py](../scripts/master_to_business/paths.py) 自动 detect `BxB/master_tables/master_data/` 下最新日期文件夹 (上游快照存档的 git worktree)
- 4 bucket revise: `chara_revise.json` (tags + skill value_scaling + `acquisition`) / `soul_revise.json` (tags + `acquisition`) / `crystal_revise.json` (max_value / M_L/W/P_max / min_max weight/purity) / `masou_revise.json` (skill value_scaling)
  - `M_L_max` / `M_W_max` / `M_P_max` **不填 1** — 缺省即 1 (`parseFactor(null)=1`)，显式写 1 反而让 `crystalDimAvailability` 判成「该维度可调」、⚙ 里多出一条拖不动的滑条。cr-edit 里 `def: 1` 只是 placeholder、不会落盘
- sparse diff core: [shared/revise-core.js](../shared/revise-core.js) (`computeDiff` / `deepApply` / 撤回 / tombstone null)
- wiki 提取产物: `data/_wiki_aux.json` —— **2026-06-09 的一次性快照**、不再重跑。3 个 key 现状各不相同 (原有的 `chara_tags` 300 条已于 2026-09-11 删除 —— 没有任何消费方,`characters.json` 的 `tags` 一直是 `[]`,真正生效的 tag 在 `chara_revise.json`):
  | key | 现状 |
  |---|---|
  | `crystal_max_value` (1220) | **已被 live 抓取接管** (2026-09-11)。[fetch_wiki_acquisition.py](../scripts/master_to_business/fetch_wiki_acquisition.py) 每轮从 altema 的 【効果量】 区间上限取 `max_value`;这里的快照只作 `build_crystals` 的 **fill-only** 兜底 (曾经每轮覆盖 revise、把用户改的值刷回去) |
  | `chara_skill_value_scaling` (89) | 仍是唯一来源、`build_characters` 读。altema 无对应结构化字段、只能靠 `chara_revise` 手工覆盖 |
  | `masou_value_scaling` | 空 dict、预留接口、`build_masou` 读到就是 no-op |

### 仓库外路径约定

仓库内不写开发机绝对路径。跨 repo / 机器相关的位置都经
[paths.py](../scripts/master_to_business/paths.py) 解析、文档与注释里用占位符指代:

| 占位符 | 含义 | 解析顺序 |
|---|---|---|
| `master_tables/` | master JSON (git worktree) | env `BXB_MASTER_TABLES` → `<repo 上一级>/master_tables` |

| `<assets>` | 图片/motion 资源根 | env `BXB_ASSETS_DIR` → `_local_paths.json` 的 `assets_dir` |

`_local_paths.json` 与 `docs/local_env.md` 都 untracked、只记本机实际位置;CI 一律走 env。

---

## 目录结构

| 路径 | 用途 |
|---|---|
| [scripts/](../scripts/) | 反复使用的脚本 (build / dev server / cleanup 工具) |
| [scripts/master_to_business/](../scripts/master_to_business/) | build pipeline + utility |
| [shared/](../shared/) | JS 共享模块 (跨 viewer 复用) |
| [js/](../js/) | viewer 业务代码 (5 viewer 各自 list / render / edit) |
| [pages_src/](../pages_src/) | HTML 源 (5 viewer + 攻略 iframe 包装页 `dungeon_yggdrasil.html` + `_loading.html` partial) |
| pages/ | build 产物 (已 tracked、deploy 用)。另含静态拷入的 `dungeon_map.html` (攻略地图、自包含单文件、非 build 产物;更新时直接覆盖、wrapper 用 iframe 嵌它) |
| [data/](../data/) | 业务 JSON (master + revise + audit + wiki_aux + derived _*) |
| icons/ | 本地图标资源 (.gitignore 排除、`copy_images.py` 从 `<assets>` 拷) |
| omoide_icon/ | omoide icon (.gitignore 排除) |
| [docs/](../docs/) | 项目文档 |
| [api/](../api/) | Vercel serverless function (`save.js` revise 落 data-staging + PR、`share.js` 短链 KV) |
| [css/](../css/) | 各 viewer 样式 + `base.css` / `shared.css` / `nav.css` |
| [tests/unit/](../tests/unit/) | 单测 (`npm test`、14 file / 319 case) |
| [tests/ui/](../tests/ui/) | Playwright e2e (`npx playwright test`、6 file / 93 case) |
| audit/ | `audit_dead_code.mjs` 输出 + `crystal_factors/` 反推脚本 (.gitignore 排除) |
| draft/ | 本机一次性脚本 (.gitignore 排除) |
| `../master_tables/` | master_tables (上游快照存档的本地 git worktree、跟 bxb_wiki 同级、`BxB/master_tables/`) |
| `../data_staging/` | data-staging branch 的常驻 git worktree (2026-06-10 建、跟 bxb_wiki 同级)。revise 同步 / main→data-staging 本地 merge 都在这里做 (`*_revise.json` 在 main gitignored、data-staging tracked — 此 worktree 是它们的 git 归宿) |

> ⚠ **data-staging 是多来源写入**: `sync-main-to-staging`(main push 后自动 merge)、
> `update-database`(revise 刷新)、Vercel `/api/save` 的 PR、以及本地这个 worktree 手推。
> 所以往 data-staging 推之前一定先 `git fetch` —— 2026-09-11 就撞过一次: 本地推 revise 的同时
> `sync-main-to-staging` 正在 merge,它 `git push` 被拒、整个 workflow 失败(它当时没有重试,
> `update-database` 有 `git pull --rebase` 所以没事)。现已给 sync 加了「push 失败 → 重新 fetch+merge
> → 重试」最多 5 轮;仍失败就报 error,手动 Run workflow 即可补。

---

## scripts/ — 反复使用脚本

### 根目录

| 脚本 | 用途 |
|---|---|
| [build.js](../scripts/build.js) | 静态 build (pages_src/*.html + fragments → pages/*.html)、支持 `--watch` 模式 |
| [serve.js](../scripts/serve.js) | 本地静态 dev server |
| [start.py](../scripts/start.py) | 本地 dev server + `POST /save` endpoint (写回 `data/*_revise.json`) |
| [audit_dead_code.mjs](../scripts/audit_dead_code.mjs) | dead exports / redundant exports / dead imports / arity mismatch 4 份报告 |
| [fix_dead_imports.mjs](../scripts/fix_dead_imports.mjs) | 读 audit 报告、batch 删 dead imports (含 `--dry-run` 模式) |

### scripts/master_to_business/ — build pipeline + utility

**Build scripts** (master → data、跑一次再跑 idempotent):

| 脚本 | 输入 | 输出 |
|---|---|---|
| [build_senzai.py](../scripts/master_to_business/build_senzai.py) | `data/_memory_slot_skills.json` | `data/senzai_table.json` |
| [build_souls.py](../scripts/master_to_business/build_souls.py) | `jobs.json` | `data/souls.json` |
| [build_crystals.py](../scripts/master_to_business/build_crystals.py) | `materials.json` + `_wiki_aux.json` | `data/crystals.json` + `data/crystal_revise.json` + audit |
| [build_crystal_aux.py](../scripts/master_to_business/build_crystal_aux.py) | `data/crystals.json` + `data/characters.json` | `data/crystal_revise.json` (注入 `range` / `weapon_base_id`) |
| [build_bladegraphs.py](../scripts/master_to_business/build_bladegraphs.py) | `pictures.json` | `data/bladegraphs.json` |
| [build_bg_aux.py](../scripts/master_to_business/build_bg_aux.py) | `data/bladegraphs.json` + `data/characters.json` | `data/bg_revise.json` (注入 `weapon_base_id`) |
| [build_characters.py](../scripts/master_to_business/build_characters.py) | `weapons.json` + `weapon_innate_skills.json` + `_wiki_aux.json` | `data/characters.json` |
| [build_masou.py](../scripts/master_to_business/build_masou.py) | `weapon_costumes.json` + `_wiki_aux.json` | `data/masou.json` |
| [build_masou_aux.py](../scripts/master_to_business/build_masou_aux.py) | `data/masou.json` | `data/masou_revise.json` (注入 `effects[].range`) |
| [build_omoide.py](../scripts/master_to_business/build_omoide.py) | omoide 实测数据 | `data/omoide/{base_id}.json`(可传 base_id 只同步指定的;只新增/覆盖、不删 wiki 独有文件，统一 LF) |
| [build_transmit_bonus.py](../scripts/master_to_business/build_transmit_bonus.py) | 伝承预览实测库 (`BXB_AWAKEN_DB`) + 截图读数 (`<assets>/data/awaken_screenshots/shots.jsonl`) | `data/transmit_bonus.json`(本地跑、不进 CI)。实测和截图 (含无 bonus 截图) 都算实测:bonus 双向一致 → 任一方向测过 = 这一对已确认;再按「系列 bonus 有传递性」同系列成员两两补齐 = 推定 (同型因子不递推;同属多个系列时都是 −1、取一个名字;至少一方能当伝承元 = 实测 / 截图当过 / chara_revise `acquisition` 是 ガチャ / 期間限定製造 / 期間限定ガチャ)。输出下三角矩阵 (格式见下「data/ — 业务 JSON」),enum 顺序读上一版文件保持不变。只写 transmit_bonus.json、不回写实测库 |
| [build_all.py](../scripts/master_to_business/build_all.py) | 上面全部 | 跑全套 + 错误报告 |

**Utility 模块** (反复使用、被 build script import):

| 模块 | 用途 |
|---|---|
| [paths.py](../scripts/master_to_business/paths.py) | 自动 detect 最新 `master_tables/` + 提供 `master_file()` / `assets_dir()` helper |
| [enums.py](../scripts/master_to_business/enums.py) | 91 项 parameter / 5 math_type / 3 range / TARGET_ELEMENT / TARGET_WEAPON_TYPE 等 master enum 映射 (**`shared/constants.js` 不含这些**) |
| [image_paths.py](../scripts/master_to_business/image_paths.py) | master id → `icons/` 本地 image path 反查 |
| [copy_images.py](../scripts/master_to_business/copy_images.py) | 数据更新时拷 `<assets>` → `icons/` (含 soul 7 张 fallback 段) |
| [gen_motion_table.py](../scripts/master_to_business/gen_motion_table.py) | `characters.json` → `docs/motion_table.md` (master 改 motion_id 后重跑) |
| [fetch_wiki_acquisition.py](../scripts/master_to_business/fetch_wiki_acquisition.py) | 抓 altema wiki → patch `crystal_revise.json` (`入手方法` + **`max_value`**) + `bg_revise.json` (`acquisition`)、按 name 匹配 (NFKC + 装飾符/accent fallback)。`max_value` 取 【効果量】 区间上限、和数字 (億/万/千 複合) 解析;**单位换算**: 「効果量下限 ÷ master `initial_value` ≥ 50」→ altema 用的是百分数而 master 用分数 (只有 `Wave_Heal` 那 9 条)、÷100 —— **不能拿「带不带 %」判**,`BlazeAbsorb`/`Mez` 等 19 条也带 % 但 master 本就存百分数;整数值写成 int (不然 `2`→`2.0` 刷出 150 行无意义 diff);**有三因子且原本没有 max_value 的不写** (那些 series 故意只给因子)、原本就有的照常刷新。**chara / soul `acquisition`** (2026-11-18):`{分类: 内容}`,来自单页「…の入手方法 / 入手場所」表 (列表页 charalist / soullist 只给名字 → 单页 URL;chara 每个进化状态一页、入手方法相同只抓一页);默认**增量**——只抓 revise 里还没有 `acquisition` 的、每类每轮 ≤ `--max-pages` (默认 60)、页间隔 2 s,`--refresh-pages` 全量重抓;altema 无此名的 (パン 系列等) 跳过,`PAGE_NAME_ALIAS` 处理 wiki 别字。**HTTP 用 `curl_cffi` (`impersonate='chrome'`)**:altema 前面是 Akamai,按 TLS 指纹拦 requests (2026-11 起 CI 大半 403、因 optional 只打 WARN);403 仍退避重试 4 次,四个模块 (crystal / bg / chara / soul) 互相独立、一个失败不挡后面的 (有失败则退出码 1)。CI 每轮由 `run_ingest` 模块 B 调 |
| [build_memory_slot_skills.py](../scripts/master_to_business/build_memory_slot_skills.py) | 从 omoide 数据 (`bxb_wiki/data/omoide/`) → `data/_memory_slot_skills.json` (senzai 反查表、秒级) |

### scripts/ci/ — 云端数据落地 (GitHub Actions)

本仓库**不碰游戏 API**。master、资源、scenario 等数据由上游流水线同步,
结果放在 R2 `pipeline/` 前缀下 (bucket = repo variable `R2_DATA_BUCKET`)。
`.github/workflows/update-database.yml` 只把它落成 wiki 数据:只有 `workflow_dispatch`,由外部调度在上游跑完后触发
(JST 16:01 / 00:01 那两轮之后,另有 UTC 08/16 点兜底一次;无变化时整轮无提交)。

**R2 交接布局**:

| 路径 | 内容 | 读写方向 |
|---|---|---|
| `pipeline/mt/` | master_tables 基准:每个文件都是上游快照存档里对应文件的**原样副本**。只留最新两份完整快照 (master_data / asset_version 各两份),更早的只剩 `changelog.md` + `_meta.json` (索引重建用);`scenario/unity3d/` 只留最新一个 | 上游写 → 本侧只拉 `master_data/` 到 `_mt` (`BXB_MASTER_TABLES` 指向它)、build 只读最新一份 |
| `pipeline/wiki/_npc_motions.json` | npc 动作时长 | 本侧每轮发布 `data/_npc_motions.json` → 上游只追加新 motion → 本侧只合并缺的 key (已有值不覆盖) |
| `pipeline/wiki/icons_index.txt` | `icons/` 现有 png 清单 (`<cat>/<stem>.png`) | 本侧每轮发布,上游据此判断缺哪些图标 |
| `pipeline/wiki/assets/` | 新图标源 (`<assets>` 布局的 PNG) | 上游写 → 本侧 `copy_images` 落到 `icons/` 后删 |

| 脚本 | 用途 |
|---|---|
| [run_ingest.py](../scripts/ci/run_ingest.py) | 编排: npc-motion 合并 (build 前、新动作当轮进 build_characters) → A (build_memory_slot_skills + build_all → 6 表) → B (fetch_wiki + aux → revise + 安全检查) → icons (`BXB_ASSETS_DIR` 有图才跑 copy_images)。revise 不安全 → 退出码 3 |
| [revise_safety.py](../scripts/ci/revise_safety.py) | revise 字段级安全检查 (防用户手填字段被冲、丢条目/字段则中止提交) |

提交去向: data/*.json + `_npc_motions.json` + `icons/` → **main** (→sync 流 data-staging + Pages);crystal_revise/bg_revise/masou_revise/chara_revise/soul_revise → **data-staging** (安全检查通过且有变更;这 5 个 revise 都要先从 data-staging 检出当基准,漏检出会拿空文件起步、把用户的 tags 冲掉)。两处提交成功后才发布 icons 清单 / npc_motions、删掉已消费的图标源 (提交失败则下轮重来)。
`paths.py`/`copy_images.py` 都有 env 覆盖 (`BXB_MASTER_TABLES`/`BXB_ASSETS_DIR`) 让 CI 指向临时目录、本地默认不变。

> 快照存档 (快照 split + 派生表、`changelog.md`、asset_version manifest、scenario `unity3d` + 每本 `{book}.tsv`) 由上游生成并保存,本仓库只消费 R2 上的最新快照。全量 npc-motion 重生 / 重绘图强刷仍走本地 (罕见)。

---

## shared/ — JS 共享模块

| 模块 | 用途 |
|---|---|
| [stats-calc.js](../shared/stats-calc.js) | hensei stat 计算 —— `applyStaged` 的 s1〜s8 stage 链 (HP-curve / Break gate / server-fold floor / LP / DLB cap / Speed / MotionSpeed / enemy mods)、`ctx.traceEnabled` 时返回 dev trace (stat-trace modal 数据源)。stage 清单见 [hensei_calc.md](hensei_calc.md) |
| [hensei-helpers.js](../shared/hensei-helpers.js) | UI 用 lv/觉醒/熟度参数 (`charaLvParams` master 直读 states.stats、硬编码表仅 fallback) + soulMultiplier / crystalEffectiveValue / crystalMaxBairitu / BlazeGauge 系统 |
| [guild-score.js](../shared/guild-score.js) | ギルバト 40s ダメージ/スコア模拟 (`simulateGuildScore` 高频重叠 loop + 6 档波动率均值、開始秒=剩余输出窗口、`computeGuildScore` 基礎×難易度×結界2.6 换算、`comboCap` 每 loop 3 段 hit 合计封顶 (七罪王 44コンボ以上無効)、纯函数、见 hensei_calc.md) |
| [revise-core.js](../shared/revise-core.js) | sparse diff core (`computeDiff` 三参含撤回 + `deepApply` + tombstone null)。数组 (2026-06-19):带 id 对象数组 (weapon_skills/soul.skills) 按 **id** 局部 patch (robust 到重排);标量数组 (tags)/无 id 数组 (masou effects) 整组替换;已弃用 index 稀疏 |
| [save-client.js](../shared/save-client.js) | POST /save 路由 (local `start.py:8787` / Vercel `/api/save.js`) + toast 反馈 |
| [chara-adapter.js](../shared/chara-adapter.js) / [soul-adapter.js](../shared/soul-adapter.js) / [crystal-adapter.js](../shared/crystal-adapter.js) / [masou-adapter.js](../shared/masou-adapter.js) / [bg-adapter.js](../shared/bg-adapter.js) | master → wiki shape adapter (含 `deepApply(master, revise)` wrap)。bg 是 view-only、其 adapter 只做形状转换、无 revise 通路 |
| [image-paths.js](../shared/image-paths.js) | master id → `icons/` 相对路径 + `charaIconStack` 叠层 helper (marriage 框 + element + weapon_type、含 `lazy: 'native'\|'io'` 选项) |
| [virtual-list.js](../shared/virtual-list.js) | 简单 virtual scrolling、屏幕外 row 不在 DOM、用在 cr-list / bg-list (2100+518 expand all 不卡) + hensei 实体选择器 #em-list (5 类型共用、crystal 2100 行秒开) |
| [lazy-img.js](../shared/lazy-img.js) | IntersectionObserver-based img lazy、`setupLazyImg(scrollRoot)` swap `data-src→src`、适用自定义 scroll 容器 (native HTML5 lazy 只看 document viewport、容器 scroll 失效) |
| [constants.js](../shared/constants.js) | **前端 UI enum**: ELEMENT / ELEM_COLOR / ELEMS_ORDER / WEAPON / WEAPONS_ORDER / RARITY / CHARA_TAG (14) / SOUL_TAG (8) + `renderFilterToggles` / `renderElementFilterToggles`。⚠ PARAMETER (91) / MATH_TYPE (5) / RANGE 这些 master enum **不在这里**、只在 Python 侧 [enums.py](../scripts/master_to_business/enums.py) |
| [parameter-class.js](../shared/parameter-class.js) | `classifyParameter` (master parameter → 35 类効果分类 int) + PARAMETER_CLASS_LABEL/SHORT + `conditionTrigger` / COND_TRIGGER_LABEL (発動条件 0..5) + `crystalScopeTags` / `bgScopeTags` / SCOPE_LABEL + **`HP_CURVE_PFX` / `conditionFactor`** (残HP 条件係数、`stats-calc.js` re-export 保持旧 import 路径;結晶頁只为 5 行函数不必拉 1300 行的 stats-calc) |
| [effect-tags.js](../shared/effect-tags.js) | 効果 tag (分類 / scope / 発動条件) 的**唯一实现**。语义层 `effectParams` / `effectScope` / `effectCondition` / `effectScopeLongLabel` + HTML 层 `paramBadgesHtml` / `scopeTagHtml` / `condTagHtml` / `effectTagsHtml` + `normalizeMasterEffect` (hensei 的 master shape → wiki shape)。characters / souls / crystals / bladegraphs / hensei 全走这一份 —— 以前各有拷贝、漂出过两套条件 enum 和三种 scope 覆盖 |
| [filter-core.js](../shared/filter-core.js) | viewer filter 通用 utility (applySpec / renderSpecFilters / sort / reset) |
| [chara-spec.js](../shared/chara-spec.js) / [soul-spec.js](../shared/soul-spec.js) / [crystal-spec.js](../shared/crystal-spec.js) / [bg-spec.js](../shared/bg-spec.js) | 4 viewer 各自 filter spec (facet / sort options) |
| [transmit-matrix.js](../shared/transmit-matrix.js) | `transmit_bonus.json` 矩阵解码 (62 进制行 → `Uint8Array` 下三角) + 查询 (格值 / bonus 名 / 减量 / 推定 / 各状态计数) |

> ⚠ 曾计划的 `shared/data-loader.js` (统一 fetch data/*.json + cache + loadAll) **从未落地**、文件不存在。
> 实际 data fetch 是**各页面 inline** 的:`pages_src/{characters,souls,crystals,bladegraphs,hensei}.html`
> 各自 `fetch('../data/*.json')`,另有 [omoide-view.js](../js/omoide-view.js) 的 omoide 懒加载。
> 要集中化就得先建这个模块。

---

## js/ — viewer 业务代码

5 viewer 各自一套 list / render / edit + 公共 nav / utils / state:

| 模块 | 用途 |
|---|---|
| `js/nav.js` | 顶部 navbar + revise bar (未保存 N 条修正) |
| `js/utils.js` | DOM / 字符串 / 数字格式 utility + `?説明` popover (`toggleHelpPopover`、hensei stats / ボス情報 与結晶倍率式共用;上方放不下时翻到下方) + `bindArrowNav` (魔剣 / ソウル页 ←/→ 切上下一个详情、复用 `navChara` / `navSoul`;输入框聚焦或有 `*-modal` 打开时不响应) |
| `js/state.js` | 全局 state (allCharas / allSouls / 各 reviseData / sessionReviseIds 等) |
| `js/render.js` | chara list/render (主 viewer) |
| `js/chara-edit.js` | chara edit modal (tags + skills value_scaling + 嵌入 masou_overrides) |
| `js/filter.js` | chara viewer filter / sort 接线 (走 `shared/filter-core.js` + `chara-spec.js`) |
| `js/soul-render.js` / `soul-edit.js` / `soul-filter.js` / `soul-state.js` | soul viewer 渲染 + tags edit + filter + 独立 state |
| `js/cr-list.js` / `cr-edit.js` / `cr-state.js` | crystal viewer + inline 8 字段 edit + 独立 state |
| `js/cr-sim.js` | 結晶倍率シミュレータ modal (⚙ から Lv/重量/純度/残HP を動かす、計算は crystalEffectiveValue + conditionFactor をそのまま呼ぶ) |
| `js/bg-list.js` / `bg-state.js` | bladegraph viewer (**view-only**) + 独立 state |
| `js/omoide-view.js` | omoide picker modal (hensei + chara 详情页用) |
| `js/transmit.js` | 伝承ボーナス弹窗 (chara 详情页 header 第二行「伝承」按钮、修正 左边、全部魔剣都有):这把作伝承先时的伝承元。外框 / 左筛选栏 / 右列表 = hensei 实体选择器同款 (`shared.css` 选择器弹窗样式 + `CHARA_SPEC` 筛选 + `VirtualList`);左栏顶部切「あり / 未検証」、「なし」只计数;あり 按 bonus 分组 (同型因子 先),行内 `bonus 名 −n`,推定 = 虚线框 +「推定」;詳細 = 关弹窗跳到该魔剣 |

> ⚠ **`js/bg-edit.js` 已删、bg edit 不复活** —— 见 [bladegraphs.html:97](../pages_src/bladegraphs.html#L97):
> 「master 数据 100% 准确、无 server-fold 字段需补」。页面里 `enterEditMode / cancelEdit / saveEdit /
> saveRevise / reRenderBgEdit` 全是 `_noop` stub;`bg-state.js` 仍留 `editingId` 字段与
> `_ensureBgOriginal` 懒克隆 helper 作为将来复活的脚手架(bladegraphs.html:140-141),当前无消费方。
> 同理 `js/edit.js` 从不存在,chara edit 全在 `js/chara-edit.js`。

hensei calc 主入口在 [pages_src/hensei.html](../pages_src/hensei.html) 内、调用 `shared/stats-calc.js`。

---

## data/ — 业务 JSON

**Master 数据** (build_*.py 输出):
- `characters.json` (657 chara) / `souls.json` (496) / `crystals.json` (2100) / `bladegraphs.json` (518) / `masou.json` (722) / `senzai_table.json` (209) — 件数随 master 每日更新增长、这里只记 2026-09-07 的量级
  - ⚠ 没有 `data/motions.json`。motion 数据是 `build_characters.py` **inline 进 characters.json** 的:
    段时长 `states[].motion_durations` 来自 `data/_npc_motions.json`、モーション名来自 master 的
    `attack_motions.json`。消费方 [stats-calc.js `_computeMotionSpeed`](../shared/stats-calc.js)。
  - BD 在 `states[].bd_skill`(per-state、没有顶层 `bd_skill`):極弐 的 BD 与通常全部不同，详见 [schema.md](schema.md) 3.1。
- `guildtitles.json` / `guildemblems.json` (手工维护、无 build script)
- `guildbosses.json` = ギルバト boss 预设 (2022 年起官方 topics 的开催情报整理 + 训练场实测):每期 前半 / 後半 各一条、id 降序;`id` (年月×10 + 前半1 / 後半2) / `name` (`年月-前半|後半-boss名`) / `boss` / `mode` (`guildbattle` | 七罪王 `guildbattle_special`) / `element` / `element_rule` (`guild` | `seven` | `flat`) / `negative_value` (攻击方属性 → 倍率) / `element_cut` / `bk_resistance` (`normal` | `high` = 行動パターン有「ブレイク時は…被ダメージが大幅に上昇」、BK ×3→×6 | `very_high` = 極高、技能有「ブレイク時の被ダメージを大幅減」) / `bk_damage_scale` / `advantage_weapons` / `combo_cap` / `dates` / `condition` (出撃条件)
- `omoide/{base_id}.json` (649 file、实测、2026-06-09 起入 git tracked);`build_characters` 据此推 `characters.json` 的 `omoide_rarity` (思い出レア度)
- `transmit_bonus.json` = `{base, enum, sources, inferred, rows}`,`build_transmit_bonus.py` 本地生成。bonus 双向一致 → 对称矩阵只存下三角:`rows[i]` = `base+i` 对 `base..base+i`,一格一个 62 进制字符 (`0-9A-Za-z`),格值 0 = 无 bonus (空号 / 自身也是 0)、1 = 未測、2+ = `enum[v-2]`(`enum[0]` = 同型因子;新 bonus 名只追加、旧编号不变,上限 60 种);`sources` = 能当伝承元的 base_id;`inferred` = 系列补齐推定的 `[小, 大]` 对 (格里照存 bonus 值)。前端 `shared/transmit-matrix.js` 解码;消耗减量按值给 (同型因子 −2、其余 −1)。新出的魔剣在重新生成前落在矩阵范围外 = 未測

**Revise** (用户编辑产物、4 bucket):
- `chara_revise.json` / `soul_revise.json` / `crystal_revise.json` / `masou_revise.json`

**Audit / 一次性产物**:
- `_wiki_aux.json` — 2026-06-09 一次性 wiki 快照。`crystal_max_value` 已改由 live 抓取接管 (仅作 fill-only 兜底)、`masou_value_scaling` 空 dict;只有 `chara_skill_value_scaling` 还是唯一来源。详见上方「关键模块」
- `_audit_crystals_null_math.json` / `_wiki_unmatched_crystals.json` — build_crystals 每轮重生的诊断输出、gitignored 不入库 (2026-07-04 起)

---

## Dev server / Build / Test

| 命令 | 用途 |
|---|---|
| `python scripts/start.py` | 本地 dev server (端口 8787) + `POST /save` endpoint 写回 `data/*_revise.json` |
| `node scripts/serve.js` | 纯静态 dev server (不含 /save) |
| `node scripts/build.js` | 全量 build (`pages_src/` + fragments → `pages/`)、用户开 `--watch` 模式自动重 build |
| `npm test` | 319/319 单测 (tests/unit/、14 file) |
| `npx playwright test` | 93/93 UI e2e (tests/ui/、6 file): hensei 装备联动 57 / edit flow 14 / 効果 tag 8 / 結晶 UI 8 / 結晶 virtual list 3 / 短链 3 |

CI `ui.yml` (ui-smoke) 的 runner 固定 `ubuntu-24.04`:`ubuntu-latest` 自 2026-10 起是 26.04,Playwright 1.60 不支持 (`playwright install --with-deps` 直接报错退出);升到支持 26.04 的 Playwright 后可改回。

**保存流程**:
1. viewer edit mode → `computeDiff(orig, edit, prev)` → 入 `state.reviseData[id]` + `sessionReviseIds.add`
2. 顶部 revise bar 显示 "未保存 N 条修正"、点 "保存" → `submitRevise(body)` POST /save
3. local: `start.py` deep merge 入 `data/*_revise.json` + 写盘
4. Vercel 生产: `/api/save.js` 推 `data-staging` branch + 自动 PR
5. `data-staging` branch **单向积累、永不合回 main** (main → data-staging 同步代码 OK、反向禁止;`*_revise.json` 故意只活在 data-staging)

**数值输入分式支持 (2026-06-20)**: edit mode 的 `value_scaling` (chara skill / masou) 和 crystal `max_value` / `M_L/W/P_max` **既接受分式字符串 (`"5/1.13"`) 也接受小数/整数**。分式存 string、小数/整数存 number (`parseBairituVal`);hensei 计算时由 `parseHit` / `parseFactor` / chara-adapter `_parseFrac` 展开成数字。测试见 [tests/unit/test_fraction_support.mjs](../tests/unit/test_fraction_support.mjs)(覆盖所有消费点)。

**分享 (export/import)**: `_henseiCompact` → deflate-raw + base64url → `#hash` / .json 文件。`omoide_picks` 非空时随之导出(装备 chara 时 auto-equip「攻撃優先」会写入)。导入 (`_applyHenseiConfig`) 对每个魔剣**懒加载 omoide 数据**(`_ensureOmoideLoaded`、`autoEquip=false` 保留导入的 picks)→ 恢复好感显示 + 计算;否则 `_omoide_slots` 未加载、好感行不渲染且 omoide buff 不生效。

**导入的校验 / 夹紧**: 结晶按槽位导出(空槽 = `null`、尾部空槽省略、每个魔剣最多 10 槽 `_IO_CRYSTAL_MAX`),导入后位置不变。每个 slot 补上 UI 平时做的夹紧(`_clampImportedSlot`):state 不存在 → 通常/改造/極弐 中第一个有的、覚醒 ≤ `AWAKENING_MAX[rarity]`、`_clampSoulTr`、`syncCrystals`(超出槽数的结晶裁掉)。enemy 只收 `_ENEMY_DEF` 的键,element / mode / bkResistance / difficulty 不在 `_ENEMY_ENUM` 里回默认,bk / bkDamageCut 只认 `true`,有利武器只收 1–12。带有效 `guildBoss` 时按当前 guildbosses.json 重新套预设(`_applyGuildBossPreset`、与选 boss 共用),码里的 属性 / BK耐性 / BK時被ダメ減 / 有利武器 只在 boss 失效时兜底。`teamSize` 在 `renderEnemyBar` 之前定,否则 BD上限 max 按旧人数算、导入的 `bd_cap` 被截。

**短链 (2026-06-21)**: export 三按钮 = `copy url`(短链)/ `copy code`(`bxb1:` 串、同旧)/ `.json`。`copy url` 把 `bxb1:` 串 POST 到短链 API,拿回 key 拼成 `…/hensei.html#s:<key>` 复制。打开 `#s:<key>` 时 GET 反查回 `bxb1:` 串再走 `_decodeHensei`/`_applyHenseiConfig`。存储 **Upstash Redis (Vercel KV)**:key = `sha256(串)→base64url 前10位`(内容寻址幂等、TTL 2 年);端点 [api/share.js](../api/share.js)(`POST {hash}→{key}` / `GET ?k=→{hash}`),local 镜像 = `start.py` 的 `/share`(存 `data/_shortlinks.json`、gitignored、test-only)。key 算法 JS↔Python 一致(测试 [tests/unit/test_shortlink_key.mjs](../tests/unit/test_shortlink_key.mjs))。客户端路由复用 hensei 自带 `IS_LOCAL_DEV`(local→`/share`、否则→`bxb-calculator.vercel.app/api/share`)。旧的长 `#bxb1:` 链接仍兼容。**部署前置**:Vercel 接 Upstash 集成注入 `KV_REST_API_URL`/`KV_REST_API_TOKEN`(或 `UPSTASH_REDIS_REST_*`)。

---

## 数据更新 workflow

```bash
# 1. 拿最新 master_tables/<latest>/
# 
# 2. master → business JSON (data/*.json)
python scripts/master_to_business/build_all.py

# 3. wiki 抓「入手方法」、patch 进 data/{crystal,bg,chara,soul}_revise.json (需 curl_cffi)
python scripts/master_to_business/fetch_wiki_acquisition.py
#    chara/soul 首次全量 / 重抓: --skip-crystal --skip-bg --max-pages 0 [--refresh-pages]

# 4. (按需) 拷 <assets> 图标 → icons/ (含 soul 7 张 fallback)
python scripts/master_to_business/copy_images.py

# 5. (按需) chara master 改 motion_id 后重新生成 motion table
python scripts/master_to_business/gen_motion_table.py
```

