import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { z } from 'zod'
import activate from '../worker.mjs'

test('simplified worker exposes only read-only TAPD handlers', async (t) => {
  const projectId = '12345678'
  const id = '1010000000000000001'
  const story = { id, workspace_id: projectId, name: 'Example story' }
  t.mock.method(globalThis, 'fetch', async (input, options) => {
    const url = new URL(input)
    assert.equal(options.method, 'GET')
    assert.equal(url.origin + url.pathname, 'https://api.tapd.cn/stories')
    return Response.json({ status: 1, data: [{ Story: story }] })
  })
  const handlers = new Map()
  activate({
    panels: { handle: (name, handler) => handlers.set(name, handler) },
    secrets: {
      get: async () => JSON.stringify({ id: '19', author: 'test', token: 'fixture-token' })
    }
  })

  for (const removed of [
    'items',
    'members',
    'create',
    'create-story-task',
    'edit',
    'comment',
    'orca-projects',
    'workspaces',
    'open-workspace',
    'start-workspace'
  ]) {
    assert.equal(handlers.has(removed), false, `Removed handler ${removed} should not exist`)
  }
  assert.equal(handlers.has('status-options'), true)
  assert.equal(handlers.has('status-change'), true)

  const call = async (name, payload) => {
    const bridge = z.json().safeParse(await handlers.get(name)(payload))
    assert.ok(bridge.success, `Orca rejected the ${name} response as non-JSON`)
    return bridge.data
  }
  const detail = await call('item', { projectId, kind: 'story', id })
  assert.equal(detail.ok, true)
  assert.equal(detail.value.id, id)
  assert.equal(detail.value.title, story.name)
  assert.equal(Object.hasOwn(detail.value, 'details'), false)
  assert.equal(Object.hasOwn(detail.value, 'description'), false)
})

test('item detail resolves parent story, release, and iteration names and caches them', async (t) => {
  const projectId = '12345678'
  const id = '1010000000000000099'
  const parentId = '1010000000000000011'
  const releaseId = '1112345678001000005'
  const iterationId = '1112345678001000008'
  const counts = { parent: 0, release: 0, iteration: 0 }
  t.mock.method(globalThis, 'fetch', async (input) => {
    const url = new URL(input)
    if (url.pathname === '/stories' && url.searchParams.get('id') === id) {
      return Response.json({
        status: 1,
        data: [{
          Story: {
            id,
            workspace_id: projectId,
            name: 'Story with refs',
            parent_id: parentId,
            release_id: releaseId,
            iteration_id: iterationId
          }
        }]
      })
    }
    if (url.pathname === '/stories' && url.searchParams.get('id') === parentId) {
      counts.parent += 1
      return Response.json({
        status: 1,
        data: [{ Story: { id: parentId, name: 'Parent Epic Story' } }]
      })
    }
    if (url.pathname === '/releases') {
      counts.release += 1
      assert.equal(url.searchParams.get('workspace_id'), projectId)
      assert.equal(url.searchParams.get('id'), releaseId)
      return Response.json({
        status: 1,
        data: [{ Release: { id: releaseId, name: 'Release v2.5' } }]
      })
    }
    if (url.pathname === '/iterations') {
      counts.iteration += 1
      assert.equal(url.searchParams.get('workspace_id'), projectId)
      assert.equal(url.searchParams.get('id'), iterationId)
      return Response.json({
        status: 1,
        data: [{ Iteration: { id: iterationId, name: 'Sprint 2026-Q4' } }]
      })
    }
    assert.fail(`Unexpected route ${url.pathname}?${url.searchParams}`)
  })
  const handlers = new Map()
  activate({
    panels: { handle: (name, handler) => handlers.set(name, handler) },
    secrets: {
      get: async () => JSON.stringify({ id: '19', author: 'test', token: 'fixture-token' })
    }
  })

  const first = z.json().parse(await handlers.get('item')({ projectId, kind: 'story', id }))
  const second = z.json().parse(await handlers.get('item')({ projectId, kind: 'story', id }))
  assert.equal(first.ok, true)
  assert.equal(first.value.details.relatedStoryName, 'Parent Epic Story')
  assert.equal(first.value.details.releaseId, releaseId)
  assert.equal(first.value.details.releaseName, 'Release v2.5')
  assert.equal(first.value.details.iterationId, iterationId)
  assert.equal(first.value.details.iterationName, 'Sprint 2026-Q4')
  assert.equal(second.value.details.relatedStoryName, 'Parent Epic Story')
  assert.equal(second.value.details.releaseName, 'Release v2.5')
  assert.equal(second.value.details.iterationName, 'Sprint 2026-Q4')
  assert.deepEqual(counts, { parent: 1, release: 1, iteration: 1 })
})

