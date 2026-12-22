'use strict'

// Copilot is the one platform whose file is shared with the user's own rules, so
// install, --upgrade and --uninstall must only ever touch the agent's own section.
const test = require('node:test')
const assert = require('node:assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { spawnSync } = require('child_process')

const CLI = path.join(__dirname, '..', 'bin', 'install.js')
const AGENT = fs.readFileSync(path.join(__dirname, '..', 'agent', 'accessibility-reviewer.md'), 'utf8')
const COPILOT_CHOICE = '4\n'
const USER_RULES = '# Team rules\n\nUse TypeScript.\n\n---\n\nKeep this rule: never delete.\n'

function scratch() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wcag-agent-'))
  return { dir, file: path.join(dir, '.github', 'copilot-instructions.md') }
}

function run(dir, args, input = '') {
  const res = spawnSync(process.execPath, [CLI, ...args], {
    cwd: dir,
    input,
    env: { ...process.env, HOME: dir, USERPROFILE: dir },
    encoding: 'utf8',
  })
  assert.strictEqual(res.status, 0, res.stderr)
  return res.stdout
}

function count(text, needle) {
  return text.split(needle).length - 1
}

function writeFile(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text)
}

test('upgrade keeps the whole agent after a fresh install', () => {
  const { dir, file } = scratch()
  run(dir, [], COPILOT_CHOICE)
  run(dir, ['--upgrade'])
  const text = fs.readFileSync(file, 'utf8')
  assert.ok(text.includes(AGENT.trimEnd()), 'agent body is complete')
  assert.strictEqual(count(text, '<!-- wcag-agent:start -->'), 1)
})

test("upgrade keeps the user's own rules, including text after their own ---", () => {
  const { dir, file } = scratch()
  writeFile(file, USER_RULES)
  run(dir, [], COPILOT_CHOICE)
  run(dir, ['--upgrade'])
  const text = fs.readFileSync(file, 'utf8')
  assert.ok(text.startsWith(USER_RULES.trimEnd()), 'user rules kept as written')
  assert.ok(text.includes(AGENT.trimEnd()), 'agent body is complete')
  assert.strictEqual(count(text, AGENT.split('\n')[0]), 1, 'agent appears once')
  assert.ok(fs.readFileSync(file + '.bak', 'utf8').includes('Keep this rule'), 'backup has the user rules')
})

test('upgrade converts an install made by 1.4.4 or earlier', () => {
  const { dir, file } = scratch()
  writeFile(file, USER_RULES.trimEnd() + '\n\n---\n\n' + AGENT)
  run(dir, ['--upgrade'])
  const text = fs.readFileSync(file, 'utf8')
  assert.ok(text.startsWith(USER_RULES.trimEnd()), 'user rules kept as written')
  assert.strictEqual(count(text, AGENT.split('\n')[0]), 1, 'old copy replaced, not duplicated')
  assert.ok(text.includes('<!-- wcag-agent:end -->'))
})

test('upgrade converts a legacy agent-only file with a level note', () => {
  const { dir, file } = scratch()
  writeFile(file, '> **Conformance scope:** Review for WCAG 2.2 **Level A** success criteria only. Skip Level AA and AAA checks.\n\n' + AGENT)
  run(dir, ['--upgrade'])
  const text = fs.readFileSync(file, 'utf8')
  assert.ok(text.startsWith('<!-- wcag-agent:start -->'), 'nothing left over from the old copy')
  assert.strictEqual(count(text, AGENT.split('\n')[0]), 1)
})

test("uninstall removes only the agent and keeps the user's rules", () => {
  const { dir, file } = scratch()
  writeFile(file, USER_RULES)
  run(dir, [], COPILOT_CHOICE)
  run(dir, ['--uninstall'], 'y\n')
  assert.strictEqual(fs.readFileSync(file, 'utf8'), USER_RULES)
})

test('uninstall deletes the file when it only held the agent', () => {
  const { dir, file } = scratch()
  run(dir, [], COPILOT_CHOICE)
  run(dir, ['--uninstall'], 'y\n')
  assert.strictEqual(fs.existsSync(file), false)
})
