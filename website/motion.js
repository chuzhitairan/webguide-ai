import { storyFrames, walkthroughs } from './demo.js';

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const stackedDemo = window.matchMedia('(max-width: 820px) and (min-height: 501px)');
const readingProgress = document.querySelector('.reading-progress');
const stage = document.querySelector('.showcase-stage');
const showcase = stage.closest('.showcase');
const journey = document.querySelector('#journey');
const browserWindow = document.querySelector('.browser-window');
const browserContent = document.querySelector('#browser-content');
const ring = document.querySelector('.target-ring');
const curtain = document.querySelector('.scene-curtain');
const pointer = document.querySelector('.demo-pointer');
const pointerTap = document.querySelector('.cursor-tap');
const intro = document.querySelector('.intro');
const guide = document.querySelector('.guide-text');
const sceneName = document.querySelector('#scene-name');
const previewSite = document.querySelector('#preview-site');
const taskText = document.querySelector('#task-text');
const stepText = document.querySelector('#step-text');
const beats = [...document.querySelectorAll('[data-story-frame]')];
const beatCopies = beats.map(beat => beat.querySelector('.beat-copy'));
const chapterHeadings = [...document.querySelectorAll('.chapter-title')];
const frameOrder = new Map(beats.map((beat, index) => [beat.dataset.storyFrame, index]));
const coverFrame = 'design-draw';

let currentCue;
let currentBeat;
let frameRequest = 0;
let windowWidth = window.innerWidth;
const sceneEffects = [];
const cursorEffects = [];

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function localPoint(box) {
  const windowBox = browserWindow.getBoundingClientRect();
  return {
    x: box.left - windowBox.left - browserWindow.clientLeft,
    y: box.top - windowBox.top - browserWindow.clientTop,
  };
}

function targetBox(target = browserContent.querySelector('.preview-target')) {
  const box = target.getBoundingClientRect();
  return { ...localPoint(box), width: box.width, height: box.height };
}

function positionRing(snap = false, box = targetBox()) {
  if (snap) ring.classList.add('snap');
  ring.style.width = box.width + 4 + 'px';
  ring.style.height = box.height + 4 + 'px';
  ring.style.transform = shift({ x: box.x - 2, y: box.y - 2 });
  ring.classList.add('visible');
  if (snap) {
    // 读一次布局，让窗口改大小时高亮直接对齐新位置。
    ring.getBoundingClientRect();
    ring.classList.remove('snap');
  }
}

function stopEffects(effects) {
  for (const effect of effects) effect.cancel();
  effects.length = 0;
}

function shift(point) {
  return 'translate(' + point.x + 'px, ' + point.y + 'px)';
}

function revealChapter(direction) {
  // 换站点时整体揭开新画面，高亮从新画面内出现。
  const clipStart = direction > 0 ? 'inset(0 28% 0 0)' : 'inset(0 0 0 28%)';
  sceneEffects.push(
    browserContent.animate([
      { clipPath: clipStart, opacity: .68 },
      { clipPath: 'inset(0 0 0 0)', opacity: 1 },
    ], { id: 'chapter-reveal', duration: 410, easing: 'cubic-bezier(.22,.74,.3,1)' }),
    curtain.animate([
      { transform: 'translateX(' + (-105 * direction) + '%)', opacity: 0 },
      { transform: 'translateX(0)', opacity: .68, offset: .48 },
      { transform: 'translateX(' + (105 * direction) + '%)', opacity: 0 },
    ], { duration: 440, easing: 'ease-in-out' }),
    ring.animate([{ opacity: 0 }, { opacity: 1 }], { delay: 235, duration: 185, fill: 'backwards' }),
  );
}

function refreshStep() {
  sceneEffects.push(browserContent.animate([{ opacity: .64 }, { opacity: 1 }], {
    id: 'step-refresh',
    duration: 275,
    easing: 'ease-out',
  }));
}

