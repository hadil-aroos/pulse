import { expect, test } from 'claude-code/testing'

const PANE = {
  plugin: 'pulse',
  component: 'Pane',
  requestId: 'pulse',
  props: {
    title: 'Pulse',
    isFocused: false,
    bodyColumns: 40,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

test('an edit shows in the code feed and the timeline', async ($, on) => {
  on('command.register', () => ({ value: { command: 'pulse' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('store.get', () => ({ value: undefined }))
  on('store.set', () => ({ value: { isSet: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('tool.call', () => ({ result: {} }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.tool.call({
    tool: 'Edit',
    file_path: '/src/app.ts',
    old_string: 'a\nb\nc',
    new_string: 'a\nB1\nB2\nc',
  })
  await $.tool.call({ tool: 'Bash', command: 'npm test' })

  for (const surface of ['desktop', 'terminal'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /\+2/ }))?.text).toContain('+2')
    expect(await ui.find({ type: 'Text', text: /Bash · npm test/ })).toBeTruthy()
    await ui.unmount()
  }
})

// A 1×1 PNG.
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
const TABS = 'Tab Context:\n- Executed on tabId: seed\n- Available tabs:\n  • tabId seed: "Example Domain" ("https://www.example.com/")'

test('browser screens build a history, each with where it came from', async ($, on) => {
  on('command.register', () => ({ value: { command: 'pulse' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('store.get', () => ({ value: undefined }))
  on('store.set', () => ({ value: { isSet: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('tool.call', (_, e) =>
    String(e.tool).startsWith('mcp__Claude_Browser')
      ? ({ result: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG } }], text: TABS } as any)
      : { result: {} },
  )

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.tool.call({ tool: 'mcp__Claude_Browser__computer', action: 'screenshot' } as any)
  await $.tool.call({ tool: 'Bash', command: 'npm test', description: 'Run tests' } as any)

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  // Latest step is the terminal; the picture is the last screen before it.
  expect(await ui.find({ type: 'Text', text: /Terminal \(bash\)/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /last screen before this step/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /Browser pane · example\.com — screenshot/ })).toBeTruthy()
  expect(await ui.find({ type: 'Image' } as any)).toBeTruthy()
  // No usage or timer section any more.
  expect(await ui.find({ type: 'Text', text: /T A S K/ })).toBeFalsy()
  await ui.unmount()
})

test('usage and task timer are off by default and can be turned on under Tweak', async ($, on) => {
  on('command.register', () => ({ value: { command: 'pulse' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('store.get', () => ({ value: undefined }))
  on('store.set', () => ({ value: { isSet: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /T\u2009A\u2009S\u2009K/ })).toBeFalsy()
  expect(await ui.find({ type: 'Text', text: /^▾ U\u2009S\u2009A/ })).toBeFalsy()

  await ui.press({ key: 'gear' })
  await ui.press({ key: 'on-timer' })
  await ui.press({ key: 'on-usage' })
  expect(await ui.find({ type: 'Text', text: /T\u2009A\u2009S\u2009K/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /No plan reading yet/ })).toBeTruthy()
  await ui.unmount()
})
