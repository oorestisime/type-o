// Holds the same conversation through the AI SDK and Type O with a local server that plays the
// provider, then compares what each one sent. Usage: node requests.mjs. Needs ../replay-bin.
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { isDeepStrictEqual } from 'node:util'
import { createAnthropic } from '@ai-sdk/anthropic'
import { createOpenAI } from '@ai-sdk/openai'
import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import { createXai } from '@ai-sdk/xai'
import { createGoogle } from '@ai-sdk/google'
import { createZai } from '@ai-sdk/zai'
import { Output, streamText, stepCountIs, tool } from 'ai'
import { z } from 'zod'

const input = '{"city":"Athens"}'
const forecast = '{"city":"Athens","sky":"Sunny","warning":null,"tips":["Bring ☂"]}'
const anthropicTurns = [
  [
    { type: 'message_start', message: { id: 'm1', type: 'message', role: 'assistant', model: 'claude-opus-5-6', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 5, output_tokens: 1 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'Is it "wet"?' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'c2ln' } },
    { type: 'content_block_stop', index: 0 },
    { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'Let me ' } },
    { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'look.' } },
    { type: 'content_block_stop', index: 1 },
    { type: 'content_block_start', index: 2, content_block: { type: 'tool_use', id: 'c1', name: 'Weather', input: {} } },
    { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: input } },
    { type: 'content_block_stop', index: 2 },
    { type: 'message_delta', delta: { stop_reason: 'tool_use', stop_sequence: null }, usage: { output_tokens: 9 } },
    { type: 'message_stop' },
  ],
  [
    { type: 'message_start', message: { id: 'm2', type: 'message', role: 'assistant', model: 'claude-opus-5-6', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 5, output_tokens: 1 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'No ☀' } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 2 } },
    { type: 'message_stop' },
  ],
]
anthropicTurns.push(anthropicTurns[1].map(e => e.delta?.type === 'text_delta' ? { ...e, delta: { ...e.delta, text: forecast } } : e))
// The second answer also searches the web. What the search found has to go back with the next question.
anthropicTurns[1].splice(1, 0,
  { type: 'content_block_start', index: 5, content_block: { type: 'server_tool_use', id: 'srvtoolu_1', name: 'web_search', input: {} } },
  { type: 'content_block_delta', index: 5, delta: { type: 'input_json_delta', partial_json: '{"query":"Αθήνα ☂"}' } },
  { type: 'content_block_stop', index: 5 },
  { type: 'content_block_start', index: 6, content_block: { type: 'web_search_tool_result', tool_use_id: 'srvtoolu_1', content: [{ type: 'web_search_result', url: 'https://a.example/', title: 'A', encrypted_content: 'ZQ==', page_age: null }] } },
  { type: 'content_block_stop', index: 6 },
)
const response = (id, status, more) => ({ id, object: 'response', created_at: 1, model: 'm', status, output: [], ...more })
const usage = { input_tokens: 5, output_tokens: 9, input_tokens_details: { cached_tokens: 0 }, output_tokens_details: { reasoning_tokens: 3 }, total_tokens: 14 }
const responsesTurns = [
  [
    { type: 'response.created', response: response('r1', 'in_progress') },
    { type: 'response.output_item.added', output_index: 0, item: { type: 'reasoning', id: 'rs_1', summary: [], status: 'in_progress' } },
    { type: 'response.reasoning_summary_part.added', item_id: 'rs_1', output_index: 0, summary_index: 0, part: { type: 'summary_text', text: '' } },
    { type: 'response.reasoning_summary_text.delta', item_id: 'rs_1', output_index: 0, summary_index: 0, delta: 'Is it "wet"?' },
    { type: 'response.reasoning_summary_part.done', item_id: 'rs_1', output_index: 0, summary_index: 0, part: { type: 'summary_text', text: 'Is it "wet"?' } },
    { type: 'response.output_item.done', output_index: 0, item: { type: 'reasoning', id: 'rs_1', summary: [{ type: 'summary_text', text: 'Is it "wet"?' }], encrypted_content: 'ZW5j', status: 'completed' } },
    { type: 'response.output_item.added', output_index: 1, item: { type: 'message', id: 'msg_1', role: 'assistant', status: 'in_progress', content: [] } },
    { type: 'response.output_text.delta', item_id: 'msg_1', output_index: 1, content_index: 0, delta: 'Let me look.' },
    { type: 'response.output_item.done', output_index: 1, item: { type: 'message', id: 'msg_1', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: 'Let me look.', annotations: [] }] } },
    { type: 'response.output_item.added', output_index: 2, item: { type: 'function_call', id: 'fc_1', call_id: 'c1', name: 'Weather', arguments: '', status: 'in_progress' } },
    { type: 'response.function_call_arguments.delta', item_id: 'fc_1', output_index: 2, delta: input },
    { type: 'response.output_item.done', output_index: 2, item: { type: 'function_call', id: 'fc_1', call_id: 'c1', name: 'Weather', arguments: input, status: 'completed' } },
    { type: 'response.completed', response: response('r1', 'completed', { usage }) },
  ],
  [
    { type: 'response.created', response: response('r2', 'in_progress') },
    { type: 'response.output_item.added', output_index: 0, item: { type: 'message', id: 'msg_2', role: 'assistant', status: 'in_progress', content: [] } },
    { type: 'response.output_text.delta', item_id: 'msg_2', output_index: 0, content_index: 0, delta: 'No ☀' },
    { type: 'response.output_item.done', output_index: 0, item: { type: 'message', id: 'msg_2', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: 'No ☀', annotations: [] }] } },
    { type: 'response.completed', response: response('r2', 'completed', { usage }) },
  ],
]