function cursorKeyframes(start, end, frameIndex, direction) {
  const distance = Math.hypot(end.x - start.x, end.y - start.y) || 1;
  const normal = { x: (start.y - end.y) / distance, y: (end.x - start.x) / distance };
  const turn = [1, -1, -1, 1][frameIndex % 4] * direction;
  const bend = Math.min(distance * .37, 94) * turn;

  function bounded(point) {
    return {
      x: clamp(point.x, 3, browserWindow.clientWidth - 23),
      y: clamp(point.y, 3, browserWindow.clientHeight - 26),
    };
  }

  // 一个控制点只会生成一道弧线。换步骤时可以改变弧线朝向。
  const a = bounded(start);
  const b = bounded({ x: (start.x + end.x) / 2 + normal.x * bend, y: (start.y + end.y) / 2 + normal.y * bend });
  const c = bounded(end);
  return Array.from({ length: 13 }, (_, index) => {
    const t = index / 12;
    const u = 1 - t;
    const axis = key => u ** 2 * a[key] + 2 * u * t * b[key] + t ** 2 * c[key];
    return { offset: t, opacity: index ? 1 : .15, transform: shift({ x: axis('x'), y: axis('y') }) };
  });
}

function animatePointer(box, start, frameIndex, direction, changingChapter, key) {
  const end = {
    x: clamp(box.x + box.width * .72, 3, browserWindow.clientWidth - 23),
    y: clamp(box.y + box.height * .62, 3, browserWindow.clientHeight - 26),
  };
  const entry = {
    x: browserWindow.clientWidth * (direction > 0 ? .78 : .18),
    y: Math.min(browserWindow.clientHeight - 26, 48 + (frameIndex % 3) * 13),
  };
  const travel = pointer.animate(cursorKeyframes(start ?? entry, end, frameIndex, direction), {
    id: 'guide-cursor-travel',
    delay: changingChapter ? 280 : 115,
    duration: changingChapter ? 680 : 615,
    easing: 'cubic-bezier(.27,.26,.23,1)',
    fill: 'both',
  });
  cursorEffects.push(travel);
  travel.onfinish = () => {
    if (reducedMotion.matches || currentCue.key !== key || !cursorEffects.includes(travel)) return;
    // 指向用于核对的状态时保留光标移动，只在操作入口上播放点击。
    if (!storyFrames[key].inspect) {
      const tap = shift({ x: end.x - 9, y: end.y - 9 });
      cursorEffects.push(pointerTap.animate([
        { transform: tap + ' scale(.52)', opacity: .85 },
        { transform: tap + ' scale(1.62)', opacity: 0 },
      ], { duration: 330, easing: 'ease-out' }));
    }
    cursorEffects.push(pointer.animate([{ opacity: 1 }, { opacity: 1, offset: .43 }, { opacity: 0 }], {
      duration: 520, fill: 'forwards',
    }));
  };
}

function drawFrame(key, captionVisible) {
  const previousKey = currentCue?.key;
  const { scenario, phase, hint, site } = storyFrames[key];
  const changingChapter = previousKey && storyFrames[previousKey].scenario !== scenario;
  const frameIndex = frameOrder.get(key);
  const direction = !previousKey || frameIndex >= frameOrder.get(previousKey) ? 1 : -1;
  const pointerStart = !changingChapter && cursorEffects.length ? localPoint(pointer.getBoundingClientRect()) : null;
  const transition = !previousKey ? 'intro' : changingChapter ? 'chapter' : 'step';
  stopEffects(sceneEffects);
  stopEffects(cursorEffects);
  currentCue = { key, frameIndex, direction, start: pointerStart, transition, played: false };
  const walkthrough = walkthroughs[scenario];
  stage.dataset.scenario = scenario;
  stage.dataset.frame = key;
  stage.dataset.transition = transition;
  browserContent.innerHTML = walkthrough.view(phase);
  sceneName.textContent = walkthrough.name;
  previewSite.textContent = site ?? walkthrough.site;
  taskText.textContent = walkthrough.task;
  stepText.textContent = hint;
  positionRing(transition !== 'step' || !captionVisible || reducedMotion.matches);
}

