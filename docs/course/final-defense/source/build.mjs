/**
 * WebGuide AI 期末答辩幻灯片构建脚本（10 页 · 16:9 · 1920×1080）
 *
 * 输出产物（写入 docs/course/final-defense/）：
 *   1. WebGuideAI-期末答辩.pdf   —— Chromium 无头直出高清 16:9 PDF
 *   2. WebGuideAI-期末答辩.pptx  —— PowerPoint 16:9 演示文稿（内嵌每页完整讲者备注）
 *   3. 全页预览.png              —— 10 页缩略总览图
 * 临时单页图写入仓库根目录已忽略的 tmp/final-defense-slides/，便于逐页视觉审查。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.resolve(__dirname, '..');
const ASSETS_DIR = path.join(__dirname, 'assets');
const REPO_ROOT = path.resolve(__dirname, '../../../../');
const TMP_SLIDES_DIR = path.join(REPO_ROOT, 'tmp', 'final-defense-slides');

fs.mkdirSync(TMP_SLIDES_DIR, { recursive: true });

const requireRepo = createRequire(path.join(REPO_ROOT, 'package.json'));
const { chromium } = requireRepo('playwright');

const requirePptx = createRequire(
  'C:/Users/chuzh/.gemini/antigravity/brain/ad3f6ab7-6f62-46a8-9027-7df1926f0023/scratch/pptx-tools/package.json',
);
const PptxGenJS = requirePptx('pptxgenjs');

function imgDataUri(fileName) {
  const full = path.join(ASSETS_DIR, fileName);
  const ext = path.extname(fileName).toLowerCase();
  const mime = ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : 'image/png';
  const buf = fs.readFileSync(full);
  return `data:${mime};base64,${buf.toString('base64')}`;
}

const IMG = {
  act1Modes: imgDataUri('act1-modes.jpg'),
  act4DualLoop: imgDataUri('act4-dual-loop.jpg'),
  siteHero: imgDataUri('site-hero.png'),
  demoCard: imgDataUri('demo-card.png'),
  consoleGov: imgDataUri('console-governance.png'),
  consoleTrace: imgDataUri('console-trace.png'),
  consoleEval: imgDataUri('console-eval.png'),
};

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

const BASE_CSS = `
  @page { size: 1920px 1080px; margin: 0; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    margin: 0; padding: 0;
    background: #F7F6F1;
    font-family: "Microsoft YaHei", "PingFang SC", "Segoe UI", sans-serif;
    color: #102A33;
    -webkit-font-smoothing: antialiased;
  }
  .deck-page {
    width: 1920px; height: 1080px;
    position: relative; overflow: hidden;
    page-break-after: always; break-after: page;
    background:
      radial-gradient(circle at 90% 8%, rgba(143, 240, 203, 0.20), transparent 34%),
      radial-gradient(circle at 6% 94%, rgba(8, 120, 110, 0.07), transparent 30%),
      #F7F6F1;
  }
  .deck-page:last-child { page-break-after: auto; break-after: auto; }
  .deck-page.dark {
    background:
      radial-gradient(circle at 82% 18%, rgba(143, 240, 203, 0.16), transparent 40%),
      radial-gradient(circle at 12% 88%, rgba(8, 120, 110, 0.26), transparent 42%),
      #102A33;
    color: #FFFFFF;
  }
  .pad {
    width: 100%; height: 100%;
    padding: 62px 84px 48px;
    display: flex; flex-direction: column; justify-content: space-between;
  }
  .hdr {
    display: flex; justify-content: space-between; align-items: flex-end;
    border-bottom: 1.5px solid #D4DEDA; padding-bottom: 20px;
  }
  .eyebrow {
    font-size: 17px; font-weight: 800; letter-spacing: 2px; color: #08786E;
    text-transform: uppercase; margin-bottom: 7px;
  }
  .title { font-size: 44px; font-weight: 800; color: #102A33; line-height: 1.15; }
  .sub { font-size: 21px; color: #50676C; margin-top: 8px; }
  .pill-dark {
    background: #102A33; color: #8FF0CB; font-size: 17px; font-weight: 800;
    padding: 10px 22px; border-radius: 999px; white-space: nowrap;
  }
  .pill-live {
    background: #08786E; color: #FFFFFF; font-size: 17px; font-weight: 800;
    padding: 10px 22px; border-radius: 999px; white-space: nowrap;
    box-shadow: 0 8px 20px rgba(8, 120, 110, 0.24);
  }
  .ftr {
    display: flex; justify-content: space-between; align-items: center;
    border-top: 1px solid #D4DEDA; padding-top: 14px;
    font-size: 16px; color: #5E757A; font-weight: 600;
  }
  .dark .ftr { border-top-color: rgba(255,255,255,0.16); color: #9BB8BE; }
  .img-frame {
    background: #FFFFFF; border: 1.5px solid #D4DEDA; border-radius: 20px;
    overflow: hidden; box-shadow: 0 18px 46px rgba(16, 42, 51, 0.10);
  }
  .img-frame img { display: block; width: 100%; height: 100%; object-fit: cover; object-position: top center; }
`;

function footer(num, dark = false, note = 'WebGuide AI · 软件工程课程设计期末答辩') {
  return `<div class="ftr"><span>${note}</span><span>${String(num).padStart(2, '0')} / 10</span></div>`;
}

const SLIDES = [
  // ==================== P01 · 封面 ====================
  `<section class="deck-page dark">
    <div class="pad" style="padding: 74px 92px 52px;">
      <div style="display:flex; justify-content:space-between; align-items:center;">
        <div style="display:inline-flex; align-items:center; gap:12px; background:rgba(143,240,203,0.14); border:1px solid rgba(143,240,203,0.35); color:#8FF0CB; padding:9px 20px; border-radius:999px; font-size:17px; font-weight:700;">
          <span style="width:9px; height:9px; border-radius:50%; background:#8FF0CB; display:inline-block;"></span>
          软件工程课程设计 · 期末答辩（v0.1.0 已上线腾讯云）
        </div>
        <div style="font-size:18px; color:#9BB8BE; font-weight:600;">2026–2027 学年 · 五人小组</div>
      </div>

      <div style="display:grid; grid-template-columns: 1.02fr 1.15fr; gap:64px; align-items:center; flex:1; margin: 28px 0;">
        <div>
          <div style="font-size:78px; font-weight:900; letter-spacing:-1.5px; line-height:1.05; color:#FFFFFF; margin-bottom:20px;">
            WebGuide <span style="color:#8FF0CB;">AI</span>
          </div>
          <div style="font-size:34px; font-weight:700; line-height:1.35; color:#E4F2F0; margin-bottom:26px;">
            复杂网页上的实时操作引导<br/>与端云协同平台
          </div>
          <div style="font-size:21px; line-height:1.65; color:#A8C5CB; margin-bottom:38px;">
            自然语言说出目标，蓝框实时指路；<br/>
            <strong style="color:#FFFFFF;">人类亲手点击把关</strong>，程序直读真实 DOM 核验终点，<br/>
            让已验证路线持续沉淀、安全进化。
          </div>
          <div style="display:flex; flex-wrap:wrap; gap:14px;">
            <span style="background:rgba(255,255,255,0.10); border:1px solid rgba(255,255,255,0.18); color:#E4F2F0; padding:10px 18px; border-radius:12px; font-size:17px; font-weight:700;">Chrome / Edge MV3 扩展</span>
            <span style="background:rgba(255,255,255,0.10); border:1px solid rgba(255,255,255,0.18); color:#E4F2F0; padding:10px 18px; border-radius:12px; font-size:17px; font-weight:700;">MySQL + Redis 自动治理</span>
            <span style="background:rgba(143,240,203,0.16); border:1px solid rgba(143,240,203,0.40); color:#8FF0CB; padding:10px 18px; border-radius:12px; font-size:17px; font-weight:700;">webguide.chuzhitairan.com</span>
          </div>
        </div>

        <div style="position:relative;">
          <div style="background:#183C47; border:1.5px solid rgba(143,240,203,0.35); border-radius:24px; padding:14px; box-shadow: 0 32px 72px rgba(0,0,0,0.42);">
            <div style="display:flex; align-items:center; gap:8px; padding:4px 10px 12px;">
              <span style="width:11px; height:11px; border-radius:50%; background:#8FF0CB;"></span>
              <span style="width:11px; height:11px; border-radius:50%; background:#4E7782;"></span>
              <span style="width:11px; height:11px; border-radius:50%; background:#4E7782;"></span>
              <span style="margin-left:10px; font-size:14px; color:#9BB8BE;">https://webguide.chuzhitairan.com/</span>
            </div>
            <div style="border-radius:14px; overflow:hidden; height:490px; background:#FFFFFF;">
              <img src="${IMG.siteHero}" style="width:100%; height:100%; object-fit:cover; object-position:top center; display:block;"/>
            </div>
          </div>
        </div>
      </div>

      ${footer(1, true, '主讲：@chuzhitairan ｜ 成员：@2454301 · @3377937120 · @6lose3 · @chaojizhu7')}
    </div>
  </section>`,

  // ==================== P02 · 第 1 幕：三方定位（Nano Banana 定制图） ====================
  `<section class="deck-page" style="background:#F7F6F1;">
    <div style="width:100%; height:100%; display:flex; flex-direction:column; justify-content:space-between; padding:14px 48px 34px;">
      <div style="flex:1; display:flex; align-items:center; justify-content:center; overflow:hidden;">
        <img src="${IMG.act1Modes}" style="max-width:100%; max-height:890px; width:auto; height:auto; object-fit:contain; border-radius:16px;"/>
      </div>
      <div style="display:flex; align-items:center; justify-content:space-between; gap:24px; background:#102A33; color:#FFFFFF; border-radius:16px; padding:16px 30px; margin: 4px 36px 12px; font-size:20px;">
        <span><strong style="color:#8FF0CB;">核心定位：</strong>即使全自动操作日益强大，高信任场景依然需要 HUD 副驾驶；底层沉淀的 <strong style="color:#8FF0CB;">DOM 核验裁判层 + 共享经验记忆层</strong> 是未来可靠 Agent 的共同基建。</span>
      </div>
      <div style="padding: 0 36px;">
        ${footer(2)}
      </div>
    </div>
  </section>`,

  // ==================== P03 · 第 2 幕：端云全栈架构（精准矢量） ====================
  `<section class="deck-page">
    <div class="pad">
      <div class="hdr">
        <div>
          <div class="eyebrow">02 · 端云全栈架构与线上实态</div>
          <div class="title">已上线运行的完整产品：从浏览器扩展到云端治理</div>
          <div class="sub">默认自带 Key 直连保护隐私，可选邀请制托管降低门槛，全栈服务运行于腾讯云 Docker 隔离内网</div>
        </div>
        <div class="pill-dark">v0.1.0 · 已上线</div>
      </div>

      <!-- 3-zone clean vector architecture -->
      <div style="flex:1; display:flex; flex-direction:column; justify-content:center; margin: 18px 0;">
        <!-- Top curved arrow strip for direct BYOK -->
        <div style="height:64px; position:relative;">
          <svg viewBox="0 0 1752 64" width="1752" height="64" style="display:block;">
            <path d="M245 62 L245 28 Q245 14 259 14 L1495 14 Q1509 14 1509 28 L1509 56" fill="none" stroke="#08786E" stroke-width="3" stroke-dasharray="8 6"/>
            <path d="M1500 46 L1509 59 L1518 46" fill="none" stroke="#08786E" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
            <rect x="706" y="0" width="340" height="32" rx="16" fill="#E0F2E9" stroke="#08786E" stroke-width="1.5"/>
            <text x="876" y="21" text-anchor="middle" font-size="16" font-weight="800" fill="#08786E">默认模式：个人 API Key 浏览器直连</text>
          </svg>
        </div>

        <div style="display:grid; grid-template-columns: 440px 92px 660px 92px 468px; align-items:stretch;">
          <!-- Left: Extension -->
          <div style="background:#FFFFFF; border:2px solid #08786E; border-radius:24px; padding:26px; display:flex; flex-direction:column; gap:16px; box-shadow:0 14px 36px rgba(8,120,110,0.08);">
            <div style="background:#08786E; color:#FFFFFF; padding:10px 12px; border-radius:12px; font-size:18px; font-weight:800; text-align:center; white-space:nowrap;">
              浏览器端 · Chrome / Edge MV3 扩展
            </div>
            <div style="background:#F4F9F7; border:1px solid #D4E6DF; border-radius:14px; padding:18px 20px;">
              <div style="font-size:22px; font-weight:800; color:#102A33; margin-bottom:5px;">网页内嵌浮窗 / 悬浮球</div>
              <div style="font-size:17px; color:#50676C;">无密钥内部登记防伪造 · 独立小窗兜底</div>
            </div>
            <div style="background:#F4F9F7; border:1px solid #D4E6DF; border-radius:14px; padding:18px 20px;">
              <div style="font-size:22px; font-weight:800; color:#102A33; margin-bottom:5px;">轻量观察与蓝框高亮</div>
              <div style="font-size:17px; color:#50676C;">首读 ≤40 节点 · 四类确定性 DOM 核验</div>
            </div>
            <div style="background:#EBF9F3; border:1.5px solid #08786E; border-radius:14px; padding:18px 20px;">
              <div style="font-size:22px; font-weight:800; color:#08786E; margin-bottom:5px;">本机经验学习与召回</div>
              <div style="font-size:17px; color:#234B4E;">已学路线复核命中 · <strong>0 次模型调用</strong></div>
            </div>
          </div>

          <!-- Arrow 1 -->
          <div style="display:flex; flex-direction:column; align-items:center; justify-content:center; gap:8px;">
            <svg width="72" height="28" viewBox="0 0 72 28">
              <path d="M6 14h60M15 6L5 14l10 8M57 6l10 8-10 8" fill="none" stroke="#102A33" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>
            </svg>
            <div style="font-size:14px; font-weight:800; color:#102A33; text-align:center; line-height:1.3;">HTTPS<br/>目录 / 托管</div>
          </div>

          <!-- Center: Tencent Cloud Docker -->
          <div style="background:#FFFFFF; border:2.5px solid #102A33; border-radius:24px; padding:26px; display:flex; flex-direction:column; gap:16px; box-shadow:0 16px 40px rgba(16,42,51,0.09);">
            <div style="background:#102A33; color:#8FF0CB; padding:10px 18px; border-radius:12px; font-size:20px; font-weight:800; text-align:center;">
              云端服务 · 腾讯云上海 Docker 隔离编排
            </div>
            <div style="background:#F2F6F5; border:1px solid #CEDAD6; border-radius:14px; padding:15px 20px; display:flex; justify-content:space-between; align-items:center;">
              <span style="font-size:20px; font-weight:800; color:#102A33;">Caddy HTTPS 反向代理网关</span>
              <span style="font-size:15px; font-weight:700; color:#08786E; background:#E0F2E9; padding:4px 12px; border-radius:999px;">官网 · 控制台 · 严格 CSP</span>
            </div>
            <div style="display:grid; grid-template-columns:1fr 1fr; gap:14px;">
              <div style="background:#F7FAF9; border:1.5px solid #D4DEDA; border-radius:14px; padding:18px;">
                <div style="font-size:21px; font-weight:800; color:#102A33; margin-bottom:6px;">Fastify API 服务</div>
                <div style="font-size:16px; color:#50676C; line-height:1.45;">经验治理 · 角色鉴权<br/>邀请制 SSE 托管网关</div>
              </div>
              <div style="background:#F7FAF9; border:1.5px solid #D4DEDA; border-radius:14px; padding:18px;">
                <div style="font-size:21px; font-weight:800; color:#102A33; margin-bottom:6px;">独立后台 Worker</div>
                <div style="font-size:16px; color:#50676C; line-height:1.45;">异步汇总命中与失配<br/>高失配自动熔断与清理</div>
              </div>
            </div>
            <div style="display:grid; grid-template-columns:1fr 1fr; gap:14px; background:#EBF9F3; border:1.5px solid #B7E4D1; border-radius:16px; padding:16px;">
              <div>
                <div style="font-size:20px; font-weight:800; color:#102A33; margin-bottom:4px;">MySQL 8.4（仅内网）</div>
                <div style="font-size:16px; color:#36585D;">候选池、不可变发布、账本、Eval</div>
              </div>
              <div style="border-left:1.5px solid #B7E4D1; padding-left:16px;">
                <div style="font-size:20px; font-weight:800; color:#102A33; margin-bottom:4px;">Redis 7.4（仅内网）</div>
                <div style="font-size:16px; color:#36585D;">单调世代缓存、防刷限流、队列</div>
              </div>
            </div>
          </div>

          <!-- Arrow 2 -->
          <div style="display:flex; flex-direction:column; justify-content:space-around; align-items:center; padding:42px 0;">
            <div style="text-align:center;">
              <svg width="72" height="22" viewBox="0 0 72 22"><path d="M6 11h58M55 4l10 7-10 7" fill="none" stroke="#08786E" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/></svg>
              <div style="font-size:14px; font-weight:800; color:#08786E; margin-top:4px;">邀请制 SSE</div>
            </div>
            <div style="text-align:center;">
              <svg width="72" height="22" viewBox="0 0 72 22"><path d="M6 11h60M15 4L5 11l10 7M57 4l10 7-10 7" fill="none" stroke="#102A33" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/></svg>
              <div style="font-size:14px; font-weight:800; color:#102A33; margin-top:4px;">RBAC / 快照</div>
            </div>
          </div>

          <!-- Right: Models + Console -->
          <div style="display:flex; flex-direction:column; justify-content:space-between; gap:20px;">
            <div style="flex:1; background:#F0FAF6; border:2px solid #08786E; border-radius:24px; padding:26px; display:flex; flex-direction:column; justify-content:center;">
              <div style="font-size:15px; font-weight:800; color:#08786E; letter-spacing:1px; margin-bottom:8px;">EXTERNAL LLMS</div>
              <div style="font-size:26px; font-weight:800; color:#102A33; margin-bottom:10px;">17 家模型服务预设</div>
              <div style="font-size:18px; color:#456166; line-height:1.5;">开箱默认 DeepSeek，兼容 OpenAI / Claude / Gemini / 通义等；密钥仅存当前会话内存</div>
            </div>
            <div style="flex:1; background:#102A33; border-radius:24px; padding:26px; display:flex; flex-direction:column; justify-content:center; color:#FFFFFF;">
              <div style="font-size:15px; font-weight:800; color:#8FF0CB; letter-spacing:1px; margin-bottom:8px;">WEB CONSOLE · PUBLIC DEMO</div>
              <div style="font-size:26px; font-weight:800; color:#FFFFFF; margin-bottom:10px;">线上控制台 /console/</div>
              <div style="font-size:18px; color:#B4CFD4; line-height:1.5;">经验审核与版本回滚 · 脱敏 Trace 瀑布图 · Harness Eval 配对对比（公开只读零 DB 查询）</div>
            </div>
          </div>
        </div>

        <!-- Bottom Evolution Timeline -->
        <div style="margin-top:26px; background:#FFFFFF; border:1.5px solid #D4DEDA; border-radius:16px; padding:16px 28px; display:grid; grid-template-columns:1fr 1fr 1fr; gap:24px;">
          <div style="display:flex; align-items:center; gap:14px;">
            <span style="background:#E0F2E9; color:#08786E; font-weight:800; font-size:16px; padding:6px 14px; border-radius:999px;">M1 · v0.0.1–v0.0.11</span>
            <span style="font-size:18px; font-weight:700; color:#102A33;">实时引导、四类核验与无密钥浮窗</span>
          </div>
          <div style="display:flex; align-items:center; gap:14px; border-left:1.5px solid #E1E8E6; padding-left:24px;">
            <span style="background:#E0F2E9; color:#08786E; font-weight:800; font-size:16px; padding:6px 14px; border-radius:999px;">M2 · v0.0.12</span>
            <span style="font-size:18px; font-weight:700; color:#102A33;">MySQL/Redis 治理、托管网关与控制台</span>
          </div>
          <div style="display:flex; align-items:center; gap:14px; border-left:1.5px solid #E1E8E6; padding-left:24px;">
            <span style="background:#102A33; color:#8FF0CB; font-weight:800; font-size:16px; padding:6px 14px; border-radius:999px;">当前 · v0.1.0</span>
            <span style="font-size:18px; font-weight:700; color:#102A33;">防刷自动治理、腾讯云上线与双语商店包</span>
          </div>
        </div>
      </div>

      ${footer(3)}
    </div>
  </section>`,

  // ==================== P04 · 第 3 幕：【现场演示 1 · M1】 ====================
  `<section class="deck-page">
    <div class="pad">
      <div class="hdr">
        <div>
          <div class="eyebrow">03 · 里程碑 M1 现场演示</div>
          <div class="title">眼见为实：真实网页上的首次实时引导</div>
          <div class="sub">现在切到浏览器现场启动 v0.1.0 扩展，验证“指得准、不代点、停得住”</div>
        </div>
        <div class="pill-live">● LIVE DEMO · M1</div>
      </div>

      <div style="display:grid; grid-template-columns: 1.35fr 0.85fr; gap:42px; flex:1; margin:30px 0 24px; align-items:center;">
        <div class="img-frame" style="height:640px; border-width:2px; border-color:#08786E; position:relative; background:#EEF4FF; padding:20px; display:flex; align-items:center; justify-content:center;">
          <img src="${IMG.demoCard}" style="width:100%; height:100%; object-fit:contain; border-radius:12px;"/>
          <div style="position:absolute; left:24px; bottom:24px; background:rgba(16,42,51,0.92); color:#FFFFFF; padding:11px 20px; border-radius:12px; font-size:17px; font-weight:700;">
            真实网页高亮示意 · 即将切换浏览器现场操作
          </div>
        </div>

        <div style="display:flex; flex-direction:column; gap:24px;">
          <div style="background:#FFFFFF; border:1.5px solid #D4DEDA; border-left:7px solid #08786E; border-radius:20px; padding:28px 30px; box-shadow:0 10px 26px rgba(16,42,51,0.04);">
            <div style="font-size:16px; font-weight:800; color:#08786E; margin-bottom:8px;">看点 01 · 自然语言起步</div>
            <div style="font-size:27px; font-weight:800; color:#102A33; margin-bottom:10px;">一句话说出目标，蓝框直指入口</div>
            <div style="font-size:19px; color:#50676C; line-height:1.5;">不依赖提前录好的固定脚本，按当前真实网页结构实时定位，屏外目标自动滚入视野。</div>
          </div>

          <div style="background:#FFFFFF; border:1.5px solid #D4DEDA; border-left:7px solid #08786E; border-radius:20px; padding:28px 30px; box-shadow:0 10px 26px rgba(16,42,51,0.04);">
            <div style="font-size:16px; font-weight:800; color:#08786E; margin-bottom:8px;">看点 02 · 人亲点 × 到达才收尾</div>
            <div style="font-size:27px; font-weight:800; color:#102A33; margin-bottom:10px;">点击后重读页面，绝不提前报完成</div>
            <div style="font-size:19px; color:#50676C; line-height:1.5;">扩展物理上绝不代点；用户点击推进后实时重查 DOM，真正到达目标状态才收尾。</div>
          </div>

          <div style="background:#102A33; border-radius:20px; padding:28px 30px; color:#FFFFFF;">
            <div style="font-size:16px; font-weight:800; color:#8FF0CB; margin-bottom:8px;">看点 03 · 随时可控零残留</div>
            <div style="font-size:27px; font-weight:800; color:#FFFFFF; margin-bottom:10px;">一键收起悬浮球 · 停止即撤蓝框</div>
            <div style="font-size:19px; color:#B4CFD4; line-height:1.5;">中途点停止或切换页面，代次令牌立刻作废迟到旧响应，不会在新页面乱画框。</div>
          </div>
        </div>
      </div>

      ${footer(4)}
    </div>
  </section>`,

  // ==================== P05 · 第 4 幕（上）：同名按钮消歧 + 四类确定性核验 ====================
  `<section class="deck-page">
    <div class="pad">
      <div class="hdr">
        <div>
          <div class="eyebrow">04 · 技术护城河（上）· 防幻觉机制</div>
          <div class="title">怎么指得准、不让大模型嘴上瞎报“已完成”？</div>
          <div class="sub">先抓关键控件，再由程序按四类确定性规则亲眼查网页真状态——模型只能提建议，扩展做裁判</div>
        </div>
        <div class="pill-dark">确定性 DOM 核验</div>
      </div>

      <div style="display:grid; grid-template-columns: 1.08fr 0.92fr; gap:40px; flex:1; margin:28px 0 22px; align-items:stretch;">
        <!-- Left: Concrete Figma Duplicate Button Visual -->
        <div style="background:#FFFFFF; border:1.5px solid #D4DEDA; border-radius:24px; padding:30px; display:flex; flex-direction:column; justify-content:space-between; box-shadow:0 12px 32px rgba(16,42,51,0.05);">
          <div>
            <div style="display:inline-block; background:#FCEEE9; color:#B45309; font-size:16px; font-weight:800; padding:6px 14px; border-radius:999px; margin-bottom:12px;">真实高频翻车场景</div>
            <div style="font-size:28px; font-weight:800; color:#102A33; margin-bottom:8px;">页面里有两个一模一样的「Export settings」</div>
            <div style="font-size:19px; color:#50676C;">用户目标：<strong>“帮我找到 Pricing Card 这张卡片的导出入口”</strong></div>
          </div>

          <svg viewBox="0 0 820 410" width="100%" style="margin:14px 0;">
            <!-- App window -->
            <rect x="8" y="8" width="804" height="394" rx="18" fill="#F4F7F6" stroke="#C8D6D2" stroke-width="2"/>
            <!-- Top toolbar -->
            <rect x="8" y="8" width="804" height="62" rx="18" fill="#102A33"/>
            <rect x="8" y="44" width="804" height="26" fill="#102A33"/>
            <text x="36" y="45" font-size="18" font-weight="700" fill="#B5D4D9">设计画布 · 页面顶部工具栏</text>
            <!-- Wrong distractor button -->
            <rect x="330" y="20" width="186" height="38" rx="9" fill="#3B2327" stroke="#F87171" stroke-width="2.5" stroke-dasharray="6 4"/>
            <text x="423" y="45" text-anchor="middle" font-size="16" font-weight="700" fill="#FCA5A5">Export settings</text>
            <!-- Red callout badge -->
            <rect x="530" y="21" width="260" height="36" rx="18" fill="#DC2626"/>
            <text x="660" y="45" text-anchor="middle" font-size="15" font-weight="800" fill="#FFFFFF">✕ 干扰项：导出整张画稿</text>

            <!-- Canvas Left Area -->
            <rect x="30" y="92" width="440" height="288" rx="14" fill="#FFFFFF" stroke="#DCE5E2" stroke-width="1.5"/>
            <rect x="64" y="130" width="150" height="190" rx="12" fill="#F8FAF9" stroke="#CBD6D3" stroke-width="1.5"/>
            <text x="139" y="162" text-anchor="middle" font-size="15" font-weight="700" fill="#64748B">Draft Cover</text>
            <!-- Selected Pricing Card -->
            <rect x="242" y="122" width="194" height="216" rx="14" fill="#EBF9F3" stroke="#08786E" stroke-width="3"/>
            <rect x="242" y="96" width="142" height="24" rx="6" fill="#08786E"/>
            <text x="313" y="113" text-anchor="middle" font-size="13" font-weight="800" fill="#FFFFFF">已选中 · Pricing Card</text>
            <text x="339" y="168" text-anchor="middle" font-size="19" font-weight="800" fill="#102A33">Pricing Card</text>
            <rect x="268" y="190" width="142" height="14" rx="7" fill="#B7E4D1"/>
            <rect x="268" y="218" width="110" height="14" rx="7" fill="#D4EDE3"/>
            <rect x="268" y="264" width="142" height="44" rx="10" fill="#08786E"/>
            <text x="339" y="292" text-anchor="middle" font-size="16" font-weight="700" fill="#FFFFFF">¥99 / 月</text>

            <!-- Right Inspector Panel -->
            <rect x="492" y="92" width="298" height="288" rx="14" fill="#FFFFFF" stroke="#08786E" stroke-width="2"/>
            <rect x="492" y="92" width="298" height="44" rx="14" fill="#E0F2E9"/>
            <text x="514" y="120" font-size="17" font-weight="800" fill="#08786E">属性栏：Pricing Card</text>
            <rect x="514" y="156" width="254" height="28" rx="8" fill="#F1F5F4"/>
            <rect x="514" y="198" width="190" height="28" rx="8" fill="#F1F5F4"/>
            <!-- Correct highlighted target -->
            <rect x="510" y="248" width="262" height="62" rx="14" fill="rgba(143,240,203,0.28)" stroke="#08786E" stroke-width="3.5"/>
            <rect x="520" y="258" width="242" height="42" rx="9" fill="#08786E"/>
            <text x="641" y="285" text-anchor="middle" font-size="17" font-weight="800" fill="#FFFFFF">✓ Export settings</text>
            <text x="641" y="346" text-anchor="middle" font-size="15" font-weight="800" fill="#08786E">先验标题归属，再自动滚入高亮</text>
          </svg>

          <div style="background:#F2F8F6; border-radius:14px; padding:14px 20px; font-size:18px; color:#234B4E; font-weight:700;">
            结果：只亮卡片入口，绝不误选整页按钮；若栏内出现两个同名入口则主动拦截，<strong>0 误报完成</strong>。
          </div>
        </div>

        <!-- Right: 4 Deterministic Verification Rules -->
        <div style="display:flex; flex-direction:column; justify-content:space-between; gap:18px;">
          <div style="background:#102A33; color:#FFFFFF; border-radius:20px; padding:22px 28px;">
            <div style="font-size:16px; font-weight:800; color:#8FF0CB; margin-bottom:6px;">核心原则 · 裁判与选手分离</div>
            <div style="font-size:23px; font-weight:800; line-height:1.4;">大模型负责“思考下一步”，<br/>扩展程序负责“按确定性规则判定完成”</div>
          </div>

          <div style="flex:1; display:grid; grid-template-rows:repeat(4, 1fr); gap:14px;">
            <div style="background:#FFFFFF; border:1.5px solid #D4DEDA; border-radius:18px; padding:18px 24px; display:flex; align-items:center; gap:20px;">
              <div style="width:52px; height:52px; border-radius:14px; background:#E0F2E9; color:#08786E; font-size:24px; font-weight:900; display:flex; align-items:center; justify-content:center; flex-shrink:0;">1</div>
              <div>
                <div style="font-size:22px; font-weight:800; color:#102A33; margin-bottom:4px;">找入口核验（防指错同名按钮）</div>
                <div style="font-size:17px; color:#50676C;">必须唯一命中目标对象所属区域的真实可点击控件，不能只亮区域标题。</div>
              </div>
            </div>

            <div style="background:#FFFFFF; border:1.5px solid #D4DEDA; border-radius:18px; padding:18px 24px; display:flex; align-items:center; gap:20px;">
              <div style="width:52px; height:52px; border-radius:14px; background:#E0F2E9; color:#08786E; font-size:24px; font-weight:900; display:flex; align-items:center; justify-content:center; flex-shrink:0;">2</div>
              <div>
                <div style="font-size:22px; font-weight:800; color:#102A33; margin-bottom:4px;">到界面核验（防列表标题冒充详情页）</div>
                <div style="font-size:17px; color:#50676C;">必须同时校验详情页标识与同内容区正文证据，仅看到链接继续指路。</div>
              </div>
            </div>

            <div style="background:#FFFFFF; border:1.5px solid #D4DEDA; border-radius:18px; padding:18px 24px; display:flex; align-items:center; gap:20px;">
              <div style="width:52px; height:52px; border-radius:14px; background:#E0F2E9; color:#08786E; font-size:24px; font-weight:900; display:flex; align-items:center; justify-content:center; flex-shrink:0;">3</div>
              <div>
                <div style="font-size:22px; font-weight:800; color:#102A33; margin-bottom:4px;">设置生效核验（防只展开菜单就收尾）</div>
                <div style="font-size:17px; color:#50676C;">实查单选框选中态、主题切换或正文实测字号真正变化后才算完成。</div>
              </div>
            </div>

            <div style="background:#FFFFFF; border:1.5px solid #D4DEDA; border-radius:18px; padding:18px 24px; display:flex; align-items:center; gap:20px;">
              <div style="width:52px; height:52px; border-radius:14px; background:#102A33; color:#8FF0CB; font-size:24px; font-weight:900; display:flex; align-items:center; justify-content:center; flex-shrink:0;">4</div>
              <div>
                <div style="font-size:22px; font-weight:800; color:#102A33; margin-bottom:4px;">网页外结果确认（如文件已下载到电脑）</div>
                <div style="font-size:17px; color:#50676C;">浏览器看不到的结果绝不瞎猜，明确列出已核对项并请用户亲眼确认。</div>
              </div>
            </div>
          </div>
        </div>
      </div>

      ${footer(5)}
    </div>
  </section>`,

  // ==================== P06 · 第 4 幕（下）：核心双闭环（Nano Banana 定制图） ====================
  `<section class="deck-page" style="background:#F7F6F1;">
    <div style="width:100%; height:100%; display:flex; flex-direction:column; justify-content:space-between; padding:12px 48px 34px;">
      <div style="flex:1; display:flex; align-items:center; justify-content:center; overflow:hidden;">
        <img src="${IMG.act4DualLoop}" style="max-width:100%; max-height:940px; width:auto; height:auto; object-fit:contain; border-radius:16px;"/>
      </div>
      <div style="padding: 0 36px;">
        ${footer(6, false, 'WebGuide AI · ADR-002 / ADR-004：候选池隔离 × 3 独立来源防刷晋升 × 乐观锁回滚')}
      </div>
    </div>
  </section>`,

  // ==================== P07 · 第 5 幕：【现场演示 2 · M2】线上控制台三视图 ====================
  `<section class="deck-page">
    <div class="pad">
      <div class="hdr">
        <div>
          <div class="eyebrow">05 · 里程碑 M2 现场演示</div>
          <div class="title">看见“越用越聪明”：经验复用与线上治理控制台</div>
          <div class="sub">公网实时可访问 webguide.chuzhitairan.com/console/ —— 公开演示物理零数据库查询，登录后可审核发布与回滚</div>
        </div>
        <div class="pill-live">● LIVE DEMO · M2</div>
      </div>

      <div style="display:grid; grid-template-columns: 1fr 1fr 1fr; gap:28px; flex:1; margin:28px 0 22px; align-items:stretch;">
        <!-- Card 1: Governance -->
        <div style="background:#FFFFFF; border:1.5px solid #D4DEDA; border-radius:22px; padding:22px; display:flex; flex-direction:column; justify-content:space-between; box-shadow:0 12px 30px rgba(16,42,51,0.05);">
          <div>
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:14px;">
              <span style="background:#E0F2E9; color:#08786E; font-size:15px; font-weight:800; padding:5px 14px; border-radius:999px;">视图 1 · 经验治理</span>
              <span style="font-size:15px; color:#5E757A; font-weight:700;">维护者 / 管理员分权</span>
            </div>
            <div class="img-frame" style="height:410px; border-radius:14px; margin-bottom:18px; background:#F8FAFC;">
              <img src="${IMG.consoleGov}" style="object-fit:contain; object-position:top center;"/>
            </div>
          </div>
          <div>
            <div style="font-size:23px; font-weight:800; color:#102A33; margin-bottom:6px;">目录世代、审核发布与一键回滚</div>
            <div style="font-size:17px; color:#50676C; line-height:1.45;">乐观锁防多人覆盖（冲突返回 409），回滚生成新世代且自动排除已停用条目。</div>
          </div>
        </div>

        <!-- Card 2: Agent Trace -->
        <div style="background:#FFFFFF; border:1.5px solid #D4DEDA; border-radius:22px; padding:22px; display:flex; flex-direction:column; justify-content:space-between; box-shadow:0 12px 30px rgba(16,42,51,0.05);">
          <div>
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:14px;">
              <span style="background:#E0F2E9; color:#08786E; font-size:15px; font-weight:800; padding:5px 14px; border-radius:999px;">视图 2 · Agent Trace</span>
              <span style="font-size:15px; color:#5E757A; font-weight:700;">端云脱敏时间轴</span>
            </div>
            <div class="img-frame" style="height:410px; border-radius:14px; margin-bottom:18px; background:#F8FAFC;">
              <img src="${IMG.consoleTrace}" style="object-fit:contain; object-position:top center;"/>
            </div>
          </div>
          <div>
            <div style="font-size:23px; font-weight:800; color:#102A33; margin-bottom:6px;">每一毫秒花在哪，瀑布图一目了然</div>
            <div style="font-size:17px; color:#50676C; line-height:1.45;">仅传阶段枚举与耗时、绝不上传网页正文，拼接端侧 DOM 核验与云端模型账本。</div>
          </div>
        </div>

        <!-- Card 3: Harness Eval -->
        <div style="background:linear-gradient(180deg, #FFFFFF 0%, #EFFBF6 100%); border:2.5px solid #08786E; border-radius:22px; padding:22px; display:flex; flex-direction:column; justify-content:space-between; box-shadow:0 16px 38px rgba(8,120,110,0.12);">
          <div>
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:14px;">
              <span style="background:#102A33; color:#8FF0CB; font-size:15px; font-weight:800; padding:5px 14px; border-radius:999px;">视图 3 · Harness Eval</span>
              <span style="font-size:15px; color:#08786E; font-weight:800;">调用 2 次 → 0 次</span>
            </div>
            <div class="img-frame" style="height:410px; border-radius:14px; margin-bottom:18px; border-color:#B7E4D1; background:#F8FAFC;">
              <img src="${IMG.consoleEval}" style="object-fit:contain; object-position:top center;"/>
            </div>
          </div>
          <div>
            <div style="font-size:23px; font-weight:800; color:#08786E; margin-bottom:6px;">同条件配对：复用经验 0 次模型调用</div>
            <div style="font-size:17px; color:#234B4E; line-height:1.45;">把“扩展自报完成”与“真实 DOM 真值”分开记账，用可复现基准验证经验收益。</div>
          </div>
        </div>
      </div>

      ${footer(7)}
    </div>
  </section>`,

  // ==================== P08 · 第 6 幕：【现场演示 3 · 非功能验证】数据可视化看板 ====================
  `<section class="deck-page">
    <div class="pad">
      <div class="hdr">
        <div>
          <div class="eyebrow">06 · 非功能需求现场验证（性能 · 可靠性 · 安全）</div>
          <div class="title">用真工具和真数据说话：高并发、零误报与权限隔离</div>
          <div class="sub">现场终端实跑自动化评测与 401 权限拦截，并如实说明离线基准与在线观测的边界</div>
        </div>
        <div class="pill-live">● LIVE TEST · 非功能验证</div>
      </div>

      <div style="display:grid; grid-template-columns: 1.06fr 0.94fr; gap:36px; flex:1; margin:26px 0 20px; align-items:stretch;">
        <!-- Left: 4000-concurrency Benchmark Bar Charts -->
        <div style="background:#FFFFFF; border:1.5px solid #D4DEDA; border-radius:24px; padding:30px 32px; display:flex; flex-direction:column; justify-content:space-between; box-shadow:0 12px 30px rgba(16,42,51,0.05);">
          <div style="display:flex; justify-content:space-between; align-items:center;">
            <div>
              <div style="font-size:16px; font-weight:800; color:#08786E; margin-bottom:4px;">性能实测 · 4,000 次 16 路并发读压测（100 站点）</div>
              <div style="font-size:26px; font-weight:800; color:#102A33;">Redis 单调世代缓存：扛住热读洪峰</div>
            </div>
            <span style="background:#E0F2E9; color:#08786E; font-size:15px; font-weight:800; padding:6px 14px; border-radius:999px;">ADR-002 实测</span>
          </div>

          <svg viewBox="0 0 800 410" width="100%" style="margin:8px 0;">
            <!-- Chart 1: MySQL Queries -->
            <text x="190" y="28" text-anchor="middle" font-size="20" font-weight="800" fill="#102A33">MySQL 实际查询次数</text>
            <line x1="40" y1="330" x2="340" y2="330" stroke="#CBD6D3" stroke-width="2"/>
            <!-- Bar 1A: 4000 -->
            <rect x="75" y="94" width="96" height="236" rx="12" fill="#94A8AD"/>
            <text x="123" y="80" text-anchor="middle" font-size="24" font-weight="900" fill="#50676C">4,000</text>
            <text x="123" y="362" text-anchor="middle" font-size="16" font-weight="700" fill="#50676C">MySQL 直读</text>
            <!-- Bar 1B: 75 -->
            <rect x="210" y="312" width="96" height="18" rx="6" fill="#08786E"/>
            <text x="258" y="298" text-anchor="middle" font-size="28" font-weight="900" fill="#08786E">75 次</text>
            <rect x="196" y="224" width="124" height="36" rx="18" fill="#102A33"/>
            <text x="258" y="248" text-anchor="middle" font-size="17" font-weight="800" fill="#8FF0CB">↓ 98.1%</text>
            <text x="258" y="362" text-anchor="middle" font-size="16" font-weight="800" fill="#08786E">Redis + MySQL</text>

            <!-- Divider -->
            <line x1="400" y1="20" x2="400" y2="380" stroke="#E1E8E6" stroke-width="2" stroke-dasharray="6 6"/>

            <!-- Chart 2: P95 Latency -->
            <text x="605" y="28" text-anchor="middle" font-size="20" font-weight="800" fill="#102A33">P95 读取延迟 (ms)</text>
            <line x1="455" y1="330" x2="755" y2="330" stroke="#CBD6D3" stroke-width="2"/>
            <!-- Bar 2A: 66.44 ms -->
            <rect x="490" y="106" width="96" height="224" rx="12" fill="#94A8AD"/>
            <text x="538" y="92" text-anchor="middle" font-size="24" font-weight="900" fill="#50676C">66.44</text>
            <text x="538" y="362" text-anchor="middle" font-size="16" font-weight="700" fill="#50676C">MySQL 直读</text>
            <!-- Bar 2B: 10.76 ms -->
            <rect x="625" y="290" width="96" height="40" rx="10" fill="#08786E"/>
            <text x="673" y="276" text-anchor="middle" font-size="28" font-weight="900" fill="#08786E">10.76</text>
            <rect x="611" y="202" width="124" height="36" rx="18" fill="#102A33"/>
            <text x="673" y="226" text-anchor="middle" font-size="17" font-weight="800" fill="#8FF0CB">↓ 83.8%</text>
            <text x="673" y="362" text-anchor="middle" font-size="16" font-weight="800" fill="#08786E">Redis + MySQL</text>
          </svg>

          <div style="background:#F4F8F7; border-radius:14px; padding:14px 20px; font-size:17px; color:#385459; display:flex; justify-content:space-between;">
            <span>• 1,000 站点长尾：MySQL 查询降至 <strong>516 次</strong>，P95 降至 <strong>40.12 ms</strong></span>
            <span>• QPS <strong>852 → 2,794</strong>（3.3×）</span>
          </div>
        </div>

        <!-- Right: Eval KPIs + Live Security / Honesty Box -->
        <div style="display:flex; flex-direction:column; gap:24px;">
          <!-- Top: Eval KPI Card -->
          <div style="background:#FFFFFF; border:2px solid #08786E; border-radius:24px; padding:28px 30px; box-shadow:0 12px 30px rgba(8,120,110,0.08);">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:20px;">
              <div style="font-size:23px; font-weight:800; color:#102A33;">可靠性实测 · 30 次独立真值 Eval</div>
              <span style="background:#E0F2E9; color:#08786E; font-size:14px; font-weight:800; padding:5px 12px; border-radius:999px;">v0.1.0 · 2026-12-28</span>
            </div>
            <div style="display:grid; grid-template-columns:1fr 1fr 1fr; gap:16px; margin-bottom:20px;">
              <div style="background:#F2FAF7; border-radius:16px; padding:18px 14px; text-align:center;">
                <div style="font-size:40px; font-weight:900; color:#08786E; line-height:1.1;">24 / 24</div>
                <div style="font-size:16px; font-weight:700; color:#35565B; margin-top:8px;">正例真实完成</div>
              </div>
              <div style="background:#F2FAF7; border-radius:16px; padding:18px 14px; text-align:center;">
                <div style="font-size:40px; font-weight:900; color:#08786E; line-height:1.1;">0 / 6</div>
                <div style="font-size:16px; font-weight:700; color:#35565B; margin-top:8px;">反例误收尾率</div>
              </div>
              <div style="background:#102A33; border-radius:16px; padding:18px 14px; text-align:center;">
                <div style="font-size:40px; font-weight:900; color:#8FF0CB; line-height:1.1;">2 → 0</div>
                <div style="font-size:16px; font-weight:700; color:#C4DDE1; margin-top:8px;">复用模型调用</div>
              </div>
            </div>
            <div style="background:#102A33; color:#8FF0CB; font-family:Consolas, monospace; font-size:16px; padding:13px 18px; border-radius:12px;">
              $ node scripts/run-eval.mjs --suite benchmark --output tmp/demo-eval.json
            </div>
          </div>

          <!-- Bottom: Security + Online + Honest Boundary -->
          <div style="flex:1; background:#FFFFFF; border:1.5px solid #D4DEDA; border-radius:24px; padding:26px 30px; display:flex; flex-direction:column; justify-content:space-between;">
            <div style="font-size:23px; font-weight:800; color:#102A33;">安全权限实测 & 诚实口径声明</div>
            <div style="display:grid; grid-template-columns:1fr 1fr; gap:14px; margin:14px 0;">
              <div style="background:#F6F8F7; border-radius:14px; padding:15px 18px;">
                <div style="font-size:15px; font-weight:800; color:#08786E; margin-bottom:4px;">权限隔离（现场 curl 实测）</div>
                <div style="font-size:17px; color:#102A33; font-weight:700;">未登录管理接口拦截 <span style="color:#B45309;">401</span><br/>公开演示物理 <span style="color:#08786E;">0 次</span> DB 查询</div>
              </div>
              <div style="background:#F6F8F7; border-radius:14px; padding:15px 18px;">
                <div style="font-size:15px; font-weight:800; color:#08786E; margin-bottom:4px;">线上 Edge 真机托管实测</div>
                <div style="font-size:17px; color:#102A33; font-weight:700;">正常引导 <strong>774 ms</strong> 完成<br/>主动中止 <strong>568 ms</strong> 取消上游</div>
              </div>
            </div>
            <div style="background:#FFF9EE; border:1.5px solid #F2D29B; border-radius:14px; padding:14px 18px; font-size:16px; color:#8A4B08; line-height:1.45;">
              <strong>诚实说明：</strong>离线 Eval 用固定模型桩剥离网络波动，不拿离线耗时冒充在线耗时；托管网关向模型上游尚采用整包响应，<strong>真实首 Token 耗时（TTFT）</strong>留待后续流式升级后实测。
            </div>
          </div>
        </div>
      </div>

      ${footer(8)}
    </div>
  </section>`,

  // ==================== P09 · 第 7 幕：工程底盘、ADR 与人机协作 ====================
  `<section class="deck-page">
    <div class="pad">
      <div class="hdr">
        <div>
          <div class="eyebrow">07 · 工程规范、架构留痕与人机协作</div>
          <div class="title">全流程可追溯、自动化把关、人守关键关卡</div>
          <div class="sub">所有文档、23 条故事追溯链、4 篇 ADR、测试报告与《AI 使用报告》均已在仓库首页一键可查</div>
        </div>
        <div class="pill-dark">完整文档链 · CI 全绿</div>
      </div>

      <div style="display:grid; grid-template-columns: 1fr 1fr 1fr; gap:30px; flex:1; margin:30px 0 24px;">
        <!-- Col 1: Automated CI/CD -->
        <div style="background:#FFFFFF; border:1.5px solid #D4DEDA; border-radius:24px; padding:32px; display:flex; flex-direction:column; justify-content:space-between; box-shadow:0 12px 28px rgba(16,42,51,0.04);">
          <div>
            <div style="display:inline-block; background:#E0F2E9; color:#08786E; font-size:16px; font-weight:800; padding:6px 16px; border-radius:999px; margin-bottom:20px;">01 · 四层自动化门禁与 CD</div>
            <div style="display:grid; grid-template-columns:1fr 1fr; gap:14px; margin-bottom:24px;">
              <div style="background:#F2FAF7; border-radius:16px; padding:20px 14px; text-align:center;">
                <div style="font-size:38px; font-weight:900; color:#08786E;">248</div>
                <div style="font-size:16px; font-weight:700; color:#35565B; margin-top:6px;">Vitest 单测 & 库集成</div>
              </div>
              <div style="background:#F2FAF7; border-radius:16px; padding:20px 14px; text-align:center;">
                <div style="font-size:38px; font-weight:900; color:#08786E;">141</div>
                <div style="font-size:16px; font-weight:700; color:#35565B; margin-top:6px;">Chromium MV3 E2E</div>
              </div>
            </div>
            <div style="font-size:20px; color:#2D4349; line-height:1.65;">
              • PR 合并前强制通过类型、Lint、单测、库集成与真实浏览器回归<br/>
              • 主线按改动路径自动部署腾讯云，并支持一键滚动回退（N / N-1）<br/>
              • 已迭代发布 <strong>13 个软件 Release</strong>
            </div>
          </div>
          <div style="border-top:1px solid #E1E8E6; padding-top:16px; font-size:16px; font-weight:700; color:#08786E;">
            依据：docs/course/测试报告.md · GitHub Actions
          </div>
        </div>

        <!-- Col 2: Traceability & ADRs -->
        <div style="background:#FFFFFF; border:1.5px solid #D4DEDA; border-radius:24px; padding:32px; display:flex; flex-direction:column; justify-content:space-between; box-shadow:0 12px 28px rgba(16,42,51,0.04);">
          <div>
            <div style="display:inline-block; background:#E0F2E9; color:#08786E; font-size:16px; font-weight:800; padding:6px 16px; border-radius:999px; margin-bottom:20px;">02 · 全链追溯与 4 篇 ADR</div>
            <div style="background:#102A33; color:#FFFFFF; border-radius:16px; padding:18px 22px; margin-bottom:22px; display:flex; justify-content:space-between; align-items:center;">
              <span style="font-size:20px; font-weight:800;">23 / 23 用户故事</span>
              <span style="font-size:16px; font-weight:800; color:#8FF0CB;">需求↔模型↔PR↔测试全通</span>
            </div>
            <div style="font-size:19px; color:#2D4349; line-height:1.68;">
              • <strong>ADR-001</strong>：三层拆包 + 无密钥浮窗防伪造<br/>
              • <strong>ADR-002</strong>：MySQL + 单机 Redis 缓存背压与托管边界<br/>
              • <strong>ADR-003</strong>：零 DB 静态公开演示与独立真值 Eval<br/>
              • <strong>ADR-004</strong>：候选池与发布目录分离 + 防刷自动晋升
            </div>
          </div>
          <div style="border-top:1px solid #E1E8E6; padding-top:16px; font-size:16px; font-weight:700; color:#08786E;">
            依据：docs/course/追溯矩阵-终版.md · docs/adr/
          </div>
        </div>

        <!-- Col 3: Human-in-the-loop AI Governance -->
        <div style="background:linear-gradient(180deg, #FFFFFF 0%, #F1FBF7 100%); border:2px solid #08786E; border-radius:24px; padding:32px; display:flex; flex-direction:column; justify-content:space-between; box-shadow:0 14px 34px rgba(8,120,110,0.09);">
          <div>
            <div style="display:inline-block; background:#102A33; color:#8FF0CB; font-size:16px; font-weight:800; padding:6px 16px; border-radius:999px; margin-bottom:20px;">03 · 人守关卡的 AI 协作实证</div>
            <div style="font-size:21px; font-weight:800; color:#102A33; margin-bottom:16px;">AI 辅助提效，关键决策全部由人拍板与纠偏：</div>
            <div style="display:flex; flex-direction:column; gap:14px;">
              <div style="background:#FFFFFF; border:1px solid #CBE4DA; border-radius:14px; padding:14px 18px;">
                <div style="font-size:17px; font-weight:800; color:#08786E;">① 拒绝“统一代调服务”建议</div>
                <div style="font-size:16px; color:#456166; margin-top:3px;">拍板默认自带 Key 扩展直连，降门槛护隐私（DC03）</div>
              </div>
              <div style="background:#FFFFFF; border:1px solid #CBE4DA; border-radius:14px; padding:14px 18px;">
                <div style="font-size:17px; font-weight:800; color:#08786E;">② 拍板清除 AI 残留历史包袱</div>
                <div style="font-size:16px; color:#456166; margin-top:3px;">彻底移除 SQLite 与废弃 v1 兼容层（PR #93 / #98）</div>
              </div>
              <div style="background:#FFFFFF; border:1px solid #CBE4DA; border-radius:14px; padding:14px 18px;">
                <div style="font-size:17px; font-weight:800; color:#08786E;">③ 突破纯人工审核局限</div>
                <div style="font-size:16px; color:#456166; margin-top:3px;">推动落地 3 独立来源防刷自动晋升与熔断（PR #103）</div>
              </div>
            </div>
          </div>
          <div style="border-top:1px solid #CBE4DA; padding-top:16px; font-size:16px; font-weight:700; color:#08786E;">
            依据：docs/course/AI使用报告.md（完整 4 案例）
          </div>
        </div>
      </div>

      ${footer(9)}
    </div>
  </section>`,

  // ==================== P10 · 总结与致谢（深青收束） ====================
  `<section class="deck-page dark">
    <div class="pad" style="padding: 80px 96px 52px;">
      <div style="display:inline-flex; align-items:center; gap:10px; align-self:flex-start; background:rgba(143,240,203,0.14); border:1px solid rgba(143,240,203,0.35); color:#8FF0CB; padding:9px 20px; border-radius:999px; font-size:17px; font-weight:700;">
        WebGuide AI · 总结与后续演进
      </div>

      <div style="flex:1; display:flex; flex-direction:column; justify-content:center; gap:44px; margin: 24px 0;">
        <div>
          <div style="font-size:62px; font-weight:900; line-height:1.18; color:#FFFFFF; margin-bottom:20px;">
            让复杂网页操作<span style="color:#8FF0CB;">看得见、可核验、能进化</span>
          </div>
          <div style="font-size:25px; color:#B5D4D9;">
            当前 <strong style="color:#FFFFFF;">v0.1.0</strong> 已稳定上线腾讯云、Edge 商店双语包已备妥，封存前将正式发布 <strong style="color:#8FF0CB;">v1.0.0</strong>
          </div>
        </div>

        <div style="display:grid; grid-template-columns: 1fr 1fr; gap:32px;">
          <div style="background:rgba(255,255,255,0.07); border:1px solid rgba(255,255,255,0.16); border-radius:22px; padding:30px 34px;">
            <div style="font-size:17px; font-weight:800; color:#8FF0CB; letter-spacing:1px; margin-bottom:14px;">坦诚的下一步改进方向</div>
            <div style="font-size:21px; color:#E4F2F0; line-height:1.75;">
              1. 扩大普通用户与维护者账号的生产环境 OAuth 权限抽查<br/>
              2. 托管网关接入模型流式上游，补齐真实首 Token 耗时（TTFT）监控
            </div>
          </div>

          <div style="background:rgba(143,240,203,0.10); border:1.5px solid rgba(143,240,203,0.35); border-radius:22px; padding:30px 34px;">
            <div style="font-size:17px; font-weight:800; color:#8FF0CB; letter-spacing:1px; margin-bottom:14px;">在线访问与仓库核查入口</div>
            <div style="font-size:20px; color:#FFFFFF; line-height:1.85; font-family:Consolas, 'Microsoft YaHei', monospace;">
              产品官网：https://webguide.chuzhitairan.com/<br/>
              线上控制台：https://webguide.chuzhitairan.com/console/<br/>
              项目仓库：https://github.com/chuzhitairan/webguide-ai
            </div>
          </div>
        </div>

        <div style="font-size:44px; font-weight:800; color:#8FF0CB; margin-top:6px;">
          感谢各位老师与同学聆听 · 欢迎提问！
        </div>
      </div>

      ${footer(10, true, 'WebGuide AI 五人小组 · 20 分钟答辩（12 分钟演示 + 8 分钟问答）')}
    </div>
  </section>`,
];

async function build() {
  const browser = await chromium.launch({ channel: 'chromium' });
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });

  // 1. Render each slide to crisp 1920x1080 PNG for visual inspection & PPTX embedding
  const slidePngs = [];
  for (let i = 0; i < SLIDES.length; i++) {
    const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>${BASE_CSS}</style></head><body>${SLIDES[i]}</body></html>`;
    await page.setContent(html, { waitUntil: 'load' });
    const pngPath = path.join(TMP_SLIDES_DIR, `slide-${String(i + 1).padStart(2, '0')}.png`);
    await page.screenshot({ path: pngPath, type: 'png' });
    slidePngs.push(pngPath);
    console.log(`Rendered slide ${i + 1}/10 -> ${pngPath}`);
  }

  // 2. Render combined crisp 16:9 multi-page PDF directly from Chromium
  const combinedHtml = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>${BASE_CSS}</style></head><body>${SLIDES.join('\n')}</body></html>`;
  await page.setContent(combinedHtml, { waitUntil: 'load' });
  const pdfPath = path.join(OUT_DIR, 'WebGuideAI-期末答辩.pdf');
  await page.pdf({
    path: pdfPath,
    width: '1920px',
    height: '1080px',
    printBackground: true,
    margin: { top: 0, right: 0, bottom: 0, left: 0 },
  });
  console.log(`Generated PDF -> ${pdfPath}`);

  // 3. Generate 2x5 contact sheet 全页预览.png
  const thumbs = slidePngs.map((p, idx) => {
    const uri = `data:image/png;base64,${fs.readFileSync(p).toString('base64')}`;
    return `<div class="cell"><div class="lbl">P${String(idx + 1).padStart(2, '0')}</div><img src="${uri}"/></div>`;
  }).join('');
  const previewPage = await browser.newPage({ viewport: { width: 2200, height: 1120 }, deviceScaleFactor: 1 });
  await previewPage.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { background: #102A33; padding: 36px; font-family: "Microsoft YaHei", sans-serif; }
    .title { color: #FFFFFF; font-size: 28px; font-weight: 800; margin-bottom: 24px; display:flex; justify-content:space-between; }
    .title span { color: #8FF0CB; font-size: 18px; font-weight: 600; }
    .grid { display: grid; grid-template-columns: repeat(5, 1fr); gap: 20px; }
    .cell { position: relative; border-radius: 10px; overflow: hidden; border: 2px solid #2A525F; background: #F7F6F1; }
    .cell img { display: block; width: 100%; aspect-ratio: 16/9; }
    .lbl { position: absolute; top: 8px; left: 8px; background: rgba(16,42,51,0.88); color: #8FF0CB; font-size: 14px; font-weight: 800; padding: 3px 10px; border-radius: 999px; }
  </style></head><body>
    <div class="title">WebGuide AI 期末答辩幻灯片 · 全页预览（10 页 · 16:9）<span>v0.1.0 · 2026-12-28</span></div>
    <div class="grid">${thumbs}</div>
  </body></html>`, { waitUntil: 'load' });
  const previewPath = path.join(OUT_DIR, '全页预览.png');
  await previewPage.screenshot({ path: previewPath, type: 'png', fullPage: true });
  console.log(`Generated contact sheet -> ${previewPath}`);

  await browser.close();

  // 4. Build genuine 16:9 PowerPoint (.pptx) with embedded lossless 1920x1080 slides + full speaker notes
  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_WIDE'; // 13.333 x 7.5 in (16:9)
  pptx.author = 'WebGuide AI Team';
  pptx.title = 'WebGuide AI 期末答辩';
  pptx.subject = '软件工程课程设计期末答辩演示文稿';

  for (let i = 0; i < slidePngs.length; i++) {
    const slide = pptx.addSlide();
    slide.addImage({
      path: slidePngs[i],
      x: 0,
      y: 0,
      w: '100%',
      h: '100%',
    });
    slide.addNotes(SPEAKER_NOTES[i] ?? '');
  }

  const pptxPath = path.join(OUT_DIR, 'WebGuideAI-期末答辩.pptx');
  await pptx.writeFile({ fileName: pptxPath });
  console.log(`Generated PPTX -> ${pptxPath}`);
}

build().catch((err) => {
  console.error(err);
  process.exit(1);
});
