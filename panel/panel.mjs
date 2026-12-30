import {
  announce,
  avatarInitial,
  byId,
  copyText,
  externalLink,
  field,
  formatObjectId,
  isOverdue,
  kinds,
  node,
  on,
  openExternal,
  priorityTone,
  request,
  richText,
  run,
  statusText,
  statusTone,
  submit,
  tapd,
  view
} from './view.mjs'
import { createTodoView } from './todos.mjs'

let account = null
let task = null
let detailContext = null
let relatedTasks = null
let todosDirty = false
let statusMenu = null
let selectedStatus = ''
let commentPage = 0
let commentCount = 0
let copyResetTimer = null
let currentScreen = 'connection'

const ref = () => ({ projectId: detailContext.project.id, kind: detailContext.kind, id: task.id })

function updateTopbar(screen, { title = 'TAPD 待办', count = null, canBack = false } = {}) {
  currentScreen = screen
  byId('topbar-title').textContent = title
  const countBadge = byId('topbar-count')
  countBadge.textContent = count == null ? '' : String(count)
  countBadge.hidden = count == null || screen !== 'todos'
  byId('topbar-back').hidden = !canBack
  byId('refresh-todos').hidden = screen !== 'todos'
  byId('external').hidden = screen !== 'detail'
  byId('settings-button').hidden = !account || screen === 'connection'
}

const todoView = createTodoView(
  (item) =>
    void run(() =>
      openDetail(item.id, {
        project: item.project,
        kind: item.kind,
        typeLabel: item.typeLabel
      })
    ),
  (count) => {
    if (currentScreen === 'todos') {
      const badge = byId('topbar-count')
      badge.textContent = count == null ? '' : String(count)
      badge.hidden = count == null
    }
  },
  () => {
    account = null
    todoView.reset()
    connectionView(true)
  }
)

function showTodos(refresh = false) {
  updateTopbar('todos', { title: '我的待办', canBack: false })
  todoView.show(refresh)
}

function connectionView(stale = false) {
  const connected = Boolean(account)
  const status = byId('connection-status')
  status.textContent = connected ? '已连接' : stale ? '令牌失效' : '未连接'
  status.dataset.connected = String(connected)
  status.dataset.stale = String(stale && !connected)
  const accountLabel = byId('account')
  accountLabel.textContent = account
    ? `当前账号 · ${account.name}`
    : stale
      ? '已保存的 TAPD 令牌无效或已过期，请重新验证。'
      : ''
  accountLabel.hidden = !accountLabel.textContent
  byId('connection-token').placeholder = connected ? '粘贴新的个人访问令牌' : '粘贴个人访问令牌'
  byId('disconnect').hidden = !connected
  byId('connection-back').hidden = !connected
  updateTopbar('connection', { title: '连接设置', canBack: connected })
  view('connection')
  if (stale) {
    announce('TAPD 令牌已失效，请重新验证。', 'error')
  }
}

async function loadTodos(refresh = false) {
  showTodos(refresh)
}

function closeStatusPicker() {
  statusMenu = null
  selectedStatus = ''
  byId('status-form').hidden = true
  byId('status-pills').replaceChildren()
  byId('status-extra-fields').replaceChildren()
  byId('status-extra-fields').hidden = true
  byId('status-submit').disabled = true
  const trigger = byId('item-badges').querySelector('.status-trigger')
  if (trigger) {
    trigger.setAttribute('aria-expanded', 'false')
  }
}

