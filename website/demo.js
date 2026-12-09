// 这些界面仅用于演示。每一帧有一个高亮目标，账号、文件和评论都是示例。
export const walkthroughs = {
  design: { name: 'Figma', site: 'Figma · Quick actions', task: '找回 Figma 的自动布局', view: designView },
  review: { name: 'GitHub', site: 'GitHub · orbit / storefront', task: '让同事看到我的评审评论', view: reviewView },
  account: { name: 'Google 账号', site: 'Google 搜索', task: '用账号 B 打开归属地申请表', view: accountView },
};

export const storyFrames = {
  'design-draw': { scenario: 'design', phase: 'draw', hint: '现在是 Draw 模式。点底部的 Design 切回设计模式。' },
  'design-mode': { scenario: 'design', phase: 'mode', hint: '从底部切回 Design。右侧 Layout 区的加号可以启用自动布局。' },
  'design-layout': { scenario: 'design', phase: 'layout', inspect: true, hint: 'Auto layout 已启用。方向、间距和内边距都在这里。' },
  'review-pending': { scenario: 'review', phase: 'pending', inspect: true, hint: 'Pending 表示这条评论还在你的评审草稿中。' },
  'review-submit': { scenario: 'review', phase: 'submit', hint: '选择 Comment，然后点 Submit review 把评论发出去。' },
  'review-published': { scenario: 'review', phase: 'published', inspect: true, hint: 'Conversation 里出现已提交的评审和这条评论。' },
  'account-find': { scenario: 'account', phase: 'find', hint: '打开来自 policies.google.com 的归属地申请表。' },
  'account-form': { scenario: 'account', phase: 'form', site: 'policies.google.com', hint: '表单用的是账号 A。点 Switch accounts 换号。' },
  'account-picker': { scenario: 'account', phase: 'picker', site: 'accounts.google.com', hint: '在这个列表里自己选择要使用的账号。' },
  'account-return': { scenario: 'account', phase: 'return', site: 'policies.google.com', inspect: true, hint: '表单现在使用账号 B。确认账号后，再填写申请。' },
};

function designProperties(phase) {
  if (phase === 'draw') {
    return `
      <section class="property-section">
        <b>Stroke</b>
        <div class="property-field"><i class="paint-chip paint-ink"></i> 26324D <span>1</span></div>
      </section>
      <section class="property-section">
        <b>Fill</b>
        <div class="property-field"><i class="paint-chip"></i> FFFFFF</div>
      </section>`;
  }
  if (phase === 'mode') {
    return `
      <section class="property-section">
        <div class="property-heading"><b>Layout</b><span class="layout-add preview-target" title="Add auto layout">⊞</span></div>
        <div class="property-field">Flow <b>Free</b></div>
        <div class="property-fields"><span>W&nbsp; 240</span><span>H&nbsp; 160</span></div>
      </section>`;
  }
  return `
    <section class="property-section property-layout preview-target">
      <div class="property-heading"><b>Auto layout</b><span>✓</span></div>
      <div class="property-field">Flow <b>↓ Vertical</b></div>
      <div class="property-field">Gap <b>12</b></div>
      <div class="property-field">Padding <b>16</b></div>
    </section>`;
}

function designView(phase) {
  const drawing = phase === 'draw';
  return `
    <div class="scene scene-design">
      <div class="scene-rail layer-rail">
        <p class="panel-label">Pages</p><p class="layer-page">Overview</p>
        <p class="panel-label">Layers</p>
        <div class="layer-row layer-selected"><span>◫</span> Frame 1</div>
        <div class="layer-row layer-child"><span>T</span> Title</div>
        <div class="layer-row layer-child"><span>□</span> Links</div>
      </div>
      <div class="design-canvas">
        <div class="canvas-meta"><span>Workspace</span><span>76%</span></div>
        <div class="artboard">
          <span class="artboard-label">Frame 1</span>
          <i class="frame-corner frame-top-left"></i><i class="frame-corner frame-bottom-right"></i>
          <span class="artboard-kicker">TEAM DESK</span><strong>Quick actions</strong>
          <div class="artboard-link"><i>＋</i><span>New project</span></div>
          <div class="artboard-link"><i>↗</i><span>Invite team</span></div>
        </div>
        <div class="design-toolbar">
          <span class="mode-chip${drawing ? ' mode-active' : ''}">Draw</span>
          <span class="mode-chip${drawing ? ' preview-target' : ' mode-active'}">Design</span>
        </div>
      </div>
      <div class="inspector">
        <p class="panel-label">${drawing ? 'Draw' : 'Design'}</p>
        <p class="inspect-name">Frame <span>◫</span></p>
        <section class="property-section">
          <b>Position</b>
          <div class="property-fields"><span>X&nbsp; 48</span><span>Y&nbsp; 32</span></div>
        </section>
        ${designProperties(phase)}
      </div>
    </div>`;
}

