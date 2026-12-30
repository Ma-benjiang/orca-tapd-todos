import * as z from 'zod'

export const tapdCommentPageSchema = z.number().int().min(1).max(10_000)

export type TapdTaskComment = {
  id: string
  author: string
  title: string
  body: string
  created: string
}
export type TapdTaskComments = { items: TapdTaskComment[]; hasMore: boolean }
