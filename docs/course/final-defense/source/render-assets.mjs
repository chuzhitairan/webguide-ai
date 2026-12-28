/**
 * WebGuide AI 期末答辩原生 PPTX 矢量图标与插画渲染器
 *
 * 作用：
 *   把定制的精细 SVG 矢量图标、品牌徽标、深蓝渐变封面底图，以及 P02 的三幅扁平线稿小插画，
 *   通过无头 Chromium 以 3× 高分透明 PNG 渲染到 source/assets/kit/ 目录，
 *   供原生可编辑 pptxgenjs 构建脚本（build.mjs）嵌入，彻底消除 AI 栅格大图模糊问题。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../../../../');
const KIT_DIR = path.join(__dirname, 'assets', 'kit');
fs.mkdirSync(KIT_DIR, { recursive: true });

const requireRepo = createRequire(path.join(REPO_ROOT, 'package.json'));
const { chromium } = requireRepo('playwright');

// Guizang Style A 品牌校准温润瓷白靛蓝令牌（由 gz-theme.mjs brand "#1949DA" --family magazine 生成）
const T = {
  ink: '#0C1936',
  muted: '#5A6680',
  line: '#CED1DA',
  lineDark: '#9CA6BA',
  paper: '#EDEEF2',
  surface: '#FFFFFF',
  blue: '#3B5AA1',
  blueDeep: '#2C4682',
  bluePale: '#E4EAF6',
  brand: '#1745CA',
  markBack: '#A9C4FF',
  markFront: '#EDF4FF',
  success: '#2E6B4F',
  successBg: '#EBF5F0',
  successLine: '#BFD9CC',
  attention: '#8B561E',
  attentionBg: '#FFF5E6',
  attentionLine: '#EAD6B8',
};

const ASSETS = [
  // 1. 官方品牌徽标（同源 website/favicon.svg）
  {
    name: 'brand-mark.png',
    width: 128,
    height: 128,
    scale: 3,
    transparent: true,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="128" height="128">
      <rect width="64" height="64" rx="18" fill="${T.brand}"/>
      <rect x="14" y="28" width="22" height="22" rx="6.5" fill="${T.markBack}"/>
      <rect x="28" y="14" width="22" height="22" rx="6.5" fill="${T.markFront}"/>
    </svg>`,
  },

  // 2. 深海蓝封面/尾页背景（细腻柔和的品牌径向光晕，用于 WG_DARK_BOOKEND 版式底图）
  {
    name: 'dark-bookend-bg.png',
    width: 1920,
    height: 1080,
    scale: 1,
    transparent: false,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080" width="1920" height="1080">
      <defs>
        <radialGradient id="g1" cx="84%" cy="16%" r="48%">
          <stop offset="0%" stop-color="#1949DA" stop-opacity="0.34"/>
          <stop offset="100%" stop-color="#152139" stop-opacity="0"/>
        </radialGradient>
        <radialGradient id="g2" cx="10%" cy="90%" r="46%">
          <stop offset="0%" stop-color="#275BE8" stop-opacity="0.24"/>
          <stop offset="100%" stop-color="#152139" stop-opacity="0"/>
        </radialGradient>
        <pattern id="dots" width="36" height="36" patternUnits="userSpaceOnUse">
          <circle cx="2" cy="2" r="1.2" fill="#A9C4FF" fill-opacity="0.10"/>
        </pattern>
      </defs>
      <rect width="1920" height="1080" fill="${T.ink}"/>
      <rect width="1920" height="1080" fill="url(#g1)"/>
      <rect width="1920" height="1080" fill="url(#g2)"/>
      <rect width="1920" height="1080" fill="url(#dots)"/>
    </svg>`,
  },

  // ==================== P02 三栏对比：顶部图标 ====================
  {
    name: 'p02-head-chat.png',
    width: 64,
    height: 64,
    scale: 3,
    transparent: true,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" width="64" height="64" fill="none">
      <path d="M8 12C8 9.8 9.8 8 12 8H36C38.2 8 40 9.8 40 12V28C40 30.2 38.2 32 36 32H21L13 39V32H12C9.8 32 8 30.2 8 28V12Z" stroke="${T.muted}" stroke-width="2.8" stroke-linejoin="round" fill="${T.paper}"/>
      <circle cx="17.5" cy="20" r="2.2" fill="${T.muted}"/>
      <circle cx="24" cy="20" r="2.2" fill="${T.muted}"/>
      <circle cx="30.5" cy="20" r="2.2" fill="${T.muted}"/>
    </svg>`,
  },
  {
    name: 'p02-head-agent.png',
    width: 64,
    height: 64,
    scale: 3,
    transparent: true,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" width="64" height="64" fill="none">
      <path d="M11 9L17 31L22 25L29 32L32.5 28.5L25.5 21.5L31.5 16.5L11 9Z" fill="${T.paper}" stroke="${T.muted}" stroke-width="2.6" stroke-linejoin="round"/>
      <path d="M33 24L40 27V33C40 37.2 37 40.3 33 41.5C29 40.3 26 37.2 26 33V27L33 24Z" fill="${T.bluePale}" stroke="${T.muted}" stroke-width="2.4" stroke-linejoin="round"/>
      <path d="M30.5 33L32.3 34.8L35.8 31" stroke="${T.muted}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>`,
  },
  {
    name: 'p02-head-hud.png',
    width: 64,
    height: 64,
    scale: 3,
    transparent: true,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" width="64" height="64" fill="none">
      <circle cx="22" cy="22" r="11.5" stroke="${T.blue}" stroke-width="2.8" fill="${T.bluePale}"/>
      <circle cx="22" cy="22" r="5" stroke="${T.blue}" stroke-width="2.4" fill="#FFFFFF"/>
      <path d="M22 6V11M22 33V38M6 22H11M33 22H38" stroke="${T.blue}" stroke-width="2.8" stroke-linecap="round"/>
      <path d="M24 24L39 30.5L33 33L30.5 39L24 24Z" fill="${T.blue}" stroke="#FFFFFF" stroke-width="1.8" stroke-linejoin="round"/>
    </svg>`,
  },

  // ==================== P02 三栏对比：精细矢量线稿插画（还原原图构图，统一 WebGuide 品牌蓝） ====================
  {
    name: 'p02-illus-chat.png',
    width: 340,
    height: 196,
    scale: 3,
    transparent: true,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 340 196" width="340" height="196" fill="none">
      <!-- Left chat window -->
      <rect x="16" y="24" width="118" height="92" rx="10" fill="#FFFFFF" stroke="${T.lineDark}" stroke-width="2"/>
      <path d="M16 40H134" stroke="${T.line}" stroke-width="1.8"/>
      <circle cx="27" cy="32" r="2.5" fill="${T.lineDark}"/>
      <circle cx="35" cy="32" r="2.5" fill="${T.lineDark}"/>
      <circle cx="43" cy="32" r="2.5" fill="${T.lineDark}"/>
      <rect x="26" y="50" width="68" height="22" rx="6" fill="#EDF2FA" stroke="${T.line}" stroke-width="1.4"/>
      <line x1="34" y1="58" x2="84" y2="58" stroke="${T.muted}" stroke-width="2.2" stroke-linecap="round"/>
      <line x1="34" y1="65" x2="66" y2="65" stroke="${T.lineDark}" stroke-width="2.2" stroke-linecap="round"/>
      <rect x="52" y="80" width="72" height="26" rx="6" fill="${T.bluePale}" stroke="${T.lineDark}" stroke-width="1.4"/>
      <line x1="60" y1="89" x2="114" y2="89" stroke="${T.muted}" stroke-width="2.2" stroke-linecap="round"/>
      <line x1="60" y1="97" x2="98" y2="97" stroke="${T.lineDark}" stroke-width="2.2" stroke-linecap="round"/>

      <!-- Right complex webpage -->
      <rect x="206" y="24" width="118" height="92" rx="10" fill="#FFFFFF" stroke="${T.lineDark}" stroke-width="2"/>
      <path d="M206 40H324" stroke="${T.line}" stroke-width="1.8"/>
      <circle cx="217" cy="32" r="2.5" fill="${T.lineDark}"/>
      <circle cx="225" cy="32" r="2.5" fill="${T.lineDark}"/>
      <circle cx="233" cy="32" r="2.5" fill="${T.lineDark}"/>
      <rect x="216" y="48" width="26" height="58" rx="4" fill="#F1F5FC" stroke="${T.line}" stroke-width="1.2"/>
      <rect x="249" y="48" width="65" height="24" rx="5" fill="#EDF2FA"/>
      <rect x="249" y="79" width="29" height="27" rx="5" fill="#EDF2FA"/>
      <rect x="285" y="79" width="29" height="27" rx="5" fill="#DCE4F1"/>

      <!-- Dashed disconnect arrows -->
      <path d="M138 68H154" stroke="${T.lineDark}" stroke-width="2" stroke-dasharray="4 3"/>
      <path d="M186 68H202" stroke="${T.lineDark}" stroke-width="2" stroke-dasharray="4 3"/>

      <!-- Question marks -->
      <text x="150" y="64" font-family="Microsoft YaHei, Segoe UI, sans-serif" font-size="24" font-weight="800" fill="${T.muted}">?</text>
      <text x="178" y="54" font-family="Microsoft YaHei, Segoe UI, sans-serif" font-size="20" font-weight="800" fill="${T.lineDark}">?</text>

      <!-- Confused person (clean modern editorial silhouette) -->
      <path d="M124 184C126 154 145 142 170 142C195 142 214 154 216 184" fill="#E3EAF6" stroke="${T.ink}" stroke-width="2.2" stroke-linecap="round"/>
      <rect x="160" y="131" width="20" height="14" rx="4" fill="#FFFFFF" stroke="${T.ink}" stroke-width="2"/>
      <circle cx="170" cy="110" r="22" fill="#FFFFFF" stroke="${T.ink}" stroke-width="2.2"/>
      <path d="M149 107C150 93 160 85 172 86C184 87 192 95 192 106C186 102 180 98 174 97C165 96 157 100 149 107Z" fill="${T.ink}"/>
      <!-- Subtle eyes looking sideways + neutral confused mouth -->
      <circle cx="163" cy="111" r="1.8" fill="${T.ink}"/>
      <circle cx="177" cy="111" r="1.8" fill="${T.ink}"/>
      <path d="M166 121Q170 119 174 121" stroke="${T.ink}" stroke-width="1.8" stroke-linecap="round"/>
      <!-- Base desk line -->
      <line x1="94" y1="184" x2="246" y2="184" stroke="${T.lineDark}" stroke-width="2" stroke-linecap="round"/>
    </svg>`,
  },
  {
    name: 'p02-illus-agent.png',
    width: 340,
    height: 196,
    scale: 3,
    transparent: true,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 340 196" width="340" height="196" fill="none">
      <!-- Main Console Screen -->
      <rect x="64" y="22" width="212" height="142" rx="12" fill="#FFFFFF" stroke="${T.ink}" stroke-width="2.2"/>
      <path d="M64 42H276" stroke="${T.line}" stroke-width="2"/>
      <circle cx="78" cy="32" r="3" fill="${T.lineDark}"/>
      <circle cx="89" cy="32" r="3" fill="${T.lineDark}"/>
      <circle cx="100" cy="32" r="3" fill="${T.lineDark}"/>
      <!-- Sidebar -->
      <rect x="74" y="52" width="38" height="100" rx="6" fill="#F2F6FC" stroke="${T.line}" stroke-width="1.3"/>
      <line x1="82" y1="66" x2="104" y2="66" stroke="${T.lineDark}" stroke-width="3" stroke-linecap="round"/>
      <line x1="82" y1="78" x2="100" y2="78" stroke="${T.lineDark}" stroke-width="3" stroke-linecap="round"/>
      <line x1="82" y1="90" x2="104" y2="90" stroke="${T.lineDark}" stroke-width="3" stroke-linecap="round"/>
      <!-- Flowchart inside console -->
      <rect x="128" y="56" width="134" height="30" rx="6" fill="#EDF2FA" stroke="${T.line}" stroke-width="1.4"/>
      <circle cx="144" cy="71" r="6" fill="${T.lineDark}"/>
      <line x1="158" y1="67" x2="236" y2="67" stroke="${T.muted}" stroke-width="2.5" stroke-linecap="round"/>
      <line x1="158" y1="76" x2="210" y2="76" stroke="${T.lineDark}" stroke-width="2.2" stroke-linecap="round"/>
      <!-- Auto workflow nodes -->
      <path d="M160 86V110H226V122" stroke="${T.muted}" stroke-width="2" stroke-dasharray="4 3"/>
      <rect x="128" y="106" width="58" height="38" rx="6" fill="#F8FAFF" stroke="${T.lineDark}" stroke-width="1.6"/>
      <rect x="198" y="106" width="64" height="38" rx="6" fill="${T.bluePale}" stroke="${T.lineDark}" stroke-width="1.6"/>
      <!-- Automated cursor -->
      <path d="M190 95L204 122L209 113L219 111L190 95Z" fill="${T.ink}" stroke="#FFFFFF" stroke-width="1.8" stroke-linejoin="round"/>

      <!-- Left floating security shield (high-permission guard) -->
      <path d="M48 92L74 102V122C74 139 62 150 48 156C34 150 22 139 22 122V102L48 92Z" fill="#EDF2FA" stroke="${T.ink}" stroke-width="2.2" stroke-linejoin="round"/>
      <rect x="42" y="114" width="4.5" height="19" rx="2" fill="${T.ink}"/>
      <rect x="50" y="114" width="4.5" height="19" rx="2" fill="${T.ink}"/>

      <!-- Right floating code / script cards -->
      <rect x="248" y="14" width="70" height="46" rx="8" fill="#FFFFFF" stroke="${T.lineDark}" stroke-width="1.8"/>
      <path d="M248 26H318" stroke="${T.line}" stroke-width="1.4"/>
      <text x="283" y="47" text-anchor="middle" font-family="Consolas, monospace" font-size="14" font-weight="700" fill="${T.muted}">&lt;/&gt;</text>

      <rect x="234" y="124" width="84" height="52" rx="8" fill="#FFFFFF" stroke="${T.ink}" stroke-width="2"/>
      <path d="M234 137H318" stroke="${T.line}" stroke-width="1.5"/>
      <text x="276" y="161" text-anchor="middle" font-family="Consolas, monospace" font-size="16" font-weight="700" fill="${T.muted}">&lt;/&gt;</text>
    </svg>`,
  },
  {
    name: 'p02-illus-hud.png',
    width: 340,
    height: 196,
    scale: 3,
    transparent: true,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 340 196" width="340" height="196" fill="none">
      <!-- Clean Browser Window -->
      <rect x="34" y="16" width="256" height="150" rx="12" fill="#FFFFFF" stroke="${T.ink}" stroke-width="2.2"/>
      <path d="M34 38H290" stroke="${T.line}" stroke-width="1.8"/>
      <circle cx="50" cy="27" r="3.2" fill="${T.blue}"/>
      <circle cx="62" cy="27" r="3.2" fill="${T.markBack}"/>
      <circle cx="74" cy="27" r="3.2" fill="${T.lineDark}"/>
      <rect x="92" y="21" width="128" height="12" rx="6" fill="${T.paper}" stroke="${T.line}" stroke-width="1.2"/>

      <!-- Webpage layout blocks -->
      <rect x="48" y="50" width="96" height="46" rx="7" fill="#F2F6FC" stroke="${T.line}" stroke-width="1.3"/>
      <rect x="48" y="106" width="96" height="14" rx="5" fill="#EDF2FA"/>
      <rect x="48" y="128" width="76" height="14" rx="5" fill="#EDF2FA"/>

      <rect x="158" y="50" width="118" height="40" rx="7" fill="#F8FAFF" stroke="${T.line}" stroke-width="1.3"/>

      <!-- WebGuide AI Signature Blue HUD Highlight Ring -->
      <rect x="158" y="100" width="118" height="46" rx="10" fill="${T.bluePale}" stroke="${T.blue}" stroke-width="3"/>
      <rect x="167" y="109" width="100" height="28" rx="6" fill="${T.blue}"/>
      <rect x="177" y="120" width="38" height="6" rx="3" fill="#FFFFFF"/>

      <!-- Floating Verified Pill Badge (crisp vector text!) -->
      <g filter="drop-shadow(0 4px 8px rgba(20,103,78,0.16))">
        <rect x="162" y="55" width="154" height="34" rx="17" fill="${T.successBg}" stroke="${T.success}" stroke-width="1.8"/>
        <circle cx="182" cy="72" r="9" fill="${T.success}"/>
        <path d="M178 72L181 75L187 69" stroke="#FFFFFF" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
        <text x="199" y="77" font-family="Microsoft YaHei, sans-serif" font-size="13.5" font-weight="700" fill="${T.success}">真值核验通过</text>
      </g>

      <!-- Human Hand Clicking the Highlighted Target -->
      <g transform="translate(212, 120)">
        <path d="M13 8V38L8 34C5 31.5 1 34 2.5 38L12 56C15 61 20 64 26 64H39C47 64 52 58 52 50V32C52 28 47 26 44 29V26C44 22 39 21 36 24V22C36 18 31 17 28 20V8C28 3.5 24.5 1 20.5 1C16.5 1 13 3.5 13 8Z" fill="#FFFFFF" stroke="${T.ink}" stroke-width="2.3" stroke-linejoin="round"/>
        <path d="M28 20V32M36 24V34M44 29V36" stroke="${T.ink}" stroke-width="1.8" stroke-linecap="round"/>
      </g>
    </svg>`,
  },

  // ==================== P06 核心双闭环：8 枚统一风格线稿步骤图标 ====================
  {
    name: 'loop-1-observe.png',
    width: 72,
    height: 72,
    scale: 3,
    transparent: true,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 56 56" width="72" height="72" fill="none">
      <rect x="6" y="10" width="44" height="30" rx="6" fill="#FFFFFF" stroke="${T.ink}" stroke-width="2.4"/>
      <path d="M6 19H50" stroke="${T.lineDark}" stroke-width="2"/>
      <circle cx="13" cy="14.5" r="1.6" fill="${T.blue}"/>
      <circle cx="19" cy="14.5" r="1.6" fill="${T.lineDark}"/>
      <path d="M16 30C19.5 24.5 24 22.5 28 22.5C32 22.5 36.5 24.5 40 30C36.5 35.5 32 37.5 28 37.5C24 37.5 19.5 35.5 16 30Z" fill="${T.bluePale}" stroke="${T.blue}" stroke-width="2.2" stroke-linejoin="round"/>
      <circle cx="28" cy="30" r="3.8" fill="${T.blue}"/>
    </svg>`,
  },
  {
    name: 'loop-2-plan.png',
    width: 72,
    height: 72,
    scale: 3,
    transparent: true,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 56 56" width="72" height="72" fill="none">
      <path d="M20 9L22.5 16.5L30 19L22.5 21.5L20 29L17.5 21.5L10 19L17.5 16.5L20 9Z" fill="${T.bluePale}" stroke="${T.blue}" stroke-width="2.2" stroke-linejoin="round"/>
      <path d="M35 28L43 21M35 28L43 37M23 37H35" stroke="${T.ink}" stroke-width="2.2" stroke-linecap="round"/>
      <circle cx="35" cy="28" r="4" fill="#FFFFFF" stroke="${T.ink}" stroke-width="2.2"/>
      <circle cx="44" cy="20" r="3.6" fill="${T.blue}" stroke="${T.blue}" stroke-width="1.5"/>
      <circle cx="44" cy="38" r="3.6" fill="#FFFFFF" stroke="${T.ink}" stroke-width="2.2"/>
      <circle cx="20" cy="37" r="3.6" fill="#FFFFFF" stroke="${T.ink}" stroke-width="2.2"/>
    </svg>`,
  },
  {
    name: 'loop-3-verify.png',
    width: 72,
    height: 72,
    scale: 3,
    transparent: true,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 56 56" width="72" height="72" fill="none">
      <path d="M28 7L45 13.5V27.5C45 38 37.8 45.4 28 49C18.2 45.4 11 38 11 27.5V13.5L28 7Z" fill="#FFFFFF" stroke="${T.blue}" stroke-width="2.6" stroke-linejoin="round"/>
      <path d="M20.5 28.5L25.8 33.8L36.2 22.5" stroke="${T.blue}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>`,
  },
  {
    name: 'loop-4-hud.png',
    width: 72,
    height: 72,
    scale: 3,
    transparent: true,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 56 56" width="72" height="72" fill="none">
      <rect x="11" y="11" width="28" height="24" rx="5" fill="${T.bluePale}" stroke="${T.blue}" stroke-width="2.4" stroke-dasharray="5 3"/>
      <rect x="8" y="8" width="6" height="6" rx="1.5" fill="#FFFFFF" stroke="${T.ink}" stroke-width="2"/>
      <rect x="36" y="8" width="6" height="6" rx="1.5" fill="#FFFFFF" stroke="${T.ink}" stroke-width="2"/>
      <rect x="8" y="32" width="6" height="6" rx="1.5" fill="#FFFFFF" stroke="${T.ink}" stroke-width="2"/>
      <path d="M29 27L46 34.5L39 37.5L36 45L29 27Z" fill="${T.blue}" stroke="#FFFFFF" stroke-width="2" stroke-linejoin="round"/>
    </svg>`,
  },
  {
    name: 'loop-5-inbox.png',
    width: 72,
    height: 72,
    scale: 3,
    transparent: true,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 56 56" width="72" height="72" fill="none">
      <path d="M13 15H43L48 31V42C48 44.2 46.2 46 44 46H12C9.8 46 8 44.2 8 42V31L13 15Z" fill="#FFFFFF" stroke="${T.ink}" stroke-width="2.4" stroke-linejoin="round"/>
      <path d="M8 31H20L23 36H33L36 31H48" stroke="${T.ink}" stroke-width="2.4" stroke-linejoin="round"/>
      <path d="M28 8V24M22 19L28 25L34 19" stroke="${T.blue}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>`,
  },
  {
    name: 'loop-6-quorum.png',
    width: 72,
    height: 72,
    scale: 3,
    transparent: true,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 56 56" width="72" height="72" fill="none">
      <circle cx="28" cy="18" r="6" fill="${T.bluePale}" stroke="${T.blue}" stroke-width="2.3"/>
      <path d="M18 39C18 33 22 29 28 29C34 29 38 33 38 39" fill="${T.bluePale}" stroke="${T.blue}" stroke-width="2.3" stroke-linecap="round"/>
      <circle cx="14" cy="22" r="4.5" fill="#FFFFFF" stroke="${T.ink}" stroke-width="2"/>
      <path d="M7 39C7 34.5 10 31.5 14 31.5C15.5 31.5 17 32 18 32.8" stroke="${T.ink}" stroke-width="2" stroke-linecap="round"/>
      <circle cx="42" cy="22" r="4.5" fill="#FFFFFF" stroke="${T.ink}" stroke-width="2"/>
      <path d="M49 39C49 34.5 46 31.5 42 31.5C40.5 31.5 39 32 38 32.8" stroke="${T.ink}" stroke-width="2" stroke-linecap="round"/>
    </svg>`,
  },
  {
    name: 'loop-7-cache.png',
    width: 72,
    height: 72,
    scale: 3,
    transparent: true,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 56 56" width="72" height="72" fill="none">
      <ellipse cx="23" cy="15" rx="13" ry="5" fill="${T.bluePale}" stroke="${T.ink}" stroke-width="2.2"/>
      <path d="M10 15V26C10 28.8 15.8 31 23 31C26 31 28.8 30.6 31 29.8" stroke="${T.ink}" stroke-width="2.2"/>
      <path d="M10 26V37C10 39.8 15.8 42 23 42C26 42 28.8 41.6 31 40.8" stroke="${T.ink}" stroke-width="2.2"/>
      <path d="M36 15V22" stroke="${T.ink}" stroke-width="2.2"/>
      <!-- Lightning bolt -->
      <path d="M40 20L32 33H39L35 46L47 30H40L44 20H40Z" fill="${T.blue}" stroke="#FFFFFF" stroke-width="1.6" stroke-linejoin="round"/>
    </svg>`,
  },
  {
    name: 'loop-8-rollback.png',
    width: 72,
    height: 72,
    scale: 3,
    transparent: true,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 56 56" width="72" height="72" fill="none">
      <path d="M16 21C19 15 24.5 12 31 12C40 12 46 18.5 46 27.5C46 36.5 39.5 43 30.5 43C23.5 43 17.8 39 15.6 32.8" stroke="${T.attention}" stroke-width="3" stroke-linecap="round"/>
      <path d="M15 11V22H26" stroke="${T.attention}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
      <circle cx="30.5" cy="27.5" r="4" fill="${T.attentionBg}" stroke="${T.attention}" stroke-width="2.2"/>
    </svg>`,
  },
];

async function run() {
  const browser = await chromium.launch({ channel: 'chromium' });
  for (const asset of ASSETS) {
    const page = await browser.newPage({
      viewport: { width: asset.width, height: asset.height },
      deviceScaleFactor: asset.scale,
    });
    await page.setContent(
      `<!doctype html><html><head><meta charset="utf-8"><style>*{margin:0;padding:0;box-sizing:border-box;}html,body{width:${asset.width}px;height:${asset.height}px;overflow:hidden;background:${asset.transparent ? 'transparent' : T.ink};}</style></head><body>${asset.svg}</body></html>`,
      { waitUntil: 'load' },
    );
    const outPath = path.join(KIT_DIR, asset.name);
    await page.screenshot({ path: outPath, type: 'png', omitBackground: asset.transparent });
    await page.close();
    console.log(`Rendered ${asset.name} (${asset.width * asset.scale}x${asset.height * asset.scale})`);
  }
  await browser.close();
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