function buildUserPicker(fieldDef, members) {
  const container = node('div', '', 'user-picker')
  container.dataset.userField = fieldDef.name
  const hidden = document.createElement('input')
  hidden.type = 'hidden'
  hidden.name = fieldDef.name
  const chips = node('div', '', 'user-picker-chips')
  const search = document.createElement('input')
  search.type = 'search'
  search.className = 'user-picker-search'
  search.autocomplete = 'off'
  search.placeholder = members.length
    ? '点击选择或搜索成员（回车可添加）'
    : '输入成员账号（多人用 ; 分隔，回车添加）'
  const dropdown = node('div', '', 'user-picker-dropdown')
  dropdown.hidden = true

  const memberLabels = new Map(
    members.map(({ nick, name }) => [nick, name && name !== nick ? `${name} (${nick})` : nick])
  )
  const selected = []
  for (const part of (fieldDef.defaultValue ?? '').split(/[;,]/)) {
    const nick = part.trim()
    if (nick && !selected.includes(nick)) {
      selected.push(nick)
    }
  }

  function syncValue() {
    hidden.value = selected.join(';')
  }

  function renderChips() {
    chips.replaceChildren(
      ...selected.map((nick) => {
        const display = memberLabels.get(nick) ?? nick
        const chip = node('span', '', 'user-chip')
        chip.append(node('span', avatarInitial(display), 'avatar-dot'), node('span', display))
        const remove = node('button', '×', 'user-chip-remove')
        remove.type = 'button'
        remove.setAttribute('aria-label', `移除 ${nick}`)
        remove.addEventListener('click', () => {
          const index = selected.indexOf(nick)
          if (index !== -1) {
            selected.splice(index, 1)
            syncValue()
            renderChips()
            if (!dropdown.hidden) renderDropdown()
          }
        })
        chip.append(remove)
        return chip
      })
    )
  }

  function toggleMember(nick) {
    const index = selected.indexOf(nick)
    if (index === -1) {
      selected.push(nick)
    } else {
      selected.splice(index, 1)
    }
    syncValue()
    renderChips()
    renderDropdown()
  }

  function renderDropdown() {
    const query = search.value.trim().toLocaleLowerCase()
    const matches = members.filter(
      ({ nick, name }) =>
        !query ||
        nick.toLocaleLowerCase().includes(query) ||
        name.toLocaleLowerCase().includes(query)
    )
    if (!matches.length) {
      dropdown.replaceChildren(
        node(
          'p',
          members.length
            ? '没有匹配的成员，按回车可直接添加输入内容。'
            : '未获取到成员列表，可输入账号后按回车添加。',
          'muted user-picker-empty'
        )
      )
      return
    }
    dropdown.replaceChildren(
      ...matches.map(({ nick, name }) => {
        const isSelected = selected.includes(nick)
        const display = name && name !== nick ? `${name} (${nick})` : nick
        const option = node('button', '', `user-option${isSelected ? ' is-selected' : ''}`)
        option.type = 'button'
        const main = node('span', '', 'user-option-main')
        main.append(
          node('span', avatarInitial(name || nick), 'avatar-dot'),
          node('span', display, 'user-option-name')
        )
        option.append(main, node('span', isSelected ? '✓' : '', 'muted'))
        option.addEventListener('mousedown', (event) => {
          event.preventDefault()
        })
        option.addEventListener('click', () => {
          toggleMember(nick)
          search.value = ''
          search.focus()
        })
        return option
      })
    )
  }

  search.addEventListener('focus', () => {
    dropdown.hidden = false
    renderDropdown()
  })
  search.addEventListener('click', () => {
    dropdown.hidden = false
    renderDropdown()
  })
  search.addEventListener('input', () => {
    dropdown.hidden = false
    renderDropdown()
  })
  search.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.stopPropagation()
      dropdown.hidden = true
      return
    }
    if (event.key === 'Enter') {
      event.preventDefault()
      const raw = search.value.trim()
      if (!raw) return
      const lower = raw.toLocaleLowerCase()
      const exact = members.find(
        ({ nick, name }) => nick.toLocaleLowerCase() === lower || name.toLocaleLowerCase() === lower
      )
      if (exact) {
        if (!selected.includes(exact.nick)) {
          selected.push(exact.nick)
        }
      } else {
        for (const part of raw.split(/[;,]/)) {
          const nick = part.trim()
          if (nick && !selected.includes(nick)) {
            selected.push(nick)
          }
        }
      }
      search.value = ''
      syncValue()
      renderChips()
      renderDropdown()
    }
  })
  container.addEventListener('focusout', (event) => {
    if (!container.contains(event.relatedTarget)) {
      dropdown.hidden = true
    }
  })

  syncValue()
  renderChips()
  container.append(hidden, chips, search, dropdown)
  return container
}

