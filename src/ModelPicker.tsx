import { useEffect, useId, useRef, useState } from 'react'
import { Check, ChevronsUpDown, X } from 'lucide-react'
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

export default function ModelPicker({ active, disabled, selectedId, free, freeStatus, onSelect, onRetry }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const allButton = useRef<HTMLButtonElement>(null)
  const results = useRef<HTMLDivElement>(null)
  const dialogId = useId()
  const [open, setOpen] = useState(false)
  const [provider, setProvider] = useState('all')
  const groups = Object.entries(MODEL_CONFIG).map(([id, { name, models }]) => id === 'free'
    ? { id, name: '免费模型', models: free }
    : { id, name, models })
  const currentGroup = groups.find(({ models }) => models.some(({ id }) => id === selectedId))
  const currentModel = currentGroup?.models.find(({ id }) => id === selectedId)
  const modelLabel = currentGroup && currentModel && (currentGroup.id === 'free' ? currentModel.name : `${currentGroup.name} · ${currentModel.name}`)
  const visibleGroups = provider === 'all' ? groups : groups.filter(({ id }) => id === provider)

  useEffect(() => {
    if (!active || disabled) dialog.current?.close()
  }, [active, disabled])

  function openPicker() {
    setProvider('all')
    dialog.current?.showModal()
    setOpen(true)
    allButton.current?.focus()
    if (results.current) results.current.scrollTop = 0
  }

  function filterModels(id: string) {
    setProvider(id)
    if (results.current) results.current.scrollTop = 0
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
      <div className="model-picker-panel">
        <header className="model-picker-header">
          <h2 id={`${dialogId}-title`}>选择模型</h2>
          <button type="button" className="icon-button" aria-label="关闭模型选择" onClick={() => dialog.current?.close()}><X size={20} /></button>
        </header>
        <div className="model-picker-body">
          <div className="model-picker-providers" role="group" aria-label="模型提供方">
            <button ref={allButton} type="button" aria-pressed={provider === 'all'} onClick={() => filterModels('all')}>全部</button>
            {groups.map(({ id, name }) => <button key={id} type="button" aria-pressed={provider === id}
              onClick={() => filterModels(id)}>{name}</button>)}
          </div>
          <div ref={results} className="model-picker-models" role="group" aria-label="模型">
            {visibleGroups.map(({ id, name, models }) => <section key={id} className="model-picker-group">
              <h3>{name}</h3>
              {models.map((model) => <button key={model.id} className="model-picker-option" type="button"
                aria-pressed={model.id === selectedId} onClick={() => { onSelect(model); dialog.current?.close() }}>
                <span>{model.name}</span>
                {model.id === selectedId && <Check size={17} aria-hidden="true" />}
              </button>)}
              {id === 'free' && (freeStatus === 'error'
                ? <button type="button" className="model-picker-retry" onClick={onRetry}>重试免费列表</button>
                : !models.length && <p className="model-picker-status" role="status">
                  {freeStatus === 'loading' ? '正在读取免费模型…' : '暂无可用的免费模型'}
                </p>)}
            </section>)}
          </div>
        </div>
      </div>
    </dialog>
  </>
}
