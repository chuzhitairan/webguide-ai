/**
 * WebGuide AI 期末答辩原生结构化 PowerPoint 构建脚本（10 页 · 16:9 · LAYOUT_WIDE）
 *
 * 构建规范：
 *   - 遵循 Anthropic 官方 PPTX Skill（structured deck）：Theme + Slide Master Layouts + Sections + Native Shapes/Text/Charts + applyTheme()
 *   - 视觉配色与产品设计系统完全同源（packages/shared/theme.css & website/styles.css）：
 *     冰白纸面 #F8FAFF / 纯白卡片 #FFFFFF / 深海蓝墨 #152139 / 品牌蓝 #1949DA / 淡蓝衬底 #EDF2FF
 *   - 所有文字、卡片、流程图节点、连线箭头与 P08 压测柱状图均为 100% 原生可编辑 PowerPoint 对象（零模糊 AI 整页栅格图）
 *   - 每页内置完整中文讲者备注（slide.addNotes）
 *
 * 运行前置：
 *   1. 如更新了矢量图标/插画，先执行：node docs/course/final-defense/source/render-assets.mjs
 *   2. 再执行本脚本生成 PPTX：node docs/course/final-defense/source/build.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.resolve(__dirname, '..');
const ASSETS_DIR = path.join(__dirname, 'assets');
const KIT_DIR = path.join(ASSETS_DIR, 'kit');

const SCRATCH_ROOT =
  'C:/Users/chuzh/.gemini/antigravity/brain/ad3f6ab7-6f62-46a8-9027-7df1926f0023/scratch';

// 优先从本机已装 pptxgenjs（NODE_PATH 或 scratch/pptx-tools）加载，不污染项目根 package.json
const requirePptx = createRequire(path.join(SCRATCH_ROOT, 'pptx-tools', 'package.json'));
const PptxGenJS = requirePptx('pptxgenjs');

// 加载官方 Anthropic PPTX Skill 的 apply_theme.js（写入真实 XML Theme 配色并校验六位 hex / 图表属性）
const requireApplyTheme = createRequire(
  path.join(SCRATCH_ROOT, 'anthropic-pptx', 'scripts', 'apply_theme.js'),
);
const { applyTheme } = requireApplyTheme(
  path.join(SCRATCH_ROOT, 'anthropic-pptx', 'scripts', 'apply_theme.js'),
);

// WebGuide AI 官方产品主题（同源 packages/shared/theme.css & website/styles.css）
export const THEME = {
  name: 'WebGuide AI Brand',
  headFontFace: 'Microsoft YaHei',
  bodyFontFace: 'Microsoft YaHei',
  colors: {
    dk1: '152139', // --wg-ink 深海蓝墨
    lt1: 'F8FAFF', // --wg-paper 冰白纸面
    dk2: '4D5C73', // --wg-muted 蓝灰正文
    lt2: 'FFFFFF', // --wg-surface 纯白卡片
    accent1: '1949DA', // --wg-blue 品牌主蓝
    accent2: '153AAB', // --wg-blue-deep 深品牌蓝
    accent3: 'EDF2FF', // --wg-blue-pale 淡蓝底色
    accent4: '14674E', // --wg-success 语义核验绿
    accent5: '8B561E', // --wg-attention 语义警示琥珀
    accent6: 'DCE4F1', // --wg-line 柔和边框线
    hlink: '1949DA',
    folHlink: '153AAB',
  },
};

// 补充扩展色板（用于阴影、网格线、图表配色、深色封面卡片与浅语义底色）
const HEX = {
  ink: '152139',
  muted: '4D5C73',
  paper: 'F8FAFF',
  white: 'FFFFFF',
  line: 'DCE4F1',
  lineStrong: 'BBC9E0',
  blue: '1949DA',
  blueDeep: '153AAB',
  bluePale: 'EDF2FF',
  blueSoft: 'DFE8FF',
  focus: '376BFF',
  markBack: 'A9C4FF',
  markFront: 'EDF4FF',
  success: '14674E',
  successBg: 'EDF8F2',
  successLine: 'CDE6D9',
  attention: '8B561E',
  attentionBg: 'FFF5E6',
  attentionLine: 'EAD6B8',
  danger: '923E48',
  dangerBg: 'FFF0F2',
  darkCard: '1E2E4D',
  darkCardHi: '1A3160',
  darkLine: '32476E',
  darkMuted: 'B8C7E0',
  shadow: '263D64',
  barMuted: '9FB0CA',
};

const FONT = 'Microsoft YaHei';
const MONO = 'Consolas';

const kit = (f) => path.join(KIT_DIR, f);
const shot = (f) => path.join(ASSETS_DIR, f);

// pptxgenjs 会就地修改传入对象，每次都必须构造全新 shadow 对象
const cardShadow = () => ({
  type: 'outer',
  color: HEX.shadow,
  blur: 10,
  offset: 3,
  angle: 90,
  opacity: 0.08,
});

const hiShadow = () => ({
  type: 'outer',
  color: HEX.blue,
  blur: 14,
  offset: 4,
  angle: 90,
  opacity: 0.14,
});

const darkShadow = () => ({
  type: 'outer',
  color: '081020',
  blur: 18,
  offset: 6,
  angle: 90,
  opacity: 0.42,
});

/** 逐页讲者备注（同步写入 PPTX 演讲者备注栏，供答辩投影时在笔记本端看提示） */
export const SPEAKER_NOTES = [
  `【P01 · 封面｜建议 15 秒】
各位老师、同学好！我是 WebGuide AI 小组的组长。今天我代表五人团队，用 12 分钟向大家展示我们已经上线运行的产品——WebGuide AI，一款面向复杂网页软件的实时操作引导与端云协同平台。`,

  `【P02 · 第 1 幕：开场定位｜建议 45 秒】
大家平时用阿里云/腾讯云控制台、Figma、或者陌生企业后台时，最头疼的是功能藏在五六层菜单里找不到。现在 AI 很强，大家自然会问两个问题：直接问大模型不就行了？或者直接让 AI 全自动操作不就行了？
我们把三种方式摆在一起看：
第一，纯文字问大模型，像“电话问路”，它看不见你眼前实时变化的网页，按钮改版或同名就容易指错，点完也不知道成没成。
第二，全自动代操作 Agent，像“自动驾驶”，低风险跑腿非常强；但在生产控制台改配置、删数据、提审批这些需要人兜底的高权限场景，或者需要自己边做边学会的专业软件里，大家往往不想交出方向盘。
第三，WebGuide AI 定位做网页上的“车载抬头显示 HUD”：直接用蓝框指路，由人亲手点击把关，再由程序亲眼核对网页真实状态。即便未来全自动越来越强，我们沉淀的 DOM 核验裁判层和经验记忆层，依然是可靠 Agent 绕不开的底层基建。`,

  `【P03 · 第 2 幕：端云全栈架构｜建议 45 秒】
这不是一个停留在本地的课程 Demo，而是已经跑在腾讯云上的完整端云协同产品 v0.1.0。
左边是桌面 Chrome/Edge MV3 扩展，负责轻量读网页、画蓝框、核对终点和本机经验学习，支持 17 家模型默认自带 Key 直连；中间部署在腾讯云 Docker 隔离内网里，由 Caddy 网关、Fastify API、独立后台 Worker、MySQL 8.4 和 Redis 7.4 组成，同时支持邀请制 GitHub 登录托管模式；右边是我们已经对外开放的线上 Web 控制台 /console/，可以直观查看经验治理、脱敏追踪和评测对比。`,

  `【P04 · 第 3 幕：现场实操 1 · M1｜建议 2 分 30 秒】
百闻不如一见，下面我直接切到真实浏览器，现场跑一遍里程碑 M1——首次实时引导与防幻觉。
【现场切浏览器操作】
1. 打开真实网页（如 GitHub 仓库或练习页），点开 WebGuide AI 浮窗；
2. 用自然语言输入目标（例如“帮我打开新建 Issue 的页面”），大家看蓝框立刻精准框住目标入口，全程绝不替我乱点；
3. 我亲自点击进入下一步，扩展重新观察新页面继续指路，直到真正到达目标表单页才自动收尾；
4. 再演示一下收起悬浮球，以及中途点停止或换页——蓝框瞬间撤下，迟到的旧回复不会残留到新页面。`,

  `【P05 · 第 4 幕（上）：防幻觉单次引导原理｜建议 45 秒】
刚才现场演示看着很顺，背后其实要解决大模型最容易犯的“幻觉”毛病。
看左边这个经典例子：在设计软件里，用户选中一张叫 Pricing Card 的卡片要找“导出入口”，但页面顶部和右侧属性栏里有两个一模一样的 Export settings 按钮。如果直接把网页扔给大模型，它经常顺手指向顶部的整页导出按钮，或者看到标题就瞎说“已完成”。
我们的做法是：扩展先只抓 ≤40 个高价值可见控件，缺线索再按需局部补看；最关键的是右边这四类确定性 DOM 核验——找入口要核对所属对象，到界面要查详情正文，改设置要验真实选中态，网页外下载请用户亲眼确认。不听模型嘴上说完成，程序必须亲眼查到真证据。`,

  `【P06 · 第 4 幕（下）：核心双闭环｜建议 45 秒】
如果每次重复操作都要重新问大模型，既慢又花钱。所以我们在上环“防幻觉引导”下面，接了一条下环“端云经验自进化”：
用户核验成功的操作会自动脱敏沉淀，但绝不直接改写线上目录，而是先进入候选池隔离（这就是我们的 ADR-004）。常规无害经验凑齐 3 个独立来源防刷票后可以自动晋升，但凡涉及删除、支付、权限变更的高危动作，强制拦截转人工审核；发布后生成不可变快照并进入 Redis 缓存，让数据库负载骤降 98%，重复任务下次直接 0 模型调用秒指引；万一目标网站改版、近 7 天失配率升高，后台 Worker 自动熔断或一键回滚。`,

  `【P07 · 第 5 幕：现场实操 2 · M2｜建议 2 分 25 秒】
下面我切到已经部署在线上的公网控制台 webguide.chuzhitairan.com/console/，现场演示里程碑 M2——经验复用与云端治理。
【现场切浏览器操作】
1. 展示「经验治理」目录：查看站点世代、可用经验及 30 天命中/失配统计（说明并发发布用乐观锁 409 防覆盖、回滚自动剔除已停用条目）；
2. 切到「Agent Trace」：展示脱敏后的端云阶段瀑布图，一眼看清页面观察、缓存命中、模型判断与 DOM 核验各自花了几毫秒；
3. 切到「Harness Eval」：现场切换“关闭经验”对比“复用经验”，大家可以看到同一导出任务完成率都是 100%，但模型调用直接从 2 次降到 0 次。`,

  `【P08 · 第 6 幕：现场实操 3 · 非功能验证｜建议 2 分 25 秒】
下面进入非功能需求的现场真工具验证，我准备了两项当场可核验的实测和一组压测对比：
【现场切终端实操】
1. 先跑一轮独立 DOM 真值评测命令（约 15 秒）：终端现场弹出 Chromium，大家看它自动测完正例以及“双同名按钮 / 过时经验”两条反例，直接输出完成 8/8、误收尾 0 次（3 轮完整基准是 24/24 完成、6/6 反例 0 误报）；
2. 再敲一条 curl 请求线上控制台管理接口：当场返回 HTTP 401 Unauthorized，证明未授权访问被严格拦截，而刚才公开演示页全程 0 次数据库查询；
3. 看左边柱状图：在 4,000 次 16 路并发读压测下，加了 Redis 世代缓存后，100 站点 MySQL 查询从 4,000 次降到 75 次（降 98.1%），P95 延迟从 66.44 ms 降到 10.76 ms。我们也如实交代边界：离线评测用固定模型桩剥离网络波动，真实流式首 Token 耗时（TTFT）目前尚未采集，已在文档与控制台如实标明。`,

  `【P09 · 第 7 幕：工程底盘与人机协作｜建议 35 秒】
最后快速看一下我们的软件工程底盘：
第一，自动化质量门禁全绿——248 项 Vitest 单测与数据库集成测试、141 项真实 Chromium 端到端回归，合并主线自动按路径部署腾讯云；
第二，23 条用户故事全部打通“需求 → 模型 → 代码/PR → 测试”五环追溯，4 篇 ADR 完整记录关键取舍；
第三，在 AI 使用上坚持“人守关卡”，比如我们亲手否决了 AI 最初提议的统一代调方案改成默认自带 Key 直连，并拍板清理掉 AI 残留的 SQLite 和旧 v1 兼容层、补齐防刷自动治理，所有过程都在《AI 使用报告》和 PR 中留痕。`,

  `【P10 · 总结与致谢｜建议 15 秒】
总结一下：WebGuide AI v0.1.0 已经真实上线运行、商店双语包就绪，封存前我们会正式发布 v1.0.0。后续会继续补齐多角色真机 OAuth 抽查和真实流式首 Token 耗时观测。
我的 12 分钟演示到此结束，感谢各位老师和同学，接下来欢迎大家向我和我们团队提问！`,
];

/** 辅助：添加胶囊标签 */
function addPill(slide, pptx, { x, y, w, h, text, fill, color, border, fontSize = 11, bold = true, name }) {
  slide.addShape(pptx.ShapeType.roundRect, {
    x,
    y,
    w,
    h,
    rectRadius: 0.5,
    fill: { color: fill },
    line: border ? { color: border, width: 1 } : { type: 'none' },
    objectName: name ? `${name}_bg` : 'pill_bg',
  });
  slide.addText(text, {
    x,
    y,
    w,
    h,
    fontFace: FONT,
    fontSize,
    bold,
    color,
    align: 'center',
    valign: 'middle',
    margin: 0,
    isTextBox: true,
    objectName: name ? `${name}_txt` : 'pill_txt',
  });
}

