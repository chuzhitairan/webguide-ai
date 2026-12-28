/**
 * WebGuide AI 期末答辩互动演示文稿构建脚本（Guizang Style A · 温润瓷白靛蓝 · 视觉图解 + 克制 HTML 交互）
 *
 * 核心升级：
 *   - 遵循“用图直接表达结构与逻辑，告别图旁文字罗列”原则，并结合 HTML 原生微交互能力：
 *     · P02：二维定位坐标图 × 同屏三模式实时模拟切换器（零 bullet 列表）
 *     · P03：端云全栈矢量架构图 + 柔缓 SVG 流光脉冲 + 直连/云端分组聚焦
 *     · P04：居中大实景图 + 直接指向 UI 位置的 3 条可交互编号引线标注（取消侧栏文字）
 *     · P05：可切换“无核验 ✕ vs DOM 核验 ✓”动态消歧演示 + 4 格微缩视觉对错对照图
 *     · P06：核心双闭环 SVG 流光脉冲 + 4 阶段分步聚焦点亮
 *     · P07：控制台三视图左→右因果连线 + 点击原位放大特写
 *     · P08：翻页生长柱状图 + 右侧极简“401 拦截 vs 0 DB 静态演示”安全分流示意图
 *     · P09：4 关串联工程流水指标 + 3 张“AI 提议 → 人类拍板”矢量决策图
 *   - 基于 `op7418/guizang-ppt-skill` Style A 官方模板 + 官方 `gz-theme.mjs brand "#1949DA" --family magazine`
 *   - 同时 1:1 导出静态矢量 PDF、PowerPoint 同步包与全页预览图，无网/降级均完整可读。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.resolve(__dirname, '..');
const ASSETS_DIR = path.join(__dirname, 'assets');
const KIT_DIR = path.join(ASSETS_DIR, 'kit');
const REPO_ROOT = path.resolve(__dirname, '../../../../');
const TMP_SLIDES_DIR = path.join(REPO_ROOT, 'tmp', 'final-defense-slides');

const SCRATCH_ROOT =
  'C:/Users/chuzh/.gemini/antigravity/brain/ad3f6ab7-6f62-46a8-9027-7df1926f0023/scratch';
const GZ_TPL_PATH = path.join(SCRATCH_ROOT, 'guizang-ppt-skill', 'assets', 'template.html');

fs.mkdirSync(TMP_SLIDES_DIR, { recursive: true });

const requireRepo = createRequire(path.join(REPO_ROOT, 'package.json'));
const { chromium } = requireRepo('playwright');

const requirePptx = createRequire(path.join(SCRATCH_ROOT, 'pptx-tools', 'package.json'));
const PptxGenJS = requirePptx('pptxgenjs');

function imgUri(absPath) {
  const buf = fs.readFileSync(absPath);
  const ext = path.extname(absPath).toLowerCase();
  const mime = ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : 'image/png';
  return `data:${mime};base64,${buf.toString('base64')}`;
}

const IMG = {
  siteHero: imgUri(path.join(ASSETS_DIR, 'site-hero.png')),
  demoCard: imgUri(path.join(ASSETS_DIR, 'demo-card.png')),
  consoleGov: imgUri(path.join(ASSETS_DIR, 'console-governance.png')),
  consoleTrace: imgUri(path.join(ASSETS_DIR, 'console-trace.png')),
  consoleEval: imgUri(path.join(ASSETS_DIR, 'console-eval.png')),
  illusChat: imgUri(path.join(KIT_DIR, 'p02-illus-chat.png')),
  illusAgent: imgUri(path.join(KIT_DIR, 'p02-illus-agent.png')),
  illusHud: imgUri(path.join(KIT_DIR, 'p02-illus-hud.png')),
};

// 官方 gz-theme.mjs brand "#1949DA" --family magazine 校准结果
const BRAND_THEME_CSS = `
[data-theme="brand"]{--paper:#edeef2;--paper-2:#dee1e8;--ink:#0c1936;--muted:#5a6680;--accent:#3b5aa1;--accent-soft:#c0ceea;--accent-on:#edeef2;--accent-ink:#3b5aa1;--accent-display:#3b5aa1;--accent-ink-inverse:#8fb3ff;--text-primary:#0c1936;--text-body:#2e3b55;--text-secondary:#424e67;--text-helper:#5a6680;--line-strong:#7e8799;--line:#b5bac6;--line-subtle:#ced1da;--ink-rgb:12,25,54;--paper-rgb:237,238,242;--accent-rgb:59,90,161;--accent-on-rgb:237,238,242;--accent-on-text:#edeef2;--accent-on-text-rgb:237,238,242;color-scheme:light}
`;

export const SPEAKER_NOTES = [
  {
    id: 'cover',
    title: 'WebGuide AI 封面',
    section: '开场',
    minutes: 0.3,
    purpose: '亮明已上线运行的完整产品身份，建立温和自信的第一印象',
    talk: [
      '各位老师、同学好！我是 WebGuide AI 小组组长，今天代表五人团队用 12 分钟汇报我们的作品。',
      '这不是本地静态原型，而是已经部署在腾讯云公网 webguide.chuzhitairan.com 的完整产品 v0.1.0。',
      '接下来先用一分钟看定位与架构，再把大部分时间留给现场真机实操与实测。',
    ],
    transition: '先从大家最自然会问的问题切入：大模型这么强了，为什么还要做网页引导？',
  },
  {
    id: 'modes',
    title: '二维定位图与三模式切换',
    section: '第一幕 · 定位',
    minutes: 0.8,
    purpose: '用二维坐标图与同屏交互模拟器，零罗列地说明为什么高信任场景需要网页 HUD',
    talk: [
      '左图两个维度一目了然：横轴是能不能看见实时界面，纵轴是方向盘留没留给用户。',
      '【点切 01 问大模型】像电话问路，隔空猜界面，改版或同名按钮就指错。',
      '【点切 02 全自动 Agent】像自动驾驶，低风险跑腿强，但云控制台删改与审批还是需要人托底把关。',
      '【点回 03 WebGuide HUD】我们站在右上角：蓝框指路、人亲手点、程序核验 DOM；底层核验与经验记忆层也是未来可靠 Agent 的共同基建。',
    ],
    transition: '定位清楚后，看一眼这套产品跑在腾讯云上的完整端云架构。',
    cue: '可依次点击右侧标签或左侧坐标点，现场演示三种模式切换。',
    delivery: '语气平和从容，肯定全自动 Agent 的进步，不抬杠。',
  },
  {
    id: 'architecture',
    title: '端云协同全景图',
    section: '第二幕 · 架构',
    minutes: 0.7,
    purpose: '用动态数据流架构图讲清默认直连与云端隔离治理两条路径',
    talk: [
      '【可点「默认直连」聚焦】左端浏览器扩展默认用个人 API Key 直连 17 家模型，不经后端中转保护隐私。',
      '【可点「云端治理」聚焦】中间跑在腾讯云上海 Docker 隔离内网：Caddy 网关、Fastify API、Worker、MySQL 8.4 与 Redis 7.4，可选邀请制托管模式。',
      '右端是公网开放的 /console/ 控制台；全项目从 M1、M2 演进到当前 v0.1.0。',
    ],
    transition: '下面切到真实浏览器，现场演示里程碑 M1——首次实时引导。',
    cue: '右上角可点击「全景 / 默认直连 / 云端治理」分步聚焦讲解。',
  },
  {
    id: 'demo-m1',
    title: '现场演示 1 · M1 首次引导',
    section: '第三幕 · 实操 M1',
    minutes: 2.5,
    purpose: '先通过图上 3 个标注锚点预告看点，再切真浏览器现场验证 M1',
    talk: [
      '切浏览器前先看图上三个点：① 底部自然语言输入目标；② 页面实时画蓝框定位，绝不代点；③ 点击后重读 DOM 到达终点才收尾，停止或换页瞬间清框。',
      '切到真实浏览器打开 GitHub 仓库或练习页，唤起 WebGuide AI 浮窗并输入目标。',
      '亲手点击推进到下一页，观察蓝框跟着页面变化直到终点收尾。',
      '演示收起悬浮球、中途点停止或切换标签页，确认无残留。',
    ],
    transition: '现场看起来很丝滑，其实背后要克服大模型最容易犯的“同名按钮指错与瞎报完成”幻觉。',
    cue: '【先点一下图上 ①②③ 预告，再切真实浏览器实操约 2 分 15 秒】',
    fallback: '如遇现场网络波动，切换本机离线练习页跑通完整点击与核验闭环。',
  },
  {
    id: 'anti-hallucination',
    title: '防幻觉：动态消歧与四格真值证明',
    section: '第四幕 · 技术原理',
    minutes: 0.8,
    purpose: '现场演示无核验误点 vs DOM 核验精准锁定，并用四格图标让听众秒懂四类核验',
    talk: [
      '【点左图切换「无核验」】设计软件里顶部和右侧属性栏各有一个 Export settings，没核验的模型很容易指到顶部整页导出就报完成。',
      '【切回「开启 DOM 核验」】扩展程序亲眼查归属卡片，蓝框精准落回 Pricing Card 导出入口，同栏重名则主动拦截。',
      '右边四格一眼看懂四类裁判规则：找入口不亮标题、到界面查正文、改设置验选中态、网页外下载请人勾选确认。',
    ],
    transition: '单次引导防住幻觉之后，怎么让重复操作越用越快、甚至 0 次模型调用？',
    cue: '可点击左图顶部开关，在「无核验 ✕」与「开启 DOM 核验 ✓」间现场切换对比。',
  },
  {
    id: 'dual-loop',
    title: '核心双闭环：防幻觉 × 自进化',
    section: '第四幕 · 技术原理',
    minutes: 0.8,
    purpose: '按四步点亮双闭环，用流光动效讲清经验沉淀、防刷晋升、缓存降载与改版熔断',
    talk: [
      '【可按步点亮 ① 上环】单次引导先查经验、再由程序做 DOM 核验。',
      '【② 沉淀隔离】核验成功的路线脱敏进入匿名候选池，绝不直接改写线上目录（ADR-004）。',
      '【③ 晋升缓存】常规无害凑齐 3 个独立来源自动晋升，高危动作强制人工审核；发布后进 Redis 世代缓存降载 98%。',
      '【④ 回流熔断】经验回流让重复任务 0 调用秒指引；若网站改版失配升高，Worker 自动熔断回滚。',
    ],
    transition: '下面切到公网控制台，亲眼看看“复用经验调用从 2 次降到 0 次”。',
    cue: '右上角可点击「①上环 / ②沉淀 / ③晋升 / ④回流」逐段高亮。',
  },
  {
    id: 'demo-m2',
    title: '现场演示 2 · M2 线上控制台',
    section: '第五幕 · 实操 M2',
    minutes: 2.4,
    purpose: '用左→右因果链展示治理、追踪与评测三视图，再切公网浏览器实操',
    talk: [
      '三张图串成一条闭环：先在「经验治理」发布回滚，再在「Agent Trace」看每毫秒耗时，最后在「Harness Eval」同条件验证调用从 2 次降到 0 次。',
      '切公网浏览器打开 webguide.chuzhitairan.com/console/（公开演示物理 0 次 DB 查询）。',
      '依次翻看站点世代/命中失配、脱敏阶段瀑布图，以及关闭经验 vs 复用经验的配对对比。',
    ],
    transition: '功能跑通了，下面切终端做非功能需求的现场真工具验证。',
    cue: '【页内点击任意截图可平滑放大特写；随后切公网浏览器实操约 2 分钟】',
    fallback: '如公网波动，切本地同源静态演示副本展示三视图。',
  },
  {
    id: 'non-functional',
    title: '现场演示 3 · 非功能真工具实测',
    section: '第六幕 · 非功能验证',
    minutes: 2.4,
    purpose: '现场终端跑通 Eval 与 401 拦截，配合生长柱图与安全分流图直出硬证据',
    talk: [
      '终端现场跑独立 DOM 真值 Eval（约 15 秒弹 Chromium），验证正例全通、双同名按钮与过时经验两条反例 0 误报（3 轮完整基准 24/24、0/6 误收尾）。',
      '再敲一条 curl 访问管理接口，现场返回 HTTP 401；而公开演示走静态快照物理 0 DB 查询（见右下分流图）。',
      '左下 4,000 次 16 路并发压测柱图：Redis 世代缓存把 MySQL 查询从 4,000 降到 75（↓98.1%），P95 延迟从 66.44 ms 降到 10.76 ms。',
      '如实交代口径：离线 Eval 用固定模型桩剥离网络波动，流式首 Token 耗时（TTFT）留待上游流式化后实测。',
    ],
    transition: '最后用半分钟看一眼支撑这些结果的工程底盘和人守关卡的真实案例。',
    cue: '【切终端现场运行 run-eval.mjs 与 curl 401 实测】',
    fallback: '如 Chromium 启动超时，直接展示刚跑完的 benchmark JSON 与测试报告。',
  },
  {
    id: 'engineering',
    title: '工程底盘与人守关卡',
    section: '第七幕 · 工程规范',
    minutes: 0.6,
    purpose: '用串联质量门禁和三张人类决策示意图呈现工程纪律与人机协作边界',
    talk: [
      '上方是四道串联质量门禁：248 项 Vitest 单测集成 → 141 项真实浏览器 E2E → 23 条故事全链追溯 → 13 次迭代自动部署与一键回退。',
      '下方三张图是我们亲手纠偏 AI 的真实记录：否决云端代调改默认自带 Key 直连、清除残留 SQLite 与旧 v1 接口、落地 3 来源防刷自动晋升。',
      '全部留痕在《AI 使用报告》、4 篇 ADR 和对应 PR 中，方便随时抽查。',
    ],
    transition: '最后简短收束，欢迎老师和同学提问。',
  },
  {
    id: 'closing',
    title: '总结与致谢',
    section: '收尾',
    minutes: 0.3,
    purpose: '体面收尾，亮明 v1.0.0 封存发布计划与坦诚的后续方向，进入 8 分钟问答',
    talk: [
      'WebGuide AI v0.1.0 已稳定上线腾讯云、Edge 双语商店包已备妥，封存前将正式发布 v1.0.0。',
      '后续将继续扩大多角色生产 OAuth 抽查，并接入流式上游补齐真实 TTFT 监控。',
      '感谢各位老师与同学聆听，欢迎向我和我们五人团队提问！',
    ],
    transition: '进入 8 分钟小组与个人问答环节。',
  },
];

const EXTRA_CSS = `
${BRAND_THEME_CSS}
:root {
  --serif-zh: "Noto Serif SC", "Songti SC", Georgia, serif;
  --sans-zh: "Noto Sans SC", "Microsoft YaHei", sans-serif;
  --mono: "Consolas", "SFMono-Regular", Menlo, monospace;
  --ease-calm: cubic-bezier(0.22, 1, 0.36, 1);
}

/* 基础杂志排版与克制动画节奏 */
.slide { padding: 5vh 5.4vw 8vh 5.4vw; }
.chrome { font-size: 13px; letter-spacing: 0.16em; opacity: 0.68; }
.foot { font-size: 13px; letter-spacing: 0.14em; opacity: 0.56; }
#hint { opacity: 0.68; }

