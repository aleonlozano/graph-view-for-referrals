from django.http import JsonResponse, HttpResponse
from django.shortcuts import render
import random, io, math
from openpyxl import Workbook
from collections import deque

def referidos_view(request):
    return render(request, "referidos/referidos.html")

def _rng(node_id: str, page: int, level: int) -> random.Random:
    seed = (abs(hash(node_id)) ^ (page * 131) ^ (level * 977)) & 0xFFFFFFFF
    return random.Random(seed)

def referidos_api(request, node_id):
    page = int(request.GET.get("page", 1))
    size = int(request.GET.get("size", 60))
    level = int(request.GET.get("level", 0))

    rnd = _rng(node_id, page, level)

    if node_id == "ROOT" and page <= 3:
        min_children, max_children = 6, min(12, size)
        child_count = rnd.randint(min_children, max_children)
    else:
        base = int(rnd.random() * 10)
        child_count = max(0, min(size, base))

    nodes, links = [], []
    for i in range(child_count):
        nid = f"{node_id}-{page}-{i}-{rnd.randint(0, 99999)}"
        referrals = rnd.randint(0, 15)
        nodes.append({
            "id": nid,
            "name": f"Ref {node_id[:6]}.{i}",
            "level": level + 1,
            "referralsCount": referrals,
        })
        links.append({"source": node_id, "target": nid})

    return JsonResponse({"nodes": nodes, "links": links})

def _generate_children(node_id: str, level: int, total: int, page_size: int):
    loaded = 0
    page = 1
    nodes, links = [], []
    empty_streak = 0
    max_pages = math.ceil(max(1, total) / max(1, page_size)) + 3

    while loaded < total and page <= max_pages:
        rnd = _rng(node_id, page, level)
        if node_id == "ROOT" and page <= 3:
            min_children, max_children = 6, min(12, page_size)
            child_count = rnd.randint(min_children, max_children)
        else:
            base = int(rnd.random() * 10)
            child_count = max(0, min(page_size, base))

        if child_count == 0:
            empty_streak += 1
            if empty_streak >= 3:
                break
        else:
            empty_streak = 0

        for i in range(child_count):
            nid = f"{node_id}-{page}-{i}-{rnd.randint(0, 99999)}"
            referrals = rnd.randint(0, 15)
            n = {
                "id": nid,
                "name": f"Ref {node_id[:6]}.{i}",
                "level": level + 1,
                "referralsCount": referrals,
            }
            nodes.append(n)
            links.append({"source": node_id, "target": nid})
        loaded += child_count
        page += 1

    return nodes, links

def _collect_subtree(node_id: str, depth: int, total_per_node: int, page_size: int, max_nodes: int):
    """
    BFS mock hasta 'depth', respetando 'max_nodes'.
    - dedupe y truncado por capacidad en un único lugar
    - solo crea enlaces de los hijos realmente añadidos
    """
    # raíz
    nodes = {
        node_id: {
            "id": node_id,
            "name": "Tu organización" if node_id == "ROOT" else node_id,
            "level": 0,
            "referralsCount": 0,
        }
    }
    links = []
    q = deque([(node_id, 0)])

    while q:
        current_id, lvl = q.popleft()

        # fuera de profundidad o sin cupo -> saltar
        if lvl >= depth or len(nodes) >= max_nodes:
            continue

        # genera hijos/edges para este nivel
        children, edges = _generate_children(current_id, lvl, total_per_node, page_size)
        if not children:
            continue

        # capacidad restante y dedupe
        remaining = max_nodes - len(nodes)
        if remaining <= 0:
            continue

        # filtra solo hijos nuevos y trunca a la capacidad
        new_children = [c for c in children if c["id"] not in nodes][:remaining]

        # añade nodos
        for c in new_children:
            nodes[c["id"]] = c

        # añade solo enlaces de los hijos realmente añadidos
        added_ids = {c["id"] for c in new_children}
        links.extend(e for e in edges if e.get("target") in added_ids)

        # encolar siguiente nivel
        if lvl + 1 < depth:
            q.extend((c["id"], lvl + 1) for c in new_children)

    return nodes, links


