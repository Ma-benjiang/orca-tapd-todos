import * as z from 'zod'

export const tapdStatusKeySchema = z.string().trim().min(1).max(200)
export const tapdStatusFieldsInputSchema = z
  .record(z.string().trim().min(1).max(120), z.string().max(20_000))
  .optional()
export const tapdStatusCommentSchema = z.string().max(20_000).optional()

export type TapdStatusFieldInputKind =
  | 'text'
  | 'textarea'
  | 'select'
  | 'multi-select'
  | 'user'
  | 'date'
  | 'datetime'
  | 'number'

export type TapdStatusFieldOption = {
  value: string
  label: string
}

export type TapdStatusField = {
  name: string
  label: string
  required: boolean
  inputKind: TapdStatusFieldInputKind
  isComment?: boolean
  options?: TapdStatusFieldOption[]
  defaultValue?: string
}

export type TapdStatusOption = {
  id: string
  label: string
  fields: TapdStatusField[]
}

export type TapdStatusMember = {
  nick: string
  name: string
}

export type TapdStatusMenuData = {
  current: string
  currentLabel: string
  options: TapdStatusOption[]
  members: TapdStatusMember[]
}
