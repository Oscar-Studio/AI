import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { Check, ChevronsUpDown, Search, X } from 'lucide-react'
import { json } from './api'
import { MODEL_CONFIG, type Model } from './models'

type Props = {
  active: boolean
  disabled: boolean
  selectedId: string
  free: Model[]
  freeStatus: 'loading' | 'error' | 'ready'
  onSelect: (model: Model) => void
  onRetry: () => void
}

// GET /api/chat/models 是价目与能力的唯一权威来源，前端不硬编码价格。
type CatalogEntry = {
  id: string; modalities?: string[]; think?: boolean; free?: boolean
  estNarration?: number; costUnreliable?: boolean
}

function tagsFor(model: Model, entry: CatalogEntry | undefined) {
  const modalities = entry?.modalities
  const tags: string[] = []
  if (modalities ? modalities.includes('image') : model.attachments?.includes('image')) tags.push('图片')
  if (modalities ? modalities.includes('audio') : model.attachments?.includes('audio')) tags.push('音频')
  if (entry?.think ?? model.think) tags.push('思考')
  if (model.premium) tags.push('高级')
  return tags
}

function priceFor(entry: CatalogEntry | undefined) {
  if (!entry) return ''
  if (entry.free) return '免费'
  if (typeof entry.estNarration !== 'number') return ''
  const value = entry.estNarration
  return `≈ ${value >= 10 ? Math.round(value) : Math.round(value * 10) / 10} credits`
}