responsesTurns.push(JSON.parse(JSON.stringify(responsesTurns[1]), (key, value) => value === 'No ☀' ? forecast : value))

const chunk = (delta, more = {}) => ({ id: 'c1', object: 'chat.completion.chunk', created: 1, model: 'some-model', choices: [{ index: 0, delta, finish_reason: null, ...more }] })
const last = reason => [chunk({}, { finish_reason: reason }), { ...chunk({}), choices: [], usage: { prompt_tokens: 9, completion_tokens: 5, total_tokens: 14 } }]
const completionsTurns = [
  [
    chunk({ role: 'assistant', content: null, reasoning_content: 'Hmm ' }), chunk({ reasoning_content: '☂' }), chunk({ content: 'Let me look.' }),
    chunk({ tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'Weather', arguments: '{"city":' } }] }),
    chunk({ tool_calls: [{ index: 0, function: { arguments: '"Αθήνα"}' } }] }),
    chunk({ tool_calls: [{ index: 1, id: 'call_2', type: 'function', function: { name: 'Weather', arguments: '{"city":"Naxos","days":2}' } }] }),
    ...last('tool_calls'),
  ],
  [chunk({ role: 'assistant', content: 'No ' }), chunk({ content: '☀' }), ...last('stop')],
  [chunk({ role: 'assistant', content: forecast }), ...last('stop')],
]

responsesTurns[1].splice(1, 0, { type: 'response.output_item.done', output_index: 7, item: { type: 'web_search_call', id: 'ws_1', status: 'completed', action: { type: 'search', query: 'Αθήνα ☂' } } })
const xaiTurns = JSON.parse(JSON.stringify(responsesTurns))
xaiTurns[1][1].item = { type: 'web_search_call', id: 'fc_1', call_id: '', name: 'web_search', arguments: '{"query":"Αθήνα ☂"}', status: 'completed' }

// Gemini, over the Interactions API.
const step = (index, start, ...deltas) => [
  { event_type: 'step.start', index, step: start }, ...deltas.map(delta => ({ event_type: 'step.delta', index, delta })), { event_type: 'step.stop', index },
]
const ended = status => ({ event_type: 'interaction.completed', interaction: { id: 'i1', status, usage: { total_input_tokens: 5, total_output_tokens: 6, total_thought_tokens: 3, total_tokens: 14 } } })
const began = { event_type: 'interaction.created', interaction: { id: 'i1', status: 'in_progress', object: 'interaction', model: 'gemini-3.8-flash' } }
const geminiTurns = [
  [
    began,
    ...step(0, { type: 'thought' }, { type: 'thought_summary', content: { type: 'text', text: 'Is it "wet"?' } }, { type: 'thought_signature', signature: 'c2ln' }),
    ...step(1, { type: 'model_output' }, { type: 'text', text: 'Let me ' }, { type: 'text', text: 'look.' }),
    ...step(2, { type: 'function_call', id: 'c1', name: 'Weather', arguments: {}, signature: '' }, { type: 'arguments_delta', arguments: '{"city":' }, { type: 'arguments_delta', arguments: '"Athens"}', signature: 'Y2FsbA==' }),
    ended('requires_action'),
  ],
  [
    began,
    ...step(0, { type: 'google_search_call', id: 's1', signature: '' }, { type: 'google_search_call', arguments: { queries: ['Αθήνα ☂'] }, signature: 'czE=' }),
    ...step(1, { type: 'google_search_result', call_id: 's1', signature: '' }, { type: 'google_search_result', result: [{ search_suggestions: '<b>☂</b>' }], signature: 'czI=' }),
    ...step(2, { type: 'model_output' }, { type: 'text', text: 'No ☀' }),
    ended('completed'),
  ],
  [began, ...step(0, { type: 'model_output' }, { type: 'text', text: forecast }), ended('completed')],
]

