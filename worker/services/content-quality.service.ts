import { limits } from '../../shared/constants/extraction-limits'
import type { Block } from '../../shared/schemas/extraction.schema'

export function assess(blocks: Block[], forms: number, scripts: number, truncated: boolean, title: string | null) {
  const characters = blocks.reduce((sum, b) => sum + b.text.length, 0)
  const words = blocks.reduce((sum, b) => sum + (b.text.match(/[\p{L}\p{N}]+/gu)?.length ?? 0), 0)
  const headings = blocks.filter(b => b.type === 'heading')
  const buttons = blocks.filter(b => b.tag === 'button' || b.tag === 'input').length
  const links = blocks.reduce((sum,b) => sum + Number(b.tag === 'a') + (b.inlineLinks?.length ?? 0), 0)
  const headline = [title, ...headings.slice(0, 3).map(b => b.text)].join(' ')
  const challenge = /access denied|just a moment|verify you are human|checking your browser|page not found|^\s*(?:403|404|5\d\d)\b/i.test(headline)
  const concise = headings.length > 0 && words >= 10 && characters >= 55 &&
    blocks.some(b => b.type === 'paragraph') && (buttons > 0 || forms > 0 || links > 0)
  const bodyEvidence = blocks.some(b => !['nav','footer','header'].includes(b.section ?? '') &&
    ['paragraph','list_item','other_text'].includes(b.type))
  const sufficient = !challenge && (concise || bodyEvidence && characters >= limits.readableChars && words >= limits.words)
  const limitations = ['static_html_only']
  if (truncated) limitations.push('evidence_truncated')
  if (challenge) limitations.push('possible_error_or_challenge')
  else if (!sufficient) limitations.push(scripts >= 3 || scripts > 0 && characters < 30 ?
    'possible_script_dependent_page' : 'limited_readable_content')
  return { quality: { sufficient, limitations }, statistics: { blockCount: blocks.length, characters, words,
    headings: headings.length, links, buttons, forms, scripts, truncated } }
}