.wg-kicker {
  font-family: var(--mono); font-size: 13px; font-weight: 600;
  letter-spacing: 0.18em; text-transform: uppercase;
  color: var(--accent-ink); margin-bottom: 0.9vh;
}
.wg-h1 {
  font-family: var(--serif-zh); font-weight: 700;
  font-size: clamp(32px, 3vw, 54px); line-height: 1.18;
  color: var(--text-primary); letter-spacing: -0.01em;
}
.wg-sub {
  font-family: var(--sans-zh); font-size: 19px; line-height: 1.65;
  color: var(--text-secondary);
}
.wg-head-row {
  display: flex; justify-content: space-between; align-items: flex-end; gap: 24px;
  margin-top: 1.8vh;
}
.wg-live-pill {
  display: inline-flex; align-items: center; gap: 8px;
  padding: 7px 15px; border-radius: 2px;
  font-family: var(--mono); font-size: 12.5px; font-weight: 700; letter-spacing: 0.12em;
  background: rgba(46, 107, 79, 0.12); color: #2E6B4F;
  border: 1px solid rgba(46, 107, 79, 0.34); white-space: nowrap;
}
.slide.dark .wg-live-pill {
  background: rgba(130, 224, 186, 0.14); color: #8FE6C0;
  border-color: rgba(130, 224, 186, 0.36);
}
.wg-live-dot { width: 8px; height: 8px; border-radius: 50%; background: currentColor; display: inline-block; }

/* 统一克制分段交互开关（温润杂志风，绝不花哨） */
.wg-seg {
  display: inline-flex; align-items: center; gap: 4px; padding: 4px;
  background: rgba(12, 25, 54, 0.06); border: 1px solid var(--line);
  border-radius: 3px; position: relative; z-index: 5;
}
.slide.dark .wg-seg {
  background: rgba(255, 255, 255, 0.06); border-color: rgba(237, 238, 242, 0.22);
}
.wg-seg button {
  appearance: none; border: none; background: transparent; cursor: pointer;
  font-family: var(--sans-zh); font-size: 13.5px; font-weight: 600;
  color: var(--text-secondary); padding: 6px 14px; border-radius: 2px;
  transition: background 0.28s var(--ease-calm), color 0.28s var(--ease-calm);
}
.wg-seg button:hover { color: var(--text-primary); }
.wg-seg button.is-active {
  background: var(--accent); color: #FFFFFF;
}
.slide.dark .wg-seg button.is-active {
  background: #8FB3FF; color: #0C1936;
}

/* SVG 柔缓流光动效（静态模式与 PDF 自动静止） */
@keyframes wgDashFlow {
  from { stroke-dashoffset: 36; }
  to { stroke-dashoffset: 0; }
}
@keyframes wgPulseRing {
  0%, 100% { opacity: 0.32; transform: scale(1); }
  50% { opacity: 0.72; transform: scale(1.06); }
}
.svg-flow { stroke-dasharray: 9 9; animation: wgDashFlow 1.6s linear infinite; }
.svg-flow-slow { stroke-dasharray: 10 8; animation: wgDashFlow 2.6s linear infinite; }
.svg-pulse { transform-box: fill-box; transform-origin: center; animation: wgPulseRing 2.8s ease-in-out infinite; }
body.low-power .svg-flow, body.low-power .svg-flow-slow, body.low-power .svg-pulse,
html.pdf-export .svg-flow, html.pdf-export .svg-flow-slow, html.pdf-export .svg-pulse {
  animation: none !important;
}

/* P01 封面 */
.p01-tags { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 3vh; }
.p01-tag {
  font-family: var(--sans-zh); font-size: 14px; font-weight: 500;
  color: var(--text-secondary); padding: 6px 14px;
  border: 1px solid var(--line); background: rgba(255,255,255,0.48);
}
.p01-tag.acc {
  color: var(--accent-ink); border-color: rgba(var(--accent-rgb), 0.38);
  background: rgba(var(--accent-rgb), 0.08); font-family: var(--mono); font-weight: 600;
}
.p01-shot {
  background: #ffffff; border: 1px solid var(--line);
  padding: 12px; box-shadow: 0 28px 68px rgba(12, 25, 54, 0.11);
}
.p01-shot img { display: block; width: 100%; height: auto; }
.p01-cap {
  margin-top: 10px; font-family: var(--mono); font-size: 12.5px;
  color: var(--text-helper); display: flex; justify-content: space-between;
}

/* P02 二维定位图 × 同屏交互模拟器 */
.p02-stage {
  display: grid; grid-template-columns: 0.96fr 1.08fr; gap: 3.4vw;
  align-items: stretch; flex: 1; margin-top: 2.2vh;
}
.p02-quad-wrap {
  background: rgba(255,255,255,0.68); border: 1px solid var(--line);
  padding: 20px 22px; box-shadow: 0 18px 46px rgba(12, 25, 54, 0.06);
  display: flex; align-items: center; justify-content: center;
}
.p02-node { cursor: pointer; transition: opacity 0.35s var(--ease-calm); }
.p02-node.is-dim { opacity: 0.42; }
.p02-sim-wrap {
  background: #FFFFFF; border: 1px solid var(--line);
  padding: 22px 24px 20px; box-shadow: 0 24px 56px rgba(12, 25, 54, 0.09);
  display: flex; flex-direction: column; gap: 16px;
}
.p02-sim-top { display: flex; justify-content: space-between; align-items: center; gap: 12px; }
.p02-sim-stage {
  position: relative; height: 42vh; min-height: 310px;
  background: #F6F8FC; border: 1px solid #DCE2EE; overflow: hidden;
  display: flex; align-items: center; justify-content: center;
}
.p02-sim-panel {
  position: absolute; inset: 0; padding: 18px 24px;
  display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px;
  opacity: 0; transform: translateY(10px); pointer-events: none;
  transition: opacity 0.42s var(--ease-calm), transform 0.42s var(--ease-calm);
}
.p02-sim-panel.is-active { opacity: 1; transform: translateY(0); pointer-events: auto; }
.p02-sim-panel img { max-height: 27vh; max-width: 90%; object-fit: contain; }
.p02-sim-badge {
  font-family: var(--sans-zh); font-size: 16px; font-weight: 600;
  padding: 7px 18px; border-radius: 2px;
}
.p02-sim-badge.muted { background: #E9EDF5; color: #4A5A75; }
.p02-sim-badge.warn { background: #FFF4E5; color: #8B561E; border: 1px solid #E8CFA9; }
.p02-sim-badge.ok { background: #EBF5F0; color: #2E6B4F; border: 1px solid #B9DAC9; }
.p02-sim-foot {
  display: flex; justify-content: space-between; align-items: center;
  font-size: 15px; color: var(--text-secondary); padding-top: 8px; border-top: 1px solid var(--line-subtle);
}
.p02-thesis {
  margin-top: 2vh; padding-top: 1.5vh; border-top: 1px solid var(--line);
  font-family: var(--serif-zh); font-size: 18px; color: var(--text-primary);
}
.p02-thesis strong { color: var(--accent-display); }

/* P03 / P06 分组聚焦交互 */
.arch-grp, .loop-grp { transition: opacity 0.4s var(--ease-calm); }
.is-dim-grp { opacity: 0.18 !important; }

/* P04 居中大实景图 + 直接引线标注 */
.p04-canvas {
  position: relative; flex: 1; display: flex; align-items: center; justify-content: center;
  margin-top: 1.4vh; margin-bottom: 1.4vh;
}
.p04-board {
  position: relative; width: 100%; max-width: 1660px; height: 61vh;
  display: grid; grid-template-columns: 300px 1fr 300px; gap: 0; align-items: center;
}
.p04-img-box {
  position: relative; width: fit-content; margin: 0 auto;
  background: #FFFFFF; border: 1px solid var(--line);
  padding: 14px; box-shadow: 0 26px 64px rgba(12, 25, 54, 0.10);
  z-index: 2;
}
.p04-img-box img { display: block; width: auto; height: 54vh; max-width: 100%; object-fit: contain; }
.p04-callouts-left, .p04-callouts-right {
  display: flex; flex-direction: column; justify-content: space-around; height: 100%; z-index: 3;
}
.p04-pin-card {
  cursor: pointer; padding: 14px 16px;
  background: rgba(255,255,255,0.72); border: 1px solid var(--line);
  border-top: 2.5px solid var(--accent);
  transition: transform 0.28s var(--ease-calm), box-shadow 0.28s var(--ease-calm), opacity 0.3s var(--ease-calm);
}
.p04-pin-card:hover, .p04-pin-card.is-focus {
  background: #FFFFFF; transform: translateY(-2px);
  box-shadow: 0 14px 32px rgba(59, 90, 161, 0.14);
}
.p04-pin-card.is-dim { opacity: 0.32; }
.p04-pin-k { font-family: var(--mono); font-size: 12.5px; font-weight: 700; color: var(--accent-ink); letter-spacing: 0.12em; }
.p04-pin-t { font-family: var(--serif-zh); font-size: 21px; font-weight: 700; color: var(--text-primary); margin-top: 4px; }
.p04-pin-s { font-size: 14.5px; color: var(--text-secondary); margin-top: 4px; }
.p04-lines-overlay {
  position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; z-index: 4;
}

/* P05 动态消歧舞台 + 2x2 视觉微证明格 */
.p05-stage {
  display: grid; grid-template-columns: 1.24fr 0.96fr; gap: 3vw;
  align-items: stretch; flex: 1; margin-top: 2vh; margin-bottom: 2.6vh;
}
.p05-left {
  background: #FFFFFF; border: 1px solid var(--line); padding: 24px 26px;
  box-shadow: 0 22px 54px rgba(12, 25, 54, 0.08);
  display: flex; flex-direction: column; justify-content: space-between; gap: 16px;
}
.p05-left-foot {
  display: flex; justify-content: space-between; align-items: center;
  padding-top: 12px; border-top: 1px solid var(--line-subtle);
  font-size: 14.5px; color: var(--text-secondary);
}
.p05-mock-svg .p05-state { transition: opacity 0.38s var(--ease-calm); }
.p05-proof-grid {
  display: grid; grid-template-columns: 1fr 1fr; grid-template-rows: 1fr 1fr; gap: 18px;
}
.p05-proof-card {
  background: rgba(255,255,255,0.68); border: 1px solid var(--line);
  border-top: 2px solid var(--accent); padding: 16px 18px;
  display: flex; flex-direction: column; justify-content: space-between;
}
.p05-proof-hd { display: flex; justify-content: space-between; align-items: baseline; }
.p05-proof-t { font-family: var(--serif-zh); font-size: 20px; font-weight: 700; color: var(--text-primary); }
.p05-proof-n { font-family: var(--mono); font-size: 12.5px; font-weight: 700; color: var(--accent-ink); }
.p05-proof-svg { width: 100%; height: auto; margin: 10px 0 6px; display: block; }
.p05-proof-k { font-size: 13.5px; color: var(--text-secondary); }

/* P07 控制台因果连线 + 点击原位特写 */
.p07-chain {
  display: grid; grid-template-columns: 1fr 44px 1fr 44px 1fr; gap: 0;
  flex: 1; margin-top: 2.8vh; align-items: center;
}
.p07-card { display: flex; flex-direction: column; cursor: zoom-in; }
.p07-top {
  display: flex; justify-content: space-between; align-items: baseline;
  padding-bottom: 1vh; border-bottom: 1.5px solid var(--line-strong); margin-bottom: 1.4vh;
}
.p07-card.focus .p07-top { border-bottom: 2.5px solid var(--accent); }
.p07-lbl { font-family: var(--serif-zh); font-size: 22px; font-weight: 700; color: var(--text-primary); }
.p07-card.focus .p07-lbl { color: var(--accent-display); }
.p07-meta { font-family: var(--mono); font-size: 12.5px; font-weight: 600; color: var(--text-helper); }
.p07-card.focus .p07-meta { color: #2E6B4F; }
.p07-shot {
  position: relative; background: #ffffff; border: 1px solid var(--line); padding: 8px;
  box-shadow: 0 18px 42px rgba(12, 25, 54, 0.08);
  transition: transform 0.3s var(--ease-calm), box-shadow 0.3s var(--ease-calm);
}
.p07-card:hover .p07-shot { transform: translateY(-4px); box-shadow: 0 26px 54px rgba(59, 90, 161, 0.16); }
.p07-card.focus .p07-shot { border-color: rgba(var(--accent-rgb), 0.45); }
.p07-shot img { display: block; width: 100%; height: auto; }
.p07-zoom-hint {
  position: absolute; right: 14px; bottom: 14px;
  background: rgba(12, 25, 54, 0.78); color: #EDEEF2;
  font-family: var(--mono); font-size: 11.5px; padding: 4px 10px;
  opacity: 0; transition: opacity 0.25s ease;
}
.p07-card:hover .p07-zoom-hint { opacity: 1; }
.p07-cap { margin-top: 1.4vh; font-size: 16px; color: var(--text-body); }
.p07-arrow { display: flex; align-items: center; justify-content: center; padding-bottom: 2vh; }

/* 页内放大特写浮层 */
#wg-lightbox {
  position: fixed; inset: 0; z-index: 9999; display: none;
  background: rgba(12, 25, 54, 0.86); backdrop-filter: blur(6px);
  align-items: center; justify-content: center; flex-direction: column; gap: 16px;
  padding: 40px; cursor: zoom-out;
}
#wg-lightbox.is-open { display: flex; }
#wg-lightbox img {
  max-width: 86vw; max-height: 80vh; background: #FFFFFF; padding: 12px;
  box-shadow: 0 36px 96px rgba(0, 0, 0, 0.48);
}
#wg-lightbox-cap { font-family: var(--serif-zh); font-size: 20px; color: #EDEEF2; }

/* P08 生长柱状图 + 安全分流示意图 */
.p08-kpis {
  display: grid; grid-template-columns: repeat(3, 1fr); gap: 3vw;
  margin-top: 2.2vh; padding-bottom: 2.6vh; border-bottom: 1px solid var(--line);
}
.p08-kpi-num {
  font-family: var(--serif-en), var(--serif-zh); font-weight: 800;
  font-size: clamp(46px, 4.6vw, 82px); line-height: 1.02; letter-spacing: -0.02em;
  color: var(--paper); font-feature-settings: "tnum";
}
.p08-kpi-num.acc { color: var(--accent-ink-inverse); }
.p08-kpi-lbl { font-size: 16.5px; color: var(--text-secondary); margin-top: 0.6vh; }
.p08-bottom {
  display: grid; grid-template-columns: 1.24fr 0.96fr; gap: 3vw;
  flex: 1; margin-top: 2.4vh; align-items: center;
}
.p08-bar-anim {
  transform-box: fill-box; transform-origin: bottom;
  transition: transform 0.9s var(--ease-calm);
}
.slide:not(.is-current) .p08-bar-anim { transform: scaleY(0.08); }
html.pdf-export .p08-bar-anim, body.low-power .p08-bar-anim { transform: scaleY(1) !important; }
.p08-cmd {
  font-family: var(--mono); font-size: 13px; color: var(--accent-ink-inverse);
  background: rgba(255,255,255,0.06); border: 1px solid var(--line);
  padding: 9px 14px; margin-top: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}

/* P09 串联质量流水 + 3 张人类决策示意图 */
.p09-gate-strip {
  margin-top: 2.6vh; padding: 2vh 0 2.4vh;
  border-top: 1.5px solid var(--line-strong); border-bottom: 1px solid var(--line);
}
.p09-flips {
  display: grid; grid-template-columns: repeat(3, 1fr); gap: 2.4vw;
  margin-top: 2.8vh; flex: 1; align-items: stretch;
}
.p09-flip {
  background: rgba(255,255,255,0.64); border: 1px solid var(--line);
  border-top: 2.5px solid var(--accent); padding: 2.2vh 1.8vw;
  display: flex; flex-direction: column; justify-content: space-between;
}
.p09-before { font-size: 14.5px; color: var(--text-helper); text-decoration: line-through; }
.p09-after { font-family: var(--serif-zh); font-size: 23px; font-weight: 700; color: var(--text-primary); margin-top: 0.7vh; }
.p09-diag {
  margin: 1.8vh 0; flex: 1; display: flex; align-items: center; justify-content: center;
  background: rgba(237, 238, 242, 0.56); border: 1px solid var(--line-subtle); padding: 12px;
}
.p09-diag svg { display: block; width: 100%; max-height: 15.5vh; }
.p09-why { font-size: 15px; color: var(--text-secondary); }

/* 静态 PDF 印刷模式 */
html.pdf-export, html.pdf-export body {
  width: 1920px !important; height: auto !important; overflow: visible !important;
  background: var(--paper) !important; scrollbar-width: none !important;
}
html.pdf-export::-webkit-scrollbar, html.pdf-export body::-webkit-scrollbar {
  display: none !important;
}
html.pdf-export #bg-dark, html.pdf-export #bg-light, html.pdf-export #hint, html.pdf-export #nav, html.pdf-export #wg-lightbox {
  display: none !important;
}
html.pdf-export #deck {
  position: static !important; width: 1920px !important; height: auto !important;
  display: block !important; transform: none !important;
}
html.pdf-export .slide {
  width: 1920px !important; height: 1080px !important;
  page-break-after: always; break-after: page;
  background: var(--paper) !important;
}
html.pdf-export .slide.dark {
  background:
    radial-gradient(circle at 82% 18%, rgba(59, 90, 161, 0.30), transparent 44%),
    radial-gradient(circle at 12% 88%, rgba(44, 70, 130, 0.24), transparent 46%),
    var(--ink) !important;
}
html.pdf-export .slide.light {
  background:
    radial-gradient(circle at 88% 12%, rgba(192, 206, 234, 0.26), transparent 38%),
    radial-gradient(circle at 10% 90%, rgba(192, 206, 234, 0.16), transparent 36%),
    var(--paper) !important;
}
html.pdf-export .slide::before, html.pdf-export .slide::after { display: none !important; }
html.pdf-export .slide:last-child { page-break-after: auto; break-after: auto; }
html.pdf-export [data-anim] { opacity: 1 !important; transform: none !important; }
`;

const SLIDES_HTML = `
<!-- ==================== P01 · 封面 ==================== -->
<section class="slide light" data-slide-id="cover">
  <div class="chrome">
    <div>软件工程课程设计 · 期末答辩</div>
    <div>VOL.01 · V0.1.0 LIVE</div>
  </div>
  <div class="frame grid-2-6-6" style="align-items:center; flex:1; gap:4.5vw;">
    <div>
      <div class="wg-kicker" data-anim>WEBGUIDE AI · 网页抬头显示 HUD</div>
      <h1 style="font-family:var(--serif-zh); font-weight:700; font-size:4.4vw; line-height:1.18; letter-spacing:-0.015em; color:var(--text-primary);" data-anim>
        复杂网页，<br><span style="color:var(--accent-display);">下一步看得见。</span>
      </h1>
      <p class="wg-sub" style="margin-top:2.4vh;" data-anim>
        面向复杂网页软件的实时操作引导平台。<br>蓝框指路、人亲手点、程序直读 DOM 核验终点。
      </p>
      <div class="p01-tags" data-anim>
        <span class="p01-tag">Chrome / Edge MV3</span>
        <span class="p01-tag">MySQL + Redis 治理</span>
        <span class="p01-tag acc">webguide.chuzhitairan.com</span>
      </div>
      <div class="meta-row" style="margin-top:4.2vh; font-size:14px; color:var(--text-helper);" data-anim>
        <span>主讲 @chuzhitairan</span><span>·</span><span>成员 @2454301 / @3377937120 / @6lose3 / @chaojizhu7</span>
      </div>
    </div>
    <div class="p01-shot" data-anim>
      <img src="${IMG.siteHero}" alt="WebGuide AI 公网官网实景">
      <div class="p01-cap">
        <span>公网线上实景 · v0.1.0 运行于腾讯云</span>
        <span>HTTPS · 200 OK</span>
      </div>
    </div>
  </div>
  <div class="foot">
    <div>WebGuide AI · 2026–2027 期末答辩</div>
    <div>01 / 10</div>
  </div>
