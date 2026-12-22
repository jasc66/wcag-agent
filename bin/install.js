#!/usr/bin/env node
'use strict'

const readline = require('readline')
const fs = require('fs')
const path = require('path')
const os = require('os')

const AGENT_CONTENT = fs.readFileSync(
  path.join(__dirname, '../agent/accessibility-reviewer.md'),
  'utf8'
)

// Copilot shares .github/copilot-instructions.md with the user's own rules, so the
// agent lives between these markers and only that section is ever replaced or removed.
const COPILOT_START = '<!-- wcag-agent:start -->'
const COPILOT_END = '<!-- wcag-agent:end -->'
// Versions up to 1.4.4 wrote no markers: they appended "\n\n---\n\n" + agent to the end
// of the file (or wrote the agent alone). The agent's first line identifies that section.
const AGENT_SIGNATURE = AGENT_CONTENT.split('\n')[0].slice(0, 60)
const LEGACY_SEPARATOR = '\n\n---\n\n'
const LEVEL_NOTE_PREFIX = '> **Conformance scope:**'

const HEADERS = {
  'claude-global': `---
name: accessibility-reviewer
description: >
  Use this agent to audit web accessibility (WCAG 2.2) directly from source code —
  no running server required. Covers semantic HTML, forms, tables, images, links, ARIA,
  keyboard navigation, animations, SVG icons, charts/data visualizations, progress
  indicators, Server Action form errors, Next.js SPA routing, Vue 3 / Nuxt patterns
  (v-model labels, Teleport modals, Transition reduced-motion, NuxtImg alt text,
  aria-live in SSR, useHead page titles), and common theme systems.
  Works with React/Next.js and Vue 3/Nuxt projects.

  Examples:
  - "audit accessibility on the dashboard page"
  - "check if this form is accessible"
  - "review this table component for WCAG"
  - "does this chart component have accessible alternatives?"
  - "audit this Nuxt page for WCAG 2.2"
  - "check if this Vue modal handles focus correctly"
tools: Read, Glob, Grep, Write, Edit
model: sonnet
color: green
---

`,
  'claude-project': null,
  cursor: `---
description: WCAG 2.2 AA accessibility reviewer — audit React/Next.js and Vue 3/Nuxt components from source code without a running server
globs:
alwaysApply: false
---

`,
  windsurf: `---
trigger: manual
description: WCAG 2.2 AA accessibility reviewer for React/Next.js and Vue 3/Nuxt projects
---

`,
  'zed-global': '',
  'zed-project': '',
  'continue-global': `---
name: WCAG 2.2 Accessibility Reviewer
description: Audit React/Next.js and Vue 3/Nuxt components for WCAG 2.2 compliance from source code
---

`,
  'continue-project': null,
  aider: '',
}
HEADERS['claude-project'] = HEADERS['claude-global']
HEADERS['continue-project'] = HEADERS['continue-global']

const PLATFORMS = [
  {
    id: 'claude-global',
    label: 'Claude Code — global (all projects)',
    getPath: () => path.join(os.homedir(), '.claude', 'agents', 'accessibility-reviewer.md'),
    usage: 'In Claude Code: use @accessibility-reviewer in any project',
  },
  {
    id: 'claude-project',
    label: 'Claude Code — project only (current directory)',
    getPath: () => path.join(process.cwd(), '.claude', 'agents', 'accessibility-reviewer.md'),
    usage: 'In Claude Code: use @accessibility-reviewer in this project',
  },
  {
    id: 'cursor',
    label: 'Cursor',
    getPath: () => path.join(process.cwd(), '.cursor', 'rules', 'accessibility.mdc'),
    usage: 'In Cursor: reference this rule in your prompt for accessibility reviews',
  },
  {
    id: 'copilot',
    label: 'GitHub Copilot',
    getPath: () => path.join(process.cwd(), '.github', 'copilot-instructions.md'),
    usage: 'GitHub Copilot will apply these instructions automatically in this repository',
  },
  {
    id: 'windsurf',
    label: 'Windsurf',
    getPath: () => path.join(process.cwd(), '.windsurf', 'rules', 'accessibility.md'),
    usage: 'In Windsurf: trigger the rule manually when reviewing accessibility',
  },
  {
    id: 'zed-global',
    label: 'Zed — global (all projects)',
    getPath: () => path.join(os.homedir(), '.config', 'zed', 'prompts', 'accessibility-reviewer.md'),
    usage: 'In Zed AI panel: type /prompt accessibility-reviewer to apply',
  },
  {
    id: 'zed-project',
    label: 'Zed — project only (current directory)',
    getPath: () => path.join(process.cwd(), '.zed', 'rules', 'accessibility.md'),
    usage: 'Zed will pick up rules from .zed/rules/ automatically in this project',
  },
  {
    id: 'continue-global',
    label: 'Continue.dev — global (all projects)',
    getPath: () => path.join(os.homedir(), '.continue', 'rules', 'accessibility-reviewer.md'),
    usage: 'Continue.dev will apply these rules automatically across all projects',
  },
  {
    id: 'continue-project',
    label: 'Continue.dev — project only (current directory)',
    getPath: () => path.join(process.cwd(), '.continue', 'rules', 'accessibility-reviewer.md'),
    usage: 'Continue.dev will apply these rules automatically in this project',
  },
  {
    id: 'aider',
    label: 'Aider',
    getPath: () => path.join(process.cwd(), '.aider', 'accessibility.md'),
    usage: 'Run aider with: --read .aider/accessibility.md  (or add it to .aider.conf.yml)',
  },
]

