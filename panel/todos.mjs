import {
  announce,
  byId,
  copyText,
  formatObjectId,
  isOverdue,
  node,
  on,
  priorityTone,
  statusText,
  statusTone,
  tapd,
  view
} from './view.mjs'

const typeNames = new Map([
  ['STORY', '需求'],
  ['BUG', '缺陷'],
  ['TASK', '任务'],
  ['ITEM', '看板']
])

function displayTypeLabel(typeLabel, kind) {
  if (typeNames.has(typeLabel)) {
    return typeNames.get(typeLabel)
  }
  return typeLabel || typeNames.get(kind.toUpperCase()) || kind
}

export function createTodoView(openDetail, onCountChange, onAuthExpired) {
  const searchInput = byId('todo-search')
  const typeChips = byId('todo-type-chips')
  const projectFilter = byId('todo-project')
  const timeFilter = byId('todo-time')
  const sort = byId('todo-sort')
  const statusBar = byId('todo-status-bar')
  const summary = byId('todo-summary')
  const progressTrack = byId('todo-progress-track')
  const progressFill = byId('todo-progress-fill')
  const skeleton = byId('todo-skeleton')
  const results = byId('todo-results')
  const emptyState = byId('todo-empty')
  const emptyText = byId('todo-empty-text')
  const resetFiltersBtn = byId('todo-reset-filters')
  const more = byId('more-todos')
  const refreshButton = byId('refresh-todos')
  let snapshot = null
  let items = []
  let selectedType = ''
  let page = 1
  let revision = 0
  let poll

  function selectedYear() {
    return timeFilter.value === 'current-year' ? new Date().getFullYear() : undefined
  }

  function hasActiveFilters() {
    return Boolean(
      searchInput.value.trim() ||
        projectFilter.value ||
        selectedType ||
        timeFilter.value
    )
  }

  function renderTypeChips(availableTypes, typeCounts = {}, totalCount = 0) {
    const rank = new Map([['STORY', 0], ['BUG', 1], ['TASK', 2], ['ITEM', 3]])
    const ordered = ['', ...[...new Set([...availableTypes, selectedType].filter(Boolean))].sort((a, b) => {
      const left = rank.get(a) ?? 10
      const right = rank.get(b) ?? 10
      return left - right || a.localeCompare(b, 'zh-CN')
    })]
    typeChips.replaceChildren(
      ...ordered.map((type) => {
        const chip = node('button', '', 'filter-chip')
        chip.type = 'button'
        chip.setAttribute('role', 'tab')
        chip.setAttribute('aria-selected', String(type === selectedType))
        chip.append(node('span', type ? displayTypeLabel(type, '') : '全部'))
        const countValue = type ? (typeCounts[type] ?? 0) : totalCount
        if (countValue > 0 || !type) {
          chip.append(node('span', String(countValue), 'chip-count'))
        }
        chip.addEventListener('click', () => {
          if (selectedType === type) return
          selectedType = type
          void load()
        })
        return chip
      })
    )
  }

  function buildTodoCard(item) {
    const card = node('div', '', 'todo-card')
    card.tabIndex = 0
    card.setAttribute('role', 'button')
    card.dataset.todoKey = `${item.project.id}/${item.kind}/${item.id}`

    const objectId = formatObjectId(item.kind, item.id)
    const statusLabel = statusText(item.kind, item)

    const top = node('div', '', 'todo-card-top')
    const typeBadge = node('span', displayTypeLabel(item.typeLabel, item.kind), 'type-badge')
    typeBadge.dataset.kind = item.kind
    top.append(typeBadge)

    if (statusLabel) {
      const statusChip = node('span', '', 'status-chip')
      const dot = node('span', '', 'status-dot')
      dot.dataset.tone = statusTone(statusLabel)
      statusChip.append(dot, node('span', statusLabel))
      top.append(statusChip)
    }

    const title = node('div', item.title, 'todo-card-title')
    title.title = item.title

    const idRow = node('div', '', 'todo-card-id-row')
    const idSpan = node('span', objectId, 'todo-card-id')
    idSpan.title = objectId
    const copyBtn = node('button', '复制', 'quick-copy-btn')
    copyBtn.type = 'button'
    copyBtn.title = `复制 ${objectId}`
    copyBtn.addEventListener('click', async (event) => {
      event.stopPropagation()
      const copied = await copyText(objectId)
      if (copied) {
        copyBtn.textContent = '已复制'
        copyBtn.classList.add('is-copied')
        announce(`已复制 ${objectId}`, 'success')
        setTimeout(() => {
          copyBtn.textContent = '复制'
          copyBtn.classList.remove('is-copied')
        }, 1400)
      }
    })
    idRow.append(idSpan, copyBtn)

    const bottom = node('div', '', 'todo-card-bottom')
    const appendMeta = (text, className = 'meta-item') => {
      if (bottom.childNodes.length) {
        bottom.append(node('span', '·', 'meta-sep'))
      }
      bottom.append(node('span', text, className))
    }
    appendMeta(item.project.name)
    if (item.priority) {
      const tone = priorityTone(item.priority)
      appendMeta(item.priority, `meta-item${tone !== 'normal' ? ` is-priority-${tone}` : ''}`)
    }
    if (item.due) {
      const overdue = isOverdue(item.due) && statusTone(statusLabel) !== 'done'
      appendMeta(overdue ? `已逾期 ${item.due}` : `截止 ${item.due}`, `meta-item${overdue ? ' is-overdue' : ''}`)
    }
    if (snapshot?.updatedYear !== undefined && item.modified) {
      appendMeta(`更新 ${item.modified.slice(0, 10)}`)
    }

    card.append(top, title, idRow, bottom)
    card.addEventListener('click', () => openDetail(item))
    card.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault()
        openDetail(item)
      }
    })
    return card
  }

  function renderList() {
    if (!snapshot) return
    const { types, typeCounts, totalCount, progress, count, failures, hasMore } = snapshot
    renderTypeChips(types, typeCounts, totalCount ?? count)

    const query = searchInput.value.trim().toLocaleLowerCase()
    const visibleItems = query
      ? items.filter((item) => {
          const objectId = formatObjectId(item.kind, item.id).toLocaleLowerCase()
          return (
            item.title.toLocaleLowerCase().includes(query) ||
            item.project.name.toLocaleLowerCase().includes(query) ||
            item.id.includes(query) ||
            objectId.includes(query)
          )
        })
      : items

    onCountChange?.(query ? visibleItems.length : count)

    const showLoadingBar = progress.loading || failures > 0
    statusBar.hidden = !showLoadingBar
    if (progress.loading) {
      summary.textContent =
        progress.total == null
          ? '正在同步项目…'
          : `已同步 ${progress.finished} / ${progress.total} 个项目 · 已找到 ${count} 条`
      progressTrack.hidden = false
      if (progress.total && progress.total > 0) {
        progressFill.classList.remove('is-indeterminate')
        const pct = Math.max(8, Math.round((progress.finished / progress.total) * 100))
        progressFill.style.width = `${pct}%`
      } else {
        progressFill.classList.add('is-indeterminate')
      }
    } else if (failures > 0) {
      summary.textContent = `${failures} 个项目待办加载失败，可点右上角刷新重试`
      progressTrack.hidden = true
    } else {
      summary.textContent = ''
      progressTrack.hidden = true
    }

    skeleton.hidden = !(progress.loading && visibleItems.length === 0)
    const isEmpty = !progress.loading && visibleItems.length === 0 && (failures === 0 || Boolean(query))
    emptyState.hidden = !isEmpty
    if (isEmpty) {
      emptyText.textContent = hasActiveFilters() ? '没有匹配筛选条件的待办' : '太棒了，当前没有待办'
      resetFiltersBtn.hidden = !hasActiveFilters()
    }

    more.hidden = progress.loading || !hasMore || Boolean(query)
    more.disabled = false
    refreshButton.disabled = progress.loading
    refreshButton.classList.toggle('is-spinning', progress.loading)

    const focused = results.contains(document.activeElement)
      ? document.activeElement.dataset.todoKey
      : ''
    const rendered = visibleItems.map(buildTodoCard)
    results.replaceChildren(...rendered)
    if (focused) {
      rendered.find((control) => control.dataset.todoKey === focused)?.focus({ preventScroll: true })
    }
  }

  function pause() {
    clearTimeout(poll)
    revision++
  }

  async function load({ refresh = false, append = false } = {}) {
    pause()
    const requestRevision = revision
    const updatedYear = selectedYear()
    const appendPage = append && snapshot?.updatedYear === updatedYear
    const next = appendPage ? page + 1 : 1
    refreshButton.disabled = true
    refreshButton.classList.add('is-spinning')
    more.disabled = true
    if (refresh || !snapshot) {
      skeleton.hidden = items.length > 0
      statusBar.hidden = false
      summary.textContent = '正在加载待办…'
      progressTrack.hidden = false
      progressFill.classList.add('is-indeterminate')
    }
    try {
      const response = await tapd('todo-list', {
        ...(projectFilter.value ? { projectId: projectFilter.value } : {}),
        ...(selectedType ? { type: selectedType } : {}),
        ...(updatedYear !== undefined ? { updatedYear } : {}),
        order: sort.value,
        page: next,
        refresh
      })
      if (requestRevision !== revision) return
      if (response.projects?.length) {
        setProjects(response.projects)
      }
      snapshot = { ...response, updatedYear }
      page = next
      items = appendPage ? [...items, ...response.items] : response.items
      renderList()
      if (response.progress.loading && !byId('todos').hidden) {
        poll = setTimeout(() => void load(), 800)
      }
    } catch (error) {
      if (requestRevision !== revision) return
      skeleton.hidden = true
      refreshButton.disabled = false
      refreshButton.classList.remove('is-spinning')
      more.disabled = false
      if (error.message?.includes('令牌缺失或已失效')) {
        onAuthExpired?.()
        return
      }
      statusBar.hidden = false
      progressTrack.hidden = true
      summary.textContent = `无法加载待办：${error.message}`
      emptyState.hidden = true
    }
  }

  function setProjects(projects) {
    const selected = projectFilter.value
    const sorted = [...projects].sort((a, b) => a.name.localeCompare(b.name))
    projectFilter.replaceChildren(
      new Option('全部项目', ''),
      ...sorted.map(({ id, name }) => new Option(name, id))
    )
    projectFilter.value = projects.some(({ id }) => id === selected) ? selected : ''
  }

  for (const control of [projectFilter, timeFilter, sort]) {
    control.addEventListener('change', () => void load())
  }
  searchInput.addEventListener('input', renderList)
  searchInput.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && searchInput.value) {
      event.stopPropagation()
      searchInput.value = ''
      renderList()
    }
  })
  on('todo-reset-filters', () => {
    searchInput.value = ''
    projectFilter.value = ''
    selectedType = ''
    timeFilter.value = ''
    void load()
  })
  on('more-todos', () => void load({ append: true }))

  return {
    pause,
    setProjects,
    focusSearch() {
      searchInput.focus()
    },
    reset() {
      pause()
      snapshot = null
      items = []
      selectedType = ''
      page = 1
      searchInput.value = ''
      projectFilter.value = ''
      timeFilter.value = ''
      sort.value = 'due'
      summary.textContent = ''
      statusBar.hidden = true
      skeleton.hidden = true
      results.replaceChildren()
      typeChips.replaceChildren()
      more.hidden = true
      emptyState.hidden = true
      refreshButton.classList.remove('is-spinning')
      onCountChange?.(null)
    },
    refresh() {
      void load({ refresh: true })
    },
    show(refresh = false) {
      view('todos')
      if (refresh || !snapshot || snapshot.progress.loading || snapshot.updatedYear !== selectedYear()) {
        void load({ refresh })
      } else {
        renderList()
      }
    }
  }
}
