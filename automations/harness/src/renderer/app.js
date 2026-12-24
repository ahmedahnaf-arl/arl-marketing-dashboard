(() => {
  const H = window.harness
  const $ = (sel) => document.querySelector(sel)
  const main = $('#main')
  const termHost = $('#terminal-host')

  const state = { projects: [], tools: {}, appInfo: null, activeProject: null, term: null, termSession: null, apSession: null, apProject: null, tzOffset: null }

  function esc(s) {
    return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  }
  function toast(msg) {
    const t = $('#toast')
    t.textContent = msg
    t.classList.add('show')
    clearTimeout(t._to)
    t._to = setTimeout(() => t.classList.remove('show'), 3200)
  }
  function ago(ts) {
    if (!ts) return '—'
    const d = (Date.now() - new Date(ts).getTime()) / 1000
    if (d < 60) return 'now'
    if (d < 3600) return `${Math.floor(d / 60)}m`
    if (d < 86400) return `${Math.floor(d / 3600)}h`
    return `${Math.floor(d / 86400)}d`
  }
  function fmtFull(iso) {
    if (!iso) return ''
    const t = new Date(iso).getTime()
    return isNaN(t) ? '' : msToWall(t)
  }
  function localInputValue(dt) {
    const d = dt instanceof Date ? dt : new Date(dt)
    if (isNaN(d.getTime())) return ''
    const p = (n) => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`
  }
  function onceInputValue(d) {
    const v = d && d.onceAt
    if (v && !isNaN(new Date(v).getTime())) return v
    return ''
  }

  async function invoke(ch, args) {
    const r = await H.invoke(ch, args)
    if (r && r.error && !r.ok) {
      toast(`Error: ${r.error}`)
      throw new Error(r.error)
    }
    return r
  }

  function setView(name) {
    document.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.view === name))
    state.activeProject = null
    render(name)
  }

  async function refreshProjects() {
    state.projects = await invoke('projects:list')
    return state.projects
  }

  async function render(viewName) {
    if (viewName === 'dashboard') return renderDashboard()
    if (viewName === 'projects') return renderProjects()
    if (viewName === 'report') return renderSessions()
    if (viewName === 'ideas') return renderIdeas()
    if (viewName === 'memes') return renderMemes()
    if (viewName === 'videos') return renderVideos()
    if (viewName === 'statics') return renderStatics()
    if (viewName === 'memestatic') return renderMemestatic()
    if (viewName === 'create') return renderCreate()
    if (viewName === 'repo') return renderRepo()
    if (viewName === 'registry') return renderRegistry()
    if (viewName === 'performance') return renderPerformance()
    if (viewName === 'feedback') return renderFeedback()
    if (viewName === 'fb') return renderFb()
    if (viewName === 'assets') return renderAssets()
    if (viewName === 'activity') return renderActivity()
    if (viewName === 'settings') return renderSettings()
    if (viewName === 'weekly') return renderWeekly()
  }

  async function dashboardUpcomingHtml() {
    let accounts = []
    try { accounts = await invoke('fb:list') } catch { accounts = [] }
    const pageName = (id) => { const a = accounts.find((x) => Number(x.id) === Number(id)); return a ? (a.page_name || a.page_id) : '—' }
    const rows = []
    for (const [key, bot] of [['video_sched_queue', 'Video'], ['static_sched_queue', 'Static']]) {
      let q = []
      try { q = JSON.parse((await invoke('settings:get', { key })) || '[]'); if (!Array.isArray(q)) q = [] } catch {}
      for (const e of q) {
        if (!e || !e.atMs) continue
        rows.push({ ts: e.atMs, page: pageName(e.accountId), type: bot, ctype: ctypeLabel(e.ctypeId) || '', gen: e.atMs, post: e.postAt || '', status: 'will-generate' })
      }
    }
    for (const [key, bot] of [['video_sched_pending', 'Video'], ['static_sched_pending', 'Static']]) {
      let p = []
      try { p = JSON.parse((await invoke('settings:get', { key })) || '[]'); if (!Array.isArray(p)) p = p ? [p] : [] } catch { p = [] }
      for (const e of p) {
        if (!e || !e.postAt) continue
        rows.push({ ts: new Date(e.postAt).getTime(), page: pageName(e.accountId), type: bot, ctype: '', gen: 0, post: new Date(e.postAt).getTime(), status: 'generated' })
      }
    }
    rows.sort((a, b) => a.ts - b.ts)
    const future = rows.filter((r) => r.ts > Date.now()).slice(0, 20)
    if (!future.length) return '<div class="muted">Nothing scheduled.</div>'
    return future.map((r) => {
      const statusHtml = r.status === 'will-generate'
        ? `<span class="tag gray">will generate ${esc(msToWall(r.gen))}</span> <span class="tag green">post ${esc(r.post)}</span>`
        : `<span class="tag green">generated</span> <span class="tag">will post ${esc(msToWall(r.post))}</span>`
      return `<div class="sched-up-row">
        <span class="sched-up-main"><b>${esc(r.page)}</b> · ${esc(r.type)}${r.ctype ? ' · ' + esc(r.ctype) : ''}</span>
        <span class="sched-up-post">${statusHtml}</span>
      </div>`
    }).join('')
  }

  async function renderDashboard() {
    const ideas = await invoke('ideas:list')
    const activities = await invoke('activities:list', { limit: 25 })
    const counts = { projects: state.projects.length, ideas: ideas.length }
    main.innerHTML = `
      <h1 class="page-title">Dashboard</h1>
      <div class="page-sub">Custom harness for AI video pipelines — scrape → brief → agent run → gallery.</div>
      <div class="grid cols-4 mt">
        ${statCard('Projects', counts.projects)}
        ${statCard('Idea pool', counts.ideas)}
        ${statCard('Tools', Object.values(state.tools).filter(Boolean).length + ' / 3')}
        ${statCard('Sessions', (await invoke('term:list')).length + ' live')}
      </div>
      <div class="grid cols-2 mt">
        <div class="card">
          <h3>Quick start</h3>
          <div class="muted" style="line-height:1.9">
            1. Scrape or import an idea <span class="tag">Idea Pool</span><br/>
            2. Send it to a project (does this create the brief + storyboard source)<br/>
            3. Open <b>Terminal</b> to drive Claude Code / Codex / OpenCode <br/>
            4. Or press <b>Autopilot</b> for a one-click agent run<br/>
            5. Watch outputs appear in <b>Outputs</b> — they are tracked automatically<br/>
          </div>
        </div>
        <div class="card">
          <h3>Recent activity</h3>
          <div class="log-view" style="max-height:220px">${renderActivityLines(activities)}</div>
        </div>
      </div>
      <div class="card mt">
        <h3>📅 Upcoming schedule</h3>
        <div id="dash-upcoming" class="mt">${await dashboardUpcomingHtml()}</div>
      </div>
    `
    document.querySelectorAll('[data-goto]').forEach((b) => b.addEventListener('click', () => setView(b.dataset.goto)))
  }

  function statCard(label, value) {
    return `<div class="card"><div class="big">${value}</div><div class="lbl">${label}</div></div>`
  }

  function renderActivityLines(rows) {
    if (!rows.length) return '<span class="t">No activity yet.</span>'
    return rows
      .map((a) => `<div><span class="t">[${ago(a.ts)}]</span> <span class="${a.kind}">${esc(a.message)}</span></div>`)
      .join('')
  }

  async function renderProjects() {
    await refreshProjects()
    main.innerHTML = `
      <h1 class="page-title">Projects</h1>
      <div class="page-sub">One workspace per channel/brand — each has its own folder, briefs, sessions and outputs.</div>
      <div class="card">
        <div class="row">
          <select id="new-tool">
            <option value="claude">Claude Code</option>
            <option value="opencode">OpenCode</option>
            <option value="codex">Codex</option>
          </select>
          <input class="grow" id="new-name" type="text" placeholder="New project name (e.g. Learn English with BOSS)" />
          <button class="btn primary" id="new-create">Create project</button>
        </div>
      </div>
      <div class="card mt">
        <table class="crud">
          <thead><tr><th>Project</th><th>Tool</th><th>Briefs</th><th>Outputs</th><th>Actions</th></tr></thead>
          <tbody>${state.projects.map(projectRow).join('') || '<tr><td colspan="5"><div class="empty">No projects yet.</div></td></tr>'}</tbody>
        </table>
      </div>
    `
    $('#new-create').addEventListener('click', async () => {
      const name = $('#new-name').value.trim()
      if (!name) return toast('Enter a project name')
      await invoke('projects:create', { name, tool: $('#new-tool').value })
      toast(`Project "${name}" created`)
      await refreshProjects()
      setView('projects')
    })
    $('#new-name').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#new-create').click() })
    bindProjectActions(main)
  }

  function projectRow(p) {
    return `<tr>
      <td><span class="title">${esc(p.name)}</span></td>
      <td><span class="tag">${esc(p.tool)}</span></td>
      <td>${p.brief_count}</td>
      <td>${p.output_count}</td>
      <td>
        <button class="btn small act" data-act="term" data-id="${p.id}">Terminal</button>
        <button class="btn small act" data-act="ap" data-id="${p.id}">Autopilot</button>
        <button class="btn small act" data-act="fb" data-id="${p.id}">Facebook</button>
        <button class="btn small act" data-act="outputs" data-id="${p.id}">Outputs</button>
        <button class="btn small act" data-act="brief" data-id="${p.id}">New brief</button>
        <button class="btn small act" data-act="open" data-id="${p.id}">Folder</button>
        <button class="btn small danger act" data-act="del" data-id="${p.id}">Delete</button>
      </td>
    </tr>`
  }

  async function bindProjectActions(root) {
    root.querySelectorAll('button.act').forEach((b) =>
      b.addEventListener('click', async () => {
        const id = Number(b.dataset.id)
        const project = state.projects.find((p) => p.id === id)
        const act = b.dataset.act
        if (act === 'term') openTerminal(project)
        if (act === 'ap') openSessionsFor(project)
        if (act === 'fb') openFbFor(project)
        if (act === 'outputs') { state.activeProject = project; renderOutputs() }
        if (act === 'brief') { state.activeProject = project; setView('ideas'); toast('Pick an idea → "To brief in project"') }
        if (act === 'open') await invoke('projects:open', { id })
        if (act === 'del') {
          if (!confirm(`Delete "${project.name}" listing? (files stay on disk)`)) return
          await invoke('projects:delete', { id })
          await refreshProjects()
          setView('projects')
        }
      }),
    )
  }

  let fbProject = null
  function openFbFor(project) {
    fbProject = project
    $('#fb-overlay').classList.remove('hidden')
    renderFbOverlay()
  }

  function closeFbOverlay() {
    $('#fb-overlay').classList.add('hidden')
    fbProject = null
  }

  let fbpEditing = null
  async function renderFbOverlay() {
    if (!fbProject) return
    const body = $('#fb-body')
    if (!body) return
    $('#fb-title').textContent = 'Facebook credentials — ' + fbProject.name
    const accounts = await invoke('fb:forProject', { projectId: fbProject.id })
    const editAcc = fbpEditing ? accounts.find((a) => a.id === fbpEditing.id) : null
    body.innerHTML = `
      <div class="muted" style="font-size:11.5px;line-height:1.7">Page credentials for <b>${esc(fbProject.name)}</b>. The token is AES-256 encrypted on disk and never shown again. Save, then hit <b>Verify</b> to confirm the token resolves to the exact Page ID.</div>
      ${editAcc ? `<div class="muted" style="font-size:11.5px;margin-top:4px">Editing the token? Paste a new one to re-encrypt — or leave it blank to keep the existing token (name / page id / API v still update).</div>` : ''}
      <div class="row mt">
        <input id="fbp-pagename" type="text" placeholder="Page name (optional)" style="width:210px" value="${esc(editAcc ? editAcc.page_name || '' : '')}" />
        <input id="fbp-pageid" type="text" placeholder="Page ID" style="width:170px" value="${esc(editAcc ? editAcc.page_id || '' : '')}" />
        <input id="fbp-version" type="text" placeholder="API v" value="${esc(editAcc ? editAcc.api_version || 'v21.0' : 'v21.0')}" style="width:70px" />
      </div>
      <div class="row">
        <input id="fbp-token" class="grow" type="password" placeholder="Page Access Token" />
        <button class="btn primary" id="fbp-save">${editAcc ? 'Update' : 'Save'}</button>
        ${editAcc ? '<button class="btn" id="fbp-cancel">Cancel</button>' : ''}
      </div>
      <div class="hr" style="margin:6px 0"></div>
      <div class="muted" style="font-size:11.5px">Saved credentials for this project</div>
      <table class="crud">
        <thead><tr><th>Page</th><th>Page ID</th><th>API</th><th>Status</th><th>Actions</th></tr></thead>
        <tbody>${(accounts.length ? accounts.map(fbProjectRow) : '' ) || '<tr><td colspan="5"><div class="empty">No credentials set for this project yet.</div></td></tr>'}</tbody>
      </table>
    `
    $('#fbp-save').addEventListener('click', async () => {
      const token = $('#fbp-token').value.trim()
      const pageId = $('#fbp-pageid').value.trim()
      if (!pageId) return toast('Page ID is required')
      if (!token && !editAcc) return toast('Page ID and token are required')
      try {
        await invoke('fb:save', {
          id: editAcc ? editAcc.id : undefined,
          projectId: fbProject.id,
          pageName: $('#fbp-pagename').value.trim(),
          pageId,
          token: token || undefined,
          apiVersion: $('#fbp-version').value.trim() || 'v21.0',
        })
        $('#fbp-token').value = ''
        fbpEditing = null
        toast(editAcc ? 'Account updated ✓ — click Verify now' : 'Saved encrypted ✓ — click Verify now')
        renderFbOverlay()
      } catch (e) {
        toast('Save failed: ' + e.message)
      }
    })
    const cancel = $('#fbp-cancel')
    if (cancel) cancel.addEventListener('click', () => { fbpEditing = null; renderFbOverlay() })
    bindFbProjectActions(body)
  }

  function fbProjectRow(a) {
    const st = a.status === 'verified' ? '<span class="tag green">verified</span>'
      : a.status === 'error' ? '<span class="tag red">error</span>'
        : a.status === 'mismatch' ? '<span class="tag red">mismatch</span>'
          : '<span class="tag gray">unverified</span>'
    return `<tr>
      <td><b>${esc(a.page_name || '(unnamed)')}</b>${a.verified_name ? `<br/><span class="muted">verified as: ${esc(a.verified_name)}</span>` : ''}</td>
      <td class="muted">${esc(a.page_id)}</td>
      <td>${esc(a.api_version)}</td>
      <td>${st}</td>
      <td>
        <button class="btn small fbp" data-fbp="edit" data-id="${a.id}">Edit</button>
        <button class="btn small fbp" data-fbp="verify" data-id="${a.id}">Verify</button>
        <button class="btn small danger fbp" data-fbp="del" data-id="${a.id}">Delete</button>
      </td>
    </tr>`
  }

  function bindFbProjectActions(root) {
    root.querySelectorAll('button.fbp').forEach((b) =>
      b.addEventListener('click', async () => {
        const id = Number(b.dataset.id)
        if (b.dataset.fbp === 'verify') {
          b.disabled = true
          b.textContent = '…'
          const r = await invoke('fb:verify', { id })
          b.disabled = false
          b.textContent = 'Verify'
          toast(r.ok ? `✓ Verified — ${r.name}` : '✗ ' + (r.error || 'verify failed'))
          renderFbOverlay()
        } else if (b.dataset.fbp === 'edit') {
          const list = await invoke('fb:forProject', { projectId: fbProject.id })
          const a = list.find((x) => x.id === id)
          if (a) { fbpEditing = { id: a.id }; renderFbOverlay() }
        } else {
          if (!confirm('Delete this stored credential?')) return
          await invoke('fb:delete', { id })
          if (fbpEditing && fbpEditing.id === id) fbpEditing = null
          renderFbOverlay()
        }
      }),
    )
  }

  async function renderOutputs() {
    const project = state.activeProject
    const outputs = await invoke('outputs:list', { projectId: project.id })
    main.innerHTML = `
      <h1 class="page-title">Outputs — ${esc(project.name)}</h1>
      <div class="page-sub">Every file the agents produce is tracked here (videos, images, docs, audio).</div>
      <div class="row">
        <a class="back" data-back="projects">← Back to projects</a>
        <button class="btn" id="out-rescan">Rescan</button>
        <button class="btn" id="out-open">Open project folder</button>
      </div>
      <div class="thumb-grid mt">
        ${outputs.map(outputCard).join('') || '<div class="empty">No outputs yet — run a session to produce files.</div>'}
      </div>
    `
    $('#out-rescan').addEventListener('click', async () => { await invoke('outputs:rescan', { projectId: project.id }); renderOutputs() })
    $('#out-open').addEventListener('click', () => invoke('projects:open', { id: project.id }))
    document.querySelectorAll('[data-reveal]').forEach((b) => b.addEventListener('click', () => invoke('output:reveal', { path: b.dataset.reveal })))
  }

  function outputCard(o) {
    const pv = o.kind === 'video'
      ? `<video src="file://${encodeURI(o.abs_path)}" controls preload="metadata"></video>`
      : o.kind === 'image'
        ? `<img src="file://${encodeURI(o.abs_path)}" />`
        : `<span class="muted">${o.kind}</span>`
    return `<div class="output-card">
      <div class="pv">${pv}</div>
      <div class="meta"><b title="${esc(o.abs_path)}">${esc(o.rel_path)}</b><span>${o.kind} · ${ago(new Date(o.mtime).toISOString())}<br/><button class="btn small mt" onclick="void 0" data-reveal="${esc(o.abs_path)}">Reveal</button></span></div>
    </div>`
  }

  let fbEditing = null
  async function renderFb() {
    await refreshProjects()
    const accounts = await invoke('fb:list')
    const editAcc = fbEditing ? accounts.find((a) => a.id === fbEditing.id) : null
    main.innerHTML = `
      <h1 class="page-title">Publish — Facebook Accounts</h1>
      <div class="page-sub">Page credentials for post automation. Tokens are AES-256 encrypted on disk; the UI and logs never show them.</div>
      <div class="card">
        <h3>${editAcc ? `Edit account — ${esc(editAcc.page_name || editAcc.page_id)}` : 'Add account'}</h3>
        ${editAcc ? `<div class="muted" style="font-size:11.5px;margin-top:4px">Leave the token blank to keep the existing encrypted token (page name / page id / API v update anyway). Paste a new token to re-encrypt it.</div>` : ''}
        <div class="row mt">
          <select id="fb-proj">
            <option value="">— project (optional) —</option>
            ${state.projects.map((p) => `<option value="${p.id}" ${editAcc && editAcc.project_id === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}
          </select>
          <input id="fb-pagename" type="text" placeholder="Page name (e.g. Hello Bangladesh)" style="width:220px" value="${esc(editAcc ? editAcc.page_name || '' : '')}" />
          <input id="fb-pageid" type="text" placeholder="Page ID" style="width:170px" value="${esc(editAcc ? editAcc.page_id || '' : '')}" />
          <input id="fb-version" type="text" placeholder="API v" value="${esc(editAcc ? editAcc.api_version || 'v21.0' : 'v21.0')}" style="width:70px" />
        </div>
        <div class="row mt">
          <input id="fb-token" class="grow" type="password" placeholder="Page Access Token (stays encrypted, never shown again)" />
          <button class="btn primary" id="fb-save">${editAcc ? 'Update' : 'Save'}</button>
          ${editAcc ? '<button class="btn" id="fb-cancel">Cancel</button>' : ''}
        </div>
        <div class="muted mt" style="font-size:11.5px">Test the token with <b>Verify</b> after saving — checks the Graph API resolves to the exact Page ID you stored.</div>
      </div>
      <div class="card mt">
        <div class="row" style="align-items:center">
          <h3 style="margin:0">Accounts</h3>
          <span class="row grow"></span>
          <span class="muted" id="fb-verify-summary" style="font-size:11px"></span>
          <button class="btn primary" id="fb-verify-all">✓ Verify all</button>
        </div>
        <table class="crud mt">
          <thead><tr><th>Project</th><th>Page</th><th>Page ID</th><th>API</th><th>Status</th><th>Actions</th></tr></thead>
          <tbody>${accounts.map(fbRow).join('') || '<tr><td colspan="6"><div class="empty">No accounts yet.</div></td></tr>'}</tbody>
        </table>
      </div>
    `
    $('#fb-save').addEventListener('click', async () => {
      const token = $('#fb-token').value.trim()
      const pageId = $('#fb-pageid').value.trim()
      if (!pageId) return toast('Page ID is required')
      if (!token && !editAcc) return toast('Page ID and token are required')
      try {
        await invoke('fb:save', {
          id: editAcc ? editAcc.id : undefined,
          projectId: $('#fb-proj').value ? Number($('#fb-proj').value) : null,
          pageName: $('#fb-pagename').value.trim(),
          pageId,
          token: token || undefined,
          apiVersion: $('#fb-version').value.trim() || 'v21.0',
        })
        $('#fb-token').value = ''
        fbEditing = null
        toast(editAcc ? 'Account updated ✓ — verify it' : 'Saved encrypted ✓ — verify it now')
        renderFb()
      } catch (e) {
        toast('Save failed: ' + e.message)
      }
    })
    const cancel = $('#fb-cancel')
    if (cancel) cancel.addEventListener('click', () => { fbEditing = null; renderFb() })
    const verifyAll = document.getElementById('fb-verify-all')
    if (verifyAll) verifyAll.addEventListener('click', async () => {
      if (!accounts.length) return toast('No accounts to verify')
      verifyAll.disabled = true
      const summary = document.getElementById('fb-verify-summary')
      let ok = 0; let fail = 0
      for (let i = 0; i < accounts.length; i++) {
        verifyAll.textContent = `Verifying ${i + 1}/${accounts.length}…`
        try {
          const r = await invoke('fb:verify', { id: accounts[i].id })
          if (r && r.ok) ok++; else fail++
        } catch { fail++ }
      }
      verifyAll.disabled = false
      verifyAll.textContent = '✓ Verify all'
      if (summary) summary.textContent = `verified: ${ok} ok · ${fail} failed`
      toast(`All credentials checked — ${ok} ok, ${fail} failed`)
      renderFb()
    })
    document.querySelectorAll('button.fwx').forEach((b) =>
      b.addEventListener('click', async () => {
        const id = Number(b.dataset.id)
        if (b.dataset.fwx === 'verify') {
          b.disabled = true
          b.textContent = '…'
          const r = await invoke('fb:verify', { id })
          b.disabled = false
          b.textContent = 'Verify'
          toast(r.ok ? `✓ Verified — ${r.name}` : '✗ ' + (r.error || 'verify failed'))
          renderFb()
        } else if (b.dataset.fwx === 'edit') {
          const acc = accounts.find((a) => a.id === id)
          if (acc) { fbEditing = { id: acc.id }; renderFb() }
        } else if (b.dataset.fwx === 'del') {
          if (!confirm('Delete this stored credential?')) return
          await invoke('fb:delete', { id })
          if (fbEditing && fbEditing.id === id) fbEditing = null
          renderFb()
        }
      }),
    )
  }

  function fbRow(a) {
    const st = a.status === 'verified' ? '<span class="tag green">verified</span>'
      : a.status === 'error' ? '<span class="tag red">error</span>'
        : '<span class="tag gray">unverified</span>'
    return `<tr>
      <td>${esc(a.project_name || '—')}</td>
      <td><b>${esc(a.page_name || '(unnamed)')}</b>${a.verified_name ? `<br/><span class="muted">verified as: ${esc(a.verified_name)}</span>` : ''}</td>
      <td class="muted">${esc(a.page_id)}</td>
      <td>${esc(a.api_version)}</td>
      <td>${st}${a.verified_at ? `<br/><span class="muted">${ago(a.verified_at)}</span>` : ''}</td>
      <td>
        <button class="btn small fwx" data-fwx="edit" data-id="${a.id}">Edit</button>
        <button class="btn small fwx" data-fwx="verify" data-id="${a.id}">Verify</button>
        <button class="btn small danger fwx" data-fwx="del" data-id="${a.id}">Delete</button>
      </td>
    </tr>`
  }

  const studioChat = { projectId: null, agentId: null, sessionId: null, bubble: null, running: false, history: [], skills: [] }

  // Resolve script/workspace paths from the app's own info instead of hardcoding
  // a machine-specific absolute path. Forward slashes keep the generated prompt clean.
  function studioPaths() {
    const p = (state.appInfo && state.appInfo.paths) || {}
    const fwd = (s) => String(s || '').replace(/\\/g, '/').replace(/\/+$/, '')
    return {
      PY: 'python',
      SCRIPTS: p.root ? fwd(p.root) + '/scripts' : 'scripts',
      STUDIO_WS: p.workspaces ? fwd(p.workspaces) + '/meme-studio' : 'workspaces/meme-studio',
    }
  }

  function studioSystem() {
    const { PY, SCRIPTS, STUDIO_WS } = studioPaths()
    return `You are the Meme Studio pipeline assistant inside Marketing OS. You run ONE pipeline per meme request, with exactly one dedicated script per step: find the clip on YouTube, analyse + choose it, download it, prepare the captioned meme, and (when asked) upload it to the Facebook Page whose credentials are in your environment. Reply in the same language as the user, under 150 words unless asked.

PIPELINE PER REQUEST
1. UNDERSTAND — scene/mood from the request -> short ENGLISH search keywords; write top + bottom caption lines (Bangla by default unless the user asks otherwise; each max ~50 chars, punchy, one or two lines, no overflow). Canvas: square 1080x1080 by default; 1080x1920 when the user says reel/story.
2. FIND + ANALYSE — list candidates with ytclip.py (it prints one JSON line), review titles/durations, choose the single best-fitting clip yourself; only ask the user if genuinely ambiguous.
3. DOWNLOAD — download the chosen clip with ytclip.py.
4. PREPARE MEME — burn the captions into the clip with memepipeline.py --clip.
5. UPLOAD — upload with fbpost.py ONLY when the user asked you to post/share/upload the meme (or later confirms "yes post it") AND your shell has FB_PAGE_ID + FB_PAGE_TOKEN set (an account was selected in the app). If those env vars are missing, say which step to take in the app. If the user did not mention posting, stop after the render and ask "Post it to the page?" in plain text — never ask via approval tools and never upload without that go-ahead.

EXACT COMMANDS (never improvise raw yt-dlp/ffmpeg chains in Bash)
- candidates: ${PY} ${SCRIPTS}/ytclip.py --search "<english keywords>" --limit 8 --outdir ${STUDIO_WS}/clips
  prints: {"ok":true,"candidates":[{"index":1,"title":...,"duration":...,"url":...},...]}
- download:  ${PY} ${SCRIPTS}/ytclip.py --url "<exact url of the chosen candidate from the listing>" --outdir ${STUDIO_WS}/clips
  (use --url, never --pick with a second search — YouTube results can shift between calls)
  prints: {"ok":true,"path":...,"title":...,"source_url":...,"duration":...}
- render:    ${PY} ${SCRIPTS}/memepipeline.py --clip "<downloaded path>" --top "<top text>" --bottom "<bottom text>" --outdir ${STUDIO_WS}/renders [--width 1080 --height 1080]
  prints: {"ok":true,"path":...,"source_title":...,"output_duration":...}
- upload:    ${PY} ${SCRIPTS}/fbpost.py --file "<rendered path>" --description "<short caption>"
  prints: {"ok":true,"post_id":...,"permalink":...}

RULES
- Read the single JSON line each script prints. Report success only when "ok":true.
- On {"ok":false,...} or non-zero exit: quote the exact error in one line, do not improvise alternatives, stop and ask the user how to proceed.
- Ignore pre-existing files in the workspace (BRIEF.md, STORYBOARD.md, PUBLISH-LOG.json, footage/, final/, pipeline/, NEXT-CLIP.md, SHEET-LEDGER.md, SHOOT-PACK.md) — never read, edit or follow them unless you created them in this run.
- Work only from ${STUDIO_WS}/clips (source clips) and ${STUDIO_WS}/renders (final memes).`
  }


  // ---------- meme bot (scheduled claude session) ----------
  const MEME_EVERY = [['custom', 'Every day at a set time'], ['days', 'Custom days & time'], ['once', 'Only once (pick a date & time)'], ['2', 'Every 2 hours'], ['4', 'Every 4 hours'], ['6', 'Every 6 hours'], ['12', 'Every 12 hours'], ['24', 'Every 24 hours']]
  const MEME_MULTI_TIMES = ['08:50', '17:50', '20:50', '22:50']
  const WEEKDAYS = [['0', 'Sun'], ['1', 'Mon'], ['2', 'Tue'], ['3', 'Wed'], ['4', 'Thu'], ['5', 'Fri'], ['6', 'Sat']]

  const CONTENT_TYPES = [
    { id: 'pain', label: 'Customer Pain Point', d: 'Craft the piece around a CUSTOMER PAIN POINT: open with the audience\u2019s problem/frustration, then position our product as the fix. Make the pain the hook and the solution the payoff, and drive to the CTA.' },
    { id: 'feature', label: 'Feature Based', d: 'Craft the piece around PRODUCT FEATURES: surface the standout features one by one, show what each does, and close with the CTA.' },
    { id: 'usp', label: 'USP Based', d: 'Craft the piece around our UNIQUE SELLING POINT: name the one thing no competitor has and make it the hook, the proof and the CTA.' },
    { id: 'action', label: 'Action Content', d: 'Craft the piece as ACTION CONTENT: strong visual/energetic action, crisp motion and high energy, loaded toward a punchy CTA.' },
  ]

  // Weekly default plan: [day-of-week (0=Sun..6=Sat), bot, content-type, style]
  const WEEKLY_PLAN = [
    { day: 6, bot: 'video', ctype: 'pain', style: '01' },
    { day: 0, bot: 'static', ctype: 'pain' },
    { day: 1, bot: 'video', ctype: 'feature', style: '02' },
    { day: 2, bot: 'static', ctype: 'feature' },
    { day: 3, bot: 'video', ctype: 'usp', style: '03' },
    { day: 4, bot: 'static', ctype: 'usp' },
    { day: 5, bot: null, ctype: null },
  ]
  const STYLE_PRESETS = [
    { id: '01', name: 'UI Animation Explainer 01' },
    { id: '02', name: 'UI Animation Explainer 02' },
    { id: '03', name: 'UI Animation Explainer 03' },
    { id: '04', name: 'UI Animation Explainer 04' },
  ]
  const WEEKDAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
  function ctypeText(id) {
    const c = CONTENT_TYPES.find((x) => x.id === id)
    return c ? c.d : ''
  }
  function ctypeLabel(id) {
    const c = CONTENT_TYPES.find((x) => x.id === id)
    return c ? c.label : ''
  }
  // The 6 brand pages this weekly schedule covers (matched by normalized name).
  // The brand pages this weekly schedule covers (matched EXACTLY by normalized name —
  // AKIJ iBOS and iBOS are two different pages and must stay separate).
  const WEEKLY_BRANDS = ['aeroapps', 'aerodrop', 'akijibos', 'ibos', 'trackforce', 'travilo', 'turboaddons']
  function brandMatches(pageName) {
    return WEEKLY_BRANDS.includes(normBrand(pageName))
  }

  const BOT_CFG = {
    meme: {
      prefix: 'meme_sched_', slug: 'meme-studio', title: 'Meme Studio',
      sub: 'A scheduled Claude session makes office memes from POPULAR Bangla &amp; Hindi movie clips (Manna, Dipjol, Bapparaz, Akshay Kumar, Govinda &amp; co — never old Hindi classics) and posts them to your Page.',
      galleryTitle: 'Recent memes', galleryIpc: 'memes:studioFiles', galleryKind: 'meme',
      showRotation: true, skillDefault: 'youtube-meme-pipeline', allowAssets: true,
      multiTimes: ['08:50', '17:50', '20:50', '22:50'],
      hint: 'Downloading the clip from YouTube is <b>mandatory by default</b> in every run. The skill select only adds extra instructions on top — it can never remove the download/make/post pipeline.',
    },
    video: {
      prefix: 'video_sched_', slug: 'video-studio', title: 'Video Studio',
      sub: 'A scheduled Claude session generates our own videos with the selected content type + skill (no YouTube clip pipeline) and posts them to your Page.',
      galleryTitle: 'Recent videos', galleryIpc: 'video:studioFiles', galleryKind: 'video',
      showRotation: false, skillDefault: 'general-video', allowAssets: true, contentTypes: CONTENT_TYPES, commentCta: true,
      hint: 'Each run produces ONE real video with the selected skill, verifies the rendered file, then posts it automatically. Content type picks the angle (pain point / feature / USP / action); skill select picks which workflow runs.',
    },
    static: {
      prefix: 'static_sched_', slug: 'static-studio', title: 'Static Studio',
      sub: 'A scheduled Claude session designs ONE branded static (image post) for the selected page\u2019s brand with the selected content type and posts it automatically.',
      galleryTitle: 'Recent statics', galleryIpc: 'static:studioFiles', galleryKind: 'static',
      showRotation: false, skillDefault: 'general-static', allowAssets: true, contentTypes: CONTENT_TYPES, commentCta: true,
      hint: 'Each run produces ONE on-brand static image, verifies it, then posts it automatically to the page selected above. Content type picks the angle (pain point / feature / USP / action).',
    },
    memestatic: {
      prefix: 'memestatic_sched_', slug: 'meme-static-studio', title: 'Static Memes',
      sub: 'A scheduled Claude session makes CORPORATE STATIC memes — one square still from a popular Bangla/Hindi movie beat with Bangla top/bottom captions — and posts them to your Page.',
      galleryTitle: 'Recent static memes', galleryIpc: 'memestatic:studioFiles', galleryKind: 'static',
      showRotation: true, skillDefault: 'youtube-meme-pipeline', allowAssets: true,
      multiTimes: ['09:20', '18:20', '21:20'],
      hint: 'Each run downloads a real movie clip (mandatory), renders ONE square 1080x1080 still with Bangla top/bottom captions (memepipeline.py --still), verifies the .png, then posts it automatically to the page selected above. Memes have no QC — only the duplicate check.',
    },
  }

  const cfgStyles = (cfg) => (cfg && Array.isArray(cfg.styles) ? cfg.styles : [])

  const normBrand = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '')
  const CTA_DEFAULTS = {
    travilo: 'Talk to Us\nBook a demo: https://travilo.io/#demo',
    trackforce: 'Book a Demo\nBook a demo: https://trackforce.io/contact',
    turboaddons: 'Subscribe Now / Download Now\n👉Get Turbo Addons: https://turbo-addons.com/pricing/',
    aeroapps: 'Try for Free\nTo learn more, visit: aeroapps.io',
    aeroseorankai: 'Install Now\nTry AeroRank AI: https://apps.shopify.com/aero-seo-rank-ai',
    aeroupsellbundle: 'To learn more, visit: https://apps.shopify.com/aero-upsell-bundle',
    aeroproductvariant: 'To learn more, visit: https://apps.shopify.com/aero-product-variant-options',
    aeroformbuilder: 'To learn more, visit: https://apps.shopify.com/aero-contact-form-builder',
    aerovolumebooster: 'To learn more, visit: https://apps.shopify.com/aero-buy-x-get-y',
    aerodrop: 'Try for Free\nInstall AeroDrop here: https://apps.shopify.com/aerodrop-1',
    ibos: 'Book a Demo\nBook a demo: https://ibos.io/contact-us/#website-demo',
    ibosinternational: 'Book a Demo\nBook a demo: https://ibos.io/contact-us/#website-demo',
    akijibos: 'Book a Demo\nBook a demo: https://ibos.io/contact-us/#website-demo',
    managerium: 'Book a Demo\nManagerium সম্পর্কে বিস্তারিত জানতে আজই ডেমো বুক করুন https://ibos.io/contact-us/#website-demo অথবা যোগাযোগ করুন আমাদের এক্সপার্ট টিমের সাথে 01329731801 নাম্বারে!',
    peopledesk: 'Book a Demo\nবিস্তারিত জানতে আজই ডেমো বুক করুন: https://ibos.io/peopledesk-2/#peopledesk-demo অথবা যোগাযোগ করুন +8801329-731801 নাম্বারে!',
    primevat: 'Book a Demo\nবিস্তারিত জানতে আজই ডেমো বুক করুন: https://ibos.io/vat-management-software-solution/ অথবা যোগাযোগ করুন +8801329-731801 নাম্বারে!',
    illusionarc: 'Install Now\nআজই Illusion Arc App টি Download অথবা Update করো:\nhttps://play.google.com/store/search?q=illusion%20arc&c=apps',
    familyguard: 'Install Now\n👉 Family Guard App টি Install করতে ভিজিট করুন:\nPlay Store: https://play.google.com/store/apps/details?id=com.familyguard\nApp Store: https://apps.apple.com/app/family-guard/id6792696540',
  }
  function defaultCtaFor(pageName) {
    const key = normBrand(pageName)
    if (CTA_DEFAULTS[key]) return CTA_DEFAULTS[key]
    const hit = Object.keys(CTA_DEFAULTS).find((k) => key && (key.includes(k) || k.includes(key)))
    return hit ? CTA_DEFAULTS[hit] : ''
  }

  async function fetchStylePresets(cfg) {
    if (cfgStyles(cfg).length) return cfgStyles(cfg)
    try {
      const list = await invoke('styles:list')
      return Array.isArray(list) ? list : []
    } catch { return [] }
  }

  async function renderMemes() { return renderBotPage('meme') }
  async function renderVideos() { return renderBotPage('video') }
  async function renderStatics() { return renderBotPage('static') }
  async function renderMemestatic() { return renderBotPage('memestatic') }
  async function renderBotPage(kind) {
    const cfg = BOT_CFG[kind]
    await renderBotView(cfg)
    clearInterval(window.__mpTimer)
    window.__mpTimer = setInterval(() => { if (document.querySelector('#mp-status')) refreshBotStatus(cfg) }, 5000)
  }

  function createItemCard(it) {
    const statusTag = {
      generating: '<span class="tag gray">● generating</span>',
      ready: '<span class="tag green">ready for approval</span>',
      posting: '<span class="tag gray">● posting</span>',
      posted: '<span class="tag green">posted</span>',
      failed: '<span class="tag red">failed</span>',
    }[it.status] || '<span class="tag gray">' + esc(it.status) + '</span>'
    let preview = ''
    if ((it.status === 'ready' || it.status === 'posting' || it.status === 'posted') && it.renderPath) {
      preview = /\.(png|jpe?g|webp)$/i.test(it.renderPath)
        ? `<div class="pv"><img src="file://${encodeURI(it.renderPath)}" /></div>`
        : `<div class="pv"><video src="file://${encodeURI(it.renderPath)}" controls preload="metadata"></video></div>`
    }
    let live = ''
    if (it.status === 'generating' || it.status === 'posting') {
      live = `<div class="log-view feed" id="create-log-${esc(it.id)}" style="max-height:200px;overflow:auto">loading…</div>`
    }
    let actions = ''
    if (it.status === 'ready') {
      actions = `<button class="btn primary" data-create-act="publish" data-id="${esc(it.id)}">Approve &amp; Post</button>
        <button class="btn danger" data-create-act="discard" data-id="${esc(it.id)}">Discard</button>`
    } else if (it.status === 'failed') {
      actions = `<button class="btn danger" data-create-act="discard" data-id="${esc(it.id)}">Discard</button>`
    } else if (it.status !== 'posted') {
      actions = `<button class="btn small" data-create-act="open" data-id="${esc(it.sessionId)}">Open session</button>`
    }
    const link = it.status === 'posted' && it.permalink
      ? `<div class="mt"><a href="#" data-create-open-ext="${esc(it.permalink)}">${esc(it.permalink)}</a></div>` : ''
    return `<div class="card mt">
      <div class="row"><b>${esc(it.kind)}</b> ${statusTag}<span class="row grow"></span><span class="muted" style="font-size:11px">${esc(ago(it.createdAt))}${it.sessionId ? ' · session #' + esc(it.sessionId) : ''}</span></div>
      ${it.prompt ? `<div class="muted mt" style="font-size:11.5px">${esc(String(it.prompt).slice(0, 220))}</div>` : ''}
      ${preview}
      ${it.caption ? `<div class="muted mt" style="font-size:11.5px">Caption: ${esc(it.caption)}</div>` : ''}
      ${it.error ? `<div class="mt" style="font-size:11.5px;color:var(--danger,#e55)">${esc(it.error)}</div>` : ''}
      ${live}
      ${link}
      <div class="row mt">${actions}</div>
    </div>`
  }

  async function refreshCreateLive() {
    const items = document.querySelectorAll('[id^="create-log-"]')
    for (const el of items) {
      const id = el.id.replace('create-log-', '')
      const item = (window.__createItems || []).find((x) => x.id === id)
      if (!item || !item.sessionId) continue
      let events = []
      try { events = await invoke('session:events', { sessionId: item.sessionId }) } catch {}
      const rows = events.slice(-40).map((e) => `<div class="t">${esc(String(e.kind || ''))} · ${esc(String(e.data || '').replace(/\s+/g, ' ').slice(0, 200))}</div>`)
      el.innerHTML = rows.join('') || '<span class="t">No output yet.</span>'
      el.scrollTop = el.scrollHeight
    }
  }

  async function refreshCreateItems() {
    const wrap = document.getElementById('create-items')
    if (!wrap) return
    let items = []
    try { items = await invoke('create:list') } catch {}
    window.__createItems = items
    wrap.innerHTML = items.length ? items.map(createItemCard).join('') : '<div class="empty">No items yet — fill the form above and press Generate.</div>'
    refreshCreateLive()
  }

  async function renderCreate() {
    let accounts = []
    try { accounts = await invoke('fb:list') } catch { accounts = [] }
    let skillList = []
    try { skillList = await invoke('skills:list') } catch { skillList = [] }
    window.__createPicked = []
    main.innerHTML = `
      <h1 class="page-title">Create</h1>
      <div class="page-sub">Generate one meme, video or static from a custom prompt, assets and skill — then approve before it posts. Fully separate from the scheduled studios.</div>
      <div class="card">
        <div class="row">
          <span class="muted" style="font-size:11.5px">Studio type:</span>
          <select id="cr-kind">
            <option value="meme">Meme</option>
            <option value="video">Video</option>
            <option value="static" selected>Static</option>
          </select>
          <span class="muted" style="font-size:11.5px">Facebook page:</span>
          <select id="cr-acct">
            <option value="">— facebook page —</option>
            ${accounts.map((a) => `<option value="${a.id}">${esc(a.page_name || a.page_id)}${a.status === 'verified' ? ' ✓' : ''}</option>`).join('')}
          </select>
        </div>
        <textarea id="cr-prompt" class="mt" style="min-height:150px" placeholder="Describe exactly what to create…"></textarea>
        <div class="row mt">
          <span class="muted" style="font-size:11.5px">Skill:</span>
          <select id="cr-skill">
            <option value="">— no skill —</option>
            ${skillList.map((s) => `<option value="${esc(s.name)}">${esc(s.title || s.name)}</option>`).join('')}
          </select>
        </div>
        <div class="mt" style="border-top:1px dashed var(--border);padding-top:10px">
          <div class="row">
            <span class="muted" style="font-size:11.5px">Custom assets:</span>
            <button class="btn small" id="cr-add-img">Add images…</button>
            <button class="btn small" id="cr-add-vid">Add videos…</button>
            <input id="cr-source" class="grow" placeholder="Source URL / local path (optional)" />
          </div>
          <div class="mt" id="cr-asset-list"><span class="muted" style="font-size:11px">No assets added.</span></div>
        </div>
        <textarea id="cr-caption" class="mt" style="min-height:64px" placeholder="Caption (used when posting)…"></textarea>
        <div class="row mt">
          <button class="btn primary" id="cr-generate">Generate</button>
        </div>
      </div>
      <h3 class="mt">Items</h3>
      <div id="create-items"></div>
    `

    const renderPicked = () => {
      const list = document.getElementById('cr-asset-list')
      const picked = window.__createPicked || []
      if (!picked.length) { list.innerHTML = '<span class="muted" style="font-size:11px">No assets added.</span>'; return }
      list.innerHTML = picked.map((f, i) => {
        const thumb = f.kind === 'image'
          ? `<img src="file://${encodeURI(f.path)}" style="width:44px;height:44px;object-fit:cover;border-radius:4px" />`
          : `<span class="tag gray">🎬 ${esc(f.name || 'video')}</span>`
        return `<div class="row" style="gap:8px;align-items:center;margin-top:4px">${thumb}<span class="muted" style="font-size:11px">${esc(f.name || f.path)}</span><a href="#" class="cr-asset-del" data-i="${i}">remove</a></div>`
      }).join('')
      list.querySelectorAll('.cr-asset-del').forEach((a) => a.addEventListener('click', (e) => {
        e.preventDefault()
        window.__createPicked.splice(Number(a.dataset.i), 1)
        renderPicked()
      }))
    }

    const pick = async (kind) => {
      try {
        const r = await invoke('create:pickAssets', { kind })
        if (r && r.ok && r.files) {
          window.__createPicked = (window.__createPicked || []).concat(r.files)
          renderPicked()
        }
      } catch {}
    }
    document.getElementById('cr-add-img').addEventListener('click', () => pick('image'))
    document.getElementById('cr-add-vid').addEventListener('click', () => pick('video'))

    document.getElementById('cr-generate').addEventListener('click', async () => {
      const btn = document.getElementById('cr-generate')
      const prompt = document.getElementById('cr-prompt').value.trim()
      if (!prompt) return toast('Enter a prompt first')
      btn.disabled = true
      const args = {
        kind: document.getElementById('cr-kind').value,
        accountId: Number(document.getElementById('cr-acct').value) || 0,
        prompt,
        skill: document.getElementById('cr-skill').value || '',
        assets: (window.__createPicked || []).map((f) => f.path),
        sourceUrl: document.getElementById('cr-source').value.trim(),
        caption: document.getElementById('cr-caption').value.trim(),
      }
      try {
        const r = await invoke('create:generate', args)
        if (r && r.ok) { toast('Generating…'); document.getElementById('cr-prompt').value = ''; window.__createPicked = []; renderPicked() }
        else toast('Could not start: ' + ((r && r.error) || 'unknown'))
      } catch (e) { toast('Failed: ' + (e.message || e)) }
      btn.disabled = false
      refreshCreateItems()
    })

    document.getElementById('create-items').addEventListener('click', async (e) => {
      const ext = e.target.closest('[data-create-open-ext]')
      if (ext) { e.preventDefault(); invoke('open:external', { url: ext.dataset.createOpenExt }); return }
      const b = e.target.closest('[data-create-act]')
      if (!b) return
      const act = b.dataset.createAct
      if (act === 'open') return openSessionInReport(b.dataset.id)
      if (act === 'publish') {
        b.disabled = true
        try {
          const r = await invoke('create:publish', { id: b.dataset.id })
          if (r && r.ok) toast('Posting…'); else toast('Post failed: ' + ((r && r.error) || 'unknown'))
        } catch (err) { toast('Post failed: ' + (err.message || err)) }
        refreshCreateItems()
        return
      }
      if (act === 'discard') {
        try { await invoke('create:discard', { id: b.dataset.id }) } catch {}
        refreshCreateItems()
        return
      }
    })

    renderPicked()
    await refreshCreateItems()
    clearInterval(window.__createTimer)
    window.__createTimer = setInterval(() => { if (document.getElementById('create-items')) refreshCreateItems() }, 5000)
  }

  // ---------------------------------------------------------------- Repo Launch

  function repoItemCard(it) {
    const statusTag = {
      generating: '<span class="tag gray">● generating</span>',
      ready: '<span class="tag green">ready for approval</span>',
      posting: '<span class="tag gray">● posting</span>',
      posted: '<span class="tag green">posted</span>',
      failed: '<span class="tag red">failed</span>',
    }[it.status] || '<span class="tag gray">' + esc(it.status) + '</span>'

    const preview = (it.status === 'ready' && it.renderPath)
      ? `<div class="pv"><video src="file://${encodeURI(it.renderPath)}" controls preload="metadata"></video></div>`
      : ''

    const live = it.status === 'generating'
      ? `<div class="log-view feed" id="repo-log-${esc(it.id)}" style="max-height:200px;overflow:auto">loading…</div>`
      : ''

    let actions = ''
    if (it.status === 'ready') {
      actions = `<button class="btn primary" data-repo-act="show" data-id="${esc(it.id)}">Play on screen</button>
        <button class="btn small" data-repo-act="reveal" data-path="${esc(it.renderPath)}">Open file</button>
        <button class="btn danger" data-repo-act="discard" data-id="${esc(it.id)}">Discard</button>`
    } else if (it.status === 'failed') {
      actions = `<button class="btn small" data-repo-act="open" data-id="${esc(it.sessionId)}">Open session</button>
        <button class="btn danger" data-repo-act="discard" data-id="${esc(it.id)}">Discard</button>`
    } else {
      actions = `<button class="btn small" data-repo-act="open" data-id="${esc(it.sessionId)}">Open session</button>`
    }

    return `<div class="card mt">
      <div class="row"><b>${esc(it.title || it.repoName || 'launch video')}</b> ${statusTag}<span class="row grow"></span><span class="muted" style="font-size:11px">${esc(ago(it.createdAt))}${it.sessionId ? ' · session #' + esc(it.sessionId) : ''}</span></div>
      <div class="muted mt" style="font-size:11.5px">${esc(it.repoName || '')} · ${esc(it.repoPath || '')}</div>
      <div class="muted" style="font-size:11.5px">${it.voLang === 'bn' ? 'বাংলা' : 'EN'} · ${esc(it.skill || 'brag')} · ${esc(String(it.duration || 20))}s · voice ${esc(it.voice || 'george')}${it.tone ? ' · ' + esc(it.tone) : ''}</div>
      ${preview}
      ${it.error ? `<div class="mt" style="font-size:11.5px;color:var(--danger,#e55)">${esc(it.error)}</div>` : ''}
      ${live}
      <div class="row mt">${actions}</div>
    </div>`
  }

  async function refreshRepoLive() {
    const items = window.__repoItems || []
    for (const el of document.querySelectorAll('[id^="repo-log-"]')) {
      const id = el.id.replace('repo-log-', '')
      const item = items.find((x) => x.id === id)
      if (!item || !item.sessionId) continue
      let events = []
      try { events = await invoke('session:events', { sessionId: item.sessionId }) } catch {}
      const rows = events.slice(-40).map((e) => `<div class="t">${esc(String(e.kind || ''))} · ${esc(String(e.data || '').replace(/\s+/g, ' ').slice(0, 200))}</div>`)
      el.innerHTML = rows.join('') || '<span class="t">No output yet.</span>'
      el.scrollTop = el.scrollHeight
    }
  }

  // The render screen: newest finished video plays here, no upload step.
  function repoShowOnScreen(item, autoplay) {
    const host = document.getElementById('rl-screen')
    const meta = document.getElementById('rl-screen-meta')
    if (!host) return
    if (!item || !item.renderPath) {
      host.innerHTML = '<div class="empty" style="margin:0">No render yet — add a repo and press Generate launch video.</div>'
      if (meta) meta.textContent = ''
      window.__repoScreenPath = ''
      return
    }
    if (meta) meta.textContent = `${item.repoName || ''}${item.title ? ' · ' + item.title : ''} · ${item.duration || 20}s`
    if (window.__repoScreenPath === item.renderPath) return
    window.__repoScreenPath = item.renderPath
    host.innerHTML = `<video id="rl-screen-video" src="file://${encodeURI(item.renderPath)}" controls preload="metadata" style="width:100%;max-height:540px;background:#000;border-radius:6px;display:block"></video>`
    if (autoplay) {
      const v = document.getElementById('rl-screen-video')
      if (v) v.play().catch(() => {})
    }
  }

  async function refreshRepoItems() {
    const wrap = document.getElementById('repo-items')
    if (!wrap) return
    let data = { repos: [], items: [] }
    try { data = await invoke('repo:list') } catch {}
    const items = data.items || []
    window.__repoItems = items
    wrap.innerHTML = items.length
      ? items.map(repoItemCard).join('')
      : '<div class="empty">No launches yet — add a repo above and press Generate launch video.</div>'

    // Auto-show a render as soon as it finishes; on first paint just show the
    // newest existing one (no surprise autoplay).
    const ready = items.filter((x) => x.status === 'ready' && x.renderPath)
    const seen = window.__repoReadySeen
    const fresh = seen ? ready.filter((x) => !seen.has(x.id)) : []
    window.__repoReadySeen = new Set(ready.map((x) => x.id))
    if (fresh.length) repoShowOnScreen(fresh[0], true)
    else if (!window.__repoScreenPath && ready.length) repoShowOnScreen(ready[0], false)

    refreshRepoLive()
  }

  async function renderRepo() {
    let info = { tones: [], openmontage: {}, voLanguages: [], bangla: {} }
    let data = { repos: [], items: [] }
    let skillList = []
    window.__repoScreenPath = ''
    window.__repoReadySeen = null
    try { info = await invoke('repo:info') } catch {}
    try { data = await invoke('repo:list') } catch {}
    try { skillList = await invoke('skills:list') } catch { skillList = [] }

    const repos = data.repos || []
    const om = info.openmontage || {}
    const omBadge = om.ready
      ? '<span class="tag green">OpenMontage voiceover ready</span>'
      : `<span class="tag red">OpenMontage not found</span> <span class="muted" style="font-size:11px">expected ${esc(om.python || '')}</span>`
    const defaultSkill = info.skill || 'brag'

    main.innerHTML = `
      <h1 class="page-title">Repo Launch</h1>
      <div class="page-sub">Point at a project folder that already exists on this device. Claude Code runs inside that repo, reads the real code, and the selected skill produces a launch video with an OpenMontage voiceover. The repo is read-only apart from <code>brag-output/</code>. The finished video plays right here — nothing is uploaded or posted.</div>

      <div class="card">
        <div class="row" style="flex-wrap:wrap;gap:8px">
          ${omBadge}
          <span class="row grow"></span>
          <button class="btn small" id="rl-add">Add repo…</button>
          <button class="btn small" id="rl-remove">Remove</button>
          <button class="btn small" id="rl-open">Open folder</button>
        </div>
        <div class="row mt">
          <span class="muted" style="font-size:11.5px">Project repo:</span>
          <select id="rl-repo" class="grow">
            ${repos.length
              ? repos.map((r) => `<option value="${esc(r.id)}">${esc(r.name)} — ${esc(r.path)}</option>`).join('')
              : '<option value="">— no repo added yet —</option>'}
          </select>
        </div>
        <div class="row mt">
          <input id="rl-path" class="grow" placeholder="…or paste a folder path (e.g. C:\\Project\\harness)" />
          <button class="btn small" id="rl-add-path">Add path</button>
        </div>
        <div class="muted mt" id="rl-repo-note" style="font-size:11px"></div>
      </div>

      <div class="card mt">
        <div class="row" style="flex-wrap:wrap;gap:8px">
          <span class="muted" style="font-size:11.5px">Skill:</span>
          <select id="rl-skill">
            ${skillList.map((s) => `<option value="${esc(s.name)}"${s.name === defaultSkill ? ' selected' : ''}>${esc(s.title || s.name)}</option>`).join('')}
          </select>
          <span class="muted" style="font-size:11.5px">Length (s):</span>
          <input id="rl-duration" type="number" min="10" max="60" step="5" value="20" style="width:80px" />
          <span class="muted" style="font-size:11.5px">VO language:</span>
          <select id="rl-lang">
            ${(info.voLanguages || []).map((l) => `<option value="${esc(l.id)}">${esc(l.label)}</option>`).join('')}
          </select>
          <span class="muted" style="font-size:11.5px">Voice:</span>
          <select id="rl-voice"></select>
        </div>
        <div class="muted mt" id="rl-lang-note" style="font-size:11px"></div>
        <div class="row mt">
          <span class="muted" style="font-size:11.5px">Title / product:</span>
          <input id="rl-title" class="grow" placeholder="optional — e.g. Marketing OS" />
          <span class="muted" style="font-size:11.5px">Tone:</span>
          <select id="rl-tone">
            <option value="">— skill default —</option>
            ${(info.tones || []).map((t) => `<option value="${esc(t)}">${esc(t)}</option>`).join('')}
          </select>
        </div>
        <textarea id="rl-notes" class="mt" style="min-height:90px" placeholder="Extra direction (optional) — what the video should focus on, who it is for…"></textarea>
        <div class="row mt">
          <button class="btn primary" id="rl-generate">Generate launch video</button>
          <span class="muted" style="font-size:11px">Writes only to &lt;repo&gt;/brag-output/ — source files are left untouched.</span>
        </div>
      </div>

      <div class="card mt">
        <div class="row"><b>Render screen</b><span class="row grow"></span><span class="muted" id="rl-screen-meta" style="font-size:11.5px"></span></div>
        <div class="mt" id="rl-screen"><div class="empty" style="margin:0">No render yet — add a repo and press Generate launch video.</div></div>
      </div>

      <h3 class="mt">Launches</h3>
      <div id="repo-items"></div>
    `

    const selectedRepo = () => repos.find((r) => r.id === document.getElementById('rl-repo').value) || null

    // Voiceover language drives both the voice list and the helper that runs.
    const langSel = document.getElementById('rl-lang')
    const voiceSel = document.getElementById('rl-voice')
    const langNote = document.getElementById('rl-lang-note')
    const currentLang = () => (langSel ? langSel.value : 'en')

    const updateLangUi = () => {
      const cfg = (info.voLanguages || []).find((l) => l.id === currentLang()) || { voices: ['george'] }
      voiceSel.innerHTML = (cfg.voices || []).map((v) => `<option value="${esc(v)}">${esc(v)}</option>`).join('')
      if (currentLang() === 'bn') {
        const w = (info.bangla && info.bangla.whisper) || {}
        langNote.innerHTML = w.ready
          ? '<span class="tag green">Whisper ready</span> Bangla VO uses edge-tts at +8%, and every line is verified in Bangla and English before it lands in the video.'
          : '<span class="tag red">Whisper not installed</span> Bangla runs will stop at the verification step — needs whisper-cli + ggml-small.bin.'
      } else {
        langNote.textContent = 'English voiceover is rendered by OpenMontage free_av.py (ElevenLabs, with edge-tts fallback).'
      }
    }
    if (langSel) {
      langSel.addEventListener('change', updateLangUi)
      updateLangUi()
    }

    const showRepoNote = () => {
      const r = selectedRepo()
      const note = document.getElementById('rl-repo-note')
      if (!r) { note.textContent = 'Add a project folder to begin.'; return }
      const sig = r.signals || {}
      const bits = []
      if (sig.git) bits.push('git repo')
      if (sig.packageJson) bits.push('node')
      if (sig.python) bits.push('python')
      if (sig.cargo) bits.push('rust')
      if (sig.go) bits.push('go')
      note.textContent = `${r.path}${bits.length ? ' · ' + bits.join(', ') : ''}`
    }

    if (document.getElementById('rl-repo')) {
      document.getElementById('rl-repo').addEventListener('change', showRepoNote)
      showRepoNote()
    }

    document.getElementById('rl-add').addEventListener('click', async () => {
      try {
        const r = await invoke('repo:pick')
        if (r && r.ok) { toast(r.existing ? 'Repo already added' : 'Repo added'); await renderRepo(); return }
        if (r && r.error && r.error !== 'cancelled') toast('Could not add: ' + r.error)
      } catch (e) { toast('Could not add: ' + (e.message || e)) }
    })

    document.getElementById('rl-add-path').addEventListener('click', async () => {
      const dir = document.getElementById('rl-path').value.trim()
      if (!dir) return toast('Paste a folder path first')
      try {
        const r = await invoke('repo:addPath', { dir })
        if (r && r.ok) { toast(r.existing ? 'Repo already added' : 'Repo added'); await renderRepo(); return }
        toast('Could not add: ' + ((r && r.error) || 'unknown'))
      } catch (e) { toast('Could not add: ' + (e.message || e)) }
    })

    document.getElementById('rl-remove').addEventListener('click', async () => {
      const r = selectedRepo()
      if (!r) return toast('No repo selected')
      try { await invoke('repo:remove', { id: r.id }) } catch {}
      await renderRepo()
    })

    document.getElementById('rl-open').addEventListener('click', () => {
      const r = selectedRepo()
      if (r) invoke('repo:open', { path: r.path })
    })

    document.getElementById('rl-generate').addEventListener('click', async () => {
      const repo = selectedRepo()
      if (!repo) return toast('Add and select a repo first')
      const btn = document.getElementById('rl-generate')
      btn.disabled = true
      try {
        const r = await invoke('repo:generate', {
          repoId: repo.id,
          skill: document.getElementById('rl-skill').value || defaultSkill,
          duration: Number(document.getElementById('rl-duration').value) || 20,
          voLang: currentLang(),
          voice: document.getElementById('rl-voice').value || '',
          title: document.getElementById('rl-title').value.trim(),
          tone: document.getElementById('rl-tone').value,
          notes: document.getElementById('rl-notes').value.trim(),
        })
        if (r && r.ok) toast('Launch run started…')
        else toast('Could not start: ' + ((r && r.error) || 'unknown'))
      } catch (e) { toast('Failed: ' + (e.message || e)) }
      btn.disabled = false
      refreshRepoItems()
    })

    document.getElementById('repo-items').addEventListener('click', async (e) => {
      const b = e.target.closest('[data-repo-act]')
      if (!b) return
      const act = b.dataset.repoAct
      if (act === 'open') return openSessionInReport(b.dataset.id)
      if (act === 'reveal') { invoke('output:reveal', { path: b.dataset.path }); return }
      if (act === 'show') {
        const item = (window.__repoItems || []).find((x) => x.id === b.dataset.id)
        if (item) {
          repoShowOnScreen(item, true)
          const host = document.getElementById('rl-screen')
          if (host && host.scrollIntoView) host.scrollIntoView({ behavior: 'smooth', block: 'center' })
        }
        return
      }
      if (act === 'discard') {
        try { await invoke('repo:discard', { id: b.dataset.id }) } catch {}
        refreshRepoItems()
        return
      }
    })

    await refreshRepoItems()
    clearInterval(window.__repoTimer)
    window.__repoTimer = setInterval(() => { if (document.getElementById('repo-items')) refreshRepoItems() }, 5000)
  }

  async function botData(cfg) {
    const pre = cfg.prefix
    let accounts = []
    try { accounts = await invoke('fb:list') } catch { accounts = [] }
    let skillList = []
    try { skillList = await invoke('skills:list') } catch { skillList = [] }
      const [sEn, sPrompt, sAcct, sEvery, sNext, sLast, sPost, sErr, sHist, sSkill, sRun, sRunAt, sAt, sActor, sUsed, sStyle, sAssets, sCType, sPostAt, sOnce, sDays, sPostMode, sCommentCta, sQueue, sCustKind, sCustPath, sCustUrl, sCustPaths] = await Promise.all([
      invoke('settings:get', { key: pre + 'enabled' }),
      invoke('settings:get', { key: pre + 'prompt' }),
      invoke('settings:get', { key: pre + 'account' }),
      invoke('settings:get', { key: pre + 'every_h' }),
      invoke('settings:get', { key: pre + 'next_run' }),
      invoke('settings:get', { key: pre + 'last_run' }),
      invoke('settings:get', { key: pre + 'last_post' }),
      invoke('settings:get', { key: pre + 'last_err' }),
      invoke('settings:get', { key: pre + 'history' }),
      invoke('settings:get', { key: pre + 'skill' }),
      invoke('settings:get', { key: pre + 'running' }),
      invoke('settings:get', { key: pre + 'running_at' }),
      invoke('settings:get', { key: pre + 'at' }),
      invoke('settings:get', { key: pre + 'actor' }),
      invoke('settings:get', { key: pre + 'used' }),
      invoke('settings:get', { key: pre + 'style' }),
      invoke('settings:get', { key: pre + 'assets' }),
      invoke('settings:get', { key: pre + 'contenttype' }),
      invoke('settings:get', { key: pre + 'post_at' }),
      invoke('settings:get', { key: pre + 'once_at' }),
      invoke('settings:get', { key: pre + 'days' }),
      invoke('settings:get', { key: pre + 'post_mode' }),
      invoke('settings:get', { key: pre + 'comment_cta' }),
      invoke('settings:get', { key: pre + 'queue' }),
      invoke('settings:get', { key: pre + 'custom_kind' }),
      invoke('settings:get', { key: pre + 'custom_path' }),
      invoke('settings:get', { key: pre + 'custom_url' }),
      invoke('settings:get', { key: pre + 'custom_paths' }),
    ])
    let history = []
    try { history = sHist ? JSON.parse(sHist) : [] } catch {}
    let acctVal = Number(sAcct) || 0
    if (!acctVal && cfg.shareAccountFrom) {
      const shared = await invoke('settings:get', { key: cfg.shareAccountFrom + 'account' })
      acctVal = Number(shared) || 0
    }
    return {
      cfg, accounts, skillList, history,
      enabled: sEn === '1',
      prompt: sPrompt || '',
      acctVal: acctVal,
      everyRaw: sEvery || '',
      at: sAt || '09:00',
      nextRun: sNext || '', lastRun: sLast || '', lastPost: sPost || '', lastErr: sErr || '',
      actor: sActor || '', usedCount: (() => { try { return (JSON.parse(sUsed || '[]') || []).length } catch { return 0 } })(),
      skillVal: sSkill || '',
      styleVal: sStyle || '',
      running: (sRun || '').split(',').map((s) => Number(s)).filter((n) => n > 0), runningAt: sRunAt || '',
      assets: sAssets || '',
      contentTypeVal: sCType || '',
      postAt: sPostAt || '',
      onceAt: sOnce || '',
      days: sDays || '',
      postMode: sPostMode || (sPostAt ? 'later' : 'after'),
      commentCta: sCommentCta || '',
      queue: (() => { try { const q = JSON.parse(sQueue || '[]'); return Array.isArray(q) ? q : [] } catch { return [] } })(),
      customKind: sCustKind || '',
      customPath: sCustPath || '',
      customUrl: sCustUrl || '',
      customPaths: (() => { try { const a = JSON.parse(sCustPaths || '[]'); return Array.isArray(a) ? a : [] } catch { return [] } })(),
    }
  }

  async function renderBotView(cfg) {
    const d = await botData(cfg)
    const presets = await fetchStylePresets(cfg)
    let info = null
    try { info = await invoke('studio:info', { slug: cfg.slug }) } catch {}
    main.innerHTML = `
      <h1 class="page-title">${esc(cfg.title)}</h1>
      <div class="page-sub">${cfg.sub}</div>
      <div class="card">
        <div class="row">
          <h3 style="margin:0">⏰ Claude bot session</h3>
          <span id="mp-on-wrap" title="Only needed for recurring schedules (every day / custom days / every N hours). One-off runs fire automatically.">
            <label class="checkbox"><input type="checkbox" id="mp-on" ${d.enabled ? 'checked' : ''} /> recurring schedule on</label>
          </span>
        </div>
        <textarea id="mp-prompt" class="mt" style="min-height:170px">${esc(d.prompt)}</textarea>
        <div class="muted mt" style="font-size:11px">Tip: use the <b>{{brand}}</b> variable anywhere here — it is replaced with the selected Facebook page's brand at run time. Current brand: <b id="mp-brand-now">—</b></div>
        ${presets.length ? `
        <div class="row mt">
          <span class="muted" style="font-size:11.5px">Animation style preset:</span>
          <select id="mp-style">
            <option value="" ${!d.styleVal ? 'selected' : ''}>— no style preset —</option>
            ${presets.map((st) => `<option value="${esc(st.id)}" ${d.styleVal === String(st.id) ? 'selected' : ''}>${esc(st.name)}</option>`).join('')}
          </select>
          <span class="muted" style="font-size:11px">Injected into the run like the skill/other variables — your prompt box stays untouched.</span>
        </div>` : ''}
        ${cfg.contentTypes ? `
        <div class="row mt">
          <span class="muted" style="font-size:11.5px">Content type:</span>
          <select id="mp-ctype">
            <option value="" ${!d.contentTypeVal ? 'selected' : ''}>— no content type —</option>
            ${cfg.contentTypes.map((c) => `<option value="${esc(c.d)}" ${d.contentTypeVal === c.d ? 'selected' : ''}>${esc(c.label)}</option>`).join('')}
          </select>
          <span class="muted" style="font-size:11px">Injected into the run so the piece is angled around this — your prompt box stays untouched.</span>
        </div>` : ''}
        ${cfg.commentCta ? `
        <div class="mt" style="border-top:1px dashed var(--border);padding-top:10px">
          <div class="row">
            <span class="muted" style="font-size:11.5px">First comment CTA (optional):</span>
          </div>
          <textarea id="mp-cta" class="mt" style="min-height:64px" placeholder="e.g. Book a Demo&#10;Book a demo: https://yoursite.com  (posted as the first comment on the post)">${esc(d.commentCta)}</textarea>
          <div class="muted mt" style="font-size:11px">After the post is published, the bot adds this text as a <b>comment on that post as the Page (author)</b>. Auto-filled from the selected page's default CTA — edit it freely. Leave empty to skip. Static &amp; Video only.</div>
        </div>` : ''}
        ${cfg.allowAssets ? `
        <div class="mt" style="border-top:1px dashed var(--border);padding-top:10px">
          <div class="row">
            <span class="muted" style="font-size:11.5px">Google Drive Asset folder (public link):</span>
            <input id="mp-assets" class="grow" type="text" placeholder="https://drive.google.com/drive/folders/XXXXX — public Asset folder with brand subfolders" value="${esc(d.assets)}" />
          </div>
          <div class="muted mt" style="font-size:11px">Public Google Drive folder named <b>Asset</b> — the session fetches the whole folder (<code>python -m gdown</code>) into the workspace and applies the brand assets it finds (logos, colors, fonts, images, brand.json/style-guide). Empty = no assets.</div>
        </div>` : ''}
        <div class="mt" style="border-top:1px dashed var(--border);padding-top:10px">
          <div class="row">
            <span class="muted" style="font-size:11.5px">Custom content (optional):</span>
            <select id="mp-cust-kind">
              <option value="" ${!d.customKind ? 'selected' : ''}>— none —</option>
              <option value="image" ${d.customKind === 'image' ? 'selected' : ''}>Image(s)</option>
              <option value="video" ${d.customKind === 'video' ? 'selected' : ''}>Video(s)</option>
              <option value="source" ${d.customKind === 'source' ? 'selected' : ''}>Source (URL / path)</option>
            </select>
            <button class="btn small" id="mp-cust-pick">Add file(s)…</button>
            <input id="mp-cust-url" class="grow" placeholder="or paste a URL / local path" value="${esc(d.customUrl)}" />
            <button class="btn small" id="mp-cust-save">Set source</button>
            <button class="btn small" id="mp-cust-clear">Clear all</button>
          </div>
          <div class="mt" id="mp-cust-list">${(d.customPaths && d.customPaths.length)
            ? d.customPaths.map((p, i) => `<div class="muted" style="font-size:11.5px">${i + 1}. ${esc(p)} <a href="#" class="mp-cust-del" data-i="${i}">remove</a></div>`).join('')
            : '<span class="muted" style="font-size:11px">No files added.</span>'}</div>
          <div class="muted" style="font-size:11px">Hand the bot specific assets: **multi-select** images or videos (copied into the workspace) or a <b>source</b> URL / local path. All of them are injected into the run so the piece is built around them.</div>
        </div>
        <div class="muted" style="font-size:11px">${cfg.hint}</div>
        <div class="row mt">
          <select id="mp-skill" title="Skill loaded as the session instructions">
            <option value="${esc(cfg.skillDefault)}" ${!d.skillVal || d.skillVal === cfg.skillDefault ? 'selected' : ''}>${esc(cfg.skillDefault)}</option>
            ${(d.skillList || []).filter((s) => s.name !== cfg.skillDefault).map((s) => `<option value="${esc(s.name)}" ${d.skillVal === s.name ? 'selected' : ''}>${esc(s.title || s.name)}</option>`).join('')}
          </select>
          <select id="mp-acct">
            <option value="">— facebook account —</option>
            ${d.accounts.map((a) => `<option value="${a.id}" ${d.acctVal === a.id ? 'selected' : ''}>${esc(a.page_name || a.page_id)}${a.status === 'verified' ? ' ✓' : ''}</option>`).join('')}
          </select>
        </div>
        <div class="sched-box mt">
          <div class="sched-title">🗓️ Schedule
            <span class="muted" style="font-weight:400;font-size:11px">— timezone <b>GMT+6</b> · now: <b id="mp-tz-now">${msToWall(Date.now())}</b></span>
          </div>
          <div class="sched-step">
            <span class="sched-num">1</span>
            <div class="sched-step-body">
              <label class="sched-label">How often should it run?</label>
              <select id="mp-every">
                ${cfg.multiTimes ? `<option value="multi" ${d.everyRaw === 'multi' ? 'selected' : ''}>Multiple times daily</option>` : ''}
                ${MEME_EVERY.map(([v, l]) => `<option value="${v}" ${d.everyRaw === v ? 'selected' : ''}>${l}</option>`).join('')}
              </select>
            </div>
          </div>
          <div class="sched-step" id="step-once" style="${d.everyRaw === 'once' ? '' : 'display:none'}">
            <span class="sched-num">2</span>
            <div class="sched-step-body">
              <label class="sched-label">Add one-off run(s) — pick a date &amp; time, then <b>+ Add</b>. You can add several. <span class="muted">(watch AM/PM: 12:15 AM = midnight, 12:15 PM = noon)</span></label>
              <div class="row" style="flex-wrap:wrap;gap:8px">
                <input id="mp-once" type="datetime-local" min="${msToInputValue(Date.now())}" value="${esc(onceInputValue(d))}" />
                <select id="mp-oncepostmode" title="How this run posts">
                  <option value="after">Post right after</option>
                  <option value="later">Post at a set time</option>
                  <option value="none">Generate only</option>
                </select>
                <input id="mp-oncepost" type="time" value="13:00" style="display:none;width:110px" />
                <button class="btn primary" id="mp-once-add">+ Add</button>
              </div>
              <div class="row" style="gap:6px;margin-top:6px;flex-wrap:wrap">
                <span class="muted" style="font-size:11px">Quick add:</span>
                <button class="btn small" data-quick="10">in 10 min</button>
                <button class="btn small" data-quick="30">in 30 min</button>
                <button class="btn small" data-quick="60">in 1 hour</button>
                <button class="btn small" data-quick="120">in 2 hours</button>
                <button class="btn small" data-quick="1440">tomorrow</button>
              </div>
              <div id="mp-queuelist" class="mt" style="font-size:11px;color:var(--muted)">${(d.queue || []).length ? (d.queue.length + ' run(s) scheduled — see the "Scheduled & running" list below.') : 'No one-off runs added yet.'}</div>
            </div>
          </div>
          <div class="sched-step" id="step-daily" style="${d.everyRaw === 'custom' ? '' : 'display:none'}">
            <span class="sched-num">2</span>
            <div class="sched-step-body">
              <label class="sched-label">At what time of day? (runs every day)</label>
              <input id="mp-at" type="time" value="${esc(d.at)}" />
            </div>
          </div>
          ${cfg.multiTimes ? `
          <div class="sched-step" id="step-multi" style="${d.everyRaw === 'multi' ? '' : 'display:none'}">
            <span class="sched-num">2</span>
            <div class="sched-step-body">
              <label class="sched-label">Runs every day at these times (GMT+6):</label>
              <div class="row" style="flex-wrap:wrap;gap:6px">
                ${cfg.multiTimes.map((t) => `<span class="tag green">${esc(t)}</span>`).join('')}
              </div>
            </div>
          </div>` : ''}
          <div class="sched-step" id="step-days" style="${d.everyRaw === 'days' ? '' : 'display:none'}">
            <span class="sched-num">2</span>
            <div class="sched-step-body">
              <label class="sched-label">On which days? (pick any)</label>
              <div class="day-picker">
                ${WEEKDAYS.map(([v, l]) => `<label class="day-chip"><input type="checkbox" class="mp-day" value="${v}" ${String(d.days || '').split(',').includes(v) ? 'checked' : ''} /> ${l}</label>`).join('')}
              </div>
              <label class="sched-label" style="margin-top:8px">Generate at (when it makes the piece)</label>
              <input id="mp-daysat" type="time" value="${esc(d.at)}" />
              <label class="sched-label" style="margin-top:8px">When should it be posted?</label>
              <select id="mp-dayspostmode">
                <option value="after" ${d.postMode === 'after' ? 'selected' : ''}>Right after it is made</option>
                <option value="later" ${d.postMode === 'later' ? 'selected' : ''}>At a set time</option>
                <option value="none" ${d.postMode === 'none' ? 'selected' : ''}>Only generate (don't post)</option>
              </select>
              <input id="mp-dayspost" type="time" value="${esc(d.postAt || '13:00')}" style="${d.postMode === 'later' ? '' : 'display:none'};margin-top:6px" />
            </div>
          </div>
          <div class="sched-step" id="step-post">
            <span class="sched-num">3</span>
            <div class="sched-step-body">
              <label class="sched-label">When should it be posted to Facebook?</label>
              <select id="mp-postmode">
                <option value="later" ${d.postMode === 'later' ? 'selected' : ''}>At a set time (separate from generating)</option>
                <option value="after" ${d.postMode === 'after' ? 'selected' : ''}>Right after it is made</option>
                <option value="none" ${d.postMode === 'none' ? 'selected' : ''}>Only generate (don't post)</option>
              </select>
              <input id="mp-postat" type="time" value="${esc(d.postAt || '13:00')}" style="${d.postMode === 'later' ? '' : 'display:none'};margin-top:6px" />
            </div>
          </div>
          <div id="mp-preview" class="sched-preview">${schedulePreview(d)}</div>
        </div>
        <div class="row mt">
          <button class="btn primary" id="mp-save">Save schedule</button>
          <button class="btn" id="mp-run">▶ Run once now</button>
          <button class="btn" id="mp-runs">View runs</button>
          <span class="row grow"></span>
          <button class="btn danger" id="mp-del-sched">🗑 Delete schedule</button>
        </div>
        <div id="mp-status" class="muted mt" style="font-size:11.5px;line-height:1.8">${botStatusHtml(d)}</div>
      </div>
      <div class="card mt">
        <div class="row" style="align-items:center">
          <h3 style="margin:0">📋 Scheduled &amp; running</h3>
          <span class="row grow"></span>
          <span class="muted" style="font-size:11px">generate + post timeline</span>
        </div>
        <div id="mp-upcoming" class="sched-upcoming">${upcomingHtml(d)}</div>
      </div>
      <div id="mp-live" class="card mt" style="display:${d.running ? '' : 'none'}">
        <div class="row">
          <span class="tag green">● run in progress</span>
          <span class="muted" id="mp-live-meta"></span>
          <span class="row grow"></span>
          <button class="btn danger" id="mp-stop">■ Stop run</button>
          <button class="btn" id="mp-open-session">Open session</button>
        </div>
      </div>
      <h3 class="mt">Run history</h3>
      <div id="mp-history">${botHistoryHtml(d.history)}</div>
      <h3 class="mt">${esc(cfg.galleryTitle)}</h3>
      <div id="studio-files" class="thumb-grid mt"></div>
    `
    const syncScheduleUI = () => {
      const mode = $('#mp-every').value
      const daily = document.getElementById('step-daily')
      const days = document.getElementById('step-days')
      const once = document.getElementById('step-once')
      const multi = document.getElementById('step-multi')
      const postStep = document.getElementById('step-post')
      const postMode = $('#mp-postmode')
      const postAt = document.getElementById('mp-postat')
      const daysPostMode = document.getElementById('mp-dayspostmode')
      const daysPost = document.getElementById('mp-dayspost')
      if (daily) daily.style.display = mode === 'custom' ? '' : 'none'
      if (days) days.style.display = mode === 'days' ? '' : 'none'
      if (once) once.style.display = mode === 'once' ? '' : 'none'
      if (multi) multi.style.display = mode === 'multi' ? '' : 'none'
      if (postStep) postStep.style.display = (mode === 'days' || mode === 'once') ? 'none' : ''
      const onWrap = document.getElementById('mp-on-wrap')
      if (onWrap) onWrap.style.display = mode === 'once' ? 'none' : ''
      if (postAt) postAt.style.display = postMode && postMode.value === 'later' ? '' : 'none'
      if (daysPost) daysPost.style.display = daysPostMode && daysPostMode.value === 'later' ? '' : 'none'
      const atVal = mode === 'days'
        ? (($('#mp-daysat') || {}).value || '09:00')
        : (($('#mp-at') || {}).value || '09:00')
      const postModeVal = mode === 'days'
        ? (daysPostMode ? daysPostMode.value : 'after')
        : (postMode ? postMode.value : 'after')
      const postAtVal = postModeVal === 'later'
        ? (mode === 'days' ? (($('#mp-dayspost') || {}).value || '') : (($('#mp-postat') || {}).value || ''))
        : ''
      const d = {
        everyRaw: mode,
        at: atVal,
        onceAt: (($('#mp-once') || {}).value || ''),
        postAt: postAtVal,
        postMode: postModeVal,
        days: [...document.querySelectorAll('.mp-day:checked')].map((c) => c.value).join(','),
      }
      const preview = document.getElementById('mp-preview')
      if (preview) preview.innerHTML = schedulePreview(d)
      const up = document.getElementById('mp-upcoming')
      if (up) up.innerHTML = upcomingHtml(d)
    }
    $('#mp-every').addEventListener('change', syncScheduleUI)
    $('#mp-postmode').addEventListener('change', syncScheduleUI)
    const atEl = document.getElementById('mp-at'); if (atEl) atEl.addEventListener('change', syncScheduleUI)
    const daysAtEl = document.getElementById('mp-daysat'); if (daysAtEl) daysAtEl.addEventListener('change', syncScheduleUI)
    const daysPostEl = document.getElementById('mp-dayspost'); if (daysPostEl) daysPostEl.addEventListener('change', syncScheduleUI)
    const daysPostModeEl = document.getElementById('mp-dayspostmode'); if (daysPostModeEl) daysPostModeEl.addEventListener('change', syncScheduleUI)
    const onceEl = document.getElementById('mp-once'); if (onceEl) onceEl.addEventListener('change', syncScheduleUI)
    const postEl = document.getElementById('mp-postat'); if (postEl) postEl.addEventListener('change', syncScheduleUI)
    document.querySelectorAll('.mp-day').forEach((c) => c.addEventListener('change', syncScheduleUI))

    // ---- one-off run queue (multiple scheduled runs) ----
    const oncePostModeEl = document.getElementById('mp-oncepostmode')
    const oncePostEl = document.getElementById('mp-oncepost')
    if (oncePostModeEl && oncePostEl) {
      const toggleOncePost = () => { oncePostEl.style.display = oncePostModeEl.value === 'later' ? '' : 'none' }
      oncePostModeEl.addEventListener('change', toggleOncePost)
      toggleOncePost()
    }
    async function loadQueue() {
      try { const v = await invoke('settings:get', { key: cfg.prefix + 'queue' }); const q = JSON.parse(v || '[]'); return Array.isArray(q) ? q : [] } catch { return [] }
    }
    async function saveQueue(list) {
      await invoke('settings:put', { key: cfg.prefix + 'queue', value: JSON.stringify(list) })
    }
    function repaintQueue(list) {
      const ql = document.getElementById('mp-queuelist')
      if (ql) ql.innerHTML = list.length ? (list.length + ' run(s) scheduled — see the "Scheduled & running" list below.') : 'No one-off runs added yet.'
      const up = document.getElementById('mp-upcoming')
      if (up) up.innerHTML = upcomingHtml({ ...d, queue: list })
    }
    const onceAddBtn = document.getElementById('mp-once-add')
    async function addOnceEntry(atValue) {
      const at = String(atValue || '').trim()
      if (!at || isNaN(wallToMs(at))) return toast('Pick a date & time first')
      const atMs = wallToMs(at)
      if (atMs <= Date.now()) return toast('That time is in the past — pick a future date & time')
      const pm = ($('#mp-oncepostmode') || {}).value || 'after'
      const pat = pm === 'later' ? (($('#mp-oncepost') || {}).value || '') : ''
      if (pm === 'later' && !pat) return toast('Pick the post time, or choose another post option')
      const accountId = Number($('#mp-acct').value) || 0
      if (pm !== 'none' && !accountId) return toast('Pick a Facebook account first')
      const commentCta = (($('#mp-cta') || {}).value || '').trim()
      const list = await loadQueue()
      list.push({ id: 'q' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), at, atMs, accountId, commentCta, postMode: pm, postAt: pat })
      await saveQueue(list)
      toast('One-off run added — fires at ' + msToWall(atMs) + ' (UTC' + (tzOffsetHours() >= 0 ? '+' : '') + tzOffsetHours() + ')')
      repaintQueue(list)
      if (onceEl) onceEl.value = ''
    }
    if (onceAddBtn) onceAddBtn.addEventListener('click', () => addOnceEntry(($('#mp-once') || {}).value || ''))
    document.querySelectorAll('[data-quick]').forEach((b) => b.addEventListener('click', () => {
      const mins = Number(b.dataset.quick) || 0
      const val = msToInputValue(Date.now() + mins * 60000)
      const inp = document.getElementById('mp-once')
      if (inp) inp.value = val
      addOnceEntry(val)
    }))
    const upEl = document.getElementById('mp-upcoming')
    if (upEl) upEl.addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-qdel]')
      if (!btn) return
      const list = (await loadQueue()).filter((x) => x.id !== btn.dataset.qdel)
      await saveQueue(list)
      repaintQueue(list)
      toast('Removed from schedule')
    })
    const HistoryEl = document.getElementById('mp-history')
    if (HistoryEl) HistoryEl.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-open-sess]')
      if (btn) openSessionInReport(btn.dataset.openSess)
    })
    const styleEl = document.getElementById('mp-style')
    if (styleEl) styleEl.addEventListener('change', async () => {
      await invoke('settings:put', { key: cfg.prefix + 'style', value: styleEl.value })
      const picked = presets.find((s) => String(s.id) === styleEl.value)
      toast(picked ? `Style "${picked.name}" applied — injected at run time (prompt unchanged)` : 'Style preset removed')
    })
    // Auto-fill the first-comment CTA from the selected page's brand default.
    const acctEl2 = document.getElementById('mp-acct')
    const ctaEl = document.getElementById('mp-cta')
    const brandNowEl = document.getElementById('mp-brand-now')
    const updateBrandNow = () => {
      if (!brandNowEl || !acctEl2) return
      const opt = acctEl2.options[acctEl2.selectedIndex]
      brandNowEl.textContent = (acctEl2.value && opt) ? opt.textContent.replace(/\s*✓\s*$/, '') : '—'
    }
    if (acctEl2 && ctaEl) {
      const applyDefaultCta = () => {
        const opt = acctEl2.options[acctEl2.selectedIndex]
        const def = defaultCtaFor(opt ? opt.textContent : '')
        if (def) ctaEl.value = def
        updateBrandNow()
      }
      acctEl2.addEventListener('change', applyDefaultCta)
      if (!ctaEl.value.trim()) applyDefaultCta()
      else updateBrandNow()
    }
    $('#mp-cust-pick').addEventListener('click', async () => {
      try {
        const r = await invoke('studio:pickCustom', { slug: cfg.slug, kind: $('#mp-cust-kind').value === 'video' ? 'video' : 'image' })
        if (!r || !r.ok) { if (r && r.error && r.error !== 'cancelled') toast('Failed: ' + r.error); return }
        const cur = (await invoke('settings:get', { key: cfg.prefix + 'custom_paths' })) || '[]'
        let arr = []
        try { arr = JSON.parse(cur); if (!Array.isArray(arr)) arr = [] } catch { arr = [] }
        for (const f of (r.files || [])) if (!arr.includes(f.path)) arr.push(f.path)
        await invoke('settings:put', { key: cfg.prefix + 'custom_paths', value: JSON.stringify(arr) })
        await invoke('settings:put', { key: cfg.prefix + 'custom_kind', value: r.kind || 'image' })
        toast((r.files || []).length + ' file(s) added')
        renderBotView(cfg)
      } catch (e) { toast('Failed: ' + e.message) }
    })
    document.querySelectorAll('.mp-cust-del').forEach((a) => a.addEventListener('click', async (e) => {
      e.preventDefault()
      const i = Number(a.dataset.i)
      const cur = (await invoke('settings:get', { key: cfg.prefix + 'custom_paths' })) || '[]'
      let arr = []
      try { arr = JSON.parse(cur); if (!Array.isArray(arr)) arr = [] } catch { arr = [] }
      arr.splice(i, 1)
      await invoke('settings:put', { key: cfg.prefix + 'custom_paths', value: JSON.stringify(arr) })
      renderBotView(cfg)
    }))
    $('#mp-cust-save').addEventListener('click', async () => {
      const url = $('#mp-cust-url').value.trim()
      await invoke('settings:put', { key: cfg.prefix + 'custom_kind', value: url ? 'source' : '' })
      await invoke('settings:put', { key: cfg.prefix + 'custom_url', value: url })
      toast(url ? 'Custom source set' : 'Custom source cleared')
      renderBotView(cfg)
    })
    $('#mp-cust-clear').addEventListener('click', async () => {
      for (const k of ['custom_kind', 'custom_path', 'custom_url', 'custom_paths']) await invoke('settings:put', { key: cfg.prefix + k, value: '' })
      toast('Custom content cleared')
      renderBotView(cfg)
    })
    $('#mp-save').addEventListener('click', async () => {
      const acct = Number($('#mp-acct').value) || 0
      const p = $('#mp-prompt').value.trim()
      if (!p) return toast('Write the session prompt first')
      const mode = $('#mp-every').value
      const postModeVal = mode === 'days'
        ? (($('#mp-dayspostmode') || {}).value || 'after')
        : (($('#mp-postmode') || {}).value || 'after')
      const onceVal = (($('#mp-once') || {}).value || '').trim()
      const queueNow = mode === 'once' ? await loadQueue() : []
      if (mode === 'once' && !queueNow.length) {
        return toast('Add at least one one-off run with the "+ Add" button')
      }
      const daysVal = [...document.querySelectorAll('.mp-day:checked')].map((c) => c.value).join(',')
      if (mode === 'days' && !daysVal) return toast('Pick at least one day of the week')
      const atVal = mode === 'days'
        ? (($('#mp-daysat') || {}).value || '09:00')
        : (($('#mp-at') || {}).value || '09:00')
      const postAtVal = postModeVal === 'later'
        ? (mode === 'days' ? (($('#mp-dayspost') || {}).value || '') : (($('#mp-postat') || {}).value || ''))
        : ''
      if (postModeVal === 'later' && !postAtVal) return toast('Pick the post time, or choose another post option')
      if (postModeVal !== 'none' && !acct) return toast('Pick a Facebook account first (add one in the Publish tab)')
      const enable = mode === 'once' ? false : $('#mp-on').checked
      await Promise.all([
        invoke('settings:put', { key: cfg.prefix + 'enabled', value: enable ? '1' : '0' }),
        invoke('settings:put', { key: cfg.prefix + 'prompt', value: p }),
        invoke('settings:put', { key: cfg.prefix + 'skill', value: $('#mp-skill').value }),
        invoke('settings:put', { key: cfg.prefix + 'account', value: String(acct) }),
        invoke('settings:put', { key: cfg.prefix + 'every_h', value: mode }),
        invoke('settings:put', { key: cfg.prefix + 'at', value: atVal }),
        invoke('settings:put', { key: cfg.prefix + 'days', value: daysVal }),
        invoke('settings:put', { key: cfg.prefix + 'post_mode', value: postModeVal }),
        invoke('settings:put', { key: cfg.prefix + 'post_at', value: postAtVal }),
        invoke('settings:put', { key: cfg.prefix + 'once_at', value: onceVal }),
        invoke('settings:put', { key: cfg.prefix + 'style', value: (($('#mp-style') || {}).value || '') }),
        invoke('settings:put', { key: cfg.prefix + 'assets', value: (($('#mp-assets') || {}).value || '').trim() }),
        invoke('settings:put', { key: cfg.prefix + 'contenttype', value: (($('#mp-ctype') || {}).value || '').trim() }),
        invoke('settings:put', { key: cfg.prefix + 'comment_cta', value: (($('#mp-cta') || {}).value || '').trim() }),
        invoke('settings:put', { key: cfg.prefix + 'next_run', value: '' }),
      ])
      toast(mode === 'once' ? `Saved — ${queueNow.length} one-off run(s) queued` : (postModeVal === 'none' ? 'Saved — generate only (will not post)' : ($('#mp-on').checked ? 'Schedule saved — next run is set from now' : 'Saved (scheduler off)')))
      refreshSchedBadge()
      renderBotView(cfg)
    })
    $('#mp-run').addEventListener('click', async () => {
      const acct = Number($('#mp-acct').value) || 0
      const p = $('#mp-prompt').value.trim()
      if (!p) return toast('Write the session prompt first')
      const mode = $('#mp-every').value
      const postModeVal = mode === 'days'
        ? (($('#mp-dayspostmode') || {}).value || 'after')
        : (($('#mp-postmode') || {}).value || 'after')
      const postAtVal = postModeVal === 'later'
        ? (mode === 'days' ? (($('#mp-dayspost') || {}).value || '') : (($('#mp-postat') || {}).value || ''))
        : ''
      if (postModeVal === 'later' && !postAtVal) return toast('Pick the post time, or choose another post option')
      if (postModeVal !== 'none' && !acct) return toast('Pick the Facebook page first (+ Save)')
      const atVal = mode === 'days'
        ? (($('#mp-daysat') || {}).value || '09:00')
        : (($('#mp-at') || {}).value || '09:00')
      await Promise.all([
        invoke('settings:put', { key: cfg.prefix + 'account', value: String(acct) }),
        invoke('settings:put', { key: cfg.prefix + 'prompt', value: p }),
        invoke('settings:put', { key: cfg.prefix + 'skill', value: $('#mp-skill').value }),
        invoke('settings:put', { key: cfg.prefix + 'every_h', value: mode }),
        invoke('settings:put', { key: cfg.prefix + 'at', value: atVal }),
        invoke('settings:put', { key: cfg.prefix + 'days', value: [...document.querySelectorAll('.mp-day:checked')].map((c) => c.value).join(',') }),
        invoke('settings:put', { key: cfg.prefix + 'post_mode', value: postModeVal }),
        invoke('settings:put', { key: cfg.prefix + 'post_at', value: postAtVal }),
        invoke('settings:put', { key: cfg.prefix + 'once_at', value: (($('#mp-once') || {}).value || '') }),
        invoke('settings:put', { key: cfg.prefix + 'style', value: (($('#mp-style') || {}).value || '') }),
        invoke('settings:put', { key: cfg.prefix + 'assets', value: (($('#mp-assets') || {}).value || '').trim() }),
        invoke('settings:put', { key: cfg.prefix + 'contenttype', value: (($('#mp-ctype') || {}).value || '').trim() }),
        invoke('settings:put', { key: cfg.prefix + 'comment_cta', value: (($('#mp-cta') || {}).value || '').trim() }),
        invoke('settings:put', { key: cfg.prefix + 'runnow', value: '1' }),
      ])
      toast(postModeVal === 'none' ? 'Run queued — generate only (will not post)' : (postModeVal === 'later' ? `Run queued — will post at ${postAtVal}` : 'Run queued — will post as soon as it is made'))
      refreshSchedBadge()
      refreshBotStatus(cfg)
    })
    $('#mp-runs').addEventListener('click', () => {
      const projectId = info ? info.projectId : null
      if (projectId) {
        sessState.projectId = projectId
        setView('report')
        const sel = $('#sn-proj')
        if (sel) sel.value = String(projectId)
      } else setView('report')
    })
    const delSchedBtn = document.getElementById('mp-del-sched')
    if (delSchedBtn) delSchedBtn.addEventListener('click', async () => {
      const ok = confirm('Delete this schedule?\n\nThis clears the recurring schedule AND all queued one-off runs for this bot (nothing already rendered or posted is removed).')
      if (!ok) return
      await Promise.all([
        invoke('settings:put', { key: cfg.prefix + 'enabled', value: '0' }),
        invoke('settings:put', { key: cfg.prefix + 'next_run', value: '' }),
        invoke('settings:put', { key: cfg.prefix + 'once_at', value: '' }),
        invoke('settings:put', { key: cfg.prefix + 'queue', value: '[]' }),
        invoke('settings:put', { key: cfg.prefix + 'post_at', value: '' }),
        invoke('settings:put', { key: cfg.prefix + 'post_mode', value: 'after' }),
        invoke('settings:put', { key: cfg.prefix + 'days', value: '' }),
      ])
      toast('Schedule deleted')
      refreshSchedBadge()
      renderBotView(cfg)
    })
    $('#mp-stop').addEventListener('click', async () => {
      const running = (await invoke('settings:get', { key: cfg.prefix + 'running' }))
      const ids = (running || '').split(',').filter(Boolean).map(Number)
      await Promise.all(ids.map((id) => invoke('autopilot:stop', { sessionId: id })))
      toast(ids.length ? `Stopping ${ids.length} run(s)` : 'Stop requested')
      refreshBotStatus(cfg)
    })
    $('#mp-open-session').addEventListener('click', function () {
      const running = (this.dataset.run || '0')
      if (!running) return
      sessState.desiredSelect = Number(running)
      setView('report')
    })
    await refreshGenericGallery(cfg.galleryIpc)
    clearInterval(window.__sfTimer)
    window.__sfTimer = setInterval(() => { if (document.querySelector('#studio-files')) refreshGenericGallery(cfg.galleryIpc) }, 10000)
    refreshBotStatus(cfg)
  }

  function schedulePreview(d) {
    const mode = d.everyRaw || 'custom'
    const postTime = d.postAt
    let when = ''
    if (mode === 'once') {
      if (d.onceAt && !isNaN(wallToMs(d.onceAt))) {
        const tms = wallToMs(d.onceAt)
        const isPast = tms <= Date.now()
        when = `It will run <b>once</b> at <b>${esc(msToWall(tms))}</b> (GMT+6).`
        if (isPast) {
          when += ` <span style="color:var(--amber)">⚠ that is ${esc(msToWall(tms))} — already past (now ${esc(msToWall(Date.now()))}). Pick a later time or a future date.</span>`
        }
      } else {
        when = 'It will run <b>once</b> at the date & time you pick.'
      }
    } else if (mode === 'days') {
      const names = (String(d.days || '').split(',').filter(Boolean)
        .map((n) => (WEEKDAYS.find(([v]) => v === n) || [, n])[1])).join(', ')
      when = `It will make a new piece on <b>${esc(names || 'every day')}</b> at <b>${esc(d.at || '09:00')}</b>.`
    } else if (mode === 'custom') {
      when = `It will make a new piece <b>every day at ${esc(d.at || '09:00')}</b>.`
    } else if (mode === 'multi') {
      when = `It will run <b>every day at ${esc(MEME_MULTI_TIMES.join(', '))}</b> (4 times).`
    } else {
      const label = (MEME_EVERY.find(([v]) => v === mode) || [, 'every few hours'])[1]
      when = `It will make a new piece <b>${esc(String(label).toLowerCase())}</b>.`
    }
    const post = d.postMode === 'none'
      ? ' It will <b>only generate — it will not be posted</b>.'
      : (postTime
        ? ` It will be <b>posted to Facebook at ${esc(postTime)}</b>.`
        : ' It will be <b>posted to Facebook right after it is made</b>.')
    return `<b>In plain words:</b> ${when}${post}`
  }

  function computeUpcoming(d, count = 5) {
    const mode = d.everyRaw || 'custom'
    const postTime = d.postAt
    const out = []
    const off = tzOffsetHours() * 3600000
    const atMatch = String(d.at || '09:00').match(/^(\d{1,2}):(\d{2})$/)
    const hh = atMatch ? Number(atMatch[1]) : 9
    const mm = atMatch ? Number(atMatch[2]) : 0
    const postAt = (baseMs) => {
      if (!postTime) return null
      const pm = String(postTime).match(/^(\d{1,2}):(\d{2})$/)
      if (!pm) return null
      const s = new Date(baseMs + off)
      let t = Date.UTC(s.getUTCFullYear(), s.getUTCMonth(), s.getUTCDate(), Number(pm[1]), Number(pm[2])) - off
      if (t <= baseMs) t += 24 * 3600000
      return new Date(t)
    }
    if (mode === 'once') {
      if (!d.onceAt) return []
      const t = wallToMs(d.onceAt)
      if (isNaN(t) || t <= Date.now()) return []
      out.push({ gen: new Date(t), post: postAt(t) })
      return out
    }
    const nowShift = new Date(Date.now() + off)
    if (mode === 'days') {
      const list = String(d.days || '').split(',').map(Number).filter((n) => n >= 0 && n <= 6)
      const days = list.length ? list : [0, 1, 2, 3, 4, 5, 6]
      let curMs = Date.UTC(nowShift.getUTCFullYear(), nowShift.getUTCMonth(), nowShift.getUTCDate(), hh, mm) - off
      let guard = 0
      while (out.length < count && guard < 400) {
        const shifted = new Date(curMs + off)
        if (curMs > Date.now() && days.includes(shifted.getUTCDay())) out.push({ gen: new Date(curMs), post: postAt(curMs) })
        curMs += 24 * 3600000
        guard++
      }
      return out
    }
    if (mode === 'custom') {
      let curMs = Date.UTC(nowShift.getUTCFullYear(), nowShift.getUTCMonth(), nowShift.getUTCDate(), hh, mm) - off
      if (curMs <= Date.now()) curMs += 24 * 3600000
      for (let i = 0; i < count; i++) { out.push({ gen: new Date(curMs), post: postAt(curMs) }); curMs += 24 * 3600000 }
      return out
    }
    if (mode === 'multi') {
      const times = MEME_MULTI_TIMES
      const all = []
      for (let dayOff = 0; dayOff < 2; dayOff++) {
        for (const t of times) {
          const m = String(t).match(/^(\d{1,2}):(\d{2})$/)
          if (!m) continue
          const cand = Date.UTC(nowShift.getUTCFullYear(), nowShift.getUTCMonth(), nowShift.getUTCDate() + dayOff, Number(m[1]), Number(m[2])) - off
          if (cand > Date.now()) all.push(cand)
        }
      }
      all.sort((a, b) => a - b)
      for (const ms of all.slice(0, count)) out.push({ gen: new Date(ms), post: postAt(ms) })
      return out
    }
    const every = Number(mode) || 6
    let curMs = Date.now() + every * 3600000
    for (let i = 0; i < count; i++) { out.push({ gen: new Date(curMs), post: postAt(curMs) }); curMs += every * 3600000 }
    return out
  }

  function pageNameFor(d, accountId) {
    const a = (d.accounts || []).find((x) => Number(x.id) === Number(accountId))
    return a ? (a.page_name || a.page_id) : ''
  }
  function inAgo(ms) {
    if (!ms) return ''
    const diff = ms - Date.now()
    if (diff <= 0) return 'due now'
    const h = Math.floor(diff / 3600000)
    const m = Math.floor((diff % 3600000) / 60000)
    return h >= 1 ? `in ${h}h ${m}m` : `in ${m}m`
  }
  const TZ_OFFSET = 6 // hardcoded GMT+6
  function tzOffsetHours() {
    return TZ_OFFSET
  }
  // Interpret a datetime-local wall-clock string ("YYYY-MM-DDTHH:MM") in the user's timezone → epoch ms
  function wallToMs(wall) {
    const m = String(wall || '').match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/)
    if (!m) return NaN
    return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) - tzOffsetHours() * 3600000
  }
  function msToWall(ms) {
    const d = new Date(Number(ms) + tzOffsetHours() * 3600000)
    if (isNaN(d.getTime())) return '—'
    const p = (n) => String(n).padStart(2, '0')
    return `${d.getUTCMonth() + 1}/${d.getUTCDate()}/${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`
  }
  function msToInputValue(ms) {
    const d = new Date(Number(ms) + tzOffsetHours() * 3600000)
    const p = (n) => String(n).padStart(2, '0')
    return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}T${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`
  }
  function clockMinusHours(clock, h) {
    const m = String(clock || '').match(/^(\d{1,2}):(\d{2})$/)
    if (!m) return clock
    const d = new Date(Date.UTC(2000, 0, 1, Number(m[1]), Number(m[2])))
    d.setUTCHours(d.getUTCHours() - h)
    const p = (n) => String(n).padStart(2, '0')
    return `${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`
  }
  function fmt24(dt) {
    const d = dt instanceof Date ? dt : new Date(dt)
    if (isNaN(d.getTime())) return '—'
    const p = (n) => String(n).padStart(2, '0')
    return `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`
  }

  function queueListHtml(d) {
    const q = (d.queue || []).slice().sort((a, b) => new Date(a.at) - new Date(b.at))
    if (!q.length) return '<div class="muted" style="font-size:11px">No one-off runs added yet.</div>'
    return q.map((e) => {
      const page = pageNameFor(d, e.accountId)
      return `
      <div class="sched-up-row">
        <span class="sched-up-idx">•</span>
        <span class="sched-up-main">Generate: <b>${esc(msToWall(e.atMs || wallToMs(e.at)))}</b> <span class="muted">(24h · ${esc(inAgo(e.atMs || new Date(e.at).getTime()))})</span>${page ? ' · page: <b>' + esc(page) + '</b>' : ''}</span>
        <span class="sched-up-post">${e.postMode === 'none' ? 'Post: <b>not posted</b>' : (e.postMode === 'later' ? 'Post at: <b>' + esc(e.postAt || '—') + '</b>' : 'Post: <b>right after</b>')}</span>
        <button class="btn small danger" data-qdel="${esc(e.id)}">🗑 delete</button>
      </div>`
    }).join('')
  }

  function upcomingHtml(d) {
    const rows = computeUpcoming(d, 5)
    const fmt = (x) => (x ? msToWall(x.getTime ? x.getTime() : new Date(x).getTime()) : '—')
    const none = d.postMode === 'none'
    const running = (d.running || [])
    const queue = (d.queue || []).slice().sort((a, b) => new Date(a.at) - new Date(b.at))
    let html = '<div class="sched-upcoming-title">Upcoming runs</div>'
    let idx = 1
    for (const sid of running) {
      html += `
      <div class="sched-up-row running">
        <span class="sched-up-idx run">●</span>
        <span class="sched-up-main"><span class="tag green">running now</span> session #${sid}</span>
        <span class="sched-up-post">started ${esc(d.runningAt ? msToWall(new Date(d.runningAt).getTime()) : '—')}</span>
      </div>`
      idx++
    }
    // Group queued one-off runs by the page they will post to.
    const groups = new Map()
    for (const e of queue) {
      const page = pageNameFor(d, e.accountId) || '(no page selected)'
      if (!groups.has(page)) groups.set(page, [])
      groups.get(page).push(e)
    }
    for (const [page, items] of groups) {
      html += `<div class="sched-group-title">📄 ${esc(page)} <span class="muted">· ${items.length} scheduled</span></div>`
      for (const e of items) {
        html += `
      <div class="sched-up-row">
        <span class="sched-up-idx">${idx++}</span>
        <span class="sched-up-main">Generate: <b>${esc(msToWall(e.atMs || wallToMs(e.at)))}</b> <span class="muted">(24h · ${esc(inAgo(e.atMs || wallToMs(e.at)))})</span></span>
        <span class="sched-up-post">${e.postMode === 'none' ? 'Post: <b>not posted</b>' : (e.postMode === 'later' ? 'Post at: <b>' + esc(e.postAt || '—') + '</b>' : 'Post: <b>right after</b>')}</span>
        <button class="btn small danger" data-qdel="${esc(e.id)}">🗑 delete</button>
      </div>`
      }
    }
    if (!rows.length && !running.length && !queue.length) {
      const pastOnce = d.everyRaw === 'once' && d.onceAt && wallToMs(d.onceAt) <= Date.now()
      const msg = pastOnce
        ? 'This one-off run already passed — pick a new date & time and press Save.'
        : (!d.enabled ? 'Scheduler is off — turn on "scheduler on" and press Save to schedule runs.' : 'Nothing scheduled yet — set a time above and press Save.')
      return html + `<div class="muted" style="font-size:11.5px">${msg}</div>`
    }
    if (rows.length) {
      const rpage = pageNameFor(d, d.acctVal)
      html += `<div class="sched-group-title">🔁 Recurring${rpage ? ' <span class="muted">· ' + esc(rpage) + '</span>' : ''}</div>`
      html += rows.map((r) => `
      <div class="sched-up-row">
        <span class="sched-up-idx">${idx++}</span>
        <span class="sched-up-main">Generate: <b>${esc(fmt(r.gen))}</b></span>
        <span class="sched-up-post">${none ? 'Post: <b>not posted</b>' : (r.post ? 'Post: <b>' + esc(fmt(r.post)) + '</b>' : 'Post: <b>right after</b>')}</span>
      </div>`).join('')
    }
    return html
  }

  function botStatusHtml(d) {
    const fmt = (iso) => (iso ? msToWall(new Date(iso).getTime()) : '—')
    let html = ''
    if (d.running && d.running.length) {
      const label = d.running.length === 1 ? `session #${d.running[0]}` : `${d.running.length} runs (sessions ${d.running.join(', ')})`
      html += `<span style="color:var(--green)">● ${label} running since ${fmt(d.runningAt)}</span><br/>`
    }
    const cadence = d.everyRaw === 'custom'
      ? `daily at <b>${esc(d.at)}</b>`
      : d.everyRaw === 'multi' ? `<b>${esc(MEME_MULTI_TIMES.join(' · '))}</b>`
      : MEME_EVERY.find(([v]) => v === d.everyRaw) ? `<b>${MEME_EVERY.find(([v]) => v === d.everyRaw)[1]}</b>` : '—'
    const postPart = d.postMode === 'none'
      ? ' · <b>generate only (not posted)</b>'
      : (d.postAt ? ` · post at <b>${esc(d.postAt)}</b>` : ' · posts after generating')
    html += d.enabled
      ? `<span class="tag green">scheduled</span> cadence: ${cadence} · next run: <b>${fmt(d.nextRun)}</b>${postPart}`
      : '<span class="tag gray">scheduler off</span>'
    const pageName = pageNameFor(d, d.acctVal)
    if (pageName) html += `<br/>page: <b>${esc(pageName)}</b>`
    if (d.lastRun) {
      html += `<br/>last run: <b>${fmt(d.lastRun)}</b>`
      if (d.lastPost) html += ` · <a href="${esc(d.lastPost)}" target="_blank">${esc(d.lastPost)}</a>`
      if (d.lastErr) html += ` · <span style="color:var(--red)">${esc(d.lastErr)}</span>`
    } else {
      html += `<br/>last run: <span class="muted">— never run yet —</span>`
    }
    if (d.cfg.showRotation && d.actor) html += `<br/>🎬 rotation: <b>${esc(String(d.actor).split(' (')[0])}</b> · clips used in last 14 days (no-reuse): ${d.usedCount}`
    return html
  }

  function openSessionInReport(sessionId) {
    if (!sessionId) return setView('report')
    sessState.desiredSelect = Number(sessionId)
    setView('report')
  }

  function botHistoryHtml(history) {
    if (!history.length) return '<div class="empty">No runs yet — save the schedule or press ▶ Run once now. Every run is recorded here with its post link.</div>'
    const total = history.length
    return `<div class="ms-list mt">${history.slice(0, 12).map((h, i) => {
      const n = total - i
      const state = h.ok ? '<span class="tag green">posted</span>' : (h.ok === false ? '<span class="tag red">no post</span>' : '<span class="tag gray">in progress</span>')
      return `
      <div class="ms-row">
        <span class="sched-up-idx">${n}</span>
        <div class="ms-info">
          <b>${esc(h.reason || 'run')} · ${ago(h.ts)} ${state}</b>
          <span>${fmtFull(h.ts)}${h.sessionId ? ` · session #${h.sessionId}` : ''}${h.renderPath ? ' · made: ' + esc(String(h.renderPath).split(/[\\/]/).pop()) : ''}${h.error ? ' · ' + esc(h.error) : ''}${h.post ? ' · <a href="' + esc(h.post) + '" target="_blank">' + esc(h.post) + '</a>' : ''}</span>
        </div>
        ${h.sessionId ? `<button class="btn small" data-open-sess="${h.sessionId}">open</button>` : ''}
        ${h.post ? `<a class="btn small" href="${esc(h.post)}" target="_blank">view</a>` : ''}
      </div>`}).join('')}</div>`
  }

  async function refreshBotStatus(cfg) {
    const st = document.getElementById('mp-status')
    const live = document.getElementById('mp-live')
    if (!st) return
    const d = await botData(cfg)
    st.innerHTML = botStatusHtml(d)
    if (live) {
      live.style.display = (d.running && d.running.length) ? '' : 'none'
      const meta = document.getElementById('mp-live-meta')
      if (meta && d.running && d.running.length) meta.textContent = d.running.length === 1
        ? 'session #' + d.running[0] + ' · started ' + ago(d.runningAt)
        : d.running.length + ' runs in progress (sessions ' + d.running.join(', ') + ') · since ' + ago(d.runningAt)
      const openBtn = document.getElementById('mp-open-session')
      if (openBtn) openBtn.dataset.run = d.running && d.running.length ? String(d.running[0]) : '0'
    }
    const hist = document.getElementById('mp-history')
    if (hist) hist.innerHTML = botHistoryHtml(d.history)
    const up = document.getElementById('mp-upcoming')
    if (up) up.innerHTML = upcomingHtml(d)
  }

  function chatBubble(m) {
    if (m.role === 'user') {
      return `<div class="chat-msg from"><div class="chat-bubble">${esc(m.text)}</div></div>`
    }
    return `<div class="chat-msg"><div class="chat-bubble ai"><div class="chat-bubble-title">🤖 assistant</div>${esc(m.text)}</div></div>`
  }

  function appendChat(role, text) {
    const log = $('#chat-log')
    if (!log) return
    log.insertAdjacentHTML('beforeend', chatBubble({ role, text }))
    log.scrollTop = log.scrollHeight
  }

  async function saveChatHistory() {
    await invoke('settings:put', { key: 'meme_chat_history', value: JSON.stringify(studioChat.history.slice(-60)) })
  }

  async function sendChat() {
    const input = $('#chat-input')
    const msg = (input && input.value) || ''
    if (!msg.trim() || studioChat.running) return toast(studioChat.running ? 'Assistant is busy — wait' : 'Type something')
    const acctEl = $('#chat-acct')
    const fbAccountId = acctEl && acctEl.value ? Number(acctEl.value) : null
    input.value = ''
    studioChat.history.push({ role: 'user', text: msg.trim() })
    saveChatHistory()
    appendChat('user', msg.trim())
    const first = !studioChat.agentId
    const block = skillsBlock(studioChat.skills)
    let prompt
    if (first) prompt = `${studioSystem()}\n\n${block ? block + '\n\n' : ''}--- user request ---\n${msg.trim()}`
    else prompt = block ? block + '\n\n---\n\n' + msg.trim() : msg.trim()
    studioChat.running = true
    renderChatState()
    const r = await invoke('autopilot:run', { projectId: studioChat.projectId, tool: 'claude', prompt, skipPerms: true, fbAccountId })
    if (!r || !r.sessionId) {
      studioChat.running = false
      toast('Could not start the assistant')
      renderChatState()
      return
    }
    studioChat.sessionId = r.sessionId
    appendChat('assistant', '')
    studioChat.bubble = $('#chat-log .chat-bubble.ai:last-child')
    if (studioChat.bubble) studioChat.bubble.textContent = '…'
  }

  function renderChatState() {
    const el = $('#chat-state')
    if (!el) return
    el.textContent = studioChat.running ? '🤖 working…' : ''
  }

  async function refreshGenericGallery(ipc) {
    const wrap = $('#studio-files')
    if (!wrap) return
    let files = []
    try { files = await invoke(ipc) } catch {}
    wrap.innerHTML = files.map((f) => `
      <div class="output-card sf-card">
        <div class="pv">${/\.(png|jpe?g|webp)$/i.test(f.path) ? `<img src="file://${encodeURI(f.path)}" />` : `<video src="file://${encodeURI(f.path)}" controls preload="metadata"></video>`}</div>
        <div class="meta">
          <b>${esc(f.name)}</b>
          <div class="mt row">
            <button class="btn small" data-rv="${esc(f.path)}">Reveal</button>
          </div>
        </div>
      </div>`).join('') || '<div class="empty">Nothing rendered yet — runs land here.</div>'
    wrap.querySelectorAll('[data-rv]').forEach((b) => b.addEventListener('click', () => invoke('meme:reveal', { path: b.dataset.rv })))
  }

  async function refreshStudioFiles(quiet) { return refreshGenericGallery('memes:studioFiles') }

  function memeCard(m) {
    const ok = m.status === 'downloaded' && m.local_path
    const isAd = m.status === 'ad'
    const pv = ok
      ? `<video src="file://${encodeURI(m.local_path)}" controls preload="metadata"></video>`
      : isAd
        ? `<span class="muted">⛔ ad — ${esc(String(m.error || '').slice(0, 70))}</span>`
        : `<span class="muted">${m.status === 'failed' ? '✖ failed — ' + esc(String(m.error || '').slice(0, 60)) : 'waiting; ' + classifyLabel(m)}</span>`
    const st = ok ? '<span class="tag green">downloaded</span>' : isAd ? '<span class="tag red">⛔ ad</span>' : m.status === 'failed' ? '<span class="tag red">failed</span>' : '<span class="tag gray">new</span>'
    return `<div class="output-card">
      <div class="pv">${pv}</div>
      <div class="meta">
        <b title="${esc(m.source_url)}">${esc(m.title || m.source_url)}</b>
        <span>${esc(m.niche || '—')} ${st}</span>
        <span>${m.duration ? m.duration.toFixed(1) + 's' : ''} ${m.size ? '· ' + (m.size / 1048576).toFixed(1) + ' MB' : ''}</span>
        <div class="mt">
          ${isAd
            ? `<button class="btn small mw" data-mw="unflag" data-id="${m.id}">↺ Not an ad</button>`
            : `<button class="btn small mw" data-mw="dl" data-id="${m.id}">Download</button>
               ${ok ? `<button class="btn small mw" data-mw="reveal" data-id="${m.id}">Reveal</button>` : ''}
               <button class="btn small mw" data-mw="flag" data-id="${m.id}">⛔ Ad</button>`}
          <button class="btn small danger mw" data-mw="del" data-id="${m.id}">✕</button>
        </div>
      </div>
    </div>`
  }

  function classifyLabel(m) {
    if (/media\.giphy\.com|i\.giphy\.com/i.test(m.source_url)) return 'GIPHY'
    if (/\.(mp4|webm|mov|m4v|mkv)(\?|$)/i.test(m.source_url)) return 'direct'
    return 'page (needs browser)'
  }

  async function renderIdeas() {
    const ideas = await invoke('ideas:list')
    const feeds = await invoke('feeds:list')
    main.innerHTML = `
      <h1 class="page-title">Idea Pool</h1>
      <div class="page-sub">Scrape any URL (article/page) or feed RSS sources into a searchable pool. Send ideas to a project as briefs.</div>
      <div class="card">
        <div class="row">
          <input class="grow" id="idea-url" type="url" placeholder="https://any page, article or .rss/.xml feed" />
          <button class="btn primary" id="idea-scrape">Scrape</button>
        </div>
        <div id="idea-status" class="muted mt"></div>
        <div class="hr"></div>
        <div class="row">
          <input class="grow" id="feed-url" type="url" placeholder="RSS feed URL to watch (e.g. product changelog feed)" />
          <input id="feed-label" type="text" placeholder="Label" style="width:160px" />
          <button class="btn" id="feed-add">Add feed</button>
          <button class="btn" id="feed-poll">Poll all feeds now</button>
        </div>
        ${feeds.map((f, i) => `<div class="muted" style="margin-top:6px">📰 ${esc(f.label)} <button class="btn small" data-feed-del="${i}">x</button></div>`).join('') || ''}
      </div>
      <div class="card mt">
        <table class="crud">
          <thead><tr><th>Title</th><th>Type</th><th>Age</th><th>Send to project</th><th></th></tr></thead>
          <tbody>${ideas.map(ideaRow).join('') || '<tr><td colspan="5"><div class="empty">Idea pool is empty — scrape something above.</div></td></tr>'}</tbody>
        </table>
      </div>
    `
    $('#idea-scrape').addEventListener('click', scrapeUrl)
    $('#idea-url').addEventListener('keydown', (e) => { if (e.key === 'Enter') scrapeUrl() })
    $('#feed-add').addEventListener('click', async () => {
      const url = $('#feed-url').value.trim()
      if (!url) return toast('Enter feed URL')
      await invoke('feeds:add', { url, label: $('#feed-label').value.trim() })
      toast('Feed added')
      renderIdeas()
    })
    $('#feed-poll').addEventListener('click', async () => {
      toast('Polling feeds…')
      const results = await invoke('feeds:pollAll')
      const ok = results.filter((r) => r.ok).length
      toast(`Polled ${results.length} feed(s), ${ok} OK — imported ${results.reduce((a, r) => a + (r.count || 0), 0)} idea(s)`)
      renderIdeas()
    })
    document.querySelectorAll('[data-feed-del]').forEach((b) =>
      b.addEventListener('click', async () => { await invoke('feeds:remove', { index: Number(b.dataset.feedDel) }); renderIdeas() }),
    )
    document.querySelectorAll('button.idx').forEach((b) =>
      b.addEventListener('click', async () => {
        const id = Number(b.dataset.id)
        if (b.dataset.idx === 'del') { await invoke('ideas:delete', { id }); renderIdeas(); return }
        const pid = Number(b.dataset.pid)
        if (!pid) return toast('Create a project first')
        await invoke('ideas:toBrief', { ideaId: id, projectId: pid })
        toast('Brief created in project')
        renderIdeas()
      }),
    )
  }

  async function scrapeUrl() {
    const url = $('#idea-url').value.trim()
    if (!url) return toast('Enter a URL')
    $('#idea-status').textContent = 'Scraping…'
    try {
      const r = await invoke('ideas:scrape', { url })
      $('#idea-status').textContent = r.type === 'rss' ? `Imported ${r.count} item(s).` : `Scraped "${r.idea?.title || 'idea'}".`
      renderIdeas()
    } catch (e) {
      $('#idea-status').textContent = 'Failed: ' + (e.message || e)
    }
  }

  function ideaRow(i) {
    const opts = state.projects.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('')
    return `<tr>
      <td><span class="title">${esc(i.title)}</span><br/><span class="muted">${esc((i.excerpt || '').slice(0, 140))}</span></td>
      <td><span class="tag gray">${esc(i.type)}</span></td>
      <td class="muted">${ago(i.created_at)}</td>
      <td><select data-pid for="${i.id}"><option value="">— choose project —</option>${opts}</select>
          <button class="btn small idx" data-idx="brief" data-id="${i.id}">→ Brief</button></td>
      <td><button class="btn small danger idx" data-idx="del" data-id="${i.id}">✕</button></td>
    </tr>`
  }

  async function renderAssets() {
    const assets = await invoke('assets:list')
    main.innerHTML = `
      <h1 class="page-title">Brand Assets</h1>
      <div class="page-sub">Drop files into <code>assets/</code> inside the app folder — markdown is injected into agent prompts as content, images/audio as paths.</div>
      <div class="row">
        <button class="btn" id="asset-refresh">Rescan now</button>
        <button class="btn" id="asset-open">Open assets folder</button>
      </div>
      <div class="card mt">
        <table class="crud">
          <thead><tr><th>File</th><th>Kind</th><th>Included in prompts</th><th>Size</th><th></th></tr></thead>
          <tbody>${assets.map(assetRow).join('') || '<tr><td colspan="5"><div class="empty">No assets yet — drop your brand md / images in the assets folder.</div></td></tr>'}</tbody>
        </table>
      </div>
    `
    $('#asset-refresh').addEventListener('click', async () => { await invoke('assets:refresh'); renderAssets() })
    $('#asset-open').addEventListener('click', () => invoke('assets:openDir'))
    document.querySelectorAll('button.ast').forEach((b) =>
      b.addEventListener('click', async () => {
        const id = Number(b.dataset.id)
        if (b.dataset.ast === 'tog') { await invoke('assets:toggle', { id }); renderAssets(); return }
        await invoke('asset:reveal', { path: b.dataset.path })
      }),
    )
  }

  function assetRow(a) {
    return `<tr>
      <td><span class="title">${esc(a.name)}</span></td>
      <td><span class="tag gray">${esc(a.kind)}</span></td>
      <td>${a.include_prompt ? '<span class="tag green">on</span>' : '<span class="tag red">off</span>'}</td>
      <td class="muted">${(a.size / 1024).toFixed(1)} KB</td>
      <td>
        <button class="btn small ast" data-ast="tog" data-id="${a.id}">${a.include_prompt ? 'Exclude' : 'Include'}</button>
        <button class="btn small ast" data-ast="reveal" data-id="${a.id}" data-path="${esc(a.path)}">Reveal</button>
      </td>
    </tr>`
  }

  async function renderActivity() {
    const activities = await invoke('activities:list', { limit: 400 })
    main.innerHTML = `
      <h1 class="page-title">Activity</h1>
      <div class="page-sub">Everything the harness did: scrapes, briefs, sessions, autopilot runs, file events.</div>
      <div class="card">
        <div class="log-view" style="height:60vh">${renderActivityLines1(activities)}</div>
        <button class="btn danger small mt" id="clear-act">Clear log</button>
      </div>
    `
    $('#clear-act').addEventListener('click', async () => { await invoke('activities:clear'); renderActivity() })
  }

  function renderActivityLines1(rows) {
    if (!rows.length) return '<span class="t">Nothing yet.</span>'
    return rows
      .map((a) => `<div style="margin:2px 0"><span class="t">[${ago(a.ts)}]</span><br/><span class="${a.kind}">${esc(a.message)}</span></div>`)
      .join('')
  }

  async function renderWeekly() {
    let accounts = []
    try { accounts = await invoke('fb:list') } catch { accounts = [] }
    const postTime = (await invoke('settings:get', { key: 'weekly_post_time' })) || '17:00'
    let matrix = {}
    try { matrix = JSON.parse((await invoke('settings:get', { key: 'weekly_gen_matrix' })) || '{}') } catch { matrix = {} }
    const brandIds = accounts.filter((a) => brandMatches(a.page_name)).map((a) => Number(a.id))
    let selIds
    try { selIds = JSON.parse((await invoke('settings:get', { key: 'weekly_pages' })) || 'null') } catch { selIds = null }
    if (!Array.isArray(selIds)) selIds = brandIds.length ? brandIds : accounts.map((a) => Number(a.id))
    const genFor = (day, aid) => matrix[day + ':' + aid] || clockMinusHours(postTime, 3)
    let styleMap = {}
    try { styleMap = JSON.parse((await invoke('settings:get', { key: 'weekly_styles' })) || '{}') } catch { styleMap = {} }
    const styleFor = (day) => styleMap[String(day)] || ((WEEKLY_PLAN.find((p) => p.day === day) || {}).style || '')
    const days = WEEKLY_PLAN.filter((p) => p.bot)

    const buildMatrix = () => {
      const checked = [...document.querySelectorAll('.wk-page:checked')].map((c) => Number(c.value))
      const pages = accounts.filter((a) => checked.includes(Number(a.id)))
      const el = document.getElementById('wk-matrix')
      if (!el) return
      if (!pages.length) { el.innerHTML = '<div class="muted" style="font-size:11.5px">Select at least one page above.</div>'; return }
      el.innerHTML = `<table class="tbl">
        <thead><tr><th>Day</th><th>Post</th>${pages.map((a) => `<th>${esc(a.page_name || a.page_id)}</th>`).join('')}</tr></thead>
        <tbody>
          ${days.map((p) => `<tr>
            <td>${WEEKDAY_LABELS[p.day]}<br/><span class="muted" style="font-size:10px">${p.bot === 'video' ? 'Video' : 'Static'} · ${esc(ctypeLabel(p.ctype))}</span>${p.bot === 'video' ? `<br/><select class="wk-style" data-day="${p.day}" title="Video animation style">${STYLE_PRESETS.map((s) => `<option value="${s.id}" ${styleFor(p.day) === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select>` : ''}</td>
            <td>${esc(postTime)}</td>
            ${pages.map((a) => `<td><input class="wk-gen" data-day="${p.day}" data-account="${a.id}" type="time" value="${esc(genFor(p.day, a.id))}" /></td>`).join('')}
          </tr>`).join('')}
        </tbody>
      </table>`
    }

    main.innerHTML = `
      <h1 class="page-title">🗓️ Weekly Schedule</h1>
      <div class="page-sub">One coordinated weekly plan — posting time is the same for all, but each page generates at its own time each day.</div>
      <div class="card">
        <div class="row" style="align-items:center;flex-wrap:wrap;gap:12px">
          <span class="muted">Posting time (same for all pages):</span>
          <input id="wk-time" type="time" value="${esc(postTime)}" />
          <span class="muted">Timezone: <b>GMT+6 (Asia/Dhaka)</b></span>
        </div>
        <div class="muted mt" style="font-size:11px">Each cell below = that page's <b>generate time</b> for that day (defaults 3h before posting). Change any cell freely.</div>
      </div>
      <div class="card mt">
        <div class="row" style="align-items:center">
          <h3 style="margin:0">Pages <span class="muted" style="font-weight:400;font-size:11px">— add or remove pages</span></h3>
          <span class="row grow"></span>
          <span class="muted" id="wk-verify-summary" style="font-size:11px"></span>
          <button class="btn" id="wk-verify-all">✓ Verify all pages</button>
        </div>
        <div class="row mt" style="flex-wrap:wrap;gap:8px" id="wk-pages">
          ${accounts.map((a) => {
            const ok = a.status === 'verified'
            const st = ok ? '<span style="color:var(--green)">✓</span>' : `<span style="color:var(--amber)" title="not verified">!</span>`
            return `<label class="day-chip"><input type="checkbox" class="wk-page" value="${a.id}" ${selIds.includes(Number(a.id)) ? 'checked' : ''} /> ${st} ${esc(a.page_name || a.page_id)}</label>`
          }).join('')}
        </div>
      </div>
      <div class="card mt">
        <h3 style="margin:0">Generate times (per page, per day)</h3>
        <div class="mt" style="overflow-x:auto" id="wk-matrix"></div>
      </div>
      <div class="card mt">
        <button class="btn primary" id="wk-generate">⚡ Generate / Update this week's schedule</button>
        <span class="muted" id="wk-result" style="margin-left:12px"></span>
      </div>
      <div class="muted mt" style="font-size:11px">Timezone: Asia/Dhaka · Posting: ${esc(postTime)} · Posts per page: 6/week · Friday: no posts. Re-running <b>replaces</b> the previous weekly schedule (your manual one-off runs are kept).</div>
    `

    buildMatrix()
    document.querySelectorAll('.wk-page').forEach((cb) => cb.addEventListener('change', buildMatrix))

    const wkVerifyAll = document.getElementById('wk-verify-all')
    if (wkVerifyAll) wkVerifyAll.addEventListener('click', async () => {
      const selected = [...document.querySelectorAll('.wk-page:checked')].map((c) => Number(c.value))
      const targets = accounts.filter((a) => selected.includes(Number(a.id)))
      if (!targets.length) return toast('Select at least one page')
      wkVerifyAll.disabled = true
      let ok = 0; let fail = 0
      for (let i = 0; i < targets.length; i++) {
        wkVerifyAll.textContent = `Verifying ${i + 1}/${targets.length}…`
        try { const r = await invoke('fb:verify', { id: targets[i].id }); if (r && r.ok) ok++; else fail++ } catch { fail++ }
      }
      wkVerifyAll.disabled = false
      wkVerifyAll.textContent = '✓ Verify all pages'
      const s = document.getElementById('wk-verify-summary')
      if (s) s.textContent = `verified: ${ok} ok · ${fail} failed`
      toast(`Page credentials — ${ok} ok, ${fail} failed`)
      renderWeekly()
    })

    $('#wk-generate').addEventListener('click', async () => {
      const pt = (($('#wk-time') || {}).value || '17:00')
      if (!String(pt).match(/^(\d{1,2}):(\d{2})$/)) return toast('Invalid posting time')
      const pageIds = [...document.querySelectorAll('.wk-page:checked')].map((c) => Number(c.value))
      if (!pageIds.length) return toast('Select at least one page')
      const unverified = accounts.filter((a) => pageIds.includes(Number(a.id)) && a.status !== 'verified')
      if (unverified.length) {
        const names = unverified.map((a) => a.page_name || a.page_id).join(', ')
        if (!confirm(`${unverified.length} selected page(s) are NOT verified: ${names}.\n\nTheir scheduled posts may fail. Generate anyway?`)) return
      }
      await invoke('settings:put', { key: 'weekly_post_time', value: pt })
      await invoke('settings:put', { key: 'weekly_pages', value: JSON.stringify(pageIds) })
      const perCell = {}
      document.querySelectorAll('.wk-gen').forEach((i) => { perCell[i.dataset.day + ':' + i.dataset.account] = i.value })
      await invoke('settings:put', { key: 'weekly_gen_matrix', value: JSON.stringify(perCell) })
      const perStyle = {}
      document.querySelectorAll('.wk-style').forEach((i) => { perStyle[String(i.dataset.day)] = i.value })
      await invoke('settings:put', { key: 'weekly_styles', value: JSON.stringify(perStyle) })

      const pages = accounts.filter((a) => pageIds.includes(Number(a.id)))
      const pm = String(pt).match(/^(\d{1,2}):(\d{2})$/)
      const ph = Number(pm[1]); const pmm = Number(pm[2])
      const TZ = tzOffsetHours() * 3600000
      const now = Date.now()
      const videoEntries = []
      const staticEntries = []
      let created = 0
      for (let di = 0; di < 7; di++) {
        const d = new Date(Date.now() + TZ + di * 86400000)
        const y = d.getUTCFullYear(); const mo = d.getUTCMonth(); const da = d.getUTCDate(); const dow = d.getUTCDay()
        const plan = WEEKLY_PLAN.find((p) => p.day === dow)
        if (!plan || !plan.bot) continue
        const postMs = Date.UTC(y, mo, da, ph, pmm) - TZ
        for (const a of pages) {
          const aid = Number(a.id)
          const genClock = perCell[dow + ':' + aid] || clockMinusHours(pt, 3)
          const gm = String(genClock).match(/^(\d{1,2}):(\d{2})$/)
          const genMs = gm ? Date.UTC(y, mo, da, Number(gm[1]), Number(gm[2])) - TZ : postMs - 3 * 3600000
          if (genMs <= now) continue
          const pageName = a.page_name || a.page_id || ''
          const entry = {
            id: 'w' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6) + created,
            at: msToInputValue(genMs),
            atMs: genMs,
            accountId: aid,
            commentCta: defaultCtaFor(pageName),
            contentType: ctypeText(plan.ctype),
            ctypeId: plan.ctype,
            style: plan.bot === 'video' ? (perStyle[String(dow)] || plan.style || '') : '',
            postMode: 'later',
            postAt: pt,
          }
          if (plan.bot === 'video') videoEntries.push(entry)
          else staticEntries.push(entry)
          created++
        }
      }
      if (!created) {
        const el = document.getElementById('wk-result')
        if (el) el.textContent = 'No future slots this week (all generate times already passed).'
        return toast('No future slots this week')
      }
      async function appendQueue(key, entries) {
        const v = await invoke('settings:get', { key })
        let q = []
        try { q = JSON.parse(v || '[]'); if (!Array.isArray(q)) q = [] } catch {}
        const keep = q.filter((e) => !String(e.id || '').startsWith('w'))
        await invoke('settings:put', { key, value: JSON.stringify(keep.concat(entries)) })
      }
      await appendQueue('video_sched_queue', videoEntries)
      await appendQueue('static_sched_queue', staticEntries)
      const el = document.getElementById('wk-result')
      if (el) el.textContent = `✅ ${created} runs queued — ${videoEntries.length} video, ${staticEntries.length} static across ${pages.length} page(s).`
      toast(`Queued ${created} runs for this week`)
    })
  }

  async function renderSettings() {
    const info = await invoke('app:info')
    state.appInfo = info
    main.innerHTML = `
      <h1 class="page-title">Settings</h1>
      <div class="page-sub">Environment and tool wiring.</div>
      <div class="grid cols-2">
        <div class="card">
          <h3>Paths</h3>
          <div class="pre">assets      ${esc(info.paths.assets)}
workspaces ${esc(info.paths.workspaces)}
data        ${esc(info.paths.data)}</div>
        </div>
        <div class="card">
          <h3>AI tools on PATH</h3>
          ${toolStatus(info.tools)}
          <div class="muted mt">Live terminal spawns the real CLI. Autopilot runs: claude -p (stream-json), codex exec, opencode run.</div>
          <button class="btn mt" id="refresh-tools">Re-check tools</button>
        </div>
      </div>
    `
    $('#refresh-tools').addEventListener('click', async () => {
      state.tools = (await invoke('app:info')).tools
      renderSettings()
    })
  }

  function toolStatus(tools) {
    const names = { claude: 'Claude Code', codex: 'Codex', opencode: 'OpenCode' }
    return Object.entries(tools)
      .map(([k, ok]) => `<div class="row" style="margin:6px 0"><b>${names[k] || k}</b><span class="tag ${ok ? 'green' : 'red'}">${ok ? 'available' : 'not found'}</span></div>`)
      .join('')
  }

  let termOverlayProject = null
  function openTerminal(project) {
    termOverlayProject = project
    $('#terminal-title').textContent = 'Terminal — ' + project.name
    $('#terminal-tool').value = project.tool
    $('#terminal-model').value = ''
    invoke('settings:get', { key: 'run_model' }).then((v) => {
      const el = $('#terminal-model')
      if (el && v && !el.value) el.value = v
    })
    $('#terminal-overlay').classList.remove('hidden')
    setTimeout(() => startTerm(), 60)
  }

  function startTerm() {
    const project = termOverlayProject
    if (!project) return
    tearDownTerm()
    const host = termHost
    host.innerHTML = ''
    const term = new window.Terminal({
      cursorBlink: true,
      fontFamily: '"SF Mono", Menlo, monospace',
      fontSize: 13,
      theme: { background: '#05070c', foreground: '#d7dce6', cursor: '#5b8cff' },
    })
    const fit = new window.FitAddon.FitAddon()
    term.loadAddon(fit)
    term.open(host)
    fit.fit()
    state.term = term
    term.onData((d) => H.invoke('term:write', { projectId: project.id, data: d }))
    window.addEventListener('resize', () => { try { fit.fit() } catch {} })
    H.invoke('term:spawn', {
      projectId: project.id,
      tool: $('#terminal-tool').value,
      model: (($('#terminal-model') || {}).value || '').trim() || null,
      cols: term.cols,
      rows: term.rows,
    }).then((r) => {
      if (!r) { term.write('\x1b[31mFailed to start session\x1b[0m\r\n'); return }
      state.termSession = r.sessionId
    })
  }

  function tearDownTerm() {
    if (state.term) {
      try { state.term.dispose() } catch {}
      state.term = null
    }
  }

  const sessState = { projectId: null, selected: null, follow: true, list: [], pending: {}, live: {}, filter: 'all', logFilter: 'all', logMode: 'dense', lastEvents: [], skills: [] }

  function sessStatus(s) {
    const live = sessState.live[s.id]
    if (live === 'paused') return 'paused'
    if (live === 'waiting') return 'waiting'
    if (live === 'ended' || s.status !== 'running') return 'done'
    return 'active'
  }

  // — "/" skill picker (claude-session style) —
  const slashMenu = { input: null, open: false, list: [], index: 0, el: null, catalog: [], catalogLoaded: false }

  function slashMenuEl() {
    if (slashMenu.el && document.body.contains(slashMenu.el)) return slashMenu.el
    const el = document.createElement('div')
    el.id = 'slash-menu'
    el.className = 'slash-menu hidden'
    document.body.appendChild(el)
    slashMenu.el = el
    return el
  }

  async function ensureSkillCatalog() {
    if (!slashMenu.catalogLoaded) {
      slashMenu.catalogLoaded = true
      try { slashMenu.catalog = await invoke('skills:list') } catch { slashMenu.catalog = [] }
    }
    return slashMenu.catalog
  }

  function slashQuery(el) {
    const v = (el.value || '')
    return v.startsWith('/') ? v.slice(1) : null
  }

  function renderSlashMenu() {
    const q = ((slashQuery(slashMenu.input) || '').toLowerCase() || '').replace(/^\s+/, '')
    const all = slashMenu.catalog || []
    const filtered = q
      ? all.filter((s) => (s.name + ' ' + (s.description || '')).toLowerCase().includes(q))
      : all
    slashMenu.list = filtered.slice(0, 14)
    if (slashMenu.index >= slashMenu.list.length) slashMenu.index = 0
    const el = slashMenuEl()
    if (!slashMenu.list.length) { el.classList.add('hidden'); return }
    el.innerHTML = slashMenu.list.map((s, i) => `
      <div class="slash-item ${i === slashMenu.index ? 'active' : ''}" data-i="${i}" data-name="${esc(s.name)}">
        <div class="slash-name">/${esc(s.name)}<span class="slash-source">${esc(s.source || '')}</span></div>
        <div class="slash-desc">${esc(s.description || '')}</div>
      </div>`).join('')
    el.classList.remove('hidden')
    const r = slashMenu.input.getBoundingClientRect()
    const above = r.top > 320
    el.style.top = (above ? r.top - 6 : r.bottom + 6) + 'px'
    el.style.left = Math.min(r.left, window.innerWidth - 380) + 'px'
    el.style.maxWidth = Math.max(320, Math.min(r.width + 120, 560)) + 'px'
    const items = el.querySelectorAll('.slash-item')
    const cur = items[slashMenu.index]
    if (cur) {
      if (cur.offsetTop < el.scrollTop) el.scrollTop = cur.offsetTop
      else if (cur.offsetTop + cur.offsetHeight > el.scrollTop + el.clientHeight) el.scrollTop = cur.offsetTop + cur.offsetHeight - el.clientHeight
    }
    slashMenu.open = true
  }

  function closeSlashMenu() {
    slashMenu.open = false
    if (slashMenu.el) slashMenu.el.classList.add('hidden')
  }

  async function pickSlashSkill() {
    const s = slashMenu.list[slashMenu.index]
    const input = slashMenu.input
    closeSlashMenu()
    if (!s || !input) return false
    const typed = input.value
    input.value = ''
    const store = input.dataset && input.dataset.slash === 'meme' ? studioChat.skills : sessState.skills
    const got = await invoke('skills:get', { name: s.name })
    if (got && got.content) {
      if (!store.some((x) => x.name === s.name)) store.push(got)
      toast(`📎 /${s.name} attached — loaded into the next ${input.dataset && input.dataset.slash === 'meme' ? 'assistant message' : 'run'}`)
    } else {
      toast('Skill ' + s.name + ' could not be read')
      input.value = typed
    }
    renderSkillChips()
    if (document.body.contains(input)) { input.focus(); try { input.setSelectionRange(input.value.length, input.value.length) } catch {} }
    return true
  }

  function skillChipsHtml(list, ctx) {
    return list.map((s) => `<span class="skill-chip" title="${esc(s.path)}">📎 ${esc(s.name)}<span class="skill-chip-x" data-skill-x="${esc(s.name)}" data-ctx="${ctx}">×</span></span>`).join('')
  }

  function renderSkillChips() {
    const slot = (id, list, ctx) => {
      const c = document.getElementById(id)
      if (!c) return
      c.innerHTML = list.length ? `<span class="skill-chip-lbl">skills</span>${skillChipsHtml(list, ctx)}` : ''
    }
    slot('sn-skills', sessState.skills, 'sess')
    slot('chat-skills', sessState.skills, 'sess')
    slot('ai-skills', studioChat.skills, 'meme')
  }

  function skillsBlock(list) {
    return (list || []).map((s) =>
      `<<<SKILL:${s.name} — follow the instructions in ${s.path}>>>
${s.content}
<<<END SKILL:${s.name}>>>`).join('\n\n')
  }

  function buildSkillsPrompt(text, list) {
    const block = skillsBlock(list == null ? sessState.skills : list)
    return block ? block + '\n\n---\n\n' + String(text || '') : String(text || '')
  }

  function initSlashEngine() {
    slashMenuEl()
    document.addEventListener('keydown', (e) => {
      if (!slashMenu.open) return
      if (e.target !== slashMenu.input) { closeSlashMenu(); return }
      if (e.key === 'ArrowDown') {
        e.preventDefault(); e.stopPropagation()
        if (slashMenu.list.length) { slashMenu.index = (slashMenu.index + 1) % slashMenu.list.length; renderSlashMenu() }
      } else if (e.key === 'ArrowUp') {
        e.preventDefault(); e.stopPropagation()
        if (slashMenu.list.length) { slashMenu.index = (slashMenu.index - 1 + slashMenu.list.length) % slashMenu.list.length; renderSlashMenu() }
      } else if (e.key === 'Enter' || e.key === 'Tab') {
        if (slashMenu.list.length && !e.metaKey && !e.ctrlKey && !e.altKey) {
          e.preventDefault(); e.stopPropagation(); pickSlashSkill()
        }
      } else if (e.key === 'Escape') {
        e.preventDefault(); e.stopPropagation()
        closeSlashMenu()
      }
    }, true)
    document.addEventListener('input', async (e) => {
      const el = slashTarget(e)
      if (!el) return
      const q = slashQuery(el)
      if (q === null) { closeSlashMenu(); return }
      if (slashMenu.input !== el) slashMenu.input = el
      await ensureSkillCatalog()
      if (!document.body.contains(el)) { closeSlashMenu(); return }
      slashMenu.index = 0
      renderSlashMenu()
    }, true)
    document.addEventListener('click', (e) => {
      const x = e.target.closest('[data-skill-x]')
      if (x) {
        const name = x.dataset.skillX
        const ctx = x.dataset.ctx
        if (ctx === 'meme') studioChat.skills = studioChat.skills.filter((s) => s.name !== name)
        else sessState.skills = sessState.skills.filter((s) => s.name !== name)
        renderSkillChips()
        toast('skill ' + name + ' removed')
        return
      }
      if (!slashMenu.open) return
      if (slashMenu.el && slashMenu.el.contains(e.target)) {
        const item = e.target.closest('.slash-item')
        if (item) { slashMenu.index = Number(item.dataset.i); pickSlashSkill() }
        return
      }
      if (e.target !== slashMenu.input) closeSlashMenu()
    }, true)
  }

  function slashTarget(e) {
    const t = e.target
    return t && t.matches && t.matches('[data-slash]') ? t : null
  }

  async function mergePending() {
    try {
      const ps = await invoke('pending:asks')
      for (const p of ps || []) {
        if (p && p.requestId && !sessState.pending[p.requestId]) sessState.pending[p.requestId] = p
      }
    } catch {}
    renderNavBadge()
  }

  async function renderSessions() {
    await refreshProjects()
    await mergePending()
    const list = await invoke('sessions:list')
    sessState.list = list
    sessState.skills = []
    if (sessState.desiredSelect) {
      sessState.selected = sessState.desiredSelect
      sessState.desiredSelect = null
    } else if (sessState.selected == null || !list.some((s) => s.id === sessState.selected)) {
      const waiting = list.find((s) => sessStatus(s) === 'waiting')
      const live = list.find((s) => sessStatus(s) === 'active')
      sessState.selected = waiting ? waiting.id : live ? live.id : (list[0] ? list[0].id : null)
    }
    const sel = list.find((s) => s.id === sessState.selected)
    const counts = { active: 0, paused: 0, waiting: 0, done: 0 }
    for (const s of list) counts[sessStatus(s)]++
    main.innerHTML = `
      <h1 class="page-title">Report</h1>
      <div class="page-sub">Every session across all projects — live, paused, waiting on you, or finished. Click to open and replay.</div>
      <div class="grid cols-4">
        ${statCard2('Active', counts.active, 'var(--green)', 'cnt-active')}
        ${statCard2('Paused', counts.paused, 'var(--amber)', 'cnt-paused')}
        ${statCard2('Waiting on you', counts.waiting, 'var(--amber)', 'cnt-waiting')}
        ${statCard2('Finished', counts.done, 'var(--muted)', 'cnt-done')}
      </div>
      <div class="card mt">
        <div class="row">
          <select id="sn-proj">
            <option value="">— all projects —</option>
            ${state.projects.map((p) => `<option value="${p.id}" ${sessState.projectId == p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}
          </select>
          <select id="sn-tool">
            <option value="claude">Claude Code</option>
            <option value="codex">Codex</option>
            <option value="opencode">OpenCode</option>
          </select>
          <input id="sn-model" list="model-list" type="text" placeholder="model — claude / codex / opencode (optional)" style="width:280px" />
          <label class="checkbox"><input type="checkbox" id="sn-perms" /> skip perms (no approvals, auto-allow)</label>
          <button class="btn primary" id="sn-run">▶ Run autopilot</button>
          <span class="row grow"></span>
          <span class="muted" id="sn-livecount"></span>
        </div>
        <div id="sn-skills" class="skill-chips mt"></div>
        <textarea id="sn-prompt" data-slash placeholder="Instructions for this run… (type / to attach a skill — brief + brand assets are injected automatically)"></textarea>
      </div>
      <div class="report-tabs">
        ${reportTab('all', 'All', list.length)}
        ${reportTab('active', '● Active', counts.active)}
        ${reportTab('paused', '⏸ Paused', counts.paused)}
        ${reportTab('waiting', '❓ Waiting on you', counts.waiting)}
        ${reportTab('done', '✓ Finished', counts.done)}
      </div>
      <div class="sessions-wrap">
        <div class="card sess-list-card">
          <div id="sess-list">${sessListHtml(list)}</div>
        </div>
        <div class="card sess-detail-card">
          <div id="sess-detail">${sel ? sessDetailHtml(sel, null) : '<div class="empty">Select a session.</div>'}</div>
        </div>
      </div>
    `
    $('#sn-run').addEventListener('click', onRun)
    const savedModel = await invoke('settings:get', { key: 'run_model' })
    const modelEl = $('#sn-model')
    if (modelEl && savedModel) modelEl.value = savedModel
    if (modelEl) modelEl.addEventListener('change', () => invoke('settings:put', { key: 'run_model', value: modelEl.value.trim() }))
    $('#sn-proj').addEventListener('change', () => { sessState.projectId = $('#sn-proj').value ? Number($('#sn-proj').value) : null; refreshSessionsView() })
    $('#sn-prompt').addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) onRun() })
    renderSkillChips()
    document.querySelectorAll('#sess-list [data-sid]').forEach((b) => b.addEventListener('click', () => selectSession(Number(b.dataset.sid))))
    document.querySelectorAll('[data-rtab]').forEach((b) => b.addEventListener('click', () => {
      sessState.filter = b.dataset.rtab
      document.querySelectorAll('[data-rtab]').forEach((x) => x.classList.toggle('active', x === b))
      const wrap = $('#sess-list')
      if (wrap) wrap.innerHTML = sessListHtml(list)
      document.querySelectorAll('#sess-list [data-sid]').forEach((x) => x.addEventListener('click', () => selectSession(Number(x.dataset.sid))))
    }))
    $('#sess-detail').addEventListener('click', onDetailClick)
    $('#sess-detail').addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return
      const t = e.target
      if (!t.matches || !t.matches('#px-text, .q-custom-input, #chat-msg')) return
      e.preventDefault()
      const card = t.closest('.px-card')
      if (card) {
        const send = card.querySelector('[data-custom], [data-answer-text]')
        if (send) return send.click()
      }
      if (t.matches('#chat-msg')) {
        const send = document.querySelector('#chat-send')
        if (send) send.click()
      }
    })
    if (sel) selectSession(sel.id)
  }

  function reportTab(key, label, count) {
    return `<button class="rtab ${sessState.filter === key ? 'active' : ''}" data-rtab="${key}">${label} <span class="rtab-count">${count}</span></button>`
  }

  function statCard2(label, value, color, id) {
    return `<div class="card"><div class="big" style="color:${color}" id="${id}">${value}</div><div class="lbl">${label}</div></div>`
  }

  const selMulti = {}

  async function sendAnswer(requestId, behavior, value) {
    const request = sessState.pending[requestId]
    const r = await invoke('autopilot:answer', {
      requestId,
      behavior,
      tool: request ? request.tool : '',
      answerText: value || '',
    })
    delete sessState.pending[requestId]
    delete selMulti[requestId]
    if (r === false) toast('That answer was already consumed — Claude continues')
    sessState.live[sessState.selected] = 'running'
    renderNavBadge()
    refreshSessionsView()
  }

  function canContinue(s) {
    if (s.status === 'running') return false
    if (s.tool === 'claude') return !!s.agent_id
    if (s.tool === 'opencode') return true
    return false
  }

  async function onDetailClick(e) {
    const el = e.target.closest('[data-answer],[data-answer-text],[data-multi],[data-multi-done],[data-logfilter],[data-logmode],[data-toggle],[data-reveal-path],#sess-stop,#sess-resume,#sess-pause,#sess-open-ws,#sess-continue,#chat-send,#back-sess')
    if (!el) return
    if (el.id === 'sess-continue') {
      const row = $('#chat-row')
      if (row) {
        row.classList.toggle('hidden')
        if (!row.classList.contains('hidden')) {
          const msg = $('#chat-msg')
          if (msg) msg.focus()
        }
      }
      return
    }
    if (el.id === 'chat-send') {
      const msg = ($('#chat-msg') || {}).value || ''
      if (!msg.trim()) return toast('Type your message first')
      const s = sessState.list.find((x) => x.id === sessState.selected)
      if (!s) return toast('Session not found')
      const text = buildSkillsPrompt(msg.trim())
      let opts = {}
      if (s.tool === 'claude') {
        if (!s.agent_id) return toast('This Claude run predates agent tracking — no resumable id (rerun it fresh)')
        opts = { resume: s.agent_id }
      } else if (s.tool === 'opencode') {
        const saved = await invoke('settings:get', { key: 'run_model' })
        opts = { continueChat: true, model: saved || null }
      } else {
        return toast('Chat continuation is not supported for ' + s.tool)
      }
      const r = await invoke('autopilot:run', { projectId: s.project_id, tool: s.tool, prompt: text, skipPerms: false, ...opts })
      if (!r || !r.sessionId) return toast('Follow-up run did not start')
      const row = $('#chat-row')
      if (row) row.classList.add('hidden')
      const msgEl = $('#chat-msg')
      if (msgEl) msgEl.value = ''
      toast(`💬 follow-up started as session ${r.sessionId}`)
      sessState.selected = r.sessionId
      await refreshSessionsView()
      selectSession(r.sessionId)
      return
    }
    if (el.dataset.logmode) {
      sessState.logMode = el.dataset.logmode
      const log = $('#sess-log')
      const s = sessState.list.find((x) => x.id === sessState.selected)
      if (log) log.innerHTML = sessLogHtml(sessState.lastEvents, !!(s && s.status === 'running'))
      document.querySelectorAll('.lchip[data-logmode]').forEach((c) => c.classList.toggle('active', c.dataset.logmode === sessState.logMode))
      return
    }
    if (el.dataset.logfilter) {
      sessState.logFilter = el.dataset.logfilter
      const log = $('#sess-log')
      if (log) log.innerHTML = sessLogHtml(sessState.lastEvents, true)
      document.querySelectorAll('.lchip').forEach((c) => c.classList.toggle('active', c.dataset.logfilter === sessState.logFilter))
      return
    }
    if (el.dataset.revealPath) {
      invoke('output:reveal', { path: el.dataset.revealPath })
      return
    }
    if (el.dataset.toggle !== undefined && el.dataset.toggle !== '') {
      const ev = el.closest('.ev')
      if (ev) ev.classList.toggle('open')
      return
    }
    if (el.id === 'back-sess') return setView('projects')
    if (el.id === 'sess-open-ws') {
      const s = sessState.list.find((x) => x.id === sessState.selected)
      if (s && s.project_id) invoke('projects:open', { id: s.project_id })
      return
    }
    if (el.id === 'sess-stop') {
      await invoke('autopilot:stop', { sessionId: sessState.selected })
      appendLineLive('sys', '■ stop requested')
      return
    }
    if (el.id === 'sess-pause') {
      await invoke('autopilot:pause', { sessionId: sessState.selected })
      sessState.live[sessState.selected] = 'paused'
      refreshSessionsView()
      return
    }
    if (el.id === 'sess-resume') {
      await invoke('autopilot:resume', { sessionId: sessState.selected })
      sessState.live[sessState.selected] = 'running'
      refreshSessionsView()
      return
    }
    if (el.dataset.multi) {
      const card = el.closest('.px-card')
      const req = card.dataset.requestId
      const key = req + ':' + (el.dataset.qidx || '0')
      el.classList.toggle('sel')
      if (!selMulti[key]) selMulti[key] = new Set()
      if (el.classList.contains('sel')) selMulti[key].add(el.dataset.value)
      else selMulti[key].delete(el.dataset.value)
      return
    }
    if (el.dataset.multiDone) {
      const card = el.closest('.px-card')
      const req = card.dataset.requestId
      const key = req + ':' + (el.dataset.qidx || '0')
      const picked = [...(selMulti[key] || [])]
      if (!picked.length) return toast('Pick at least one option first')
      delete selMulti[key]
      return sendAnswer(req, 'allow', picked.join(', '))
    }    if (el.hasAttribute && el.hasAttribute('data-answer')) {
      const card = el.closest('.px-card')
      const requestId = (el.dataset.answer && el.dataset.answer !== '') ? el.dataset.answer : (el.dataset.requestId || (card && card.dataset.requestId))
      let value = el.dataset.value || ''
      if (el.dataset.custom) value = ((el.closest('.q-custom') || {}).querySelector?.('input') || {}).value || ''
      return sendAnswer(requestId, el.dataset.behavior || 'allow', value)
    }
    if (el.hasAttribute && el.hasAttribute('data-answer-text')) {
      const requestId = el.dataset.requestId || ((el.closest('.px-card') || {}).dataset || {}).requestId
      const value = (($('#px-text') || {}).value || '').trim()
      if (!value) return toast('Type something first')
      return sendAnswer(requestId, 'allow', value)
    }
  }

  function escapeHtml(s) {
    return esc(s)
  }

  function openSessionsFor(project) {
    sessState.projectId = project.id
    setView('report')
    const sel = $('#sn-proj')
    if (sel) sel.value = String(project.id)
  }

  function sessListHtml(list) {
    const filtered = sessState.filter === 'all' ? list : list.filter((s) => sessStatus(s) === sessState.filter)
    if (!filtered.length) return '<div class="empty">Nothing here — switch a filter above or run something.</div>'
    return filtered.map((s) => {
      const live = sessState.live[s.id]
      const running = s.status === 'running'
      const st = sessStatus(s)
      const tag = st === 'paused' ? '<span class="tag" style="background:rgba(245,184,92,.16);color:var(--amber)">paused</span>'
        : st === 'waiting' ? '<span class="tag" style="background:rgba(245,184,92,.16);color:var(--amber)">waiting…</span>'
          : st === 'active' ? '<span class="tag green">running</span>' : '<span class="tag gray">done</span>'
      return `<div class="sess-item ${s.id === sessState.selected ? 'active' : ''}" data-sid="${s.id}">
        <span class="dot ${st === 'active' ? 'live' : ''}"></span>
        <div class="si-main">
          <b>${s.mode === 'pty' ? '⌨' : '▶'} ${esc(s.tool)} · ${esc(s.project_name || '—')} ${tag} ${st === 'done' ? '· exit ' + (s.exit_code ?? '?') : ''}</b>
          <span>${ago(s.started_at)} · ${s.mode}${s.event_count ? ' · ' + s.event_count + ' ev' : ''}</span>
        </div>
      </div>`}).join('')
  }

  function sessDetailHtml(s, events) {
    const dur = s.ended_at ? Math.max(0, new Date(s.ended_at) - new Date(s.started_at)) : 0
    const running = s.status === 'running'
    const live = sessState.live[s.id]
    const waiting = live === 'waiting'
    const paused = live === 'paused'
    return `
      <div class="row">
        <a class="back" id="back-sess">← Back to projects</a>
        <span class="row grow"></span>
        <b>${esc(s.tool)} · ${esc(s.project_name || '(deleted project)')}</b>
        <span class="tag ${paused || waiting ? '' : running ? 'green' : 'gray'}">${paused || waiting ? 'waiting on you' : running ? 'running' : 'ended'}</span>
        <span class="muted">${s.mode}</span>
        ${running ? '<span class="muted">· ' + Math.floor(dur / 1000) + 's</span>' : dur ? '<span class="muted">· ' + Math.round(dur / 1000) + 's</span>' : ''}
      </div>
      <div class="row mt">
        <label class="checkbox"><input type="checkbox" id="sess-follow" ${sessState.follow ? 'checked' : ''} /> follow</label>
        ${!paused ? (running ? `<button class="btn small" id="sess-pause">⏸ Pause</button>` : '') : `<button class="btn primary small" id="sess-resume">▶ Resume</button>`}
        <button class="btn small" id="sess-open-ws">Open workspace</button>
        ${running ? `<button class="btn danger small" id="sess-stop">■ Stop</button>` : ''}
        ${canContinue(s) ? `<button class="btn small primary" id="sess-continue">💬 Continue</button>` : ''}
      </div>
      <div class="row mt hidden" id="chat-row" style="flex-direction:column;align-items:stretch">
        <div id="chat-skills" class="skill-chips"></div>
        <div class="row">
          <input id="chat-msg" data-slash type="text" placeholder="Reply… (type / to attach a skill)" style="flex:1" />
          <button class="btn primary small" id="chat-send">Send ↵</button>
        </div>
      </div>
      <div class="row logbar mt">
        <span class="muted" style="font-size:11px">${s.mode === 'pty' ? 'live terminal · ' : ''}${statsLine(events)}</span>
        <span class="row grow"></span>
        <div class="log-filters">
          <button class="lchip ${sessState.logMode === 'dense' ? 'active' : ''}" data-logmode="dense">Transcript</button>
          <button class="lchip ${sessState.logMode === 'clean' ? 'active' : ''}" data-logmode="clean">Clean</button>
          <span style="width:8px"></span>
          ${logFilterChips()}
        </div>
      </div>
      <div id="sess-log" class="log-view feed" style="height:46vh">${events ? sessLogHtml(events, running) : '<span class="t">loading…</span>'}</div>
      <div class="muted mt" style="font-size:11px">id ${s.id} · ${esc(s.command || '')}</div>
    `
  }

  function countEvents(events) {
    const c = { ai: 0, tool: 0, file: 0, result: 0, think: 0, other: 0 }
    for (const e of events || []) c[kindGroup(e.kind)]++
    return c
  }

  function kindGroup(k) {
    if (k === 'ai') return 'ai'
    if (k === 'tool' || k === 'request') return 'tool'
    if (k === 'file') return 'file'
    if (k === 'result' || k === 'err') return 'result'
    if (k === 'think') return 'think'
    return 'other'
  }

  function statsLine(events) {
    const c = countEvents(events)
    return `<span class="muted" style="font-size:11px">${c.tool} tool calls · ${c.ai} messages · ${c.file} files · ${c.result} results</span>`
  }

  function logFilterChips() {
    const defs = [['all', 'All'], ['ai', '💬 AI'], ['tool', '🔧 Tools'], ['file', '📁 Files'], ['result', '✅ Results'], ['think', '💭'], ['other', '⚙️']]
    return defs.map(([k, l]) => `<button class="lchip ${sessState.logFilter === k ? 'active' : ''}" data-logfilter="${k}">${l}</button>`).join('')
  }

  const TOOL_COLORS = {
    bash: 'var(--amber)', write: 'var(--green)', read: 'var(--accent)', edit: 'var(--accent-2)',
    webfetch: 'var(--accent)', websearch: 'var(--accent)', task: 'var(--amber)',
  }

  function normalizeEvent(kind, data) {
    if (kind === 'tool_use') {
      try {
        const j = JSON.parse(data)
        return ['tool', '→ ' + (j.name || 'tool') + ' — ' + String(JSON.stringify(j.input || '')).slice(0, 2000)]
      } catch { return ['tool', '→ tool — ' + String(data).slice(0, 500)] }
    }
    if (kind === 'stream') return ['sys', String(data).slice(0, 300)]
    if (kind === 'system') return ['sys', String(data).slice(0, 300)]
    return [kind, data]
  }

  function thinkRowHtml(n) {
    return `<div class="ev t-think">💭 thinking${n > 1 ? ' ×' + n : ''}</div>`
  }

  function requestHtml(t, isActive) {
    let name = 'approval'
    let extra = ''
    try {
      const j = JSON.parse(t)
      name = j.tool || 'approval'
      try {
        const inner = JSON.parse(j.input || '{}')
        if (inner.tool_name) name = inner.tool_name
        const inp = inner.input || {}
        extra = inp.command || inp.file_path || inp.url || inp.query || ''
        if (!extra && inner.description) extra = inner.description
        if (inp.prompt && !extra) extra = inp.prompt
      } catch { extra = String(j.input || '').slice(0, 80) }
    } catch {}
    if (/AskUserQuestion/i.test(name)) return `<div class="ev t-approval"><span class="tbadge q">❓</span><span class="ev-text">${isActive ? 'asking you a question' : 'asked a question (unanswered)'}</span></div>`
    return `<div class="ev t-approval"><span class="tbadge">🛡 ${esc(name)}</span><span class="ev-text">${isActive ? 'needs approval now' : 'required approval' + (extra ? ' · ' + esc(extra.slice(0, 90)) : '')}</span></div>`
  }

  function eventLineHtml(kind, data, isActive) {
    ;[kind, data] = normalizeEvent(kind, data)
    const t = String(data || '')
    if (sessState.logMode === 'dense') return denseLineHtml(kind, t, isActive)
    if (kind === 'request') return requestHtml(t, isActive)
    const g = kindGroup(kind)
    if (g === 'ai') {
      return `<div class="ev t-ai"><div class="ev-ai">${esc(t.slice(0, 6000))}</div></div>`
    }
    if (g === 'tool') {
      const line = t.replace(/^→ /, '')
      const sep = line.indexOf(' — ')
      const name = (sep > -1 ? line.slice(0, sep) : line).trim()
      const rest = sep > -1 ? line.slice(sep + 3) : ''
      const color = TOOL_COLORS[name.toLowerCase()] || 'var(--accent)'
      return `<div class="ev t-tool" data-toggle="1">
        <span class="tbadge" style="background:${color}1f;color:${color}">${esc(name)}</span>
        <span class="ev-text">${esc(rest.slice(0, 120))}${rest.length > 120 ? '…' : ''}</span>
        ${rest.length > 120 ? '<span class="exp">▸</span>' : ''}
        ${rest.length > 120 ? `<div class="ev-full">${esc(rest)}</div>` : ''}
      </div>`
    }
    if (g === 'file') {
      const p = t.replace(/^✎ /, '').trim()
      const base = p.split('/').pop()
      return `<div class="ev t-file">
        <span class="tbadge">📁</span>
        <span class="ev-text"><b>${esc(base)}</b> <span class="muted">${esc(p.slice(0, -base.length))}</span></span>
        <button class="btn small" data-reveal-path="${esc(p)}">Reveal</button>
      </div>`
    }
    if (g === 'result') {
      const line = t.replace(/^← ?/, '').trim()
      const lines = line ? line.split('\n') : []
      const first = lines.map((s) => s.trim()).filter(Boolean)[0] || ''
      const big = t.length > 1200
      const preview = (first || '(empty result)').slice(0, 110)
      const expandable = line.length > 110 || big
      return `<div class="ev t-result ${line ? '' : 'dim'}" ${expandable ? 'data-toggle="1"' : ''}>
        <span class="tbadge">✓</span>
        <span class="ev-text">${esc(preview)}${lines.length > 1 ? ' · ' + lines.length + ' lines' : ''}${expandable ? '…' : ''}</span>
        ${expandable ? `<span class="exp">▸</span><div class="ev-full">${esc(line.slice(0, 4000))}${line.length > 4000 ? '\n… (truncated)' : ''}</div>` : ''}
      </div>`
    }
    if (g === 'think') {
      const m = t.match(/\((\d+)\s*tok\)/)
      return `<div class="ev t-think">💭 thinking${m ? ' · ' + m[1] + ' tokens' : ''}</div>`
    }
    return `<div class="ev t-sys">${esc(t.slice(0, 600))}</div>`
  }

  function denseLineHtml(kind, t, isActive) {
    const g = kindGroup(kind)
    if (g === 'ai') {
      return `<div class="ev d-ai"><div class="ev-ai">${esc(t.slice(0, 6000))}</div></div>`
    }
    if (g === 'tool') {
      const line = t.replace(/^→ /, '')
      const sep = line.indexOf(' — ')
      const name = (sep > -1 ? line.slice(0, sep) : line).trim()
      const rest = sep > -1 ? line.slice(sep + 3) : ''
      const big = rest.length > 260
      return `<div class="ev d-tool" ${big ? 'data-toggle="1"' : ''}>
        <span class="tbadge">${esc(name)}</span>
        <span class="ev-text">${esc(rest.slice(0, 260))}${big ? '…' : ''}</span>
        ${big ? `<span class="exp">⌄</span><div class="ev-full">${esc(rest.slice(0, 4000))}</div>` : ''}
      </div>`
    }
    if (g === 'result') {
      const line = t.replace(/^← ?/, '').trim()
      const big = line.length > 400
      return `<div class="ev d-result" ${big ? 'data-toggle="1"' : ''}>
        <span class="d-prefix">←</span>
        <span class="ev-text">${esc(line.slice(0, 400))}${big ? ' …' : ''}</span>
        ${big ? `<span class="exp">⌄</span><div class="ev-full">${esc(line.slice(0, 4000))}${line.length > 4000 ? '\n… (truncated)' : ''}</div>` : ''}
      </div>`
    }
    if (g === 'file') {
      const p = t.replace(/^✎ /, '').trim()
      const base = p.split('/').pop()
      return `<div class="ev d-file"><span class="d-prefix">✎</span><span class="ev-text"><b>${esc(base)}</b> <span class="muted">${esc(p.slice(0, -base.length))}</span></span>
        <button class="btn small" data-reveal-path="${esc(p)}">Reveal</button></div>`
    }
    if (g === 'think') {
      const m = t.match(/\((\d+)\s*tok\)/)
      return `<div class="ev d-think">· thinking${m ? ' · ' + m[1] + ' tok' : ''}</div>`
    }
    if (g === 'other' && (kind === 'out')) {
      return `<div class="ev d-out">${esc(t.slice(0, 600))}</div>`
    }
    return `<div class="ev d-sys">${esc(t.slice(0, 600))}</div>`
  }

  function sessLogHtml(events, isActive = false) {
    if (!events.length) return '<span class="t">No output yet.</span>'
    const f = sessState.logFilter
    const filtered = events.filter((e) => f === 'all' || kindGroup(e.kind) === f)
    const rows = []
    let thinkRun = 0
    const usedCards = new Set()
    for (const e of filtered) {
      if (kindGroup(e.kind) === 'think') { thinkRun++; continue }
      if (thinkRun) { rows.push(thinkRowHtml(thinkRun)); thinkRun = 0 }
      rows.push(eventLineHtml(e.kind, e.data, isActive))
      if (e.kind === 'request') {
        let rid = ''
        try { rid = (JSON.parse(e.data || '{}') || {}).requestId || '' } catch {}
        const pc = sessState.pending[rid]
        if (pc) {
          rows.push(pendingCardHtml(pc))
          usedCards.add(rid)
        }
      }
    }
    if (thinkRun) rows.push(thinkRowHtml(thinkRun))
    const selSess = isActive ? Number(sessState.selected) : 0
    for (const [rid, pc] of Object.entries(sessState.pending)) {
      if (!usedCards.has(rid) && (Number(pc.sessionId) === selSess || selSess === 0 && false)) {
        rows.push(pendingCardHtml(pc))
      }
    }
    return rows.join('')
  }

  function extractQuestions(raw) {
    let root
    try { root = JSON.parse(raw || '{}') } catch { return null }
    if (!root || typeof root !== 'object') return null
    if (Array.isArray(root.questions)) return root.questions
    if (root.input && Array.isArray(root.input.questions)) return root.input.questions
    return null
  }

  function extractOptions(raw) {
    let root
    try { root = JSON.parse(raw || '{}') } catch { return [] }
    if (!root || typeof root !== 'object') return []
    if (Array.isArray(root.options)) return root.options
    if (root.input && Array.isArray(root.input.options)) return root.input.options
    return []
  }

  function pendingCardHtml(p) {
    let parsed = null
    try { parsed = JSON.parse(p.input || '{}') } catch {}
    const questions = extractQuestions(p.input)
    const isQ = /AskUserQuestion/i.test(p.tool) || p.askType === 'question'
    if (isQ && questions && questions.length) return questionCardHtml(p, questions)

    const opts = Array.isArray(p.options) && p.options.length ? p.options : []
    const toolName = parsed && parsed.tool_name ? parsed.tool_name : p.tool
    const parsedInput = parsed && parsed.input ? parsed.input : null
    let displayInput = ''
    if (parsedInput) {
      displayInput = parsedInput.command || parsedInput.file_path || parsedInput.url || parsedInput.pattern || parsedInput.description || JSON.stringify(parsedInput, null, 0).slice(0, 600)
    }
    for (const q of extractQuestions(p.input) || []) {
      if (q && Array.isArray(q.options)) {
        for (const o of q.options) {
          if (typeof o === 'string') opts.push(o)
          else if (o && typeof o === 'object' && o.label) opts.push(o.value !== undefined ? o.value : o.label)
        }
      } else if (q && typeof q === 'object' && q.question) {
        opts.push(q.question)
        if (Array.isArray(q.options)) for (const o of q.options) opts.push(String(o.label || o))
      } else if (q && typeof q === 'string') {
        opts.push(q)
      }
    }
    const isOptimal = !isQ && opts.length
    let actions
    let inputText = String(displayInput || p.input || '').slice(0, 900)
    if (!isQ && !isOptimal) {
      actions = `<button class="btn small primary" data-answer data-request-id="${esc(p.requestId)}" data-behavior="allow" data-value="">Allow</button>
                 <button class="btn small" data-answer data-request-id="${esc(p.requestId)}" data-behavior="always" data-value="">Always allow</button>
                 <button class="btn small danger" data-answer data-request-id="${esc(p.requestId)}" data-behavior="deny" data-value="">Deny</button>`
    } else if (opts.length) {
      actions = opts.map((o) => `<button class="btn small" data-answer data-request-id="${esc(p.requestId)}" data-behavior="allow" data-value="${esc(o)}">${esc(String(o).slice(0, 42))}</button>`).join(' ')
    } else {
      actions = `<input id="px-text" type="text" placeholder="type your answer…" style="flex:1;min-width:200px" />
                 <button class="btn small primary" data-answer-text="1" data-request-id="${esc(p.requestId)}" data-behavior="allow">Send</button>`
    }
    return `<div class="px-card ${isQ || isOptimal ? 'q' : ''}" data-request-id="${esc(p.requestId)}">
      <div class="px-head">${isQ || isOptimal ? '❓ Claude is asking' : '🛡 ' + esc(toolName) + ' needs approval'}</div>
      ${isOptimal ? '' : inputText ? '<div class="px-body"><pre>' + escapeHtml(inputText) + '</pre></div>' : ''}
      <div class="px-actions">${actions}</div>
    </div>`
  }

  function questionCardHtml(p, questions) {
    const body = questions.map((q, qi) => {
      const opts = Array.isArray(q.options) ? q.options : []
      const options = opts.map((o) => {
        const value = o.value !== undefined && o.value !== null ? o.value : o.label
        return `<button class="opt ${q.multiSelect ? 'opt-multi' : ''}" data-answer data-behavior="allow"
          data-value="${esc(value)}" data-multi="${q.multiSelect ? '1' : ''}" ${q.multiSelect ? `data-qidx="${qi}"` : ''}>
          <span class="opt-label">${esc(o.label || value)}</span>
          ${o.description ? `<span class="opt-desc">${esc(o.description)}</span>` : ''}
        </button>`
      }).join('')
      return `<div class="q-block">
        ${q.header ? `<span class="q-header">${esc(q.header)}${q.multiSelect ? ' · multiple allowed' : ''}</span>` : ''}
        <div class="q-text">${esc(q.question || '')}</div>
        <div class="q-opts">${options || '<div class="muted">—</div>'}</div>
        ${q.multiSelect ? `<button class="btn small primary opt-done" data-multi-done="1" data-qidx="${qi}">Done ✓</button>` : ''}
      </div>`
    }).join('')
    return `<div class="px-card q" data-request-id="${esc(p.requestId)}">
      <div class="px-head">❓ Claude is asking ${questions.length > 1 ? '(' + questions.length + ')' : ''}</div>
      ${body}
      <div class="q-custom">
        <div class="q-custom-label">✍️ Type your own answer</div>
        <div class="q-custom-row">
          <input class="q-custom-input" type="text" placeholder="e.g. HyperFrames, or anything you want to tell Claude…" />
          <button class="btn small primary" data-answer data-behavior="allow" data-custom="1">Send ↵</button>
        </div>
      </div>
    </div>`
  }

  async function selectSession(id) {
    sessState.selected = id
    document.querySelectorAll('#sess-list [data-sid]').forEach((b) => b.classList.toggle('active', Number(b.dataset.sid) === id))
    const s = sessState.list.find((x) => x.id === id) || (await invoke('sessions:list')).find((x) => x.id === id)
    if (!s) return
    const events = await invoke('session:events', { sessionId: id })
    sessState.lastEvents = events || []
    const wrap = $('#sess-detail')
    if (wrap) wrap.innerHTML = sessDetailHtml(s, sessState.lastEvents)
    renderSkillChips()
    const follow = $('#sess-follow')
    if (follow) follow.addEventListener('change', () => { sessState.follow = follow.checked })
    const log = $('#sess-log')
    if (log && sessState.follow) log.scrollTop = log.scrollHeight
    const card = wrap && wrap.querySelector('.px-card')
    if (card) {
      setTimeout(() => {
        try { card.scrollIntoView({ block: 'nearest' }) } catch {}
      }, 50)
    }
  }

  async function onRun() {
    const projectId = Number($('#sn-proj').value)
    if (!projectId) return toast('Choose a project first')
    const project = state.projects.find((p) => p.id === projectId)
    const prompt = $('#sn-prompt').value.trim()
    const text = buildSkillsPrompt(prompt)
    const tool = $('#sn-tool').value
    const skipPerms = $('#sn-perms').checked
    const r = await invoke('autopilot:run', { projectId, tool, prompt: text, skipPerms, model: ($('#sn-model') || {}).value ? ($('#sn-model').value.trim()) : null })
    if (!r || !r.sessionId) return toast('Run did not start')
    sessState.selected = r.sessionId
    $('#sn-prompt').value = ''
    sessState.skills = []
    renderSkillChips()
    toast(`Run started → ${project.name} (session ${r.sessionId})`)
    await refreshSessionsView(false)
  }

  async function refreshSessionsView(keepSelection = true) {
    const list = await invoke('sessions:list')
    sessState.list = list
    await mergePending()
    const c = { active: 0, paused: 0, waiting: 0, done: 0 }
    for (const s of list) c[sessStatus(s)]++
    for (const [k, v] of Object.entries(c)) {
      const el = document.querySelector('#cnt-' + k)
      if (el) el.textContent = v
    }
    document.querySelectorAll('[data-rtab]').forEach((t) => {
      const span = t.querySelector('.rtab-count')
      if (span) span.textContent = t.dataset.rtab === 'all' ? list.length : c[t.dataset.rtab]
    })
    const running = list.filter((s) => sessStatus(s) === 'active' || sessStatus(s) === 'waiting' || sessStatus(s) === 'paused').length
    const lc = $('#sn-livecount')
    if (lc) lc.textContent = running ? `● ${running} live` : '0 live'
    const wrap = $('#sess-list')
    if (!wrap) return
    wrap.innerHTML = sessListHtml(list)
    document.querySelectorAll('#sess-list [data-sid]').forEach((b) => b.addEventListener('click', () => selectSession(Number(b.dataset.sid))))
    const sel = list.find((s) => s.id === sessState.selected)
    if (sel) selectSession(sel.id)
  }

  function appendLineLive(kind, text) {
    const log = $('#sess-log')
    if (!log) return
    if (kind === 'think') {
      if (sessState.logMode === 'dense') {
        const last = log.lastElementChild
        if (last && last.classList.contains('d-think')) {
          last.dataset.n = String((+last.dataset.n || 1) + 1)
          last.textContent = `· thinking ×${last.dataset.n}`
        } else {
          const div = document.createElement('div')
          div.className = 'ev d-think'
          div.dataset.n = '1'
          div.textContent = '· thinking'
          log.appendChild(div)
        }
        if (sessState.follow) log.scrollTop = log.scrollHeight
        return
      }
      const last = log.lastElementChild
      if (last && last.classList.contains('t-think')) {
        last.dataset.n = String((+last.dataset.n || 1) + 1)
        last.textContent = `💭 thinking ×${last.dataset.n}`
      } else {
        const div = document.createElement('div')
        div.className = 'ev t-think'
        div.dataset.n = '1'
        div.textContent = '💭 thinking'
        log.appendChild(div)
      }
      if (sessState.follow) log.scrollTop = log.scrollHeight
      return
    }
    insertLiveLine(log, kind, text)
    while (log.children.length > 4000) log.removeChild(log.firstChild)
    if (sessState.follow) log.scrollTop = log.scrollHeight
  }

  function insertLiveLine(log, kind, text) {
    if (sessState.logMode === 'dense') {
      log.insertAdjacentHTML('beforeend', denseLineHtml(kind, String(text || ''), true))
      return
    }
    log.insertAdjacentHTML('beforeend', eventLineHtml(kind, String(text || ''), true))
  }

  function bindOverlayActions() {
    $('#term-restart').addEventListener('click', startTerm)
    $('#term-ctrl-c').addEventListener('click', () => termOverlayProject && H.invoke('term:write', { projectId: termOverlayProject.id, data: '\x03' }))
    $('#term-close').addEventListener('click', () => {
      if (termOverlayProject) H.invoke('term:kill', { projectId: termOverlayProject.id })
      $('#terminal-overlay').classList.add('hidden')
      tearDownTerm()
    })
    $('#terminal-tool').addEventListener('change', () => { if (termOverlayProject && state.termSession) { H.invoke('term:kill', { projectId: termOverlayProject.id }); startTerm() } else if (termOverlayProject) startTerm() })
    $('#terminal-model').addEventListener('change', () => {
      const v = (($('#terminal-model') || {}).value || '').trim()
      invoke('settings:put', { key: 'run_model', value: v })
      if (!termOverlayProject) return
      const tool = $('#terminal-tool').value
      if (tool === 'claude' || tool === 'opencode') {
        if (state.termSession) { H.invoke('term:kill', { projectId: termOverlayProject.id }); startTerm() }
        else startTerm()
      } else if (!state.termSession) {
        startTerm()
      }
    })
    $('#fb-close').addEventListener('click', closeFbOverlay)
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (!$('#fb-overlay').classList.contains('hidden')) { closeFbOverlay(); return }
        $('#terminal-overlay').classList.add('hidden')
        tearDownTerm()
      }
    })
    main.addEventListener('click', (e) => {
      const b = e.target.closest('[data-back]')
      if (b) setView(b.dataset.back)
    })
    $('#panic').addEventListener('click', async () => {
      if (!confirm('☣ Stop ALL sessions?\\n\\nKills every live terminal and every running autopilot across all projects.')) return
      const r = await invoke('panic:all')
      sessState.pending = {}
      const liveKeys = Object.keys(sessState.live)
      for (const k of liveKeys) sessState.live[k] = 'ended'
      toast(`☣ Panic — stopped ${r.pty} terminal + ${r.runs} run(s)`)
      if (document.querySelector('#sess-detail')) refreshSessionsView()
    })
  }

  H.on('term:data', (p) => {
    if (state.term && termOverlayProject && p.projectId === termOverlayProject.id) {
      state.term.write(p.data)
    }
  })
  H.on('term:exit', (p) => {
    if (state.term && termOverlayProject && p.projectId === termOverlayProject.id) {
      state.term.write('\x1b[33m\r\n[session ended — click Restart to launch again]\x1b[0m\r\n')
      state.termSession = null
    }
    if ($('#sess-log')) refreshSessionsView()
  })
  H.on('term:error', (p) => {
    toast(`${p.tool}: ${p.message}`)
    if (state.term) state.term.write(`\x1b[31m${p.message}\x1b[0m\r\n`)
  })
  H.on('autopilot:log', (p) => {
    if (p.kind === 'sys' && p.text === 'task started') return
    if (studioChat.sessionId && Number(p.sessionId) === studioChat.sessionId) {
      if (studioChat.bubble && p.kind === 'ai') {
        studioChat.bubble.textContent = (studioChat.bubble.textContent === '…' ? '' : studioChat.bubble.textContent) + (p.text || '') + '\n'
        studioChat.bubble.textContent = studioChat.bubble.textContent.trim()
        const log = $('#chat-log')
        if (log) log.scrollTop = log.scrollHeight
      }
      return
    }
    if (!$('#sess-log')) return
    if (sessState.selected == null || Number(p.sessionId) === sessState.selected || (sessState.selected == null) || (p.sessionId === 'error')) {
      appendLineLive(p.kind, p.text || '')
    }
    const lc = $('#sn-livecount')
    if (lc) lc.textContent = '● live'
  })
  function renderNavBadge() {
    const cnt = Object.keys(sessState.pending).length
    const nav = document.querySelector('#nav [data-view="report"]')
    if (!nav) return
    let b = nav.querySelector('.nav-badge')
    if (cnt > 0) {
      if (!b) {
        b = document.createElement('span')
        b.className = 'nav-badge'
        nav.appendChild(b)
      }
      b.textContent = cnt
    } else if (b) {
      b.remove()
    }
  }

  H.on('autopilot:request', (p) => {
    sessState.pending[p.requestId] = p
    sessState.live[p.sessionId] = 'waiting'
    toast(`⏳ ${p.tool === 'AskUserQuestion' ? 'Claude asks a question' : p.tool + ' needs approval'} — session ${p.sessionId}`)
    renderNavBadge()
    if (document.querySelector('#sess-detail')) {
      refreshSessionsView()
      const hasHere = Object.values(sessState.pending).some((x) => x.sessionId === sessState.selected)
      if (!hasHere) {
        sessState.selected = p.sessionId
        selectSession(p.sessionId)
      }
    }
  })
  H.on('autopilot:state', (p) => {
    sessState.live[p.sessionId] = p.state
    if (document.querySelector('#sess-detail')) refreshSessionsView()
  })
  H.on('autopilot:done', (p) => {
    if (p.sessionId === 'error') return
    if (studioChat.sessionId && Number(p.sessionId) === studioChat.sessionId) {
      studioChat.running = false
      if (studioChat.bubble) {
        const txt = studioChat.bubble.textContent === '…' ? 'Done.' : studioChat.bubble.textContent
        studioChat.history.push({ role: 'assistant', text: txt })
        saveChatHistory()
      }
      studioChat.bubble = null
      studioChat.sessionId = null
      invoke('studio:info').then((i) => {
        if (i && i.lastAgentId) {
          studioChat.agentId = i.lastAgentId
          invoke('settings:put', { key: 'meme_chat_agent_id', value: i.lastAgentId })
        }
      }).then(() => refreshStudioFiles())
      renderChatState()
      return
    }
    const s = sessState.list.find((x) => x.id === p.sessionId)
    if (s) {
      s.status = 'ended'
      s.exit_code = p.code
    }
    sessState.live[p.sessionId] = 'ended'
    const pendingKeys = Object.keys(sessState.pending).filter((k) => sessState.pending[k].sessionId === p.sessionId)
    for (const k of pendingKeys) delete sessState.pending[k]
    renderNavBadge()
    refreshSessionsView()
  })
  H.on('ideas:changed', () => { toast('Idea pool updated'); if ($('#main h1')?.textContent.includes('Idea Pool')) renderIdeas() })
  H.on('outputs:changed', () => { if (state.activeProject && document.querySelector('#main h1')?.textContent.includes('Outputs')) renderOutputs() })
  H.on('assets:changed', () => { if ($('#main h1')?.textContent.includes('Brand Assets')) renderAssets() })
  H.on('activities', () => { if ($('#main h1')?.textContent === 'Activity') renderActivity() })
  H.on('create:changed', () => { if (document.getElementById('create-items')) refreshCreateItems() })

  document.querySelectorAll('.nav-item').forEach((b) => b.addEventListener('click', () => setView(b.dataset.view)))
  bindOverlayActions()
  initSlashEngine()

  async function refreshSchedBadge() {
    const el = document.getElementById('sched-badge')
    if (!el) return
    const parts = []
    try {
      const [memEn, memNext, memRun, vidEn, vidNext, vidRun, smEn, smNext, smRun] = await Promise.all([
        invoke('settings:get', { key: 'meme_sched_enabled' }),
        invoke('settings:get', { key: 'meme_sched_next_run' }),
        invoke('settings:get', { key: 'meme_sched_running' }),
        invoke('settings:get', { key: 'video_sched_enabled' }),
        invoke('settings:get', { key: 'video_sched_next_run' }),
        invoke('settings:get', { key: 'video_sched_running' }),
        invoke('settings:get', { key: 'memestatic_sched_enabled' }),
        invoke('settings:get', { key: 'memestatic_sched_next_run' }),
        invoke('settings:get', { key: 'memestatic_sched_running' }),
      ])
      if (memRun || vidRun || smRun) {
        el.classList.remove('off')
        el.innerHTML = '⏰ Bots: RUN NOW · ' + [memRun ? 'memes' : '', smRun ? 'static memes' : '', vidRun ? 'videos' : ''].filter(Boolean).join(' & ')
        return
      }
      if (memEn === '1') parts.push(`memes ${memNext ? msToWall(new Date(memNext).getTime()).slice(-5) : '…'}`)
      if (smEn === '1') parts.push(`static memes ${smNext ? msToWall(new Date(smNext).getTime()).slice(-5) : '…'}`)
      if (vidEn === '1') parts.push(`videos ${vidNext ? msToWall(new Date(vidNext).getTime()).slice(-5) : '…'}`)
      if (parts.length) {
        el.classList.remove('off')
        el.innerHTML = '⏰ Bots: ON · ' + parts.join(' · ')
      } else {
        el.classList.add('off')
        el.textContent = '⏰ Bots: off'
      }
    } catch {
      el.classList.add('off')
      el.textContent = '⏰ Bots: off'
    }
  }
  const schedBadgeEl = document.getElementById('sched-badge')
  if (schedBadgeEl) schedBadgeEl.addEventListener('click', () => setView('memes'))
  refreshSchedBadge()
  setInterval(refreshSchedBadge, 15000)

  function qcTag(v, score) {
    if (!v) return '<span class="tag gray">pending</span>'
    const cls = v === 'pass' ? 'green' : v === 'fail' ? 'red' : 'gray'
    return `<span class="tag ${cls}">${esc(v)}${score != null && score !== '' ? ' ' + Number(score).toFixed(2) : ''}</span>`
  }

  function registryDisabledCard() {
    return `<div class="card"><div class="muted">Registry is not connected. Put a Postgres connection string in <code>data/registry.json</code> and restart the app.</div></div>`
  }

  async function renderRegistry() {
    const status = await invoke('registry:status').catch(() => ({ enabled: false }))
    if (!status || !status.enabled) {
      main.innerHTML = `
        <h1 class="page-title">Registry</h1>
        <div class="page-sub">Postgres content registry — anti-duplication + tracking across every studio.</div>
        ${registryDisabledCard()}`
      return
    }
    const stats = await invoke('registry:stats', { days: 30 }).catch(() => ({ ok: false }))
    const rag = await invoke('rag:status').catch(() => ({ enabled: false, configured: false }))
    const t = (stats && stats.totals) || {}
    const qcTotal = (t.qc_pass || 0) + (t.qc_fail || 0)
    const qcRate = qcTotal ? Math.round((t.qc_pass / qcTotal) * 100) + '%' : '—'
    const byStudio = (stats && stats.byStudio) || []
    let accounts = []
    try { accounts = await invoke('fb:list') } catch { accounts = [] }
    main.innerHTML = `
      <h1 class="page-title">Registry</h1>
      <div class="page-sub">Every asset stored in Postgres, with duplicate checks and QC verdicts (last 30 days).</div>
      <div class="card mt">
        <div class="row">
          <h3 style="margin:0">Mode</h3>
          <span class="tag ${rag.enabled ? 'green' : (rag.configured ? 'red' : 'gray')}">${rag.enabled ? 'RAG' : (rag.configured ? 'RAG — no API key' : 'Standard (no RAG)')}</span>
          <span class="muted">provider ${esc(rag.provider || '—')} · ${esc(rag.model || '—')}${rag.dims ? ' · ' + rag.dims + 'd' : ''}</span>
          <button class="btn small" id="rag-toggle">${rag.configured ? 'Switch to Standard' : 'Switch to RAG'}</button>
        </div>
        <div class="muted mt">
          <b>Standard</b> — exact (sha256) + perceptual (pHash) + source-window dedup. The original pipeline; nothing else runs.<br/>
          <b>RAG</b> — adds semantic duplicate detection ("same idea, reworded") and a <b>SIMILAR PAST POSTS</b> block in the generation loop.
        </div>
        ${rag.configured && !rag.enabled ? '<div class="mt" style="color:var(--red)">RAG is switched on but no API key is set — add <code>rag.apiKey</code> (or the env var) in data/registry.json. Falling back to Standard until then.</div>' : ''}
        ${rag.error ? `<div class="mt" style="color:var(--red)">RAG error: ${esc(rag.error)}</div>` : ''}
      </div>
      <div class="grid cols-4">
        ${statCard('Assets (30d)', t.recent_assets ?? 0)}
        ${statCard('Published', t.published ?? 0)}
        ${statCard('Duplicates blocked', t.duplicates_blocked ?? 0)}
        ${statCard('QC pass rate', qcRate)}
      </div>
      <div class="grid cols-4 mt">
        ${statCard('Checks run', t.checks_run ?? 0)}
        ${statCard('QC fail', t.qc_fail ?? 0)}
        ${statCard('QC pending', t.qc_pending ?? 0)}
        ${statCard('Feedback', (t.feedback_count ?? 0) + (t.feedback_avg != null ? ' · ' + t.feedback_avg + '★' : ''))}
      </div>
      <div class="card mt">
        <h3>By studio</h3>
        <div class="row">${byStudio.length ? byStudio.map((s) => `<span class="tag">${esc(s.studio || '—')}: ${s.n}</span>`).join('') : '<span class="muted">No assets yet.</span>'}</div>
      </div>
      <div class="card mt">
        <h3>Assets</h3>
        <div class="row mt">
          <select id="reg-page"><option value="">All pages</option>${accounts.map((a) => `<option value="${esc(a.page_id)}">${esc(a.page_name || a.page_id)}</option>`).join('')}</select>
          <select id="reg-studio"><option value="">All studios</option><option>video</option><option>static</option><option>meme</option></select>
          <input class="grow" id="reg-search" placeholder="Search topic / title / caption" />
          <button class="btn" id="reg-refresh">Refresh</button>
        </div>
        <div id="reg-table" class="mt"><div class="muted">Loading…</div></div>
      </div>
    `
    const loadTable = async () => {
      const pageId = $('#reg-page').value || null
      const studio = $('#reg-studio').value || null
      const search = $('#reg-search').value.trim() || null
      const res = await invoke('registry:assets', { pageId, studio, search, limit: 200 }).catch(() => ({ ok: false, rows: [] }))
      const rows = (res && res.rows) || []
      $('#reg-table').innerHTML = !rows.length ? '<div class="muted">No assets match.</div>' : `
        <table class="crud"><thead><tr><th>Topic</th><th>Studio</th><th>Status</th><th>QC</th><th>Generated</th><th>Post</th></tr></thead><tbody>
        ${rows.map((r) => `<tr>
          <td>${esc(r.topic || r.title || r.caption || '#' + r.id)}</td>
          <td>${esc(r.studio || '—')}</td>
          <td><span class="tag ${r.status === 'published' ? 'green' : 'gray'}">${esc(r.status || '—')}</span></td>
          <td>${qcTag(r.qc_verdict, r.qc_score)}</td>
          <td>${esc(String(r.generated_at || '').slice(0, 16).replace('T', ' '))}</td>
          <td>${r.permalink ? `<a href="#" class="reg-link" data-url="${esc(r.permalink)}">open</a>` : '—'}</td>
        </tr>`).join('')}
        </tbody></table>`
      document.querySelectorAll('.reg-link').forEach((a) => a.addEventListener('click', (e) => {
        e.preventDefault()
        invoke('open:external', { url: a.dataset.url }).catch(() => {})
      }))
    }
    $('#reg-refresh').addEventListener('click', loadTable)
    $('#rag-toggle').addEventListener('click', async () => {
      const next = !rag.configured
      try {
        await invoke('rag:setEnabled', { enabled: next })
        toast('Mode: ' + (next ? 'RAG' : 'Standard'))
        await renderRegistry()
      } catch (e) { toast('Failed: ' + e.message) }
    })
    $('#reg-page').addEventListener('change', loadTable)
    $('#reg-studio').addEventListener('change', loadTable)
    $('#reg-search').addEventListener('keydown', (e) => { if (e.key === 'Enter') loadTable() })
    await loadTable()
  }

  async function renderFeedback() {
    const status = await invoke('registry:status').catch(() => ({ enabled: false }))
    if (!status || !status.enabled) {
      main.innerHTML = `
        <h1 class="page-title">Feedback</h1>
        <div class="page-sub">Manual human feedback about a static, video or meme — stored in Postgres.</div>
        ${registryDisabledCard()}`
      return
    }
    let accounts = []
    try { accounts = await invoke('fb:list') } catch { accounts = [] }
    let assets = []
    try { const r = await invoke('registry:assets', { limit: 60 }); assets = (r && r.rows) || [] } catch { assets = [] }
    main.innerHTML = `
      <h1 class="page-title">Feedback</h1>
      <div class="page-sub">Anyone can leave manual feedback on a static, video or meme. Stored in the Postgres registry.</div>
      <div class="card">
        <h3>Give feedback</h3>
        <div class="row mt">
          <select id="fbk-studio"><option value="static">Static</option><option value="video">Video</option><option value="meme">Meme</option></select>
          <select id="fbk-page"><option value="">— page (optional) —</option>${accounts.map((a) => `<option value="${esc(a.page_id)}">${esc(a.page_name || a.page_id)}</option>`).join('')}</select>
          <input id="fbk-ref" class="grow" list="fbk-assets" placeholder="Asset reference — permalink / post id / file path (optional)" />
          <datalist id="fbk-assets">${assets.map((a) => `<option value="${esc(a.permalink || a.file_path || '#' + a.id)}">${esc((a.studio || '') + ' · ' + (a.topic || a.title || ''))}</option>`).join('')}</datalist>
        </div>
        <div class="row mt">
          <select id="fbk-rating"><option value="">No rating</option><option value="5">★★★★★ 5</option><option value="4">★★★★ 4</option><option value="3">★★★ 3</option><option value="2">★★ 2</option><option value="1">★ 1</option></select>
          <select id="fbk-sentiment"><option value="">— sentiment —</option><option>positive</option><option>neutral</option><option>negative</option></select>
          <input id="fbk-reviewer" placeholder="Your name (optional)" />
        </div>
        <textarea id="fbk-comment" rows="3" placeholder="What did you think? What should improve?" style="width:100%;margin-top:10px;background:var(--panel-2);border:1px solid var(--border);color:var(--text);border-radius:8px;padding:8px;font-family:inherit"></textarea>
        <div class="row mt"><button class="btn primary" id="fbk-save">Submit feedback</button><span class="muted" id="fbk-msg"></span></div>
      </div>
      <div class="card mt">
        <h3>Recent feedback</h3>
        <div class="row mt">
          <select id="fbk-fstudio"><option value="">All studios</option><option>video</option><option>static</option><option>meme</option></select>
          <button class="btn" id="fbk-refresh">Refresh</button>
        </div>
        <div id="fbk-list" class="mt"><div class="muted">Loading…</div></div>
      </div>
    `
    const loadList = async () => {
      const studio = $('#fbk-fstudio').value || null
      const res = await invoke('feedback:list', { studio, limit: 200 }).catch(() => ({ ok: false, rows: [] }))
      const rows = (res && res.rows) || []
      $('#fbk-list').innerHTML = !rows.length ? '<div class="muted">No feedback yet.</div>' : `
        <table class="crud"><thead><tr><th>When</th><th>Studio</th><th>Rating</th><th>Sentiment</th><th>Asset</th><th>Comment</th><th>By</th></tr></thead><tbody>
        ${rows.map((r) => `<tr>
          <td>${esc(String(r.created_at || '').slice(0, 16).replace('T', ' '))}</td>
          <td>${esc(r.studio || '—')}</td>
          <td>${r.rating ? '★'.repeat(Number(r.rating)) : '—'}</td>
          <td>${r.sentiment ? `<span class="tag ${r.sentiment === 'positive' ? 'green' : r.sentiment === 'negative' ? 'red' : 'gray'}">${esc(r.sentiment)}</span>` : '—'}</td>
          <td>${esc(r.asset_topic || r.asset_title || r.asset_ref || '—')}</td>
          <td>${esc(r.comment || '')}</td>
          <td>${esc(r.reviewer || '—')}</td>
        </tr>`).join('')}
        </tbody></table>`
    }
    $('#fbk-save').addEventListener('click', async () => {
      const pageSel = $('#fbk-page')
      const payload = {
        studio: $('#fbk-studio').value,
        pageId: pageSel.value || null,
        pageName: pageSel.value && pageSel.selectedOptions[0] ? pageSel.selectedOptions[0].textContent : null,
        assetRef: $('#fbk-ref').value.trim() || null,
        rating: $('#fbk-rating').value ? Number($('#fbk-rating').value) : null,
        sentiment: $('#fbk-sentiment').value || null,
        comment: $('#fbk-comment').value.trim() || null,
        reviewer: $('#fbk-reviewer').value.trim() || null,
      }
      if (!payload.comment && !payload.rating && !payload.sentiment) { toast('Add a rating, sentiment or comment'); return }
      $('#fbk-msg').textContent = 'Saving…'
      try {
        await invoke('feedback:add', payload)
        $('#fbk-comment').value = ''
        $('#fbk-msg').textContent = 'Saved ✓'
        toast('Feedback saved')
        await loadList()
      } catch (e) { $('#fbk-msg').textContent = 'Failed: ' + e.message }
      setTimeout(() => { const m = $('#fbk-msg'); if (m) m.textContent = '' }, 3000)
    })
    $('#fbk-refresh').addEventListener('click', loadList)
    $('#fbk-fstudio').addEventListener('change', loadList)
    await loadList()
  }

  async function renderPerformance() {
    const status = await invoke('registry:status').catch(() => ({ enabled: false }))
    if (!status || !status.enabled) {
      main.innerHTML = `
        <h1 class="page-title">Performance</h1>
        <div class="page-sub">Reach, likes, comments and views per published post.</div>
        ${registryDisabledCard()}`
      return
    }
    let accounts = []
    try { accounts = await invoke('fb:list') } catch { accounts = [] }
    main.innerHTML = `
      <h1 class="page-title">Performance</h1>
      <div class="page-sub">Facebook metrics for every published post, stored in Postgres. <b>Views</b> = plays; <b>Viewers</b> = unique views (regular videos only — Reels don't expose unique viewers).</div>
      <div class="row mt">
        <span class="muted">Window:</span>
        <select id="perf-days"><option value="7">Last 7 days</option><option value="14">Last 14 days</option><option value="30" selected>Last 30 days</option><option value="90">Last 90 days</option></select>
        <input type="date" id="perf-from" title="From date" />
        <span class="muted">to</span>
        <input type="date" id="perf-to" title="To date" />
        <span class="muted" id="perf-window"></span>
      </div>
      <div class="grid cols-4" id="perf-stats"><div class="card"><div class="muted">Loading…</div></div></div>
      <div class="card mt">
        <div class="row">
          <select id="perf-page"><option value="">All pages</option>${accounts.map((a) => `<option value="${esc(a.page_id)}">${esc(a.page_name || a.page_id)}</option>`).join('')}</select>
          <select id="perf-studio"><option value="">All studios</option><option>video</option><option>static</option><option>meme</option></select>
          <button class="btn" id="perf-refresh">Refresh</button>
          <button class="btn primary" id="perf-poll">Poll now</button>
          <button class="btn" id="perf-backfill" title="Import this page's older Facebook posts into the registry so they can be measured">Backfill history</button>
          <button class="btn" id="perf-csv" title="Import per-post Views/Viewers from the Facebook Content Library 'Export data' CSV">Import insights CSV</button>
          <span class="muted" id="perf-msg"></span>
        </div>
        <div id="perf-table" class="mt"><div class="muted">Loading…</div></div>
      </div>
      <div class="card mt">
        <h3>Page metrics (daily)</h3>
        <div id="perf-page-table" class="mt"><div class="muted">Loading…</div></div>
      </div>
    `
    const setPreset = (days) => {
      const iso = (d) => d.toISOString().slice(0, 10)
      $('#perf-from').value = iso(new Date(Date.now() - Number(days) * 86400000))
      $('#perf-to').value = iso(new Date())
    }
    setPreset(Number($('#perf-days').value) || 30)
    const load = async () => {
      const pageId = $('#perf-page').value || null
      const studio = $('#perf-studio').value || null
      const from = $('#perf-from').value || null
      const to = $('#perf-to').value || null
      const latest = await invoke('performance:latest', { pageId, studio, from, to, limit: 300 }).catch(() => ({ ok: false, rows: [] }))
      const digest = await invoke('performance:digest', { pageId, from, to }).catch(() => ({ ok: false }))
      const pageRes = await invoke('performance:page', { pageId, from, to }).catch(() => ({ ok: false, rows: [] }))
      const prows = (pageRes && pageRes.rows) || []
      const pageViews = prows.reduce((a, r) => a + Number(r.video_views || 0), 0)
      const pageViewers = prows.reduce((a, r) => a + Number(r.viewers || 0), 0)
      const t = (digest && digest.totals) || {}
      const range = (digest && digest.range) || (latest && latest.range) || {}
      $('#perf-window').textContent = range.from && range.to ? `— ${range.from} → ${range.to}` : ''
      $('#perf-stats').innerHTML = [
        statCard('Measured posts', t.measured ?? 0),
        statCard('Views (posts)', t.video_views ?? 0),
        statCard('Views (page)', pageViews),
        statCard('Viewers (page)', pageViewers),
        statCard('Likes', t.likes ?? 0),
        statCard('Comments', t.comments ?? 0),
        statCard('Shares', t.shares ?? 0),
        statCard('Engagement', t.engagement ?? 0),
      ].join('')
      const rows = (latest && latest.rows) || []
      const pname = (id) => { const a = accounts.find((x) => String(x.page_id) === String(id)); return a ? (a.page_name || id) : id }
      $('#perf-table').innerHTML = !rows.length
        ? '<div class="muted">No performance data yet. Click “Poll now”.</div>'
        : `<table class="crud"><thead><tr><th>Post</th><th>Page</th><th>Studio</th><th>Views</th><th>Viewers</th><th>Likes</th><th>Comments</th><th>Shares</th><th>Watch s</th><th>Eng %</th><th>Captured</th><th>Link</th></tr></thead><tbody>
        ${rows.map((r) => `<tr>
          <td>${esc(r.topic || r.title || r.post_id)}</td>
          <td>${esc(pname(r.page_id))}</td>
          <td>${esc(r.studio || '—')}</td>
          <td>${r.video_views ?? '—'}</td>
          <td>${r.video_views_unique ?? '—'}</td>
          <td>${r.likes ?? '—'}</td>
          <td>${r.comments ?? '—'}</td>
          <td>${r.shares ?? '—'}</td>
          <td>${r.avg_watch_time != null ? Number(r.avg_watch_time).toFixed(2) : '—'}</td>
          <td>${r.engagement_rate != null ? r.engagement_rate : '—'}</td>
          <td>${esc(String(r.captured_at || '').slice(0, 16).replace('T', ' '))}</td>
          <td>${r.permalink ? `<a href="#" class="perf-link" data-url="${esc(r.permalink)}">open</a>` : '—'}</td>
        </tr>`).join('')}
        </tbody></table>`
      document.querySelectorAll('.perf-link').forEach((a) => a.addEventListener('click', (e) => {
        e.preventDefault()
        invoke('open:external', { url: a.dataset.url }).catch(() => {})
      }))
      $('#perf-page-table').innerHTML = !prows.length
        ? '<div class="muted">No page metrics yet.</div>'
        : `<table class="crud"><thead><tr><th>Day</th><th>Page</th><th>Engagements</th><th>Views</th><th>Viewers</th><th>View time (s)</th><th>Media views</th><th>Page views</th><th>Follows</th></tr></thead><tbody>
        ${prows.map((r) => `<tr>
          <td>${esc(String(r.day || '').slice(0, 10))}</td>
          <td>${esc(pname(r.page_id))}</td>
          <td>${r.post_engagements ?? '—'}</td>
          <td>${r.video_views ?? '—'}</td>
          <td>${r.viewers ?? '—'}</td>
          <td>${r.video_view_time_ms != null ? (Number(r.video_view_time_ms) / 1000).toFixed(0) : '—'}</td>
          <td>${r.media_views ?? '—'}</td>
          <td>${r.page_views ?? '—'}</td>
          <td>${r.follows ?? '—'}</td>
        </tr>`).join('')}
        </tbody></table>`
    }
    $('#perf-refresh').addEventListener('click', load)
    $('#perf-days').addEventListener('change', () => { setPreset($('#perf-days').value); load() })
    $('#perf-from').addEventListener('change', load)
    $('#perf-to').addEventListener('change', load)
    $('#perf-page').addEventListener('change', load)
    $('#perf-studio').addEventListener('change', load)
    $('#perf-poll').addEventListener('click', async () => {
      $('#perf-msg').textContent = 'Polling Facebook…'
      try {
        const r = await invoke('performance:poll', { days: 30 })
        $('#perf-msg').textContent = `Polled ${r.posts} post(s), stored ${r.stored}`
        await load()
      } catch (e) { $('#perf-msg').textContent = 'Failed: ' + e.message }
      setTimeout(() => { const m = $('#perf-msg'); if (m) m.textContent = '' }, 5000)
    })
    $('#perf-csv').addEventListener('click', async () => {
      try {
        const pick = await invoke('performance:pickCsv')
        if (!pick || !pick.ok || !pick.path) return
        $('#perf-msg').textContent = 'Importing CSV…'
        const r = await invoke('performance:importCsv', { filePath: pick.path, pageId: $('#perf-page').value || null })
        if (!r.ok) { $('#perf-msg').textContent = 'Import failed: ' + (r.error || 'unknown') + (r.headers ? ' | headers: ' + r.headers.join(', ') : ''); return }
        $('#perf-msg').textContent = `CSV: ${r.matched}/${r.rows} matched (${r.updated} updated, ${r.inserted} inserted)`
        await load()
      } catch (e) { $('#perf-msg').textContent = 'Failed: ' + e.message }
      setTimeout(() => { const m = $('#perf-msg'); if (m) m.textContent = '' }, 12000)
    })
    $('#perf-backfill').addEventListener('click', async () => {
      const pageId = $('#perf-page').value || null
      $('#perf-msg').textContent = 'Importing post history' + (pageId ? ' for this page' : ' for all pages') + '…'
      try {
        const r = await invoke('performance:backfill', { pageId, days: 90 })
        $('#perf-msg').textContent = `Backfilled ${r.added} post(s) — polling metrics…`
        await invoke('performance:poll', { pageId, days: 30 }).catch(() => {})
        await load()
        $('#perf-msg').textContent = `Backfilled ${r.added} post(s) and polled metrics`
      } catch (e) { $('#perf-msg').textContent = 'Failed: ' + e.message }
      setTimeout(() => { const m = $('#perf-msg'); if (m) m.textContent = '' }, 8000)
    })
    await load()
  }


  window.__vh = {
    extractQuestions,
    pendingCardHtml,
    questionCardHtml,
    sessLogHtml,
    setPending: (p) => { sessState.pending[p.requestId] = p; sessState.live[p.sessionId] = p.askType === 'question' ? 'waiting' : sessState.live[p.sessionId] || 'waiting' },
    clearPending: () => { sessState.pending = {} },
  }

  ;(async () => {
    const info = await invoke('app:info')
    state.tools = info.tools
    const names = { claude: 'Claude Code', codex: 'Codex', opencode: 'OpenCode' }
    $('#tools-status').innerHTML = Object.entries(state.tools)
      .map(([k, ok]) => `<span class="tag ${ok ? 'green' : 'red'}">${ok ? names[k] : k + '?'}</span>`)
      .join(' ')
    $('#app-version').textContent = 'v' + info.version
    await refreshProjects()
    setView('dashboard')
  })()
})()