</section>

<!-- ==================== P02 · 二维定位图 × 同屏交互模拟器（零文字罗列） ==================== -->
<section class="slide light" data-slide-id="modes">
  <div class="chrome">
    <div>第一幕 · 为什么还要做网页引导</div>
    <div>ACT I · 02 / 10</div>
  </div>
  <div class="wg-head-row">
    <div>
      <div class="wg-kicker" data-anim>POSITIONING MAP · 二维定位与交互对比</div>
      <h2 class="wg-h1" data-anim>全自动 Agent 越来越强，我们站在哪里？</h2>
    </div>
    <div class="wg-seg" data-p02-tabs data-anim>
      <button type="button" data-mode="chat">01 问大模型</button>
      <button type="button" data-mode="agent">02 全自动 Agent</button>
      <button type="button" data-mode="hud" class="is-active">03 WebGuide HUD</button>
    </div>
  </div>

  <div class="p02-stage" data-anim>
    <!-- 左：二维坐标定位图（直接用空间位置表达逻辑） -->
    <div class="p02-quad-wrap">
      <svg viewBox="0 0 620 434" width="100%" style="display:block;" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <marker id="ax-arr" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
            <path d="M 1 1 L 9 5 L 1 9 z" fill="#7E8799"/>
          </marker>
        </defs>
        <!-- 右上黄金区微淡底色 -->
        <rect x="322" y="42" width="272" height="170" rx="8" fill="rgba(59,90,161,0.08)" stroke="rgba(59,90,161,0.28)" stroke-dasharray="6 5"/>
        <text x="582" y="66" text-anchor="end" font-family="Consolas, Noto Sans SC, sans-serif" font-size="12.5" font-weight="700" fill="#3B5AA1">高信任复杂网页 · 甜点区</text>

        <!-- 十字虚线与坐标轴 -->
        <line x1="56" y1="212" x2="594" y2="212" stroke="#CED1DA" stroke-width="1.4" stroke-dasharray="5 5"/>
        <line x1="322" y1="42" x2="322" y2="384" stroke="#CED1DA" stroke-width="1.4" stroke-dasharray="5 5"/>
        <!-- 主轴线 -->
        <line x1="56" y1="384" x2="598" y2="384" stroke="#7E8799" stroke-width="2" marker-end="url(#ax-arr)"/>
        <line x1="56" y1="384" x2="56" y2="34" stroke="#7E8799" stroke-width="2" marker-end="url(#ax-arr)"/>

        <!-- 轴语义标注（彻底避开节点文字） -->
        <text x="68" y="26" font-family="Noto Sans SC, sans-serif" font-size="14" font-weight="700" fill="#0C1936">↑ 方向盘留给人（高权限可控）</text>
        <text x="68" y="232" font-family="Noto Sans SC, sans-serif" font-size="12" fill="#8A94A8">↓ 隔空盲猜 / 全权交出方向盘</text>
        <text x="596" y="414" text-anchor="end" font-family="Noto Sans SC, sans-serif" font-size="14" font-weight="700" fill="#0C1936">直读实时真实界面 →</text>
        <text x="58" y="414" font-family="Noto Sans SC, sans-serif" font-size="12.5" fill="#7E8799">看不见页面</text>

        <!-- 节点 1：纯文字问大模型 -->
        <g class="p02-node" data-p02-node="chat">
          <circle cx="188" cy="292" r="22" fill="#E9EDF5" stroke="#7E8799" stroke-width="2"/>
          <text x="188" y="298" text-anchor="middle" font-family="Consolas, sans-serif" font-size="15" font-weight="700" fill="#424E67">01</text>
          <text x="188" y="334" text-anchor="middle" font-family="Noto Serif SC, serif" font-size="17" font-weight="700" fill="#0C1936">纯文字问大模型</text>
          <text x="188" y="356" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="13" fill="#5A6680">像电话问路 · 易指错</text>
        </g>

        <!-- 节点 2：全自动 Agent -->
        <g class="p02-node" data-p02-node="agent">
          <circle cx="462" cy="292" r="22" fill="#FFF4E5" stroke="#C5985A" stroke-width="2"/>
          <text x="462" y="298" text-anchor="middle" font-family="Consolas, sans-serif" font-size="15" font-weight="700" fill="#8B561E">02</text>
          <text x="462" y="334" text-anchor="middle" font-family="Noto Serif SC, serif" font-size="17" font-weight="700" fill="#0C1936">全自动代操作 Agent</text>
          <text x="462" y="356" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="13" fill="#5A6680">像自动驾驶 · 跑腿高效但难托底</text>
        </g>

        <!-- 节点 3：WebGuide AI（高亮主坐标） -->
        <g class="p02-node" data-p02-node="hud">
          <circle cx="462" cy="128" r="34" fill="rgba(59,90,161,0.16)" class="svg-pulse"/>
          <circle cx="462" cy="128" r="24" fill="#3B5AA1" stroke="#FFFFFF" stroke-width="2.5"/>
          <text x="462" y="134" text-anchor="middle" font-family="Consolas, sans-serif" font-size="16" font-weight="700" fill="#FFFFFF">03</text>
          <text x="462" y="176" text-anchor="middle" font-family="Noto Serif SC, serif" font-size="20" font-weight="700" fill="#3B5AA1">WebGuide AI</text>
          <text x="462" y="198" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="13.5" font-weight="600" fill="#2E6B4F">车载抬头显示 HUD · 本项目</text>
        </g>
      </svg>
    </div>

    <!-- 右：同屏三模式交互模拟窗（点击上方标签或左侧坐标点切换） -->
    <div class="p02-sim-wrap">
      <div class="p02-sim-top">
        <span style="font-family:var(--serif-zh); font-size:21px; font-weight:700; color:var(--text-primary);" id="p02-sim-title">WebGuide AI · 车载抬头显示 HUD</span>
        <span style="font-family:var(--mono); font-size:12.5px; color:var(--text-helper);">点击标签或左图切换</span>
      </div>

      <div class="p02-sim-stage">
        <div class="p02-sim-panel" data-p02-panel="chat">
          <img src="${IMG.illusChat}" alt="纯文字问大模型">
          <div class="p02-sim-badge muted">隔空文字描述 · 看不见改版界面与同名按钮，点完不知真假</div>
        </div>
        <div class="p02-sim-panel" data-p02-panel="agent">
          <img src="${IMG.illusAgent}" alt="全自动 Agent">
          <div class="p02-sim-badge warn">低风险跑腿很高效 · 遇到云控制台删改与审批，仍需人兜底把关</div>
        </div>
        <div class="p02-sim-panel is-active" data-p02-panel="hud">
          <img src="${IMG.illusHud}" alt="WebGuide AI HUD">
          <div class="p02-sim-badge ok">✓ 蓝框精准指路 · 人亲手点击 · DOM 真值核验 · 复用 0 调用</div>
        </div>
      </div>

      <div class="p02-sim-foot">
        <span id="p02-sim-sub"><strong>核心差异：</strong>不抢方向盘，把“看得见 + 验得真 + 可复用”做成网页上的安全副驾驶。</span>
      </div>
    </div>
  </div>

  <div class="p02-thesis" data-anim>
    <strong>长远价值：</strong>即便全自动操作继续跃升，我们沉淀的 <strong>DOM 核验裁判层 + 共享经验记忆层</strong>，仍是未来可靠 Agent 绕不开的底层基建。
  </div>
  <div class="foot" style="margin-top:1.4vh;">
    <div>WebGuide AI · 产品定位</div>
    <div>02 / 10</div>
  </div>
</section>

