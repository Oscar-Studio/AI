import { useEffect, useRef, useState, type FormEvent, type PointerEvent, type RefObject } from 'react'
import {
  ArrowUp, Copy, History, Mic, MoreHorizontal, PanelLeftClose, PanelLeftOpen,
  Paperclip, Pin, Plus, RotateCcw, Search, Sparkles, Square, Trash2, X,
} from 'lucide-react'
import DOMPurify from 'dompurify'
import { marked } from 'marked'
import renderMath from 'katex/contrib/auto-render'
import 'katex/dist/katex.min.css'
import ModelPicker from './ModelPicker'
import { authUrl, errorMessage, getToken, readFile } from './api'
import { acceptsAttachment, MODEL_CONFIG, modelPreference, type Model } from './models'
import { acceptsSavedAttachment, useChat, type Attachment, type Message, type Session } from './useChat'
import { useVoiceInput } from './useVoiceInput'

const sidebarStorageKey = 'ai_studio_sidebar'

const examples = [
  '把这段话改得更简洁一些',
  '解释一下什么是量子纠缠',
  '用 Python 写一个二分查找',
  '帮我规划三天杭州行程',
]

function parseTime(value?: string) {
  if (!value) return NaN
  return Date.parse(/[TZ]/.test(value) ? value : value.replace(' ', 'T'))
}

