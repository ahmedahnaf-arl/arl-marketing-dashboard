'use strict'

process.title = 'harness-mcp'

const fs = require('node:fs')
const path = require('node:path')

const args = process.argv.slice(2)
let asksDir = null
let sessionId = ''
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--dir') asksDir = path.resolve(args[i + 1])
  if (args[i] === '--sid') sessionId = args[i + 1]
}
fs.mkdirSync(asksDir, { recursive: true })

let pending = null
const rl = require('node:readline').createInterface({ input: process.stdin, terminal: false })

function send(obj) {
  process.stdout.write(JSON.stringify(obj) + '\n')
}

rl.on('line', (line) => {
  let msg
  try { msg = JSON.parse(line) } catch { return }
  if (msg.id === undefined && msg.method === undefined) return
  const { id, method, params } = msg

  if (method === 'initialize') {
    send({
      jsonrpc: '2.0', id,
      result: {
        protocolVersion: params?.protocolVersion || '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'marketing-os-gate', version: '0.1.0' },
      },
    })
    return
  }
  if (method === 'notifications/initialized' || method === 'initialized') return
  if (method === 'ping') { send({ jsonrpc: '2.0', id, result: {} }); return }
  if (method === 'tools/list') {
    send({
      jsonrpc: '2.0', id,
      result: {
        tools: [{
          name: 'harness_ask',
          description: 'Ask the human operator for permission or an answer. Blocks until answered. Returns {"behavior":"allow"|"deny","updatedInput":...}.',
          inputSchema: {
            type: 'object',
            properties: {
              prompt: { type: 'string' },
              options: { type: 'array', items: { type: 'string' } },
              askType: { type: 'string', description: 'permission | question' },
            },
            required: ['prompt'],
          },
        }],
      },
    })
    return
  }
  if (method === 'tools/call') {
    const name = params?.name || ''
    // const argsIn = params?.arguments || {}
    if (name !== 'harness_ask') {
      send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: 'unknown tool' }], isError: true } })
      return
    }
    handleAsk(id, params?.arguments || {})
    return
  }
  send({ jsonrpc: '2.0', id, result: {} })
})

function handleAsk(id, input) {
  const askId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
  const askPath = path.join(asksDir, `${askId}.json`)
  const answerPath = path.join(asksDir, `${askId}.answer.json`)
  const prompt = String(input.prompt || '')
  fs.writeFileSync(askPath, JSON.stringify({
    id: askId,
    sessionId,
    createdAt: new Date().toISOString(),
    prompt: prompt || JSON.stringify(input),
    raw: input,
    options: Array.isArray(input.options) ? input.options : [],
    askType: input.askType || 'permission',
  }))
  const t0 = Date.now()
  const timer = setInterval(() => {
    let answer = null
    try {
      if (fs.existsSync(answerPath)) answer = JSON.parse(fs.readFileSync(answerPath, 'utf8'))
    } catch {}
    if (answer) {
      clearInterval(timer)
      cleanup()
      send({
        jsonrpc: '2.0', id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(answer) }],
        },
      })
    } else if (Date.now() - t0 > 600000) {
      clearInterval(timer)
      cleanup()
      send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: '{"behavior":"deny"}' }] } })
    }
  }, 250)
  function cleanup() {
    try { fs.rmSync(askPath, { force: true }) } catch {}
    try { fs.rmSync(answerPath, { force: true }) } catch {}
  }
  pending = { askId, cleanup }
  if (input.options && input.options.length && Array.isArray(input.options)) {
    pending.options = input.options
  }
}
