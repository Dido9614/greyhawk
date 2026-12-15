/**
 * Talks to the Claude Messages API straight from the browser with the player's own key.
 * The key lives only in this browser's localStorage; it is never part of the site or the vault.
 */

export const API_URL = 'https://api.anthropic.com/v1/messages'

export interface ModelInfo {
  id: string
  label: string
  note: string
  inPerM: number // USD per million input tokens
  outPerM: number // USD per million output tokens
}

export const MODELS: ModelInfo[] = [
  { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5', note: 'препоръчан: добър разказ, ~1 цент на ход', inPerM: 2, outPerM: 10 },
  { id: 'claude-opus-5-5', label: 'Opus 5.5', note: 'най-силен, ~2 пъти по-скъп', inPerM: 4, outPerM: 20 },
  { id: 'claude-haiku-5-5', label: 'Haiku 5.5', note: 'много евтин, по-беден разказ', inPerM: 0.1, outPerM: 0.5 },
]

export interface Usage {
  /** All input tokens (uncached + written to the cache + read from it). */
  input: number
  output: number
  /** Of `input`: read from the prompt cache (cost a tenth) and written to it (cost 1.25×). */
  cacheRead?: number
  cacheWrite?: number
}

export interface ApiSettings {
  key: string
  model: string
}

const KEY = 'gh-api-key'
const MODEL = 'gh-api-model'
const SPENT = 'gh-api-spent'

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

export function loadSettings(): ApiSettings {
  const s = storage()
  return { key: s?.getItem(KEY) ?? '', model: s?.getItem(MODEL) || MODELS[0].id }
}

export function saveSettings(v: ApiSettings) {
  const s = storage()
  if (!s) return
  if (v.key.trim()) s.setItem(KEY, v.key.trim())
  else s.removeItem(KEY)
  s.setItem(MODEL, v.model)
}

export function cost(u: Usage, model: string): number {
  const m = MODELS.find((x) => x.id === model) ?? MODELS[0]
  const read = u.cacheRead ?? 0
  const write = u.cacheWrite ?? 0
  const plain = Math.max(0, u.input - read - write)
  return ((plain + write * 1.25 + read * 0.1) * m.inPerM + u.output * m.outPerM) / 1_000_000
}

/** Spending tracked in this browser, per calendar month. */
export function spent(now = new Date()): { month: string; usd: number; calls: number } {
  const month = now.toISOString().slice(0, 7)
  try {
    const v = JSON.parse(storage()?.getItem(SPENT) ?? '{}')
    return v.month === month ? { month, usd: Number(v.usd) || 0, calls: Number(v.calls) || 0 } : { month, usd: 0, calls: 0 }
  } catch {
    return { month, usd: 0, calls: 0 }
  }
}

export function addSpent(usd: number, now = new Date()) {
  const cur = spent(now)
  storage()?.setItem(SPENT, JSON.stringify({ month: cur.month, usd: cur.usd + usd, calls: cur.calls + 1 }))
}

export class ApiError extends Error {
  constructor(
    message: string,
    public kind: 'key' | 'busy' | 'money' | 'network' | 'other',
  ) {
    super(message)
  }
}

function explain(status: number, body: string): ApiError {
  let msg = ''
  try {
    msg = JSON.parse(body)?.error?.message ?? ''
  } catch {
    msg = body.slice(0, 200)
  }
  if (status === 401 || status === 403) return new ApiError('Ключът не е приет. Провери го в „Настройки на ДМ“.', 'key')
  if (status === 429 || status === 529 || status === 503) return new ApiError('Claude е зает в момента. Опитай пак след малко.', 'busy')
  if (status === 400 && /credit|balance|billing/i.test(msg)) return new ApiError('Няма кредит в акаунта в Anthropic Console. Добави от Billing.', 'money')
  return new ApiError(`Claude върна грешка ${status}${msg ? ': ' + msg : ''}`, 'other')
}

export interface CallOptions {
  key: string
  model: string
  system: string
  user: string
  /**
   * Context that rarely changes (notes, memory). Sent before `user` as its own cached block,
   * so following turns read it from the cache.
   */
  context?: string
  /** Called before a retry after a lost connection or a busy server (attempt 2, 3…). */
  onRetry?: (attempt: number, why: string) => void
  /** Earlier part of the answer, when asking Claude to continue a reply that was cut off. */
  partial?: string
  /** What to ask after `partial` (default: continue where you stopped). */
  followUp?: string
  maxTokens?: number
  onText?: (text: string) => void
  signal?: AbortSignal
  fetchImpl?: typeof fetch
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((ok, no) => {
    const t = setTimeout(ok, ms)
    signal?.addEventListener('abort', () => {
      clearTimeout(t)
      no(new DOMException('aborted', 'AbortError'))
    })
  })

/** Waits before retry n (1, 2): about 1.5 s, then 5 s. */
export let RETRY_WAIT = [1500, 5000]
export function setRetryWait(ms: number[]) {
  RETRY_WAIT = ms
}

/**
 * Streams one reply, retrying (up to 3 tries) when the connection fails or Claude is busy before any text came.
 * A reply cut off by a lost connection comes back with stopReason "cut" so the caller can continue it.
 */
export async function callClaude(o: CallOptions): Promise<{ text: string; usage: Usage; stopReason: string }> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await callOnce(o)
    } catch (e) {
      const retry = e instanceof ApiError && (e.kind === 'busy' || e.kind === 'network') && attempt <= RETRY_WAIT.length && !o.signal?.aborted
      if (!retry) throw e
      o.onRetry?.(attempt + 1, (e as ApiError).message)
      await sleep(RETRY_WAIT[attempt - 1], o.signal)
    }
  }
}

