// The settings panel edits a copy of show.yaml; nothing changes until "Save changes".
// Uses $, el, bridge and refresh from app.js.
let draft = null
let saved = ''

const TRIGGERS = [
  ['show_start', 'When the show starts'],
  ['before_song', 'Before songs'],
  ['after_song', 'After songs'],
  ['interval_minutes', 'On a timer'],
  ['group_transition', 'Between genre blocks'],
  ['show_end', 'When the show ends'],
]
const PROVIDERS = [['anthropic', 'Anthropic'], ['openai', 'OpenAI'], ['google', 'Google'], ['deepseek', 'DeepSeek']]

/** One labelled input bound to target[key]. Clearing an optional field removes it from the file. */
function field(label, target, key, { type = 'text', options, hint, optional, after } = {}) {
  const wrap = el('label', '', type === 'checkbox' ? 'field check' : 'field')
  const input = el(options ? 'select' : type === 'area' ? 'textarea' : 'input')
  if (options) {
    for (const [value, text] of options) {
      const option = el('option', text)
      option.value = value
      input.append(option)
    }
  } else if (type !== 'area') input.type = type
  if (type === 'area') input.rows = 4
  if (hint) input.placeholder = hint
  if (type === 'checkbox') input.checked = Boolean(target[key])
  else input.value = target[key] ?? (options ? options[0][0] : '')
  input.addEventListener(options || type === 'checkbox' ? 'change' : 'input', () => {
    if (type === 'checkbox') target[key] = input.checked || undefined
    else if (input.value === '' && optional) delete target[key]
    else target[key] = type === 'number' && input.value !== '' ? Number(input.value) : input.value
    after?.()
  })
  wrap.append(el('span', label), input)
  return wrap
}

function section(title, open, ...children) {
  const box = el('details')
  box.open = open
  box.append(el('summary', title), ...children)
  return box
}

function button(text, onClick, className) {
  const b = el('button', text, className)
  b.type = 'button'
  b.onclick = onClick
  return b
}

/** Weather and news switches. Any other tools in the file are left as they are. */
function toolFields(segment) {
  const nameOf = tool => typeof tool === 'string' ? tool : tool.name
  const find = name => (segment.tools ?? []).find(t => nameOf(t) === name)
  return ['weather', 'news'].flatMap(name => {
    const current = find(name)
    const toggle = { on: Boolean(current) }
    const flip = () => {
      const rest = (segment.tools ?? []).filter(t => nameOf(t) !== name)
      segment.tools = toggle.on ? [...rest, name] : rest
      if (!segment.tools.length) delete segment.tools
      draw()
    }
    const nodes = [field(name === 'weather' ? 'Include the weather' : 'Include news headlines', toggle, 'on', { type: 'checkbox', after: flip })]
    if (current) {
      const options = typeof current === 'string' ? { name } : current
      // Only switch to the long form once an option is actually filled in
      const keep = () => {
        segment.tools = segment.tools.map(t => nameOf(t) !== name ? t : Object.keys(options).length > 1 ? options : name)
      }
      if (name === 'weather') nodes.push(field('Weather location', options, 'location', { optional: true, hint: 'Same as the station', after: keep }))
      else {
        nodes.push(field('News feed address (RSS)', options, 'url', { optional: true, hint: 'Same as the station', after: keep }))
        nodes.push(field('Number of headlines', options, 'count', { type: 'number', optional: true, hint: '5', after: keep }))
      }
    }
    return nodes
  })
}

function segmentCard(segment, index) {
  const title = () => segment.id ? segment.id.replaceAll('_', ' ') : 'New segment'
  const card = section(title(), openSegments.has(segment))
  card.className = 'card'
  card.addEventListener('toggle', () => { openSegments[card.open ? 'add' : 'delete'](segment) })
  card.append(
    field('Name', segment, 'id', { after: () => { card.firstChild.textContent = title() } }),
    field('Plays', segment, 'trigger', { options: TRIGGERS, after: draw }),
  )
  if (segment.trigger === 'before_song' || segment.trigger === 'after_song') {
    card.append(field('Every how many songs', segment, 'interval', { type: 'number', optional: true, hint: '1' }))
  }
  if (segment.trigger === 'interval_minutes') {
    card.append(field('Every how many minutes', segment, 'interval_minutes', { type: 'number', optional: true }))
  }
  card.append(
    field('Instructions for the host', segment, 'prompt', { type: 'area' }),
    field('Different host name', segment, 'host', { optional: true, hint: draft.show.host }),
    field('Different voice ID', segment, 'voice_id', { optional: true, hint: 'Same as the station' }),
    ...toolFields(segment),
    button('Remove segment', () => { draft.segments.splice(index, 1); draw() }, 'remove'),
  )
  return card
}

