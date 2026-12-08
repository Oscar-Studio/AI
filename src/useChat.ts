import { useCallback, useEffect, useRef, useState } from 'react'
import { api, ApiError, errorMessage, json, payload, sessionsPath } from './api'
import { acceptsAttachment, MODEL_CONFIG, defaultModel, modelPreference, type Model, type Preference } from './models'
import { readEvents } from './sse'

export type Attachment = { type: 'image' | 'audio'; name: string; url: string }
export type Message = {
  id: string; role: 'user' | 'assistant' | 'system'; content: string
  attachments?: Attachment[]; reasoning?: string; tokens?: number; notice?: string; pending?: boolean
}
export type Session = { id: number; title: string; pinned: number; provider?: string; model_id?: string; total_tokens?: number }
type SavedMessage = Omit<Message, 'id' | 'attachments'> & {
  id: number | string; attachments?: Attachment[] | string; is_in_progress?: number; input_tokens?: number; output_tokens?: number
}
type SessionData = { session: Session; messages: SavedMessage[] }
type LiveFrame =
  | { type: 'replay'; text: string; reasoning: string; messageId: number | string }
  | { type: 'delta'; content: string; reasoning: string }
  | { type: 'end'; messageId: number | string; notice?: string; tokens?: number }
type Generation = { sessionId: number; messageId: string }

const storageKey = 'ai_studio_state'
const fallback: Preference = { provider: 'deepseek', modelId: defaultModel, thinking: true }

function initialPreference(): Preference {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || '{}')
    return { provider: saved.provider || fallback.provider, modelId: saved.modelId || defaultModel, thinking: saved.thinking ?? true }
  } catch { return fallback }
}

export function acceptsSavedAttachment(model: Model | undefined, { type, url }: Attachment) {
  const mimeType = /^data:([^;,]+)/.exec(url)?.[1] ?? type + '/'
  return mimeType.startsWith(type + '/') && acceptsAttachment(model, mimeType)
}

function toModelMessage(message: Message, model: Model | undefined) {
  const { role, content } = message
  const attachments = message.attachments?.filter((attachment) => acceptsSavedAttachment(model, attachment))
  if (!attachments?.length) return { role, content }
  const parts = attachments.map(({ type, url }) => type === 'image'
    ? { type: 'image_url', image_url: { url } } : { type: 'audio', audio_url: { url } })
  return { role, content: [{ type: 'text', text: content }, ...parts] }
}

function fromSaved(message: SavedMessage): Message {
  let attachments: Attachment[] | undefined
  try {
    const parsed = typeof message.attachments === 'string' ? JSON.parse(message.attachments) : message.attachments
    if (Array.isArray(parsed)) attachments = parsed.filter((item) => item && ['image', 'audio'].includes(item.type) && typeof item.url === 'string')
  } catch { /* The message text can still be shown. */ }
  return {
    id: String(message.id), role: message.role, content: message.content || '', reasoning: message.reasoning,
    attachments, pending: Boolean(message.is_in_progress), tokens: (message.input_tokens || 0) + (message.output_tokens || 0),
  }
}

