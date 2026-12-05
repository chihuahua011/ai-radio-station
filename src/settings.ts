/** Reads and writes show.yaml for the settings panel, keeping the comments in the file. */
import { readFileSync, writeFileSync, renameSync, copyFileSync, unlinkSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { parse, parseDocument, visit, isMap, isSeq, isScalar, Document } from 'yaml'
import { loadConfig } from './config.js'

type Plain = Record<string, unknown>

export function readSettings(path: string): Plain {
  const doc = parseDocument(readFileSync(path, 'utf-8'))
  if (doc.errors.length) throw new Error(`show.yaml has a syntax error: ${doc.errors[0].message}`)
  return doc.toJS() as Plain
}

/** Applies `value` onto an existing YAML node, touching only what changed. */
function merge(doc: Document, node: unknown, value: unknown): unknown {
  if (isMap(node) && value && typeof value === 'object' && !Array.isArray(value)) {
    const next = value as Plain
    for (const pair of [...node.items]) {
      const key = String(isScalar(pair.key) ? pair.key.value : pair.key)
      if (next[key] === undefined) node.delete(key)
    }
    for (const [key, child] of Object.entries(next)) {
      if (child === undefined) continue
      const existing = node.get(key, true)
      if (existing === undefined) node.set(key, doc.createNode(child))
      else node.set(key, merge(doc, existing, child))
    }
    return node
  }
  if (isSeq(node) && Array.isArray(value)) {
    // Match list entries by id so each one keeps its own comments
    const unused = [...node.items]
    node.items = value.map(item => {
      const at = unused.findIndex(old => {
        const id = (item as Plain | null)?.id
        return id !== undefined
          ? isMap(old) && old.get('id') === id
          : isDeepStrictEqual((old as { toJSON?: () => unknown }).toJSON?.(), item)
      })
      return at === -1 ? doc.createNode(item) : merge(doc, unused.splice(at, 1)[0], item)
    })
    return node
  }
  if (isScalar(node) && (value === null || typeof value !== 'object')) {
    if (node.value !== value) node.value = value
    return node
  }
  return doc.createNode(value)
}

/** The `>` and `|` text blocks in a file, with the exact source of each. */
function textBlocks(source: string) {
  const blocks: Array<{ value: string; start: number; end: number; indent: number }> = []
  visit(parseDocument(source), {
    Scalar(_key, node) {
      if ((node.type !== 'BLOCK_FOLDED' && node.type !== 'BLOCK_LITERAL') || !node.range) return
      const [start, end] = node.range
      const body = source.slice(source.indexOf('\n', start) + 1, end)
      blocks.push({ value: String(node.value), start, end, indent: body.search(/\S/) })
    },
  })
  return blocks
}

/**
 * The YAML library re-wraps text blocks and collapses the spacing before comments.
 * Put the original formatting back wherever the content did not change.
 */
function restoreFormatting(original: string, output: string): string {
  const before = textBlocks(original)
  let result = output
  for (const block of textBlocks(output).reverse()) {
    const old = before.find(b => b.value === block.value && b.indent === block.indent)
    if (old) result = result.slice(0, block.start) + original.slice(old.start, old.end) + result.slice(block.end)
  }

  const squash = (line: string) => line.replace(/\s+#/, ' #')
  const commented = new Map(original.split('\n').filter(l => /\S\s+#/.test(l)).map(l => [squash(l), l]))
  result = result.split('\n').map(line => commented.get(squash(line)) ?? line).join('\n')

  // Only keep the tidied text if it means exactly the same thing
  return isDeepStrictEqual(parse(result), parse(output)) ? result : output
}

function check(settings: Plain): void {
  const segments = (settings.segments ?? []) as Plain[]
  const ids = new Set<string>()
  for (const s of segments) {
    const id = String(s.id ?? '')
    if (ids.has(id)) throw new Error(`Two segments are named "${id}". Give each its own name.`)
    ids.add(id)
    if (s.interval !== undefined && !(Number.isInteger(s.interval) && (s.interval as number) >= 1)) {
      throw new Error(`"${id}": "every N songs" must be a whole number, 1 or more.`)
    }
    if (s.trigger === 'interval_minutes' && !((s.interval_minutes as number) >= 1)) {
      throw new Error(`"${id}": set how many minutes between plays (1 or more).`)
    }
  }
}

/** Validates and saves. The previous file is kept as show.yaml.bak. */
export function saveSettings(path: string, settings: Plain): void {
  check(settings)
  const original = readFileSync(path, 'utf-8')
  const doc = parseDocument(original)
  doc.contents = merge(doc, doc.contents, settings) as typeof doc.contents
  const temp = `${path}.tmp`
  writeFileSync(temp, restoreFormatting(original, doc.toString({ lineWidth: 100 })))
  try {
    loadConfig(temp) // the same validation the station applies at startup
  } catch (err) {
    unlinkSync(temp)
    throw err
  }
  copyFileSync(path, `${path}.bak`)
  renameSync(temp, path)
}