const seen = []
let turns, busy
const server = createServer(async (req, res) => {
  let body = ''
  for await (const chunk of req) body += chunk
  if (busy) {
    busy = false
    res.writeHead(529, { 'content-type': 'application/json', 'retry-after': '0' })
    return res.end('{"error":{"type":"overloaded_error","message":"Overloaded"}}')
  }
  const agents = req.rawHeaders.filter((_, i) => req.rawHeaders[i - 1]?.toLowerCase() === 'user-agent' && i % 2)
  seen.push({ path: req.url, headers: req.headers, agents, body: JSON.parse(body) })
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  const bytes = Buffer.from(turns[seen.length - 1].map(e => `${e.type ? `event: ${e.type}\n` : ''}data: ${JSON.stringify(e)}\n\n`).join(''))
  // In awkward pieces, splitting even single characters.
  for (let i = 0; i < bytes.length; i += 37) { res.write(bytes.subarray(i, i + 37)); await new Promise(r => setImmediate(r)) }
  res.end()
})
await new Promise(r => server.listen(0, '127.0.0.1', r))
const url = `http://127.0.0.1:${server.address().port}/v1`

const record = async run => { seen.length = 0; const said = await run(); return { said, sent: seen.map(s => structuredClone(s)) } }
const typeO = provider => new Promise(done => {
  const child = spawn(new URL('../replay-bin', import.meta.url).pathname, ['--call', provider, url])
  let out = ''
  child.stderr.on('data', d => (out += d))
  child.on('close', () => done(out.trim()))
})
const picture = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 0x1a, 10, 0xff, 0xfe, 0, 0x3e, 0x3f])
const ask = provider => ({ role: 'user', content: [{ type: 'file', mediaType: 'image/png', data: picture }, ...(provider === 'xai' ? [] : [{ type: 'file', mediaType: 'application/pdf', filename: 'document.pdf', data: pdf }]), { type: 'text', text: 'Umbrella in Αθήνα?\n☂' }] })
const pdf = Uint8Array.from([...Buffer.from('%PDF-1.7\n'), 0xff])
const theirs = (provider, model) => async () => {
  const question = ask(provider)
  const providerOptions = { openai: { store: false, include: ['reasoning.encrypted_content'] }, google: { store: false }, xai: { store: false }, anthropic: { cacheControl: { type: 'ephemeral' } } }
  const tools = { Weather: tool({ description: 'Get the weather for a city.', inputSchema: z.object({ city: z.string(), days: z.number().int().min(0).optional() }), execute: async ({ city }) => `sunny in ${city}`, ...(!['completions', 'zai'].includes(provider) && { toModelOutput: ({ output }) => ({ type: 'content', value: [{ type: 'text', text: output }, { type: 'file', mediaType: 'image/png', data: { type: 'data', data: picture } }] }) }) }) }
  const search = { anthropic: () => createAnthropic().tools.webSearch_20250305({}), openai: () => createOpenAI().tools.webSearch({}), xai: () => createXai().tools.webSearch({}), gemini: () => createGoogle().tools.googleSearch({}) }[provider]
  if (search) tools.web_search = search()
  const result = streamText({
    model, instructions: 'Be "brief".', messages: [question], stopWhen: stepCountIs(5), reasoning: 'high', providerOptions, tools,
  })
  const said = await result.text
  const messages = (await result.steps).flatMap(step => step.response.messages)
  const typed = streamText({
    model, instructions: 'Be "brief".', reasoning: 'high', providerOptions, tools, toolChoice: 'none',
    messages: [question, ...messages, { role: 'user', content: 'As a forecast?' }],
    output: Output.object({ schema: z.object({ city: z.string().describe("The city's name in English."), sky: z.enum(['Sunny', 'Rainy']), warning: z.string().nullable(), tips: z.array(z.string()) }) }),
  })
  return { said, forecast: await typed.output }
}

