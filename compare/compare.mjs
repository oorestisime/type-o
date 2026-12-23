// Runs every saved stream through the real AI SDK and through Type O, then compares the answers.
// Usage: node compare.mjs [-v]. Needs ../replay-bin (see the README).
import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { createAnthropic } from '@ai-sdk/anthropic'
import { createOpenAI } from '@ai-sdk/openai'
import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import { createXai } from '@ai-sdk/xai'
import { createGoogle } from '@ai-sdk/google'

const verbose = process.argv.includes('-v')
const at = path => new URL(path, import.meta.url).pathname
const STOPS = { stop: 'End', 'tool-calls': 'ToolCalls', length: 'Length', 'content-filter': 'Refused', error: 'Failed', other: 'Other' }
// Bookkeeping the AI SDK adds, with nothing of the answer in it.
const QUIET = new Set(['stream-start', 'response-metadata', 'custom', 'text-end', 'reasoning-start', 'reasoning-end', 'tool-input-start', 'tool-input-delta', 'tool-input-end'])

const MODELS = {
  anthropic: options => createAnthropic(options)('claude-opus-5-6'),
  openai: options => createOpenAI(options).responses('gpt-5.4'),
  xai: options => createXai(options).responses('grok-4.7'),
  gemini: options => createGoogle(options).interactions('gemini-3.8-flash'),
  completions: options => createOpenAICompatible({ ...options, name: 'completions', baseURL: 'http://unused', includeUsage: true }).chatModel('some-model'),
}

// Streams that read the same way in both, but where the AI SDK then does something Type O doesn't.
const NOT_YET = { 'parallel-tool-call-wrapper.1.chunks.txt': 'unpacking `parallel` calls' }

async function reference(provider, file) {
  const lines = readFileSync(file, 'utf8').split('\n').filter(Boolean)
  const body = lines.map(line => `data: ${line}\n\n`).join('')
  const fetch = async () => new Response(body, { headers: { 'content-type': 'text/event-stream' } })
  const model = MODELS[provider]({ apiKey: 'unused', fetch })
  const parts = [], beyond = new Set(), seals = new Set(), sources = new Set(), searches = []
  let stream
  try {
    ({ stream } = await model.doStream({ prompt: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }] }))
  } catch { return { parts, seals, sources, searches, error: true, beyond: [] } }
  let error = false
  const add = (kind, text) => {
    if (!text) return
    parts.at(-1)?.kind === kind ? (parts.at(-1).text += text) : parts.push({ kind, text })
  }
  for await (const part of stream) {
    // Where the AI SDK keeps the pages that Anthropic and OpenAI cite. Its `source` parts list all that were found.
    if (part.type === 'text-end') {
      const { anthropic, openai } = part.providerMetadata ?? {}
      for (const c of anthropic?.citations ?? openai?.annotations ?? []) if (c.type === 'web_search_result_location' || c.type === 'url_citation') sources.add(c.url)
    }
    // What proves the thinking wasn't changed: a signature, or the thinking itself, encrypted.
    const meta = part.providerMetadata?.[provider === 'gemini' ? 'google' : provider]
    const seal = meta?.signature ?? meta?.redactedData ?? meta?.reasoningEncryptedContent
    // OpenAI and xAI may send an early version at the start; the one at the end counts.
    if (seal && (provider === 'anthropic' || part.type === 'reasoning-end')) seals.add(seal)
    // Type O stops at an error; the AI SDK reports it and reads on.
    if (part.type === 'error') { error = true; break }
    if (part.type === 'text-start' && part.providerMetadata?.anthropic?.type === 'compaction') beyond.add('compaction')
    else if (part.type === 'text-start') continue
    else if (part.type === 'text-delta') add('text', part.delta)
    else if (part.type === 'reasoning-delta') add('reasoning', part.delta)
    else if (part.type === 'source' && part.sourceType === 'url') {
      if (provider === 'xai' || provider === 'gemini') sources.add(part.url)
    }
    else if ((part.type === 'tool-call' || part.type === 'tool-result') && (part.toolName === 'web_search' || part.toolName === 'google_search')) {
      const about = part.type === 'tool-result' ? part.result?.action : typeof part.input === 'string' ? JSON.parse(part.input || '{}') : part.input
      if (about?.query || about?.url) searches.push(about.query || about.url)
      if (part.type === 'tool-call') searches.push(...(about?.queries ?? []))
    }
    else if (part.type === 'tool-call' && part.providerExecuted) beyond.add('hosted tools')
    else if (part.type === 'tool-call') parts.push({ kind: 'tool-call', id: part.toolCallId, name: part.toolName, input: part.input })
    else if (part.type === 'finish' && part.finishReason.unified === 'interrupted') error = true
    else if (part.type === 'finish') {
      const { inputTokens: i, outputTokens: o } = part.usage
      parts.push({ kind: 'done', stop: STOPS[part.finishReason.unified], usage: { input: i.total, cache_read: i.cacheRead, cache_write: i.cacheWrite ?? 0, output: o.total, reasoning: o.reasoning ?? null } })
    } else if (!QUIET.has(part.type)) beyond.add(part.type === 'tool-result' ? 'hosted tools' : part.type)
  }
  return { parts, seals, sources, searches, error, beyond: [...beyond] }
}

