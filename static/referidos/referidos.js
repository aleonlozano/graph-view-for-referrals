(function () {
  const el = document.getElementById('graph');
  const baseFromTemplate = el.getAttribute('data-api-base') || '/api/referidos/ROOT/';
  const API_BASE = baseFromTemplate.replace(/ROOT\/?$/, ''); // "/api/referidos/"
  const EXPORT_BASE = API_BASE.replace(/\/referidos\/?$/, '/export_xlsx/');
  const EXPORT_NODE_BASE = API_BASE.replace(/\/referidos\/?$/, '/export_xlsx_direct/');

  // Config
  const MAX_NODES = 10000;
  const BATCH_SIZE = 240;
  let maxNodes = MAX_NODES;
  let batchSize = BATCH_SIZE;

  // Estado UI
  let colorMode = 'nivel'; // 'nivel' | 'cantidad'
  let labelMode = 'auto';  // 'auto' | 'siempre' | 'nunca'
  let highlightNodeId = null;
  let selectedDepth = null; // null (manual), o 2/3/4
  let currentDetailNodeId = null;

  // Concurrencia/cancelación
  let opEpoch = 0;
  let clickTimeout = null;

  // Datos + índices de dedupe
  const graph = { nodes: [{ id: 'ROOT', name: 'Tu organización', level: 0, referralsCount: 0, x:0, y:0 }], links: [] };
  let nodeIdSet = new Set(graph.nodes.map(n => n.id));
  const idOf = x => (typeof x === 'object' && x !== null) ? x.id : x;
  const linkKeyOf = l => `${idOf(l.source)}->${idOf(l.target)}`;
  let linkKeySet = new Set(graph.links.map(linkKeyOf));

  const nodeIndex = () => { const m = new Map(); graph.nodes.forEach((n, i) => m.set(n.id, i)); return m; };
  const getNodeById = id => graph.nodes.find(n => n.id === id);
  const degreeOf = id => graph.links.reduce((d, l) => d + ((idOf(l.source) === id || idOf(l.target) === id) ? 1 : 0), 0);
  const childrenOf = id => { const s = new Set(); graph.links.forEach(l => { if (idOf(l.source) === id) s.add(idOf(l.target)); }); return graph.nodes.filter(n => s.has(n.id)); };
  const rebuildSets = () => { nodeIdSet = new Set(graph.nodes.map(n => n.id)); linkKeySet = new Set(graph.links.map(linkKeyOf)); };

  // Colores
  const CIVES = { purple:'#41248A', purple2:'#6A52A2', yellow:'#FBD445', blue:'#A9C8EA', neutral:'#E7E8E3' };
  const LEVEL_BASE = [CIVES.purple, CIVES.purple2, CIVES.blue, CIVES.yellow];
  const hex2rgb = (h)=>{ const n=parseInt(h.slice(1),16); return [n>>16 & 255, n>>8 & 255, n & 255]; };
  const rgb2str = ([r,g,b],a=1)=>`rgba(${r},${g},${b},${a})`;
  const blend = (c1, c2, t) => { const a=hex2rgb(c1), b=hex2rgb(c2); const m=[a[0]+(b[0]-a[0])*t, a[1]+(b[1]-a[1])*t, a[2]+(b[2]-a[2])*t]; return rgb2str(m); };
  const colorByLevel = (level)=>{ const base = LEVEL_BASE[level % LEVEL_BASE.length]; const round = Math.floor(level / LEVEL_BASE.length); const t = Math.min(round * 0.18, 0.5); return blend(base, '#ffffff', t); };
  const colorByCount = (count)=>{ const capped = Math.min(count || 0, 50); const t = capped / 50; return blend(CIVES.blue, CIVES.purple, t); };

  // ForceGraph
  const Graph = ForceGraph()(el);
  Graph.graphData(graph);
  Graph.nodeRelSize(6);
  Graph.linkDirectionalArrowLength(3);
  Graph.linkDirectionalArrowRelPos(1);
  Graph.linkWidth(0.6);
  Graph.linkColor(() => rgb2str(hex2rgb(CIVES.purple), 0.25));
  Graph.backgroundColor('#ffffff');
  Graph.d3AlphaDecay(0.022);
  Graph.d3VelocityDecay(0.4);

  function fit() { el.style.height = Math.max(300, window.innerHeight - 48) + 'px'; if (Graph.width) { Graph.width(el.clientWidth); Graph.height(el.clientHeight); } }
  window.addEventListener('resize', fit);
  fit();

  Graph.nodeCanvasObject((node, ctx, globalScale) => {
    const size = 3 + Math.sqrt((node.referralsCount || 0) + degreeOf(node.id)) * 2.2;
    ctx.beginPath();
    ctx.arc(node.x, node.y, size, 0, 2 * Math.PI, false);
    ctx.fillStyle = (colorMode === 'nivel') ? colorByLevel(node.level || 0) : colorByCount(node.referralsCount || 0);
    ctx.fill();
    const isHighlighted = (highlightNodeId && node.id === highlightNodeId);
    if (isHighlighted) { ctx.lineWidth = 3; ctx.strokeStyle = CIVES.yellow; ctx.stroke(); }
    const allowAuto = (labelMode === 'siempre') || (labelMode === 'auto' && globalScale >= 1.8);
    const showLabel = isHighlighted || (!highlightNodeId && allowAuto);
    if (showLabel) {
      const label = `${node.name || node.id}${(node.referralsCount||0)>0 ? ` (${node.referralsCount})` : ''}`;
      const fontSize = Math.max(9, 12 / (1 + 1 / globalScale));
      ctx.font = `${fontSize}px sans-serif`;
      const w = ctx.measureText(label).width;
      const pad = 3; const y = node.y - size - fontSize - 4;
      ctx.fillStyle = 'rgba(255,255,255,0.9)';
      ctx.fillRect(node.x - w / 2 - pad, y - 2, w + pad * 2, fontSize + 4);
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillStyle = CIVES.purple;
      ctx.fillText(label, node.x, y + fontSize / 2);
    }
  });

  Graph.nodePointerAreaPaint((node, color, ctx) => {
    const r = 8 + Math.sqrt(node.referralsCount || 0) * 3;
    ctx.fillStyle = color; ctx.beginPath(); ctx.arc(node.x, node.y, r, 0, 2 * Math.PI, false); ctx.fill();
  });

  // --- FOCUS helpers ---
  function _animateFocus(n, zoomTarget=2) {
    const doCenter = () => {
      if (!Number.isFinite(n.x) || !Number.isFinite(n.y)) {
        Graph.d3ReheatSimulation();
        setTimeout(doCenter, 120);
        return;
      }
      Graph.centerAt(n.x, n.y, 600);
      Graph.zoom(zoomTarget, 600);
    };
    doCenter();
  }

  function focusNodeByRef(n) {
    if (!n) return;
    highlightNodeId = n.id; renderNow();
    setDetails(n);
    _animateFocus(n, 2);
  }

  function focusNodeByQuery(q) {
    const needle = (q || '').toLowerCase();
    if (!needle) return;

    // Exact id
    let n = graph.nodes.find(x => x.id.toLowerCase() === needle);
    // Exact name
    if (!n) n = graph.nodes.find(x => (x.name || '').toLowerCase() === needle);
    // Partial id or name
    if (!n) {
      const matches = graph.nodes.filter(x =>
        x.id.toLowerCase().includes(needle) || (x.name || '').toLowerCase().includes(needle)
      );
      if (matches.length >= 1) n = matches[0];
    }

    if (!n) { alert('No se encontró ningún nodo con ese ID o nombre en lo cargado. Expande manualmente y vuelve a intentar.'); return; }
    focusNodeByRef(n);
  }

  // Click / doble click (ventana más amplia para doble click)
  Graph.onNodeClick(async (node, event) => {
    if (event && event.shiftKey) { collapseSubtree(node.id); return; }

    if (clickTimeout) {
      clearTimeout(clickTimeout); clickTimeout = null;
      focusNodeByRef(node);
      return;
    }
    clickTimeout = setTimeout(async () => {
      clickTimeout = null;

      // Nueva selección: reset a manual
      opEpoch++;
      selectedDepth = null;
      highlightNodeId = node.id;
      currentDetailNodeId = node.id;
      renderNow();
      setDetails(node);

      const epoch = opEpoch;
      try { await expandNode(node, { total: batchSize, pageSize: Math.max(40, Math.floor(batchSize / 3)) }, epoch); }
      catch (err) { console.error("Expand error:", err); }
    }, 320);
  });

  if (Graph.onBackgroundClick) { Graph.onBackgroundClick(() => { highlightNodeId = null; renderNow(); }); }

  function renderNow(){ Graph.nodeRelSize(Graph.nodeRelSize()); }
  function refreshCounts() { document.getElementById('nodesCount').textContent = String(graph.nodes.length); document.getElementById('linksCount').textContent = String(graph.links.length); }

  function ensureNodeObject(n) {
    if (typeof n === 'string') return { id: n, name: String(n), level: 0, referralsCount: 0 };
    if (!n || typeof n !== 'object') return { id: Math.random().toString(36).slice(2), name: 'unknown', level: 0, referralsCount: 0 };
    return n;
  }

  async function appendBatch(batch, epoch) {
    if (epoch != null && epoch !== opEpoch) return; // cancelado

    for (let raw of (batch.nodes || [])) {
      const n = ensureNodeObject(raw);
      if (!n.id) continue;
      if (!nodeIdSet.has(n.id) && graph.nodes.length < maxNodes) {
        graph.nodes.push(n);
        nodeIdSet.add(n.id);
      }
    }
    for (const l of (batch.links || [])) {
      const key = `${l.source}->${l.target}`;
      if (!linkKeySet.has(key)) {
        graph.links.push({ source: l.source, target: l.target });
        linkKeySet.add(key);
      }
    }
    if (epoch != null && epoch !== opEpoch) return;
    Graph.graphData(graph);
    refreshCounts();
  }

  async function expandNode(node, { total = 180, pageSize = 60 } = {}, epoch = null) {
    if (node._expanded) return;
    node._expanded = true;
    const level = node.level || 0;
    let page = 1, loaded = 0, emptyStreak = 0;
    const maxPages = Math.ceil(total / pageSize) + 3;
    while (loaded < total && page <= maxPages) {
      if (epoch != null && epoch !== opEpoch) return; // cancelado
      const size = Math.min(pageSize, total - loaded);
      const url = `${API_BASE}${encodeURIComponent(node.id)}/?page=${page}&size=${size}&level=${level}`;
      const res = await fetch(url, { headers: { 'X-Requested-With': 'XMLHttpRequest' } });
      if (!res.ok) throw new Error(`${res.status} ${res.statusText} for ${url}`);
      const batch = await res.json();
      const nAdded = (batch.nodes?.length || 0);
      await appendBatch(batch, epoch);
      loaded += nAdded; page += 1;
      if (nAdded === 0 && ++emptyStreak >= 3) break;
      if (nAdded > 0) emptyStreak = 0;
      await new Promise(r => setTimeout(r, 12));
    }
    if (epoch != null && epoch !== opEpoch) return;
    const counts = new Map(graph.nodes.map(n => [n.id, 0]));
    for (const l of graph.links) counts.set(idOf(l.source), (counts.get(idOf(l.source)) || 0) + 1);
    graph.nodes.forEach(n => n.referralsCount = counts.get(n.id) || 0);
    Graph.graphData(graph);
    refreshCounts();
  }

  async function bfsExpandFromNode(rootNode, depth) {
    const epoch = opEpoch;
    const seen = new Set();
    let level = 0;
    let frontier = [rootNode];
    while (frontier.length && level < depth) {
      if (epoch !== opEpoch) return;
      const breadth = frontier.length;
      const next = [];
      for (let i = 0; i < breadth; i++) {
        const n = frontier[i];
        if (!n || seen.has(n.id)) continue;
        seen.add(n.id);
        try { await expandNode(n, { total: batchSize, pageSize: Math.max(40, Math.floor(batchSize / 3)) }, epoch); }
        catch (err) { console.error("BFS expand error:", err); }
        childrenOf(n.id).forEach(c => next.push(c));
      }
      frontier = next;
      level++;
    }
  }

  function collapseSubtree(rootId) {
    let toRemove = new Set();
    if (rootId === 'ROOT') {
      graph.nodes.forEach(n => { if (n.id !== 'ROOT') toRemove.add(n.id); });
    } else {
      const queue = [rootId];
      while (queue.length) {
        const nid = queue.shift();
        if (toRemove.has(nid)) continue;
        toRemove.add(nid);
        childrenOf(nid).forEach(c => queue.push(c.id));
      }
    }
    graph.nodes = graph.nodes.filter(n => !toRemove.has(n.id) || (rootId === 'ROOT' && n.id === 'ROOT'));
    graph.links = graph.links.filter(l => !(toRemove.has(idOf(l.source)) || toRemove.has(idOf(l.target))));
    if (highlightNodeId && toRemove.has(highlightNodeId)) highlightNodeId = null;
    rebuildSets();
    Graph.graphData(graph); refreshCounts();
  }

  function resetView() {
    opEpoch++; // cancel pendiente
    if (clickTimeout) { clearTimeout(clickTimeout); clickTimeout = null; }
    selectedDepth = null;
    highlightNodeId = null;
    currentDetailNodeId = null;

    graph.nodes = [{ id: 'ROOT', name: 'Tu organización', level: 0, referralsCount: 0, x:0, y:0 }];
    graph.links = [];
    rebuildSets();
    Graph.graphData(graph);
    Graph.centerAt(0, 0, 0);
    Graph.zoom(1, 0);
    Graph.d3ReheatSimulation();
    refreshCounts();

    const details = document.getElementById('details');
    if (details) details.innerHTML = '<small class="muted">Selecciona un nodo…</small>';
  }

  async function exportExcel(nodeId) {
    try {
      const depth = (selectedDepth ?? 3);
      const pageSize = Math.max(40, Math.floor(batchSize / 3));
      const url = `${EXPORT_BASE}${encodeURIComponent(nodeId)}/?depth=${depth}&total=${batchSize}&page_size=${pageSize}&max_nodes=${maxNodes}`;
      const res = await fetch(url);
      if (!res.ok) throw new Error(`Export failed ${res.status}`);
      const blob = await res.blob();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `referidos_${nodeId}.xlsx`;
      a.click();
      URL.revokeObjectURL(a.href);
    } catch (err) {
      console.error('Export error:', err);
      alert('No se pudo exportar a Excel.');
    }
  }

  async function exportExcelDirect(nodeId, level) {
    try {
      const pageSize = Math.max(40, Math.floor(batchSize / 3));
      const url = `${EXPORT_NODE_BASE}${encodeURIComponent(nodeId)}/?level=${level}&total=${batchSize}&page_size=${pageSize}&include_root=1`;
      const res = await fetch(url);
      if (!res.ok) throw new Error(`Export (direct) failed ${res.status}`);
      const blob = await res.blob();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `referidos_directos_${nodeId}.xlsx`;
      a.click();
      URL.revokeObjectURL(a.href);
    } catch (err) {
      console.error('Export direct error:', err);
      alert('No se pudo exportar los hijos directos a Excel.');
    }
  }

  function setDetails(n) {
    currentDetailNodeId = n.id;
    const el = document.getElementById('details');
    el.innerHTML = `
      <div style="font-size:12px;color:#6b7280">ID</div>
      <div style="word-break:break-all">${n.id}</div>
      <div style="font-size:12px;color:#6b7280;margin-top:6px">Nombre</div>
      <div>${n.name || ''}</div>
      <div style="font-size:12px;color:#6b7280;margin-top:6px">Nivel</div>
      <div>${n.level || 0}</div>
      <div style="font-size:12px;color:#6b7280;margin-top:6px">Cantidad de referidos</div>
      <div>${n.referralsCount || 0}</div>
      <label style="display:block;margin-top:10px;font-size:12px;color:#5b5b5b">Profundidad (manual por defecto)</label>
      <select id="depthSelect" class="field" style="margin-top:4px;width:220px">
        <option value="">Manual (predeterminado)</option>
        <option value="2">Profundidad 2</option>
        <option value="3">Profundidad 3</option>
        <option value="4">Profundidad 4</option>
      </select>
      <div class="row" style="margin-top:10px; flex-wrap: wrap;">
        <button class="btn" id="btnCollapse" style="background:#fff;color:#41248A;border-color:#41248A">Colapsar</button>
        <button class="btn" id="btnExportExcel" title="Exportar subárbol a Excel">Exportar</button>
        <button class="btn" id="btnExportExcelDirect" title="Exportar solo hijos directos">Exportar nodo</button>
      </div>
    `;
    const depthSel = document.getElementById('depthSelect');
    depthSel.value = ""; // siempre manual al abrir detalles
    depthSel.onchange = async (e) => {
      const val = e.target.value;
      selectedDepth = val ? Number(val) : null;
      const node = getNodeById(currentDetailNodeId);
      if (node && selectedDepth && selectedDepth >= 2) {
        opEpoch++;
        await bfsExpandFromNode(node, selectedDepth);
      }
    };
    document.getElementById('btnCollapse').onclick = () => collapseSubtree(n.id);
    document.getElementById('btnExportExcel').onclick = () => exportExcel(n.id);
    document.getElementById('btnExportExcelDirect').onclick = () => exportExcelDirect(n.id, n.level || 0);
  }

  // Sidebar controls
  document.getElementById('colorMode').onchange = e => { colorMode = e.target.value; renderNow(); };
  document.getElementById('labelMode').onchange = e => { labelMode = e.target.value; highlightNodeId=null; renderNow(); };
  document.getElementById('go').onclick = () => { const q = document.getElementById('q').value.trim(); if (q) focusNodeByQuery(q); };
  document.getElementById('q').addEventListener('keydown', e => { if (e.key === 'Enter') document.getElementById('go').click(); });
  const resetBtn = document.getElementById('resetView');
  if (resetBtn) resetBtn.onclick = () => resetView();

  // Carga inicial mínima (una capa)
  async function autoWarmup() {
    const root = graph.nodes.find(n => n.id === 'ROOT');
    if (root) {
      try { await expandNode(root, { total: 120, pageSize: 60 }, opEpoch); } catch {}
      refreshCounts();
    }
  }
  setTimeout(autoWarmup, 60);
  refreshCounts();
})();