function relativeTime(value?: string) {
  const at = parseTime(value)
  if (Number.isNaN(at)) return ''
  const minutes = Math.round((Date.now() - at) / 60000)
  if (minutes < 1) return '刚刚'
  if (minutes < 60) return `${minutes} 分钟前`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours} 小时前`
  const days = Math.round(hours / 24)
  if (days < 7) return `${days} 天前`
  return new Date(at).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' })
}

function timeBucket(session: Session) {
  if (session.pinned) return '置顶'
  const at = parseTime(session.last_message_at)
  if (Number.isNaN(at)) return '更早'
  const now = new Date()
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  if (at >= today) return '今天'
  if (at >= today - 86400000) return '昨天'
  return '更早'
}

function providerName(provider?: string) {
  if (!provider || provider === 'free') return '免费模型'
  return MODEL_CONFIG[provider]?.name ?? provider
}

function Markdown({ content }: { content: string }) {
  const target = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const node = target.current
    if (!node) return
    node.replaceChildren(DOMPurify.sanitize(marked.parse(content, { async: false }), { RETURN_DOM_FRAGMENT: true }))
    renderMath(node, { delimiters: [
      { left: '$$', right: '$$', display: true }, { left: '$', right: '$', display: false },
    ], throwOnError: false })
    for (const code of node.querySelectorAll('pre > code')) {
      const pre = code.parentElement
      if (!pre) continue
      const head = document.createElement('div')
      head.className = 'code-head'
      const label = document.createElement('span')
      label.textContent = /language-([\w+-]+)/.exec(code.className)?.[1] ?? 'text'
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'code-copy'
      button.textContent = '复制'
      button.addEventListener('click', async () => {
        try { await navigator.clipboard.writeText(code.textContent ?? ''); button.textContent = '已复制' }
        catch { button.textContent = '复制失败' }
      })
      head.append(label, button)
      pre.prepend(head)
    }
  }, [content])
  return <div className="markdown" ref={target} />
}

function AttachmentView({ attachment }: { attachment: Attachment }) {
  if (attachment.type === 'image' && /^data:image\//i.test(attachment.url)) {
    return <img src={attachment.url} alt={attachment.name || '图片附件'} />
  }
  if (attachment.type === 'audio' && /^data:audio\//i.test(attachment.url)) {
    return <audio controls src={attachment.url} aria-label={attachment.name || '音频附件'} />
  }
  return <span>{attachment.name || '附件'}</span>
}

function ChatMessage({ message, canResend, busy, onDelete, onResend }: {
  message: Message; canResend: boolean; busy: boolean
  onDelete: (id: string) => void; onResend: (id: string) => void
}) {
  const assistant = message.role === 'assistant'
  const [copied, setCopied] = useState(false)
  const [confirming, setConfirming] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(false), 1600)
    return () => window.clearTimeout(timer)
  }, [copied])
  useEffect(() => { if (busy) setConfirming(false) }, [busy])
  // 乐观消息（本地 UUID）还没落库，删除/重发只能对已保存的消息生效。
  const saved = /^\d+$/.test(message.id)
  return <article className={`message ${message.role}`}>
    <p className="message-label">{assistant ? 'AI Studio' : message.role === 'system' ? '系统' : '你'}</p>
    {message.reasoning && <details className="reasoning" open={message.pending}>
      <summary>{message.pending ? '思考中' : '查看思考过程'}</summary>
      <Markdown content={message.reasoning} />
    </details>}
    {assistant ? <Markdown content={message.content} /> : <div className="plain-message">{message.content}</div>}
    {!!message.attachments?.length && <div className="attachments">{message.attachments.map((attachment, i) =>
      <AttachmentView key={i} attachment={attachment} />)}</div>}
    {message.pending && !message.reasoning && !message.content && <p role="status" className="muted">正在生成…</p>}
    {message.notice && <p role="status" className="notice">{message.notice}</p>}
    {message.tokens !== undefined && message.tokens > 0 && <small className="message-status">{message.tokens.toLocaleString()} tokens</small>}
    {confirming ? <div className="message-confirm" role="alertdialog" aria-label="删除这条消息">
      <p>删除后，后续回答依据的上下文会随之改变，且无法撤销。</p>
      <div className="actions">
        <button type="button" className="button small ghost" onClick={() => setConfirming(false)}>取消</button>
        <button type="button" className="button small danger" onClick={() => { setConfirming(false); onDelete(message.id) }}>删除</button>
      </div>
    </div> : <div className="message-actions">
      <button type="button" className="icon-button" aria-label="复制这条消息" title={copied ? '已复制' : '复制'}
        onClick={async () => {
          try { await navigator.clipboard.writeText(message.content); setCopied(true) } catch { /* 剪贴板不可用时保持原样。 */ }
        }}><Copy size={15} /></button>
      <button type="button" className="icon-button" aria-label="删除这条消息" title="删除"
        disabled={busy || !saved || Boolean(message.pending)} onClick={() => setConfirming(true)}><Trash2 size={15} /></button>
      {canResend && <button type="button" className="icon-button" aria-label="重发这条消息" title="重发"
        disabled={busy || !saved} onClick={() => onResend(message.id)}><RotateCcw size={15} /></button>}
    </div>}
  </article>
}

function SessionMenu({ session, disabled, onPin, onRename, onRemove }: {
  session: Session; disabled: boolean; onPin: () => void; onRename: () => void; onRemove: () => void
}) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (event: Event) => { if (!root.current?.contains(event.target as Node)) setOpen(false) }
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false) }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])
  return <div className="menu" ref={root}>
    <button type="button" className="icon-button" aria-haspopup="menu" aria-expanded={open}
      aria-label={`管理会话 ${session.title}`} onClick={() => setOpen((value) => !value)}><MoreHorizontal size={16} /></button>
    {open && <div className="menu-list" role="menu">
      <button type="button" role="menuitem" onClick={() => { setOpen(false); onPin() }}>{session.pinned ? '取消置顶' : '置顶'}</button>
      <button type="button" role="menuitem" onClick={() => { setOpen(false); onRename() }}>重命名</button>
      <button type="button" role="menuitem" className="danger-text" disabled={disabled}
        onClick={() => { setOpen(false); onRemove() }}>删除</button>
    </div>}
  </div>
}

export default function Chat({ active }: { active: boolean }) {
  const [token, setToken] = useState(getToken)
  useEffect(() => {
    const update = () => setToken(getToken())
    update()
    window.addEventListener('user:login-changed', update)
    window.addEventListener('storage', update)
    document.addEventListener('visibilitychange', update)
    return () => {
      window.removeEventListener('user:login-changed', update)
      window.removeEventListener('storage', update)
      document.removeEventListener('visibilitychange', update)
    }
  }, [])
  return <Workspace key={token ?? 'anonymous'} token={token} active={active} />
}

function Workspace({ token, active }: { token: string | null; active: boolean }) {
  const chat = useChat(token)
  const [draft, setDraft] = useState('')
  const voice = useVoiceInput(active, (text) => {
    setDraft((current) => current && !/\s$/.test(current) ? `${current} ${text}` : current + text)
    composer.current?.focus()
  }, chat.setError)
  const press = useRef<{ x: number; y: number; timer: number } | null>(null)
  const held = useRef(false)
  const [attachments, setAttachments] = useState<Attachment[]>([])
  const [reading, setReading] = useState(false)
  const uploadVersion = useRef(0)
  const fileInput = useRef<HTMLInputElement>(null)
  const composer = useRef<HTMLTextAreaElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  const drawer = useRef<HTMLDialogElement>(null)
  const editDialog = useRef<HTMLDialogElement>(null)
  const asideSearch = useRef<HTMLInputElement>(null)
  const drawerSearch = useRef<HTMLInputElement>(null)
  const [edit, setEdit] = useState<{ session: Session; action: 'rename' | 'remove'; title: string }>()
  const [saving, setSaving] = useState(false)
  const [editError, setEditError] = useState('')
  const [query, setQuery] = useState('')
  const [groupBy, setGroupBy] = useState<'time' | 'model'>('time')
  const [collapsed, setCollapsed] = useState(() => {
    try { return localStorage.getItem(sidebarStorageKey) === 'collapsed' } catch { return false }
  })
  const selectedModel = (chat.preference.provider === 'free' ? chat.free : MODEL_CONFIG[chat.preference.provider]?.models)
    ?.find((model) => model.id === chat.preference.modelId)
  const busy = Boolean(chat.operation) || Boolean(chat.generation)
  const lastUserId = chat.messages.reduce((last, message) => message.role === 'user' ? message.id : last, '')

  useEffect(() => {
    try { localStorage.setItem(sidebarStorageKey, collapsed ? 'collapsed' : 'expanded') }
    catch { /* Keep the sidebar state in memory when storage is unavailable. */ }
  }, [collapsed])

  useEffect(() => {
    if (active && follow.current && scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight
  }, [active, chat.messages])

  useEffect(() => {
    if (composer.current) {
      composer.current.style.height = 'auto'
      composer.current.style.height = `${Math.min(composer.current.scrollHeight, 180)}px`
    }
  }, [active, draft])

  useEffect(() => {
    if (!active) {
      drawer.current?.close()
      editDialog.current?.close()
    }
  }, [active])

  useEffect(() => {
    if (active && edit && !editDialog.current?.open) editDialog.current?.showModal()
  }, [active, edit?.session.id, edit?.action])

  useEffect(() => {
    if (!active) return
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'k') return
      event.preventDefault()
      if (drawer.current?.open) { drawerSearch.current?.focus(); return }
      if (window.matchMedia('(max-width: 900px)').matches) {
        drawer.current?.showModal()
        drawerSearch.current?.focus()
        return
      }
      setCollapsed(false)
      asideSearch.current?.focus()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [active])

  function resetAttachments() {
    uploadVersion.current++
    setReading(false)
    setAttachments([])
  }

  function clearPress() {
    window.clearTimeout(press.current?.timer)
    press.current = null
  }

  useEffect(() => {
    if (!active) clearPress()
    return clearPress
  }, [active])

  function startVoice() {
    if (!token) { chat.setError('请登录或使用访客身份后开启语音输入。'); return }
    void voice.start()
  }

  function startPress(event: PointerEvent<HTMLTextAreaElement>) {
    held.current = false
    clearPress()
    if (!token || !event.isPrimary || event.button !== 0 || voice.status) return
    press.current = {
      x: event.clientX,
      y: event.clientY,
      timer: window.setTimeout(() => {
        held.current = true
        startVoice()
      }, 450),
    }
  }

  function newChat() {
    clearPress()
    voice.cancel()
    chat.newChat()
    setDraft('')
    resetAttachments()
    follow.current = true
    drawer.current?.close()
    composer.current?.focus()
  }

  function openSession(id: number) {
    drawer.current?.close()
    if (id === chat.session?.id && chat.operation) return
    clearPress()
    voice.cancel()
    setDraft('')
    resetAttachments()
    follow.current = true
    void chat.loadSession(id)
  }

  function changeModel(model: Model) {
    chat.setPreference(modelPreference(model.id, chat.preference.thinking, chat.free))
    if (attachments.some((attachment) => !acceptsSavedAttachment(model, attachment))) resetAttachments()
  }

  async function addFiles(files: FileList | null) {
    if (!files?.length || reading) return
    const supported = Array.from(files).filter((file) => acceptsAttachment(selectedModel, file.type))
    if (!supported.length) { chat.setError('当前模型不支持所选附件类型。'); return }
    const version = ++uploadVersion.current
    setReading(true)
    try {
      const items = await Promise.all(supported.map(async (file): Promise<Attachment> => ({
        type: file.type.startsWith('image/') ? 'image' : 'audio', url: await readFile(file), name: file.name,
      })))
      if (uploadVersion.current === version) setAttachments((previous) => [...previous, ...items])
    } catch (error) {
      if (uploadVersion.current === version) chat.setError(errorMessage(error))
    } finally {
      if (uploadVersion.current === version) setReading(false)
    }
  }

  function submit(event?: FormEvent) {
    event?.preventDefault()
    if (!draft.trim() || chat.operation || chat.generation || !chat.preferenceReady || !token || reading || voice.status) return
    if (chat.quota !== null && chat.quota <= 0 && chat.preference.provider !== 'free') {
      chat.setError('今日 Credits 已用完。可切换免费模型或明天再试。')
      return
    }
    follow.current = true
    void chat.send(draft.trim(), attachments.filter((attachment) => acceptsSavedAttachment(selectedModel, attachment)), () => {
      setDraft((current) => current === draft ? '' : current)
      setAttachments((current) => current.filter((attachment) => !attachments.includes(attachment)))
    })
  }

  function showEditor(session: Session, action: 'rename' | 'remove') {
    drawer.current?.close()
    setEdit({ session, action, title: session.title })
    setEditError('')
  }

  async function saveEdit(event: FormEvent) {
    event.preventDefault()
    if (!edit || saving || (edit.action === 'rename' && !edit.title.trim())) return
    setSaving(true)
    setEditError('')
    try {
      await chat.updateSession(edit.session.id, edit.action, edit.action === 'rename' ? edit.title.trim() : undefined)
      editDialog.current?.close()
      setEdit(undefined)
    } catch (error) { setEditError(errorMessage(error)) }
    finally { setSaving(false) }
  }

  const keyword = query.trim().toLowerCase()
  const visibleSessions = keyword
    ? chat.sessions.filter((session) => session.title.toLowerCase().includes(keyword))
    : chat.sessions
  const buckets = new Map<string, Session[]>()
  for (const session of visibleSessions) {
    const key = groupBy === 'time' ? timeBucket(session) : providerName(session.provider)
    const list = buckets.get(key)
    if (list) list.push(session)
    else buckets.set(key, [session])
  }

  const sidebarAction = collapsed ? '展开侧栏' : '收起侧栏'
  const SidebarIcon = collapsed ? PanelLeftOpen : PanelLeftClose
  const historyList = (searchRef: RefObject<HTMLInputElement | null>) => <>
    <div className="sidebar-head">
      <button type="button" className="button primary sidebar-new" onClick={newChat}><Plus size={17} /><span>新对话</span></button>
      <button type="button" className="icon-button sidebar-toggle" aria-label={sidebarAction} title={sidebarAction}
        aria-expanded={!collapsed} onClick={() => setCollapsed((current) => !current)}><SidebarIcon size={18} aria-hidden="true" /></button>
    </div>
    <div className="sidebar-search">
      <Search size={15} aria-hidden="true" />
      <input ref={searchRef} type="search" value={query} maxLength={80} placeholder="搜索会话标题" aria-label="搜索会话标题"
        onChange={(event) => setQuery(event.target.value)} />
      <kbd aria-hidden="true">⌘K</kbd>
    </div>
    <div className="segmented sidebar-groups" role="group" aria-label="会话分组方式">
      <button type="button" aria-pressed={groupBy === 'time'} onClick={() => setGroupBy('time')}>按时间</button>
      <button type="button" aria-pressed={groupBy === 'model'} onClick={() => setGroupBy('model')}>按模型</button>
    </div>
    <div className="sidebar-list">
      {!token ? <a className="sidebar-foot" href={authUrl()}>登录后查看历史 ↗</a>
        : !chat.sessions.length ? <p className="sidebar-foot">还没有会话</p>
        : !visibleSessions.length ? <p className="sidebar-foot">没有标题匹配的会话</p>
        : [...buckets].map(([name, items]) => <section className="sidebar-group" key={name}>
          <h2>{name}</h2>
          <ul className="history-list">{items.map((session) =>
            <li key={session.id} className={chat.session?.id === session.id ? 'selected' : ''}>
              <button className="history-open" type="button" aria-current={chat.session?.id === session.id ? 'true' : undefined}
                title={session.title} onClick={() => openSession(session.id)}>
                <span className="history-title">
                  {session.pinned ? <Pin size={13} aria-hidden="true" /> : null}<span>{session.title}</span>
                </span>
                <span className="history-meta">
                  <span className="model-badge">{providerName(session.provider)}</span>
                  {relativeTime(session.last_message_at) && <span>{relativeTime(session.last_message_at)}</span>}
                </span>
              </button>
              <SessionMenu session={session} disabled={Boolean(chat.operation && chat.session?.id === session.id)}
                onPin={() => { void chat.updateSession(session.id, 'pin').catch((error) => chat.setError(errorMessage(error))) }}
                onRename={() => showEditor(session, 'rename')}
                onRemove={() => showEditor(session, 'remove')} />
            </li>)}</ul>
        </section>)}
    </div>
  </>

  return <main className="chat-workspace" id={active ? 'main' : undefined} data-sidebar={collapsed ? 'collapsed' : 'expanded'}>
    <aside className="chat-sidebar" aria-label="会话历史">{historyList(asideSearch)}</aside>
    <dialog ref={drawer} className="chat-drawer" aria-label="会话历史" onClick={(event) => { if (event.target === event.currentTarget) drawer.current?.close() }}>
      <div><button className="icon-button drawer-close" aria-label="关闭历史" onClick={() => drawer.current?.close()}><X size={19} /></button>{historyList(drawerSearch)}</div>
    </dialog>
    <dialog ref={editDialog} aria-labelledby="history-dialog-title" className="edit-dialog"
      onCancel={(event) => { if (saving) event.preventDefault() }} onClose={() => setEdit(undefined)}>
      {edit && <form onSubmit={saveEdit}>
        <h2 id="history-dialog-title">{edit.action === 'rename' ? '重命名会话' : '删除会话'}</h2>
        {edit.action === 'rename' ? <label className="field">会话名称<input value={edit.title} onChange={(event) => setEdit({ ...edit, title: event.target.value })} maxLength={200} autoFocus /></label>
          : <p>「{edit.session.title}」及其中的消息将永久删除。</p>}
        {editError && <p role="alert" className="danger-text">{editError}</p>}
        <div className="actions"><button className="button ghost" type="button" disabled={saving} onClick={() => editDialog.current?.close()}>取消</button>
          <button className={`button ${edit.action === 'remove' ? 'danger' : 'primary'}`} disabled={saving}>{edit.action === 'remove' ? '删除' : '保存'}</button></div>
      </form>}
    </dialog>
    <section className="chat-main" aria-label="对话">
      <header className="chat-header"><div>
        <button type="button" className="icon-button mobile-history" aria-label="打开历史" onClick={() => drawer.current?.showModal()}><History size={20} /></button>
        <span className="eyebrow chat-label">CHAT</span><h1>{chat.session?.title || 'AI 对话'}</h1>
      </div>{chat.quota !== null && <span className="quota" title="今日剩余额度">{chat.quota.toLocaleString()} <span>Credits</span></span>}</header>
      <div className="chat-scroll" ref={scroll} onScroll={() => {
        const node = scroll.current
        if (node) follow.current = node.scrollHeight - node.scrollTop - node.clientHeight < 64
      }}>
        <div className="transcript">
          {!chat.messages.length && <div className="chat-empty empty-state">
            <img className="koko" src="/koko.svg" width="136" height="103" alt="" style={{ visibility: draft.trim() || attachments.length || voice.status ? 'hidden' : 'visible' }} />
            <h2>今天想聊些什么？</h2>
            {token ? <div className="example-grid">{examples.map((example) => <button key={example} type="button" className="example-prompt"
              onClick={() => { setDraft(example); composer.current?.focus() }}>{example}</button>)}</div>
              : <a className="button" href={authUrl()}>登录或访客体验 <ArrowUp size={15} /></a>}
          </div>}
          {chat.messages.map((message) => <ChatMessage key={message.id} message={message}
            canResend={message.id === lastUserId && message.role === 'user'} busy={busy}
            onDelete={(id) => { void chat.deleteMessage(id) }}
            onResend={(id) => { follow.current = true; void chat.resend(id) }} />)}
        </div>
      </div>
      <div className="composer-area">
        {chat.error && <div className="composer-error" role="alert">{chat.error}<button type="button" className="icon-button" aria-label="关闭提示" onClick={() => chat.setError('')}><X size={15} /></button></div>}
        <form className="composer" onSubmit={submit} onDragOver={(event) => { if (selectedModel?.attachments?.length) event.preventDefault() }}
          onDrop={(event) => { if (event.dataTransfer.files.length) { event.preventDefault(); void addFiles(event.dataTransfer.files) } }}>
          {!!attachments.length && <div className="attachment-strip">{attachments.map((attachment, i) =>
            <div key={i} className="attachment"><AttachmentView attachment={attachment} />
              <button type="button" className="icon-button" aria-label={`移除 ${attachment.name}`} onClick={() => setAttachments((items) => items.filter((_, index) => index !== i))}><X size={15} /></button>
            </div>)}</div>}
          <textarea ref={composer} rows={2} aria-label="消息" placeholder={token ? '输入消息，或长按语音输入…' : '输入消息…'} value={draft} onChange={(event) => setDraft(event.target.value)}
            onPointerDown={startPress} onPointerUp={clearPress} onPointerCancel={clearPress} onPointerLeave={clearPress}
            onPointerMove={(event) => {
              if (press.current && Math.hypot(event.clientX - press.current.x, event.clientY - press.current.y) > 12) clearPress()
            }}
            onContextMenu={(event) => {
              if (held.current) event.preventDefault()
              clearPress()
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); submit() }
            }} />
          {voice.status && <div className="voice-status">
            <span role="status">{voice.status === 'permission' ? '正在请求麦克风权限…'
              : voice.status === 'recording' ? '录音中，再点麦克风开始识别（最多 60 秒）' : '正在识别语音…'}</span>
            <button type="button" onClick={voice.cancel}>取消</button>
          </div>}
          <div className="composer-controls">
            <ModelPicker active={active} disabled={Boolean(chat.operation)}
              selectedId={chat.preference.modelId} free={chat.free} freeStatus={chat.freeStatus}
              onSelect={changeModel} onRetry={() => void chat.reloadFree()} />
            {Boolean(selectedModel?.attachments?.length) && <button className="icon-button" type="button" title="添加附件" aria-label="添加附件" disabled={reading} onClick={() => fileInput.current?.click()}><Paperclip size={18} /></button>}
            <input type="file" accept={selectedModel?.attachments?.flatMap((type) =>
              type === 'audio' && selectedModel.audioMimeTypes ? selectedModel.audioMimeTypes : [type + '/*']).join(',')} multiple hidden ref={fileInput} onChange={(event) => {
              void addFiles(event.currentTarget.files)
              event.currentTarget.value = ''
            }} />
            {chat.preference.provider !== 'minimax' && <button className="think" type="button" aria-pressed={chat.preference.thinking} aria-label="深度思考"
              disabled={Boolean(chat.operation)} onClick={() => chat.setPreference({ ...chat.preference, thinking: !chat.preference.thinking })}><Sparkles size={16} /><span>深度思考</span></button>}
            <span className="composer-spacer" />
            <button className={`icon-button voice-button${voice.status === 'recording' ? ' recording' : ''}`} type="button"
              aria-label={voice.status === 'recording' ? '结束录音并识别' : '语音输入'}
              title={voice.status === 'recording' ? '结束录音并识别' : '语音输入（也可长按输入框）'}
              disabled={voice.status === 'permission' || voice.status === 'transcribing'}
              onClick={voice.status === 'recording' ? voice.stop : startVoice}>
              {voice.status === 'recording' ? <Square size={16} fill="currentColor" /> : <Mic size={18} />}
            </button>
            {chat.generation ? <button className="send" type="button" disabled={chat.stopping}
              aria-label="停止生成" onClick={() => void chat.stop()}><Square size={17} fill="currentColor" /></button>
              : <button className="send" type="submit" aria-label="发送" disabled={!token || !draft.trim() || reading || !!chat.operation || !chat.preferenceReady || !!voice.status}><ArrowUp size={19} /></button>}
          </div>
        </form>
        <p className="composer-footnote">AI 可能出错，请核实重要信息。</p>
      </div>
    </section>
  </main>
}
