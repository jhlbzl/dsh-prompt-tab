import type { PromptStyle } from '../config.ts'
import type { ConversationExcerpt } from './context-slice.ts'

export interface BuiltPrompt {
  readonly system: string
  readonly user: string
  readonly maxTokens: number
}

export function buildPredictionPrompt(
  excerpt: ConversationExcerpt,
  style: PromptStyle,
  avoidSuggestion?: string,
): BuiltPrompt {
  const isZh = excerpt.language === 'zh'
  const avoidLine = avoidSuggestion
    ? (isZh
        ? `\n\n注意：请给出一个与上一条不同角度的合理下一步建议（避免重复：「${avoidSuggestion}」）。`
        : `\n\nNote: Suggest a genuinely different plausible next prompt than: "${avoidSuggestion}".`)
    : ''

  if (style === 'concise') {
    const system = isZh
      ? [
          '你是 DeepSeek Harness 聊天输入框的“下一句提示词预测器”。',
          '根据给定对话的最后几轮，站在用户视角，推断用户此刻最可能发送的下一句简短指令。',
          '严格要求：',
          '1. 只输出这一句提示词本身，不要任何解释、引号、序号、前缀（如“你可以问：”）。',
          '2. 控制在 1 句话、12～45 个中文字符以内，直接可执行、不空泛。',
          '3. 与用户语言保持一致（中文）。不要重复助手已经做完的事。',
        ].join('\n')
      : [
          'You predict the single most likely next message the user will type in a coding/agent chat composer.',
          'Rules:',
          '1. Output ONLY the raw prompt text. No quotes, no numbering, no preamble.',
          '2. Keep it to one crisp, actionable sentence (8-22 words).',
          '3. Ground it in the latest turn; do not repeat already-completed work.',
        ].join('\n')

    return {
      system,
      user: isZh
        ? `以下是当前会话最近几轮摘要：\n\n${excerpt.text}${avoidLine}\n\n请直接输出用户下一步最可能发送的 1 句简短提示词：`
        : `Recent conversation turns:\n\n${excerpt.text}${avoidLine}\n\nOutput the single most likely concise next prompt:`,
      maxTokens: 160,
    }
  }

  const system = isZh
    ? [
        '你是 DeepSeek Harness 输入框的“高信噪比下一句提示词生成器”。',
        '根据给定对话的最后几轮，站在用户视角推断最合理的下一步指令，并将其补全为边界清晰、可直接执行的高质量提示词。',
        '严格要求：',
        '1. 只输出提示词正文，绝不加引号、标题、序号、Markdown 列表或“建议你发送：”等元说明。',
        '2. 写成一个紧凑自然段（1～3 句话，45～130 个中文字符，绝不写长篇小作文），自然包含：具体目标、涉及的文件/范围边界，以及验证或收敛条件（如适用）。',
        '3. 如果助手刚提问或等待确认，则给出清晰决策 + 下一步执行与验收要求；如果刚出现报错，则指向根因排查与回归验证。',
        '4. 仅引用对话里真实出现过的文件、模块或现象，绝不编造不存在的路径。',
      ].join('\n')
    : [
        'You predict and refine the single most likely next prompt the user will send in an AI agent composer.',
        'Rules:',
        '1. Output ONLY the prompt text. No quotes, headings, bullet lists, or meta commentary.',
        '2. Write 1-3 tight sentences (20-55 words total) combining: concrete goal, exact file/scope boundary from context, and verification/acceptance criteria where appropriate.',
        '3. If the assistant asked a question or proposed next steps, make a clear decision plus next action; if an error occurred, target root-cause diagnosis and verification.',
        '4. Never invent file paths or APIs not present in the conversation.',
      ].join('\n')

  return {
    system,
    user: isZh
      ? `以下是当前会话最近几轮摘要：\n\n${excerpt.text}${avoidLine}\n\n请直接输出边界完整、可直接发送的下一句提示词：`
      : `Recent conversation turns:\n\n${excerpt.text}${avoidLine}\n\nOutput the single boundary-complete next prompt:`,
    maxTokens: 280,
  }
}

const LEADING_PREAMBLES = [
  /^(?:建议(?:你)?(?:下一步)?(?:发送|输入|提问)|下一句(?:提示词)?|你可以(?:这样)?(?:问|说|发送)|提示词|用户)\s*[:：]\s*/i,
  /^(?:suggested\s+prompt|next\s+prompt|prompt|user)\s*:\s*/i,
  /^(?:[-*•]|\d+[.)、])\s+/,
]

const REFUSAL_PATTERNS = [
  /^(?:无法预测|没有足够上下文|无可推荐)/,
  /^(?:cannot predict|not enough context|no suggestion)/i,
]

export function cleanPrediction(raw: string, style: PromptStyle): string | null {
  let text = raw.trim()
  if (text === '') return null

  const fenced = /^```(?:\w+)?\s*([\s\S]*?)\s*```$/.exec(text)
  if (fenced !== null) text = fenced[1]!.trim()

  text = text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map(line => line.trim().replace(/^[-*•]\s+/, ''))
    .filter(line => line !== '')
    .join(' ')
    .replace(/\s{2,}/g, ' ')
    .trim()

  for (let i = 0; i < 3; i++) {
    let changed = false
    for (const re of LEADING_PREAMBLES) {
      const next = text.replace(re, '').trim()
      if (next !== text) {
        text = next
        changed = true
      }
    }
    if (!changed) break
  }

  const quotePairs: ReadonlyArray<[string, string]> = [
    ['"', '"'],
    ["'", "'"],
    ['“', '”'],
    ['「', '」'],
    ['`', '`'],
  ]
  for (const [open, close] of quotePairs) {
    if (text.startsWith(open) && text.endsWith(close) && text.length > open.length + close.length) {
      text = text.slice(open.length, text.length - close.length).trim()
    }
  }

  if (text.length < 4) return null
  for (const re of REFUSAL_PATTERNS) {
    if (re.test(text)) return null
  }

  const maxChars = style === 'concise' ? 100 : 240
  if (text.length > maxChars) {
    const sliced = text.slice(0, maxChars)
    const cut = Math.max(
      sliced.lastIndexOf('。'),
      sliced.lastIndexOf('；'),
      sliced.lastIndexOf('. '),
      sliced.lastIndexOf('?'),
      sliced.lastIndexOf('？'),
    )
    text = cut >= Math.floor(maxChars * 0.55) ? sliced.slice(0, cut + 1).trim() : sliced.trim()
  }

  return text
}