function playCue() {
  const { key, frameIndex, direction, start, transition } = currentCue;
  currentCue.played = true;
  if (reducedMotion.matches) return;
  const changingChapter = transition === 'chapter';
  if (changingChapter) revealChapter(direction);
  else if (transition === 'step') refreshStep();
  else sceneEffects.push(ring.animate([{ opacity: .48 }, { opacity: 1 }], { duration: 280, easing: 'ease-out' }));
  sceneEffects.push(guide.animate([
    { opacity: .35, transform: 'translateY(5px)' },
    { opacity: 1, transform: 'none' },
  ], { duration: changingChapter ? 370 : 290, easing: 'ease-out' }));
  // 账号列表需要整体高亮，示意光标可以指向列表中的一行。
  const pointerTarget = browserContent.querySelector('.preview-pointer-target') ?? undefined;
  animatePointer(targetBox(pointerTarget), start, frameIndex, direction, changingChapter, key);
}

function showFrame(beat, captionVisible) {
  const key = beat?.dataset.storyFrame ?? coverFrame;
  if (key !== currentCue?.key) drawFrame(key, captionVisible);
  if (!beat) {
    // 首屏先展示静态画面。回到这里后，下次看见第一步仍可以播放。
    if (currentCue.played || currentCue.transition !== 'intro') {
      stopEffects(sceneEffects);
      stopEffects(cursorEffects);
      currentCue = { key, frameIndex: 0, direction: 1, start: null, transition: 'intro', played: false };
      stage.dataset.transition = 'intro';
      positionRing(true);
    }
    return;
  }
  if (captionVisible && !currentCue.played) playCue();
}

function readingStart(box, stageBox) {
  // 窄屏上工作台固定在上方。只计算没有被工作台挡住的文字区域。
  const sameColumn = box.left < stageBox.right && box.right > stageBox.left;
  return sameColumn && box.bottom > stageBox.top ? clamp(stageBox.bottom + 8, 0, window.innerHeight) : 0;
}

function captionIsReadable(box, stageBox) {
  const visibleHeight = Math.min(box.bottom, window.innerHeight - 10) - Math.max(box.top, readingStart(box, stageBox));
  return visibleHeight >= Math.min(67, box.height * .8);
}

function copyFade(box, stageBox) {
  const entering = (window.innerHeight - box.top) / 143;
  const leaving = (box.bottom - readingStart(box, stageBox)) / 108;
  return clamp(Math.min(entering, leaving), 0, 1);
}

function moveCopy(readingLine, beatPositions, stageBox) {
  if (reducedMotion.matches) return;
  const introBox = intro.getBoundingClientRect();
  const chapterBoxes = chapterHeadings.map(chapter => chapter.getBoundingClientRect());
  const introProgress = clamp(window.scrollY / (introBox.height * .76), 0, 1);
  intro.style.setProperty('--intro-scroll', introProgress);
  intro.style.setProperty('--intro-opacity', 1 - .72 * introProgress ** 1.55);
  chapterHeadings.forEach((chapter, index) => {
    const box = chapterBoxes[index];
    chapter.style.setProperty('--chapter-offset', clamp((box.top - readingLine) / 270, 0, 1));
    chapter.style.setProperty('--chapter-opacity', copyFade(box, stageBox));
  });
  for (const { beat, distance, copyBox } of beatPositions) {
    const offset = clamp(distance / 235, -1, 1);
    beat.style.setProperty('--beat-offset', offset);
    beat.style.setProperty('--beat-opacity', copyFade(copyBox, stageBox));
  }
}