// The differences we know about and mean to have. Everything else must be equal.
function settle({ path, body }) {
  if ((body.tool_choice?.type ?? body.tool_choice) === 'auto') delete body.tool_choice // The default.
  if (body.model.startsWith('glm')) delete body.stream_options // The AI SDK doesn't ask Z.ai to count tokens; Z.ai does so anyway.
  // For Z.ai the AI SDK leaves out the shape of a typed answer, with a warning. Type O describes it.
  if (body.response_format?.type === 'json_object') body.messages[0].content = body.messages[0].content.split('\n\nAnswer with a JSON object')[0]
  if (body.generation_config?.tool_choice === 'auto') delete body.generation_config.tool_choice
  delete body.max_tokens // The AI SDK keeps a table of limits; Type O asks for 32,000.
  // It also asks OpenAI for every page a search found; Type O keeps to the ones the answer cites.
  if (body.include) body.include = body.include.filter(name => name !== 'web_search_call.action.sources')
  delete body.reasoning?.summary // The AI SDK also asks for a summary of the thinking when `effort` is set.
  delete body.thinking // Added by the AI SDK when thinking is sent back.
  for (const t of body.tools ?? []) {
    delete t.strict // Type O always sends `false`. The AI SDK leaves it out for xAI.
    delete t.eager_input_streaming // An optional Anthropic speed-up.
    if (/^(web|google)_search/.test(t.type)) continue
    const schema = t.input_schema ?? t.parameters ?? t.function.parameters
    delete schema.$schema
  }
  const answer = (body.output_config ?? body.text)?.format?.schema ?? body.response_format?.json_schema?.schema ?? body.response_format?.[0]?.schema
  delete answer?.$schema
  // Two ways to say "or null"; Type O's also works for enums and structs.
  for (const field of Object.values(answer?.properties ?? {})) {
    if (field.anyOf?.length === 2 && isDeepStrictEqual(field.anyOf[1], { type: 'null' })) {
      Object.assign(field, field.anyOf[0], { type: [field.anyOf[0].type, 'null'] })
      delete field.anyOf
    }
  }
  for (const item of body.input ?? []) {
    if (item.type === 'message') delete item.type // Optional, but llama.cpp needs it.
    if (item.role === 'developer') item.role = 'system' // The same thing to OpenAI.
    if (item.type === 'reasoning' || item.type === 'function_call') delete item.status
    if (item.type === 'function_result') delete item.signature // Google's docs leave it out too.
    if (item.type === 'function_call' && item.call_id) delete item.id // Optional.
  }
  return { path, body }
}

let failed = false
const check = (name, ok, detail = '') => { console.log(ok ? 'same     ' : 'DIFFERENT', name, ok ? '' : detail); failed ||= !ok }
for (const [provider, model, script] of [
  ['anthropic', createAnthropic({ apiKey: 'KEY', baseURL: url })('claude-opus-5-6'), anthropicTurns],
  ['openai', createOpenAI({ apiKey: 'KEY', baseURL: url }).responses('gpt-5.4'), responsesTurns],
  ['xai', createXai({ apiKey: 'KEY', baseURL: url }).responses('grok-4.7'), xaiTurns],
  ['gemini', createGoogle({ apiKey: 'KEY', baseURL: url }).interactions('gemini-3.8-flash'), geminiTurns],
  ['zai', createZai({ apiKey: 'KEY', baseURL: url })('glm-5.4'), completionsTurns],
  ['completions', createOpenAICompatible({ name: 'completions', apiKey: 'KEY', baseURL: url, includeUsage: true, supportsStructuredOutputs: true }).chatModel('some-model'), completionsTurns],
]) {
  turns = script
  const a = await record(theirs(provider, model))
  busy = true
  const b = await record(() => typeO(provider))
  check(`${provider}: final answer, after one "overloaded" reply`, b.said.includes(JSON.stringify(a.said.said)), b.said)
  check(`${provider}: typed answer`, b.said.endsWith(JSON.stringify(a.said.forecast)), b.said)
  for (const i of [0, 1, 2]) {
    const x = a.sent[i] && settle(a.sent[i]), y = b.sent[i] && settle(b.sent[i])
    check(`${provider}: request ${i + 1}`, x && isDeepStrictEqual(x, y), `\n  AI SDK ${JSON.stringify(x)}\n  Type O ${JSON.stringify(y)}`)
  }
  const auth = s => [s?.headers.authorization, s?.headers['x-api-key'], s?.headers['x-goog-api-key'], s?.headers['anthropic-version'], s?.headers['content-type']]
  check(`${provider}: key and version headers`, isDeepStrictEqual(auth(a.sent[0]), auth(b.sent[0])), JSON.stringify([auth(a.sent[0]), auth(b.sent[0])]))
}
turns = responsesTurns
const go = await record(() => typeO('opencode-go'))
const { headers: h = {}, agents = [] } = go.sent[1] ?? {}
check('opencode-go: names the app and keeps the session', agents.includes('replay/1.0') && h['x-opencode-session'] === 'ses_1', JSON.stringify(h) + go.said)
if (agents.length > 1) console.log(`known issue: Blood adds its own user agent (${agents.join(', ')}). Still there in 0.0.20.`)
server.close()
process.exitCode = failed ? 1 : 0