function buildStatusFieldControl(fieldDef) {
  if (fieldDef.inputKind === 'user') {
    const wrapper = node('div', '', 'stack compact')
    const title = node('span', '', 'status-field-label')
    title.append(node('span', fieldDef.label))
    if (fieldDef.required) {
      title.append(node('span', '*', 'required-mark'))
    }
    wrapper.append(title, buildUserPicker(fieldDef, statusMenu?.members ?? []))
    return wrapper
  }

  const wrapper = node('label', '', 'stack compact')
  const title = node('span', '', 'status-field-label')
  title.append(node('span', fieldDef.label))
  if (fieldDef.required) {
    title.append(node('span', '*', 'required-mark'))
  }
  wrapper.append(title)

  if (fieldDef.inputKind === 'select' && fieldDef.options?.length) {
    const select = document.createElement('select')
    select.name = fieldDef.name
    select.required = fieldDef.required
    select.append(new Option(`请选择${fieldDef.label}`, ''))
    for (const opt of fieldDef.options) {
      select.append(new Option(opt.label, opt.value))
    }
    if (fieldDef.defaultValue) {
      const matched = fieldDef.options.find(
        (opt) => opt.value === fieldDef.defaultValue || opt.label === fieldDef.defaultValue
      )
      if (matched) {
        select.value = matched.value
      }
    }
    wrapper.append(select)
    return wrapper
  }

  if (fieldDef.inputKind === 'multi-select' && fieldDef.options?.length) {
    const group = node('div', '', 'status-multi-select')
    group.dataset.multiField = fieldDef.name
    group.dataset.required = String(fieldDef.required)
    const defaults = new Set(
      (fieldDef.defaultValue ?? '')
        .split(/[|;]/)
        .map((value) => value.trim())
        .filter(Boolean)
    )
    for (const opt of fieldDef.options) {
      const item = node('label', '', 'check')
      const checkbox = document.createElement('input')
      checkbox.type = 'checkbox'
      checkbox.value = opt.value
      checkbox.checked = defaults.has(opt.value) || defaults.has(opt.label)
      item.append(checkbox, opt.label)
      group.append(item)
    }
    wrapper.append(group)
    return wrapper
  }

  if (fieldDef.inputKind === 'textarea') {
    const textarea = document.createElement('textarea')
    textarea.name = fieldDef.name
    textarea.rows = 3
    textarea.required = fieldDef.required
    textarea.maxLength = 20000
    if (fieldDef.defaultValue) {
      textarea.value = fieldDef.defaultValue
    }
    if (fieldDef.isComment) {
      textarea.placeholder = '输入流转说明'
    }
    wrapper.append(textarea)
    return wrapper
  }

  const input = document.createElement('input')
  input.name = fieldDef.name
  input.required = fieldDef.required
  if (fieldDef.inputKind === 'date') {
    input.type = 'date'
    if (fieldDef.defaultValue) {
      input.value = fieldDef.defaultValue.slice(0, 10)
    }
  } else if (fieldDef.inputKind === 'datetime') {
    input.type = 'datetime-local'
    if (fieldDef.defaultValue) {
      input.value = fieldDef.defaultValue.replace(' ', 'T').slice(0, 16)
    }
  } else if (fieldDef.inputKind === 'number') {
    input.type = 'number'
    input.step = 'any'
    if (fieldDef.defaultValue) {
      input.value = fieldDef.defaultValue
    }
  } else {
    input.type = 'text'
    if (fieldDef.defaultValue) {
      input.value = fieldDef.defaultValue
    }
  }
  wrapper.append(input)
  return wrapper
}

function renderStatusExtraFields() {
  const container = byId('status-extra-fields')
  const option = statusMenu?.options.find(({ id }) => id === selectedStatus)
  const fields = option?.fields ?? []
  container.replaceChildren(...fields.map((fieldDef) => buildStatusFieldControl(fieldDef)))
  container.hidden = !fields.length
}

