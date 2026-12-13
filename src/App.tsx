import { lazy, Suspense, useEffect, useState } from 'react'
import { ArrowDownRight, ArrowRight, AudioLines, MessageSquare, Monitor, Moon, Sun } from 'lucide-react'
import { Link, NavLink, useLocation } from 'react-router-dom'

const Chat = lazy(() => import('./Chat'))
const Tts = lazy(() => import('./Tts'))
const routes = ['home', 'chat', 'tts'] as const
const themeKey = 'ai_studio_theme'
const themes = {
  system: { label: '跟随系统', icon: Monitor, next: 'light' },
  light: { label: '浅色', icon: Sun, next: 'dark' },
  dark: { label: '深色', icon: Moon, next: 'system' },
} as const
type Theme = keyof typeof themes

const wave = [10, 18, 30, 22, 44, 62, 38, 72, 54, 86, 60, 34, 48, 66, 40, 52, 28, 20, 12]

function Landing() {
  return <main className="landing" id="main">
    <section className="hero">
      <div className="hero-copy">
        <p className="eyebrow"><span className="signal" /> OSCAR STUDIO / AI WORKSPACE</p>
        <h1>给想法一个<br />工作台<span>。</span></h1>
        <p className="hero-description">用不同的 AI 模型理清问题，把文字变成听得见的声音。</p>
        <div className="actions">
          <Link className="button primary" to="/chat/">开始对话 <ArrowRight size={17} /></Link>
          <Link className="button" to="/tts/">语音合成 <AudioLines size={17} /></Link>
        </div>
      </div>
      <div className="hero-art" aria-hidden="true">
        <span>STUDIO / SIGNAL STUDIES</span>
        <svg viewBox="0 0 420 300" fill="none">
          <path d="M40 108h340M40 192h340" stroke="currentColor" opacity=".16" strokeDasharray="2 7" />
          {wave.map((height, i) => <path key={i} d={`M${70 + i * 15} ${150 - height / 2}v${height}`} stroke="currentColor"
            strokeWidth={i === 9 ? 1.6 : 1.1} opacity={i === 9 ? 1 : .42} />)}
          <circle cx="205" cy="107" r="4" fill="currentColor" />
        </svg>
        <span>FIG. 01 <span>TEXT ↔ AUDIO</span></span>
      </div>
    </section>
    <section aria-label="工作台功能" className="feature-list">
      <Link to="/chat/"><span className="feature-index">01 / CHAT</span><MessageSquare size={22} /><div>
        <h2>多模型对话</h2>
        <p>切换模型，发送文字、图片或音频。登录后可在不同设备继续已有对话。</p>
        <div className="feature-tags"><span className="chip">多模型</span><span className="chip">图片</span><span className="chip">音频</span><span className="chip">深度思考</span></div>
      </div><ArrowDownRight size={21} /></Link>
      <Link to="/tts/"><span className="feature-index">02 / TTS</span><AudioLines size={22} /><div>
        <h2>语音合成</h2>
        <p>选择音色、描述想要的声音，或上传样本克隆音色。试听后可下载音频。</p>
        <div className="feature-tags"><span className="chip">预设音色</span><span className="chip">声音设计</span><span className="chip">音色克隆</span></div>
      </div><ArrowDownRight size={21} /></Link>
    </section>
    <footer><span>© Oscar Studio</span><a href="https://docs.oscarstudio.cn/ai/AI%20Studio">使用文档 ↗</a></footer>
  </main>
}

export default function App() {
  const { pathname } = useLocation()
  const path = pathname.replace(/\/$/, '')
  const page = path === '/chat' ? 'chat' : path === '/tts' ? 'tts' : ['', '/index.html'].includes(path) ? 'home' : 'missing'
  const [visited, setVisited] = useState({ chat: false, tts: false })
  const [theme, setTheme] = useState<Theme>('system')
  const { label, icon: ThemeIcon, next } = themes[theme]
  const themeButtonLabel = `当前主题为${label}，点击切换到${themes[next].label}`

  useEffect(() => {
    const theme = document.documentElement.dataset.theme
    if (theme === 'light' || theme === 'dark') setTheme(theme)
    const script = document.createElement('script')
    script.src = 'https://api.oscarstudio.cn/user-button.js'
    document.head.append(script)
    return () => script.remove()
  }, [])

  useEffect(() => {
    if (page === 'chat' || page === 'tts') setVisited((old) => old[page] ? old : { ...old, [page]: true })
    document.title = page === 'chat' ? 'AI 对话 · AI Studio' : page === 'tts' ? '语音合成 · AI Studio' : 'AI Studio · Oscar Studio'
    const robots = document.querySelector('meta[name="robots"]') ?? document.createElement('meta')
    robots.setAttribute('name', 'robots')
    robots.setAttribute('content', page === 'home' ? 'index, follow' : 'noindex')
    if (!robots.isConnected) document.head.append(robots)
    const canonical = document.querySelector('link[rel="canonical"]')
    if (page !== 'home') canonical?.remove()
    else if (!canonical) {
      const link = document.createElement('link')
      link.rel = 'canonical'
      link.href = 'https://ai.oscarstudio.cn/'
      document.head.append(link)
    }
  }, [page])

  function cycleTheme() {
    setTheme(next)
    if (next === 'system') delete document.documentElement.dataset.theme
    else document.documentElement.dataset.theme = next
    try { localStorage.setItem(themeKey, next) } catch { /* Keep the current choice in memory. */ }
  }

  return <>
    <a className="skip" href="#main">跳到主要内容</a>
    <header className="site-header">
      <Link className="brand" to="/"><img src="/spark.svg" alt="" width="28" height="28" /> AI Studio</Link>
      <nav aria-label="工作台">
        {routes.map((route) => <NavLink key={route} end={route === 'home'} className={page === route ? 'current' : ''}
          to={route === 'home' ? '/' : `/${route}/`}>{route === 'home' ? '首页' : route === 'chat' ? 'Chat' : 'TTS'}</NavLink>)}
      </nav>
      <div className="header-actions">
        <button className="icon-button theme-control" type="button" aria-label={themeButtonLabel} title={themeButtonLabel}
          onClick={cycleTheme}><ThemeIcon size={19} aria-hidden="true" /></button>
        <div id="userButtonContainer" />
      </div>
    </header>
    {page === 'home' && <Landing />}
    {page === 'missing' && <main className="landing empty-state" id="main"><img className="koko-peek" src="/peek.svg" width="84" height="91" alt="" /><h1>找不到此页面</h1><Link to="/">返回首页</Link></main>}
    {(visited.chat || page === 'chat') && <div hidden={page !== 'chat'}><Suspense fallback={<p className="loading">正在打开对话…</p>}><Chat active={page === 'chat'} /></Suspense></div>}
    {(visited.tts || page === 'tts') && <div hidden={page !== 'tts'}><Suspense fallback={<p className="loading">正在打开语音合成…</p>}><Tts active={page === 'tts'} /></Suspense></div>}
  </>
}
