/**
 * WebGuide AI 期末答辩幻灯片构建脚本（Guizang Style A · 电子杂志 × 品牌温润瓷白靛蓝 · 10 页 · 16:9）
 *
 * 设计规范来源：
 *   - 基于高 Star 开源技能 `op7418/guizang-ppt-skill` Style A（电子杂志 × 电子墨水）官方模板
 *   - 品牌色经官方 `gz-theme.mjs brand "#1949DA" --family magazine` 校准：
 *     瓷白纸面 #EDEEF2 / 深靛墨 #0C1936 / 温润靛青强调色 #3B5AA1（暗页反色 #8FB3FF）
 *   - 遵循轻文字、重图像原则：全套 10 页以高清产品实景、定制矢量插画、内联矢量架构/闭环/柱状图为主角，
 *     文字大幅精简，口语细节点写入内置双屏演讲者模式 `SPEAKER_NOTES`（按 P 键呼出）
 *
 * 同步输出（写入 docs/course/final-defense/）：
 *   1. WebGuideAI-期末答辩.html  —— 单文件网页演示（支持 ←/→ 翻页、P 双屏演讲模式、ESC 总览、B 静态低功耗）
 *   2. WebGuideAI-期末答辩.pdf   —— 16:9 高清矢量 PDF（Chromium 直出，与网页版 1:1 一致，适合保底放映）
 *   3. WebGuideAI-期末答辩.pptx  —— 16:9 PowerPoint 同步包（内嵌 2× 高清画面与完整讲者备注）
 *   4. 全页预览.png              —— 10 页 2×5 缩略总览图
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
  brandMark: imgUri(path.join(KIT_DIR, 'brand-mark.png')),
  illusChat: imgUri(path.join(KIT_DIR, 'p02-illus-chat.png')),
  illusAgent: imgUri(path.join(KIT_DIR, 'p02-illus-agent.png')),
  illusHud: imgUri(path.join(KIT_DIR, 'p02-illus-hud.png')),
};

// 官方 gz-theme.mjs brand "#1949DA" --family magazine 校准结果（彩度 0.226 → 0.12，WCAG/APCA 已校验）
const BRAND_THEME_CSS = `
/* 品牌主题 #1949DA · magazine：accent 彩度 0.226 → 0.12；小字强调色 #3b5aa1；色块上的文字 #edeef2 */
[data-theme="brand"]{--paper:#edeef2;--paper-2:#dee1e8;--ink:#0c1936;--muted:#5a6680;--accent:#3b5aa1;--accent-soft:#c0ceea;--accent-on:#edeef2;--accent-ink:#3b5aa1;--accent-display:#3b5aa1;--accent-ink-inverse:#8fb3ff;--text-primary:#0c1936;--text-body:#2e3b55;--text-secondary:#424e67;--text-helper:#5a6680;--line-strong:#7e8799;--line:#b5bac6;--line-subtle:#ced1da;--ink-rgb:12,25,54;--paper-rgb:237,238,242;--accent-rgb:59,90,161;--accent-on-rgb:237,238,242;--accent-on-text:#edeef2;--accent-on-text-rgb:237,238,242;color-scheme:light}
`;

// 结构化演讲者提词卡（直接驱动 Guizang 内置 P 键双屏演讲者模式，并同步写入 PPTX 备注栏）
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
      '接下来我会先用一分钟说明定位与架构，再把大部分时间留给现场真机实操与实测。',
    ],
    transition: '先从大家最容易问的问题切入：大模型这么强了，为什么还要做网页引导？',
  },
  {
    id: 'modes',
    title: '三种 AI 协助方式',
    section: '第一幕 · 定位',
    minutes: 0.8,
    purpose: '温和自然地回应“直接问大模型/全自动代操作不就行了”，立住网页 HUD 安全副驾驶定位',
    talk: [
      '纯文字问大模型像“电话问路”：看不见眼前实时界面，按钮改版或同名极易指错。',
      '全自动 Agent 像“自动驾驶”：低风险跑腿很强；但在云控制台改配置、审批删改这些需要人兜底的高权限场景，大家并不想交出方向盘。',
      'WebGuide AI 定位做网页上的“抬头显示 HUD”：蓝框指路、人亲手点、程序核验；沉淀的 DOM 核验层与经验记忆层也是未来可靠 Agent 的共同基建。',
    ],
    transition: '定位清楚后，看一眼这套产品完整的端云全栈长什么样。',
    delivery: '语气平和从容，肯定全自动 Agent 的进步，不抬杠、不贬低。',
  },
  {
    id: 'architecture',
    title: '端云协同全景图',
    section: '第二幕 · 架构',
    minutes: 0.7,
    purpose: '一图看懂扩展端、腾讯云隔离内网与 17 家模型/控制台的分工协作',
    talk: [
      '左端是 Chrome/Edge MV3 扩展，默认用个人 API Key 浏览器直连 17 家模型，不经云端中转保护隐私。',
      '中间跑在腾讯云上海 Docker 隔离内网：Caddy 网关、Fastify API、独立后台 Worker、MySQL 8.4 和 Redis 7.4，可选邀请制托管模式。',
      '右端是公网开放的 /console/ 控制台；全项目从 M1 到 M2 再到 v0.1.0 持续演进。',
    ],
    transition: '百闻不如一见，下面直接切真实浏览器现场演示里程碑 M1。',
  },
  {
    id: 'demo-m1',
    title: '现场演示 1 · M1 首次引导',
    section: '第三幕 · 实操 M1',
    minutes: 2.5,
    purpose: '现场真机验证 M1：指得准、绝不代点、停得住且零残留',
    talk: [
      '切到真实浏览器打开 GitHub 仓库或练习页，唤起 WebGuide AI 浮窗。',
      '用自然语言输入目标，展示蓝框精准高亮真实入口，强调扩展物理上绝不替人点击。',
      '亲手点击推进到下一页，引导自动重读页面继续指路，直到真正到达终点才收尾。',
      '现场演示收起悬浮球、点停止或换页，验证蓝框瞬间撤销、迟到响应不串页。',
    ],
    transition: '现场看起来很丝滑，其实背后要克服大模型最容易犯的“指错和瞎报完成”幻觉。',
    cue: '【切浏览器现场实操约 2 分 15 秒】',
    fallback: '如遇现场网络波动，切换本机离线练习页继续跑通完整点击与核验闭环。',
  },
  {
    id: 'anti-hallucination',
    title: '防幻觉：双同名按钮与四类核验',
    section: '第四幕 · 技术原理',
    minutes: 0.8,
    purpose: '用一个直观的“两个 Export settings”例子，让非技术听众也能秒懂确定性 DOM 核验',
    talk: [
      '看左边设计软件例子：顶部工具栏和右侧卡片属性栏各有一个一模一样的 Export settings。',
      '模型只负责提下一步建议，绝不听它嘴上说“已完成”——由扩展程序按四类确定性规则亲眼查网页真实 DOM。',
      '找入口核对归属卡片，到界面核对详情正文，改设置核对真实选中态，网页外下载请用户亲眼确认。',
    ],
    transition: '单次引导防住幻觉之后，怎么解决“每次重复操作都重新问大模型又慢又贵”？',
  },
  {
    id: 'dual-loop',
    title: '核心双闭环：防幻觉 × 自进化',
    section: '第四幕 · 技术原理',
    minutes: 0.8,
    purpose: '一图讲清上环单次引导与下环候选池隔离、3 来源防刷晋升、缓存和熔断回滚（ADR-002 / ADR-004）',
    talk: [
      '上环确保单步引导真实可靠；用户核验成功的路径自动脱敏进入下环“匿名候选池”，绝不直接改写线上目录。',
      '常规无害经验凑齐 3 个独立来源防刷票后自动晋升，涉及删改/支付/权限的高危动作强制转人工审核。',
      '发布后生成不可变快照进 Redis 缓存，数据库负载降 98%，重复任务下次 0 模型调用；网站改版失配升高则自动熔断回滚。',
    ],
    transition: '下面切到已经部署在线上的公网控制台，亲眼看看“经验复用从 2 次降到 0 次”。',
  },
  {
    id: 'demo-m2',
    title: '现场演示 2 · M2 线上控制台',
    section: '第五幕 · 实操 M2',
    minutes: 2.4,
    purpose: '现场展示公网 /console/ 三大视图，直观证明经验治理、脱敏追踪与 0 次调用收益',
    talk: [
      '打开 webguide.chuzhitairan.com/console/（公开演示页全程物理 0 次数据库查询）。',
      '视图 1「经验治理」：查看站点世代、可用经验及 30 天命中/失配，说明乐观锁 409 防覆盖与回滚机制。',
      '视图 2「Agent Trace」：展示脱敏后的端云阶段耗时瀑布图，绝不上传网页正文。',
      '视图 3「Harness Eval」：对比“关闭经验 vs 复用经验”——同样 100% 完成，模型调用直接从 2 次降到 0 次。',
    ],
    transition: '功能都跑通了，下面进入非功能需求的现场真工具实测。',
    cue: '【切公网浏览器演示 /console/ 三视图约 2 分 10 秒】',
    fallback: '若公网波动，切本地已启动的同源静态演示副本继续翻看三视图。',
  },
  {
    id: 'non-functional',
    title: '现场演示 3 · 非功能真工具实测',
    section: '第六幕 · 非功能验证',
    minutes: 2.4,
    purpose: '现场终端跑通真实 Eval 与 401 权限拦截，并用压测柱状图和诚实边界赢得高信任度',
    talk: [
      '终端现场跑独立 DOM 真值 Eval（约 15 秒弹出 Chromium），当场看到正例全通、双同名按钮/过时经验两条反例 0 误报（3 轮基准 24/24 完成、0/6 误收尾）。',
      '现场敲 curl 访问线上管理接口，返回 HTTP 401 Unauthorized，证明权限严格隔离。',
      '看下方 4,000 次 16 路并发压测对比：加 Redis 单调世代缓存后，MySQL 查询从 4,000 降到 75（降 98.1%），P95 延迟从 66.44 ms 降到 10.76 ms。',
      '如实交代边界：离线 Eval 用固定模型桩剥离网络波动，托管网关流式首 Token 耗时（TTFT）留待后续流式升级实测。',
    ],
    transition: '最后用半分钟看一眼支撑这些结果的工程底盘和人机协作记录。',
    cue: '【切终端执行 run-eval.mjs 与 curl 401 实测】',
    fallback: '如 Chromium 启动超时，直接展示刚跑完的 benchmark JSON 报告与仓库测试报告。',
  },
  {
    id: 'engineering',
    title: '工程底盘与人守关卡',
    section: '第七幕 · 工程规范',
    minutes: 0.6,
    purpose: '简洁展示自动化门禁、23 条故事全链追溯和 3 个真实的人类纠偏 AI 案例，衔接问答固定题',
    talk: [
      '质量门禁：248 项 Vitest 单测与库集成 + 141 项真实 Chromium E2E，PR 全绿后按路径自动部署腾讯云并支持一键回退。',
      '全链可追溯：23 条用户故事全部打通需求、模型、代码 PR 与测试，4 篇 ADR 留痕关键架构取舍。',
      '人守关卡：我们否决了 AI 最初的“统一代调”方案改默认自带 Key 直连、拍板清除残留的 SQLite 与旧 v1 兼容层、推动落地 3 来源防刷自动晋升。',
    ],
    transition: '最后做个简短收尾，进入问答环节。',
  },
  {
    id: 'closing',
    title: '总结与致谢',
    section: '收尾',
    minutes: 0.3,
    purpose: '体面收束，亮明 v1.0.0 发布计划与坦诚的后续演进方向，邀请老师同学提问',
    talk: [
      'WebGuide AI v0.1.0 已上线腾讯云、双语商店包就绪，封存前将正式发布 v1.0.0。',
      '后续会继续扩大多角色生产 OAuth 抽查，并接入模型流式上游补齐真实 TTFT 监控。',
      '感谢各位老师和同学聆听，欢迎向我和团队提问！',
    ],
    transition: '进入 8 分钟小组及个人问答环节。',
  },
];

// 自定义极简视觉组件样式（完全依托 Guizang 语义变量，零硬编码撞色）
const EXTRA_CSS = `
${BRAND_THEME_CSS}
:root {
  --serif-zh: "Noto Serif SC", "Songti SC", Georgia, serif;
  --sans-zh: "Noto Sans SC", "Microsoft YaHei", sans-serif;
  --mono: "Consolas", "SFMono-Regular", Menlo, monospace;
}

/* 通用杂志风排版微调 */
.slide { padding: 5.2vh 5.6vw 8.2vh 5.6vw; }
.chrome { font-size: 13px; letter-spacing: 0.16em; opacity: 0.68; }
.foot { font-size: 13px; letter-spacing: 0.14em; opacity: 0.56; }
#hint { opacity: 0.68; }
.wg-kicker {
  font-family: var(--mono); font-size: 13px; font-weight: 600;
  letter-spacing: 0.18em; text-transform: uppercase;
  color: var(--accent-ink); margin-bottom: 1.1vh;
}
.wg-h1 {
  font-family: var(--serif-zh); font-weight: 700;
  font-size: clamp(34px, 3.1vw, 58px); line-height: 1.18;
  color: var(--text-primary); letter-spacing: -0.01em;
}
.wg-sub {
  font-family: var(--sans-zh); font-size: 18px; line-height: 1.55;
  color: var(--text-secondary); margin-top: 1.1vh;
}
.wg-live-pill {
  display: inline-flex; align-items: center; gap: 8px;
  padding: 7px 16px; border-radius: 2px;
  font-family: var(--mono); font-size: 13px; font-weight: 700; letter-spacing: 0.12em;
  background: rgba(46, 107, 79, 0.12); color: #2E6B4F;
  border: 1px solid rgba(46, 107, 79, 0.34); white-space: nowrap;
}
.slide.dark .wg-live-pill {
  background: rgba(130, 224, 186, 0.14); color: #8FE6C0;
  border-color: rgba(130, 224, 186, 0.36);
}
.wg-live-dot {
  width: 8px; height: 8px; border-radius: 50%; background: currentColor; display: inline-block;
}
.wg-head-row {
  display: flex; justify-content: space-between; align-items: flex-end; gap: 24px;
  margin-top: 2.2vh;
}

/* P01 封面 */
.p01-tags { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 3vh; }
.p01-tag {
  font-family: var(--sans-zh); font-size: 14px; font-weight: 500;
  color: var(--text-secondary); padding: 6px 14px;
  border: 1px solid var(--line); background: rgba(255,255,255,0.46);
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

/* P02 三方对比（图为主角，文字极简） */
.p02-grid {
  display: grid; grid-template-columns: repeat(3, 1fr); gap: 3vw;
  margin-top: 4vh; align-items: stretch; flex: 1;
}
.p02-col {
  border-top: 1.5px solid var(--line-strong); padding-top: 2.2vh;
  display: flex; flex-direction: column; justify-content: space-between;
}
.p02-col.muted { opacity: 0.80; }
.p02-col.focus {
  border-top: 3px solid var(--accent);
  background: rgba(255,255,255,0.58);
  padding: 2.2vh 2vw 2.4vh; margin-top: -2.2vh;
  box-shadow: 0 20px 48px rgba(12, 25, 54, 0.07);
}
.p02-analogy { font-family: var(--mono); font-size: 13px; letter-spacing: 0.12em; color: var(--text-helper); }
.p02-col.focus .p02-analogy { color: var(--accent-ink); font-weight: 700; }
.p02-name { font-family: var(--serif-zh); font-size: 28px; font-weight: 700; color: var(--text-primary); margin-top: 0.8vh; }
.p02-col.focus .p02-name { color: var(--accent-display); }
.p02-illus {
  margin: 2.2vh 0; flex: 1; min-height: 22vh; max-height: 27vh;
  display: flex; align-items: center; justify-content: center;
}
.p02-illus img { max-height: 100%; max-width: 100%; object-fit: contain; }
.p02-pts {
  list-style: none; display: flex; flex-direction: column; gap: 1.2vh;
  font-size: 17px; color: var(--text-body); line-height: 1.45;
}
.p02-pts li { padding-left: 1.3em; position: relative; }
.p02-pts li::before { content: "—"; position: absolute; left: 0; color: var(--text-helper); }
.p02-col.focus .p02-pts li { color: var(--text-primary); font-weight: 500; }
.p02-col.focus .p02-pts li::before { content: "✓"; color: #2E6B4F; font-weight: 800; }
.p02-footbar {
  margin-top: 3vh; padding-top: 1.8vh; border-top: 1px solid var(--line);
  font-family: var(--serif-zh); font-size: 19px; color: var(--text-primary);
  display: flex; justify-content: space-between; align-items: center;
}
.p02-footbar strong { color: var(--accent-display); }

/* P04 实操 1（大图 64% + 3 个极简看点） */
.p04-layout {
  display: grid; grid-template-columns: 1.65fr 1fr; gap: 4vw;
  align-items: center; flex: 1; margin-top: 3vh;
}
.p04-frame {
  background: #ffffff; border: 1px solid var(--line);
  padding: 18px; box-shadow: 0 24px 60px rgba(12, 25, 54, 0.09);
}
.p04-frame img { display: block; width: 100%; height: auto; max-height: 58vh; object-fit: contain; }
.p04-beats { display: flex; flex-direction: column; gap: 3.4vh; }
.p04-beat { border-top: 1px solid var(--line); padding-top: 2vh; }
.p04-beat:first-child { border-top: 2px solid var(--accent); }
.p04-nb { font-family: var(--mono); font-size: 13px; font-weight: 700; color: var(--accent-ink); letter-spacing: 0.14em; }
.p04-bt { font-family: var(--serif-zh); font-size: 27px; font-weight: 700; color: var(--text-primary); margin-top: 0.6vh; }
.p04-bd { font-size: 17px; color: var(--text-secondary); margin-top: 0.6vh; line-height: 1.5; }

/* P05 防幻觉（大 UI 场景图 62% + 4 条极简规则） */
.p05-layout {
  display: grid; grid-template-columns: 1.55fr 1fr; gap: 3.6vw;
  align-items: center; flex: 1; margin-top: 2.8vh;
}
.p05-rules { display: flex; flex-direction: column; }
.p05-rule {
  display: grid; grid-template-columns: 44px 1fr; gap: 16px; align-items: baseline;
  padding: 2.2vh 0; border-bottom: 1px solid var(--line);
}
.p05-rule:first-child { border-top: 1.5px solid var(--line-strong); }
.p05-rn { font-family: var(--mono); font-size: 15px; font-weight: 700; color: var(--accent-ink); }
.p05-rt { font-family: var(--serif-zh); font-size: 23px; font-weight: 700; color: var(--text-primary); }
.p05-rd { font-size: 16px; color: var(--text-secondary); margin-top: 4px; }

/* P07 控制台三视图（大图主导，极简标签） */
.p07-grid {
  display: grid; grid-template-columns: repeat(3, 1fr); gap: 2.2vw;
  flex: 1; margin-top: 3vh; align-items: start;
}
.p07-item { display: flex; flex-direction: column; }
.p07-top {
  display: flex; justify-content: space-between; align-items: baseline;
  padding-bottom: 1.1vh; border-bottom: 1.5px solid var(--line-strong); margin-bottom: 1.5vh;
}
.p07-item.focus .p07-top { border-bottom: 2.5px solid var(--accent); }
.p07-lbl { font-family: var(--serif-zh); font-size: 22px; font-weight: 700; color: var(--text-primary); }
.p07-item.focus .p07-lbl { color: var(--accent-display); }
.p07-meta { font-family: var(--mono); font-size: 13px; font-weight: 600; color: var(--text-helper); }
.p07-item.focus .p07-meta { color: #2E6B4F; }
.p07-shot {
  background: #ffffff; border: 1px solid var(--line); padding: 8px;
  box-shadow: 0 18px 42px rgba(12, 25, 54, 0.08);
}
.p07-item.focus .p07-shot { border-color: rgba(var(--accent-rgb), 0.45); box-shadow: 0 22px 48px rgba(59, 90, 161, 0.14); }
.p07-shot img { display: block; width: 100%; height: auto; }
.p07-cap { margin-top: 1.6vh; font-size: 16.5px; color: var(--text-body); line-height: 1.5; }

/* P08 深色大数字 + 双图对比 */
.p08-kpis {
  display: grid; grid-template-columns: repeat(3, 1fr); gap: 3vw;
  margin-top: 2.8vh; padding-bottom: 3vh; border-bottom: 1px solid var(--line);
}
.p08-kpi-num {
  font-family: var(--serif-en), var(--serif-zh); font-weight: 800;
  font-size: clamp(46px, 4.8vw, 84px); line-height: 1.02; letter-spacing: -0.02em;
  color: var(--paper); font-feature-settings: "tnum";
}
.p08-kpi-num.acc { color: var(--accent-ink-inverse); }
.p08-kpi-lbl { font-size: 17px; color: var(--text-secondary); margin-top: 0.8vh; }
.p08-bottom {
  display: grid; grid-template-columns: 1.35fr 0.85fr; gap: 3.4vw;
  flex: 1; margin-top: 2.8vh; align-items: center;
}
.p08-sec-box {
  border-left: 2px solid var(--accent-ink-inverse); padding-left: 2vw;
  display: flex; flex-direction: column; gap: 2vh;
}
.p08-cmd {
  font-family: var(--mono); font-size: 13.5px; color: var(--accent-ink-inverse);
  background: rgba(255,255,255,0.06); border: 1px solid var(--line);
  padding: 10px 14px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}

/* P09 工程底盘（大数字 + 视觉流水 + 人机对照） */
.p09-stats {
  display: grid; grid-template-columns: repeat(4, 1fr); gap: 2.4vw;
  margin-top: 3vh; padding: 2.6vh 0;
  border-top: 1.5px solid var(--line-strong); border-bottom: 1px solid var(--line);
}
.p09-num {
  font-family: var(--serif-en), var(--serif-zh); font-weight: 800;
  font-size: clamp(38px, 3.8vw, 66px); line-height: 1; color: var(--accent-display);
  font-feature-settings: "tnum";
}
.p09-lbl { font-size: 16px; color: var(--text-secondary); margin-top: 0.8vh; }
.p09-flips {
  display: grid; grid-template-columns: repeat(3, 1fr); gap: 2.4vw;
  margin-top: 3vh; flex: 1; align-items: stretch;
}
.p09-flip {
  background: rgba(255,255,255,0.62); border: 1px solid var(--line);
  border-top: 2.5px solid var(--accent); padding: 2.4vh 2vw;
  display: flex; flex-direction: column; justify-content: space-between;
}
.p09-diag {
  margin: 2.2vh 0; flex: 1; display: flex; align-items: center; justify-content: center;
  background: rgba(237, 238, 242, 0.55); border: 1px solid var(--line-subtle); padding: 14px;
}
.p09-diag svg { display: block; width: 100%; max-height: 15vh; }
.p09-before { font-size: 15px; color: var(--text-helper); text-decoration: line-through; }
.p09-after { font-family: var(--serif-zh); font-size: 24px; font-weight: 700; color: var(--text-primary); margin-top: 1vh; line-height: 1.3; }
.p09-why { font-size: 15.5px; color: var(--text-secondary); margin-top: 1.4vh; }

/* 静态印刷 / PDF 模式：确保多页纵向平铺且每页精确 1920x1080 */
html.pdf-export, html.pdf-export body {
  width: 1920px !important; height: auto !important; overflow: visible !important;
  background: var(--paper) !important;
}
html.pdf-export #bg-dark, html.pdf-export #bg-light, html.pdf-export #hint, html.pdf-export #nav {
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
<!-- ==================== P01 · 封面（柔雾瓷白） ==================== -->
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
      <p class="wg-sub" style="max-width:none; margin-top:2.4vh; font-size:19.5px; line-height:1.7;" data-anim>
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

<!-- ==================== P02 · 第 1 幕：三种 AI 协助方式（大插画主角） ==================== -->
<section class="slide light" data-slide-id="modes">
  <div class="chrome">
    <div>第一幕 · 为什么还要做网页引导</div>
    <div>ACT I · 02 / 10</div>
  </div>
  <div class="wg-head-row">
    <div>
      <div class="wg-kicker" data-anim>POSITIONING · 三种 AI 协助方式</div>
      <h2 class="wg-h1" data-anim>全自动 Agent 越来越强，我们站在哪里？</h2>
    </div>
  </div>

  <div class="p02-grid">
    <div class="p02-col muted" data-anim>
      <div>
        <div class="p02-analogy">01 · 像电话问路</div>
        <div class="p02-name">纯文字问大模型</div>
      </div>
      <div class="p02-illus"><img src="${IMG.illusChat}" alt="纯文字问大模型"></div>
      <ul class="p02-pts">
        <li>看不见眼前实时界面</li>
        <li>改版或同名按钮易指错</li>
        <li>点完不知是否真生效</li>
      </ul>
    </div>

    <div class="p02-col muted" data-anim>
      <div>
        <div class="p02-analogy">02 · 像自动驾驶</div>
        <div class="p02-name">全自动代操作 Agent</div>
      </div>
      <div class="p02-illus"><img src="${IMG.illusAgent}" alt="全自动代操作 Agent"></div>
      <ul class="p02-pts">
        <li>低风险跑腿任务很高效</li>
        <li>高权限删改仍需人把关</li>
        <li>全程代点难以学会软件</li>
      </ul>
    </div>

    <div class="p02-col focus" data-anim>
      <div>
        <div class="p02-analogy">03 · 像车载抬头显示 HUD · 本项目</div>
        <div class="p02-name">WebGuide AI</div>
      </div>
      <div class="p02-illus"><img src="${IMG.illusHud}" alt="WebGuide AI 网页 HUD"></div>
      <ul class="p02-pts">
        <li>蓝框精准指路，方向盘留给人</li>
        <li>直读真实 DOM 核验终点</li>
        <li>经验自动沉淀，复用 0 调用</li>
      </ul>
    </div>
  </div>

  <div class="p02-footbar" data-anim>
    <span><strong>核心定位：</strong>高信任场景需要 HUD 副驾驶；沉淀的 <strong>DOM 核验 + 经验记忆</strong> 是可靠 Agent 的共同基建。</span>
  </div>
  <div class="foot" style="margin-top:2vh;">
    <div>WebGuide AI · 产品定位</div>
    <div>02 / 10</div>
  </div>
</section>

<!-- ==================== P03 · 第 2 幕：端云协同全景图（深靛蓝视觉图谱） ==================== -->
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
    <span class="wg-live-pill" data-anim><span class="wg-live-dot"></span>v0.1.0 · LIVE</span>
  </div>

  <!-- 一整幅高精矢量端云架构图（零大段文字，一眼看懂数据流） -->
  <div style="flex:1; display:flex; align-items:center; justify-content:center; margin-top:1.4vh;" data-anim>
    <svg viewBox="0 0 1680 620" width="100%" style="max-height:60vh; display:block;" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <marker id="arr-b" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M 1 1 L 9 5 L 1 9 z" fill="#8FB3FF"/>
        </marker>
        <marker id="arr-w" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M 1 1 L 9 5 L 1 9 z" fill="#D4DDF0"/>
        </marker>
      </defs>

      <!-- 顶部 BYOK 直连虚线通道 -->
      <path d="M 220 112 L 220 50 Q 220 36 234 36 L 1446 36 Q 1460 36 1460 50 L 1460 102"
            fill="none" stroke="#8FB3FF" stroke-width="2.5" stroke-dasharray="10 7" marker-end="url(#arr-b)"/>
      <rect x="650" y="16" width="380" height="40" rx="20" fill="#172B54" stroke="#8FB3FF" stroke-width="1.5"/>
      <text x="840" y="42" text-anchor="middle" font-family="Noto Sans SC, Microsoft YaHei, sans-serif" font-size="17" font-weight="600" fill="#D9E6FF">默认模式：个人 API Key 浏览器直连</text>

      <!-- 左区：浏览器端 MV3 扩展 -->
      <rect x="20" y="114" width="400" height="390" rx="14" fill="rgba(255,255,255,0.05)" stroke="#8FB3FF" stroke-width="1.8"/>
      <rect x="44" y="138" width="352" height="44" rx="6" fill="#3B5AA1"/>
      <text x="220" y="166" text-anchor="middle" font-family="Noto Sans SC, Microsoft YaHei, sans-serif" font-size="18" font-weight="700" fill="#FFFFFF">浏览器端 · Chrome / Edge 扩展</text>

      <rect x="44" y="204" width="352" height="80" rx="8" fill="rgba(255,255,255,0.06)" stroke="rgba(237,238,242,0.18)"/>
      <text x="68" y="238" font-family="Noto Serif SC, serif" font-size="21" font-weight="700" fill="#EDEEF2">浮窗与悬浮球</text>
      <text x="68" y="266" font-family="Noto Sans SC, sans-serif" font-size="15.5" fill="#AEBBD4">无密钥登记防伪造 · 随时收起停框</text>

      <rect x="44" y="302" width="352" height="80" rx="8" fill="rgba(255,255,255,0.06)" stroke="rgba(237,238,242,0.18)"/>
      <text x="68" y="336" font-family="Noto Serif SC, serif" font-size="21" font-weight="700" fill="#EDEEF2">轻量观察 × 蓝框核验</text>
      <text x="68" y="364" font-family="Noto Sans SC, sans-serif" font-size="15.5" fill="#AEBBD4">首读 ≤40 控件 · 四类确定性 DOM 核验</text>

      <rect x="44" y="400" width="352" height="80" rx="8" fill="rgba(143,179,255,0.12)" stroke="#8FB3FF" stroke-width="1.2"/>
      <text x="68" y="434" font-family="Noto Serif SC, serif" font-size="21" font-weight="700" fill="#8FB3FF">本机经验召回</text>
      <text x="68" y="462" font-family="Noto Sans SC, sans-serif" font-size="15.5" fill="#D4E2FF">复用已验证路径 · 0 次模型调用</text>

      <!-- 箭头 1 -->
      <line x1="432" y1="310" x2="528" y2="310" stroke="#D4DDF0" stroke-width="2.5" marker-start="url(#arr-w)" marker-end="url(#arr-w)"/>
      <text x="480" y="290" text-anchor="middle" font-family="Consolas, monospace" font-size="15" font-weight="700" fill="#D4DDF0">HTTPS</text>
      <text x="480" y="340" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="14" fill="#AEBBD4">目录 / 托管</text>

      <!-- 中区：腾讯云上海 Docker 隔离内网 -->
      <rect x="540" y="114" width="600" height="390" rx="14" fill="rgba(255,255,255,0.06)" stroke="rgba(237,238,242,0.42)" stroke-width="2"/>
      <rect x="564" y="138" width="552" height="44" rx="6" fill="rgba(237,238,242,0.14)"/>
      <text x="840" y="166" text-anchor="middle" font-family="Noto Sans SC, Microsoft YaHei, sans-serif" font-size="18" font-weight="700" fill="#EDEEF2">云端服务 · 腾讯云上海 Docker 隔离内网</text>

      <!-- Caddy -->
      <rect x="564" y="202" width="552" height="58" rx="8" fill="rgba(255,255,255,0.06)" stroke="rgba(237,238,242,0.2)"/>
      <text x="588" y="238" font-family="Noto Serif SC, serif" font-size="20" font-weight="700" fill="#EDEEF2">Caddy HTTPS 网关</text>
      <text x="1092" y="237" text-anchor="end" font-family="Consolas, monospace" font-size="15" fill="#8FB3FF">官网 · 控制台 · 严格 CSP</text>

      <!-- API + Worker -->
      <rect x="564" y="278" width="266" height="96" rx="8" fill="rgba(255,255,255,0.06)" stroke="rgba(237,238,242,0.2)"/>
      <text x="588" y="314" font-family="Noto Serif SC, serif" font-size="20" font-weight="700" fill="#EDEEF2">Fastify API</text>
      <text x="588" y="346" font-family="Noto Sans SC, sans-serif" font-size="15" fill="#AEBBD4">经验治理 · 角色鉴权 · SSE 托管</text>

      <rect x="850" y="278" width="266" height="96" rx="8" fill="rgba(255,255,255,0.06)" stroke="rgba(237,238,242,0.2)"/>
      <text x="874" y="314" font-family="Noto Serif SC, serif" font-size="20" font-weight="700" fill="#EDEEF2">后台 Worker</text>
      <text x="874" y="346" font-family="Noto Sans SC, sans-serif" font-size="15" fill="#AEBBD4">命中汇总 · 自动熔断与清理</text>

      <!-- MySQL + Redis -->
      <rect x="564" y="392" width="552" height="88" rx="8" fill="rgba(143,179,255,0.11)" stroke="#8FB3FF" stroke-width="1.2"/>
      <line x1="840" y1="406" x2="840" y2="466" stroke="rgba(143,179,255,0.38)" stroke-width="1.5"/>
      <text x="588" y="428" font-family="Noto Serif SC, serif" font-size="19.5" font-weight="700" fill="#FFFFFF">MySQL 8.4（仅内网）</text>
      <text x="588" y="458" font-family="Noto Sans SC, sans-serif" font-size="15" fill="#C6D6F2">候选池 · 不可变发布 · Eval</text>
      <text x="864" y="428" font-family="Noto Serif SC, serif" font-size="19.5" font-weight="700" fill="#FFFFFF">Redis 7.4（仅内网）</text>
      <text x="864" y="458" font-family="Noto Sans SC, sans-serif" font-size="15" fill="#C6D6F2">单调世代缓存 · 防刷限流</text>

      <!-- 箭头 2 -->
      <line x1="1152" y1="210" x2="1248" y2="210" stroke="#8FB3FF" stroke-width="2.5" marker-end="url(#arr-b)"/>
      <text x="1200" y="192" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="14" font-weight="600" fill="#8FB3FF">邀请制 SSE</text>

      <line x1="1152" y1="408" x2="1248" y2="408" stroke="#D4DDF0" stroke-width="2.5" marker-start="url(#arr-w)" marker-end="url(#arr-w)"/>
      <text x="1200" y="388" text-anchor="middle" font-family="Consolas, monospace" font-size="14" font-weight="700" fill="#D4DDF0">RBAC / 快照</text>

      <!-- 右区：大模型 + 控制台 -->
      <rect x="1260" y="114" width="400" height="182" rx="14" fill="rgba(143,179,255,0.12)" stroke="#8FB3FF" stroke-width="1.6"/>
      <text x="1288" y="152" font-family="Consolas, monospace" font-size="13.5" font-weight="700" fill="#8FB3FF" letter-spacing="2">EXTERNAL LLMS</text>
      <text x="1288" y="196" font-family="Noto Serif SC, serif" font-size="26" font-weight="700" fill="#FFFFFF">17 家模型预设</text>
      <text x="1288" y="234" font-family="Noto Sans SC, sans-serif" font-size="16" fill="#C9D8F4">默认 DeepSeek · 兼容 OpenAI /</text>
      <text x="1288" y="262" font-family="Noto Sans SC, sans-serif" font-size="16" fill="#C9D8F4">Claude / Gemini，密钥仅存内存</text>

      <rect x="1260" y="322" width="400" height="182" rx="14" fill="rgba(255,255,255,0.08)" stroke="rgba(237,238,242,0.38)" stroke-width="1.6"/>
      <text x="1288" y="360" font-family="Consolas, monospace" font-size="13.5" font-weight="700" fill="#8FE6C0" letter-spacing="2">WEB CONSOLE · PUBLIC</text>
      <text x="1288" y="404" font-family="Noto Serif SC, serif" font-size="26" font-weight="700" fill="#FFFFFF">线上控制台 /console/</text>
      <text x="1288" y="442" font-family="Noto Sans SC, sans-serif" font-size="16" fill="#C9D8F4">经验审核回滚 · Trace 瀑布图</text>
      <text x="1288" y="470" font-family="Noto Sans SC, sans-serif" font-size="16" fill="#C9D8F4">Eval 对比（公开页 0 次 DB 查询）</text>

      <!-- 底部极简三段演进时间线（线在上、字在下，零交叉） -->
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

<!-- ==================== P04 · 第 3 幕：【现场演示 1 · M1】（大实景图主角） ==================== -->
<section class="slide light" data-slide-id="demo-m1">
  <div class="chrome">
    <div>第三幕 · 里程碑 M1 现场演示</div>
    <div>ACT III · 04 / 10</div>
  </div>
  <div class="wg-head-row">
    <div>
      <div class="wg-kicker" data-anim>LIVE DEMO 01 · 首次实时引导</div>
      <h2 class="wg-h1" data-anim>眼见为实：真实网页上的蓝框指路</h2>
    </div>
    <span class="wg-live-pill" data-anim><span class="wg-live-dot"></span>LIVE DEMO · M1</span>
  </div>

  <div class="p04-layout">
    <div class="p04-frame" data-anim>
      <img src="${IMG.demoCard}" alt="Figma 真实高亮演示界面">
      <div class="p01-cap" style="margin-top:14px;">
        <span>真实蓝框高亮示意 · 即将切换浏览器现场操作</span>
        <span>v0.1.0 MV3</span>
      </div>
    </div>

    <div class="p04-beats">
      <div class="p04-beat" data-anim>
        <div class="p04-nb">01 · 说出目标</div>
        <div class="p04-bt">自然语言直指入口</div>
        <div class="p04-bd">无需预录脚本，屏外控件自动滚入视野。</div>
      </div>
      <div class="p04-beat" data-anim>
        <div class="p04-nb">02 · 亲手点击</div>
        <div class="p04-bt">绝不代点 · 到达才收尾</div>
        <div class="p04-bd">每次点击后重读真实 DOM，绝不提前报完成。</div>
      </div>
      <div class="p04-beat" data-anim>
        <div class="p04-nb">03 · 随时可控</div>
        <div class="p04-bt">一键收球 · 停框零残留</div>
        <div class="p04-bd">停止或换页瞬间作废旧请求，绝不串页画框。</div>
      </div>
    </div>
  </div>

  <div class="foot">
    <div>WebGuide AI · 里程碑 M1 现场演示</div>
    <div>04 / 10</div>
  </div>
</section>

<!-- ==================== P05 · 第 4 幕（上）：防幻觉（大 UI 图解 + 极简 4 规则） ==================== -->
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
  </div>

  <div class="p05-layout">
    <!-- 左 62%：超高清晰度内联矢量 UI 消歧图 -->
    <div style="background:#ffffff; border:1px solid var(--line); padding:24px; box-shadow:0 22px 54px rgba(12,25,54,0.08);" data-anim>
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:14px;">
        <span style="font-family:var(--serif-zh); font-size:20px; font-weight:700; color:var(--text-primary);">目标：找到 <span style="color:var(--accent-display);">Pricing Card</span> 的导出入口</span>
        <span style="font-family:var(--mono); font-size:12.5px; color:#2E6B4F; background:#EBF5F0; padding:4px 10px;">0 误报完成</span>
      </div>
      <svg viewBox="0 0 820 430" width="100%" style="display:block;" xmlns="http://www.w3.org/2000/svg">
        <!-- App Shell -->
        <rect x="4" y="4" width="812" height="422" rx="12" fill="#F4F6FA" stroke="#C5CDDC" stroke-width="1.8"/>
        <!-- Top Dark Toolbar -->
        <path d="M 4 16 Q 4 4 16 4 L 804 4 Q 816 4 816 16 L 816 64 L 4 64 Z" fill="#0C1936"/>
        <text x="28" y="41" font-family="Noto Sans SC, sans-serif" font-size="16" font-weight="600" fill="#B5C4E0">设计画布 · 顶部工具栏</text>
        <!-- Distractor button -->
        <rect x="308" y="16" width="182" height="36" rx="6" fill="rgba(196,69,85,0.22)" stroke="#E87A86" stroke-width="2" stroke-dasharray="6 4"/>
        <text x="399" y="40" text-anchor="middle" font-family="Consolas, sans-serif" font-size="15" font-weight="700" fill="#FFB3BC">Export settings</text>
        <!-- Red X callout -->
        <rect x="510" y="17" width="276" height="34" rx="17" fill="#A63442"/>
        <text x="648" y="39" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="14.5" font-weight="700" fill="#FFFFFF">✕ 干扰项：导出整张画稿</text>

        <!-- Left Canvas Area -->
        <rect x="24" y="86" width="448" height="316" rx="10" fill="#FFFFFF" stroke="#DCE2EE" stroke-width="1.5"/>
        <!-- Draft Cover -->
        <rect x="54" y="138" width="152" height="206" rx="8" fill="#F6F8FC" stroke="#CFD7E6" stroke-width="1.5"/>
        <text x="130" y="174" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="15" font-weight="600" fill="#7D8BA6">Draft Cover</text>
        <rect x="76" y="198" width="108" height="10" rx="5" fill="#E3E8F2"/>
        <rect x="76" y="220" width="80" height="10" rx="5" fill="#E3E8F2"/>

        <!-- Selected Pricing Card -->
        <rect x="236" y="102" width="166" height="28" rx="4" fill="#3B5AA1"/>
        <text x="319" y="121" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="13.5" font-weight="700" fill="#FFFFFF">已选中 · Pricing Card</text>
        <rect x="236" y="134" width="204" height="232" rx="10" fill="#EDF1FA" stroke="#3B5AA1" stroke-width="2.6"/>
        <text x="338" y="182" text-anchor="middle" font-family="Noto Serif SC, serif" font-size="21" font-weight="700" fill="#0C1936">Pricing Card</text>
        <rect x="266" y="206" width="144" height="12" rx="6" fill="#C0CEEA"/>
        <rect x="266" y="232" width="108" height="12" rx="6" fill="#D5DFF2"/>
        <rect x="266" y="286" width="144" height="46" rx="8" fill="#3B5AA1"/>
        <text x="338" y="315" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="16" font-weight="700" fill="#FFFFFF">¥99 / 月</text>

        <!-- Right Inspector -->
        <rect x="492" y="86" width="304" height="316" rx="10" fill="#FFFFFF" stroke="#3B5AA1" stroke-width="1.8"/>
        <path d="M 492 96 Q 492 86 502 86 L 786 86 Q 796 86 796 96 L 796 132 L 492 132 Z" fill="#E6ECF8"/>
        <text x="514" y="116" font-family="Noto Sans SC, sans-serif" font-size="16.5" font-weight="700" fill="#2C4682">属性栏：Pricing Card</text>
        <rect x="514" y="156" width="260" height="26" rx="6" fill="#F1F4FA"/>
        <rect x="514" y="196" width="198" height="26" rx="6" fill="#F1F4FA"/>

        <!-- Correct HUD Highlight -->
        <rect x="510" y="250" width="268" height="72" rx="12" fill="rgba(59,90,161,0.12)" stroke="#3B5AA1" stroke-width="3"/>
        <rect x="522" y="262" width="244" height="48" rx="8" fill="#3B5AA1"/>
        <text x="644" y="292" text-anchor="middle" font-family="Consolas, Noto Sans SC, sans-serif" font-size="17" font-weight="700" fill="#FFFFFF">✓ Export settings</text>
        <text x="644" y="362" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="15.5" font-weight="700" fill="#2C4682">核对归属卡片后精准亮框</text>
      </svg>
    </div>

    <!-- 右 38%：四类确定性核验极简清单 -->
    <div class="p05-rules" data-anim>
      <div class="p05-rule">
        <div class="p05-rn">01</div>
        <div>
          <div class="p05-rt">找入口核验</div>
          <div class="p05-rd">唯一命中所属卡片控件，同栏重名主动拦截</div>
        </div>
      </div>
      <div class="p05-rule">
        <div class="p05-rn">02</div>
        <div>
          <div class="p05-rt">到界面核验</div>
          <div class="p05-rd">查详情页标识与正文证据，防列表链接冒充</div>
        </div>
      </div>
      <div class="p05-rule">
        <div class="p05-rn">03</div>
        <div>
          <div class="p05-rt">改设置核验</div>
          <div class="p05-rd">实查选中态、主题或实测字号真正变化</div>
        </div>
      </div>
      <div class="p05-rule">
        <div class="p05-rn">04</div>
        <div>
          <div class="p05-rt">网页外结果确认</div>
          <div class="p05-rd">下载文件等不可见结果绝不瞎猜，请人确认</div>
        </div>
      </div>
    </div>
  </div>

  <div class="foot">
    <div>WebGuide AI · 四类确定性 DOM 核验</div>
    <div>05 / 10</div>
  </div>
</section>

<!-- ==================== P06 · 第 4 幕（下）：核心双闭环（深靛蓝整屏矢量大图） ==================== -->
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
  </div>

  <!-- 一整张极致通透的双闭环矢量大图（零多余段落） -->
  <div style="flex:1; display:flex; align-items:center; justify-content:center; margin-top:1vh;" data-anim>
    <svg viewBox="0 0 1680 620" width="100%" style="max-height:62vh; display:block;" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <marker id="dl-b" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto">
          <path d="M 1 1 L 9 5 L 1 9 z" fill="#8FB3FF"/>
        </marker>
        <marker id="dl-g" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto">
          <path d="M 1 1 L 9 5 L 1 9 z" fill="#8FE6C0"/>
        </marker>
      </defs>

      <!-- 外侧回流闭环主线：下环第 3 卡底 -> 下行 -> 左行 -> 上行 -> 顶行 -> 落入上环第 2 卡顶 -->
      <path d="M 1160 538 L 1160 578 L 28 578 L 28 42 L 800 42 L 800 84"
            fill="none" stroke="#8FB3FF" stroke-width="2.6" marker-end="url(#dl-b)"/>
      <rect x="490" y="558" width="236" height="40" rx="20" fill="#172B54" stroke="#8FB3FF" stroke-width="1.5"/>
      <text x="608" y="584" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="16" font-weight="600" fill="#D9E6FF">经验自进化回流</text>

      <!-- 中间翡翠绿沉淀桥：上环第 4 卡底 -> 中轨 -> 落入下环第 1 卡顶 -->
      <path d="M 1500 264 L 1500 310 L 460 310 L 460 352"
            fill="none" stroke="#8FE6C0" stroke-width="2.6" marker-end="url(#dl-g)"/>
      <rect x="820" y="290" width="280" height="40" rx="20" fill="#143B32" stroke="#8FE6C0" stroke-width="1.5"/>
      <text x="960" y="316" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="16" font-weight="700" fill="#8FE6C0">✓ 已核验操作自动沉淀</text>

      <!-- 左侧两枚环标签 -->
      <rect x="64" y="152" width="212" height="50" rx="25" fill="rgba(237,238,242,0.12)" stroke="rgba(237,238,242,0.34)"/>
      <text x="170" y="183" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="16.5" font-weight="700" fill="#EDEEF2">上环 · 引导防幻觉</text>

      <rect x="64" y="424" width="212" height="50" rx="25" fill="#3B5AA1" stroke="#8FB3FF"/>
      <text x="170" y="455" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="16.5" font-weight="700" fill="#FFFFFF">下环 · 安全自进化</text>

      <!-- ========== 上环 4 节点（y=92, h=172, w=288） ========== -->
      <!-- U1 轻量看网页 -->
      <rect x="316" y="92" width="288" height="172" rx="12" fill="rgba(255,255,255,0.06)" stroke="rgba(237,238,242,0.24)" stroke-width="1.5"/>
      <g transform="translate(432,114)" fill="none" stroke="#8FB3FF" stroke-width="2.2">
        <rect x="4" y="6" width="48" height="32" rx="5" stroke="#D4DDF0"/>
        <path d="M14 22 C20 14,36 14,42 22 C36 30,20 30,14 22 Z"/>
        <circle cx="28" cy="22" r="4" fill="#8FB3FF"/>
      </g>
      <text x="460" y="196" text-anchor="middle" font-family="Noto Serif SC, serif" font-size="23" font-weight="700" fill="#FFFFFF">轻量看网页</text>
      <text x="460" y="232" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="16" fill="#AEBBD4">首读 ≤40 关键控件</text>

      <line x1="612" y1="178" x2="646" y2="178" stroke="#8FB3FF" stroke-width="2.5" marker-end="url(#dl-b)"/>

      <!-- U2 经验优先 -->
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

      <!-- U3 确定性 DOM 核验（核心高亮） -->
      <rect x="996" y="92" width="288" height="172" rx="12" fill="rgba(59,90,161,0.34)" stroke="#8FB3FF" stroke-width="2.6"/>
      <g transform="translate(1112,114)" fill="none" stroke="#8FB3FF" stroke-width="2.4">
        <path d="M28 4 L46 11 V24 C46 34 38 41 28 44 C18 41 10 34 10 24 V11 Z" fill="rgba(143,179,255,0.18)"/>
        <path d="M20 24 L26 30 L37 18" stroke="#FFFFFF" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>
      </g>
      <text x="1140" y="196" text-anchor="middle" font-family="Noto Serif SC, serif" font-size="23" font-weight="700" fill="#FFFFFF">确定性 DOM 核验</text>
      <text x="1140" y="232" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="16" fill="#D4E2FF">查真状态 · 防瞎报完成</text>

      <line x1="1292" y1="178" x2="1326" y2="178" stroke="#8FB3FF" stroke-width="2.5" marker-end="url(#dl-b)"/>

      <!-- U4 蓝框指路 -->
      <rect x="1336" y="92" width="288" height="172" rx="12" fill="rgba(255,255,255,0.06)" stroke="rgba(237,238,242,0.24)" stroke-width="1.5"/>
      <g transform="translate(1452,114)" fill="none" stroke="#8FB3FF" stroke-width="2.2">
        <rect x="6" y="8" width="32" height="24" rx="4" stroke-dasharray="5 3"/>
        <path d="M28 24 L46 32 L38 35 L35 43 Z" fill="#8FB3FF" stroke="#FFFFFF" stroke-width="1.5"/>
      </g>
      <text x="1480" y="196" text-anchor="middle" font-family="Noto Serif SC, serif" font-size="23" font-weight="700" fill="#FFFFFF">蓝框指路 · 人亲点</text>
      <text x="1480" y="232" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="16" fill="#AEBBD4">点击后重读推进</text>

      <!-- ========== 下环 4 节点（y=362, h=172, w=288） ========== -->
      <!-- D1 候选池隔离 -->
      <rect x="316" y="362" width="288" height="172" rx="12" fill="rgba(255,255,255,0.06)" stroke="rgba(237,238,242,0.24)" stroke-width="1.5"/>
      <g transform="translate(432,384)" fill="none" stroke="#D4DDF0" stroke-width="2.2">
        <path d="M10 14 H46 L50 30 V40 H6 V30 Z"/>
        <path d="M6 30 H18 L22 35 H34 L38 30 H50"/>
        <path d="M28 4 V22 M22 16 L28 22 L34 16" stroke="#8FE6C0"/>
      </g>
      <text x="460" y="466" text-anchor="middle" font-family="Noto Serif SC, serif" font-size="23" font-weight="700" fill="#FFFFFF">匿名候选池隔离</text>
      <text x="460" y="502" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="16" fill="#AEBBD4">不直接改写线上目录</text>

      <line x1="612" y1="448" x2="646" y2="448" stroke="#8FB3FF" stroke-width="2.5" marker-end="url(#dl-b)"/>

      <!-- D2 防刷自动晋升 -->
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

      <!-- D3 不可变发布 + 缓存 -->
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

      <line x1="1292" y1="448" x2="1326" y2="448" stroke="#8FB3FF" stroke-width="2.5" marker-end="url(#dl-b)"/>

      <!-- D4 高失配熔断 -->
      <rect x="1336" y="362" width="288" height="172" rx="12" fill="rgba(255,198,117,0.08)" stroke="rgba(255,198,117,0.52)" stroke-width="1.8"/>
      <g transform="translate(1452,384)" fill="none" stroke="#FFC675" stroke-width="2.6" stroke-linecap="round">
        <path d="M14 18 C18 11 24 8 31 8 C40 8 46 15 46 24 C46 33 39 40 30 40 C22 40 16 35 14 29"/>
        <path d="M13 8 V19 H24" stroke-linejoin="round"/>
      </g>
      <text x="1480" y="466" text-anchor="middle" font-family="Noto Serif SC, serif" font-size="23" font-weight="700" fill="#FFE2B3">高失配自动熔断</text>
      <rect x="1396" y="482" width="168" height="32" rx="16" fill="rgba(255,198,117,0.16)"/>
      <text x="1480" y="504" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="15" font-weight="700" fill="#FFC675">网站改版秒级回滚</text>
    </svg>
  </div>

  <div class="foot">
    <div>WebGuide AI · ADR-002 / ADR-004 核心双闭环</div>
    <div>06 / 10</div>
  </div>
</section>

<!-- ==================== P07 · 第 5 幕：【现场演示 2 · M2】控制台三视图（大图主角） ==================== -->
<section class="slide light" data-slide-id="demo-m2">
  <div class="chrome">
    <div>第五幕 · 里程碑 M2 现场演示</div>
    <div>ACT V · 07 / 10</div>
  </div>
  <div class="wg-head-row">
    <div>
      <div class="wg-kicker" data-anim>LIVE DEMO 02 · webguide.chuzhitairan.com/console/</div>
      <h2 class="wg-h1" data-anim>看见“越用越聪明”：线上控制台三视图</h2>
    </div>
    <span class="wg-live-pill" data-anim><span class="wg-live-dot"></span>LIVE DEMO · M2</span>
  </div>

  <div class="p07-grid">
    <div class="p07-item" data-anim>
      <div class="p07-top">
        <span class="p07-lbl">01 · 经验治理</span>
        <span class="p07-meta">RBAC / 409 防覆盖</span>
      </div>
      <div class="p07-shot"><img src="${IMG.consoleGov}" alt="经验治理控制台截图"></div>
      <div class="p07-cap">站点世代审核、发布与一键回滚。</div>
    </div>

    <div class="p07-item" data-anim>
      <div class="p07-top">
        <span class="p07-lbl">02 · Agent Trace</span>
        <span class="p07-meta">脱敏端云瀑布</span>
      </div>
      <div class="p07-shot"><img src="${IMG.consoleTrace}" alt="Agent Trace 瀑布图截图"></div>
      <div class="p07-cap">不传网页正文，每毫秒耗时清晰可见。</div>
    </div>

    <div class="p07-item focus" data-anim>
      <div class="p07-top">
        <span class="p07-lbl">03 · Harness Eval</span>
        <span class="p07-meta">调用 2 次 → 0 次</span>
      </div>
      <div class="p07-shot"><img src="${IMG.consoleEval}" alt="Harness Eval 配对对比截图"></div>
      <div class="p07-cap">同条件配对：复用经验 <strong>0 次模型调用</strong>。</div>
    </div>
  </div>

  <div class="foot">
    <div>WebGuide AI · 公开演示零 DB 查询</div>
    <div>07 / 10</div>
  </div>
</section>

<!-- ==================== P08 · 第 6 幕：【现场演示 3 · 非功能验证】（深靛蓝大数字 + 双矢量柱图） ==================== -->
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

  <!-- 上半部：Guizang 标志性巨型指标数字 -->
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
      <div class="p08-kpi-lbl">经验复用单次任务模型调用次数</div>
    </div>
  </div>

  <!-- 下半部：左侧双矢量对比柱状图 + 右侧安全与口径 -->
  <div class="p08-bottom" data-anim>
    <div>
      <svg viewBox="0 0 880 310" width="100%" style="display:block;" xmlns="http://www.w3.org/2000/svg">
        <text x="0" y="22" font-family="Noto Sans SC, sans-serif" font-size="16" font-weight="600" fill="#8FB3FF">4,000 次 16 路并发读压测（100 站点 · Redis 单调世代缓存）</text>

        <!-- Chart 1: MySQL Queries -->
        <text x="190" y="64" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="17" font-weight="700" fill="#EDEEF2">MySQL 实际查询次数</text>
        <line x1="30" y1="258" x2="350" y2="258" stroke="rgba(237,238,242,0.28)" stroke-width="1.5"/>
        <!-- 4000 -->
        <rect x="74" y="106" width="84" height="152" rx="4" fill="rgba(237,238,242,0.28)"/>
        <text x="116" y="94" text-anchor="middle" font-family="Consolas, serif" font-size="22" font-weight="700" fill="#C4CFE3">4,000</text>
        <text x="116" y="286" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="15" fill="#AEBBD4">MySQL 直读</text>
        <!-- 75 -->
        <rect x="218" y="242" width="84" height="16" rx="4" fill="#8FB3FF"/>
        <text x="260" y="230" text-anchor="middle" font-family="Consolas, serif" font-size="24" font-weight="800" fill="#FFFFFF">75</text>
        <rect x="206" y="168" width="108" height="32" rx="16" fill="rgba(143,230,192,0.18)" stroke="#8FE6C0"/>
        <text x="260" y="190" text-anchor="middle" font-family="Consolas, sans-serif" font-size="16" font-weight="700" fill="#8FE6C0">↓ 98.1%</text>
        <text x="260" y="286" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="15" font-weight="700" fill="#8FB3FF">Redis + MySQL</text>

        <!-- Divider -->
        <line x1="430" y1="54" x2="430" y2="290" stroke="rgba(237,238,242,0.16)" stroke-width="1.5" stroke-dasharray="6 6"/>

        <!-- Chart 2: P95 Latency -->
        <text x="650" y="64" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="17" font-weight="700" fill="#EDEEF2">P95 读取延迟 (ms)</text>
        <line x1="490" y1="258" x2="810" y2="258" stroke="rgba(237,238,242,0.28)" stroke-width="1.5"/>
        <!-- 66.44 -->
        <rect x="534" y="110" width="84" height="148" rx="4" fill="rgba(237,238,242,0.28)"/>
        <text x="576" y="98" text-anchor="middle" font-family="Consolas, serif" font-size="22" font-weight="700" fill="#C4CFE3">66.44</text>
        <text x="576" y="286" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="15" fill="#AEBBD4">MySQL 直读</text>
        <!-- 10.76 -->
        <rect x="678" y="230" width="84" height="28" rx="4" fill="#8FB3FF"/>
        <text x="720" y="218" text-anchor="middle" font-family="Consolas, serif" font-size="24" font-weight="800" fill="#FFFFFF">10.76</text>
        <rect x="666" y="156" width="108" height="32" rx="16" fill="rgba(143,230,192,0.18)" stroke="#8FE6C0"/>
        <text x="720" y="178" text-anchor="middle" font-family="Consolas, sans-serif" font-size="16" font-weight="700" fill="#8FE6C0">↓ 83.8%</text>
        <text x="720" y="286" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="15" font-weight="700" fill="#8FB3FF">Redis + MySQL</text>
      </svg>
    </div>

    <div class="p08-sec-box">
      <div>
        <div style="font-family:var(--mono); font-size:13px; color:#8FB3FF; letter-spacing:0.12em;">SECURITY &amp; LIVE PROOF</div>
        <div style="font-family:var(--serif-zh); font-size:25px; font-weight:700; color:#FFFFFF; margin-top:6px;">未授权拦截 401 · 公开演示 0 DB</div>
        <div style="font-size:16px; color:var(--text-secondary); margin-top:6px;">线上 Edge 托管实测：引导 774 ms · 中止 568 ms · QPS 3.3×</div>
      </div>
      <div class="p08-cmd">$ node scripts/run-eval.mjs --suite benchmark</div>
      <div style="font-size:14.5px; color:#FFE2B3; line-height:1.55;">
        <strong>诚实口径：</strong>离线 Eval 使用固定模型桩剥离网络波动；流式首 Token 耗时（TTFT）留待上游流式化后实测。
      </div>
    </div>
  </div>

  <div class="foot">
    <div>WebGuide AI · 非功能需求实测与边界声明</div>
    <div>08 / 10</div>
  </div>
</section>

<!-- ==================== P09 · 第 7 幕：工程底盘与人守关卡（大数字 + 简洁对照） ==================== -->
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

  <!-- 4 个清爽大数字 -->
  <div class="p09-stats" data-anim>
    <div>
      <div class="p09-num">248</div>
      <div class="p09-lbl">Vitest 单测与库集成全绿</div>
    </div>
    <div>
      <div class="p09-num">141</div>
      <div class="p09-lbl">Chromium 真实浏览器 E2E</div>
    </div>
    <div>
      <div class="p09-num">23 / 23</div>
      <div class="p09-lbl">故事需求↔模型↔PR↔测试全通</div>
    </div>
    <div>
      <div class="p09-num">13</div>
      <div class="p09-lbl">迭代发布 + 自动部署回退</div>
    </div>
  </div>

  <!-- 3 张带极简示意图的“AI 提议 → 人类拍板”视觉卡 -->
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
          <!-- Direct top arrow -->
          <path d="M 104 44 Q 180 8 250 42" fill="none" stroke="#3B5AA1" stroke-width="2.4"/>
          <polygon points="246,35 256,44 243,47" fill="#3B5AA1"/>
          <text x="180" y="20" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="12.5" font-weight="700" fill="#2E6B4F">✓ 直连不中转</text>
          <!-- Rejected relay -->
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

  <div class="foot" style="margin-top:2.4vh;">
    <div>依据：测试报告 · 追溯矩阵-终版 · 4 篇 ADR · AI使用报告</div>
    <div>09 / 10</div>
  </div>
</section>

<!-- ==================== P10 · 结尾与致谢（深靛蓝杂志 Hero 收束） ==================== -->
<section class="slide hero dark" data-slide-id="closing">
  <div class="chrome">
    <div>WEBGUIDE AI · 总结与演进</div>
    <div>10 / 10</div>
  </div>

  <div class="frame" style="display:flex; flex-direction:column; justify-content:center; flex:1; gap:4.2vh;">
    <div class="wg-kicker" data-anim>SUMMARY &amp; NEXT</div>
    <h1 style="font-family:var(--serif-zh); font-weight:700; font-style:normal !important; font-size:4.6vw; line-height:1.18; color:#FFFFFF;" data-anim>
      让复杂网页操作<br><b style="color:var(--accent-ink-inverse); font-weight:700; font-style:normal !important;">看得见、可核验、能进化。</b>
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

function buildHtml(forPdf = false) {
  let tpl = fs.readFileSync(GZ_TPL_PATH, 'utf8');

  // 1. 设置页面标题与品牌主题
  tpl = tpl.replace(/<title>[\s\S]*?<\/title>/, '<title>WebGuide AI · 期末答辩演示文稿</title>');
  tpl = tpl.replace(
    '<html lang="zh-CN" data-family="magazine" data-medium="slide" data-theme="ink-classic">',
    forPdf
      ? '<html lang="zh-CN" class="pdf-export" data-family="magazine" data-medium="slide" data-theme="brand" data-motion="off">'
      : '<html lang="zh-CN" data-family="magazine" data-medium="slide" data-theme="brand">',
  );

  // 2. 注入官方校准品牌主题 CSS + 版式样式
  tpl = tpl.replace('</style>', `${EXTRA_CSS}\n</style>`);

  // 3. 填入 10 页幻灯片
  tpl = tpl.replace('<!-- SLIDES_HERE -->', SLIDES_HTML);

  // 4. 填入结构化演讲者备注 SPEAKER_NOTES（严格与 10 个 data-slide-id 一一对应）
  const notesRegex = /const SPEAKER_NOTES = \[[\s\S]*?\];\s*window\.__SPEAKER_NOTES__ = SPEAKER_NOTES;/;
  if (!notesRegex.test(tpl)) throw new Error('Failed to locate SPEAKER_NOTES placeholder in template.html');
  tpl = tpl.replace(
    notesRegex,
    `const SPEAKER_NOTES = ${JSON.stringify(SPEAKER_NOTES, null, 2)};\nwindow.__SPEAKER_NOTES__ = SPEAKER_NOTES;`,
  );

  // 5. 本地离线动效引擎路径对齐 source/assets/motion.min.js（并移除不必要的外部 lucide CDN）
  tpl = tpl.replace("./assets/motion.min.js", "./source/assets/motion.min.js");
  tpl = tpl.replace(/<script src="https:\/\/unpkg\.com\/lucide@latest\/dist\/umd\/lucide\.min\.js"><\/script>\s*<script>lucide\.createIcons\(\);<\/script>/, '');

  return tpl;
}

async function main() {
  // 1. 生成正式单文件互动网页 PPT（WebGuideAI-期末答辩.html）
  const htmlPath = path.join(OUT_DIR, 'WebGuideAI-期末答辩.html');
  fs.writeFileSync(htmlPath, buildHtml(false), 'utf8');
  console.log(`Generated interactive HTML deck -> ${htmlPath}`);

  // 2. 生成静态多页导出专用 HTML 到 tmp/ 用于 Chromium 矢量直出 PDF 与逐页视觉检查
  const pdfSrcPath = path.join(TMP_SLIDES_DIR, 'deck-print.html');
  fs.writeFileSync(pdfSrcPath, buildHtml(true), 'utf8');

  const browser = await chromium.launch({ channel: 'chromium' });
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });

  // 3. 逐页截取 1920×1080 无损 PNG（用于逐页视觉审查、PPTX 同步包和全页预览）
  await page.goto(`file:///${pdfSrcPath.replace(/\\/g, '/')}`, { waitUntil: 'load' });
  await page.waitForTimeout(300);

  const slidePngs = [];
  const slideLocators = page.locator('section.slide');
  const count = await slideLocators.count();
  if (count !== 10) throw new Error(`Expected 10 slides, found ${count}`);

  for (let i = 0; i < count; i++) {
    const pngPath = path.join(TMP_SLIDES_DIR, `slide-${String(i + 1).padStart(2, '0')}.png`);
    await slideLocators.nth(i).screenshot({ path: pngPath, type: 'png' });
    slidePngs.push(pngPath);
    console.log(`Captured slide ${i + 1}/10 -> ${pngPath}`);
  }

  // 4. 直出 16:9 高清矢量 PDF（WebGuideAI-期末答辩.pdf）
  const pdfPath = path.join(OUT_DIR, 'WebGuideAI-期末答辩.pdf');
  await page.pdf({
    path: pdfPath,
    width: '1920px',
    height: '1080px',
    printBackground: true,
    margin: { top: 0, right: 0, bottom: 0, left: 0 },
  });
  console.log(`Generated 16:9 vector PDF -> ${pdfPath}`);

  // 5. 拼装 2×5 全页预览图（全页预览.png）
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
      <div class="title">WebGuide AI 期末答辩演示文稿 · 全页预览（Guizang Style A · 温润瓷白靛蓝）<span>10 页 · 16:9 · v0.1.0</span></div>
      <div class="grid">${thumbs}</div>
    </body></html>`,
    { waitUntil: 'load' },
  );
  const previewPath = path.join(OUT_DIR, '全页预览.png');
  await previewPage.screenshot({ path: previewPath, type: 'png', fullPage: true });
  console.log(`Generated contact sheet -> ${previewPath}`);

  await browser.close();

  // 6. 同步输出 16:9 兼容 PowerPoint 包（内嵌 1920×1080 高清帧 + 完整讲者备注，保持单一当前版不分裂）
  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_WIDE';
  pptx.author = 'WebGuide AI Team';
  pptx.title = 'WebGuide AI 期末答辩';
  pptx.subject = '软件工程课程设计期末答辩演示文稿（Guizang Style A 同步版）';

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
