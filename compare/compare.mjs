// Runs every saved stream through the real AI SDK and through Type O, then compares the answers.
// Usage: node compare.mjs [-v]. Needs ../replay-bin (see the README).
import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { createAnthropic } from '@ai-sdk/anthropic'

const verbose = process.argv.includes('-v')
const at = path => new URL(path, import.meta.url).pathname
const STOPS = { stop: 'End', 'tool-calls': 'ToolCalls', length: 'Length', 'content-filter': 'Refused', error: 'Failed', other: 'Other' }
// Bookkeeping the AI SDK adds, with nothing of the answer in it.
const QUIET = new Set(['stream-start', 'response-metadata', 'custom', 'text-end', 'reasoning-start', 'reasoning-end', 'tool-input-start', 'tool-input-delta', 'tool-input-end'])

async function reference(file) {
  const lines = readFileSync(file, 'utf8').split('\n').filter(Boolean)
  const body = lines.map(line => `data: ${line}\n\n`).join('')
  const fetch = async () => new Response(body, { headers: { 'content-type': 'text/event-stream' } })
  const model = createAnthropic({ apiKey: 'unused', fetch })('claude-opus-5-6')
  const { stream } = await model.doStream({ prompt: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }] })
  const parts = [], beyond = new Set()
  let error = false
  const add = (kind, text) => {
    if (!text) return
    parts.at(-1)?.kind === kind ? (parts.at(-1).text += text) : parts.push({ kind, text })
  }
  for await (const part of stream) {
    // Type O stops at an error; the AI SDK reports it and reads on.
    if (part.type === 'error') { error = true; break }
    if (part.type === 'text-start' && part.providerMetadata?.anthropic?.type === 'compaction') beyond.add('compaction')
    else if (part.type === 'text-start') continue
    else if (part.type === 'text-delta') add('text', part.delta)
    else if (part.type === 'reasoning-delta') add('reasoning', part.delta)
    else if (part.type === 'tool-call' && part.providerExecuted) beyond.add('hosted tools')
    else if (part.type === 'tool-call') parts.push({ kind: 'tool-call', id: part.toolCallId, name: part.toolName, input: part.input })
    else if (part.type === 'finish' && part.finishReason.unified === 'interrupted') error = true
    else if (part.type === 'finish') {
      const { inputTokens: i, outputTokens: o } = part.usage
      parts.push({ kind: 'done', stop: STOPS[part.finishReason.unified], usage: { input: i.total, cache_read: i.cacheRead, cache_write: i.cacheWrite, output: o.total, reasoning: o.reasoning ?? null } })
    } else if (!QUIET.has(part.type)) beyond.add(part.type === 'tool-result' ? 'hosted tools' : part.type)
  }
  return { parts, error, beyond: [...beyond] }
}

// Tool input is JSON text: spacing doesn't matter, and a cut-off one is compared as it is.
const json = text => { try { return JSON.parse(text) } catch { return text } }
const plain = part => part.kind === 'tool-call' ? { kind: part.kind, id: part.id, name: part.name, input: json(part.input) } : { kind: part.kind, text: part.text }
const clean = part => part.kind === 'done' ? { kind: 'done', stop: part.stop.replace('Stop.', ''), usage: { ...part.usage, reasoning: part.usage.reasoning ?? null } } : plain(part)

const dir = at('../fixtures/anthropic')
const files = readdirSync(dir).filter(f => f.endsWith('.chunks.txt')).sort()
const ours = new Map(execFileSync(at('../replay-bin'), [dir], { encoding: 'utf8', maxBuffer: 1 << 28 }).trim().split('\n').map(line => { const a = JSON.parse(line); return [a.file, a] }))
const tally = { same: 0, different: 0, 'not supported yet': 0 }
for (const file of files) {
  const theirs = await reference(`${dir}/${file}`), mine = ours.get(file)
  const skipped = mine.parts.filter(p => p.kind === 'skipped').map(p => p.name)
  const a = { parts: theirs.parts.map(clean), error: theirs.error }
  const b = { parts: mine.parts.filter(p => p.kind !== 'skipped').map(clean), error: mine.error !== '' }
  const verdict = theirs.beyond.length || skipped.length ? 'not supported yet' : isDeepStrictEqual(a, b) ? 'same' : 'different'
  tally[verdict]++
  console.log(verdict.padEnd(18), file.replace('.chunks.txt', '').padEnd(52), [...new Set([...theirs.beyond, ...skipped])].join(', ') || mine.error)
  if (verdict === 'different' || (verbose && verdict === 'not supported yet' && !isDeepStrictEqual(a, b))) console.log('  AI SDK', JSON.stringify(a).slice(0, 900), '\n  Type O', JSON.stringify(b).slice(0, 900), mine.error)
}
console.log(tally)
process.exitCode = tally.different ? 1 : 0