export default function ModelPicker({ active, disabled, selectedId, free, freeStatus, onSelect, onRetry }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const allButton = useRef<HTMLButtonElement>(null)
  const selectedButton = useRef<HTMLButtonElement>(null)
  const providerList = useRef<HTMLDivElement>(null)
  const results = useRef<HTMLDivElement>(null)
  const dialogId = useId()
  const [open, setOpen] = useState(false)
  const [provider, setProvider] = useState('all')
  const [query, setQuery] = useState('')
  const [catalog, setCatalog] = useState<Record<string, CatalogEntry>>({})
  const groups = Object.entries(MODEL_CONFIG).map(([id, { name, models }]) => id === 'free'
    ? { id, name: '免费模型', models: free }
    : { id, name, models })
  const currentGroup = groups.find(({ models }) => models.some(({ id }) => id === selectedId))
  const currentModel = currentGroup?.models.find(({ id }) => id === selectedId)
  const modelLabel = currentGroup && currentModel && (currentGroup.id === 'free' ? currentModel.name : `${currentGroup.name} · ${currentModel.name}`)
  const keyword = query.trim().toLowerCase()
  const visibleGroups = (provider === 'all' ? groups : groups.filter(({ id }) => id === provider))
    .map((group) => ({ ...group, models: keyword
      ? group.models.filter((model) => model.name.toLowerCase().includes(keyword) || model.id.toLowerCase().includes(keyword))
      : group.models }))
    .filter((group) => group.id === 'free' ? !keyword || freeStatus !== 'ready' || group.models.length > 0 : group.models.length > 0)

  useEffect(() => {
    if (!active || disabled) dialog.current?.close()
  }, [active, disabled])

  useEffect(() => {
    if (!active) return
    const controller = new AbortController()
    void json<{ models: CatalogEntry[] }>('/chat/models', { signal: controller.signal }, false)
      .then((data) => setCatalog(Object.fromEntries(data.models.map((entry) => [entry.id, entry]))))
      .catch(() => { /* 没有价目时只显示模型名。 */ })
    return () => controller.abort()
  }, [active])

  useEffect(() => {
    if (!open || !dialog.current?.open) return
    providerList.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest' })
    const initialFocus = selectedButton.current ?? allButton.current
    initialFocus?.focus()
  }, [open, selectedId, currentGroup?.id])

  function openPicker() {
    setProvider(currentGroup?.id ?? 'all')
    setQuery('')
    dialog.current?.showModal()
    setOpen(true)
    if (results.current) results.current.scrollTop = 0
  }

  function filterModels(id: string) {
    setProvider(id)
    if (results.current) results.current.scrollTop = 0
  }

  function options() {
    return Array.from(dialog.current?.querySelectorAll<HTMLButtonElement>('.model-picker-option:not(:disabled)') ?? [])
  }

  // 上下键在模型列表里移动，Enter 由按钮自身触发，Esc 由 <dialog> 原生关闭。
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    const items = options()
    if (!items.length) return
    event.preventDefault()
    const index = items.indexOf(document.activeElement as HTMLButtonElement)
    const step = event.key === 'ArrowDown' ? 1 : -1
    items[index === -1 ? 0 : (index + step + items.length) % items.length].focus()
  }

  return <>
    <button className="model-picker-trigger" type="button" disabled={disabled}
      aria-haspopup="dialog" aria-expanded={open} aria-controls={dialogId}
      aria-label={modelLabel ? `选择模型，当前为 ${modelLabel}` : '选择模型'}
      title={modelLabel || '选择模型'} onClick={openPicker}>
      <span>{modelLabel || '选择模型'}</span><ChevronsUpDown size={15} aria-hidden="true" />
    </button>
    <dialog ref={dialog} id={dialogId} className="model-picker" aria-labelledby={`${dialogId}-title`}
      onClose={() => setOpen(false)}
      onClick={(event) => { if (event.target === event.currentTarget) dialog.current?.close() }}>
      <div className="model-picker-panel" onKeyDown={onKeyDown}>
        <header className="model-picker-header">
          <h2 id={`${dialogId}-title`}>选择模型</h2>
          <button type="button" className="icon-button" aria-label="关闭模型选择" onClick={() => dialog.current?.close()}><X size={20} /></button>
        </header>
        <div className="model-picker-search">
          <Search size={16} aria-hidden="true" />
          <input type="search" value={query} maxLength={60} placeholder="搜索模型名称或 ID" aria-label="搜索模型"
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return
              event.preventDefault()
              options()[0]?.focus()
            }} />
        </div>
        <div className="model-picker-body">
          <div ref={providerList} className="model-picker-providers" role="group" aria-label="模型提供方">
            <button ref={allButton} type="button" aria-pressed={provider === 'all'} onClick={() => filterModels('all')}>全部</button>
            {groups.map(({ id, name }) => <button key={id} type="button" aria-pressed={provider === id}
              onClick={() => filterModels(id)}>{name}</button>)}
          </div>
          <div ref={results} className="model-picker-models" role="group" aria-label="模型">
            {visibleGroups.map(({ id, name, models }) => <section key={id} className="model-picker-group">
              <h3>{name}</h3>
              {models.map((model) => {
                const entry = catalog[model.id]
                const tags = tagsFor(model, entry)
                const price = priceFor(entry)
                return <button key={model.id} className="model-picker-option" type="button"
                  ref={model.id === selectedId ? selectedButton : undefined}
                  aria-pressed={model.id === selectedId} onClick={() => { onSelect(model); dialog.current?.close() }}>
                  <span className="model-option-main">
                    <span className="model-option-name">{model.name}</span>
                    {!!tags.length && <span className="model-option-tags">{tags.map((tag) =>
                      <span key={tag} className={`chip${tag === '高级' ? ' accent' : ''}`}>{tag}</span>)}</span>}
                  </span>
                  <span className="model-option-meta">
                    {price && <span title={entry?.costUnreliable ? '该模型会先思考，估算可能偏低' : '单次回答的估算用量'}>{price}</span>}
                    {model.id === selectedId && <Check size={17} aria-hidden="true" />}
                  </span>
                </button>
              })}
              {id === 'free' && (freeStatus === 'error'
                ? <button type="button" className="model-picker-retry" onClick={onRetry}>重试免费列表</button>
                : !models.length && <p className="model-picker-status" role="status">
                  {freeStatus === 'loading' ? '正在读取免费模型…' : '暂无可用的免费模型'}
                </p>)}
            </section>)}
            {!visibleGroups.length && <p className="model-picker-status" role="status">没有匹配的模型。</p>}
          </div>
        </div>
      </div>
    </dialog>
  </>
}