async function callOnce(o: CallOptions): Promise<{ text: string; usage: Usage; stopReason: string }> {
  const f = o.fetchImpl ?? fetch
  let res: Response
  try {
    res = await f(API_URL, {
      method: 'POST',
      signal: o.signal,
      headers: {
        'content-type': 'application/json',
        'x-api-key': o.key,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify({
        model: o.model,
        max_tokens: o.maxTokens ?? 8000,
        stream: true,
        system: [{ type: 'text', text: o.system, cache_control: { type: 'ephemeral' } }],
        messages: o.partial
          ? [
              { role: 'user', content: userContent(o) },
              { role: 'assistant', content: o.partial },
              { role: 'user', content: o.followUp ?? 'Отговорът ти се прекъсна. Продължи точно от мястото, където спря, без да повтаряш написаното и без въведение.' },
            ]
          : [{ role: 'user', content: userContent(o) }],
      }),
    })
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') throw e
    throw new ApiError('Няма връзка с Claude. Провери интернета.', 'network')
  }
  if (!res.ok || !res.body) throw explain(res.status, await res.text().catch(() => ''))

  const reader = res.body.getReader()
  const dec = new TextDecoder()
  let buf = ''
  let text = ''
  const usage: Usage = { input: 0, output: 0 }
  let stopReason = ''
  for (;;) {
    let chunk: ReadableStreamReadResult<Uint8Array>
    try {
      chunk = await reader.read()
    } catch (e) {
      if ((e as Error)?.name === 'AbortError') throw e
      // The connection dropped mid-reply: keep what came; the caller continues it.
      if (text) return { text, usage, stopReason: 'cut' }
      throw new ApiError('Връзката с Claude прекъсна. Опитай пак.', 'network')
    }
    const { value, done } = chunk
    if (done) break
    buf += dec.decode(value, { stream: true })
    let nl: number
    while ((nl = buf.indexOf('\n\n')) >= 0) {
      const chunk = buf.slice(0, nl)
      buf = buf.slice(nl + 2)
      const data = chunk
        .split('\n')
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).trim())
        .join('')
      if (!data) continue
      let ev: any // eslint-disable-line @typescript-eslint/no-explicit-any
      try {
        ev = JSON.parse(data)
      } catch {
        continue
      }
      if (ev.type === 'message_start') {
        const u = ev.message?.usage ?? {}
        usage.input = (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0)
        usage.cacheRead = u.cache_read_input_tokens ?? 0
        usage.cacheWrite = u.cache_creation_input_tokens ?? 0
      } else if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta') {
        text += ev.delta.text
        if (!o.followUp) o.onText?.((o.partial ?? '') + text)
      } else if (ev.type === 'message_delta') {
        usage.output = ev.usage?.output_tokens ?? usage.output
        stopReason = ev.delta?.stop_reason ?? stopReason
      } else if (ev.type === 'error') {
        throw ev.error?.type === 'overloaded_error' ? new ApiError('Claude е претоварен. Опитай пак след малко.', 'busy') : new ApiError(ev.error?.message ?? 'Грешка от Claude', 'other')
      }
    }
  }
  if (!stopReason && text) stopReason = 'cut'
  return { text, usage, stopReason }
}

/** The user turn: the cached context block (when there is one) and then the rest. */
function userContent(o: CallOptions): string | { type: 'text'; text: string; cache_control?: { type: 'ephemeral' } }[] {
  if (!o.context?.trim()) return o.user
  return [
    { type: 'text', text: o.context, cache_control: { type: 'ephemeral' } },
    { type: 'text', text: o.user },
  ]
}

/** Calls Claude and, if the answer hits the length limit, asks it to continue (up to `rounds` times). */
export async function callClaudeWhole(o: CallOptions, rounds = 2): Promise<{ text: string; usage: Usage; stopReason: string }> {
  let r = await callClaude(o)
  let text = r.text
  const usage = { ...r.usage }
  // Continue an answer cut by the length limit, or by a lost connection (then a few more tries).
  let cuts = 0
  for (let i = 0; (r.stopReason === 'max_tokens' && i < rounds) || (r.stopReason === 'cut' && cuts < 3); i++) {
    if (r.stopReason === 'cut') {
      cuts++
      o.onRetry?.(cuts + 1, 'Връзката прекъсна по средата на отговора. Продължавам от там.')
    }
    r = await callClaude({ ...o, partial: text })
    text += r.text
    usage.input += r.usage.input
    usage.output += r.usage.output
    usage.cacheRead = (usage.cacheRead ?? 0) + (r.usage.cacheRead ?? 0)
    usage.cacheWrite = (usage.cacheWrite ?? 0) + (r.usage.cacheWrite ?? 0)
  }
  return { text, usage, stopReason: r.stopReason }
}