function renderStatusPicker() {
  const container = byId('status-pills')
  const currentPill = node('button', '', 'status-pill is-current')
  currentPill.type = 'button'
  currentPill.disabled = true
  const currentMain = node('span', '', 'status-pill-main')
  const currentDot = node('span', '', 'status-dot')
  currentDot.dataset.tone = statusTone(statusMenu.currentLabel)
  currentMain.append(currentDot, node('span', statusMenu.currentLabel))
  currentPill.append(currentMain, node('span', '(当前)', 'status-pill-tag'))

  const optionPills = statusMenu.options.map(({ id, label }) => {
    const isSelected = selectedStatus === id
    const pill = node('button', '', `status-pill${isSelected ? ' is-selected' : ''}`)
    pill.type = 'button'
    pill.setAttribute('role', 'radio')
    pill.setAttribute('aria-checked', String(isSelected))
    const main = node('span', '', 'status-pill-main')
    const dot = node('span', '', 'status-dot')
    dot.dataset.tone = statusTone(label)
    main.append(dot, node('span', label))
    pill.append(main)
    if (isSelected) {
      pill.append(node('span', '✓'))
    }
    pill.addEventListener('click', () => {
      if (selectedStatus === id) return
      selectedStatus = id
      renderStatusPicker()
      renderStatusExtraFields()
    })
    return pill
  })
  container.replaceChildren(currentPill, ...optionPills)
  byId('status-submit').disabled = !selectedStatus
}

async function toggleStatusPicker() {
  if (!byId('status-form').hidden) {
    closeStatusPicker()
    return
  }
  const menu = await tapd('status-options', ref())
  if (!menu.options.length) {
    announce('当前工单没有可用的状态流转。')
    return
  }
  statusMenu = menu
  selectedStatus = ''
  renderStatusPicker()
  renderStatusExtraFields()
  byId('status-form').hidden = false
  const trigger = byId('item-badges').querySelector('.status-trigger')
  if (trigger) {
    trigger.setAttribute('aria-expanded', 'true')
  }
}

function buildProgressNode(percent) {
  const wrap = node('span', '', 'prop-progress')
  const bar = node('span', '', 'prop-progress-bar')
  const fill = node('span', '', 'prop-progress-fill')
  fill.style.width = `${Math.max(0, Math.min(100, percent))}%`
  bar.append(fill)
  wrap.append(bar, node('span', `${percent}%`, 'muted'))
  return wrap
}

function renderTask() {
  const details = task.details ?? {}
  const { project: itemProject, kind: itemKind, typeLabel } = detailContext
  const label = typeLabel && !['STORY', 'BUG', 'TASK', 'ITEM'].includes(typeLabel)
    ? typeLabel
    : kinds[typeLabel === 'TASK' ? 'task' : itemKind]
  const objectId = formatObjectId(itemKind, task.id)

  const refEl = byId('item-reference')
  const typeBadge = node('span', label, 'type-badge')
  typeBadge.dataset.kind = itemKind
  refEl.replaceChildren(typeBadge, node('span', itemProject.name))

  byId('item-object-id').textContent = objectId
  clearTimeout(copyResetTimer)
  byId('copy-object-id').classList.remove('is-copied')
  byId('copy-object-id-text').textContent = '复制'
  byId('item-title').textContent = task.title

  const currentStatusLabel = statusText(itemKind, task)
  const badges = []
  if (currentStatusLabel) {
    const dot = node('span', '', 'status-dot')
    dot.dataset.tone = statusTone(currentStatusLabel)
    if (itemKind === 'board') {
      const badge = node('span', '', 'pill')
      badge.append(dot, node('span', currentStatusLabel))
      badges.push(badge)
    } else {
      const trigger = node('button', '', 'pill status-trigger')
      trigger.type = 'button'
      trigger.title = '点击流转状态'
      trigger.setAttribute('aria-expanded', 'false')
      const chevron = node('span', '▾', 'chevron-mini')
      trigger.append(dot, node('span', currentStatusLabel), chevron)
      trigger.addEventListener('click', () => void run(toggleStatusPicker, '正在获取可流转状态…'))
      badges.push(trigger)
    }
  }
  if (task.priority) {
    const tone = priorityTone(task.priority)
    const pri = node('span', task.priority, `pill${tone !== 'normal' ? ` meta-item is-priority-${tone}` : ''}`)
    badges.push(pri)
  }
  byId('item-badges').replaceChildren(...badges)
  closeStatusPicker()

  byId('item-description').replaceChildren(richText(task.description, task.url, itemProject.id))

  const relatedStory = details.relatedStoryId
    ? externalLink(`/tapd_fe/${itemProject.id}/story/detail/${details.relatedStoryId}`, task.url)
    : null
  if (relatedStory) {
    relatedStory.textContent = `${details.relatedStoryName || `#${details.relatedStoryId}`} ↗`
    relatedStory.title = details.relatedStoryName
      ? `${details.relatedStoryName} (#${details.relatedStoryId})`
      : `#${details.relatedStoryId}`
  }

  const dueValue = details.due
    ? node(
        'span',
        details.due,
        isOverdue(details.due) && statusTone(currentStatusLabel) !== 'done' ? 'meta-item is-overdue' : ''
      )
    : null

  const properties = [
    ['负责人', task.assignee || '未分配', false],
    ['创建人', task.creator, false],
    ['开发人员', details.developer, false],
    ['所属模块', details.module, false],
    ['迭代', details.iterationName || details.iterationId, false],
    ['发布计划', details.releaseName || details.releaseId, false],
    [itemKind === 'story' ? '父需求' : '关联需求', relatedStory, true],
    ['进度', details.progress == null ? null : buildProgressNode(details.progress), false],
    ['预计开始', details.begin, false],
    ['预计结束', dueValue, false],
    ['完成时间', details.completed, false],
    ['创建时间', details.created, false],
    ['最近更新', task.modified, false],
    ['预估工时', details.effort, false],
    ['完成工时', details.completedEffort, false],
    ['剩余工时', details.remainingEffort, false]
  ]
  byId('item-metadata').replaceChildren(
    ...properties
      .filter(([, value]) => value != null && value !== '')
      .map(([name, value, wide]) => {
        const group = node('div', '', `detail-prop${wide ? ' is-wide' : ''}`)
        const valueNode = node('dd')
        valueNode.append(value instanceof HTMLElement ? value : String(value))
        group.append(node('dt', name), valueNode)
        return group
      })
  )
  const labels = byId('item-labels')
  labels.hidden = !task.labels?.length
  labels.replaceChildren(
    ...(task.labels ?? []).map((itemLabel) => node('span', `# ${itemLabel}`, 'tag-pill'))
  )
}