<!-- ==================== P03 · 端云协同全景图（动态流光 + 分组聚焦） ==================== -->
<section class="slide dark" data-slide-id="architecture">
  <div class="chrome">
    <div>第二幕 · 端云全栈架构</div>
    <div>ACT II · 03 / 10</div>
  </div>
  <div class="wg-head-row">
    <div>
      <div class="wg-kicker" data-anim>FULL-STACK ARCHITECTURE · 腾讯云线上实态</div>
      <h2 class="wg-h1" data-anim>已上线运行的完整产品：从扩展到云端治理</h2>
    </div>
    <div style="display:flex; align-items:center; gap:14px;" data-anim>
      <div class="wg-seg" data-p03-filter>
        <button type="button" data-f="all" class="is-active">全景</button>
        <button type="button" data-f="byok">默认直连</button>
        <button type="button" data-f="cloud">云端治理</button>
      </div>
      <span class="wg-live-pill"><span class="wg-live-dot"></span>v0.1.0 LIVE</span>
    </div>
  </div>

  <div style="flex:1; display:flex; align-items:center; justify-content:center; margin-top:1.2vh;" data-anim>
    <svg id="p03-svg" viewBox="0 0 1680 610" width="100%" style="max-height:60vh; display:block;" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <marker id="arr-b" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M 1 1 L 9 5 L 1 9 z" fill="#8FB3FF"/>
        </marker>
        <marker id="arr-w" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M 1 1 L 9 5 L 1 9 z" fill="#D4DDF0"/>
        </marker>
      </defs>

      <!-- 顶部 BYOK 直连虚线通道（带柔缓流光动效） -->
      <g class="arch-grp" data-arch="byok">
        <path d="M 220 112 L 220 50 Q 220 36 234 36 L 1446 36 Q 1460 36 1460 50 L 1460 102"
              fill="none" stroke="#8FB3FF" stroke-width="2.6" class="svg-flow-slow" marker-end="url(#arr-b)"/>
        <rect x="650" y="16" width="380" height="40" rx="20" fill="#172B54" stroke="#8FB3FF" stroke-width="1.5"/>
        <text x="840" y="42" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="17" font-weight="600" fill="#D9E6FF">默认模式：个人 API Key 浏览器直连</text>
      </g>

      <!-- 左区：浏览器端 MV3 扩展 -->
      <g class="arch-grp" data-arch="both">
        <rect x="20" y="114" width="400" height="390" rx="14" fill="rgba(255,255,255,0.05)" stroke="#8FB3FF" stroke-width="1.8"/>
        <rect x="44" y="138" width="352" height="44" rx="6" fill="#3B5AA1"/>
        <text x="220" y="166" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="18" font-weight="700" fill="#FFFFFF">浏览器端 · Chrome / Edge 扩展</text>

        <rect x="44" y="204" width="352" height="80" rx="8" fill="rgba(255,255,255,0.06)" stroke="rgba(237,238,242,0.18)"/>
        <text x="68" y="238" font-family="Noto Serif SC, serif" font-size="21" font-weight="700" fill="#EDEEF2">浮窗与悬浮球</text>
        <text x="68" y="266" font-family="Noto Sans SC, sans-serif" font-size="15.5" fill="#AEBBD4">无密钥登记防伪造 · 随时收起停框</text>

        <rect x="44" y="302" width="352" height="80" rx="8" fill="rgba(255,255,255,0.06)" stroke="rgba(237,238,242,0.18)"/>
        <text x="68" y="336" font-family="Noto Serif SC, serif" font-size="21" font-weight="700" fill="#EDEEF2">轻量观察 × 蓝框核验</text>
        <text x="68" y="364" font-family="Noto Sans SC, sans-serif" font-size="15.5" fill="#AEBBD4">首读 ≤40 控件 · 四类确定性 DOM 核验</text>

        <rect x="44" y="400" width="352" height="80" rx="8" fill="rgba(143,179,255,0.12)" stroke="#8FB3FF" stroke-width="1.2"/>
        <text x="68" y="434" font-family="Noto Serif SC, serif" font-size="21" font-weight="700" fill="#8FB3FF">本机经验召回</text>
        <text x="68" y="462" font-family="Noto Sans SC, sans-serif" font-size="15.5" fill="#D4E2FF">复用已验证路径 · 0 次模型调用</text>
      </g>

      <!-- 中区：腾讯云上海 Docker 隔离内网 + 左右连线 -->
      <g class="arch-grp" data-arch="cloud">
        <line x1="432" y1="310" x2="528" y2="310" stroke="#D4DDF0" stroke-width="2.5" marker-start="url(#arr-w)" marker-end="url(#arr-w)"/>
        <text x="480" y="290" text-anchor="middle" font-family="Consolas, monospace" font-size="15" font-weight="700" fill="#D4DDF0">HTTPS</text>
        <text x="480" y="340" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="14" fill="#AEBBD4">目录 / 托管</text>

        <rect x="540" y="114" width="600" height="390" rx="14" fill="rgba(255,255,255,0.06)" stroke="rgba(237,238,242,0.42)" stroke-width="2"/>
        <rect x="564" y="138" width="552" height="44" rx="6" fill="rgba(237,238,242,0.14)"/>
        <text x="840" y="166" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="18" font-weight="700" fill="#EDEEF2">云端服务 · 腾讯云上海 Docker 隔离内网</text>

        <rect x="564" y="202" width="552" height="58" rx="8" fill="rgba(255,255,255,0.06)" stroke="rgba(237,238,242,0.2)"/>
        <text x="588" y="238" font-family="Noto Serif SC, serif" font-size="20" font-weight="700" fill="#EDEEF2">Caddy HTTPS 网关</text>
        <text x="1092" y="237" text-anchor="end" font-family="Consolas, monospace" font-size="15" fill="#8FB3FF">官网 · 控制台 · 严格 CSP</text>

        <rect x="564" y="278" width="266" height="96" rx="8" fill="rgba(255,255,255,0.06)" stroke="rgba(237,238,242,0.2)"/>
        <text x="588" y="314" font-family="Noto Serif SC, serif" font-size="20" font-weight="700" fill="#EDEEF2">Fastify API</text>
        <text x="588" y="346" font-family="Noto Sans SC, sans-serif" font-size="15" fill="#AEBBD4">经验治理 · 角色鉴权 · SSE 托管</text>

        <rect x="850" y="278" width="266" height="96" rx="8" fill="rgba(255,255,255,0.06)" stroke="rgba(237,238,242,0.2)"/>
        <text x="874" y="314" font-family="Noto Serif SC, serif" font-size="20" font-weight="700" fill="#EDEEF2">后台 Worker</text>
        <text x="874" y="346" font-family="Noto Sans SC, sans-serif" font-size="15" fill="#AEBBD4">命中汇总 · 自动熔断与清理</text>

        <rect x="564" y="392" width="552" height="88" rx="8" fill="rgba(143,179,255,0.11)" stroke="#8FB3FF" stroke-width="1.2"/>
        <line x1="840" y1="406" x2="840" y2="466" stroke="rgba(143,179,255,0.38)" stroke-width="1.5"/>
        <text x="588" y="428" font-family="Noto Serif SC, serif" font-size="19.5" font-weight="700" fill="#FFFFFF">MySQL 8.4（仅内网）</text>
        <text x="588" y="458" font-family="Noto Sans SC, sans-serif" font-size="15" fill="#C6D6F2">候选池 · 不可变发布 · Eval</text>
        <text x="864" y="428" font-family="Noto Serif SC, serif" font-size="19.5" font-weight="700" fill="#FFFFFF">Redis 7.4（仅内网）</text>
        <text x="864" y="458" font-family="Noto Sans SC, sans-serif" font-size="15" fill="#C6D6F2">单调世代缓存 · 防刷限流</text>

        <line x1="1152" y1="210" x2="1248" y2="210" stroke="#8FB3FF" stroke-width="2.5" marker-end="url(#arr-b)"/>
        <text x="1200" y="192" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="14" font-weight="600" fill="#8FB3FF">邀请制 SSE</text>
        <line x1="1152" y1="408" x2="1248" y2="408" stroke="#D4DDF0" stroke-width="2.5" marker-start="url(#arr-w)" marker-end="url(#arr-w)"/>
        <text x="1200" y="388" text-anchor="middle" font-family="Consolas, monospace" font-size="14" font-weight="700" fill="#D4DDF0">RBAC / 快照</text>

        <!-- 线上控制台 -->
        <rect x="1260" y="322" width="400" height="182" rx="14" fill="rgba(255,255,255,0.08)" stroke="rgba(237,238,242,0.38)" stroke-width="1.6"/>
        <text x="1288" y="360" font-family="Consolas, monospace" font-size="13.5" font-weight="700" fill="#8FE6C0" letter-spacing="2">WEB CONSOLE · PUBLIC</text>
        <text x="1288" y="404" font-family="Noto Serif SC, serif" font-size="26" font-weight="700" fill="#FFFFFF">线上控制台 /console/</text>
        <text x="1288" y="442" font-family="Noto Sans SC, sans-serif" font-size="16" fill="#C9D8F4">经验审核回滚 · Trace 瀑布图</text>
        <text x="1288" y="470" font-family="Noto Sans SC, sans-serif" font-size="16" fill="#C9D8F4">Eval 对比（公开页 0 次 DB 查询）</text>
      </g>

      <!-- 右上：17 家大模型 -->
      <g class="arch-grp" data-arch="both">
        <rect x="1260" y="114" width="400" height="182" rx="14" fill="rgba(143,179,255,0.12)" stroke="#8FB3FF" stroke-width="1.6"/>
        <text x="1288" y="152" font-family="Consolas, monospace" font-size="13.5" font-weight="700" fill="#8FB3FF" letter-spacing="2">EXTERNAL LLMS</text>
        <text x="1288" y="196" font-family="Noto Serif SC, serif" font-size="26" font-weight="700" fill="#FFFFFF">17 家模型预设</text>
        <text x="1288" y="234" font-family="Noto Sans SC, sans-serif" font-size="16" fill="#C9D8F4">默认 DeepSeek · 兼容 OpenAI /</text>
        <text x="1288" y="262" font-family="Noto Sans SC, sans-serif" font-size="16" fill="#C9D8F4">Claude / Gemini，密钥仅存内存</text>
      </g>

      <!-- 底部三段演进时间线 -->
      <line x1="120" y1="548" x2="1560" y2="548" stroke="rgba(237,238,242,0.26)" stroke-width="2"/>
      <circle cx="260" cy="548" r="7" fill="#8FB3FF"/>
      <text x="260" y="586" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="16.5" fill="#D4DDF0"><tspan font-weight="700" fill="#8FB3FF">M1 · v0.0.1–11</tspan>  实时引导与防幻觉</text>
      <circle cx="840" cy="548" r="7" fill="#8FB3FF"/>
      <text x="840" y="586" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="16.5" fill="#D4DDF0"><tspan font-weight="700" fill="#8FB3FF">M2 · v0.0.12</tspan>  云端治理与控制台</text>
      <circle cx="1400" cy="548" r="9" fill="#8FE6C0"/>
      <text x="1400" y="586" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="16.5" fill="#FFFFFF"><tspan font-weight="700" fill="#8FE6C0">当前 · v0.1.0</tspan>  防刷自动治理 · 腾讯云上线</text>
    </svg>
  </div>

  <div class="foot">
    <div>WebGuide AI · 端云全栈架构</div>
    <div>03 / 10</div>
  </div>
</section>

<!-- ==================== P04 · 现场演示 1 · M1（居中大实景图 + 直接引线标注） ==================== -->
<section class="slide light" data-slide-id="demo-m1">
  <div class="chrome">
    <div>第三幕 · 里程碑 M1 现场演示</div>
    <div>ACT III · 04 / 10</div>
  </div>
  <div class="wg-head-row">
    <div>
      <div class="wg-kicker" data-anim>LIVE DEMO 01 · 即将切换浏览器真机实操</div>
      <h2 class="wg-h1" data-anim>眼见为实：真实网页上的蓝框指路</h2>
    </div>
    <span class="wg-live-pill" data-anim><span class="wg-live-dot"></span>LIVE DEMO · M1</span>
  </div>

  <div class="p04-canvas" data-anim>
    <div class="p04-board" id="p04-board">
      <!-- 左侧引线标注 ① -->
      <div class="p04-callouts-left">
        <div class="p04-pin-card" data-p04-pin="1" style="margin-top: 26vh;">
          <div class="p04-pin-k">PIN 01 · 起步</div>
          <div class="p04-pin-t">一句话说出目标</div>
          <div class="p04-pin-s">按真实页面实时定位，无需脚本</div>
        </div>
      </div>

      <!-- 中央大实景界面图 -->
      <div class="p04-img-box">
        <img src="${IMG.demoCard}" alt="Figma 真实蓝框高亮示意">
        <div class="p01-cap" style="margin-top:10px;">
          <span>真实网页蓝框示意 · 点击两侧标注可单点聚焦</span>
          <span>v0.1.0 MV3</span>
        </div>
      </div>

      <!-- 右侧引线标注 ②③ -->
      <div class="p04-callouts-right">
        <div class="p04-pin-card" data-p04-pin="3">
          <div class="p04-pin-k">PIN 03 · 随时可控</div>
          <div class="p04-pin-t">停止/换页即清框</div>
          <div class="p04-pin-s">代次令牌作废旧回复，零残留</div>
        </div>
        <div class="p04-pin-card" data-p04-pin="2">
          <div class="p04-pin-k">PIN 02 · 人亲点</div>
          <div class="p04-pin-t">蓝框指路绝不代点</div>
          <div class="p04-pin-s">点击后重读 DOM，到达才收尾</div>
        </div>
      </div>

      <!-- 直接指向截图对应坐标的 SVG 极细引线与锚点圆 -->
      <svg class="p04-lines-overlay" viewBox="0 0 1660 660" preserveAspectRatio="none" xmlns="http://www.w3.org/2000/svg">
        <!-- Pin 1 -> 底部蓝色图标与任务条 -->
        <g data-p04-line="1" class="arch-grp">
          <path d="M 300 492 L 490 492" fill="none" stroke="#3B5AA1" stroke-width="2"/>
          <circle cx="490" cy="492" r="11" fill="rgba(59,90,161,0.22)" class="svg-pulse"/>
          <circle cx="490" cy="492" r="5" fill="#3B5AA1"/>
        </g>
        <!-- Pin 2 -> 底部工具栏蓝框 Design 按钮 -->
        <g data-p04-line="2" class="arch-grp">
          <path d="M 1360 486 L 1164 486 L 854 416" fill="none" stroke="#3B5AA1" stroke-width="2"/>
          <circle cx="854" cy="416" r="12" fill="rgba(59,90,161,0.26)" class="svg-pulse"/>
          <circle cx="854" cy="416" r="5.5" fill="#3B5AA1"/>
        </g>
        <!-- Pin 3 -> 右侧属性栏 Draw 模式状态区 -->
        <g data-p04-line="3" class="arch-grp">
          <path d="M 1360 176 L 1068 176" fill="none" stroke="#2E6B4F" stroke-width="2"/>
          <circle cx="1068" cy="176" r="11" fill="rgba(46,107,79,0.22)" class="svg-pulse"/>
          <circle cx="1068" cy="176" r="5" fill="#2E6B4F"/>
        </g>
      </svg>
    </div>
  </div>

  <div class="foot">
    <div>WebGuide AI · 里程碑 M1 现场演示</div>
    <div>04 / 10</div>
  </div>
</section>

