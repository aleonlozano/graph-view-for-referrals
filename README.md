# Panel de Referidos (Django) — README

Visualizador interactivo de **grafos** (nodos y enlaces) para esquemas de referidos, integrado como vista en un proyecto **Django**. Incluye **carga procedural** por lotes, **búsqueda**, **zoom por doble clic**, **exportación a Excel**, deduplicación robusta de nodos/enlaces, botón **Reiniciar**.

---

## 💡 Características

- **Interacción**
  - Click en nodo: expande **1 nivel** (modo manual por defecto).
  - **Shift + click** en nodo: **colapsa** ese subárbol.
  - **Doble clic** en nodo: **zoom** y enfoque.
  - **Buscar (ID o nombre)**: exacta o parcial → resalta, abre detalles y hace zoom.
  - **Reiniciar**: limpia la vista y deja solo el nodo **ROOT**.

- **Profundidad opcional (2/3/4)**
  Desde *Detalles del nodo*, puedes lanzar una expansión por niveles (BFS) **bajo demanda**. Al seleccionar **otro nodo** la profundidad vuelve a **Manual**.

- **Dedupe + Cancelación segura**
  - Sets de IDs para evitar **duplicados**: `nodeIdSet`, `linkKeySet`.
  - `opEpoch` cancela operaciones de expansión en curso (evita efectos al *Reset* o al cambiar de selección).

- **Exportación a Excel**
  - **Exportar**: exporta el subárbol (respeta profundidad si está seleccionada, si no usa 3 por defecto).
  - **Exportar nodo**: exporta **solo los hijos directos**.

- **Legibilidad**
  - Esquemas de color: **por nivel** o **por cantidad** de referidos.
  - Modo de etiquetas: **auto / siempre / nunca**.
  - Panel de **Detalles** con ID, nombre, nivel y cantidad de referidos.

---

## 📁 Estructura mínima del módulo

```
referidos_project/
├─ manage.py
├─ referidos_project/
│  ├─ settings.py
│  └─ urls.py
└─ app_referidos/
   ├─ urls.py
   ├─ views.py                 # Vista HTML y API
   ├─ models.py                # Node y Referral
   └─ templates/
      └─ referidos/
         └─ referidos.html     # Vista del panel
static/
└─ referidos/
   └─ referidos.js             # Lógica del grafo (ForceGraph)
```
---

## 🚀 Instalación y ejecución (local)

1) **Crear venv e instalar dependencias**
```bash
python3 -m venv .venv
source .venv/bin/activate  # Windows: .venv\Scripts\activate
pip install -r requirements.txt

```

2) **Migrar modelos**
```bash
python manage.py migrate
```

3) *Correr el servidor**
```bash
python manage.py runserver
```

7) **Abrir el panel**
- Navega a: `http://127.0.0.1:8000/referidos/`

---

## 🔌 API (contrato esperado por el front)

- **Página de nodos por padre**  
  `GET /api/referidos/<node_id>/?page=1&size=60&level=2`  
  **Respuesta JSON**:
  ```json
  {
    "nodes": [
      { "id": "USER-123", "name": "Andrea", "level": 2, "referralsCount": 0 }
    ],
    "links": [
      { "source": "ROOT", "target": "USER-123" }
    ]
  }
  ```

- **Exportar subárbol** (respeta profundidad si está seleccionada; si no, 3 por defecto)  
  `GET /api/export_xlsx/<node_id>/?depth=3&total=240&page_size=80&max_nodes=10000`

- **Exportar hijos directos**  
  `GET /api/export_xlsx_direct/<node_id>/?level=<num>&total=240&page_size=80&include_root=1`

> El backend genera un **XLSX** (con `openpyxl`) y lo retorna como `attachment`.

---

## 🧭 Uso dentro del panel

- **Click** en nodo → expande **1 nivel**.
- **Shift + click** → **colapsa** subárbol.
- **Doble clic** → zoom al nodo.
- **Buscar** (ID/nombre, exacto/parcial) + **Ir** → resalta, muestra detalles y hace zoom.
- **Detalles del nodo** → selector de **Profundidad** (`Manual`, `2`, `3`, `4`) + **Exportar** + **Exportar nodo** + **Colapsar**.
- **Reiniciar** (sidebar) → restaura vista al **ROOT** y cancela expansiones en curso.

---

## ⚙️ Rendimiento y buenas prácticas

- **Carga procedural**: el front pagina y corta cuando recibe lotes vacíos.
- **Dedupe**: evita duplicados con `nodeIdSet`/`linkKeySet` en el front y un `UniqueConstraint` en `(source, target)` en el back.
- **Cancelación (`opEpoch`)**: resetea operaciones en el front al cambiar de nodo o reiniciar.
- **Paginar** constantemente en el back (respeta `page` y `size`).

---


## 📜 Licencia

MIT License