/** 辅助：添加圆角卡片 */
function addCard(
  slide,
  pptx,
  { x, y, w, h, fill = HEX.white, border = HEX.line, borderWidth = 1, radius = 0.08, shadow = cardShadow(), name = 'card' },
) {
  slide.addShape(pptx.ShapeType.roundRect, {
    x,
    y,
    w,
    h,
    rectRadius: radius,
    fill: { color: fill },
    line: border ? { color: border, width: borderWidth } : { type: 'none' },
    shadow,
    objectName: name,
  });
}

/** 辅助：添加单向/双向直线箭头 */
function addLine(slide, pptx, { x, y, w, h, color = HEX.blue, width = 1.8, dashType, beginArrow, endArrow, name = 'connector' }) {
  const lineOpt = { color, width };
  if (dashType) lineOpt.dashType = dashType;
  if (beginArrow) lineOpt.beginArrowType = beginArrow;
  if (endArrow) lineOpt.endArrowType = endArrow;
  slide.addShape(pptx.ShapeType.line, {
    x,
    y,
    w,
    h,
    line: lineOpt,
    objectName: name,
  });
}

/** 辅助：填充标准浅色内容页顶栏 + 右上状态胶囊 */
function fillLightHeader(slide, pptx, { eyebrow, title, subtitle, pill }) {
  slide.addText(eyebrow, { placeholder: 'eyebrow' });
  slide.addText(title, { placeholder: 'title' });
  slide.addText(subtitle, { placeholder: 'subtitle' });
  if (pill) {
    addPill(slide, pptx, {
      x: pill.x ?? 10.48,
      y: 0.56,
      w: pill.w ?? 2.2,
      h: 0.38,
      text: pill.text,
      fill: pill.fill,
      color: pill.color,
      border: pill.border,
      fontSize: 11.5,
      name: 'header_pill',
    });
  }
}

