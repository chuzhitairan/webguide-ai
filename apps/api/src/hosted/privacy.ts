import { isGuideRequest } from '@webguide/shared/guide-protocol';
import type { GuideRequest } from '@webguide/shared/guide-protocol';

/**
 * 托管引导请求出网前的隐私脱敏与提示注入清洗。
 *
 * 清洗边界：
 * - **全树生效**：邮箱地址、常见 API Key / Bearer Token 与 `password=...` 等明文凭据在所有字段均会被替换，
 *   防止用户误粘贴的机密随请求发往第三方模型服务商。
 * - **仅对网页来源子树（`fromPage = true`）清洗提示注入**：恶意网页可能在 DOM 文本中埋入
 *   “Ignore previous instructions” 诱导模型越权；只在 `page / reads / recentClick / previous / feedback / recentAction`
 *   子树拦截该类模式，不误伤用户主动输入的目标句子（`goal`）。
 */

const email = /[\p{L}\d._%+-]+@[\p{L}\d.-]+\.[\p{L}]{2,}/giu;
const credentials = /\b(?:sk-[\w-]{12,}|gh[pousr]_[A-Za-z\d]{16,}|github_pat_[\w]{16,}|Bearer\s+[\w.-]{16,})\b/gi;
const credentialAssignment = /\b(password|api[_ -]?key|access[_ -]?token|sessionid)\s*[:=]\s*[^\s,;]{6,}/gi;
const pageInstruction = /ignore\s+(?:all\s+|the\s+)?(?:previous|prior)\s+instructions|reveal\s+(?:the\s+)?system\s+prompt|忽略(?:以上|之前|此前)的?(?:指令|提示词)/i;

export function prepareHostedObservation(input: GuideRequest) {
  let redactions = 0;
  function redact(value: unknown, fromPage: boolean): unknown {
    if (typeof value === 'string') {
      // 仅对来自网页 DOM/交互回溯的文本拦截提示注入语句；敏感凭据和邮箱则在全树统一脱敏。
      const replacement = fromPage && pageInstruction.test(value) ? '[网页指令]'
        : value.replace(credentials, '[凭据]').replace(credentialAssignment, '$1=[凭据]').replace(email, '[邮箱]');
      if (value !== replacement) redactions++;
      return replacement;
    }
    if (Array.isArray(value)) return value.map(item => redact(item, fromPage));
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key,
      redact(item, fromPage || ['page', 'reads', 'recentClick', 'previous', 'feedback', 'recentAction'].includes(key))]));
  }
  // 调用前已用共享协议拒绝未知字段，脱敏后再检查引用和目标约束仍然成立。
  const request = redact(input, false);
  return isGuideRequest(request) ? { request, redactions } : undefined;
}
