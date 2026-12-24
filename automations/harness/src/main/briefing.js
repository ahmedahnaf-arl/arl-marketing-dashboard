'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { nowIso } = require('./util')

function buildPrompt({ briefText, assetContext, extra }) {
  const parts = [
    extra,
    `You are working in a video content production project.`,
    assetContext ? `\n---\n${assetContext}` : '',
    briefText ? `\n---\n## Working brief\n${briefText}` : '',
    `\n## Your task\nFirst inspect this workspace and the sources above. Then:\n- Write BRIEF.md (concept, audience, hooks, format, cadence)\n- Write STORYBOARD.md (per-scene: visuals, text, duration, captions, audio)\n- Use the project's video pipeline instructions (e.g. openmoat / hyperframes) to produce the reel\n- Save outputs in this workspace; keep the final video in an easily found path\n- End with a 3-line summary of what you produced and any files created`,
  ].filter(Boolean)
  return parts.join('\n')
}

function writeAgentFiles(workspaceDir, assetContext, meta) {
  fs.mkdirSync(workspaceDir, { recursive: true })
  const content = [
    `# ${meta.name} — project context`,
    ``,
    `This workspace is managed by Marketing OS.`,
    meta.ideaText ? `Current idea: ${meta.ideaText}` : '',
    `Brand assets and instructions are injected into each session.`,
    ``,
    assetContext ? `## Brand assets\n${assetContext.split('\n').slice(0, 40).join('\n')}` : '',
  ]
    .filter((l) => l !== null)
    .join('\n')
  fs.writeFileSync(path.join(workspaceDir, 'CLAUDE.md'), content)
  fs.writeFileSync(path.join(workspaceDir, 'AGENTS.md'), content)
}

module.exports = { buildPrompt, writeAgentFiles }