def _fill_degrees_and_parents(nodes: dict, links: list, root_id: str):
    """Calcula out-degree y parent map; actualiza referralsCount en 'nodes'."""
    outdeg = {nid: 0 for nid in nodes.keys()}
    parent = {}
    for e in links:
        sid = e["source"]; tid = e["target"]
        if sid in outdeg:
            outdeg[sid] += 1
        parent[tid] = sid

    for nid in nodes.keys():
        nodes[nid]["referralsCount"] = outdeg.get(nid, 0)

    return parent


def _autosize_columns(ws, max_width: int = 60, min_width: int = 12, pad: int = 2):
    """Autoajuste de columnas (misma lógica, encapsulada)."""
    for col in ws.columns:
        max_len = 0
        col_letter = col[0].column_letter
        for cell in col:
            try:
                max_len = max(max_len, len(str(cell.value or "")))
            except Exception:
                pass
        ws.column_dimensions[col_letter].width = min(max_width, max(min_width, max_len + pad))

def export_xlsx(request, node_id):
    depth = int(request.GET.get("depth", 3))
    total_per_node = int(request.GET.get("total", 240))
    page_size = int(request.GET.get("page_size", 60))
    max_nodes = int(request.GET.get("max_nodes", 5000))

    # 1) recolectar subárbol mock (idéntico a tu lógica, movido a helper)
    nodes, links = _collect_subtree(node_id, depth, total_per_node, page_size, max_nodes)

    # 2) calcular grados y padres + actualizar referralsCount
    parent = _fill_degrees_and_parents(nodes, links, node_id)

    # 3) construir workbook (igual que antes)
    wb = Workbook()
    ws = wb.active
    ws.title = "Referidos"
    ws.append(["node_id", "name", "level", "parent_id", "referralsCount"])

    for nid, data in nodes.items():
        ws.append([
            nid,
            data.get("name", ""),
            data.get("level", 0),
            "" if nid == node_id else parent.get(nid, ""),
            data.get("referralsCount", 0),
        ])

    ws.freeze_panes = "A2"
    _autosize_columns(ws)

    # 4) respuesta
    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    resp = HttpResponse(buf.read(), content_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
    resp["Content-Disposition"] = f'attachment; filename="referidos_{node_id}.xlsx"'
    return resp

def export_xlsx_direct(request, node_id):
    level = int(request.GET.get("level", 0))
    total = int(request.GET.get("total", 240))
    page_size = int(request.GET.get("page_size", 60))
    include_root = int(request.GET.get("include_root", 1))  # 1 = incluir fila del nodo

    children, edges = _generate_children(node_id, level, total, page_size)
    outdeg_root = len(children)

    wb = Workbook()
    ws = wb.active
    ws.title = "Hijos directos"
    headers = ["node_id", "name", "level", "parent_id", "referralsCount"]
    ws.append(headers)

    if include_root:
        ws.append([node_id, "Tu organización" if node_id == "ROOT" else node_id, level, "", outdeg_root])

    for c in children:
        ws.append([
            c["id"],
            c.get("name", ""),
            c.get("level", level + 1),
            node_id,
            0
        ])
    ws.freeze_panes = "A2"

    for col in ws.columns:
        max_len = 0
        col_letter = col[0].column_letter
        for cell in col:
            try:
                max_len = max(max_len, len(str(cell.value or "")))
            except Exception:
                pass
        ws.column_dimensions[col_letter].width = min(60, max(12, max_len + 2))

    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    resp = HttpResponse(buf.read(), content_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
    resp["Content-Disposition"] = f'attachment; filename="referidos_directos_{node_id}.xlsx"'
    return resp