async function build() {
  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_WIDE'; // 13.333" × 7.5"
  pptx.author = 'WebGuide AI Team';
  pptx.company = 'WebGuide AI';
  pptx.title = 'WebGuide AI 期末答辩';
  pptx.subject = '软件工程课程设计期末答辩演示文稿';
  pptx.theme = {
    headFontFace: THEME.headFontFace,
    bodyFontFace: THEME.bodyFontFace,
  };

  const C = pptx.SchemeColor;

  // ==================== 1. 定义两套 Slide Master 版式 ====================
  pptx.defineSlideMaster({
    title: 'WG_DARK_BOOKEND',
    background: { path: kit('dark-bookend-bg.png') },
    objects: [
      {
        line: {
          x: 0.65,
          y: 6.94,
          w: 12.03,
          h: 0,
          line: { color: HEX.darkLine, width: 0.75 },
        },
      },
      {
        image: {
          path: kit('brand-mark.png'),
          x: 0.65,
          y: 7.05,
          w: 0.22,
          h: 0.22,
        },
      },
      {
        text: {
          text: 'WebGuide AI · 软件工程课程设计期末答辩',
          options: {
            x: 0.94,
            y: 7.04,
            w: 8.4,
            h: 0.24,
            fontFace: FONT,
            fontSize: 10,
            color: HEX.darkMuted,
            margin: 0,
            valign: 'middle',
          },
        },
      },
    ],
    slideNumber: {
      x: 11.78,
      y: 7.04,
      w: 0.9,
      h: 0.24,
      fontFace: FONT,
      fontSize: 10,
      color: HEX.markBack,
      align: 'right',
    },
  });

  pptx.defineSlideMaster({
    title: 'WG_LIGHT_CONTENT',
    background: { color: C.background1 },
    objects: [
      {
        placeholder: {
          options: {
            name: 'eyebrow',
            type: 'body',
            x: 0.65,
            y: 0.30,
            w: 9.2,
            h: 0.24,
            fontFace: FONT,
            fontSize: 11,
            bold: true,
            color: C.accent1,
            charSpacing: 1.2,
            margin: 0,
            valign: 'middle',
          },
          text: 'SECTION EYEBROW',
        },
      },
      {
        placeholder: {
          options: {
            name: 'title',
            type: 'title',
            x: 0.65,
            y: 0.54,
            w: 9.75,
            h: 0.48,
            fontFace: FONT,
            fontSize: 24,
            bold: true,
            color: C.text1,
            align: 'left',
            margin: 0,
            valign: 'middle',
          },
          text: 'Slide Title',
        },
      },
      {
        placeholder: {
          options: {
            name: 'subtitle',
            type: 'body',
            x: 0.65,
            y: 1.05,
            w: 11.6,
            h: 0.28,
            fontFace: FONT,
            fontSize: 12.5,
            color: C.text2,
            margin: 0,
            valign: 'middle',
          },
          text: 'Slide Subtitle',
        },
      },
      {
        line: {
          x: 0.65,
          y: 6.95,
          w: 12.03,
          h: 0,
          line: { color: HEX.line, width: 0.75 },
        },
      },
      {
        image: {
          path: kit('brand-mark.png'),
          x: 0.65,
          y: 7.05,
          w: 0.22,
          h: 0.22,
        },
      },
      {
        text: {
          text: 'WebGuide AI · 软件工程课程设计期末答辩',
          options: {
            x: 0.94,
            y: 7.04,
            w: 8.6,
            h: 0.24,
            fontFace: FONT,
            fontSize: 10,
            color: C.text2,
            margin: 0,
            valign: 'middle',
          },
        },
      },
    ],
    slideNumber: {
      x: 11.78,
      y: 7.04,
      w: 0.9,
      h: 0.24,
      fontFace: FONT,
      fontSize: 10,
      color: C.text2,
      align: 'right',
    },
  });

  // ==================== P01 · 封面 ====================
  pptx.addSection({ title: '01 封面与定位' });
  {
    const s = pptx.addSlide({ masterName: 'WG_DARK_BOOKEND', sectionTitle: '01 封面与定位' });

    addPill(s, pptx, {
      x: 0.65,
      y: 0.48,
      w: 4.55,
      h: 0.36,
      text: '软件工程课程设计 · 期末答辩（v0.1.0 已上线腾讯云）',
      fill: HEX.darkCard,
      color: HEX.markBack,
      border: HEX.focus,
      fontSize: 11,
      name: 'cover_tag',
    });

    s.addText('2026–2027 学年 · 五人小组', {
      x: 9.6,
      y: 0.50,
      w: 3.08,
      h: 0.32,
      fontFace: FONT,
      fontSize: 12,
      bold: true,
      color: HEX.darkMuted,
      align: 'right',
      valign: 'middle',
      margin: 0,
      isTextBox: true,
      objectName: 'cover_meta',
    });

    // 品牌徽标 + 主标
    s.addImage({
      path: kit('brand-mark.png'),
      x: 0.65,
      y: 1.48,
      w: 0.64,
      h: 0.64,
      objectName: 'cover_brand_mark',
    });
    s.addText(
      [
        { text: 'WebGuide ', options: { color: HEX.white, bold: true } },
        { text: 'AI', options: { color: HEX.markBack, bold: true } },
      ],
      {
        x: 1.42,
        y: 1.38,
        w: 4.8,
        h: 0.82,
        fontFace: FONT,
        fontSize: 44,
        valign: 'middle',
        margin: 0,
        isTextBox: true,
        objectName: 'cover_title',
      },
    );

    s.addText('复杂网页上的实时操作引导\n与端云协同平台', {
      x: 0.65,
      y: 2.38,
      w: 5.45,
      h: 0.96,
      fontFace: FONT,
      fontSize: 23,
      bold: true,
      color: HEX.markFront,
      lineSpacing: 32,
      margin: 0,
      isTextBox: true,
      objectName: 'cover_subtitle',
    });

    s.addText(
      [
        { text: '自然语言说出目标，蓝框实时指路；\n', options: { color: HEX.darkMuted } },
        { text: '人类亲手点击把关', options: { color: HEX.white, bold: true } },
        { text: '，程序直读真实 DOM 核验终点，\n让已验证路线持续沉淀、安全进化。', options: { color: HEX.darkMuted } },
      ],
      {
        x: 0.65,
        y: 3.52,
        w: 5.45,
        h: 1.08,
        fontFace: FONT,
        fontSize: 13.5,
        lineSpacing: 22,
        margin: 0,
        isTextBox: true,
        objectName: 'cover_desc',
      },
    );

    // 3 枚产品特征胶囊
    addPill(s, pptx, {
      x: 0.65,
      y: 4.88,
      w: 2.18,
      h: 0.36,
      text: 'Chrome / Edge MV3 扩展',
      fill: HEX.darkCard,
      color: HEX.markFront,
      border: HEX.darkLine,
      fontSize: 10.5,
      name: 'cover_chip1',
    });
    addPill(s, pptx, {
      x: 2.95,
      y: 4.88,
      w: 2.15,
      h: 0.36,
      text: 'MySQL + Redis 自动治理',
      fill: HEX.darkCard,
      color: HEX.markFront,
      border: HEX.darkLine,
      fontSize: 10.5,
      name: 'cover_chip2',
    });
    addPill(s, pptx, {
      x: 0.65,
      y: 5.36,
      w: 2.65,
      h: 0.36,
      text: 'webguide.chuzhitairan.com',
      fill: HEX.blue,
      color: HEX.white,
      border: HEX.focus,
      fontSize: 10.5,
      name: 'cover_chip3',
    });

    s.addText('主讲：@chuzhitairan ｜ 成员：@2454301 · @3377937120 · @6lose3 · @chaojizhu7', {
      x: 0.65,
      y: 6.26,
      w: 12.0,
      h: 0.30,
      fontFace: FONT,
      fontSize: 11,
      color: HEX.markBack,
      margin: 0,
      isTextBox: true,
      objectName: 'cover_team',
    });

    // 右侧真实公网官网浏览器窗口卡片（site-hero.png 2560×1480 比例 1.7297）
    addCard(s, pptx, {
      x: 6.38,
      y: 1.38,
      w: 6.30,
      h: 4.46,
      fill: HEX.darkCard,
      border: HEX.focus,
      borderWidth: 1.25,
      radius: 0.06,
      shadow: darkShadow(),
      name: 'cover_browser_frame',
    });
    // 顶部三色圆点 + URL
    [
      { cx: 6.58, fill: HEX.focus },
      { cx: 6.74, fill: HEX.markBack },
      { cx: 6.90, fill: HEX.darkLine },
    ].forEach((d, idx) => {
      s.addShape(pptx.ShapeType.ellipse, {
        x: d.cx,
        y: 1.56,
        w: 0.10,
        h: 0.10,
        fill: { color: d.fill },
        line: { type: 'none' },
        objectName: `cover_dot_${idx}`,
      });
    });
    s.addText('https://webguide.chuzhitairan.com/', {
      x: 7.12,
      y: 1.50,
      w: 4.4,
      h: 0.22,
      fontFace: MONO,
      fontSize: 10,
      color: HEX.darkMuted,
      margin: 0,
      valign: 'middle',
      isTextBox: true,
      objectName: 'cover_url',
    });
    // 真实官网截图（保持原始 1.7297 比例：w=6.04, h=3.49）
    s.addImage({
      path: shot('site-hero.png'),
      x: 6.51,
      y: 1.84,
      w: 6.04,
      h: 3.49,
      objectName: 'cover_site_hero',
    });
    s.addText('公网线上实景 · 扩展、官网与控制台统一蓝白视觉体系', {
      x: 6.51,
      y: 5.44,
      w: 6.04,
      h: 0.26,
      fontFace: FONT,
      fontSize: 10.5,
      color: HEX.markBack,
      align: 'center',
      valign: 'middle',
      margin: 0,
      isTextBox: true,
      objectName: 'cover_caption',
    });

    s.addNotes(SPEAKER_NOTES[0]);
  }

  // ==================== P02 · 第 1 幕：三种 AI 协助方式对比（100% 原生重建，致敬原图构图） ====================
  {
    const s = pptx.addSlide({ masterName: 'WG_LIGHT_CONTENT', sectionTitle: '01 封面与定位' });
    fillLightHeader(s, pptx, {
      eyebrow: '01 · 项目定位与场景切入',
      title: '复杂网页操作：三种 AI 协助方式对比',
      subtitle: '回应核心追问：大模型与全自动 Agent 越来越强，为什么高信任复杂网页仍需要“网页 HUD”？',
      pill: { text: '网页安全副驾驶', fill: HEX.blue, color: HEX.white, w: 1.95, x: 10.73 },
    });

    const cols = [
      {
        x: 0.65,
        title: '纯文字问大模型',
        tag: '像电话问路',
        headIcon: kit('p02-head-chat.png'),
        illus: kit('p02-illus-chat.png'),
        highlight: false,
        bullets: ['看不见眼前实时变化的界面', '按钮改版或同名时极易指错', '点完不知操作是否真正生效'],
      },
      {
        x: 4.76,
        title: '全自动代操作 Agent',
        tag: '像自动驾驶',
        headIcon: kit('p02-head-agent.png'),
        illus: kit('p02-illus-agent.png'),
        highlight: false,
        bullets: ['低风险跑腿任务非常高效', '高权限与删改仍需人兜底把关', '重度截屏且难以顺手学会软件'],
      },
      {
        x: 8.87,
        title: 'WebGuide AI',
        tag: '像车载抬头显示 HUD',
        headIcon: kit('p02-head-hud.png'),
        illus: kit('p02-illus-hud.png'),
        highlight: true,
        bullets: ['蓝框直指目标，方向盘留给人', '亲眼核对网页真实状态', '沉淀经验，复用 0 次模型调用'],
      },
    ];

    cols.forEach((col, idx) => {
      const cw = 3.81;
      const cy = 1.66;
      const ch = 4.24;

      addCard(s, pptx, {
        x: col.x,
        y: cy,
        w: cw,
        h: ch,
        fill: HEX.white,
        border: col.highlight ? HEX.blue : HEX.line,
        borderWidth: col.highlight ? 2 : 1,
        radius: 0.06,
        shadow: col.highlight ? hiShadow() : cardShadow(),
        name: `p02_card_${idx + 1}`,
      });

      if (col.highlight) {
        addPill(s, pptx, {
          x: col.x + 1.80,
          y: cy - 0.18,
          w: 1.86,
          h: 0.34,
          text: '本项目定位 · 网页 HUD',
          fill: HEX.blue,
          color: HEX.white,
          fontSize: 10.5,
          name: 'p02_hud_badge',
        });
      }

      // 顶部图标 + 标题
      s.addImage({
        path: col.headIcon,
        x: col.x + 0.32,
        y: cy + 0.24,
        w: 0.44,
        h: 0.44,
        objectName: `p02_headicon_${idx + 1}`,
      });
      s.addText(col.title, {
        x: col.x + 0.86,
        y: cy + 0.25,
        w: cw - 1.08,
        h: 0.42,
        fontFace: FONT,
        fontSize: 17.5,
        bold: true,
        color: col.highlight ? HEX.blue : HEX.ink,
        valign: 'middle',
        margin: 0,
        isTextBox: true,
        objectName: `p02_cardtitle_${idx + 1}`,
      });

      // 类比胶囊
      addPill(s, pptx, {
        x: col.x + 0.86,
        y: cy + 0.76,
        w: col.highlight ? 1.96 : 1.38,
        h: 0.32,
        text: col.tag,
        fill: col.highlight ? HEX.bluePale : 'EDF2FA',
        color: col.highlight ? HEX.blueDeep : HEX.muted,
        fontSize: 11.5,
        name: `p02_tag_${idx + 1}`,
      });

      // 中部精细矢量插画（原始比例 340:196 = 1.7347 -> w=3.22, h=1.86）
      s.addImage({
        path: col.illus,
        x: col.x + 0.30,
        y: cy + 1.18,
        w: 3.22,
        h: 1.86,
        objectName: `p02_illus_${idx + 1}`,
      });

      // 底部 3 条清晰要点（原生可编辑文本）
      if (col.highlight) {
        const runs = [];
        col.bullets.forEach((line, bIdx) => {
          runs.push({ text: '✓  ', options: { color: HEX.success, bold: true } });
          runs.push({
            text: line,
            options: {
              color: HEX.ink,
              bold: true,
              breakLine: bIdx < col.bullets.length - 1,
            },
          });
        });
        s.addText(runs, {
          x: col.x + 0.36,
          y: cy + 3.12,
          w: cw - 0.62,
          h: 1.0,
          fontFace: FONT,
          fontSize: 13,
          paraSpaceAfter: 7,
          margin: 0,
          valign: 'top',
          isTextBox: true,
          objectName: `p02_bullets_${idx + 1}`,
        });
      } else {
        const items = col.bullets.map((line, bIdx) => ({
          text: line,
          options: {
            bullet: true,
            color: HEX.muted,
            breakLine: bIdx < col.bullets.length - 1,
          },
        }));
        s.addText(items, {
          x: col.x + 0.38,
          y: cy + 3.12,
          w: cw - 0.64,
          h: 1.0,
          fontFace: FONT,
          fontSize: 13,
          paraSpaceAfter: 7,
          margin: 0,
          valign: 'top',
          isTextBox: true,
          objectName: `p02_bullets_${idx + 1}`,
        });
      }
    });

    // 底部深海蓝核心结论条
    addCard(s, pptx, {
      x: 0.65,
      y: 6.10,
      w: 12.03,
      h: 0.68,
      fill: HEX.ink,
      border: null,
      radius: 0.14,
      shadow: cardShadow(),
      name: 'p02_takeaway_bg',
    });
    s.addText(
      [
        { text: '核心定位：', options: { color: HEX.markBack, bold: true } },
        {
          text: '即使全自动操作日益强大，高信任场景依然需要 HUD 副驾驶；底层沉淀的 ',
          options: { color: HEX.white },
        },
        { text: 'DOM 核验裁判层 + 共享经验记忆层', options: { color: HEX.markBack, bold: true } },
        { text: ' 是未来可靠 Agent 的共同基建。', options: { color: HEX.white } },
      ],
      {
        x: 0.92,
        y: 6.10,
        w: 11.48,
        h: 0.68,
        fontFace: FONT,
        fontSize: 13,
        valign: 'middle',
        margin: 0,
        isTextBox: true,
        objectName: 'p02_takeaway_txt',
      },
    );

    s.addNotes(SPEAKER_NOTES[1]);
  }

  // ==================== P03 · 第 2 幕：端云全栈架构（100% 原生矢量架构图） ====================
  pptx.addSection({ title: '02 架构与实操 M1' });
  {
    const s = pptx.addSlide({ masterName: 'WG_LIGHT_CONTENT', sectionTitle: '02 架构与实操 M1' });
    fillLightHeader(s, pptx, {
      eyebrow: '02 · 端云全栈架构与线上实态',
      title: '已上线运行的完整产品：从浏览器扩展到云端治理',
      subtitle: '默认自带 Key 直连保护隐私，可选邀请制托管降低门槛，全栈服务运行于腾讯云 Docker 隔离内网',
      pill: { text: 'v0.1.0 · 已上线腾讯云', fill: HEX.ink, color: HEX.markBack, w: 2.25, x: 10.43 },
    });

    // 顶部 BYOK 直连虚线桥（x=2.25 向上 -> 横跨 -> 向下指向右侧 17 家模型卡片 x=11.12）
    addLine(s, pptx, { x: 2.25, y: 1.66, w: 0, h: 0.36, color: HEX.blue, width: 1.6, dashType: 'dash', name: 'byok_l' });
    addLine(s, pptx, { x: 2.25, y: 1.66, w: 8.87, h: 0, color: HEX.blue, width: 1.6, dashType: 'dash', name: 'byok_top' });
    addLine(s, pptx, {
      x: 11.12,
      y: 1.66,
      w: 0,
      h: 0.36,
      color: HEX.blue,
      width: 1.6,
      dashType: 'dash',
      endArrow: 'triangle',
      name: 'byok_r',
    });
    addPill(s, pptx, {
      x: 4.92,
      y: 1.50,
      w: 3.50,
      h: 0.32,
      text: '默认模式：个人 API Key 浏览器直连',
      fill: HEX.bluePale,
      color: HEX.blueDeep,
      border: HEX.blue,
      fontSize: 11,
      name: 'byok_pill',
    });

    // 三大区域（y=2.04, h=3.86）
    const ay = 2.04;
    const ah = 3.86;

    // 左区：浏览器端 MV3 扩展 (x=0.65, w=3.20)
    addCard(s, pptx, {
      x: 0.65,
      y: ay,
      w: 3.20,
      h: ah,
      fill: HEX.white,
      border: HEX.blue,
      borderWidth: 1.75,
      radius: 0.06,
      name: 'arch_ext',
    });
    addPill(s, pptx, {
      x: 0.82,
      y: ay + 0.16,
      w: 2.86,
      h: 0.36,
      text: '浏览器端 · Chrome / Edge 扩展',
      fill: HEX.blue,
      color: HEX.white,
      fontSize: 11.5,
      name: 'arch_ext_hdr',
    });
    [
      {
        title: '网页内嵌浮窗 / 悬浮球',
        desc: '无密钥内部登记防伪造 · 独立小窗兜底',
        fill: HEX.paper,
        border: HEX.line,
        tc: HEX.ink,
      },
      {
        title: '轻量观察与蓝框高亮',
        desc: '首读 ≤40 节点 · 四类确定性 DOM 核验',
        fill: HEX.paper,
        border: HEX.line,
        tc: HEX.ink,
      },
      {
        title: '本机经验学习与召回',
        desc: '已学路线复核命中 · 0 次模型调用',
        fill: HEX.bluePale,
        border: HEX.blue,
        tc: HEX.blueDeep,
      },
    ].forEach((b, i) => {
      const by = ay + 0.66 + i * 1.02;
      addCard(s, pptx, {
        x: 0.82,
        y: by,
        w: 2.86,
        h: 0.90,
        fill: b.fill,
        border: b.border,
        borderWidth: i === 2 ? 1.25 : 0.75,
        radius: 0.08,
        shadow: null,
        name: `arch_ext_b${i}`,
      });
      s.addText(b.title, {
        x: 0.96,
        y: by + 0.12,
        w: 2.58,
        h: 0.30,
        fontFace: FONT,
        fontSize: 13,
        bold: true,
        color: b.tc,
        margin: 0,
        isTextBox: true,
      });
      s.addText(b.desc, {
        x: 0.96,
        y: by + 0.44,
        w: 2.58,
        h: 0.36,
        fontFace: FONT,
        fontSize: 10.5,
        color: HEX.muted,
        margin: 0,
        isTextBox: true,
      });
    });

    // 连接箭头 1（x=3.92 -> 4.42）
    addLine(s, pptx, {
      x: 3.92,
      y: 3.82,
      w: 0.50,
      h: 0,
      color: HEX.ink,
      width: 1.8,
      beginArrow: 'triangle',
      endArrow: 'triangle',
      name: 'arch_arr1',
    });
    s.addText('HTTPS\n目录/托管', {
      x: 3.80,
      y: 3.94,
      w: 0.74,
      h: 0.44,
      fontFace: FONT,
      fontSize: 9.2,
      bold: true,
      color: HEX.ink,
      align: 'center',
      margin: 0,
      isTextBox: true,
    });

    // 中区：腾讯云上海 Docker 隔离编排 (x=4.50, w=4.44)
    addCard(s, pptx, {
      x: 4.50,
      y: ay,
      w: 4.44,
      h: ah,
      fill: HEX.white,
      border: HEX.ink,
      borderWidth: 1.75,
      radius: 0.06,
      name: 'arch_cloud',
    });
    addPill(s, pptx, {
      x: 4.68,
      y: ay + 0.16,
      w: 4.08,
      h: 0.36,
      text: '云端服务 · 腾讯云上海 Docker 隔离编排',
      fill: HEX.ink,
      color: HEX.markBack,
      fontSize: 12,
      name: 'arch_cloud_hdr',
    });

    // Caddy 行
    addCard(s, pptx, {
      x: 4.68,
      y: ay + 0.66,
      w: 4.08,
      h: 0.54,
      fill: HEX.paper,
      border: HEX.lineStrong,
      borderWidth: 0.75,
      radius: 0.10,
      shadow: null,
      name: 'arch_caddy',
    });
    s.addText('Caddy HTTPS 反向代理网关', {
      x: 4.82,
      y: ay + 0.66,
      w: 2.30,
      h: 0.54,
      fontFace: FONT,
      fontSize: 12.5,
      bold: true,
      color: HEX.ink,
      valign: 'middle',
      margin: 0,
      isTextBox: true,
    });
    addPill(s, pptx, {
      x: 7.12,
      y: ay + 0.78,
      w: 1.52,
      h: 0.30,
      text: '官网 · 控制台 · CSP',
      fill: HEX.bluePale,
      color: HEX.blueDeep,
      fontSize: 9.5,
      name: 'arch_caddy_pill',
    });

    // API + Worker 两列
    [
      { x: 4.68, title: 'Fastify API 服务', desc: '经验治理 · 角色鉴权\n邀请制 SSE 托管网关' },
      { x: 6.78, title: '独立后台 Worker', desc: '异步汇总命中与失配\n高失配自动熔断与清理' },
    ].forEach((svc, i) => {
      addCard(s, pptx, {
        x: svc.x,
        y: ay + 1.34,
        w: 1.98,
        h: 1.12,
        fill: HEX.paper,
        border: HEX.line,
        borderWidth: 1,
        radius: 0.08,
        shadow: null,
        name: `arch_svc_${i}`,
      });
      s.addText(svc.title, {
        x: svc.x + 0.14,
        y: ay + 1.48,
        w: 1.72,
        h: 0.30,
        fontFace: FONT,
        fontSize: 13,
        bold: true,
        color: HEX.ink,
        margin: 0,
        isTextBox: true,
      });
      s.addText(svc.desc, {
        x: svc.x + 0.14,
        y: ay + 1.82,
        w: 1.72,
        h: 0.52,
        fontFace: FONT,
        fontSize: 10.5,
        color: HEX.muted,
        lineSpacing: 16,
        margin: 0,
        isTextBox: true,
      });
    });

    // MySQL + Redis 隔离内网数据层
    addCard(s, pptx, {
      x: 4.68,
      y: ay + 2.60,
      w: 4.08,
      h: 1.08,
      fill: HEX.bluePale,
      border: HEX.markBack,
      borderWidth: 1.25,
      radius: 0.08,
      shadow: null,
      name: 'arch_data',
    });
    addLine(s, pptx, {
      x: 6.72,
      y: ay + 2.74,
      w: 0,
      h: 0.80,
      color: HEX.markBack,
      width: 1,
      name: 'arch_data_div',
    });
    s.addText('MySQL 8.4（仅内网）', {
      x: 4.82,
      y: ay + 2.74,
      w: 1.82,
      h: 0.30,
      fontFace: FONT,
      fontSize: 12.5,
      bold: true,
      color: HEX.ink,
      margin: 0,
      isTextBox: true,
    });
    s.addText('候选池与不可变发布\n账本、追踪与 Eval', {
      x: 4.82,
      y: ay + 3.06,
      w: 1.82,
      h: 0.50,
      fontFace: FONT,
      fontSize: 10.2,
      color: HEX.muted,
      lineSpacing: 15,
      margin: 0,
      isTextBox: true,
    });
    s.addText('Redis 7.4（仅内网）', {
      x: 6.86,
      y: ay + 2.74,
      w: 1.82,
      h: 0.30,
      fontFace: FONT,
      fontSize: 12.5,
      bold: true,
      color: HEX.ink,
      margin: 0,
      isTextBox: true,
    });
    s.addText('单调世代缓存\n防刷限流与异步队列', {
      x: 6.86,
      y: ay + 3.06,
      w: 1.82,
      h: 0.50,
      fontFace: FONT,
      fontSize: 10.2,
      color: HEX.muted,
      lineSpacing: 15,
      margin: 0,
      isTextBox: true,
    });

    // 连接箭头 2（x=9.02 -> 9.52）
    addLine(s, pptx, {
      x: 9.02,
      y: 2.94,
      w: 0.50,
      h: 0,
      color: HEX.blue,
      width: 1.8,
      endArrow: 'triangle',
      name: 'arch_arr2a',
    });
    s.addText('邀请制\nSSE', {
      x: 8.92,
      y: 3.04,
      w: 0.70,
      h: 0.38,
      fontFace: FONT,
      fontSize: 9.2,
      bold: true,
      color: HEX.blue,
      align: 'center',
      margin: 0,
      isTextBox: true,
    });
    addLine(s, pptx, {
      x: 9.02,
      y: 4.92,
      w: 0.50,
      h: 0,
      color: HEX.ink,
      width: 1.8,
      beginArrow: 'triangle',
      endArrow: 'triangle',
      name: 'arch_arr2b',
    });
    s.addText('RBAC\n快照', {
      x: 8.92,
      y: 5.02,
      w: 0.70,
      h: 0.38,
      fontFace: FONT,
      fontSize: 9.2,
      bold: true,
      color: HEX.ink,
      align: 'center',
      margin: 0,
      isTextBox: true,
    });

    // 右区：17 家模型 + 线上控制台 (x=9.60, w=3.08)
    addCard(s, pptx, {
      x: 9.60,
      y: ay,
      w: 3.08,
      h: 1.82,
      fill: HEX.bluePale,
      border: HEX.blue,
      borderWidth: 1.5,
      radius: 0.08,
      name: 'arch_llms',
    });
    s.addText('EXTERNAL LLMS', {
      x: 9.80,
      y: ay + 0.18,
      w: 2.68,
      h: 0.22,
      fontFace: FONT,
      fontSize: 9.5,
      bold: true,
      color: HEX.blue,
      charSpacing: 1,
      margin: 0,
      isTextBox: true,
    });
    s.addText('17 家模型服务预设', {
      x: 9.80,
      y: ay + 0.44,
      w: 2.68,
      h: 0.34,
      fontFace: FONT,
      fontSize: 16,
      bold: true,
      color: HEX.ink,
      margin: 0,
      isTextBox: true,
    });
    s.addText('开箱默认 DeepSeek，兼容 OpenAI / Claude / Gemini / 通义等；密钥仅存当前会话内存', {
      x: 9.80,
      y: ay + 0.84,
      w: 2.68,
      h: 0.82,
      fontFace: FONT,
      fontSize: 11,
      color: HEX.muted,
      lineSpacing: 17,
      margin: 0,
      isTextBox: true,
    });

    addCard(s, pptx, {
      x: 9.60,
      y: ay + 2.02,
      w: 3.08,
      h: 1.84,
      fill: HEX.ink,
      border: null,
      radius: 0.08,
      name: 'arch_console',
    });
    s.addText('WEB CONSOLE · PUBLIC DEMO', {
      x: 9.80,
      y: ay + 2.20,
      w: 2.68,
      h: 0.22,
      fontFace: FONT,
      fontSize: 9.5,
      bold: true,
      color: HEX.markBack,
      charSpacing: 0.8,
      margin: 0,
      isTextBox: true,
    });
    s.addText('线上控制台 /console/', {
      x: 9.80,
      y: ay + 2.46,
      w: 2.68,
      h: 0.34,
      fontFace: FONT,
      fontSize: 16,
      bold: true,
      color: HEX.white,
      margin: 0,
      isTextBox: true,
    });
    s.addText('经验审核与回滚 · 脱敏 Trace 瀑布图 · Harness Eval 配对对比（公开只读零 DB 查询）', {
      x: 9.80,
      y: ay + 2.86,
      w: 2.68,
      h: 0.84,
      fontFace: FONT,
      fontSize: 11,
      color: HEX.darkMuted,
      lineSpacing: 17,
      margin: 0,
      isTextBox: true,
    });

    // 底部版本演进条 (y=6.10, h=0.68)
    addCard(s, pptx, {
      x: 0.65,
      y: 6.10,
      w: 12.03,
      h: 0.68,
      fill: HEX.white,
      border: HEX.line,
      borderWidth: 1,
      radius: 0.14,
      name: 'arch_timeline',
    });
    const milestones = [
      { x: 0.80, tw: 1.50, txtW: 2.26, tag: 'M1 · v0.0.1–v0.0.11', txt: '实时引导 · 四类核验 · 无密钥浮窗', dark: false },
      { x: 4.82, tw: 1.14, txtW: 2.66, tag: 'M2 · v0.0.12', txt: 'MySQL/Redis 治理 · 托管与控制台', dark: false },
      { x: 8.86, tw: 1.16, txtW: 2.46, tag: '当前 · v0.1.0', txt: '防刷自动治理 · 腾讯云上线 · 商店包', dark: true },
    ];
    milestones.forEach((m, idx) => {
      if (idx > 0) {
        addLine(s, pptx, { x: m.x - 0.14, y: 6.24, w: 0, h: 0.40, color: HEX.line, width: 1 });
      }
      addPill(s, pptx, {
        x: m.x,
        y: 6.27,
        w: m.tw,
        h: 0.34,
        text: m.tag,
        fill: m.dark ? HEX.ink : HEX.bluePale,
        color: m.dark ? HEX.markBack : HEX.blueDeep,
        fontSize: 9.5,
        name: `arch_ms_${idx}`,
      });
      s.addText(m.txt, {
        x: m.x + m.tw + 0.10,
        y: 6.24,
        w: m.txtW,
        h: 0.40,
        fontFace: FONT,
        fontSize: 10.2,
        bold: true,
        color: HEX.ink,
        valign: 'middle',
        margin: 0,
        isTextBox: true,
      });
    });

    s.addNotes(SPEAKER_NOTES[2]);
  }

  // ==================== P04 · 第 3 幕：【现场演示 1 · M1】 ====================
  {
    const s = pptx.addSlide({ masterName: 'WG_LIGHT_CONTENT', sectionTitle: '02 架构与实操 M1' });
    fillLightHeader(s, pptx, {
      eyebrow: '03 · 里程碑 M1 现场演示',
      title: '眼见为实：真实网页上的首次实时引导',
      subtitle: '现在切到浏览器现场启动 v0.1.0 扩展，验证“指得准、不代点、停得住”',
      pill: { text: '● LIVE DEMO · M1', fill: HEX.success, color: HEX.white, w: 2.05, x: 10.63 },
    });

    // 左侧高清真实产品高亮卡片（demo-card.png 1540×1100 比例 1.4000）
    addCard(s, pptx, {
      x: 0.65,
      y: 1.56,
      w: 6.86,
      h: 5.20,
      fill: HEX.bluePale,
      border: HEX.blue,
      borderWidth: 1.75,
      radius: 0.05,
      shadow: hiShadow(),
      name: 'p04_demo_frame',
    });
    // 保持原始 1.4000 比例：w=6.24, h=4.46
    s.addImage({
      path: shot('demo-card.png'),
      x: 0.96,
      y: 1.72,
      w: 6.24,
      h: 4.46,
      objectName: 'p04_demo_img',
    });
    addPill(s, pptx, {
      x: 1.18,
      y: 6.26,
      w: 5.80,
      h: 0.36,
      text: '真实网页高亮示意（Figma 场景）· 即将切换浏览器现场实操',
      fill: HEX.ink,
      color: HEX.white,
      fontSize: 11,
      name: 'p04_demo_cap',
    });

    // 右侧 3 张看点卡片（遵循 Skill：零左侧彩条，使用圆形序号徽章 + 留白）
    const points = [
      {
        num: '01',
        tag: '看点 01 · 自然语言起步',
        title: '一句话说出目标，蓝框直指入口',
        desc: '不依赖预录固定脚本，按当前真实网页结构实时定位，屏外目标自动滚入视野。',
        dark: false,
      },
      {
        num: '02',
        tag: '看点 02 · 人亲点 × 到达才收尾',
        title: '点击后重读页面，绝不提前报完成',
        desc: '扩展物理上绝不代点；点击推进后实时重查 DOM，确认到达目标状态才收尾。',
        dark: false,
      },
      {
        num: '03',
        tag: '看点 03 · 随时可控零残留',
        title: '一键收起悬浮球 · 停止即撤蓝框',
        desc: '中途点停止或切换页面，代次令牌立即作废迟到旧响应，绝不在新页面乱画框。',
        dark: true,
      },
    ];

    points.forEach((p, idx) => {
      const py = 1.56 + idx * 1.80;
      const ph = 1.60;
      addCard(s, pptx, {
        x: 7.82,
        y: py,
        w: 4.86,
        h: ph,
        fill: p.dark ? HEX.ink : HEX.white,
        border: p.dark ? null : HEX.line,
        borderWidth: 1,
        radius: 0.08,
        name: `p04_pt_${idx}`,
      });
      // 圆角编号徽章
      s.addShape(pptx.ShapeType.roundRect, {
        x: 8.06,
        y: py + 0.24,
        w: 0.44,
        h: 0.44,
        rectRadius: 0.24,
        fill: { color: p.dark ? HEX.blue : HEX.bluePale },
        line: { type: 'none' },
        objectName: `p04_num_bg_${idx}`,
      });
      s.addText(p.num, {
        x: 8.06,
        y: py + 0.24,
        w: 0.44,
        h: 0.44,
        fontFace: FONT,
        fontSize: 13,
        bold: true,
        color: p.dark ? HEX.white : HEX.blue,
        align: 'center',
        valign: 'middle',
        margin: 0,
        isTextBox: true,
      });
      s.addText(p.tag, {
        x: 8.64,
        y: py + 0.20,
        w: 3.84,
        h: 0.24,
        fontFace: FONT,
        fontSize: 10.5,
        bold: true,
        color: p.dark ? HEX.markBack : HEX.blue,
        margin: 0,
        isTextBox: true,
      });
      s.addText(p.title, {
        x: 8.64,
        y: py + 0.46,
        w: 3.84,
        h: 0.34,
        fontFace: FONT,
        fontSize: 16,
        bold: true,
        color: p.dark ? HEX.white : HEX.ink,
        margin: 0,
        isTextBox: true,
      });
      s.addText(p.desc, {
        x: 8.06,
        y: py + 0.88,
        w: 4.38,
        h: 0.58,
        fontFace: FONT,
        fontSize: 12,
        color: p.dark ? HEX.darkMuted : HEX.muted,
        lineSpacing: 18,
        margin: 0,
        isTextBox: true,
      });
    });

    s.addNotes(SPEAKER_NOTES[3]);
  }

  // ==================== P05 · 第 4 幕（上）：防幻觉原理（100% 原生矢量图解） ====================
  pptx.addSection({ title: '03 技术护城河与双闭环' });
  {
    const s = pptx.addSlide({ masterName: 'WG_LIGHT_CONTENT', sectionTitle: '03 技术护城河与双闭环' });
    fillLightHeader(s, pptx, {
      eyebrow: '04 · 技术护城河（上）· 防幻觉机制',
      title: '怎么指得准、不让大模型嘴上瞎报“已完成”？',
      subtitle: '先抓关键控件，再由程序按四类确定性规则亲眼查网页真状态——模型只能提建议，扩展做裁判',
      pill: { text: '确定性 DOM 核验', fill: HEX.ink, color: HEX.markBack, w: 1.98, x: 10.70 },
    });

    // 左侧：同名按钮消歧原生图解卡片 (x=0.65, y=1.56, w=6.26, h=5.20)
    addCard(s, pptx, {
      x: 0.65,
      y: 1.56,
      w: 6.26,
      h: 5.20,
      fill: HEX.white,
      border: HEX.line,
      borderWidth: 1,
      radius: 0.06,
      name: 'p05_left_card',
    });
    addPill(s, pptx, {
      x: 0.90,
      y: 1.76,
      w: 1.62,
      h: 0.30,
      text: '真实高频翻车场景',
      fill: HEX.attentionBg,
      color: HEX.attention,
      border: HEX.attentionLine,
      fontSize: 10.5,
      name: 'p05_warn_pill',
    });
    s.addText('页面里有两个一模一样的「Export settings」', {
      x: 0.90,
      y: 2.12,
      w: 5.76,
      h: 0.36,
      fontFace: FONT,
      fontSize: 17,
      bold: true,
      color: HEX.ink,
      margin: 0,
      isTextBox: true,
    });
    s.addText(
      [
        { text: '用户目标：', options: { color: HEX.muted } },
        { text: '“帮我找到 Pricing Card 这张卡片的导出入口”', options: { color: HEX.ink, bold: true } },
      ],
      {
        x: 0.90,
        y: 2.48,
        w: 5.76,
        h: 0.28,
        fontFace: FONT,
        fontSize: 12,
        margin: 0,
        isTextBox: true,
      },
    );

    // 原生绘制设计软件画布界面 (x=0.90, y=2.86, w=5.76, h=3.10)
    addCard(s, pptx, {
      x: 0.90,
      y: 2.86,
      w: 5.76,
      h: 3.10,
      fill: HEX.paper,
      border: HEX.lineStrong,
      borderWidth: 1.25,
      radius: 0.05,
      shadow: null,
      name: 'p05_mock_win',
    });
    // 深色顶栏
    s.addShape(pptx.ShapeType.rect, {
      x: 0.91,
      y: 2.87,
      w: 5.74,
      h: 0.48,
      fill: { color: HEX.ink },
      line: { type: 'none' },
      objectName: 'p05_mock_bar',
    });
    s.addText('设计画布 · 顶部工具栏', {
      x: 1.06,
      y: 2.87,
      w: 1.90,
      h: 0.48,
      fontFace: FONT,
      fontSize: 10.5,
      bold: true,
      color: HEX.darkMuted,
      valign: 'middle',
      margin: 0,
      isTextBox: true,
    });
    // 红色虚线干扰按钮
    s.addShape(pptx.ShapeType.roundRect, {
      x: 2.98,
      y: 2.95,
      w: 1.48,
      h: 0.32,
      rectRadius: 0.16,
      fill: { color: '3B1F27' },
      line: { color: 'F87171', width: 1.5, dashType: 'dash' },
      objectName: 'p05_distractor_btn',
    });
    s.addText('Export settings', {
      x: 2.98,
      y: 2.95,
      w: 1.48,
      h: 0.32,
      fontFace: FONT,
      fontSize: 10,
      bold: true,
      color: 'FCA5A5',
      align: 'center',
      valign: 'middle',
      margin: 0,
      isTextBox: true,
    });
    addPill(s, pptx, {
      x: 4.56,
      y: 2.96,
      w: 1.98,
      h: 0.30,
      text: '✕ 干扰项：导出整张画稿',
      fill: HEX.danger,
      color: HEX.white,
      fontSize: 9.5,
      name: 'p05_distractor_tag',
    });

    // 左侧画布区 (x=1.06, y=3.48, w=3.14, h=2.34)
    addCard(s, pptx, {
      x: 1.06,
      y: 3.48,
      w: 3.14,
      h: 2.34,
      fill: HEX.white,
      border: HEX.line,
      borderWidth: 1,
      radius: 0.05,
      shadow: null,
      name: 'p05_canvas',
    });
    // 未选中卡片 Draft Cover
    addCard(s, pptx, {
      x: 1.24,
      y: 3.84,
      w: 1.12,
      h: 1.64,
      fill: HEX.paper,
      border: HEX.lineStrong,
      borderWidth: 0.75,
      radius: 0.08,
      shadow: null,
      name: 'p05_draft_card',
    });
    s.addText('Draft Cover', {
      x: 1.24,
      y: 3.96,
      w: 1.12,
      h: 0.28,
      fontFace: FONT,
      fontSize: 9.5,
      bold: true,
      color: HEX.muted,
      align: 'center',
      margin: 0,
      isTextBox: true,
    });
    // 已选中卡片 Pricing Card
    addPill(s, pptx, {
      x: 2.52,
      y: 3.58,
      w: 1.38,
      h: 0.24,
      text: '已选中 · Pricing Card',
      fill: HEX.blue,
      color: HEX.white,
      fontSize: 8.5,
      name: 'p05_sel_badge',
    });
    addCard(s, pptx, {
      x: 2.52,
      y: 3.82,
      w: 1.50,
      h: 1.76,
      fill: HEX.bluePale,
      border: HEX.blue,
      borderWidth: 2,
      radius: 0.08,
      shadow: null,
      name: 'p05_pricing_card',
    });
    s.addText('Pricing Card', {
      x: 2.52,
      y: 3.98,
      w: 1.50,
      h: 0.30,
      fontFace: FONT,
      fontSize: 12,
      bold: true,
      color: HEX.ink,
      align: 'center',
      margin: 0,
      isTextBox: true,
    });
    s.addShape(pptx.ShapeType.roundRect, {
      x: 2.72,
      y: 4.36,
      w: 1.10,
      h: 0.12,
      rectRadius: 0.5,
      fill: { color: HEX.markBack },
      line: { type: 'none' },
    });
    s.addShape(pptx.ShapeType.roundRect, {
      x: 2.72,
      y: 4.58,
      w: 0.86,
      h: 0.12,
      rectRadius: 0.5,
      fill: { color: HEX.line },
      line: { type: 'none' },
    });
    addPill(s, pptx, {
      x: 2.72,
      y: 4.98,
      w: 1.10,
      h: 0.36,
      text: '¥99 / 月',
      fill: HEX.blue,
      color: HEX.white,
      fontSize: 10.5,
      name: 'p05_price_btn',
    });

    // 右侧属性栏 Inspector (x=4.34, y=3.48, w=2.18, h=2.34)
    addCard(s, pptx, {
      x: 4.34,
      y: 3.48,
      w: 2.18,
      h: 2.34,
      fill: HEX.white,
      border: HEX.blue,
      borderWidth: 1.25,
      radius: 0.05,
      shadow: null,
      name: 'p05_inspector',
    });
    s.addShape(pptx.ShapeType.rect, {
      x: 4.35,
      y: 3.49,
      w: 2.16,
      h: 0.36,
      fill: { color: HEX.bluePale },
      line: { type: 'none' },
    });
    s.addText('属性栏：Pricing Card', {
      x: 4.44,
      y: 3.49,
      w: 1.98,
      h: 0.36,
      fontFace: FONT,
      fontSize: 10.5,
      bold: true,
      color: HEX.blueDeep,
      valign: 'middle',
      margin: 0,
      isTextBox: true,
    });
    s.addShape(pptx.ShapeType.roundRect, {
      x: 4.48,
      y: 4.00,
      w: 1.90,
      h: 0.22,
      rectRadius: 0.2,
      fill: { color: 'F1F5FC' },
      line: { type: 'none' },
    });
    s.addShape(pptx.ShapeType.roundRect, {
      x: 4.48,
      y: 4.32,
      w: 1.46,
      h: 0.22,
      rectRadius: 0.2,
      fill: { color: 'F1F5FC' },
      line: { type: 'none' },
    });
    // 正确高亮蓝框 + 目标按钮
    s.addShape(pptx.ShapeType.roundRect, {
      x: 4.46,
      y: 4.72,
      w: 1.94,
      h: 0.54,
      rectRadius: 0.16,
      fill: { color: HEX.bluePale },
      line: { color: HEX.blue, width: 2.2 },
      objectName: 'p05_hud_ring',
    });
    addPill(s, pptx, {
      x: 4.54,
      y: 4.80,
      w: 1.78,
      h: 0.38,
      text: '✓ Export settings',
      fill: HEX.blue,
      color: HEX.white,
      fontSize: 10.5,
      name: 'p05_target_btn',
    });
    s.addText('先验标题归属，再自动滚入高亮', {
      x: 4.40,
      y: 5.42,
      w: 2.06,
      h: 0.28,
      fontFace: FONT,
      fontSize: 9.5,
      bold: true,
      color: HEX.blueDeep,
      align: 'center',
      valign: 'middle',
      margin: 0,
      isTextBox: true,
    });

    // 底部结论胶囊
    addCard(s, pptx, {
      x: 0.90,
      y: 6.10,
      w: 5.76,
      h: 0.50,
      fill: HEX.bluePale,
      border: HEX.markBack,
      borderWidth: 0.75,
      radius: 0.14,
      shadow: null,
      name: 'p05_left_result',
    });
    s.addText(
      [
        { text: '结果：只亮卡片入口，绝不误选整页按钮；同栏重名主动拦截，', options: { color: HEX.ink } },
        { text: '0 误报完成', options: { color: HEX.blue, bold: true } },
      ],
      {
        x: 1.04,
        y: 6.10,
        w: 5.50,
        h: 0.50,
        fontFace: FONT,
        fontSize: 11,
        bold: true,
        valign: 'middle',
        margin: 0,
        isTextBox: true,
      },
    );

    // 右侧：裁判原则 + 四类核验规则卡片 (x=7.18, w=5.50)
    addCard(s, pptx, {
      x: 7.18,
      y: 1.56,
      w: 5.50,
      h: 1.04,
      fill: HEX.ink,
      border: null,
      radius: 0.08,
      name: 'p05_principle',
    });
    s.addText('核心原则 · 裁判与选手分离', {
      x: 7.42,
      y: 1.70,
      w: 5.02,
      h: 0.24,
      fontFace: FONT,
      fontSize: 10.5,
      bold: true,
      color: HEX.markBack,
      margin: 0,
      isTextBox: true,
    });
    s.addText('大模型负责“思考下一步”，\n扩展程序负责“按确定性规则判定完成”', {
      x: 7.42,
      y: 1.98,
      w: 5.02,
      h: 0.54,
      fontFace: FONT,
      fontSize: 14.5,
      bold: true,
      color: HEX.white,
      lineSpacing: 20,
      margin: 0,
      isTextBox: true,
    });

    const rules = [
      {
        n: '1',
        title: '找入口核验（防指错同名按钮）',
        desc: '唯一命中目标对象所属区域的可点击控件，绝不只亮区域标题',
        dark: false,
      },
      {
        n: '2',
        title: '到界面核验（防列表标题冒充详情页）',
        desc: '同时校验详情页标识与同区正文证据，仅见链接则继续指路',
        dark: false,
      },
      {
        n: '3',
        title: '设置生效核验（防只展开菜单就收尾）',
        desc: '实查单选框选中态、主题切换或正文实测字号变化后才收尾',
        dark: false,
      },
      {
        n: '4',
        title: '网页外结果确认（如文件已下载到电脑）',
        desc: '浏览器不可见的外部结果绝不瞎猜，列出核对项请用户确认',
        dark: true,
      },
    ];

    rules.forEach((r, idx) => {
      const ry = 2.74 + idx * 1.02;
      addCard(s, pptx, {
        x: 7.18,
        y: ry,
        w: 5.50,
        h: 0.90,
        fill: HEX.white,
        border: HEX.line,
        borderWidth: 1,
        radius: 0.10,
        name: `p05_rule_${idx + 1}`,
      });
      s.addShape(pptx.ShapeType.roundRect, {
        x: 7.38,
        y: ry + 0.21,
        w: 0.48,
        h: 0.48,
        rectRadius: 0.24,
        fill: { color: r.dark ? HEX.ink : HEX.bluePale },
        line: { type: 'none' },
      });
      s.addText(r.n, {
        x: 7.38,
        y: ry + 0.21,
        w: 0.48,
        h: 0.48,
        fontFace: FONT,
        fontSize: 15,
        bold: true,
        color: r.dark ? HEX.markBack : HEX.blue,
        align: 'center',
        valign: 'middle',
        margin: 0,
        isTextBox: true,
      });
      s.addText(r.title, {
        x: 8.00,
        y: ry + 0.16,
        w: 4.54,
        h: 0.28,
        fontFace: FONT,
        fontSize: 13.5,
        bold: true,
        color: HEX.ink,
        margin: 0,
        isTextBox: true,
      });
      s.addText(r.desc, {
        x: 8.00,
        y: ry + 0.48,
        w: 4.54,
        h: 0.30,
        fontFace: FONT,
        fontSize: 10.8,
        color: HEX.muted,
        margin: 0,
        isTextBox: true,
      });
    });

    s.addNotes(SPEAKER_NOTES[4]);
  }

  // ==================== P06 · 第 4 幕（下）：核心双闭环（100% 原生重建，致敬原图构图） ====================
  {
    const s = pptx.addSlide({ masterName: 'WG_LIGHT_CONTENT', sectionTitle: '03 技术护城河与双闭环' });
    fillLightHeader(s, pptx, {
      eyebrow: '04 · 技术护城河（下）· 安全自进化闭环',
      title: '核心双闭环：防幻觉引导 × 端云安全自进化',
      subtitle: '上环确保每次单步引导真实可靠；下环通过候选池隔离与防刷晋升，让验证路线反哺下一次 0 调用指引',
      pill: { text: 'ADR-002 / ADR-004', fill: HEX.bluePale, color: HEX.blueDeep, border: HEX.blue, w: 1.98, x: 10.70 },
    });

    // 坐标基准：4 列节点卡片
    const colX = [2.82, 5.38, 7.94, 10.50];
    const cardW = 2.18;
    const cardH = 1.66;
    const row1Y = 2.26;
    const row2Y = 4.58;

    // 1. 外侧回流闭环轨道（先画在底层，确保整洁不遮挡文字）
    // 起点：下环第 3 卡（不可变发布 + 缓存）底边中点 x=9.03, y=6.24 -> 向下到 y=6.56 -> 向左到 x=0.68 -> 向上到 y=1.84 -> 向右到上环第 2 卡顶边中点 x=6.47 -> 向下落入 y=2.26
    addLine(s, pptx, { x: 9.03, y: 6.24, w: 0, h: 0.32, color: HEX.blue, width: 2.0, name: 'loop_ret_1' });
    addLine(s, pptx, { x: 0.68, y: 6.56, w: 8.35, h: 0, color: HEX.blue, width: 2.0, name: 'loop_ret_2' });
    addLine(s, pptx, { x: 0.68, y: 1.84, w: 0, h: 4.72, color: HEX.blue, width: 2.0, name: 'loop_ret_3' });
    addLine(s, pptx, { x: 0.68, y: 1.84, w: 5.79, h: 0, color: HEX.blue, width: 2.0, name: 'loop_ret_4' });
    addLine(s, pptx, {
      x: 6.47,
      y: 1.84,
      w: 0,
      h: 0.42,
      color: HEX.blue,
      width: 2.0,
      endArrow: 'triangle',
      name: 'loop_ret_5',
    });
    // 回流线标签胶囊
    addPill(s, pptx, {
      x: 4.66,
      y: 6.40,
      w: 1.96,
      h: 0.32,
      text: '经验自进化回流',
      fill: HEX.paper,
      color: HEX.blueDeep,
      border: HEX.markBack,
      fontSize: 10.5,
      name: 'loop_ret_pill',
    });

    // 2. 中间下行沉淀桥：上环第 4 卡底边中点 x=11.59, y=3.92 -> y=4.24 -> x=3.91 -> 落入下环第 1 卡顶边 y=4.58
    addLine(s, pptx, { x: 11.59, y: 3.92, w: 0, h: 0.32, color: HEX.success, width: 2.0, name: 'loop_mid_1' });
    addLine(s, pptx, { x: 3.91, y: 4.24, w: 7.68, h: 0, color: HEX.success, width: 2.0, name: 'loop_mid_2' });
    addLine(s, pptx, {
      x: 3.91,
      y: 4.24,
      w: 0,
      h: 0.34,
      color: HEX.success,
      width: 2.0,
      endArrow: 'triangle',
      name: 'loop_mid_3',
    });
    addPill(s, pptx, {
      x: 6.52,
      y: 4.08,
      w: 2.42,
      h: 0.32,
      text: '✓ 已核验操作自动沉淀',
      fill: HEX.successBg,
      color: HEX.success,
      border: HEX.successLine,
      fontSize: 10.5,
      name: 'loop_mid_pill',
    });

    // 3. 左右行首胶囊标识
    addPill(s, pptx, {
      x: 0.88,
      y: row1Y + 0.62,
      w: 1.76,
      h: 0.42,
      text: '上环 · 单次引导防幻觉',
      fill: HEX.ink,
      color: HEX.markBack,
      fontSize: 11,
      name: 'loop_row1_pill',
    });
    addPill(s, pptx, {
      x: 0.88,
      y: row2Y + 0.62,
      w: 1.76,
      h: 0.42,
      text: '下环 · 端云经验自进化',
      fill: HEX.blue,
      color: HEX.white,
      fontSize: 11,
      name: 'loop_row2_pill',
    });

    // 4. 绘制上环 4 卡 + 3 箭头
    const upperNodes = [
      {
        icon: kit('loop-1-observe.png'),
        title: '轻量看网页',
        sub: '首读 ≤40 关键控件',
        fill: HEX.white,
        border: HEX.line,
        bw: 1,
      },
      {
        icon: kit('loop-2-plan.png'),
        title: '经验优先 / 模型辅助',
        pill: { text: '命中则 0 次调用', fill: HEX.successBg, color: HEX.success },
        fill: HEX.white,
        border: HEX.line,
        bw: 1,
      },
      {
        icon: kit('loop-3-verify.png'),
        title: '确定性 DOM 核验',
        sub: '亲眼查真状态，防瞎报完成',
        fill: HEX.bluePale,
        border: HEX.blue,
        bw: 2,
        titleColor: HEX.blueDeep,
      },
      {
        icon: kit('loop-4-hud.png'),
        title: '蓝框指路 · 人亲手点',
        sub: '点击后重读页面推进',
        fill: HEX.white,
        border: HEX.line,
        bw: 1,
      },
    ];

    upperNodes.forEach((n, i) => {
      const x = colX[i];
      addCard(s, pptx, {
        x,
        y: row1Y,
        w: cardW,
        h: cardH,
        fill: n.fill,
        border: n.border,
        borderWidth: n.bw,
        radius: 0.08,
        shadow: n.bw > 1 ? hiShadow() : cardShadow(),
        name: `loop_u_${i + 1}`,
      });
      s.addImage({
        path: n.icon,
        x: x + (cardW - 0.56) / 2,
        y: row1Y + 0.16,
        w: 0.56,
        h: 0.56,
        objectName: `loop_u_ico_${i + 1}`,
      });
      s.addText(n.title, {
        x: x + 0.10,
        y: row1Y + 0.78,
        w: cardW - 0.20,
        h: 0.34,
        fontFace: FONT,
        fontSize: 13.5,
        bold: true,
        color: n.titleColor ?? HEX.ink,
        align: 'center',
        valign: 'middle',
        margin: 0,
        isTextBox: true,
      });
      if (n.pill) {
        addPill(s, pptx, {
          x: x + 0.30,
          y: row1Y + 1.18,
          w: cardW - 0.60,
          h: 0.30,
          text: n.pill.text,
          fill: n.pill.fill,
          color: n.pill.color,
          fontSize: 10.5,
          name: `loop_u_pill_${i + 1}`,
        });
      } else {
        s.addText(n.sub, {
          x: x + 0.12,
          y: row1Y + 1.16,
          w: cardW - 0.24,
          h: 0.34,
          fontFace: FONT,
          fontSize: 10.5,
          color: n.titleColor ? HEX.blueDeep : HEX.muted,
          align: 'center',
          valign: 'middle',
          margin: 0,
          isTextBox: true,
        });
      }
      if (i < 3) {
        addLine(s, pptx, {
          x: x + cardW + 0.06,
          y: row1Y + cardH / 2,
          w: 0.26,
          h: 0,
          color: HEX.blue,
          width: 1.8,
          endArrow: 'triangle',
          name: `loop_u_arr_${i + 1}`,
        });
      }
    });

    // 5. 绘制下环 4 卡 + 3 箭头
    const lowerNodes = [
      {
        icon: kit('loop-5-inbox.png'),
        title: '匿名候选池隔离',
        sub: '不直接改写线上目录',
        fill: HEX.white,
        border: HEX.line,
        bw: 1,
      },
      {
        icon: kit('loop-6-quorum.png'),
        title: '防刷自动晋升',
        sub: '3 独立来源 · 高危转人工',
        fill: HEX.white,
        border: HEX.line,
        bw: 1,
      },
      {
        icon: kit('loop-7-cache.png'),
        title: '不可变发布 + 缓存',
        pill: { text: '数据库负载降 98%', fill: HEX.bluePale, color: HEX.blueDeep },
        fill: HEX.white,
        border: HEX.line,
        bw: 1,
      },
      {
        icon: kit('loop-8-rollback.png'),
        title: '高失配自动熔断',
        pill: { text: '网站改版秒级回滚', fill: HEX.attentionBg, color: HEX.attention },
        fill: HEX.white,
        border: HEX.attentionLine,
        bw: 1.5,
        titleColor: HEX.attention,
      },
    ];

    lowerNodes.forEach((n, i) => {
      const x = colX[i];
      addCard(s, pptx, {
        x,
        y: row2Y,
        w: cardW,
        h: cardH,
        fill: n.fill,
        border: n.border,
        borderWidth: n.bw,
        radius: 0.08,
        name: `loop_d_${i + 1}`,
      });
      s.addImage({
        path: n.icon,
        x: x + (cardW - 0.56) / 2,
        y: row2Y + 0.16,
        w: 0.56,
        h: 0.56,
        objectName: `loop_d_ico_${i + 1}`,
      });
      s.addText(n.title, {
        x: x + 0.10,
        y: row2Y + 0.78,
        w: cardW - 0.20,
        h: 0.34,
        fontFace: FONT,
        fontSize: 13.5,
        bold: true,
        color: n.titleColor ?? HEX.ink,
        align: 'center',
        valign: 'middle',
        margin: 0,
        isTextBox: true,
      });
      if (n.pill) {
        addPill(s, pptx, {
          x: x + 0.26,
          y: row2Y + 1.18,
          w: cardW - 0.52,
          h: 0.30,
          text: n.pill.text,
          fill: n.pill.fill,
          color: n.pill.color,
          fontSize: 10.5,
          name: `loop_d_pill_${i + 1}`,
        });
      } else {
        s.addText(n.sub, {
          x: x + 0.12,
          y: row2Y + 1.16,
          w: cardW - 0.24,
          h: 0.34,
          fontFace: FONT,
          fontSize: 10.5,
          color: HEX.muted,
          align: 'center',
          valign: 'middle',
          margin: 0,
          isTextBox: true,
        });
      }
      if (i < 3) {
        addLine(s, pptx, {
          x: x + cardW + 0.06,
          y: row2Y + cardH / 2,
          w: 0.26,
          h: 0,
          color: HEX.blue,
          width: 1.8,
          endArrow: 'triangle',
          name: `loop_d_arr_${i + 1}`,
        });
      }
    });

    s.addNotes(SPEAKER_NOTES[5]);
  }

  // ==================== P07 · 第 5 幕：【现场演示 2 · M2】线上控制台三视图 ====================
  pptx.addSection({ title: '04 实操 M2 与非功能验证' });
  {
    const s = pptx.addSlide({ masterName: 'WG_LIGHT_CONTENT', sectionTitle: '04 实操 M2 与非功能验证' });
    fillLightHeader(s, pptx, {
      eyebrow: '05 · 里程碑 M2 现场演示',
      title: '看见“越用越聪明”：经验复用与线上治理控制台',
      subtitle: '公网实时可访问 webguide.chuzhitairan.com/console/ —— 公开演示零 DB 查询，登录后可审核与回滚',
      pill: { text: '● LIVE DEMO · M2', fill: HEX.success, color: HEX.white, w: 2.05, x: 10.63 },
    });

    const views = [
      {
        x: 0.65,
        badge: '视图 1 · 经验治理',
        meta: '维护者 / 管理员分权',
        img: shot('console-governance.png'),
        title: '目录世代、审核发布与一键回滚',
        desc: '乐观锁防多人覆盖（冲突返回 409），回滚生成新世代且自动排除已停用条目。',
        hi: false,
      },
      {
        x: 4.76,
        badge: '视图 2 · Agent Trace',
        meta: '端云脱敏时间轴',
        img: shot('console-trace.png'),
        title: '每一毫秒花在哪，瀑布图一目了然',
        desc: '仅传阶段枚举与耗时、绝不上传网页正文，拼接端侧 DOM 核验与云端模型账本。',
        hi: false,
      },
      {
        x: 8.87,
        badge: '视图 3 · Harness Eval',
        meta: '调用 2 次 → 0 次',
        img: shot('console-eval.png'),
        title: '同条件配对：复用经验 0 次模型调用',
        desc: '把“扩展自报完成”与“真实 DOM 真值”分开记账，用可复现基准验证经验收益。',
        hi: true,
      },
    ];

    views.forEach((v, idx) => {
      const cw = 3.81;
      const cy = 1.56;
      const ch = 5.20;

      addCard(s, pptx, {
        x: v.x,
        y: cy,
        w: cw,
        h: ch,
        fill: v.hi ? HEX.bluePale : HEX.white,
        border: v.hi ? HEX.blue : HEX.line,
        borderWidth: v.hi ? 2 : 1,
        radius: 0.06,
        shadow: v.hi ? hiShadow() : cardShadow(),
        name: `p07_card_${idx + 1}`,
      });

      addPill(s, pptx, {
        x: v.x + 0.18,
        y: cy + 0.18,
        w: 1.72,
        h: 0.30,
        text: v.badge,
        fill: v.hi ? HEX.blue : HEX.bluePale,
        color: v.hi ? HEX.white : HEX.blueDeep,
        fontSize: 10.5,
        name: `p07_badge_${idx + 1}`,
      });
      s.addText(v.meta, {
        x: v.x + 1.96,
        y: cy + 0.18,
        w: 1.66,
        h: 0.30,
        fontFace: FONT,
        fontSize: 10,
        bold: true,
        color: v.hi ? HEX.success : HEX.muted,
        align: 'right',
        valign: 'middle',
        margin: 0,
        isTextBox: true,
      });

      // 截图白底框 + 原始比例 1640×1280 (1.2812) -> w=3.45, h=2.69
      addCard(s, pptx, {
        x: v.x + 0.18,
        y: cy + 0.60,
        w: 3.45,
        h: 2.74,
        fill: HEX.white,
        border: v.hi ? HEX.markBack : HEX.line,
        borderWidth: 1,
        radius: 0.04,
        shadow: null,
        name: `p07_img_frame_${idx + 1}`,
      });
      s.addImage({
        path: v.img,
        x: v.x + 0.20,
        y: cy + 0.62,
        w: 3.41,
        h: 2.66,
        objectName: `p07_img_${idx + 1}`,
      });

      s.addText(v.title, {
        x: v.x + 0.20,
        y: cy + 3.52,
        w: cw - 0.40,
        h: 0.42,
        fontFace: FONT,
        fontSize: 15,
        bold: true,
        color: v.hi ? HEX.blueDeep : HEX.ink,
        margin: 0,
        isTextBox: true,
      });
      s.addText(v.desc, {
        x: v.x + 0.20,
        y: cy + 4.00,
        w: cw - 0.40,
        h: 1.00,
        fontFace: FONT,
        fontSize: 12,
        color: v.hi ? HEX.ink : HEX.muted,
        lineSpacing: 19,
        margin: 0,
        isTextBox: true,
      });
    });

    s.addNotes(SPEAKER_NOTES[6]);
  }

  // ==================== P08 · 第 6 幕：【现场演示 3 · 非功能验证】（原生 PowerPoint 图表！） ====================
  {
    const s = pptx.addSlide({ masterName: 'WG_LIGHT_CONTENT', sectionTitle: '04 实操 M2 与非功能验证' });
    fillLightHeader(s, pptx, {
      eyebrow: '06 · 非功能需求现场验证（性能 · 可靠性 · 安全）',
      title: '用真工具和真数据说话：高并发、零误报与权限隔离',
      subtitle: '现场终端实跑自动化评测与 401 权限拦截，并如实说明离线基准与在线观测的边界',
      pill: { text: '● LIVE TEST · 非功能验证', fill: HEX.success, color: HEX.white, w: 2.22, x: 10.46 },
    });

    // 左侧卡片：两张原生可编辑 PowerPoint 柱状图 (x=0.65, y=1.56, w=6.28, h=5.20)
    addCard(s, pptx, {
      x: 0.65,
      y: 1.56,
      w: 6.28,
      h: 5.20,
      fill: HEX.white,
      border: HEX.line,
      borderWidth: 1,
      radius: 0.06,
      name: 'p08_perf_card',
    });
    s.addText('性能实测 · 4,000 次 16 路并发读压测（100 站点）', {
      x: 0.90,
      y: 1.74,
      w: 4.50,
      h: 0.24,
      fontFace: FONT,
      fontSize: 10.5,
      bold: true,
      color: HEX.blue,
      margin: 0,
      isTextBox: true,
    });
    s.addText('Redis 单调世代缓存：扛住热读洪峰', {
      x: 0.90,
      y: 1.98,
      w: 4.60,
      h: 0.36,
      fontFace: FONT,
      fontSize: 16.5,
      bold: true,
      color: HEX.ink,
      margin: 0,
      isTextBox: true,
    });
    addPill(s, pptx, {
      x: 5.56,
      y: 1.82,
      w: 1.14,
      h: 0.30,
      text: 'ADR-002 实测',
      fill: HEX.bluePale,
      color: HEX.blueDeep,
      fontSize: 9.5,
      name: 'p08_adr_pill',
    });

    // 原生图表 1：MySQL 实际查询次数 (4000 vs 75)
    s.addChart(
      pptx.ChartType.bar,
      [
        {
          name: 'MySQL 查询次数',
          labels: ['MySQL 直读', 'Redis + MySQL'],
          values: [4000, 75],
        },
      ],
      {
        x: 0.82,
        y: 2.48,
        w: 2.86,
        h: 3.42,
        barDir: 'col',
        barGrouping: 'clustered',
        barGapWidthPct: 68,
        chartColors: [HEX.barMuted, HEX.blue],
        showTitle: true,
        title: 'MySQL 实际查询次数',
        titleFontFace: FONT,
        titleFontSize: 12,
        titleColor: HEX.ink,
        showLegend: false,
        showValue: true,
        dataLabelPosition: 'outEnd',
        dataLabelFontFace: FONT,
        dataLabelFontSize: 11,
        dataLabelFontBold: true,
        dataLabelColor: HEX.ink,
        catAxisLabelFontFace: FONT,
        catAxisLabelFontSize: 10.5,
        catAxisLabelColor: HEX.ink,
        catAxisLineShow: true,
        catAxisLineColor: HEX.lineStrong,
        catGridLine: { style: 'none' },
        valAxisHidden: true,
        valAxisMaxVal: 4700,
        valAxisMinVal: 0,
        valGridLine: { color: HEX.line, size: 0.5 },
        chartArea: { fill: { color: HEX.white }, roundedCorners: false },
        plotArea: { fill: { color: HEX.white } },
      },
    );
    // 图表 1 降幅强调标签
    addPill(s, pptx, {
      x: 2.38,
      y: 4.18,
      w: 0.96,
      h: 0.30,
      text: '↓ 98.1%',
      fill: HEX.ink,
      color: HEX.markBack,
      fontSize: 10.5,
      name: 'p08_drop1',
    });

    // 中间轻分隔线
    addLine(s, pptx, {
      x: 3.79,
      y: 2.58,
      w: 0,
      h: 3.22,
      color: HEX.line,
      width: 1,
      dashType: 'dash',
      name: 'p08_chart_div',
    });

    // 原生图表 2：P95 读取延迟 (ms) (66.44 vs 10.76)
    s.addChart(
      pptx.ChartType.bar,
      [
        {
          name: 'P95 延迟 (ms)',
          labels: ['MySQL 直读', 'Redis + MySQL'],
          values: [66.44, 10.76],
        },
      ],
      {
        x: 3.90,
        y: 2.48,
        w: 2.86,
        h: 3.42,
        barDir: 'col',
        barGrouping: 'clustered',
        barGapWidthPct: 68,
        chartColors: [HEX.barMuted, HEX.blue],
        showTitle: true,
        title: 'P95 读取延迟 (ms)',
        titleFontFace: FONT,
        titleFontSize: 12,
        titleColor: HEX.ink,
        showLegend: false,
        showValue: true,
        dataLabelPosition: 'outEnd',
        dataLabelFormatCode: '0.00',
        dataLabelFontFace: FONT,
        dataLabelFontSize: 11,
        dataLabelFontBold: true,
        dataLabelColor: HEX.ink,
        catAxisLabelFontFace: FONT,
        catAxisLabelFontSize: 10.5,
        catAxisLabelColor: HEX.ink,
        catAxisLineShow: true,
        catAxisLineColor: HEX.lineStrong,
        catGridLine: { style: 'none' },
        valAxisHidden: true,
        valAxisMaxVal: 78,
        valAxisMinVal: 0,
        valGridLine: { color: HEX.line, size: 0.5 },
        chartArea: { fill: { color: HEX.white }, roundedCorners: false },
        plotArea: { fill: { color: HEX.white } },
      },
    );
    // 图表 2 降幅强调标签
    addPill(s, pptx, {
      x: 5.48,
      y: 3.98,
      w: 0.96,
      h: 0.30,
      text: '↓ 83.8%',
      fill: HEX.ink,
      color: HEX.markBack,
      fontSize: 10.5,
      name: 'p08_drop2',
    });

    // 底部 1,000 站点长尾汇总
    addCard(s, pptx, {
      x: 0.90,
      y: 6.08,
      w: 5.78,
      h: 0.48,
      fill: HEX.paper,
      border: HEX.line,
      borderWidth: 0.75,
      radius: 0.14,
      shadow: null,
      name: 'p08_perf_foot',
    });
    s.addText(
      [
        { text: '• 1,000 站点长尾：MySQL 降至 ', options: { color: HEX.muted } },
        { text: '516 次', options: { color: HEX.ink, bold: true } },
        { text: '、P95 ', options: { color: HEX.muted } },
        { text: '40.12 ms', options: { color: HEX.ink, bold: true } },
        { text: '   • QPS ', options: { color: HEX.muted } },
        { text: '852 → 2,794', options: { color: HEX.blue, bold: true } },
        { text: '（3.3×）', options: { color: HEX.muted } },
      ],
      {
        x: 1.00,
        y: 6.08,
        w: 5.58,
        h: 0.48,
        fontFace: FONT,
        fontSize: 9.8,
        valign: 'middle',
        margin: 0,
        isTextBox: true,
      },
    );

    // 右上卡片：可靠性 Eval KPI + 现场命令 (x=7.18, y=1.56, w=5.50, h=2.66)
    addCard(s, pptx, {
      x: 7.18,
      y: 1.56,
      w: 5.50,
      h: 2.66,
      fill: HEX.white,
      border: HEX.blue,
      borderWidth: 1.5,
      radius: 0.06,
      shadow: hiShadow(),
      name: 'p08_eval_card',
    });
    s.addText('可靠性实测 · 30 次独立真值 Eval', {
      x: 7.40,
      y: 1.74,
      w: 3.45,
      h: 0.34,
      fontFace: FONT,
      fontSize: 15,
      bold: true,
      color: HEX.ink,
      valign: 'middle',
      margin: 0,
      isTextBox: true,
    });
    addPill(s, pptx, {
      x: 10.92,
      y: 1.76,
      w: 1.54,
      h: 0.28,
      text: 'v0.1.0 · 2026-12-28',
      fill: HEX.bluePale,
      color: HEX.blueDeep,
      fontSize: 9.5,
      name: 'p08_eval_ver',
    });

    const kpis = [
      { x: 7.40, num: '24 / 24', lbl: '正例真实完成', dark: false, nc: HEX.blue },
      { x: 9.14, num: '0 / 6', lbl: '反例误收尾率', dark: false, nc: HEX.success },
      { x: 10.88, num: '2 → 0', lbl: '复用模型调用', dark: true, nc: HEX.markBack },
    ];
    kpis.forEach((k, idx) => {
      addCard(s, pptx, {
        x: k.x,
        y: 2.22,
        w: 1.58,
        h: 1.24,
        fill: k.dark ? HEX.ink : HEX.bluePale,
        border: null,
        radius: 0.12,
        shadow: null,
        name: `p08_kpi_${idx}`,
      });
      s.addText(k.num, {
        x: k.x,
        y: 2.38,
        w: 1.58,
        h: 0.56,
        fontFace: FONT,
        fontSize: 23,
        bold: true,
        color: k.nc,
        align: 'center',
        valign: 'middle',
        margin: 0,
        isTextBox: true,
      });
      s.addText(k.lbl, {
        x: k.x,
        y: 3.00,
        w: 1.58,
        h: 0.32,
        fontFace: FONT,
        fontSize: 11,
        bold: true,
        color: k.dark ? HEX.darkMuted : HEX.ink,
        align: 'center',
        valign: 'middle',
        margin: 0,
        isTextBox: true,
      });
    });

    // 终端命令条
    addCard(s, pptx, {
      x: 7.40,
      y: 3.62,
      w: 5.06,
      h: 0.42,
      fill: HEX.ink,
      border: null,
      radius: 0.14,
      shadow: null,
      name: 'p08_cmd',
    });
    s.addText('$ node scripts/run-eval.mjs --suite benchmark --output tmp/demo-eval.json', {
      x: 7.46,
      y: 3.62,
      w: 4.96,
      h: 0.42,
      fontFace: MONO,
      fontSize: 8.2,
      color: HEX.markBack,
      valign: 'middle',
      margin: 0,
      isTextBox: true,
    });

    // 右下卡片：安全权限 + 诚实口径 (x=7.18, y=4.42, w=5.50, h=2.34)
    addCard(s, pptx, {
      x: 7.18,
      y: 4.42,
      w: 5.50,
      h: 2.34,
      fill: HEX.white,
      border: HEX.line,
      borderWidth: 1,
      radius: 0.06,
      name: 'p08_sec_card',
    });
    s.addText('安全权限实测 & 诚实口径声明', {
      x: 7.40,
      y: 4.58,
      w: 5.06,
      h: 0.30,
      fontFace: FONT,
      fontSize: 14.5,
      bold: true,
      color: HEX.ink,
      margin: 0,
      isTextBox: true,
    });

    // 2 个实测块
    addCard(s, pptx, {
      x: 7.40,
      y: 4.96,
      w: 2.45,
      h: 0.88,
      fill: HEX.paper,
      border: HEX.line,
      borderWidth: 0.75,
      radius: 0.10,
      shadow: null,
      name: 'p08_sec_box1',
    });
    s.addText('权限隔离（现场 curl 实测）', {
      x: 7.54,
      y: 5.04,
      w: 2.18,
      h: 0.22,
      fontFace: FONT,
      fontSize: 10,
      bold: true,
      color: HEX.blue,
      margin: 0,
      isTextBox: true,
    });
    s.addText(
      [
        { text: '未登录管理接口拦截 ', options: { color: HEX.ink, bold: true } },
        { text: '401\n', options: { color: HEX.attention, bold: true } },
        { text: '公开演示物理 ', options: { color: HEX.ink, bold: true } },
        { text: '0 次', options: { color: HEX.success, bold: true } },
        { text: ' DB 查询', options: { color: HEX.ink, bold: true } },
      ],
      {
        x: 7.54,
        y: 5.30,
        w: 2.18,
        h: 0.48,
        fontFace: FONT,
        fontSize: 11,
        lineSpacing: 16,
        margin: 0,
        isTextBox: true,
      },
    );

    addCard(s, pptx, {
      x: 10.01,
      y: 4.96,
      w: 2.45,
      h: 0.88,
      fill: HEX.paper,
      border: HEX.line,
      borderWidth: 0.75,
      radius: 0.10,
      shadow: null,
      name: 'p08_sec_box2',
    });
    s.addText('线上 Edge 真机托管实测', {
      x: 10.15,
      y: 5.04,
      w: 2.18,
      h: 0.22,
      fontFace: FONT,
      fontSize: 10,
      bold: true,
      color: HEX.blue,
      margin: 0,
      isTextBox: true,
    });
    s.addText(
      [
        { text: '正常引导 ', options: { color: HEX.ink, bold: true } },
        { text: '774 ms', options: { color: HEX.blue, bold: true } },
        { text: ' 完成\n中止取消 ', options: { color: HEX.ink, bold: true } },
        { text: '568 ms', options: { color: HEX.blue, bold: true } },
        { text: ' 生效', options: { color: HEX.ink, bold: true } },
      ],
      {
        x: 10.15,
        y: 5.30,
        w: 2.24,
        h: 0.48,
        fontFace: FONT,
        fontSize: 10.2,
        lineSpacing: 16,
        margin: 0,
        isTextBox: true,
      },
    );

    // 诚实边界说明框（温暖琥珀色）
    addCard(s, pptx, {
      x: 7.40,
      y: 5.96,
      w: 5.06,
      h: 0.66,
      fill: HEX.attentionBg,
      border: HEX.attentionLine,
      borderWidth: 1,
      radius: 0.12,
      shadow: null,
      name: 'p08_honesty',
    });
    s.addText(
      [
        { text: '诚实说明：', options: { color: HEX.attention, bold: true } },
        {
          text: '离线 Eval 用固定模型桩剥离网络波动，不拿离线耗时冒充在线；托管网关尚采整包上游，',
          options: { color: HEX.attention },
        },
        { text: '真实首 Token 耗时（TTFT）', options: { color: HEX.attention, bold: true } },
        { text: '留待流式升级后实测。', options: { color: HEX.attention } },
      ],
      {
        x: 7.54,
        y: 6.00,
        w: 4.80,
        h: 0.58,
        fontFace: FONT,
        fontSize: 10,
        lineSpacing: 15,
        valign: 'middle',
        margin: 0,
        isTextBox: true,
      },
    );

    s.addNotes(SPEAKER_NOTES[7]);
  }

  // ==================== P09 · 第 7 幕：工程底盘、ADR 与人机协作 ====================
  pptx.addSection({ title: '05 工程底盘与总结' });
  {
    const s = pptx.addSlide({ masterName: 'WG_LIGHT_CONTENT', sectionTitle: '05 工程底盘与总结' });
    fillLightHeader(s, pptx, {
      eyebrow: '07 · 工程规范、架构留痕与人机协作',
      title: '全流程可追溯、自动化把关、人守关键关卡',
      subtitle: '所有文档、23 条故事追溯链、4 篇 ADR、测试报告与《AI 使用报告》均已在仓库首页一键可查',
      pill: { text: '完整文档链 · CI 全绿', fill: HEX.ink, color: HEX.markBack, w: 2.15, x: 10.53 },
    });

    const cw = 3.81;
    const cy = 1.56;
    const ch = 5.20;

    // 柱 1：四层自动化门禁与 CD
    addCard(s, pptx, { x: 0.65, y: cy, w: cw, h: ch, fill: HEX.white, border: HEX.line, radius: 0.06, name: 'p09_col1' });
    addPill(s, pptx, {
      x: 0.89,
      y: cy + 0.24,
      w: 2.28,
      h: 0.34,
      text: '01 · 四层自动化门禁与 CD',
      fill: HEX.bluePale,
      color: HEX.blueDeep,
      fontSize: 11,
      name: 'p09_c1_tag',
    });
    // 2 个大数字卡片
    [
      { x: 0.89, n: '248', l: 'Vitest 单测 & 库集成' },
      { x: 2.62, n: '141', l: 'Chromium MV3 E2E' },
    ].forEach((b, idx) => {
      addCard(s, pptx, {
        x: b.x,
        y: cy + 0.76,
        w: 1.60,
        h: 1.12,
        fill: HEX.bluePale,
        border: null,
        radius: 0.12,
        shadow: null,
        name: `p09_stat_${idx}`,
      });
      s.addText(b.n, {
        x: b.x,
        y: cy + 0.88,
        w: 1.60,
        h: 0.52,
        fontFace: FONT,
        fontSize: 28,
        bold: true,
        color: HEX.blue,
        align: 'center',
        valign: 'middle',
        margin: 0,
        isTextBox: true,
      });
      s.addText(b.l, {
        x: b.x,
        y: cy + 1.44,
        w: 1.60,
        h: 0.34,
        fontFace: FONT,
        fontSize: 10.5,
        bold: true,
        color: HEX.ink,
        align: 'center',
        valign: 'middle',
        margin: 0,
        isTextBox: true,
      });
    });
    s.addText(
      [
        {
          text: 'PR 合并前强制通过类型检查、Lint、单测与浏览器 E2E',
          options: { bullet: true, color: HEX.ink, breakLine: true },
        },
        {
          text: '主线按改动路径自动部署腾讯云，支持一键滚动回退（N / N-1）',
          options: { bullet: true, color: HEX.ink, breakLine: true },
        },
        {
          text: '全周期已持续迭代发布 13 个软件 Release',
          options: { bullet: true, color: HEX.ink, bold: true },
        },
      ],
      {
        x: 0.92,
        y: cy + 2.12,
        w: 3.30,
        h: 2.20,
        fontFace: FONT,
        fontSize: 12.2,
        paraSpaceAfter: 11,
        lineSpacing: 20,
        margin: 0,
        isTextBox: true,
      },
    );
    addLine(s, pptx, { x: 0.89, y: cy + 4.62, w: 3.33, h: 0, color: HEX.line, width: 0.75 });
    s.addText('依据：docs/course/测试报告.md · GitHub Actions', {
      x: 0.89,
      y: cy + 4.72,
      w: 3.38,
      h: 0.30,
      fontFace: FONT,
      fontSize: 9.5,
      bold: true,
      color: HEX.blue,
      margin: 0,
      isTextBox: true,
    });

    // 柱 2：全链追溯与 4 篇 ADR
    addCard(s, pptx, { x: 4.76, y: cy, w: cw, h: ch, fill: HEX.white, border: HEX.line, radius: 0.06, name: 'p09_col2' });
    addPill(s, pptx, {
      x: 5.00,
      y: cy + 0.24,
      w: 2.18,
      h: 0.34,
      text: '02 · 全链追溯与 4 篇 ADR',
      fill: HEX.bluePale,
      color: HEX.blueDeep,
      fontSize: 11,
      name: 'p09_c2_tag',
    });
    addCard(s, pptx, {
      x: 5.00,
      y: cy + 0.76,
      w: 3.33,
      h: 0.62,
      fill: HEX.ink,
      border: null,
      radius: 0.14,
      shadow: null,
      name: 'p09_trace_bar',
    });
    s.addText('23 / 23 用户故事', {
      x: 5.14,
      y: cy + 0.76,
      w: 1.48,
      h: 0.62,
      fontFace: FONT,
      fontSize: 13,
      bold: true,
      color: HEX.white,
      valign: 'middle',
      margin: 0,
      isTextBox: true,
    });
    s.addText('需求↔模型↔PR↔测试全通', {
      x: 6.46,
      y: cy + 0.76,
      w: 1.78,
      h: 0.62,
      fontFace: FONT,
      fontSize: 9.5,
      bold: true,
      color: HEX.markBack,
      align: 'right',
      valign: 'middle',
      margin: 0,
      isTextBox: true,
    });
    s.addText(
      [
        { text: 'ADR-001：', options: { bullet: true, color: HEX.blueDeep, bold: true } },
        { text: '三层拆包 + 无密钥浮窗防伪造', options: { color: HEX.ink, breakLine: true } },
        { text: 'ADR-002：', options: { bullet: true, color: HEX.blueDeep, bold: true } },
        { text: 'MySQL + 单机 Redis 缓存背压与托管边界', options: { color: HEX.ink, breakLine: true } },
        { text: 'ADR-003：', options: { bullet: true, color: HEX.blueDeep, bold: true } },
        { text: '零 DB 静态公开演示与独立真值 Eval', options: { color: HEX.ink, breakLine: true } },
        { text: 'ADR-004：', options: { bullet: true, color: HEX.blueDeep, bold: true } },
        { text: '候选池与发布目录分离 + 防刷自动晋升', options: { color: HEX.ink } },
      ],
      {
        x: 5.02,
        y: cy + 1.62,
        w: 3.30,
        h: 2.82,
        fontFace: FONT,
        fontSize: 12.2,
        paraSpaceAfter: 12,
        lineSpacing: 19,
        margin: 0,
        isTextBox: true,
      },
    );
    addLine(s, pptx, { x: 5.00, y: cy + 4.62, w: 3.33, h: 0, color: HEX.line, width: 0.75 });
    s.addText('依据：docs/course/追溯矩阵-终版.md · docs/adr/', {
      x: 5.00,
      y: cy + 4.72,
      w: 3.33,
      h: 0.30,
      fontFace: FONT,
      fontSize: 10,
      bold: true,
      color: HEX.blue,
      margin: 0,
      isTextBox: true,
    });

    // 柱 3：人守关卡的 AI 协作实证（淡蓝强调）
    addCard(s, pptx, {
      x: 8.87,
      y: cy,
      w: cw,
      h: ch,
      fill: HEX.bluePale,
      border: HEX.blue,
      borderWidth: 1.75,
      radius: 0.06,
      shadow: hiShadow(),
      name: 'p09_col3',
    });
    addPill(s, pptx, {
      x: 9.11,
      y: cy + 0.24,
      w: 2.38,
      h: 0.34,
      text: '03 · 人守关卡的 AI 协作实证',
      fill: HEX.ink,
      color: HEX.markBack,
      fontSize: 11,
      name: 'p09_c3_tag',
    });
    s.addText('AI 辅助提效，关键关卡全由人拍板：', {
      x: 9.11,
      y: cy + 0.74,
      w: 3.33,
      h: 0.34,
      fontFace: FONT,
      fontSize: 13,
      bold: true,
      color: HEX.ink,
      valign: 'middle',
      margin: 0,
      isTextBox: true,
    });
    [
      {
        t: '① 拒绝“统一代调服务”建议',
        d: '拍板默认自带 Key 扩展直连，护隐私（DC03）',
      },
      {
        t: '② 拍板清除 AI 残留历史包袱',
        d: '移除 SQLite 与废弃 v1 兼容层（PR #93/#98）',
      },
      {
        t: '③ 突破纯人工审核局限',
        d: '落地 3 来源防刷自动晋升与熔断（PR #103）',
      },
    ].forEach((c, idx) => {
      const by = cy + 1.24 + idx * 1.10;
      addCard(s, pptx, {
        x: 9.11,
        y: by,
        w: 3.33,
        h: 0.96,
        fill: HEX.white,
        border: HEX.markBack,
        borderWidth: 1,
        radius: 0.10,
        shadow: null,
        name: `p09_ai_${idx}`,
      });
      s.addText(c.t, {
        x: 9.26,
        y: by + 0.16,
        w: 3.04,
        h: 0.28,
        fontFace: FONT,
        fontSize: 12.2,
        bold: true,
        color: HEX.blueDeep,
        margin: 0,
        isTextBox: true,
      });
      s.addText(c.d, {
        x: 9.26,
        y: by + 0.50,
        w: 3.06,
        h: 0.30,
        fontFace: FONT,
        fontSize: 10.2,
        color: HEX.muted,
        margin: 0,
        isTextBox: true,
      });
    });
    addLine(s, pptx, { x: 9.11, y: cy + 4.62, w: 3.33, h: 0, color: HEX.markBack, width: 0.75 });
    s.addText('依据：docs/course/AI使用报告.md（完整 4 案例）', {
      x: 9.11,
      y: cy + 4.72,
      w: 3.33,
      h: 0.30,
      fontFace: FONT,
      fontSize: 10,
      bold: true,
      color: HEX.blueDeep,
      margin: 0,
      isTextBox: true,
    });

    s.addNotes(SPEAKER_NOTES[8]);
  }

  // ==================== P10 · 总结与致谢 ====================
  {
    const s = pptx.addSlide({ masterName: 'WG_DARK_BOOKEND', sectionTitle: '05 工程底盘与总结' });

    addPill(s, pptx, {
      x: 0.65,
      y: 0.62,
      w: 2.72,
      h: 0.38,
      text: 'WebGuide AI · 总结与后续演进',
      fill: HEX.darkCard,
      color: HEX.markBack,
      border: HEX.focus,
      fontSize: 11.5,
      name: 'end_tag',
    });

    s.addText(
      [
        { text: '让复杂网页操作', options: { color: HEX.white, bold: true } },
        { text: '看得见、可核验、能进化', options: { color: HEX.markBack, bold: true } },
      ],
      {
        x: 0.65,
        y: 1.38,
        w: 12.0,
        h: 0.78,
        fontFace: FONT,
        fontSize: 38,
        valign: 'middle',
        margin: 0,
        isTextBox: true,
        objectName: 'end_headline',
      },
    );

    s.addText(
      [
        { text: '当前 ', options: { color: HEX.darkMuted } },
        { text: 'v0.1.0', options: { color: HEX.white, bold: true } },
        { text: ' 已稳定上线腾讯云、Edge 商店双语包已备妥，封存前将正式发布 ', options: { color: HEX.darkMuted } },
        { text: 'v1.0.0', options: { color: HEX.markBack, bold: true } },
      ],
      {
        x: 0.65,
        y: 2.26,
        w: 11.8,
        h: 0.44,
        fontFace: FONT,
        fontSize: 17,
        valign: 'middle',
        margin: 0,
        isTextBox: true,
        objectName: 'end_sub',
      },
    );

    // 2 张深海蓝卡片
    addCard(s, pptx, {
      x: 0.65,
      y: 3.06,
      w: 5.84,
      h: 2.20,
      fill: HEX.darkCard,
      border: HEX.darkLine,
      borderWidth: 1,
      radius: 0.08,
      shadow: darkShadow(),
      name: 'end_card_left',
    });
    s.addText('坦诚的下一步改进方向', {
      x: 0.96,
      y: 3.30,
      w: 5.20,
      h: 0.32,
      fontFace: FONT,
      fontSize: 12,
      bold: true,
      color: HEX.markBack,
      margin: 0,
      isTextBox: true,
    });
    s.addText(
      [
        {
          text: '1. 扩大普通用户与维护者账号的生产环境 OAuth 权限抽查',
          options: { color: HEX.markFront, breakLine: true },
        },
        {
          text: '2. 托管网关接入流式上游，补齐真实首 Token 耗时（TTFT）监控',
          options: { color: HEX.markFront },
        },
      ],
      {
        x: 0.96,
        y: 3.74,
        w: 5.22,
        h: 1.28,
        fontFace: FONT,
        fontSize: 14,
        paraSpaceAfter: 14,
        lineSpacing: 22,
        margin: 0,
        isTextBox: true,
      },
    );

    addCard(s, pptx, {
      x: 6.84,
      y: 3.06,
      w: 5.84,
      h: 2.20,
      fill: HEX.darkCardHi,
      border: HEX.focus,
      borderWidth: 1.25,
      radius: 0.08,
      shadow: darkShadow(),
      name: 'end_card_right',
    });
    s.addText('在线访问与仓库核查入口', {
      x: 7.15,
      y: 3.30,
      w: 5.20,
      h: 0.32,
      fontFace: FONT,
      fontSize: 12,
      bold: true,
      color: HEX.markBack,
      margin: 0,
      isTextBox: true,
    });
    s.addText(
      [
        { text: '产品官网：', options: { color: HEX.darkMuted, fontFace: FONT } },
        { text: 'https://webguide.chuzhitairan.com/\n', options: { color: HEX.white, fontFace: MONO, bold: true } },
        { text: '线上控制台：', options: { color: HEX.darkMuted, fontFace: FONT } },
        { text: 'https://webguide.chuzhitairan.com/console/\n', options: { color: HEX.white, fontFace: MONO, bold: true } },
        { text: '项目仓库：', options: { color: HEX.darkMuted, fontFace: FONT } },
        { text: 'https://github.com/chuzhitairan/webguide-ai', options: { color: HEX.white, fontFace: MONO, bold: true } },
      ],
      {
        x: 7.15,
        y: 3.74,
        w: 5.32,
        h: 1.32,
        fontSize: 13,
        lineSpacing: 26,
        margin: 0,
        isTextBox: true,
      },
    );

    s.addText('感谢各位老师与同学聆听 · 欢迎提问！', {
      x: 0.65,
      y: 5.76,
      w: 11.8,
      h: 0.68,
      fontFace: FONT,
      fontSize: 28,
      bold: true,
      color: HEX.markBack,
      valign: 'middle',
      margin: 0,
      isTextBox: true,
      objectName: 'end_thanks',
    });

    s.addNotes(SPEAKER_NOTES[9]);
  }

  // ==================== 2. 写出 PPTX 并应用真实 Theme XML ====================
  const pptxPath = path.join(OUT_DIR, 'WebGuideAI-期末答辩.pptx');
  await pptx.writeFile({ fileName: pptxPath });
  await applyTheme(pptxPath, THEME);
  console.log(`Generated native structured PPTX + applied WebGuide AI Brand theme -> ${pptxPath}`);
}

build().catch((err) => {
  console.error(err);
  process.exit(1);
});