function relatedTaskStatus(message) {
  const status = byId('related-task-status')
  status.textContent = message
  status.hidden = !message
}

function showRelatedTasks() {
  const isStory = detailContext.kind === 'story' && detailContext.typeLabel !== 'TASK'
  relatedTasks = isStory ? { context: detailContext, storyId: task.id, page: 0, ids: new Set() } : null
  byId('related-tasks').hidden = !isStory
  byId('related-task-results').replaceChildren()
  byId('related-task-count').hidden = true
  byId('more-related-tasks').hidden = true
  if (isStory) void loadRelatedTasks()
}

function addRelatedTask(list, item) {
  if (list.ids.has(item.id)) return
  const { context, storyId } = list
  const taskContext = {
    project: context.project,
    kind: 'task',
    parentStory: { id: storyId, context }
  }
  const card = node('div', '', 'todo-card')
  card.tabIndex = 0
  card.setAttribute('role', 'button')
  const top = node('div', '', 'todo-card-top')
  const badge = node('span', '任务', 'type-badge')
  badge.dataset.kind = 'task'
  const statusLabel = statusText('task', item)
  const statusChip = node('span', '', 'status-chip')
  const dot = node('span', '', 'status-dot')
  dot.dataset.tone = statusTone(statusLabel)
  statusChip.append(dot, node('span', statusLabel))
  top.append(badge, statusChip)

  const title = node('div', item.title, 'todo-card-title')
  const bottom = node('div', '', 'todo-card-bottom')
  bottom.append(node('span', item.assignee || '未分配', 'meta-item'))
  if (item.modified) {
    bottom.append(node('span', item.modified.slice(0, 10), 'meta-item'))
  }
  card.append(top, title, bottom)
  card.addEventListener('click', () => void run(() => openDetail(item.id, taskContext), '正在加载任务…'))
  card.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      void run(() => openDetail(item.id, taskContext), '正在加载任务…')
    }
  })

  list.ids.add(item.id)
  byId('related-task-results').append(card)
  const countBadge = byId('related-task-count')
  countBadge.textContent = String(list.ids.size)
  countBadge.hidden = false
  return card
}

