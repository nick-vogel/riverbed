// Reads what a session did from its `--output-format stream-json` lines.

const textOf = (content) =>
  typeof content === 'string' ? content : Array.isArray(content) ? content.map((block) => block.text ?? '').join('') : ''

/** Its tool calls in order, each with its result, then its last answer and its totals. */
export function readTranscript(stream) {
  const calls = []
  const byId = new Map()
  const messages = new Set()
  let init
  let result
  for (const line of stream.split('\n')) {
    let event
    try {
      event = JSON.parse(line)
    } catch {
      // A session that was stopped can end in half a line.
      continue
    }
    if (event.type === 'system' && event.subtype === 'init') init ??= event
    if (event.type === 'result') result = event
    if (event.type === 'assistant') messages.add(event.message.id)
    if (!Array.isArray(event.message?.content)) continue
    for (const block of event.message.content) {
      if (block.type === 'tool_use') {
        const call = { tool: block.name, input: block.input, output: '', isError: false }
        calls.push(call)
        byId.set(block.id, call)
      } else if (block.type === 'tool_result' && byId.has(block.tool_use_id)) {
        Object.assign(byId.get(block.tool_use_id), { output: textOf(block.content), isError: block.is_error === true })
      }
    }
  }
  return {
    init,
    calls,
    shell: calls.filter(({ tool }) => tool === 'Bash').map((call) => ({ ...call, command: call.input.command ?? '' })),
    answer: result?.result ?? '',
    ended: result?.subtype ?? 'no result',
    // It was ended from outside, or the API refused it, so the stream says nothing about the agent.
    cutOff: !result || (result.subtype === 'success' && result.is_error === true),
    usage: {
      turns: messages.size,
      toolCalls: calls.length,
      outputTokens: result?.usage?.output_tokens ?? 0,
      listPriceUsd: result?.total_cost_usd ?? 0,
    },
  }
}