<!-- ==================== P05 · 防幻觉（动态消歧开关 × 4 格微缩视觉证明） ==================== -->
<section class="slide light" data-slide-id="anti-hallucination">
  <div class="chrome">
    <div>第四幕（上）· 防幻觉机制</div>
    <div>ACT IV · 05 / 10</div>
  </div>
  <div class="wg-head-row">
    <div>
      <div class="wg-kicker" data-anim>ANTI-HALLUCINATION · 模型提建议，程序做裁判</div>
      <h2 class="wg-h1" data-anim>两个「Export settings」，怎么绝不指错？</h2>
    </div>
    <div class="wg-seg" data-p05-toggle data-anim>
      <button type="button" data-verify="off">无核验（易指错）</button>
      <button type="button" data-verify="on" class="is-active">开启 DOM 核验</button>
    </div>
  </div>

  <div class="p05-stage" data-anim>
    <!-- 左：可交互切换“无核验误标 vs DOM 核验精准命中” -->
    <div class="p05-left">
      <div style="display:flex; justify-content:space-between; align-items:center;">
        <span style="font-family:var(--serif-zh); font-size:21px; font-weight:700; color:var(--text-primary);">目标：找到 <span style="color:var(--accent-display);">Pricing Card</span> 导出入口</span>
        <span id="p05-status-badge" style="font-family:var(--mono); font-size:13px; font-weight:700; color:#2E6B4F; background:#EBF5F0; padding:5px 12px;">✓ 归属卡片核验通过 · 0 误报</span>
      </div>

      <svg class="p05-mock-svg" viewBox="0 0 820 430" width="100%" style="display:block; margin:auto 0;" xmlns="http://www.w3.org/2000/svg">
        <rect x="4" y="4" width="812" height="422" rx="12" fill="#F4F6FA" stroke="#C5CDDC" stroke-width="1.8"/>
        <path d="M 4 16 Q 4 4 16 4 L 804 4 Q 816 4 816 16 L 816 64 L 4 64 Z" fill="#0C1936"/>
        <text x="28" y="41" font-family="Noto Sans SC, sans-serif" font-size="16" font-weight="600" fill="#B5C4E0">设计画布 · 顶部工具栏</text>

        <!-- 顶部同名干扰按钮 -->
        <rect x="308" y="16" width="182" height="36" rx="6" fill="rgba(196,69,85,0.22)" stroke="#E87A86" stroke-width="2" stroke-dasharray="6 4"/>
        <text x="399" y="40" text-anchor="middle" font-family="Consolas, sans-serif" font-size="15" font-weight="700" fill="#FFB3BC">Export settings</text>
        <rect x="510" y="17" width="276" height="34" rx="17" fill="#A63442"/>
        <text x="648" y="39" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="14.5" font-weight="700" fill="#FFFFFF">✕ 干扰项：导出整张画稿</text>

        <!-- 左侧画布 -->
        <rect x="24" y="86" width="448" height="316" rx="10" fill="#FFFFFF" stroke="#DCE2EE" stroke-width="1.5"/>
        <rect x="54" y="138" width="152" height="206" rx="8" fill="#F6F8FC" stroke="#CFD7E6" stroke-width="1.5"/>
        <text x="130" y="174" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="15" font-weight="600" fill="#7D8BA6">Draft Cover</text>
        <rect x="76" y="198" width="108" height="10" rx="5" fill="#E3E8F2"/>
        <rect x="76" y="220" width="80" height="10" rx="5" fill="#E3E8F2"/>

        <rect x="236" y="102" width="166" height="28" rx="4" fill="#3B5AA1"/>
        <text x="319" y="121" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="13.5" font-weight="700" fill="#FFFFFF">已选中 · Pricing Card</text>
        <rect x="236" y="134" width="204" height="232" rx="10" fill="#EDF1FA" stroke="#3B5AA1" stroke-width="2.6"/>
        <text x="338" y="182" text-anchor="middle" font-family="Noto Serif SC, serif" font-size="21" font-weight="700" fill="#0C1936">Pricing Card</text>
        <rect x="266" y="206" width="144" height="12" rx="6" fill="#C0CEEA"/>
        <rect x="266" y="232" width="108" height="12" rx="6" fill="#D5DFF2"/>
        <rect x="266" y="286" width="144" height="46" rx="8" fill="#3B5AA1"/>
        <text x="338" y="315" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="16" font-weight="700" fill="#FFFFFF">¥99 / 月</text>

        <!-- 右侧属性栏 -->
        <rect x="492" y="86" width="304" height="316" rx="10" fill="#FFFFFF" stroke="#3B5AA1" stroke-width="1.8"/>
        <path d="M 492 96 Q 492 86 502 86 L 786 86 Q 796 86 796 96 L 796 132 L 492 132 Z" fill="#E6ECF8"/>
        <text x="514" y="116" font-family="Noto Sans SC, sans-serif" font-size="16.5" font-weight="700" fill="#2C4682">属性栏：Pricing Card</text>
        <rect x="514" y="156" width="260" height="26" rx="6" fill="#F1F4FA"/>
        <rect x="514" y="196" width="198" height="26" rx="6" fill="#F1F4FA"/>

        <!-- 正确按钮基础外观 -->
        <rect x="522" y="262" width="244" height="48" rx="8" fill="#E4EAF6" stroke="#B5BAC6"/>
        <text x="644" y="292" text-anchor="middle" font-family="Consolas, Noto Sans SC, sans-serif" font-size="17" font-weight="700" fill="#424E67">Export settings</text>

        <!-- 开启核验状态：精准靛蓝高亮 -->
        <g id="p05-right-ring" class="p05-state" style="opacity:1;">
          <rect x="510" y="250" width="268" height="72" rx="12" fill="rgba(59,90,161,0.14)" stroke="#3B5AA1" stroke-width="3.2"/>
          <rect x="522" y="262" width="244" height="48" rx="8" fill="#3B5AA1"/>
          <text x="644" y="292" text-anchor="middle" font-family="Consolas, Noto Sans SC, sans-serif" font-size="17" font-weight="700" fill="#FFFFFF">✓ Export settings</text>
          <text x="644" y="362" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="15.5" font-weight="700" fill="#2C4682">先验归属标题，再滚入精准高亮</text>
        </g>

        <!-- 无核验状态：置于最顶层，绝不被画布遮挡 -->
        <g id="p05-wrong-ring" class="p05-state" style="opacity:0;">
          <rect x="300" y="9" width="198" height="50" rx="10" fill="rgba(220,38,38,0.22)" stroke="#FF6B7A" stroke-width="3.5"/>
          <polygon points="399,62 391,72 407,72" fill="#A63442"/>
          <rect x="242" y="71" width="314" height="38" rx="6" fill="#A63442" stroke="#FFFFFF" stroke-width="1.5"/>
          <text x="399" y="95" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="14.5" font-weight="700" fill="#FFFFFF">✕ 幻觉翻车：指错整页按钮还报完成</text>
        </g>
      </svg>

      <div class="p05-left-foot">
        <span><strong>裁判铁律：</strong>同名按钮必校验所属卡片与上下文；同栏重名则主动拦截，绝不盲指。</span>
        <span style="font-family:var(--mono); font-size:12px; color:var(--text-helper);">右上角可切换对比</span>
      </div>
    </div>

    <!-- 右：2×2 四格“✕ 假完成 → ✓ 真证据”微缩图文对照（用图取代四段说明字） -->
    <div class="p05-proof-grid">
      <div class="p05-proof-card">
        <div class="p05-proof-hd"><span class="p05-proof-t">找入口核验</span><span class="p05-proof-n">01</span></div>
        <svg class="p05-proof-svg" viewBox="0 0 280 92" xmlns="http://www.w3.org/2000/svg">
          <rect x="4" y="14" width="108" height="64" rx="6" fill="#F8EEF0" stroke="#D4A6AE" stroke-dasharray="4 3"/>
          <text x="58" y="42" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="13" font-weight="700" fill="#923E48">✕ 只亮区域标题</text>
          <rect x="22" y="54" width="72" height="10" rx="4" fill="#E6C6CC"/>
          <path d="M 122 46 H 154" stroke="#3B5AA1" stroke-width="2.2"/><polygon points="150,41 160,46 150,51" fill="#3B5AA1"/>
          <rect x="166" y="14" width="110" height="64" rx="6" fill="#EBF5F0" stroke="#2E6B4F" stroke-width="1.8"/>
          <text x="221" y="40" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="12.5" font-weight="700" fill="#2E6B4F">✓ 唯一所属按钮</text>
          <rect x="184" y="50" width="74" height="18" rx="4" fill="#3B5AA1"/>
        </svg>
        <div class="p05-proof-k">同栏重名则主动拦截，绝不盲指</div>
      </div>

      <div class="p05-proof-card">
        <div class="p05-proof-hd"><span class="p05-proof-t">到界面核验</span><span class="p05-proof-n">02</span></div>
        <svg class="p05-proof-svg" viewBox="0 0 280 92" xmlns="http://www.w3.org/2000/svg">
          <rect x="4" y="14" width="108" height="64" rx="6" fill="#F8EEF0" stroke="#D4A6AE" stroke-dasharray="4 3"/>
          <text x="58" y="38" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="13" font-weight="700" fill="#923E48">✕ 列表页链接</text>
          <line x1="20" y1="52" x2="96" y2="52" stroke="#C59AA3" stroke-width="2"/>
          <line x1="20" y1="64" x2="78" y2="64" stroke="#D8BBC1" stroke-width="2"/>
          <path d="M 122 46 H 154" stroke="#3B5AA1" stroke-width="2.2"/><polygon points="150,41 160,46 150,51" fill="#3B5AA1"/>
          <rect x="166" y="14" width="110" height="64" rx="6" fill="#EBF5F0" stroke="#2E6B4F" stroke-width="1.8"/>
          <text x="221" y="38" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="12.5" font-weight="700" fill="#2E6B4F">✓ 详情页+正文</text>
          <rect x="180" y="48" width="82" height="20" rx="3" fill="#CBE5D7"/>
        </svg>
        <div class="p05-proof-k">仅见列表标题继续指路，不提前收尾</div>
      </div>

      <div class="p05-proof-card">
        <div class="p05-proof-hd"><span class="p05-proof-t">改设置核验</span><span class="p05-proof-n">03</span></div>
        <svg class="p05-proof-svg" viewBox="0 0 280 92" xmlns="http://www.w3.org/2000/svg">
          <rect x="4" y="14" width="108" height="64" rx="6" fill="#F8EEF0" stroke="#D4A6AE" stroke-dasharray="4 3"/>
          <text x="58" y="38" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="13" font-weight="700" fill="#923E48">✕ 仅展开菜单</text>
          <rect x="28" y="50" width="60" height="18" rx="9" fill="#E2C8CD"/>
          <circle cx="38" cy="59" r="6" fill="#FFFFFF"/>
          <path d="M 122 46 H 154" stroke="#3B5AA1" stroke-width="2.2"/><polygon points="150,41 160,46 150,51" fill="#3B5AA1"/>
          <rect x="166" y="14" width="110" height="64" rx="6" fill="#EBF5F0" stroke="#2E6B4F" stroke-width="1.8"/>
          <text x="221" y="38" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="12.5" font-weight="700" fill="#2E6B4F">✓ 真实选中生效</text>
          <rect x="191" y="50" width="60" height="18" rx="9" fill="#2E6B4F"/>
          <circle cx="241" cy="59" r="6" fill="#FFFFFF"/>
        </svg>
        <div class="p05-proof-k">实查选中态、主题或实测字号变化</div>
      </div>

      <div class="p05-proof-card">
        <div class="p05-proof-hd"><span class="p05-proof-t">网页外结果确认</span><span class="p05-proof-n">04</span></div>
        <svg class="p05-proof-svg" viewBox="0 0 280 92" xmlns="http://www.w3.org/2000/svg">
          <rect x="4" y="14" width="108" height="64" rx="6" fill="#FFF5E6" stroke="#D4B07A" stroke-dasharray="4 3"/>
          <text x="58" y="42" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="13" font-weight="700" fill="#8B561E">? 已下载到电脑</text>
          <text x="58" y="64" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="11.5" fill="#9C7338">浏览器不可见</text>
          <path d="M 122 46 H 154" stroke="#3B5AA1" stroke-width="2.2"/><polygon points="150,41 160,46 150,51" fill="#3B5AA1"/>
          <rect x="166" y="14" width="110" height="64" rx="6" fill="#E4EAF6" stroke="#3B5AA1" stroke-width="1.8"/>
          <text x="221" y="42" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="12.5" font-weight="700" fill="#2C4682">✓ 请用户亲眼确认</text>
          <text x="221" y="64" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="11.5" fill="#424E67">列清已核对项</text>
        </svg>
        <div class="p05-proof-k">看不到的外部结果绝不替用户瞎猜</div>
      </div>
    </div>
  </div>

  <div class="foot">
    <div>WebGuide AI · 四类确定性 DOM 核验</div>
    <div>05 / 10</div>
  </div>
</section>