async function loadRelatedTasks() {
  const list = relatedTasks
  if (!list) return

  const { context, storyId } = list
  const page = list.page + 1
  const more = byId('more-related-tasks')
  more.disabled = true
  relatedTaskStatus('正在加载关联任务…')
  try {
    const result = await tapd('story-tasks', { projectId: context.project.id, storyId, page })
    if (list !== relatedTasks) return

    for (const item of result.items) {
      addRelatedTask(list, item)
    }
    list.page = page
    relatedTaskStatus(list.ids.size ? '' : '暂无关联任务')
    more.textContent = '加载更多任务'
    more.hidden = !result.hasMore
  } catch {
    if (list !== relatedTasks) return

    relatedTaskStatus('无法加载关联任务')
    more.textContent = '重试'
    more.hidden = false
  } finally {
    if (list === relatedTasks) more.disabled = false
  }
}

async function loadComments(reset) {
  const page = reset ? 1 : commentPage + 1
  const result = await tapd('comments', { ...ref(), page })
  const comments = result.items.map(({ author, created, body }) => {
    const article = node('article', '', 'comment stack compact')
    const head = node('div', '', 'comment-head')
    const authorWrap = node('span', '', 'comment-author')
    authorWrap.append(node('span', avatarInitial(author), 'avatar-dot'), node('span', author))
    head.append(authorWrap, node('small', created))
    const content = node('div', '', 'detail-content')
    content.append(richText(body, task.url, detailContext.project.id, '暂无评论内容。'))
    article.append(head, content)
    return article
  })
  if (reset) {
    commentCount = comments.length
    byId('comments').replaceChildren(...comments)
    if (!comments.length) {
      byId('comments').append(node('p', '暂无评论', 'muted'))
    }
  } else {
    commentCount += comments.length
    byId('comments').append(...comments)
  }
  const badge = byId('comments-count')
  badge.textContent = String(commentCount)
  badge.hidden = commentCount === 0
  commentPage = page
  byId('more-comments').hidden = !result.hasMore
}

async function openDetail(id, context) {
  const payload = { projectId: context.project.id, id }
  const board = context.kind === 'board'
  const loaded = board
    ? await tapd('todo-board-item', payload)
    : await tapd('item', { ...payload, kind: context.kind })
  if (!loaded) {
    announce('工单不存在或已被移动。', 'error')
    return
  }
  detailContext = context
  task = loaded
  renderTask()
  byId('comments').replaceChildren()
  byId('comments-count').hidden = true
  byId('more-comments').hidden = true
  byId('comments-section').hidden = board
  byId('detail-back').textContent = context.parentStory ? '← 需求详情' : '← 我的待办'
  todoView.pause()
  updateTopbar('detail', {
    title: context.parentStory ? '任务详情' : '待办详情',
    canBack: true
  })
  view('detail')
  showRelatedTasks()
  if (!board) {
    try {
      await loadComments(true)
    } catch {
      byId('comments').append(node('p', '无法加载评论，可返回列表后重试。', 'muted'))
    }
  }
}

function goBack() {
  if (currentScreen === 'connection') {
    if (!account) return
    announce('')
    showTodos()
    return
  }
  if (currentScreen === 'detail') {
    void run(async () => {
      const { parentStory } = detailContext
      if (parentStory) {
        await openDetail(parentStory.id, parentStory.context)
        return
      }
      showTodos(todosDirty)
      todosDirty = false
    })
  }
}

on('topbar-back', goBack)
on('detail-back', goBack)
on('settings-button', () => {
  announce('')
  todoView.pause()
  connectionView()
})
on('toggle-token-visibility', () => {
  const input = byId('connection-token')
  input.type = input.type === 'password' ? 'text' : 'password'
})
on('get-token', async (event) => {
  event.preventDefault()
  await openExternal(
    event.currentTarget.href,
    '无法打开 TAPD。请在浏览器进入「我的设置 → 个人访问令牌」。'
  )
})
on('connection-back', goBack)
on(
  'disconnect',
  () =>
    void run(async () => {
      await request('disconnect')
      todoView.reset()
      todosDirty = false
      account = null
      task = null
      detailContext = null
      relatedTasks = null
      connectionView()
      announce('已断开 TAPD 连接。')
    })
)
submit(
  'connect-form',
  async (form) => {
    const token = field(form, 'token').value
    field(form, 'token').value = ''
    account = await tapd('connect', { token })
    todoView.reset()
    todosDirty = false
    try {
      await loadTodos(true)
      announce('TAPD 已连接', 'success')
    } catch {
      connectionView()
      announce('令牌已保存，目前无法获取项目。', 'error')
    }
  },
  '正在验证 TAPD 连接…'
)
on('refresh-todos', () => {
  todoView.refresh()
  todosDirty = false
})
on('more-related-tasks', () => void loadRelatedTasks())
on('external', () => void openExternal(task.url, '无法打开 TAPD 链接。'))
on('status-cancel', closeStatusPicker)
on('status-close-x', closeStatusPicker)

