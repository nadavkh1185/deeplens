import { z } from 'zod'
import { limits } from '../constants/extraction-limits'

const short = z.string().max(limits.blockChars)
const count = z.number().int().nonnegative()
export const blockSchema = z.object({
  id: z.string().regex(/^B\d{3}$/), order: count, tag: short, section: short.nullable(),
  type: z.enum(['heading','paragraph','list_item','link','cta_candidate','image_alt','form_label','other_text']),
  text: short.min(1), destination: z.string().max(limits.url).optional(), buttonType: short.optional(),
  inlineLinks: z.array(z.object({ text: short, destination: z.string().max(limits.url).nullable() })).max(32).optional(),
})
export const formSchema = z.object({
  method: short.nullable(), action: z.string().max(limits.url).nullable(), fieldCount: count,
  fields: z.array(z.object({ type: short, label: short.nullable(), required: z.boolean() })).max(limits.fields),
  submitLabels: z.array(short).max(limits.fields),
})
export const pageContextSchema = z.object({
  requestedUrl: z.url(), finalUrl: z.url(), title: short.nullable(), description: short.nullable(),
  language: short.nullable(), extractionMode: z.literal('static_html'), extractedAt: z.iso.datetime(),
  contentHash: z.string().regex(/^[a-f0-9]{64}$/), blocks: z.array(blockSchema).max(limits.blocks),
  forms: z.array(formSchema).max(limits.forms),
  statistics: z.object({ blockCount: count, characters: count.max(limits.textChars), words: count,
    headings: count, links: count, buttons: count, forms: count, scripts: count, truncated: z.boolean() }),
  quality: z.object({ sufficient: z.boolean(), limitations: z.array(z.string()) }),
})
export type Block = z.infer<typeof blockSchema>
export type Form = z.infer<typeof formSchema>
export type PageContext = z.infer<typeof pageContextSchema>
export const extractionRequest = z.object({ url: z.string().min(1).max(limits.url) }).strict()