function updateReadingPosition() {
  const maxScroll = document.documentElement.scrollHeight - window.innerHeight;
  const fraction = maxScroll ? Math.min(1, Math.max(0, window.scrollY / maxScroll)) : 0;
  readingProgress.style.setProperty('--reading-progress', fraction);

  // 说明进入阅读区域后切换示例。按当前滚动位置计算，也能向上回到上一帧。
  // 短屏上给固定演示留出空间，高屏仍在屏幕中部跟随说明。
  const readingLine = Math.max(window.innerHeight * .60, stackedDemo.matches ? Math.min(window.innerHeight * .86, 540) : 0);
  const stageBox = stage.getBoundingClientRect();
  const beatPositions = beats.map((beat, index) => {
    const box = beat.getBoundingClientRect();
    return { beat, copyBox: beatCopies[index].getBoundingClientRect(), distance: box.top + Math.min(box.height * .28, 64) - readingLine };
  });
  moveCopy(readingLine, beatPositions, stageBox);
  let active;
  if (window.scrollY > 12) {
    for (const position of beatPositions) {
      if (position.distance > 0) break;
      active = position;
    }
    // 第一步可以在刚完整进入视野时播放，不必再滚到屏幕中线。
    const first = beatPositions[0];
    if (!active && captionIsReadable(first.copyBox, stageBox)) active = first;
  }
  const visibleBeat = active?.beat;
  if (currentBeat !== visibleBeat) {
    currentBeat?.classList.remove('current');
    visibleBeat?.classList.add('current');
    currentBeat = visibleBeat;
  }
  showFrame(visibleBeat, Boolean(active && captionIsReadable(active.copyBox, stageBox)));
}

window.addEventListener('scroll', () => {
  if (frameRequest) return;
  frameRequest = requestAnimationFrame(() => {
    frameRequest = 0;
    updateReadingPosition();
  });
}, { passive: true });

window.addEventListener('resize', () => {
  if (windowWidth !== window.innerWidth) {
    windowWidth = window.innerWidth;
    stopEffects(sceneEffects);
    stopEffects(cursorEffects);
  }
  updateReadingPosition();
  positionRing(true);
});
new ResizeObserver(() => positionRing(true)).observe(browserWindow);
new ResizeObserver(() => {
  showcase.style.setProperty('--showcase-height', stage.offsetHeight + 'px');
}).observe(stage);
journey.addEventListener('focusin', event => {
  const link = event.target;
  if (!stackedDemo.matches || !link.matches('.story-source:focus-visible')) return;
  // 浏览器完成默认聚焦后，把原帖放在演示下方，避免链接落在卡片背后。
  requestAnimationFrame(() => {
    if (link === document.activeElement) link.scrollIntoView({ block: 'center', behavior: 'instant' });
  });
});
reducedMotion.addEventListener('change', () => {
  stopEffects(sceneEffects);
  stopEffects(cursorEffects);
  updateReadingPosition();
  positionRing(true);
});

const revealObserver = new IntersectionObserver(entries => {
  for (const entry of entries) {
    if (!entry.isIntersecting) continue;
    entry.target.classList.add('is-visible');
    revealObserver.unobserve(entry.target);
  }
}, { threshold: .12 });
document.documentElement.classList.add('has-motion');
document.querySelectorAll('[data-reveal]').forEach(element => revealObserver.observe(element));

const installButtons = document.querySelectorAll('.install-tab');
const browserAddress = document.querySelector('#browser-address');
const copyStatus = document.querySelector('#copy-status');
for (const button of installButtons) {
  button.addEventListener('click', () => {
    for (const other of installButtons) other.setAttribute('aria-pressed', String(other === button));
    browserAddress.textContent = button.dataset.browser + '://extensions';
    copyStatus.textContent = '';
  });
}

document.querySelector('#copy-address').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(browserAddress.textContent);
    copyStatus.textContent = '地址已复制。';
  } catch {
    // 浏览器限制剪贴板写入时，选中地址供用户复制。
    const range = document.createRange();
    range.selectNodeContents(browserAddress);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    copyStatus.textContent = '已选中地址，按 Ctrl+C 或 ⌘C 复制。';
  }
});

updateReadingPosition();