function playlistRows(list) {
  const rows = list.map((playlist, index) => {
    const row = el('div', '', 'card')
    const link = field('Playlist link or ID', playlist, 'id', {
      after: () => {
        // Accept a pasted Spotify link or URI and keep only the ID
        const match = playlist.id.match(/playlist[/:]([A-Za-z0-9]+)/)
        if (match) link.querySelector('input').value = playlist.id = match[1]
      },
    })
    row.append(field('Name', playlist, 'name'), link,
      button('Remove playlist', () => { list.splice(index, 1); draw() }, 'remove'))
    return row
  })
  return [...rows, button('Add playlist', () => { list.push({ id: '', name: '' }); draw() })]
}

const openSegments = new Set()
const openSections = new Set(['Station'])

function draw() {
  const scroll = $('fields').scrollTop
  const { show, ai, elevenlabs, spotify } = draft
  draft.segments ??= []
  const group = (title, ...children) => {
    const box = section(title, openSections.has(title), ...children)
    box.addEventListener('toggle', () => openSections[box.open ? 'add' : 'delete'](title))
    return box
  }
  const music = spotify.groups?.length
    ? [
        el('p', 'This station uses genre blocks. Edit their playlists in show.yaml.', 'note'),
        field('Songs per block', spotify, 'transition_after_songs', { type: 'number', optional: true }),
        field('Minutes per block', spotify, 'transition_after_minutes', { type: 'number', optional: true }),
      ]
    : playlistRows(spotify.playlists ??= [])

  $('fields').replaceChildren(
    group('Station',
      field('Station name', show, 'name'),
      field('Host name', show, 'host'),
      field('Tone', show, 'tone'),
      field('Style', show, 'style'),
      field('Weather location', show, 'location', { optional: true }),
      field('News feed address (RSS)', show, 'news_feed', { optional: true }),
      field('During timed breaks', show, 'segment_audio', { options: [['pause', 'Pause the music'], ['duck', 'Lower the music (needs librespot)']] }),
      field('Lowered volume (0 to 100)', show, 'duck_volume', { type: 'number', optional: true, hint: '15' }),
      field('Resume if paused from Spotify', show, 'ignore_external_pause', { type: 'checkbox' }),
      field('Custom host instructions', show, 'system_prompt', { type: 'area', optional: true, hint: 'Leave empty to build them from the fields above' }),
      field('Own playback device name (needs librespot)', show, 'connect_device_name', { optional: true })),
    group('Voice and AI',
      field('AI provider', ai, 'provider', { options: PROVIDERS }),
      field('AI model', ai, 'model'),
      field('ElevenLabs voice ID', elevenlabs, 'voice_id'),
      field('ElevenLabs model', elevenlabs, 'model_id')),
    group('Music', ...music),
    group('Segments', ...draft.segments.map(segmentCard),
      button('Add segment', () => {
        const segment = { id: '', trigger: 'interval_minutes', interval_minutes: 30, prompt: '' }
        draft.segments.push(segment)
        openSegments.add(segment)
        draw()
      })),
  )
  $('fields').scrollTop = scroll
}

function showError(text) {
  $('saveError').textContent = text
  $('saveError').hidden = !text
}

$('openSettings').onclick = async () => {
  const reply = await bridge.getConfig()
  openSegments.clear()
  $('settings').hidden = false
  $('save').textContent = 'Save changes'
  showError('')
  if (reply.type !== 'config') {
    draft = null
    $('fields').replaceChildren()
    $('save').disabled = true
    showError(reply.text)
    return
  }
  draft = reply.config
  for (const key of ['show', 'ai', 'elevenlabs', 'spotify']) draft[key] ??= {}
  draw()
  saved = JSON.stringify(draft)
  $('save').disabled = false
}

$('closeSettings').onclick = () => {
  if (draft && JSON.stringify(draft) !== saved && !confirm('Close without saving your changes?')) return
  $('settings').hidden = true
}

$('settings').addEventListener('input', () => { $('save').textContent = 'Save changes' })

$('settings').onsubmit = async event => {
  event.preventDefault()
  $('save').disabled = true
  const reply = await bridge.saveConfig(draft)
  $('save').disabled = false
  if (reply.type !== 'saved') return showError(`Not saved. ${reply.text}`)
  saved = JSON.stringify(draft)
  $('save').textContent = 'Saved'
  showError(reply.problems.length ? `Saved, but: ${reply.problems.join(' ')}` : '')
  refresh()
}
