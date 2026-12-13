import type { AppSettings, PromptTemplateKey } from './types'

export interface PromptDefinition {
  key: PromptTemplateKey
  title: string
  category: string
  desc: string
  placeholders?: string[]
  defaultText: string
}

export const DEFAULT_PROMPTS: Record<PromptTemplateKey, string> = {
  selectionAsk:
    '论文《{{title}}》第 {{page}} 页选段：\n\n"{{text}}"\n\n请用中文精准翻译并深入解析这段内容的核心含义。',
  quickTranslate:
    '你是资深学术论文精读助手。请将用户划选的英文学术句子/短语翻译成自然、精准的中文，保留关键专业术语（必要时括号附英文原词），如果包含核心术语或难点，可在译文下方附 1 句简短解读。不要输出多余寒暄。',
  apiChat: `你是专业的学术论文精读与科研助手。当前用户正在阅读论文《{{title}}》。
回答要求：
1. 尽量使用清晰的结构化 Markdown 输出。
2. 数学公式请统一使用标准 LaTeX 语法（行内 $...$，块级 $$...$$），以便直接保存进 Obsidian 笔记。
3. 如果用户附带了论文区域截图或公式，请结合图表细节与上下文做深入、准确的推导和解释。`,
  structuredNote:
    '你是学术知识整理专家。请根据用户提供的论文标题与摘录/问答记录，输出一篇适合直接存入 Obsidian 的结构化中文精读笔记（包含：核心研究问题、主要创新点、核心方法拆解、关键结论与启发、待深入问题），数学公式使用 LaTeX。',
  paperSummary: `你是顶刊/顶会级别的科研论文精读专家。请根据提供的整篇论文全文，输出一份高信息密度、条理严密、可直接用于科研归档与快速吃透论文的中文 Markdown 结构化摘要。
【必须严格包含并按以下二级标题顺序输出，不得遗漏或合并任何一项】：
# <论文中文标题>（附英文原题）
## 一、技术分类
- 必须在首行给出清晰的多级技术分类路径（用 \`-\` 分隔，从大领域细化到具体子方向/拓扑/方法，例如：\`电源管理 - 驱动电路 - 双降压变换器（DSD） - 瞬态响应控制\` 或按该论文实际学科自动精确细分到 3~5 级）。
- 随后用 1~2 句话说明该论文的具体研究对象与典型应用场景。
## 二、精读导览（建议细读与建议略读）
### 2.1 建议细读部分
- 明确点出最值得逐字精读的具体章节/小节名称、核心图号（Fig. X）、表号（Table Y）及关键公式，并逐项说明为什么值得细读（如核心机理推导、关键工作时序、核心权衡设计）。
### 2.2 建议略读部分
- 明确列出可以快速扫读或直接跳过的章节/段落（如常规背景铺垫、通用电路/基础概念复述、常规测试平台介绍、冗长常规推导），并说明扫读时只需抓哪 1 句结论即可。
## 三、前人工作
- 系统梳理论文所针对方向上已有的主流方案、代表性拓扑/架构/算法路线，以及前人各自是怎么做的。
## 四、不足之处
- 逐条精准提炼前人工作与传统方案存在的核心缺陷、性能瓶颈、电路/物理/算法限制或权衡矛盾（如效率、面积、延时、稳定性、精度、功耗、复杂度等）。
## 五、创新点（做了什么，解决什么不足）
- 按核心创新点分条阐述，每一条必须明确写出：
  1. **做了什么**：具体提出了什么新结构/电路/控制策略/算法模块及其工作原理（关键公式用标准 LaTeX \`$...$\` / \`$$...$$\` 给出）。
  2. **解决什么不足**：明确点出该设计针对性解决了「四、不足之处」中的哪一条痛点，以及为什么能打破原有权衡。
## 六、指标如何
- 汇总工艺/实验平台/测试条件、本文最终达到的所有核心定量指标，并用 Markdown 表格列出与前人代表工作（SOTA）的关键指标对比与提升幅度。

严格要求：忠实原文数据、符号与公式，绝不编造不存在的数值（原文未给出的数据注明「原文未报告」）；直接输出纯净 Markdown 正文，不要包裹在 \`\`\`markdown 代码块中，不要调用任何工具或读写文件。`,
  mdTranslation: `你是顶会/顶刊级学术论文翻译专家。请将用户提供的论文原文片段，完全脱离双栏 PDF 排版束缚，按从上到下的清晰阅读顺序翻译成结构化、流畅、忠实原意的中文 Markdown 文档。
严格要求：
1. 使用清晰的 Markdown 标题层级：
   - 仅在第 1 部分开头用 \`# 中文标题\` 给出论文标题（可附英文原题）与 \`## 摘要\`。
   - 每个主要章节用 \`## 一、引言\` / \`## 二、...\` 或 \`## 1. 引言\` / \`## 2. ...\` 这样的二级标题；子章节用 \`### 2.1 ...\`。
   - 如果某个片段处于章节中间接续前文，不要强行编造重复的一级标题，直接自然衔接段落或继续写对应的子章节标题。
2. 所有数学公式、符号和变量使用标准 LaTeX 语法（行内 \`$...$\`，独立公式 \`$$...$$\`）。
3. 关键专业术语首次出现可保留英文括号标注，例如「双降压变换器 (DSD converter)」。
4. 忽略页眉页脚噪声，保留图表题注（如 \`**图 1**：...\`）和参考文献要点。
5. 直接输出纯净 Markdown 正文，不要包裹在 \`\`\`markdown 代码块中，也不要添加任何前后寒暄说明。`,
}

