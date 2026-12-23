// Runs real MCP servers through the AI SDK and Type O, then compares the tools they offer and what they
// answer. Usage: node mcp.mjs. Needs ../replay-bin, uvx and a network connection for the first run.
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { createMCPClient } from '@ai-sdk/mcp'
import { Experimental_StdioMCPTransport as Stdio } from '@ai-sdk/mcp/mcp-stdio'

const dir = mkdtempSync(join(tmpdir(), 'type-o-mcp-'))
writeFileSync(join(dir, 'note.txt'), 'Αθήνα ☂\nsecond "line"\n')

// Each server with the calls to make: a tool's name and its input.
const servers = [
  ['npx', ['-y', '@modelcontextprotocol/server-everything@2.5.0'], [
    ['echo', { message: 'γειά ☂\n"x"' }], ['get-sum', { a: 2, b: 3 }], ['get-tiny-image', {}], ['get-sum', { a: 'no' }],
    ['get-structured-content', { location: 'New York' }], ['get-annotated-message', { messageType: 'error', includeImage: true }],
    ['get-resource-links', { count: 2 }], ['trigger-long-running-operation', { duration: 1, steps: 2 }], ['no-such-tool', {}],
  ]],
  ['npx', ['-y', '@modelcontextprotocol/server-filesystem@2.5.0', dir], [
    ['read_text_file', { path: join(dir, 'note.txt') }], ['read_text_file', { path: '/etc/passwd' }], ['list_directory', { path: dir }],
  ]],
  ['npx', ['-y', '@modelcontextprotocol/server-filesystem@2025.8.21', dir], [
    ['read_text_file', { path: join(dir, 'note.txt') }], ['read_text_file', { path: '/etc/passwd' }],
  ]],
  ['npx', ['-y', '@modelcontextprotocol/server-memory@2.2.4'], [['read_graph', {}]]],
  ['uvx', ['mcp-server-time', '--local-timezone', 'Europe/Athens'], [
    ['convert_time', { source_timezone: 'Europe/Athens', time: '16:30', target_timezone: 'Asia/Tokyo' }], ['convert_time', { time: 'x' }],
  ]],
]

// Type O sends the schema as it came, without the AI SDK's additions.
const plain = ({ additionalProperties, ...schema }) => ({ properties: {}, ...schema })
// A link comes as JSON, whose keys the AI SDK puts in its own order.
const sorted = text => text.split('\n').map(line => {
  try { return JSON.stringify(Object.entries(JSON.parse(line)).sort()) } catch { return line }
}).join('\n')
const size = base64 => Buffer.from(base64, 'base64').length

async function theirs(command, args, calls) {
  const client = await createMCPClient({ transport: new Stdio({ command, args, stderr: 'ignore' }) })
  try {
    const { tools } = await client.listTools()
    const made = client.toolsFromDefinitions({ tools })
    const results = []
    for (const [name, input] of calls) {
      try {
        const output = await (made[name] ?? made[Object.keys(made)[0]]).execute(input, { toolCallId: '1', messages: [] })
        const { type, value } = made[name].toModelOutput({ output })
        const parts = type === 'content' ? value : [{ type: 'text', text: value }]
        results.push({
          text: parts.filter(p => p.type === 'text').map(p => p.text).join('\n'),
          failed: type.startsWith('error') || output.isError === true,
          files: parts.filter(p => p.type === 'file').map(p => `Attachment(${p.mediaType}, ${size(p.data.data)} bytes)`),
        })
      } catch (error) { results.push({ failed: true, threw: String(error.message) }) }
    }
    return { tools: tools.map(t => ({ name: t.name, about: t.description ?? '', schema: plain(t.inputSchema) })), results }
  } finally { await client.close() }
}

function ours(command, args, calls) {
  const run = spawnSync('../replay-bin', ['--mcp', JSON.stringify(calls.map(([name, input]) => ({ name, input: JSON.stringify(input, null, 2) }))), command, ...args], { encoding: 'utf8' })
  if (run.status !== 0) return { failed: run.stderr }
  const { tools, results } = JSON.parse(run.stdout)
  return { tools: tools.map(t => ({ ...t, schema: plain(JSON.parse(t.schema)) })), results }
}

let different = 0
const check = (what, a, b) => {
  const same = isDeepStrictEqual(a, b)
  if (!same) different += 1
  console.log(`${same ? 'same     ' : 'different'} ${what}`)
  if (!same) console.log('  AI SDK', JSON.stringify(a)?.slice(0, 700), '\n  Type O', JSON.stringify(b)?.slice(0, 700))
}
for (const [command, args, calls] of servers) {
  const name = args.find(a => a.includes('server'))
  const a = await theirs(command, args, calls), b = ours(command, args, calls)
  if (b.failed) { check(`${name} ${b.failed}`, a, b); continue }
  check(`${name}: ${a.tools.length} tools`, a.tools, b.tools)
  calls.forEach(([tool], i) => {
    // The AI SDK throws where Type O tells the model, so only the fact that it failed can be compared.
    if (a.results[i].threw) check(`${name}: ${tool} fails`, true, b.results[i].failed)
    else check(`${name}: ${tool}`, { ...a.results[i], text: sorted(a.results[i].text) }, { ...b.results[i], text: sorted(b.results[i].text) })
  })
}
process.exit(different ? 1 : 0)