<!-- ==================== P06 · 核心双闭环（流光动效 + 4 步聚焦） ==================== -->
<section class="slide dark" data-slide-id="dual-loop">
  <div class="chrome">
    <div>第四幕（下）· 安全自进化闭环</div>
    <div>ACT IV · 06 / 10</div>
  </div>
  <div class="wg-head-row">
    <div>
      <div class="wg-kicker" data-anim>DUAL CLOSED-LOOP · ADR-002 / ADR-004</div>
      <h2 class="wg-h1" data-anim>核心双闭环：防幻觉引导 × 端云安全自进化</h2>
    </div>
    <div class="wg-seg" data-p06-stage data-anim>
      <button type="button" data-st="all" class="is-active">全览</button>
      <button type="button" data-st="1">① 上环防幻觉</button>
      <button type="button" data-st="2">② 沉淀隔离</button>
      <button type="button" data-st="3">③ 晋升缓存</button>
      <button type="button" data-st="4">④ 回流与熔断</button>
    </div>
  </div>

  <div style="flex:1; display:flex; align-items:center; justify-content:center; margin-top:1vh;" data-anim>
    <svg id="p06-svg" viewBox="0 0 1680 620" width="100%" style="max-height:62vh; display:block;" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <marker id="dl-b" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto">
          <path d="M 1 1 L 9 5 L 1 9 z" fill="#8FB3FF"/>
        </marker>
        <marker id="dl-g" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto">
          <path d="M 1 1 L 9 5 L 1 9 z" fill="#8FE6C0"/>
        </marker>
      </defs>

      <!-- 外侧回流闭环（带柔缓流光粒子） -->
      <g class="loop-grp" data-st-mask="4">
        <path d="M 1160 538 L 1160 578 L 28 578 L 28 42 L 800 42 L 800 84"
              fill="none" stroke="rgba(143,179,255,0.34)" stroke-width="2.6"/>
        <path d="M 1160 538 L 1160 578 L 28 578 L 28 42 L 800 42 L 800 84"
              fill="none" stroke="#8FB3FF" stroke-width="2.6" class="svg-flow-slow" marker-end="url(#dl-b)"/>
        <rect x="490" y="558" width="236" height="40" rx="20" fill="#172B54" stroke="#8FB3FF" stroke-width="1.5"/>
        <text x="608" y="584" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="16" font-weight="600" fill="#D9E6FF">经验自进化回流（0 调用）</text>
      </g>

      <!-- 中间翡翠绿沉淀桥 -->
      <g class="loop-grp" data-st-mask="2">
        <path d="M 1500 264 L 1500 310 L 460 310 L 460 352"
              fill="none" stroke="rgba(143,230,192,0.34)" stroke-width="2.6"/>
        <path d="M 1500 264 L 1500 310 L 460 310 L 460 352"
              fill="none" stroke="#8FE6C0" stroke-width="2.6" class="svg-flow" marker-end="url(#dl-g)"/>
        <rect x="820" y="290" width="280" height="40" rx="20" fill="#143B32" stroke="#8FE6C0" stroke-width="1.5"/>
        <text x="960" y="316" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="16" font-weight="700" fill="#8FE6C0">✓ 已核验操作自动沉淀</text>
      </g>

      <!-- 上环组 -->
      <g class="loop-grp" data-st-mask="1">
        <rect x="64" y="152" width="212" height="50" rx="25" fill="rgba(237,238,242,0.12)" stroke="rgba(237,238,242,0.34)"/>
        <text x="170" y="183" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="16.5" font-weight="700" fill="#EDEEF2">上环 · 引导防幻觉</text>

        <rect x="316" y="92" width="288" height="172" rx="12" fill="rgba(255,255,255,0.06)" stroke="rgba(237,238,242,0.24)" stroke-width="1.5"/>
        <g transform="translate(432,114)" fill="none" stroke="#8FB3FF" stroke-width="2.2">
          <rect x="4" y="6" width="48" height="32" rx="5" stroke="#D4DDF0"/>
          <path d="M14 22 C20 14,36 14,42 22 C36 30,20 30,14 22 Z"/>
          <circle cx="28" cy="22" r="4" fill="#8FB3FF"/>
        </g>
        <text x="460" y="196" text-anchor="middle" font-family="Noto Serif SC, serif" font-size="23" font-weight="700" fill="#FFFFFF">轻量看网页</text>
        <text x="460" y="232" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="16" fill="#AEBBD4">首读 ≤40 关键控件</text>

        <line x1="612" y1="178" x2="646" y2="178" stroke="#8FB3FF" stroke-width="2.5" marker-end="url(#dl-b)"/>

        <rect x="656" y="92" width="288" height="172" rx="12" fill="rgba(255,255,255,0.06)" stroke="rgba(237,238,242,0.24)" stroke-width="1.5"/>
        <g transform="translate(772,114)" fill="none" stroke="#8FB3FF" stroke-width="2.2">
          <path d="M22 4 L25 14 L35 17 L25 20 L22 30 L19 20 L9 17 L19 14 Z" fill="rgba(143,179,255,0.2)"/>
          <circle cx="42" cy="30" r="5" stroke="#8FE6C0"/>
          <path d="M28 24 L37 28" stroke="#D4DDF0"/>
        </g>
        <text x="800" y="196" text-anchor="middle" font-family="Noto Serif SC, serif" font-size="23" font-weight="700" fill="#FFFFFF">经验优先 / 模型辅助</text>
        <rect x="720" y="212" width="160" height="32" rx="16" fill="rgba(143,230,192,0.16)"/>
        <text x="800" y="234" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="15" font-weight="700" fill="#8FE6C0">命中则 0 次调用</text>

        <line x1="952" y1="178" x2="986" y2="178" stroke="#8FB3FF" stroke-width="2.5" marker-end="url(#dl-b)"/>

        <rect x="996" y="92" width="288" height="172" rx="12" fill="rgba(59,90,161,0.34)" stroke="#8FB3FF" stroke-width="2.6"/>
        <g transform="translate(1112,114)" fill="none" stroke="#8FB3FF" stroke-width="2.4">
          <path d="M28 4 L46 11 V24 C46 34 38 41 28 44 C18 41 10 34 10 24 V11 Z" fill="rgba(143,179,255,0.18)"/>
          <path d="M20 24 L26 30 L37 18" stroke="#FFFFFF" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>
        </g>
        <text x="1140" y="196" text-anchor="middle" font-family="Noto Serif SC, serif" font-size="23" font-weight="700" fill="#FFFFFF">确定性 DOM 核验</text>
        <text x="1140" y="232" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="16" fill="#D4E2FF">查真状态 · 防瞎报完成</text>

        <line x1="1292" y1="178" x2="1326" y2="178" stroke="#8FB3FF" stroke-width="2.5" marker-end="url(#dl-b)"/>

        <rect x="1336" y="92" width="288" height="172" rx="12" fill="rgba(255,255,255,0.06)" stroke="rgba(237,238,242,0.24)" stroke-width="1.5"/>
        <g transform="translate(1452,114)" fill="none" stroke="#8FB3FF" stroke-width="2.2">
          <rect x="6" y="8" width="32" height="24" rx="4" stroke-dasharray="5 3"/>
          <path d="M28 24 L46 32 L38 35 L35 43 Z" fill="#8FB3FF" stroke="#FFFFFF" stroke-width="1.5"/>
        </g>
        <text x="1480" y="196" text-anchor="middle" font-family="Noto Serif SC, serif" font-size="23" font-weight="700" fill="#FFFFFF">蓝框指路 · 人亲点</text>
        <text x="1480" y="232" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="16" fill="#AEBBD4">点击后重读推进</text>
      </g>

      <!-- 下环左标签 + D1（归属阶段 2 沉淀隔离） -->
      <g class="loop-grp" data-st-mask="2">
        <rect x="64" y="424" width="212" height="50" rx="25" fill="#3B5AA1" stroke="#8FB3FF"/>
        <text x="170" y="455" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="16.5" font-weight="700" fill="#FFFFFF">下环 · 安全自进化</text>

        <rect x="316" y="362" width="288" height="172" rx="12" fill="rgba(255,255,255,0.06)" stroke="rgba(237,238,242,0.24)" stroke-width="1.5"/>
        <g transform="translate(432,384)" fill="none" stroke="#D4DDF0" stroke-width="2.2">
          <path d="M10 14 H46 L50 30 V40 H6 V30 Z"/>
          <path d="M6 30 H18 L22 35 H34 L38 30 H50"/>
          <path d="M28 4 V22 M22 16 L28 22 L34 16" stroke="#8FE6C0"/>
        </g>
        <text x="460" y="466" text-anchor="middle" font-family="Noto Serif SC, serif" font-size="23" font-weight="700" fill="#FFFFFF">匿名候选池隔离</text>
        <text x="460" y="502" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="16" fill="#AEBBD4">不直接改写线上目录</text>
      </g>

      <!-- D2 + D3（归属阶段 3 晋升缓存） -->
      <g class="loop-grp" data-st-mask="3">
        <line x1="612" y1="448" x2="646" y2="448" stroke="#8FB3FF" stroke-width="2.5" marker-end="url(#dl-b)"/>
        <rect x="656" y="362" width="288" height="172" rx="12" fill="rgba(255,255,255,0.06)" stroke="rgba(237,238,242,0.24)" stroke-width="1.5"/>
        <g transform="translate(772,384)" fill="none" stroke="#8FB3FF" stroke-width="2.2">
          <circle cx="28" cy="14" r="6"/>
          <path d="M17 36 C17 29 22 25 28 25 C34 25 39 29 39 36"/>
          <circle cx="12" cy="18" r="4" stroke="#D4DDF0"/>
          <circle cx="44" cy="18" r="4" stroke="#D4DDF0"/>
        </g>
        <text x="800" y="466" text-anchor="middle" font-family="Noto Serif SC, serif" font-size="23" font-weight="700" fill="#FFFFFF">防刷自动晋升</text>
        <text x="800" y="502" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="16" fill="#AEBBD4">3 来源生效 · 高危转人工</text>

        <line x1="952" y1="448" x2="986" y2="448" stroke="#8FB3FF" stroke-width="2.5" marker-end="url(#dl-b)"/>
        <rect x="996" y="362" width="288" height="172" rx="12" fill="rgba(255,255,255,0.06)" stroke="#8FB3FF" stroke-width="1.8"/>
        <g transform="translate(1112,384)" fill="none" stroke="#D4DDF0" stroke-width="2.2">
          <ellipse cx="22" cy="12" rx="14" ry="5"/>
          <path d="M8 12 V34 C8 37 14 39 22 39 C26 39 29 38.5 31 38"/>
          <path d="M36 12 V20"/>
          <path d="M40 16 L33 29 H40 L36 42 L48 26 H41 Z" fill="#8FB3FF" stroke="none"/>
        </g>
        <text x="1140" y="466" text-anchor="middle" font-family="Noto Serif SC, serif" font-size="23" font-weight="700" fill="#FFFFFF">不可变发布 + 缓存</text>
        <rect x="1052" y="482" width="176" height="32" rx="16" fill="rgba(143,179,255,0.18)"/>
        <text x="1140" y="504" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="15" font-weight="700" fill="#D9E6FF">数据库负载降 98%</text>
      </g>

      <!-- D4（归属阶段 4 回流与熔断） -->
      <g class="loop-grp" data-st-mask="4">
        <line x1="1292" y1="448" x2="1326" y2="448" stroke="#8FB3FF" stroke-width="2.5" marker-end="url(#dl-b)"/>
        <rect x="1336" y="362" width="288" height="172" rx="12" fill="rgba(255,198,117,0.08)" stroke="rgba(255,198,117,0.52)" stroke-width="1.8"/>
        <g transform="translate(1452,384)" fill="none" stroke="#FFC675" stroke-width="2.6" stroke-linecap="round">
          <path d="M14 18 C18 11 24 8 31 8 C40 8 46 15 46 24 C46 33 39 40 30 40 C22 40 16 35 14 29"/>
          <path d="M13 8 V19 H24" stroke-linejoin="round"/>
        </g>
        <text x="1480" y="466" text-anchor="middle" font-family="Noto Serif SC, serif" font-size="23" font-weight="700" fill="#FFE2B3">高失配自动熔断</text>
        <rect x="1396" y="482" width="168" height="32" rx="16" fill="rgba(255,198,117,0.16)"/>
        <text x="1480" y="504" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="15" font-weight="700" fill="#FFC675">网站改版秒级回滚</text>
      </g>
    </svg>
  </div>

  <div class="foot">
    <div>WebGuide AI · ADR-002 / ADR-004 核心双闭环</div>
    <div>06 / 10</div>
  </div>
</section>

<!-- ==================== P07 · 现场演示 2 · M2（因果连线 + 点击放大特写） ==================== -->
<section class="slide light" data-slide-id="demo-m2">
  <div class="chrome">
    <div>第五幕 · 里程碑 M2 现场演示</div>
    <div>ACT V · 07 / 10</div>
  </div>
  <div class="wg-head-row">
    <div>
      <div class="wg-kicker" data-anim>LIVE DEMO 02 · 发布 → 追踪 → 评测闭环</div>
      <h2 class="wg-h1" data-anim>看见“越用越聪明”：线上控制台 /console/</h2>
    </div>
    <span class="wg-live-pill" data-anim><span class="wg-live-dot"></span>LIVE DEMO · M2</span>
  </div>

  <div class="p07-chain" data-anim>
    <div class="p07-card" data-zoom-src="${IMG.consoleGov}" data-zoom-cap="01 经验治理 · 站点世代审核、409 乐观锁发布与一键回滚">
      <div class="p07-top">
        <span class="p07-lbl">01 · 经验治理</span>
        <span class="p07-meta">审核发布 · 回滚</span>
      </div>
      <div class="p07-shot">
        <img src="${IMG.consoleGov}" alt="经验治理控制台截图">
        <span class="p07-zoom-hint">点击放大</span>
      </div>
      <div class="p07-cap">发布不可变世代目录</div>
    </div>

    <div class="p07-arrow">
      <svg width="36" height="24" viewBox="0 0 36 24"><path d="M2 12 H30 M23 5 L32 12 L23 19" fill="none" stroke="#3B5AA1" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>
    </div>

    <div class="p07-card" data-zoom-src="${IMG.consoleTrace}" data-zoom-cap="02 Agent Trace · 仅传阶段耗时与枚举，绝不上传网页正文">
      <div class="p07-top">
        <span class="p07-lbl">02 · Agent Trace</span>
        <span class="p07-meta">脱敏耗时瀑布</span>
      </div>
      <div class="p07-shot">
        <img src="${IMG.consoleTrace}" alt="Agent Trace 瀑布图截图">
        <span class="p07-zoom-hint">点击放大</span>
      </div>
      <div class="p07-cap">端云每毫秒透明可查</div>
    </div>

    <div class="p07-arrow">
      <svg width="36" height="24" viewBox="0 0 36 24"><path d="M2 12 H30 M23 5 L32 12 L23 19" fill="none" stroke="#3B5AA1" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>
    </div>

    <div class="p07-card focus" data-zoom-src="${IMG.consoleEval}" data-zoom-cap="03 Harness Eval · 同条件配对对比：复用经验直接 2 → 0 次模型调用">
      <div class="p07-top">
        <span class="p07-lbl">03 · Harness Eval</span>
        <span class="p07-meta">调用 2 次 → 0 次</span>
      </div>
      <div class="p07-shot">
        <img src="${IMG.consoleEval}" alt="Harness Eval 配对对比截图">
        <span class="p07-zoom-hint">点击放大</span>
      </div>
      <div class="p07-cap">实测复用 <strong>0 次模型调用</strong></div>
    </div>
  </div>

  <div class="foot">
    <div>WebGuide AI · 公开演示物理 0 DB 查询（点击任意截图可放大特写）</div>
    <div>07 / 10</div>
  </div>
</section>

