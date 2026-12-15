import { describe, expect, it } from 'vitest'
import { ApiError, callClaude, cost } from './api'

import { setRetryWait } from './api'
setRetryWait([1, 1])

function sse(events: object[], split = 7): Response {
  const text = events.map((e) => `event: ${(e as { type: string }).type}\ndata: ${JSON.stringify(e)}\n\n`).join('')
  const bytes = new TextEncoder().encode(text)
  let i = 0
  const body = new ReadableStream<Uint8Array>({
    pull(c) {
      if (i >= bytes.length) return c.close()
      c.enqueue(bytes.slice(i, i + split)) // tiny chunks: events cut in the middle
      i += split
    },
  })
  return new Response(body, { status: 200 })
}

describe('callClaude', () => {
  it('sends the browser header and streams text and usage', async () => {
    let sent: RequestInit | undefined
    const fetchImpl = (async (_u: string, init?: RequestInit) => {
      sent = init
      return sse([
        { type: 'message_start', message: { usage: { input_tokens: 1000, cache_read_input_tokens: 1500 } } },
        { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
        { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Вериса ' } },
        { type: 'ping' },
        { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'пребледнява.' } },
        { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 700 } },
        { type: 'message_stop' },
      ])
    }) as typeof fetch
    const seen: string[] = []
    const r = await callClaude({ key: 'sk-test', model: 'claude-sonnet-5-5', system: 'S', user: 'U', onText: (t) => seen.push(t), fetchImpl })
    expect(r).toEqual({ text: 'Вериса пребледнява.', usage: { input: 2500, output: 700, cacheRead: 1500, cacheWrite: 0 }, stopReason: 'end_turn' })
    expect(seen.at(-1)).toBe('Вериса пребледнява.')
    const h = sent!.headers as Record<string, string>
    expect(h['anthropic-dangerous-direct-browser-access']).toBe('true')
    expect(h['x-api-key']).toBe('sk-test')
    const body = JSON.parse(sent!.body as string)
    expect(body).toMatchObject({ model: 'claude-sonnet-5-5', stream: true, messages: [{ role: 'user', content: 'U' }] })
    expect(body.system[0]).toMatchObject({ text: 'S', cache_control: { type: 'ephemeral' } })
  })

  it('explains bad keys, busy servers and missing credit', async () => {
    const fail = (status: number, msg: string) => (async () => new Response(JSON.stringify({ error: { message: msg } }), { status })) as unknown as typeof fetch
    const run = (f: typeof fetch) => callClaude({ key: "k", model: "m", system: "s", user: "u", fetchImpl: f }).then(() => new ApiError("ok", "other"), (e) => e as ApiError)
    expect((await run(fail(401, 'invalid x-api-key'))).kind).toBe('key')
    expect((await run(fail(529, 'Overloaded'))).kind).toBe('busy')
    expect((await run(fail(400, 'Your credit balance is too low'))).kind).toBe('money')
    const net = (async () => {
      throw new TypeError('Failed to fetch')
    }) as unknown as typeof fetch
    expect((await run(net)).kind).toBe('network')
  })

  it('prices a turn', () => {
    expect(cost({ input: 2500, output: 700 }, 'claude-sonnet-5-5')).toBeCloseTo(0.012, 4)
    expect(cost({ input: 2500, output: 700 }, 'claude-haiku-5-5')).toBeCloseTo(0.0006, 5)
  })
})

describe('cut-off answers', () => {
  it('asks Claude to continue and joins the parts', async () => {
    const { callClaudeWhole } = await import('./api')
    const bodies: { max_tokens: number; messages: { role: string; content: string }[] }[] = []
    const parts = [
      { text: 'Първа част, ', stop: 'max_tokens', out: 8000 },
      { text: 'втора част.\n```игра\n{"round":2}\n```', stop: 'end_turn', out: 40 },
    ]
    const fetchImpl = (async (_u: string, init?: RequestInit) => {
      bodies.push(JSON.parse(init!.body as string))
      const p = parts[bodies.length - 1]
      return sse([
        { type: 'message_start', message: { usage: { input_tokens: 100 } } },
        { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: p.text } },
        { type: 'message_delta', delta: { stop_reason: p.stop }, usage: { output_tokens: p.out } },
      ])
    }) as typeof fetch
    const seen: string[] = []
    const r = await callClaudeWhole({ key: 'k', model: 'claude-sonnet-5-5', system: 's', user: 'u', onText: (t) => seen.push(t), fetchImpl })
    expect(r.text).toBe('Първа част, втора част.\n```игра\n{"round":2}\n```')
    expect(r.stopReason).toBe('end_turn')
    expect(r.usage).toMatchObject({ input: 200, output: 8040 })
    expect(bodies[0].max_tokens).toBe(8000)
    expect(bodies[1].messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user'])
    expect(bodies[1].messages[1].content).toBe('Първа част, ')
    expect(seen.at(-1)).toBe(r.text)
  })
})

describe('retries, cut replies and the prompt cache', () => {
  it('retries when busy, continues a reply cut by a lost connection, and caches the context block', async () => {
    const { callClaudeWhole, setRetryWait, cost } = await import('./api')
    setRetryWait([1, 1])
    const bodies: { messages: { role: string; content: unknown }[] }[] = []
    let n = 0
    const retries: number[] = []
    const fetchImpl = (async (_u: string, init?: RequestInit) => {
      n++
      bodies.push(JSON.parse(init!.body as string))
      if (n === 1) return new Response('{"error":{"type":"overloaded_error"}}', { status: 529 })
      if (n === 2) {
        // Half a reply, then the connection drops.
        const enc = new TextEncoder()
        let sent = false
        return new Response(
          new ReadableStream({
            pull(c) {
              if (!sent) {
                sent = true
                c.enqueue(enc.encode(`event: message_start\ndata: ${JSON.stringify({ type: 'message_start', message: { usage: { input_tokens: 50, cache_creation_input_tokens: 1000 } } })}\n\n`))
                c.enqueue(enc.encode(`event: content_block_delta\ndata: ${JSON.stringify({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Мъглата ' } })}\n\n`))
              } else c.error(new TypeError('network'))
            },
          }),
          { status: 200 },
        )
      }
      return sse([
        { type: 'message_start', message: { usage: { input_tokens: 60, cache_read_input_tokens: 1000 } } },
        { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'се вдига.' } },
        { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 20 } },
      ])
    }) as typeof fetch
    const r = await callClaudeWhole({ key: 'k', model: 'claude-sonnet-5-5', system: 's', context: 'бележки', user: 'ход', fetchImpl, onRetry: (a) => retries.push(a) })
    expect(r.text).toBe('Мъглата се вдига.')
    expect(retries.length).toBe(2)
    const first = bodies[1].messages[0].content as { text: string; cache_control?: unknown }[]
    expect(first[0]).toMatchObject({ text: 'бележки', cache_control: { type: 'ephemeral' } })
    expect(first[1]).toMatchObject({ text: 'ход' })
    expect(bodies[2].messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user'])
    expect(r.usage).toMatchObject({ cacheRead: 1000, cacheWrite: 1000 })
    // Reading from the cache costs a tenth.
    expect(cost({ input: 1100, output: 0, cacheRead: 1000 }, 'claude-sonnet-5-5')).toBeCloseTo((100 + 100) * 2 / 1e6, 8)
  })
})