// Tool input is JSON text: spacing doesn't matter, and a cut-off one is compared as it is.
const json = text => { try { return JSON.parse(text) } catch { return text } }
const plain = part => part.kind === 'tool-call' ? { kind: part.kind, id: part.id, name: part.name, input: json(part.input) } : { kind: part.kind, text: part.text }
const clean = part => part.kind === 'done' ? { kind: 'done', stop: part.stop.replace('Stop.', ''), usage: { ...part.usage, reasoning: part.usage.reasoning ?? 0 } } : plain(part)

const sealOf = part => { const b = JSON.parse(part.text); return b.signature ?? b.data ?? b.encrypted_content }
const HIDDEN = new Set(['skipped', 'sealed', 'source', 'search'])
const join = parts => parts.reduce((all, p) => {
  if (p.text !== undefined && all.at(-1)?.kind === p.kind) all.at(-1).text += p.text
  else all.push({ ...p })
  return all
}, [])

for (const provider of Object.keys(MODELS)) {
  const dir = at(`../fixtures/${provider}`)
  const files = readdirSync(dir).filter(f => f.endsWith('.chunks.txt')).sort()
  const ours = new Map(execFileSync(at('../replay-bin'), [dir], { encoding: 'utf8', maxBuffer: 1 << 28 }).trim().split('\n').map(line => { const a = JSON.parse(line); return [a.file, a] }))
  const tally = { same: 0, different: 0, 'not supported yet': 0 }
  for (const file of files) {
    const theirs = await reference(provider, `${dir}/${file}`), mine = ours.get(file)
    if (NOT_YET[file]) theirs.beyond.push(NOT_YET[file])
    const skipped = mine.parts.filter(p => p.kind === 'skipped').map(p => p.name)
    const seals = new Set(mine.parts.filter(p => p.kind === 'sealed').map(sealOf).filter(Boolean))
    const a = { parts: join(theirs.parts.map(clean)), seals: [...theirs.seals], sources: [...theirs.sources], searches: theirs.searches, error: theirs.error }
    const cited = [...new Set(mine.parts.filter(p => p.kind === 'source').map(p => p.text))]
    const b = { parts: join(mine.parts.filter(p => !HIDDEN.has(p.kind)).map(clean)), seals: [...seals], sources: cited, searches: mine.parts.filter(p => p.kind === 'search').map(p => p.text), error: mine.error !== '' }
    const verdict = theirs.beyond.length || skipped.length ? 'not supported yet' : isDeepStrictEqual(a, b) ? 'same' : 'different'
    tally[verdict]++
    if (verbose || verdict === 'different') console.log(verdict.padEnd(18), file.replace('.chunks.txt', '').padEnd(52), [...new Set([...theirs.beyond, ...skipped])].join(', ') || mine.error)
    if (verdict === 'different') console.log('  AI SDK', JSON.stringify(a).slice(0, 900), '\n  Type O', JSON.stringify(b).slice(0, 900), mine.error)
  }
  console.log(provider.padEnd(12), tally)
  if (tally.different) process.exitCode = 1
}