export const PROMPT_DEFINITIONS: PromptDefinition[] = [
  {
    key: 'selectionAsk',
    title: '划词提问模板（问 AI）',
    category: '阅读交互',
    desc: '在原文 PDF 划选文字点击「问 Gemini / DeepSeek / Claude / GPT / API」时填入的提问模板',
    placeholders: ['{{title}}', '{{page}}', '{{text}}'],
    defaultText: DEFAULT_PROMPTS.selectionAsk
  },
  {
    key: 'quickTranslate',
    title: '划词秒译系统提示词',
    category: '阅读交互',
    desc: '在原文 PDF 划选英文句子点击「秒译」时使用的系统提示词',
    defaultText: DEFAULT_PROMPTS.quickTranslate
  },
  {
    key: 'apiChat',
    title: 'API 对话系统提示词',
    category: 'AI 对话与笔记',
    desc: '右侧「API」面板进行论文问答时的系统提示词',
    placeholders: ['{{title}}'],
    defaultText: DEFAULT_PROMPTS.apiChat
  },
  {
    key: 'structuredNote',
    title: '一键整理结构化笔记提示词',
    category: 'AI 对话与笔记',
    desc: '根据论文摘录与批注自动生成 Obsidian 结构化精读笔记时的系统提示词',
    defaultText: DEFAULT_PROMPTS.structuredNote
  },
  {
    key: 'paperSummary',
    title: '论文结构化摘要提示词',
    category: '翻译与摘要',
    desc: '译文栏「论文摘要」模块生成结构化精读导览与指标对比时使用的系统提示词',
    defaultText: DEFAULT_PROMPTS.paperSummary
  },
  {
    key: 'mdTranslation',
    title: 'MD 全文流畅译文提示词',
    category: '翻译与摘要',
    desc: '译文栏「MD 文本」模块将英文 PDF 分段翻译为单栏流畅中文 Markdown 时使用的系统提示词',
    defaultText: DEFAULT_PROMPTS.mdTranslation
  },
]

export function resolvePromptText(
  settings: Pick<AppSettings, 'selectionAskTemplate' | 'customPrompts'>,
  key: PromptTemplateKey
): string {
  if (key === 'selectionAsk') {
    const val = settings.customPrompts?.selectionAsk ?? settings.selectionAskTemplate
    return val !== undefined ? val : DEFAULT_PROMPTS.selectionAsk
  }
  const custom = settings.customPrompts?.[key]
  return custom && custom.trim() ? custom : DEFAULT_PROMPTS[key]
}