// Returns { start, end } of the agent's section in a Copilot instructions file, or null.
function findCopilotSection(text) {
  const start = text.indexOf(COPILOT_START)
  if (start !== -1) {
    const endIdx = text.indexOf(COPILOT_END, start)
    const end = endIdx === -1 ? text.length : endIdx + COPILOT_END.length
    return { start, end }
  }
  const sigIdx = text.indexOf(AGENT_SIGNATURE)
  if (sigIdx === -1) return null
  // Legacy install: the section starts at the optional level note, preceded by the
  // separator the old installer added, and runs to the end of the file.
  let start2 = sigIdx
  const noteIdx = text.lastIndexOf(LEVEL_NOTE_PREFIX, sigIdx)
  if (noteIdx !== -1 && text.slice(noteIdx, sigIdx).split('\n').filter(Boolean).length === 1) {
    start2 = noteIdx
  }
  if (text.slice(0, start2).endsWith(LEGACY_SEPARATOR)) start2 -= LEGACY_SEPARATOR.length
  return { start: start2, end: text.length }
}

// Removes the agent's section and returns what is left of the user's own text.
function stripCopilotSection(text) {
  const section = findCopilotSection(text)
  if (!section) return text
  const before = text.slice(0, section.start).trimEnd()
  const after = text.slice(section.end).trim()
  if (!before) return after ? after + '\n' : ''
  return before + (after ? '\n\n' + after : '') + '\n'
}

function backup(targetPath) {
  const backupPath = targetPath + '.bak'
  fs.copyFileSync(targetPath, backupPath)
  console.log('  Backed up existing file → ' + path.basename(backupPath))
}

function ensureDir(filePath) {
  const dir = path.dirname(filePath)
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true })
  }
}

function isInstalled(platform) {
  const targetPath = platform.getPath()
  if (!fs.existsSync(targetPath)) return false
  try {
    const text = fs.readFileSync(targetPath, 'utf8')
    if (platform.id === 'copilot') return findCopilotSection(text) !== null
    return text.includes('WCAG 2.2')
  } catch {
    return false
  }
}

function getLevelNote(level) {
  if (level === 'A')
    return '> **Conformance scope:** Review for WCAG 2.2 **Level A** success criteria only. Skip Level AA and AAA checks.\n\n'
  if (level === 'AAA')
    return '> **Conformance scope:** Review for WCAG 2.2 **Level A, AA, and AAA** success criteria (exhaustive review).\n\n'
  return ''
}

function install(platform, level, options = {}) {
  const targetPath = platform.getPath()
  const levelNote = getLevelNote(level)
  const body = levelNote + AGENT_CONTENT

  let content
  if (platform.id === 'copilot') {
    const section = COPILOT_START + '\n' + body.trimEnd() + '\n' + COPILOT_END + '\n'
    if (fs.existsSync(targetPath)) {
      const existing = fs.readFileSync(targetPath, 'utf8')
      if (findCopilotSection(existing) && !options.replace) {
        console.log('\n  Already installed in ' + targetPath)
        console.log('\n  Run `npx wcag-agent --upgrade` to update it.\n')
        return
      }
      const own = stripCopilotSection(existing).trimEnd()
      content = own ? own + '\n\n' + section : section
    } else {
      content = section
    }
  } else {
    content = HEADERS[platform.id] + body
  }

  ensureDir(targetPath)

  if (fs.existsSync(targetPath)) backup(targetPath)

  fs.writeFileSync(targetPath, content, 'utf8')

  console.log('\n  Installed → ' + targetPath)
  console.log('\n  Usage: ' + platform.usage + '\n')
}

