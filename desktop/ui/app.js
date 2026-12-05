const $ = id => document.getElementById(id)
const bridge = window.radio

let info = {}
let state = 'off' // off | starting | live | closing
let paused = false
let speaking = false
let position = 0
let duration = 0
let tickedAt = Date.now()
let activeSource = null

const clock = ms => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`

function el(tag, text, className) {
  const node = document.createElement(tag)
  if (text) node.textContent = text
  if (className) node.className = className
  return node
}

function log(text, level = 'dim', host) {
  const list = $('log')
  const follow = list.scrollHeight - list.scrollTop - list.clientHeight < 40
  const item = el('li', '', host ? 'spoken' : level)
  if (host) item.append(el('b', host))
  item.append(text)
  list.append(item)
  while (list.children.length > 200) list.firstChild.remove()
  if (follow) list.scrollTop = list.scrollHeight
}

function sign(title, artist, image) {
  $('title').textContent = title
  $('artist').textContent = artist
  $('art').hidden = !image
  if (image) $('art').src = image
}

function render() {
  const live = state === 'live'
  const on = state !== 'off'
  $('status').textContent = { off: 'Off air', starting: 'Warming up', live: paused ? 'Paused' : 'On air', closing: 'Signing off' }[state]
  $('status').classList.toggle('live', live && !paused)
  $('power').hidden = !on
  $('power').textContent = 'End show'
  $('power').disabled = state === 'closing'
  $('live').hidden = !on
  $('setup').hidden = on
  $('pause').textContent = paused ? 'Resume' : 'Pause'
  for (const b of document.querySelectorAll('[data-command]')) b.disabled = !live || speaking
  for (const b of document.querySelectorAll('.list button')) {
    b.disabled = !live || speaking
    b.classList.toggle('active', b.dataset.id === activeSource)
  }
  $('folder').disabled = on
  $('openSettings').disabled = !info.folder || state === 'starting' || state === 'closing'
}

function fillLists() {
  const grouped = info.groups?.length > 0
  $('musicTab').textContent = grouped ? 'Genre blocks' : 'Playlists'
  const button = (label, detail, command, id) => {
    const b = el('button')
    b.append(el('span', label), el('small', detail))
    b.dataset.id = `${command}:${id}`
    b.onclick = () => {
      bridge.command(command, id)
      if (command !== 'segment') { activeSource = b.dataset.id; render() }
    }
    return b
  }
  const sources = grouped ? info.groups : info.playlists ?? []
  $('music').replaceChildren(...sources.map(s => button(s.name || s.id, '', grouped ? 'group' : 'playlist', s.id)))
  $('segments').replaceChildren(...(info.segments ?? []).map(s =>
    button(s.id.replaceAll('_', ' '), s.host, 'segment', s.id)))
}

async function refresh() {
  info = await bridge.info()
  if (info.running) {
    $('showName').textContent = info.show?.name ?? 'AI Radio'
    fillLists()
    render()
    return
  }
  const problems = info.folder ? info.problems ?? [] : ['Choose the folder that holds your show.yaml and .env files.']
  $('showName').textContent = info.show?.name ?? 'AI Radio'
  sign(info.show?.name ?? 'AI Radio', info.show ? `Hosted by ${info.show.host}` : 'Set up your station')
  $('problems').replaceChildren(...problems.map(p => el('li', p)))
  $('connect').hidden = !(info.folder && info.needsAuth)
  $('start').disabled = problems.length > 0 || info.needsAuth !== false
  $('folder').textContent = info.folder ? 'Change station folder' : 'Choose station folder'
  $('edit').disabled = !info.folder
  fillLists()
  render()
}

function goOffAir() {
  state = 'off'
  paused = speaking = false
  position = duration = 0
  activeSource = null
  $('next').hidden = $('mic').hidden = true
  refresh()
}

bridge.onMessage(m => {
  switch (m.type) {
    case 'ready': state = 'live'; break
    case 'track':
      state = 'live'
      paused = false
      position = 0
      duration = m.track.duration_ms
      tickedAt = Date.now()
      sign(m.track.name, m.track.artists.join(', '), m.track.image)
      $('next').hidden = !m.next
      if (m.next) $('next').textContent = `Next: ${m.next.name} by ${m.next.artist}`
      break
    case 'progress': position = m.positionMs; duration = m.durationMs; tickedAt = Date.now(); break
    case 'pause': paused = true; break
    case 'resume': paused = false; tickedAt = Date.now(); break
    case 'queue':
      $('next').hidden = !m.next
      if (m.next) $('next').textContent = `Next: ${m.next.name} by ${m.next.artist}`
      break
    case 'group': activeSource = `group:${m.id}`; break
    case 'segment:start':
      speaking = true
      $('mic').hidden = false
      $('mic').textContent = `${m.host} is getting ready`
      break
    case 'segment:done':
      speaking = true
      $('mic').hidden = false
      $('mic').textContent = `${m.host} is on the mic`
      log(m.text, 'segment', m.host)
      break
    case 'segment:end': speaking = false; $('mic').hidden = true; break
    case 'log':
      if (m.text) log(m.text, m.level)
      // A segment that failed to generate never sends segment:end
      if (m.level === 'error') { speaking = false; $('mic').hidden = true }
      break
    case 'fatal': log(m.text, 'error'); break
    case 'closing': state = 'closing'; break
    case 'stopped': log('The show has ended.'); goOffAir(); return
  }
  render()
})

setInterval(() => {
  const now = Date.now()
  if (state === 'live' && !paused && !speaking) position = Math.min(duration, position + now - tickedAt)
  tickedAt = now
  $('progress').value = duration ? position / duration : 0
  $('elapsed').textContent = clock(position)
  $('length').textContent = clock(duration)
}, 500)

$('start').onclick = () => { state = 'starting'; render(); bridge.start() }
$('power').onclick = () => { state = 'closing'; render(); bridge.command('stop') }
$('connect').onclick = async () => {
  $('connect').disabled = true
  $('connect').textContent = 'Finish signing in in your browser'
  await bridge.connectSpotify()
  $('connect').disabled = false
  $('connect').textContent = 'Connect Spotify'
  refresh()
}
$('folder').onclick = async () => { await bridge.chooseFolder(); refresh() }
$('edit').onclick = () => bridge.editShow()
for (const b of document.querySelectorAll('[data-command]')) b.onclick = () => bridge.command(b.dataset.command)
for (const tab of document.querySelectorAll('[role="tab"]')) {
  tab.onclick = () => {
    for (const other of document.querySelectorAll('[role="tab"]')) {
      other.setAttribute('aria-selected', String(other === tab))
      $(other.dataset.tab).hidden = other !== tab
    }
  }
}
window.addEventListener('focus', () => { if (state === 'off') refresh() })
refresh()