<!-- ==================== P08 · 非功能需求实测（生长柱图 + 安全分流示意图） ==================== -->
<section class="slide dark" data-slide-id="non-functional">
  <div class="chrome">
    <div>第六幕 · 非功能需求现场验证</div>
    <div>ACT VI · 08 / 10</div>
  </div>
  <div class="wg-head-row">
    <div>
      <div class="wg-kicker" data-anim>BENCHMARK &amp; SECURITY · 性能 · 可靠性 · 安全</div>
      <h2 class="wg-h1" data-anim>用真工具和真数据说话</h2>
    </div>
    <span class="wg-live-pill" data-anim><span class="wg-live-dot"></span>LIVE TEST · 终端实跑</span>
  </div>

  <div class="p08-kpis" data-anim>
    <div>
      <div class="p08-kpi-num">24 / 24</div>
      <div class="p08-kpi-lbl">独立真值 Eval 正例全部完成</div>
    </div>
    <div>
      <div class="p08-kpi-num" style="color:#8FE6C0;">0 / 6</div>
      <div class="p08-kpi-lbl">双同名按钮 / 过时经验零误收尾</div>
    </div>
    <div>
      <div class="p08-kpi-num acc">2 → 0</div>
      <div class="p08-kpi-lbl">经验复用单次任务模型调用</div>
    </div>
  </div>

  <div class="p08-bottom" data-anim>
    <!-- 左：双生长柱状图 -->
    <div>
      <svg viewBox="0 0 840 300" width="100%" style="display:block;" xmlns="http://www.w3.org/2000/svg">
        <text x="0" y="20" font-family="Noto Sans SC, sans-serif" font-size="15.5" font-weight="600" fill="#8FB3FF">4,000 次 16 路并发读压测（100 站点 · QPS 3.3×）</text>

        <text x="186" y="60" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="17" font-weight="700" fill="#EDEEF2">MySQL 实际查询次数</text>
        <line x1="26" y1="250" x2="346" y2="250" stroke="rgba(237,238,242,0.28)" stroke-width="1.5"/>
        <rect class="p08-bar-anim" x="70" y="102" width="84" height="148" rx="4" fill="rgba(237,238,242,0.28)"/>
        <text x="112" y="90" text-anchor="middle" font-family="Consolas, serif" font-size="22" font-weight="700" fill="#C4CFE3">4,000</text>
        <text x="112" y="278" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="15" fill="#AEBBD4">MySQL 直读</text>

        <rect class="p08-bar-anim" x="214" y="234" width="84" height="16" rx="4" fill="#8FB3FF"/>
        <text x="256" y="222" text-anchor="middle" font-family="Consolas, serif" font-size="24" font-weight="800" fill="#FFFFFF">75</text>
        <rect x="202" y="160" width="108" height="32" rx="16" fill="rgba(143,230,192,0.18)" stroke="#8FE6C0"/>
        <text x="256" y="182" text-anchor="middle" font-family="Consolas, sans-serif" font-size="16" font-weight="700" fill="#8FE6C0">↓ 98.1%</text>
        <text x="256" y="278" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="15" font-weight="700" fill="#8FB3FF">Redis + MySQL</text>

        <line x1="416" y1="50" x2="416" y2="282" stroke="rgba(237,238,242,0.16)" stroke-width="1.5" stroke-dasharray="6 6"/>

        <text x="626" y="60" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="17" font-weight="700" fill="#EDEEF2">P95 读取延迟 (ms)</text>
        <line x1="466" y1="250" x2="786" y2="250" stroke="rgba(237,238,242,0.28)" stroke-width="1.5"/>
        <rect class="p08-bar-anim" x="510" y="106" width="84" height="144" rx="4" fill="rgba(237,238,242,0.28)"/>
        <text x="552" y="94" text-anchor="middle" font-family="Consolas, serif" font-size="22" font-weight="700" fill="#C4CFE3">66.44</text>
        <text x="552" y="278" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="15" fill="#AEBBD4">MySQL 直读</text>

        <rect class="p08-bar-anim" x="654" y="222" width="84" height="28" rx="4" fill="#8FB3FF"/>
        <text x="696" y="210" text-anchor="middle" font-family="Consolas, serif" font-size="24" font-weight="800" fill="#FFFFFF">10.76</text>
        <rect x="642" y="148" width="108" height="32" rx="16" fill="rgba(143,230,192,0.18)" stroke="#8FE6C0"/>
        <text x="696" y="170" text-anchor="middle" font-family="Consolas, sans-serif" font-size="16" font-weight="700" fill="#8FE6C0">↓ 83.8%</text>
        <text x="696" y="278" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="15" font-weight="700" fill="#8FB3FF">Redis + MySQL</text>
      </svg>
    </div>

    <!-- 右：极简安全分流示意图（用图替代右侧文字段） -->
    <div>
      <svg viewBox="0 0 640 220" width="100%" style="display:block;" xmlns="http://www.w3.org/2000/svg">
        <text x="0" y="20" font-family="Consolas, Noto Sans SC, sans-serif" font-size="14" font-weight="700" fill="#8FB3FF" letter-spacing="1">SECURITY &amp; ISOLATION · 现场实测路径</text>

        <!-- Path A: 401 拦截 -->
        <rect x="0" y="42" width="150" height="58" rx="8" fill="rgba(255,255,255,0.06)" stroke="rgba(237,238,242,0.24)"/>
        <text x="75" y="77" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="15.5" fill="#EDEEF2">未登录请求</text>
        <line x1="154" y1="71" x2="220" y2="71" stroke="#E87A86" stroke-width="2.2" class="svg-flow"/>
        <rect x="224" y="42" width="160" height="58" rx="8" fill="rgba(255,255,255,0.06)" stroke="rgba(237,238,242,0.24)"/>
        <text x="304" y="77" text-anchor="middle" font-family="Consolas, Noto Sans SC, sans-serif" font-size="15" fill="#D4DDF0">/api/v2/console</text>
        <line x1="388" y1="71" x2="438" y2="71" stroke="#E87A86" stroke-width="2.2"/>
        <rect x="442" y="42" width="194" height="58" rx="8" fill="rgba(166,52,66,0.24)" stroke="#E87A86" stroke-width="1.8"/>
        <text x="539" y="77" text-anchor="middle" font-family="Consolas, Noto Sans SC, sans-serif" font-size="16" font-weight="700" fill="#FFB3BC">✕ HTTP 401 拦截</text>

        <!-- Path B: 公开演示 0 DB -->
        <rect x="0" y="122" width="150" height="58" rx="8" fill="rgba(255,255,255,0.06)" stroke="rgba(237,238,242,0.24)"/>
        <text x="75" y="157" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="15.5" fill="#EDEEF2">公开访问演示</text>
        <line x1="154" y1="151" x2="220" y2="151" stroke="#8FE6C0" stroke-width="2.2" class="svg-flow"/>
        <rect x="224" y="122" width="160" height="58" rx="8" fill="rgba(255,255,255,0.06)" stroke="rgba(237,238,242,0.24)"/>
        <text x="304" y="157" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="15" fill="#D4DDF0">静态只读快照</text>
        <line x1="388" y1="151" x2="438" y2="151" stroke="#8FE6C0" stroke-width="2.2"/>
        <rect x="442" y="122" width="194" height="58" rx="8" fill="rgba(46,107,79,0.24)" stroke="#8FE6C0" stroke-width="1.8"/>
        <text x="539" y="157" text-anchor="middle" font-family="Consolas, Noto Sans SC, sans-serif" font-size="16" font-weight="700" fill="#8FE6C0">✓ 0 次 DB 查询</text>

        <text x="0" y="210" font-family="Noto Sans SC, sans-serif" font-size="14" fill="#AEBBD4">线上 Edge 真机托管：引导 <tspan fill="#FFFFFF" font-weight="700">774 ms</tspan> · 主动中止 <tspan fill="#FFFFFF" font-weight="700">568 ms</tspan> 取消上游</text>
      </svg>
      <div class="p08-cmd">$ node scripts/run-eval.mjs --suite benchmark</div>
      <div style="font-size:13.5px; color:#FFE2B3; margin-top:8px;">
        诚实口径：离线 Eval 用固定模型桩剥离网络波动；TTFT 留待上游流式化后实测。
      </div>
    </div>
  </div>

  <div class="foot">
    <div>WebGuide AI · 非功能需求实测与边界声明</div>
    <div>08 / 10</div>
  </div>
</section>

<!-- ==================== P09 · 工程底盘与人守关卡（串联质量门禁图 + 3 张人类决策图） ==================== -->
<section class="slide light" data-slide-id="engineering">
  <div class="chrome">
    <div>第七幕 · 工程底盘与人机协作</div>
    <div>ACT VII · 09 / 10</div>
  </div>
  <div class="wg-head-row">
    <div>
      <div class="wg-kicker" data-anim>ENGINEERING &amp; GOVERNANCE · 全链可追溯</div>
      <h2 class="wg-h1" data-anim>自动化把关 · 关键决策全由人拍板</h2>
    </div>
  </div>

  <!-- 上部：4 关串联工程流水线矢量图 -->
  <div class="p09-gate-strip" data-anim>
    <svg viewBox="0 0 1660 118" width="100%" style="display:block;" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <marker id="g9-arr" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
          <path d="M 1 1 L 9 5 L 1 9 z" fill="#3B5AA1"/>
        </marker>
      </defs>
      <!-- Gate 1 -->
      <text x="0" y="62" font-family="Georgia, Noto Serif SC, serif" font-size="56" font-weight="800" fill="#3B5AA1">248</text>
      <text x="0" y="98" font-family="Noto Sans SC, sans-serif" font-size="16" fill="#424E67">Vitest 单测与库集成全绿</text>
      <line x1="278" y1="54" x2="380" y2="54" stroke="#3B5AA1" stroke-width="2" stroke-dasharray="5 5" marker-end="url(#g9-arr)"/>

      <!-- Gate 2 -->
      <text x="414" y="62" font-family="Georgia, Noto Serif SC, serif" font-size="56" font-weight="800" fill="#3B5AA1">141</text>
      <text x="414" y="98" font-family="Noto Sans SC, sans-serif" font-size="16" fill="#424E67">Chromium 真实浏览器 E2E</text>
      <line x1="686" y1="54" x2="788" y2="54" stroke="#3B5AA1" stroke-width="2" stroke-dasharray="5 5" marker-end="url(#g9-arr)"/>

      <!-- Gate 3 -->
      <text x="822" y="62" font-family="Georgia, Noto Serif SC, serif" font-size="56" font-weight="800" fill="#3B5AA1">23 / 23</text>
      <text x="822" y="98" font-family="Noto Sans SC, sans-serif" font-size="16" fill="#424E67">需求↔模型↔PR↔测试全通</text>
      <line x1="1136" y1="54" x2="1238" y2="54" stroke="#2E6B4F" stroke-width="2" stroke-dasharray="5 5" marker-end="url(#g9-arr)"/>

      <!-- Gate 4 -->
      <text x="1272" y="62" font-family="Georgia, Noto Serif SC, serif" font-size="56" font-weight="800" fill="#2E6B4F">13</text>
      <text x="1272" y="98" font-family="Noto Sans SC, sans-serif" font-size="16" fill="#424E67">迭代发布 · 自动部署与回退</text>
    </svg>
  </div>

  <!-- 下部：3 张“AI 提议 → 人类拍板”视觉决策图 -->
  <div class="p09-flips">
    <div class="p09-flip" data-anim>
      <div>
        <div class="p09-before">AI 早期提议：云端统一代调模型</div>
        <div class="p09-after">改默认自带 Key 直连</div>
      </div>
      <div class="p09-diag">
        <svg viewBox="0 0 360 116" xmlns="http://www.w3.org/2000/svg">
          <rect x="10" y="28" width="94" height="58" rx="8" fill="#FFFFFF" stroke="#3B5AA1" stroke-width="2"/>
          <text x="57" y="63" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="14" font-weight="700" fill="#0C1936">浏览器扩展</text>
          <rect x="256" y="28" width="94" height="58" rx="8" fill="#E4EAF6" stroke="#3B5AA1" stroke-width="2"/>
          <text x="303" y="63" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="14" font-weight="700" fill="#2C4682">17 家模型</text>
          <path d="M 104 44 Q 180 8 250 42" fill="none" stroke="#3B5AA1" stroke-width="2.4"/>
          <polygon points="246,35 256,44 243,47" fill="#3B5AA1"/>
          <text x="180" y="20" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="12.5" font-weight="700" fill="#2E6B4F">✓ 直连不中转</text>
          <rect x="136" y="68" width="88" height="32" rx="6" fill="#F4F5F8" stroke="#B5BAC6" stroke-dasharray="4 3"/>
          <text x="180" y="89" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="12" fill="#8C96AA">✕ 强制代调</text>
        </svg>
      </div>
      <div class="p09-why">零门槛试用 · 密钥不经后端（DC03）</div>
    </div>

    <div class="p09-flip" data-anim>
      <div>
        <div class="p09-before">AI 残留包袱：SQLite + 旧 v1 路由</div>
        <div class="p09-after">拍板彻底清理历史债务</div>
      </div>
      <div class="p09-diag">
        <svg viewBox="0 0 360 116" xmlns="http://www.w3.org/2000/svg">
          <rect x="14" y="18" width="114" height="34" rx="6" fill="#F5EEF0" stroke="#C59AA3" stroke-dasharray="4 3"/>
          <text x="71" y="40" text-anchor="middle" font-family="Consolas, Noto Sans SC, sans-serif" font-size="12.5" fill="#923E48">✕ SQLite 双轨</text>
          <rect x="14" y="64" width="114" height="34" rx="6" fill="#F5EEF0" stroke="#C59AA3" stroke-dasharray="4 3"/>
          <text x="71" y="86" text-anchor="middle" font-family="Consolas, Noto Sans SC, sans-serif" font-size="12.5" fill="#923E48">✕ 废弃 v1 接口</text>
          <path d="M 142 58 H 196" stroke="#3B5AA1" stroke-width="2.4"/>
          <polygon points="192,52 204,58 192,64" fill="#3B5AA1"/>
          <rect x="214" y="20" width="132" height="76" rx="8" fill="#FFFFFF" stroke="#3B5AA1" stroke-width="2"/>
          <text x="280" y="52" text-anchor="middle" font-family="Consolas, sans-serif" font-size="14" font-weight="700" fill="#2C4682">MySQL + Redis</text>
          <text x="280" y="76" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="12.5" font-weight="600" fill="#2E6B4F">✓ 单一清晰架构</text>
        </svg>
      </div>
      <div class="p09-why">消除双轨维护风险（PR #93 / #98）</div>
    </div>

    <div class="p09-flip" data-anim>
      <div>
        <div class="p09-before">早期局限：经验全靠人工逐条审核</div>
        <div class="p09-after">落地 3 来源防刷自动晋升</div>
      </div>
      <div class="p09-diag">
        <svg viewBox="0 0 360 116" xmlns="http://www.w3.org/2000/svg">
          <circle cx="42" cy="26" r="14" fill="#E4EAF6" stroke="#3B5AA1" stroke-width="1.8"/>
          <text x="42" y="31" text-anchor="middle" font-family="Consolas, sans-serif" font-size="12" font-weight="700" fill="#2C4682">U1</text>
          <circle cx="42" cy="58" r="14" fill="#E4EAF6" stroke="#3B5AA1" stroke-width="1.8"/>
          <text x="42" y="63" text-anchor="middle" font-family="Consolas, sans-serif" font-size="12" font-weight="700" fill="#2C4682">U2</text>
          <circle cx="42" cy="90" r="14" fill="#E4EAF6" stroke="#3B5AA1" stroke-width="1.8"/>
          <text x="42" y="95" text-anchor="middle" font-family="Consolas, sans-serif" font-size="12" font-weight="700" fill="#2C4682">U3</text>
          <path d="M 60 26 L 132 48 M 60 58 L 132 58 M 60 90 L 132 68" stroke="#3B5AA1" stroke-width="1.8"/>
          <rect x="140" y="18" width="198" height="36" rx="7" fill="#EBF5F0" stroke="#2E6B4F" stroke-width="1.6"/>
          <text x="239" y="41" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="13" font-weight="700" fill="#2E6B4F">✓ 常规无害 → 自动晋升</text>
          <rect x="140" y="64" width="198" height="36" rx="7" fill="#FFF5E6" stroke="#C89B5D" stroke-width="1.6"/>
          <text x="239" y="87" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="13" font-weight="700" fill="#8B561E">⚠ 删改支付 → 人工把关</text>
        </svg>
      </div>
      <div class="p09-why">兼顾自进化效率与安全底线（PR #103）</div>
    </div>
  </div>

  <div class="foot" style="margin-top:2vh;">
    <div>依据：测试报告 · 追溯矩阵-终版 · 4 篇 ADR · AI使用报告</div>
    <div>09 / 10</div>
  </div>
</section>

<!-- ==================== P10 · 结尾与致谢 ==================== -->
<section class="slide hero dark" data-slide-id="closing">
  <div class="chrome">
    <div>WEBGUIDE AI · 总结与演进</div>
    <div>10 / 10</div>
  </div>

  <div class="frame" style="display:flex; flex-direction:column; justify-content:center; flex:1; gap:4.2vh;">
    <div class="wg-kicker" data-anim>SUMMARY &amp; NEXT</div>
    <h1 style="font-family:var(--serif-zh); font-weight:700; font-size:4.6vw; line-height:1.18; color:#FFFFFF;" data-anim>
      让复杂网页操作<br><b style="color:var(--accent-ink-inverse); font-weight:700;">看得见、可核验、能进化。</b>
    </h1>
    <p style="font-size:21px; color:var(--text-secondary);" data-anim>
      当前 <strong style="color:#FFFFFF;">v0.1.0</strong> 已稳定上线腾讯云、Edge 商店双语包就绪，封存前将正式发布 <strong style="color:var(--accent-ink-inverse);">v1.0.0</strong>
    </p>

    <div style="display:grid; grid-template-columns:1fr 1fr; gap:4vw; margin-top:1.6vh; padding-top:3vh; border-top:1px solid var(--line);" data-anim>
      <div>
        <div style="font-family:var(--mono); font-size:13px; color:var(--accent-ink-inverse); letter-spacing:0.14em; margin-bottom:1.2vh;">NEXT STEPS · 坦诚改进方向</div>
        <div style="font-size:18px; color:var(--text-body); line-height:1.85;">
          01 · 扩大多角色生产环境 OAuth 权限抽查<br>
          02 · 接入模型流式上游，补齐真实 TTFT 监控
        </div>
      </div>
      <div>
        <div style="font-family:var(--mono); font-size:13px; color:var(--accent-ink-inverse); letter-spacing:0.14em; margin-bottom:1.2vh;">LIVE LINKS · 在线访问与仓库</div>
        <div style="font-family:var(--mono); font-size:16.5px; color:#FFFFFF; line-height:1.9;">
          官网 · https://webguide.chuzhitairan.com/<br>
          控制台 · https://webguide.chuzhitairan.com/console/<br>
          仓库 · https://github.com/chuzhitairan/webguide-ai
        </div>
      </div>
    </div>

    <div style="font-family:var(--serif-zh); font-size:34px; font-weight:700; color:var(--accent-ink-inverse); margin-top:1vh;" data-anim>
      感谢各位老师与同学聆听 · 欢迎提问
    </div>
  </div>

  <div class="foot">
    <div>WebGuide AI 五人小组 · 20 分钟期末答辩</div>
    <div>END</div>
  </div>