function uninstallPlatform(platform) {
  const targetPath = platform.getPath()
  try {
    if (platform.id === 'copilot') {
      const existing = fs.readFileSync(targetPath, 'utf8')
      const rest = stripCopilotSection(existing)
      backup(targetPath)
      if (rest.trim().length === 0) {
        fs.unlinkSync(targetPath)
      } else {
        fs.writeFileSync(targetPath, rest, 'utf8')
      }
    } else {
      fs.unlinkSync(targetPath)
    }
    console.log('\n  Removed → ' + targetPath + '\n')
  } catch (err) {
    console.error('\n  Error removing ' + targetPath + ': ' + err.message + '\n')
  }
}

function parseSelections(input, max) {
  const trimmed = input.trim().toLowerCase()
  if (trimmed === 'all') return Array.from({ length: max }, (_, i) => i)
  return trimmed
    .split(/[\s,]+/)
    .map((s) => parseInt(s, 10) - 1)
    .filter((i) => !isNaN(i) && i >= 0 && i < max)
}

function upgrade(level) {
  console.log('\n  WCAG 2.2 Accessibility Reviewer Agent — Upgrade')
  console.log('  ─────────────────────────────────────────────────\n')

  const installed = PLATFORMS.filter(isInstalled)

  if (installed.length === 0) {
    console.log('  No installations found. Run `wcag-agent` to install first.\n')
    return
  }

  console.log('  Found ' + installed.length + ' installation(s). Updating...\n')
  installed.forEach((p) => install(p, level, { replace: true }))

  console.log('  ✓ ' + installed.length + ' installation(s) updated to the latest version.\n')
}

function uninstall() {
  console.log('\n  WCAG 2.2 Accessibility Reviewer Agent — Uninstall')
  console.log('  ───────────────────────────────────────────────────\n')

  const installed = PLATFORMS.filter(isInstalled)

  if (installed.length === 0) {
    console.log('  No installations found.\n')
    return
  }

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout })

  if (installed.length === 1) {
    const p = installed[0]
    rl.question('  Remove from ' + p.label + ' (' + p.getPath() + ')? [y/N]: ', (answer) => {
      rl.close()
      if (answer.trim().toLowerCase() === 'y') {
        uninstallPlatform(p)
      } else {
        console.log('\n  Cancelled.\n')
      }
    })
    return
  }

  console.log('  Found installations in:\n')
  installed.forEach((p, i) => console.log('  ' + (i + 1) + '. ' + p.label))
  console.log('  ' + (installed.length + 1) + '. All of the above')
  console.log()

  rl.question('  Remove which? [1-' + (installed.length + 1) + ']: ', (answer) => {
    rl.close()
    const idx = parseInt(answer, 10) - 1
    if (isNaN(idx) || idx < 0 || idx > installed.length) {
      console.log('\n  Invalid choice.\n')
      return
    }
    if (idx === installed.length) {
      installed.forEach(uninstallPlatform)
    } else {
      uninstallPlatform(installed[idx])
    }
  })
}

function main() {
  const args = process.argv.slice(2)

  const levelIdx = args.findIndex((a) => a === '--level')
  const rawLevel = levelIdx !== -1 ? (args[levelIdx + 1] || '').toUpperCase() : 'AA'
  if (!['A', 'AA', 'AAA'].includes(rawLevel)) {
    console.error('\n  Invalid level "' + args[levelIdx + 1] + '". Use --level A, --level AA, or --level AAA.\n')
    process.exit(1)
  }
  const level = rawLevel

  if (args.includes('--upgrade')) {
    upgrade(level)
    return
  }

  if (args.includes('--uninstall')) {
    uninstall()
    return
  }

  if (args.includes('--all')) {
    console.log('\n  WCAG 2.2 Accessibility Reviewer Agent — Install All')
    console.log('  ────────────────────────────────────────────────────\n')
    if (level !== 'AA') console.log('  Level: WCAG 2.2 ' + level + '\n')
    PLATFORMS.forEach((p) => install(p, level))
    return
  }

  console.log('\n  WCAG 2.2 Accessibility Reviewer Agent')
  console.log('  ─────────────────────────────────────────\n')
  if (level !== 'AA') console.log('  Level: WCAG 2.2 ' + level + '\n')
  console.log('  Select your AI coding assistant(s):\n')
  PLATFORMS.forEach((p, i) => {
    const mark = isInstalled(p) ? ' [installed]' : ''
    console.log('  ' + (i + 1) + '. ' + p.label + mark)
  })
  console.log()

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout })

  rl.question(
    '  Choice(s) [1-' + PLATFORMS.length + ', space/comma-separated, or "all"]: ',
    (answer) => {
      rl.close()
      const indices = parseSelections(answer, PLATFORMS.length)
      if (indices.length === 0) {
        console.log('\n  Invalid choice. Enter number(s) between 1 and ' + PLATFORMS.length + ', or "all".\n')
        process.exit(1)
      }
      indices.forEach((i) => install(PLATFORMS[i], level))
    }
  )
}

main()