submit(
  'status-form',
  async (form) => {
    if (!statusMenu || !selectedStatus) return
    const option = statusMenu.options.find(({ id }) => id === selectedStatus)
    const extraFields = {}
    let comment
    for (const fieldDef of option?.fields ?? []) {
      let value = ''
      if (fieldDef.inputKind === 'multi-select' && fieldDef.options?.length) {
        const group = form.querySelector(`[data-multi-field="${CSS.escape(fieldDef.name)}"]`)
        const checked = [...(group?.querySelectorAll('input[type="checkbox"]:checked') ?? [])]
          .map((input) => input.value)
        value = checked.join('|')
      } else if (fieldDef.inputKind === 'user') {
        const picker = form.querySelector(`[data-user-field="${CSS.escape(fieldDef.name)}"]`)
        const selectedValue = field(form, fieldDef.name)?.value?.trim() ?? ''
        const pendingInput = picker?.querySelector('.user-picker-search')?.value?.trim() ?? ''
        const parts = [...selectedValue.split(/[;,]/), ...pendingInput.split(/[;,]/)]
          .map((item) => item.trim())
          .filter(Boolean)
        value = [...new Set(parts)].join(';')
      } else {
        const control = field(form, fieldDef.name)
        value = control?.value?.trim() ?? ''
        if (fieldDef.inputKind === 'datetime' && value) {
          value = `${value.replace('T', ' ')}:00`.slice(0, 19)
        }
      }
      if (fieldDef.required && !value) {
        announce(`请填写必填项：${fieldDef.label}`, 'error')
        return
      }
      if (fieldDef.isComment) {
        comment = value
      } else if (value) {
        extraFields[fieldDef.name] = value
      }
    }
    task = await tapd('status-change', {
      ...ref(),
      expectedStatus: statusMenu.current,
      status: selectedStatus,
      ...(Object.keys(extraFields).length ? { fields: extraFields } : {}),
      ...(comment ? { comment } : {})
    })
    todosDirty = true
    renderTask()
    if (comment && detailContext.kind !== 'board') {
      await loadComments(true).catch(() => {})
    }
    announce('状态已更新', 'success')
  },
  '正在流转状态…'
)

on('copy-object-id', async () => {
  if (!task?.id || !detailContext) return
  const objectId = formatObjectId(detailContext.kind, task.id)
  const copied = await copyText(objectId)
  if (copied) {
    const copyButton = byId('copy-object-id')
    copyButton.classList.add('is-copied')
    byId('copy-object-id-text').textContent = '已复制'
    clearTimeout(copyResetTimer)
    copyResetTimer = setTimeout(() => {
      copyButton.classList.remove('is-copied')
      byId('copy-object-id-text').textContent = '复制'
    }, 1500)
    announce(`已复制 ${objectId}`, 'success')
  } else {
    announce('复制失败，请手动选中对象 ID 复制。', 'error')
  }
})
on('more-comments', () => void run(() => loadComments(false)))

// Keyboard shortcuts: Esc to close/back, '/' to search in todos
document.addEventListener('keydown', (event) => {
  const tag = document.activeElement?.tagName
  const isTyping = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
  if (event.key === 'Escape') {
    if (currentScreen === 'detail' && !byId('status-form').hidden) {
      closeStatusPicker()
      return
    }
    if (currentScreen === 'detail' || (currentScreen === 'connection' && account)) {
      goBack()
    }
    return
  }
  if (event.key === '/' && !isTyping && currentScreen === 'todos') {
    event.preventDefault()
    todoView.focusSearch()
  }
})

// Boot into a neutral loading state to avoid flashing "未连接" before session check resolves.
updateTopbar('todos', { title: '我的待办', canBack: false })
view('todos')
byId('todo-skeleton').hidden = false

void run(async () => {
  const connection = await request('connection')
  account = connection.account
  if (account) {
    await loadTodos()
  } else {
    byId('todo-skeleton').hidden = true
    connectionView(Boolean(connection.stale))
  }
})