</section>
`;

const INTERACTIVE_SCRIPT = `
<div id="wg-lightbox" aria-hidden="true">
  <img id="wg-lightbox-img" src="" alt="">
  <div id="wg-lightbox-cap"></div>
</div>
<script>
(() => {
  // 1. P02：二维定位坐标图 ↔ 同屏三模式模拟器双向联动
  const p02Meta = {
    chat: {
      title: '纯文字问大模型 · 像电话问路',
      sub: '<strong>局限：</strong>隔空描述无法看到实时 DOM，界面改版或同名控件极易指错。',
    },
    agent: {
      title: '全自动代操作 Agent · 像自动驾驶',
      sub: '<strong>边界：</strong>低风险跑腿非常高效；遇到高权限云控制台与审批删改，仍需人把关。',
    },
    hud: {
      title: 'WebGuide AI · 车载抬头显示 HUD',
      sub: '<strong>核心差异：</strong>不抢方向盘，把“看得见 + 验得真 + 可复用”做成网页上的安全副驾驶。',
    },
  };
  function setP02Mode(mode) {
    document.querySelectorAll('[data-p02-tabs] button').forEach((b) => {
      b.classList.toggle('is-active', b.dataset.mode === mode);
    });
    document.querySelectorAll('[data-p02-panel]').forEach((p) => {
      p.classList.toggle('is-active', p.dataset.p02Panel === mode);
    });
    document.querySelectorAll('[data-p02-node]').forEach((n) => {
      n.classList.toggle('is-dim', n.dataset.p02Node !== mode);
    });
    const t = document.getElementById('p02-sim-title');
    const s = document.getElementById('p02-sim-sub');
    if (t && p02Meta[mode]) t.textContent = p02Meta[mode].title;
    if (s && p02Meta[mode]) s.innerHTML = p02Meta[mode].sub;
  }
  document.querySelectorAll('[data-p02-tabs] button').forEach((btn) => {
    btn.addEventListener('click', (e) => { e.stopPropagation(); setP02Mode(btn.dataset.mode); });
  });
  document.querySelectorAll('[data-p02-node]').forEach((node) => {
    node.addEventListener('click', (e) => { e.stopPropagation(); setP02Mode(node.dataset.p02Node); });
  });

  // 2. P03：端云架构分组聚焦（全景 / 默认直连 / 云端治理）
  document.querySelectorAll('[data-p03-filter] button').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const f = btn.dataset.f;
      document.querySelectorAll('[data-p03-filter] button').forEach((b) => b.classList.toggle('is-active', b === btn));
      document.querySelectorAll('#p03-svg .arch-grp').forEach((g) => {
        const k = g.dataset.arch;
        const dim = (f === 'byok' && k === 'cloud') || (f === 'cloud' && k === 'byok');
        g.classList.toggle('is-dim-grp', dim);
      });
    });
  });

  // 3. P04：界面引线标注单点聚焦（再点一次恢复全部）
  let activePin = null;
  document.querySelectorAll('[data-p04-pin]').forEach((card) => {
    card.addEventListener('click', (e) => {
      e.stopPropagation();
      const id = card.dataset.p04Pin;
      activePin = activePin === id ? null : id;
      document.querySelectorAll('[data-p04-pin]').forEach((c) => {
        c.classList.toggle('is-focus', activePin === c.dataset.p04Pin);
        c.classList.toggle('is-dim', activePin !== null && activePin !== c.dataset.p04Pin);
      });
      document.querySelectorAll('[data-p04-line]').forEach((l) => {
        l.classList.toggle('is-dim-grp', activePin !== null && activePin !== l.dataset.p04Line);
      });
    });
  });

  // 4. P05：无核验 ✕ vs 开启 DOM 核验 ✓ 动态消歧切换
  document.querySelectorAll('[data-p05-toggle] button').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const on = btn.dataset.verify === 'on';
      document.querySelectorAll('[data-p05-toggle] button').forEach((b) => b.classList.toggle('is-active', b === btn));
      const wrong = document.getElementById('p05-wrong-ring');
      const right = document.getElementById('p05-right-ring');
      const badge = document.getElementById('p05-status-badge');
      if (wrong) wrong.style.opacity = on ? '0' : '1';
      if (right) right.style.opacity = on ? '1' : '0';
      if (badge) {
        badge.textContent = on ? '✓ 归属卡片核验通过 · 0 误报' : '✕ 未核验：误选顶部整页按钮';
        badge.style.color = on ? '#2E6B4F' : '#A63442';
        badge.style.background = on ? '#EBF5F0' : '#FCECEF';
      }
    });
  });

  // 5. P06：核心双闭环 4 阶段分步聚焦
  document.querySelectorAll('[data-p06-stage] button').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const st = btn.dataset.st;
      document.querySelectorAll('[data-p06-stage] button').forEach((b) => b.classList.toggle('is-active', b === btn));
      document.querySelectorAll('#p06-svg .loop-grp').forEach((g) => {
        g.classList.toggle('is-dim-grp', st !== 'all' && g.dataset.stMask !== st);
      });
    });
  });

  // 6. P07：控制台三视图点击原位放大特写
  const lb = document.getElementById('wg-lightbox');
  const lbImg = document.getElementById('wg-lightbox-img');
  const lbCap = document.getElementById('wg-lightbox-cap');
  document.querySelectorAll('[data-zoom-src]').forEach((card) => {
    card.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!lb || !lbImg || !lbCap) return;
      lbImg.src = card.dataset.zoomSrc;
      lbCap.textContent = card.dataset.zoomCap || '';
      lb.classList.add('is-open');
      lb.setAttribute('aria-hidden', 'false');
    });
  });
  if (lb) {
    lb.addEventListener('click', (e) => {
      e.stopPropagation();
      lb.classList.remove('is-open');
      lb.setAttribute('aria-hidden', 'true');
    });
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && lb.classList.contains('is-open')) {
        e.stopImmediatePropagation();
        lb.classList.remove('is-open');
        lb.setAttribute('aria-hidden', 'true');
      }
    }, true);
  }

  // 7. 追踪当前活动页以触发 P08 柱状图平滑生长（适配 Guizang 翻页 transform）
  const deckEl = document.getElementById('deck');
  const slides = [...document.querySelectorAll('#deck > section.slide')];
  function syncCurrent() {
    if (!deckEl || slides.length === 0) return;
    const m = (deckEl.style.transform || '').match(/-?([0-9.]+)vw/);
    const idx = typeof window.__currentSlideIndex === 'number'
      ? window.__currentSlideIndex
      : (m ? Math.round(parseFloat(m[1]) / 100) : 0);
    slides.forEach((sl, i) => sl.classList.toggle('is-current', i === idx));
  }
  syncCurrent();
  if (deckEl) {
    new MutationObserver(syncCurrent).observe(deckEl, { attributes: true, attributeFilter: ['style'] });
  }
})();
</script>
`;

function buildHtml(forPdf = false) {
  let tpl = fs.readFileSync(GZ_TPL_PATH, 'utf8');

  tpl = tpl.replace(/<title>[\s\S]*?<\/title>/, '<title>WebGuide AI · 期末答辩互动演示文稿</title>');
  tpl = tpl.replace(
    '<html lang="zh-CN" data-family="magazine" data-medium="slide" data-theme="ink-classic">',
    forPdf
      ? '<html lang="zh-CN" class="pdf-export" data-family="magazine" data-medium="slide" data-theme="brand" data-motion="off">'
      : '<html lang="zh-CN" data-family="magazine" data-medium="slide" data-theme="brand">',
  );

  tpl = tpl.replace('</style>', `${EXTRA_CSS}\n</style>`);
  tpl = tpl.replace('<!-- SLIDES_HERE -->', SLIDES_HTML);

  const notesRegex = /const SPEAKER_NOTES = \[[\s\S]*?\];\s*window\.__SPEAKER_NOTES__ = SPEAKER_NOTES;/;
  if (!notesRegex.test(tpl)) throw new Error('Failed to locate SPEAKER_NOTES placeholder in template.html');
  tpl = tpl.replace(
    notesRegex,
    `const SPEAKER_NOTES = ${JSON.stringify(SPEAKER_NOTES, null, 2)};\nwindow.__SPEAKER_NOTES__ = SPEAKER_NOTES;`,
  );

  const motionB64 = fs.readFileSync(path.join(ASSETS_DIR, 'motion.min.js')).toString('base64');
  tpl = tpl.replace(
    "motion = await import('./assets/motion.min.js');",
    `motion = await import('data:text/javascript;base64,${motionB64}');`,
  );
  tpl = tpl.replaceAll('./assets/motion.min.js', './source/assets/motion.min.js');
  tpl = tpl.replace(
    /<script src="https:\/\/unpkg\.com\/lucide@latest\/dist\/umd\/lucide\.min\.js"><\/script>\s*<script>lucide\.createIcons\(\);<\/script>/,
    '',
  );

  // 注入轻量交互逻辑（在 </body> 前）
  tpl = tpl.replace('</body>', `${INTERACTIVE_SCRIPT}\n</body>`);
  return tpl;
}

async function main() {
  const htmlPath = path.join(OUT_DIR, 'WebGuideAI-期末答辩.html');
  fs.writeFileSync(htmlPath, buildHtml(false), 'utf8');
  console.log(`Generated interactive HTML deck -> ${htmlPath}`);

  const pdfSrcPath = path.join(TMP_SLIDES_DIR, 'deck-print.html');
  fs.writeFileSync(pdfSrcPath, buildHtml(true), 'utf8');

  const browser = await chromium.launch({ channel: 'chromium' });
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });

  await page.goto(`file:///${pdfSrcPath.replace(/\\/g, '/')}`, { waitUntil: 'load' });
  await page.waitForTimeout(300);

  const slidePngs = [];
  const slideLocators = page.locator('section.slide');
  const count = await slideLocators.count();
  if (count !== 10) throw new Error(`Expected 10 slides, found ${count}`);

  for (let i = 0; i < count; i++) {
    const pngPath = path.join(TMP_SLIDES_DIR, `slide-${String(i + 1).padStart(2, '0')}.png`);
    await page.evaluate((idx) => window.scrollTo(0, idx * 1080), i);
    await page.waitForTimeout(80);
    await page.screenshot({ path: pngPath, type: 'png' });
    slidePngs.push(pngPath);
    console.log(`Captured slide ${i + 1}/10 -> ${pngPath}`);
  }
  await page.evaluate(() => window.scrollTo(0, 0));

  const pdfPath = path.join(OUT_DIR, 'WebGuideAI-期末答辩.pdf');
  await page.pdf({
    path: pdfPath,
    width: '1920px',
    height: '1080px',
    printBackground: true,
    margin: { top: 0, right: 0, bottom: 0, left: 0 },
  });
  console.log(`Generated 16:9 vector PDF -> ${pdfPath}`);

  const thumbs = slidePngs
    .map((p, idx) => {
      const uri = `data:image/png;base64,${fs.readFileSync(p).toString('base64')}`;
      return `<div class="cell"><div class="lbl">P${String(idx + 1).padStart(2, '0')} · ${SPEAKER_NOTES[idx].title}</div><img src="${uri}"/></div>`;
    })
    .join('');
  const previewPage = await browser.newPage({ viewport: { width: 2240, height: 1180 }, deviceScaleFactor: 1 });
  await previewPage.setContent(
    `<!doctype html><html><head><meta charset="utf-8"><style>
      * { box-sizing: border-box; margin: 0; padding: 0; }
      body { background: #0C1936; padding: 38px; font-family: "Noto Sans SC", "Microsoft YaHei", sans-serif; }
      .title { color: #EDEEF2; font-family: "Noto Serif SC", serif; font-size: 28px; font-weight: 700; margin-bottom: 24px; display:flex; justify-content:space-between; align-items:center; }
      .title span { color: #8FB3FF; font-family: "Noto Sans SC", sans-serif; font-size: 17px; font-weight: 500; }
      .grid { display: grid; grid-template-columns: repeat(5, 1fr); gap: 20px; }
      .cell { border-radius: 6px; overflow: hidden; border: 1.5px solid rgba(143,179,255,0.28); background: #14254A; display: flex; flex-direction: column; }
      .cell img { display: block; width: 100%; aspect-ratio: 16/9; }
      .lbl { padding: 7px 12px; color: #C6D6F2; font-size: 13px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    </style></head><body>
      <div class="title">WebGuide AI 期末答辩互动演示文稿 · 全页预览（图解逻辑 + HTML 交互版）<span>10 页 · 16:9 · v0.1.0</span></div>
      <div class="grid">${thumbs}</div>
    </body></html>`,
    { waitUntil: 'load' },
  );
  const previewPath = path.join(OUT_DIR, '全页预览.png');
  await previewPage.screenshot({ path: previewPath, type: 'png', fullPage: true });
  console.log(`Generated contact sheet -> ${previewPath}`);

  await browser.close();

  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_WIDE';
  pptx.author = 'WebGuide AI Team';
  pptx.title = 'WebGuide AI 期末答辩';
  pptx.subject = '软件工程课程设计期末答辩演示文稿';

  for (let i = 0; i < slidePngs.length; i++) {
    const s = pptx.addSlide();
    s.addImage({ path: slidePngs[i], x: 0, y: 0, w: '100%', h: '100%' });
    const n = SPEAKER_NOTES[i];
    const noteText = `【P${String(i + 1).padStart(2, '0')} · ${n.title}｜建议 ${Math.round(n.minutes * 60)} 秒】\n目的：${n.purpose}\n\n${n.talk.map((t, k) => `${k + 1}. ${t}`).join('\n')}${n.cue ? `\n\n${n.cue}` : ''}\n\n转场：${n.transition}`;
    s.addNotes(noteText);
  }
  const pptxPath = path.join(OUT_DIR, 'WebGuideAI-期末答辩.pptx');
  await pptx.writeFile({ fileName: pptxPath });
  console.log(`Generated synced PowerPoint compatibility deck -> ${pptxPath}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