test('the sidebar can page through read-only tasks linked to a TAPD requirement', async (t) => {
  const projectId = '12345678'
  const storyId = '1010000000000000001'
  const taskId = '1010000000000000042'
  const calls = []
  t.mock.method(globalThis, 'fetch', async (input) => {
    const url = new URL(input)
    calls.push(url)
    const related = (id, name) => ({ Task: { id, workspace_id: projectId, story_id: storyId, name } })
    const data = url.searchParams.get('page') === '1'
      ? Array.from({ length: 30 }, (_, index) => related(String(101 + index), `Task ${index + 1}`))
      : [related(taskId, 'Verify the completed workflow')]
    return Response.json({ status: 1, data })
  })
  const handlers = new Map()
  activate({
    panels: { handle: (name, handler) => handlers.set(name, handler) },
    secrets: {
      get: async () => JSON.stringify({ id: '19', author: 'test', token: 'fixture-token' })
    }
  })

  const list = handlers.get('story-tasks')
  assert.ok(list, 'the panel can request tasks for a requirement')
  const first = z.json().parse(await list({ projectId, storyId, page: 1 }))
  const second = z.json().parse(await list({ projectId, storyId, page: 2 }))

  assert.equal(first.ok, true)
  assert.equal(first.value.items.length, 30)
  assert.equal(first.value.hasMore, true)
  assert.equal(second.ok, true)
  assert.equal(second.value.hasMore, false)
  assert.deepEqual(second.value.items.map(({ id, title }) => [id, title]), [
    [taskId, 'Verify the completed workflow']
  ])
  assert.deepEqual(calls.map(({ pathname, searchParams }) => [
    pathname, searchParams.get('workspace_id'), searchParams.get('story_id'), searchParams.get('page')
  ]), [
    ['/tasks', projectId, storyId, '1'],
    ['/tasks', projectId, storyId, '2']
  ])
})