const sampleComment = '这里能补一句空状态提示吗？';

function reviewComment({ pending = false, highlight = false } = {}) {
  return `
    <div class="review-comment">
      <div class="review-comment-head"><i class="review-avatar">L</i><b>lin-demo</b>
        ${pending ? `<span class="pending-chip${highlight ? ' preview-target' : ''}">Pending</span>` : '<span>now</span>'}
      </div>
      <p>${sampleComment}</p>
    </div>`;
}

function reviewView(phase) {
  const published = phase === 'published';
  const submitting = phase === 'submit';
  return `
    <div class="scene scene-review">
      <div class="pr-heading">
        <p><span class="pr-open">↗ Open</span> Add the saved-items view <span class="pr-id">#24</span></p>
        <div class="pr-tabs">
          <span class="${published ? 'pr-active' : ''}">Conversation</span>
          <span class="${published ? '' : 'pr-active'}">Files changed</span>
          ${published ? '' : '<span class="review-trigger">Review changes ▾</span>'}
        </div>
      </div>
      ${published ? `
        <div class="review-timeline">
          <div class="review-event preview-target"><i class="review-avatar">L</i><span><b>lin-demo</b> reviewed now</span></div>
          <p class="review-line"><code>src/SavedItems.tsx</code> <span>line 24</span></p>
          ${reviewComment()}
        </div>` : `
        <div class="review-workspace">
          <aside class="scene-rail review-files"><p class="panel-label">Changed files</p>
            <p>⌄ src</p><p class="file-selected">SavedItems.tsx</p>
          </aside>
          <div class="review-diff">
            <p class="review-line"><code>src/SavedItems.tsx</code> <span>+3</span></p>
            <div class="diff-lines"><div><span>23</span><code>+ if (!items.length) {</code></div>
              <div><span>24</span><code>+ &nbsp; return null</code></div><div><span>25</span><code>+ }</code></div></div>
            ${reviewComment({ pending: true, highlight: !submitting })}
          </div>
          ${submitting ? `
            <div class="review-dialog">
              <p class="review-dialog-title">Finish your review</p>
              <div class="review-summary">Leave a summary (optional)</div>
              <div class="review-radio review-checked">Comment</div>
              <div class="review-radio">Approve</div>
              <div class="review-radio">Request changes</div>
              <span class="review-action preview-target">Submit review</span>
            </div>` : ''}
        </div>`}
    </div>`;
}

function sampleAccount(letter) {
  return `<i class="account-avatar account-avatar-${letter.toLowerCase()}">${letter}</i><span>账号 ${letter}</span>`;
}

function accountView(phase) {
  if (phase === 'find') {
    return `
      <div class="scene scene-account scene-search">
        <div class="search-bar"><span>⌕</span> Google 账号归属地更改</div>
        <div class="search-tabs"><b>全部</b><span>图片</span><span>新闻</span></div>
        <div class="search-result preview-target">
          <span class="search-origin"><i>G</i> policies.google.com</span>
          <b>Change your country association</b>
          <span>申请更改与 Google 账号关联的国家或地区</span>
        </div>
        <div class="search-result search-secondary">
          <span>Google Account Help</span><b>Manage your Google Account</b>
        </div>
      </div>`;
  }
  if (phase === 'picker') {
    return `
      <div class="scene scene-account scene-picker">
        <div class="picker-card">
          <p class="account-caption">Google Account</p>
          <h3>Choose an account</h3>
          <div class="account-list preview-target">
            <div class="account-row">${sampleAccount('A')}<span class="account-chevron">›</span></div>
            <div class="account-row preview-pointer-target">${sampleAccount('B')}<span class="account-chevron">›</span></div>
          </div>
          <p class="picker-alternative">＋ Use another account</p>
        </div>
      </div>`;
  }

  const returned = phase === 'return';
  return `
    <div class="scene scene-account scene-form">
      <p class="account-caption">Google · Terms of Service</p>
      <div class="form-card">
        <h3>Change your country association</h3>
        <p>申请更改与账号关联的国家或地区</p>
        <div class="form-identity">
          <span class="account-identity${returned ? ' preview-target' : ''}">${sampleAccount(returned ? 'B' : 'A')}</span>
          <span class="switch-account${returned ? '' : ' preview-target'}">Switch accounts</span>
        </div>
        <div class="form-sample"><span>国家或地区</span><span class="form-input">选择一个国家或地区 <span>⌄</span></span></div>
      </div>
    </div>`;
}
