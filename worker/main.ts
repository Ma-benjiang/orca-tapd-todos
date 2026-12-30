import { z } from 'zod'
import type { PluginWorkerOrcaApi } from './plugin-worker-api'
import { pageNumberSchema } from './tapd/contracts/external-task-source'
import { tapdTaskIdSchema, tapdTaskKindSchema } from './tapd/contracts/tapd-task-ref'
import { tapdCommentPageSchema } from './tapd/contracts/tapd-task-comments'
import {
  tapdStatusCommentSchema,
  tapdStatusFieldsInputSchema,
  tapdStatusKeySchema
} from './tapd/contracts/tapd-task-status'
import { listTapdComments } from './tapd/tapd-task-comments'
import { createTapdImagePreview } from './tapd/tapd-image-preview'
import {
  clearTapdLookupCache,
  getTapdTask,
  identifyTapdConnection,
  listTapdProjects,
  listTapdStoryTasks
} from './tapd/tapd-task-source'
import {
  clearTapdStatusCache,
  listTapdStatusOptions,
  updateTapdStatus
} from './tapd/tapd-task-status'
import { createTapdTodoList, getTapdBoardTodo, tapdTodoListQuerySchema } from './tapd/tapd-todos'

const connectionKey = 'tapd-connection'
const tokenSchema = z
  .string()
  .trim()
  .regex(/^[!-~]{1,2048}$/)
const sessionSchema = z.object({
  id: tapdTaskIdSchema,
  author: z.string().min(1).max(200),
  token: tokenSchema,
  companyId: tapdTaskIdSchema.optional()
})
type Session = z.infer<typeof sessionSchema>
const project = z.object({ projectId: tapdTaskIdSchema })
const task = project.extend({ kind: tapdTaskKindSchema, id: tapdTaskIdSchema })
const invalid = { ok: false, code: 'invalid' } as const

function reference(session: Session, payload: z.infer<typeof task>) {
  return {
    ...payload,
    connectionId: session.id,
    projectId: payload.projectId,
    sourceId: 'tapd' as const
  }
}

export default function activate(orca: PluginWorkerOrcaApi): void {
  const imagePreview = createTapdImagePreview()
  const todos = createTapdTodoList()

  async function getSession(): Promise<Session | null> {
    const stored = await orca.secrets.get(connectionKey)
    if (!stored) {
      return null
    }
    const result = sessionSchema.safeParse(JSON.parse(stored))
    return result.success ? result.data : null
  }

  function withSession<Schema extends z.ZodType, Result>(
    name: string,
    schema: Schema,
    execute: (value: z.output<Schema>, session: Session) => Promise<Result>
  ) {
    orca.panels.handle(name, async (payload) => {
      const data = schema.safeParse(payload)
      if (!data.success) {
        return invalid
      }
      const session = await getSession()
      return session ? execute(data.data, session) : { ok: false, code: 'credentials' }
    })
  }

  orca.panels.handle('connection', async () => {
    const session = await getSession()
    if (!session) {
      return { account: null }
    }
    const identity = await identifyTapdConnection(session.token)
    if (!identity.ok) {
      return identity.code === 'credentials' || identity.code === 'invalid'
        ? { account: null, stale: true }
        : { account: { id: session.id, name: session.author } }
    }
    if (
      identity.value.nick !== session.author ||
      identity.value.id !== session.id ||
      (identity.value.companyId && identity.value.companyId !== session.companyId)
    ) {
      await orca.secrets.set(
        connectionKey,
        JSON.stringify({
          id: identity.value.id,
          author: identity.value.nick,
          token: session.token,
          ...(identity.value.companyId ? { companyId: identity.value.companyId } : {})
        })
      )
    }
    return { account: { id: identity.value.id, name: identity.value.nick } }
  })

  orca.panels.handle('connect', async (payload) => {
    const input = z.object({ token: tokenSchema }).safeParse(payload)
    if (!input.success) {
      return invalid
    }
    const { token } = input.data
    const identity = await identifyTapdConnection(token)
    if (!identity.ok) {
      return identity
    }
    const account = { id: identity.value.id, name: identity.value.nick }
    await orca.secrets.set(
      connectionKey,
      JSON.stringify({
        id: account.id,
        author: account.name,
        token,
        ...(identity.value.companyId ? { companyId: identity.value.companyId } : {})
      })
    )
    imagePreview.clear()
    todos.clear()
    clearTapdLookupCache()
    clearTapdStatusCache()
    return { ok: true, value: account }
  })

  orca.panels.handle('disconnect', async () => {
    await orca.secrets.delete(connectionKey)
    imagePreview.clear()
    todos.clear()
    clearTapdLookupCache()
    clearTapdStatusCache()
    return { ok: true }
  })

  withSession('projects', z.object({}), async (_input, { author, token, companyId }) =>
    listTapdProjects(author, token, companyId)
  )

  withSession('item', task, (input, session) =>
    getTapdTask(reference(session, input), session.token)
  )

  withSession(
    'story-tasks',
    project.extend({ storyId: tapdTaskIdSchema, page: pageNumberSchema }),
    ({ projectId, storyId, page }, session) =>
      listTapdStoryTasks(projectId, storyId, page, session.token)
  )

  withSession('todo-list', tapdTodoListQuerySchema, async (query, session) =>
    todos.read(query, session)
  )

  withSession('todo-board-item', project.extend({ id: tapdTaskIdSchema }), ({ projectId, id }, { token }) =>
    getTapdBoardTodo(projectId, id, token)
  )

  withSession(
    'image-preview',
    project.extend({ imagePath: z.string().trim().min(1).max(2048) }),
    ({ projectId, imagePath }, session) => imagePreview.load(projectId, imagePath, session)
  )

  withSession(
    'image-preview-chunk',
    z.object({ handle: z.uuid(), index: z.number().int().positive().max(20) }),
    ({ handle, index }, session) => Promise.resolve(imagePreview.chunk(session.id, handle, index))
  )

  withSession('status-options', task, (input, session) =>
    listTapdStatusOptions(reference(session, input), session.token)
  )

  withSession(
    'status-change',
    task.extend({
      expectedStatus: tapdStatusKeySchema,
      status: tapdStatusKeySchema,
      fields: tapdStatusFieldsInputSchema,
      comment: tapdStatusCommentSchema
    }),
    (input, session) =>
      updateTapdStatus(
        reference(session, input),
        input.expectedStatus,
        input.status,
        input.fields,
        input.comment,
        session
      )
  )

  withSession('comments', task.extend({ page: tapdCommentPageSchema }), async (input, session) => {
    const result = await listTapdComments(reference(session, input), input.page, session.token)
    if (result.ok) {
      // The plugin request bridge limits the whole response to 1 MiB.
      for (const item of result.value.items) {
        if (item.body.length > 6000) {
          item.body = `${item.body.slice(0, 6000)}…`
        }
      }
    }
    return result
  })
}