test('status-options and status-change support workflow transitions with required extra fields and comments', async (t) => {
  const projectId = '12345678'
  const id = '1010000000000000055'
  const workitemTypeId = '1112345678001000001'
  let currentStatus = 'status_1'
  const writes = []
  t.mock.method(globalThis, 'fetch', async (input, options) => {
    const url = new URL(input)
    if (url.pathname === '/stories' && options.method === 'GET') {
      return Response.json({
        status: 1,
        data: [{
          Story: {
            id,
            workspace_id: projectId,
            name: 'Workflow story',
            status: currentStatus,
            workitem_type_id: workitemTypeId,
            owner: 'alice;'
          }
        }]
      })
    }
    if (url.pathname === '/workflows/status_map') {
      return Response.json({
        status: 1,
        data: { status_1: '新建', status_2: '设计中', status_3: '开发中' }
      })
    }
    if (url.pathname === '/workflows/all_transitions') {
      return Response.json({
        status: 1,
        data: [
          { StepPrevious: 'status_1', StepNext: 'status_2', Appendfield: [] },
          {
            StepPrevious: 'status_1',
            StepNext: 'status_3',
            Appendfield: [
              { DBModel: 'Story', FieldName: 'owner', Notnull: 'yes', Sort: '1' },
              { DBModel: 'Story', FieldName: 'custom_field_one', Notnull: 'yes', Sort: '2' },
              { DBModel: 'Comment', FieldName: 'description', Notnull: 'no', Sort: '3' }
            ]
          }
        ]
      })
    }
    if (url.pathname === '/stories/get_fields_info') {
      return Response.json({
        status: 1,
        data: {
          owner: { name: 'owner', label: '处理人', html_type: 'user_chooser', options: [] },
          custom_field_one: {
            name: 'custom_field_one',
            label: '评审结果',
            html_type: 'select',
            options: { pass: '通过', reject: '打回' }
          }
        }
      })
    }
    if (url.pathname === '/workspaces/users') {
      return Response.json({
        status: 1,
        data: [
          { UserWorkspace: { user: '', name: '' } },
          { UserWorkspace: { user: 'bob', name: null } },
          { UserWorkspace: { user: 'alice', name: 'Alice' } }
        ]
      })
    }
    if (url.pathname === '/stories' && options.method === 'POST') {
      const body = Object.fromEntries(options.body)
      writes.push({ path: url.pathname, body })
      currentStatus = body.status
      return Response.json({ status: 1, data: { Story: { id, workspace_id: projectId } } })
    }
    if (url.pathname === '/comments' && options.method === 'POST') {
      writes.push({ path: url.pathname, body: Object.fromEntries(options.body) })
      return Response.json({ status: 1, data: { Comment: { id: '9001' } } })
    }
    assert.fail(`Unexpected route ${options.method} ${url.pathname}`)
  })
  const handlers = new Map()
  activate({
    panels: { handle: (name, handler) => handlers.set(name, handler) },
    secrets: {
      get: async () => JSON.stringify({ id: '19', author: 'test', token: 'fixture-token' })
    }
  })

  const menu = z.json().parse(await handlers.get('status-options')({ projectId, kind: 'story', id }))
  assert.equal(menu.ok, true)
  assert.equal(menu.value.current, 'status_1')
  assert.equal(menu.value.currentLabel, '新建')
  assert.deepEqual(menu.value.members, [
    { nick: 'alice', name: 'Alice' },
    { nick: 'bob', name: '' }
  ])
  assert.deepEqual(menu.value.options, [
    { id: 'status_2', label: '设计中', fields: [] },
    {
      id: 'status_3',
      label: '开发中',
      fields: [
        {
          name: 'owner',
          label: '处理人',
          required: true,
          inputKind: 'user',
          defaultValue: 'alice;'
        },
        {
          name: 'custom_field_one',
          label: '评审结果',
          required: true,
          inputKind: 'select',
          options: [
            { value: 'pass', label: '通过' },
            { value: 'reject', label: '打回' }
          ]
        },
        {
          name: 'comment',
          label: '流转评论',
          required: false,
          inputKind: 'textarea',
          isComment: true
        }
      ]
    }
  ])

  const missingRequired = z.json().parse(
    await handlers.get('status-change')({
      projectId,
      kind: 'story',
      id,
      expectedStatus: 'status_1',
      status: 'status_3',
      fields: { owner: 'alice' }
    })
  )
  assert.deepEqual(missingRequired, { ok: false, code: 'invalid' })

  const updated = z.json().parse(
    await handlers.get('status-change')({
      projectId,
      kind: 'story',
      id,
      expectedStatus: 'status_1',
      status: 'status_3',
      fields: { owner: 'alice', custom_field_one: 'pass' },
      comment: '开始开发'
    })
  )
  assert.equal(updated.ok, true)
  assert.equal(updated.value.status, 'status_3')
  assert.equal(updated.value.statusLabel, '开发中')
  assert.deepEqual(writes, [
    {
      path: '/stories',
      body: {
        workspace_id: projectId,
        id,
        status: 'status_3',
        current_user: 'test',
        owner: 'alice',
        custom_field_one: 'pass'
      }
    },
    {
      path: '/comments',
      body: {
        workspace_id: projectId,
        entry_id: id,
        entry_type: 'stories',
        author: 'test',
        description: '<p>开始开发</p>'
      }
    }
  ])
})

test('panel markup keeps My To-Dos, Object ID, and status picker while omitting project list, edit, and workspace controls', async () => {
  const html = await readFile(resolve(import.meta.dirname, '../panel/index.html'), 'utf8')
  assert.match(html, /id="todos"/)
  assert.match(html, /id="item-object-id"/)
  assert.match(html, /id="copy-object-id"/)
  assert.match(html, /id="status-form"/)
  assert.match(html, /id="status-pills"/)
  assert.ok(
    html.indexOf('id="metadata-title"') < html.indexOf('id="description-title"'),
    'Metadata section should appear before description section'
  )
  for (const forbidden of [
    'id="list"',
    'id="list-navigation"',
    'id="edit"',
    'id="editor"',
    'id="comment-form"',
    'id="new-related-task"',
    'id="start"',
    'id="linked-workspaces"',
    'id="workspace"',
    'id="start-form"'
  ]) {
    assert.equal(html.includes(forbidden), false, `Panel HTML should not contain ${forbidden}`)
  }
})