export function useChat(token: string | null) {
  const [preference, setPreference] = useState(initialPreference)
  const [free, setFree] = useState<Model[]>([])
  const [freeStatus, setFreeStatus] = useState<'loading' | 'error' | 'ready'>('loading')
  const [sessions, setSessions] = useState<Session[]>([])
  const [session, setSession] = useState<Session | null>(null)
  const [messages, setMessages] = useState<Message[]>([])
  const [quota, setQuota] = useState<number | null>(null)
  const [operation, setOperation] = useState<'send' | 'open' | 'replay' | null>(null)
  const [error, setError] = useState('')
  const [generation, setGeneration] = useState<Generation | null>(null)
  const [stopping, setStopping] = useState(false)
  const request = useRef<AbortController | null>(null)
  const lifetime = useRef<AbortController | null>(null)
  const listVersion = useRef(0)
  const savedPreference = useRef(preference)
  const preferenceReady = preference.provider !== 'free' || freeStatus !== 'loading'
  const selected = preferenceReady ? modelPreference(preference.modelId, preference.thinking, free) : preference

  const refresh = useCallback(async (signal?: AbortSignal) => {
    if (!token) return
    const version = ++listVersion.current
    try {
      const data = await json<{ sessions: Session[] }>(`${sessionsPath}?limit=100`, { signal })
      if (version === listVersion.current && !signal?.aborted) setSessions(data.sessions)
    } catch (error) {
      if (version === listVersion.current && !signal?.aborted) setError(errorMessage(error))
    }
  }, [token])

  const refreshQuota = useCallback(async (signal?: AbortSignal) => {
    if (!token) return
    try {
      const data = await json<{ user: { quota?: { credits?: { remaining: number } } } }>('/user', { signal })
      if (!signal?.aborted) setQuota(data.user.quota?.credits?.remaining ?? null)
    } catch { if (!signal?.aborted) setQuota(null) }
  }, [token])

  useEffect(() => {
    const ctrl = new AbortController()
    lifetime.current = ctrl
    void refresh(ctrl.signal)
    void refreshQuota(ctrl.signal)
    return () => { ctrl.abort(); request.current?.abort() }
  }, [refresh, refreshQuota])

  const loadFree = useCallback(async (signal?: AbortSignal) => {
    setFreeStatus('loading')
    try {
      const data = await json<{ models: { id: string; name?: string; modalities?: string[]; think?: boolean }[] }>(
        '/chat/free-models', { signal }, false)
      if (signal?.aborted) return
      setFree(data.models.map((model) => ({
        id: model.id, name: model.name || model.id, think: model.think,
        attachments: model.modalities?.includes('image') ? ['image'] : [],
      })))
      setFreeStatus('ready')
    } catch { if (!signal?.aborted) setFreeStatus('error') }
  }, [])

  useEffect(() => { void loadFree(lifetime.current?.signal) }, [loadFree])

  useEffect(() => {
    if (!preferenceReady || (preference.provider === 'free' && freeStatus === 'error')) return
    savedPreference.current = selected
    try { localStorage.setItem(storageKey, JSON.stringify(selected)) } catch { /* Storage may be disabled. */ }
  }, [preferenceReady, preference.provider, freeStatus, selected.modelId, selected.provider, selected.thinking])

  function newChat() {
    request.current?.abort()
    request.current = null
    setOperation(null)
    setGeneration(null)
    setStopping(false)
    setSession(null)
    setMessages([])
    setError('')
    setPreference(savedPreference.current)
  }

  function start(kind: NonNullable<typeof operation>) {
    request.current?.abort()
    const ctrl = new AbortController()
    request.current = ctrl
    setOperation(kind)
    setGeneration(null)
    setStopping(false)
    setError('')
    return ctrl
  }

  function finish(ctrl: AbortController) {
    if (request.current !== ctrl) return
    request.current = null
    setOperation(null)
  }

  function patchMessage(id: string, patch: Partial<Message>, ctrl: AbortController) {
    if (request.current === ctrl) {
      setMessages((items) => items.map((message) => message.id === id ? { ...message, ...patch } : message))
    }
  }

  async function loadSession(id: number) {
    const ctrl = start('open')
    try {
      const data = await json<SessionData>(`${sessionsPath}/${id}`, { signal: ctrl.signal })
      if (ctrl.signal.aborted) return
      const loaded = data.messages.map(fromSaved)
      setSession(data.session)
      if (data.session.model_id) {
        setPreference(data.session.provider === 'free'
          ? { provider: 'free', modelId: data.session.model_id, thinking: selected.thinking }
          : modelPreference(data.session.model_id, selected.thinking, free))
      }
      setMessages(loaded)
      const pending = [...loaded].reverse().find((item) => item.pending && item.role === 'assistant')
      if (!pending) return
      await watch(id, pending.id, ctrl)
    } catch (error) {
      if (request.current === ctrl && !ctrl.signal.aborted) setError(errorMessage(error))
    } finally { finish(ctrl) }
  }

  async function watch(sessionId: number, messageId: string, ctrl: AbortController) {
    if (ctrl.signal.aborted) return
    setGeneration({ sessionId, messageId })
    setOperation('replay')
    const path = `${sessionsPath}/${sessionId}`

    try {
      let streamEnded = false
      for (const delay of [0, 300, 1000]) {
        if (delay) await new Promise((resolve) => setTimeout(resolve, delay))
        if (ctrl.signal.aborted) return
        try {
          await replay(path, messageId, ctrl)
          if (!ctrl.signal.aborted) setGeneration(null)
          return
        } catch (error) {
          if (ctrl.signal.aborted) return
          if (error instanceof ApiError) {
            if (error.status === 404) {
              streamEnded = true
              break
            }
            if (error.status < 500) throw error
          }
        }
      }
      // The generation may have committed before a subscriber could connect.
      const latest = await json<SessionData>(path, { signal: ctrl.signal })
      if (ctrl.signal.aborted) return
      const target = latest.messages.find((message) => String(message.id) === messageId)
      if (target?.is_in_progress && !streamEnded) {
        setError('实时连接已断开，请重新打开此对话继续观看。')
      } else {
        setMessages(latest.messages.map(fromSaved).map((message) => message.id === messageId && message.pending
          ? { ...message, pending: false, notice: '回答已中断，已保留最后保存的内容。' } : message))
        setGeneration(null)
      }
    } finally {
      if (!ctrl.signal.aborted) {
        void refresh(lifetime.current?.signal)
        void refreshQuota(lifetime.current?.signal)
      }
    }
  }

  async function replay(path: string, messageId: string, ctrl: AbortController) {
    const response = await api(`${path}/stream?messageId=${encodeURIComponent(messageId)}`, { signal: ctrl.signal })
    if (!response.body) throw new Error('未收到流式响应')
    let content = ''
    let reasoning = ''
    for await (const event of readEvents<LiveFrame>(response.body)) {
      if (event.type === 'replay') {
        if (String(event.messageId) !== messageId) throw new Error('流式消息与对话记录不匹配')
        content = event.text
        reasoning = event.reasoning
      } else if (event.type === 'delta') {
        content += event.content
        reasoning += event.reasoning
      } else if (event.type === 'end') {
        patchMessage(messageId, { pending: false, notice: event.notice, tokens: event.tokens }, ctrl)
        return
      }
      patchMessage(messageId, { content, reasoning }, ctrl)
    }
    throw new Error('实时连接已断开')
  }

  async function stop() {
    if (!generation || stopping) return
    const { sessionId, messageId } = generation
    const viewer = request.current
    const signal = lifetime.current?.signal
    setStopping(true)
    try {
      await json(`${sessionsPath}/${sessionId}/stream/${messageId}/stop`, { method: 'POST', signal })
      if (!signal?.aborted && !viewer && !request.current) await loadSession(sessionId)
    } catch (error) {
      if (signal?.aborted || (viewer && viewer.signal.aborted)) return
      if (error instanceof ApiError && error.status === 404) {
        if (!viewer && !request.current) await loadSession(sessionId)
      } else {
        setError(errorMessage(error))
      }
    } finally {
      if (!signal?.aborted && !viewer?.signal.aborted) setStopping(false)
    }
  }

  async function send(content: string, attachments: Attachment[], onAccepted: () => void) {
    if (request.current || generation || !token || !content || !preferenceReady) return
    if (quota !== null && quota <= 0 && selected.provider !== 'free') {
      setError('今日 Credits 已用完。可切换免费模型或明天再试。')
      return
    }
    const ctrl = start('send')
    const user: Message = { id: crypto.randomUUID(), role: 'user', content, attachments }
    const assistant: Message = { id: crypto.randomUUID(), role: 'assistant', content: '', pending: true }
    const model = (selected.provider === 'free' ? free : MODEL_CONFIG[selected.provider].models)
      .find((model) => model.id === selected.modelId)
    const history = messages.filter((message) => !message.pending && (message.role !== 'assistant' || message.content))
    setMessages([...history, user, assistant])
    let activeSession = session
    let accepted = false
    const isNew = messages.length === 0
    try {
      if (!activeSession) {
        const { session: created } = await json<{ session: Session }>(sessionsPath, {
          ...payload('POST', { provider: selected.provider, modelId: selected.modelId }),
          signal: ctrl.signal,
        })
        if (ctrl.signal.aborted) return
        activeSession = created
        setSession(created)
        void refresh(lifetime.current?.signal)
      }
      const { messageId, userMessageId } = await json<{ messageId: number | string; userMessageId: number | string }>('/chat', {
        ...payload('POST', {
          model: selected.modelId, messages: history.map((message) => toModelMessage(message, model)),
          stream: true, delivery: 'subscribe', sessionId: activeSession.id,
          userMessage: { content, attachments: attachments.filter((item) => acceptsSavedAttachment(model, item)) },
          ...(selected.provider !== 'minimax' && { thinking: selected.thinking }),
        }),
        signal: ctrl.signal,
      })
      if (ctrl.signal.aborted) return
      accepted = true
      onAccepted()
      setMessages([...history, { ...user, id: String(userMessageId) }, { ...assistant, id: String(messageId) }])
      const background = lifetime.current?.signal
      if (isNew) {
        void json(`${sessionsPath}/${activeSession.id}/generate-title`, { method: 'POST', signal: background })
          .catch(() => {}).then(() => refresh(background))
      }
      await watch(activeSession.id, String(messageId), ctrl)
    } catch (error) {
      if (ctrl.signal.aborted) return
      if (!accepted && activeSession && (error instanceof TypeError || (error instanceof ApiError && error.status === 409))) {
        void loadSession(activeSession.id)
        return
      }
      if (!accepted) setMessages(messages)
      setError(errorMessage(error))
    } finally { finish(ctrl) }
  }

  async function updateSession(id: number, action: 'rename' | 'pin' | 'remove', title?: string) {
    const signal = lifetime.current?.signal
    const path = `${sessionsPath}/${id}`
    await json(action === 'pin' ? `${path}/pin` : path, {
      ...payload(action === 'remove' ? 'DELETE' : 'PATCH', title === undefined ? undefined : { title }), signal,
    })
    if (signal?.aborted) return
    if (session?.id === id) {
      if (action === 'remove') newChat()
      if (action === 'rename' && title) setSession((current) => current?.id === id ? { ...current, title } : current)
    }
    await refresh(signal)
  }

  return {
    preference: selected, preferenceReady, setPreference, free, freeStatus, reloadFree: () => loadFree(lifetime.current?.signal),
    sessions, session, messages, quota, operation, error, setError, send, newChat, loadSession, updateSession,
    stop, generation, stopping,
  }
}
