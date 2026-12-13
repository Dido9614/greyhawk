import { describe, expect, it } from 'vitest'
import { ApiError, callClaude, cost } from './api'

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
    expect(r).toEqual({ text: 'Вериса пребледнява.', usage: { input: 2500, output: 700 }, stopReason: 'end_turn' })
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
    expect(r.usage).toEqual({ input: 200, output: 8040 })
    expect(bodies[0].max_tokens).toBe(8000)
    expect(bodies[1].messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user'])
    expect(bodies[1].messages[1].content).toBe('Първа част, ')
    expect(seen.at(-1)).toBe(r.text)
  })
})
