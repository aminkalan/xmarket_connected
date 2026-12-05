import cytoscape, { type Core, type ElementDefinition, type StylesheetJsonBlock } from 'cytoscape';
import fcose from 'cytoscape-fcose';
import dagre from 'cytoscape-dagre';
import {
  buildLiveKnowledgeGraph,
  computeShockPropagation,
  type GraphEdgeSpec,
  type GraphNodeSpec,
  type LiveGraphFilterOptions,
  type LiveGraphOutput,
  type LiveInstrumentSnapshot,
  type LiveNewsArticle,
  type ShockPropagationResult,
} from './liveGraphModel.ts';

let pluginsRegistered = false;
function ensurePlugins() {
  if (pluginsRegistered) return;
  cytoscape.use(fcose);
  cytoscape.use(dagre);
  pluginsRegistered = true;
}

export type LiveGraphLayoutName = 'fcose' | 'dagre' | 'concentric';

interface ThemePalette {
  bg: string;
  surface: string;
  panel2: string;
  text: string;
  muted: string;
  line: string;
  accent: string;
  up: string;
  dn: string;
  amber: string;
  macro: string;
  actor: string;
  news: string;
  clusterBg: string;
  clusterBorder: string;
  labelBg: string;
}

function getThemePalette(): ThemePalette {
  const isDark = document.documentElement.dataset.theme === 'dark';
  const isTerminal = document.documentElement.dataset.skin === 'terminal';
  if (isDark) {
    return {
      bg: isTerminal ? '#07090b' : '#111d19',
      surface: isTerminal ? '#10151c' : '#192923',
      panel2: isTerminal ? '#151c24' : '#20332b',
      text: '#f0ece2',
      muted: '#9fb0be',
      line: isTerminal ? '#2d3744' : '#3a5348',
      accent: isTerminal ? '#ff9f1c' : '#9cd8ad',
      up: '#2bd47f',
      dn: '#ff5a52',
      amber: '#ffb547',
      macro: '#a78bfa',
      actor: '#38bdf8',
      news: '#fb7185',
      clusterBg: isTerminal ? 'rgba(18, 24, 32, 0.55)' : 'rgba(22, 38, 32, 0.55)',
      clusterBorder: isTerminal ? '#2c3746' : '#355045',
      labelBg: isTerminal ? '#0b0e13' : '#15221d',
    };
  }
  return {
    bg: '#f7f9f2',
    surface: '#fffef9',
    panel2: '#edf2e7',
    text: '#1f3c34',
    muted: '#536d61',
    line: '#b7c7b8',
    accent: '#155f4e',
    up: '#157f55',
    dn: '#b7472a',
    amber: '#b26b00',
    macro: '#6d48b8',
    actor: '#146d8c',
    news: '#b83254',
    clusterBg: 'rgba(232, 239, 224, 0.55)',
    clusterBorder: '#c2d1c1',
    labelBg: '#fffef9',
  };
}

function esc(s: unknown): string {
  return String(s ?? '').replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] || c
  ));
}

function formatNodeDisplayLabel(n: GraphNodeSpec): string {
  if (n.category === 'event') {
    return `${n.short}\n[${n.valueText}]`;
  }
  if (n.category === 'actor' && n.value == null) {
    return n.short;
  }
  const chg = n.chgPct != null ? ` (${n.chgText})` : '';
  return `${n.short}\n${n.valueText}${chg}`;
}

function buildCytoscapeStyles(pal: ThemePalette): StylesheetJsonBlock[] {
  return [
    {
      selector: 'node[nodeKind = "cluster"]',
      style: {
        'background-color': pal.clusterBg,
        'border-color': pal.clusterBorder,
        'border-width': 1.25,
        'border-style': 'dashed',
        'shape': 'round-rectangle',
        'padding': '18px',
        'label': 'data(label)',
        'color': pal.muted,
        'font-family': 'Vazirmatn, Tahoma, sans-serif',
        'font-size': 11,
        'font-weight': 'bold',
        'text-valign': 'top',
        'text-halign': 'center',
        'text-margin-y': -6,
        'text-background-color': pal.bg,
        'text-background-opacity': 0.85,
        'text-background-padding': '3px',
      } as cytoscape.Css.Node,
    },
    {
      selector: 'node[nodeKind = "item"]',
      style: {
        'background-color': pal.surface,
        'border-color': pal.line,
        'border-width': 1.6,
        'color': pal.text,
        'label': 'data(nodeLabel)',
        'font-family': '"JetBrains Mono", Vazirmatn, sans-serif',
        'font-size': 11.5,
        'font-weight': 'bold',
        'text-wrap': 'wrap',
        'text-max-width': '136px',
        'text-valign': 'center',
        'text-halign': 'center',
        'width': 'data(nodeW)',
        'height': 'data(nodeH)',
        'shape': 'round-rectangle',
        'padding': '6px',
        'transition-property': 'border-color, border-width, opacity, background-color',
        'transition-duration': 150,
      } as cytoscape.Css.Node,
    },
    {
      selector: 'node[category = "macro"]',
      style: {
        'border-color': pal.macro,
        'border-width': 1.8,
        'shape': 'round-rectangle',
      } as cytoscape.Css.Node,
    },
    {
      selector: 'node[category = "derived"]',
      style: {
        'border-color': pal.accent,
        'border-width': 2,
        'shape': 'cut-rectangle',
        'background-color': pal.panel2,
      } as cytoscape.Css.Node,
    },
    {
      selector: 'node[category = "actor"]',
      style: {
        'border-color': pal.actor,
        'border-width': 2,
        'shape': 'round-hexagon',
      } as cytoscape.Css.Node,
    },
    {
      selector: 'node[category = "event"]',
      style: {
        'border-color': pal.news,
        'border-width': 1.8,
        'border-style': 'dashed',
        'shape': 'round-rectangle',
        'font-family': 'Vazirmatn, Tahoma, sans-serif',
        'font-size': 10.5,
        'text-max-width': '142px',
      } as cytoscape.Css.Node,
    },
    {
      selector: 'node[chgDir = "up"]',
      style: {
        'border-color': pal.up,
      } as cytoscape.Css.Node,
    },
    {
      selector: 'node[chgDir = "dn"]',
      style: {
        'border-color': pal.dn,
      } as cytoscape.Css.Node,
    },
    {
      selector: 'node[alertLevel = "yellow"]',
      style: {
        'border-color': pal.amber,
        'border-width': 2.8,
      } as cytoscape.Css.Node,
    },
    {
      selector: 'node[alertLevel = "red"]',
      style: {
        'border-color': pal.dn,
        'border-width': 3.4,
        'background-color': pal.panel2,
      } as cytoscape.Css.Node,
    },
    {
      selector: 'edge',
      style: {
        'width': 'data(edgeW)',
        'line-color': pal.line,
        'target-arrow-color': pal.line,
        'target-arrow-shape': 'triangle',
        'arrow-scale': 0.85,
        'curve-style': 'bezier',
        'opacity': 0.68,
        'font-family': '"JetBrains Mono", Vazirmatn, sans-serif',
        'font-size': 9,
        'color': pal.muted,
        'text-background-color': pal.labelBg,
        'text-background-opacity': 0.85,
        'text-background-padding': '2px',
        'transition-property': 'opacity, width, line-color',
        'transition-duration': 150,
      } as cytoscape.Css.Edge,
    },
    {
      selector: 'edge[sign = "+"]',
      style: {
        'line-color': pal.up,
        'target-arrow-color': pal.up,
      } as cytoscape.Css.Edge,
    },
    {
      selector: 'edge[sign = "-"]',
      style: {
        'line-color': pal.dn,
        'target-arrow-color': pal.dn,
      } as cytoscape.Css.Edge,
    },
    {
      selector: 'edge[category = "derived"]',
      style: {
        'line-style': 'solid',
        'opacity': 0.78,
      } as cytoscape.Css.Edge,
    },
    {
      selector: 'edge[category = "corr"]',
      style: {
        'line-style': 'dashed',
        'line-dash-pattern': [6, 4],
        'target-arrow-shape': 'none',
        'label': 'data(label)',
        'opacity': 0.72,
      } as cytoscape.Css.Edge,
    },
    {
      selector: 'edge[category = "news"]',
      style: {
        'line-style': 'dotted',
        'line-color': pal.news,
        'target-arrow-color': pal.news,
        'opacity': 0.85,
      } as cytoscape.Css.Edge,
    },
    {
      selector: '.dimmed',
      style: {
        'opacity': 0.14,
      },
    },
    {
      selector: 'edge.dimmed',
      style: {
        'opacity': 0.08,
      },
    },
    {
      selector: 'node.shock-origin',
      style: {
        'border-color': pal.accent,
        'border-width': 4,
        'opacity': 1,
        'z-index': 30,
      } as cytoscape.Css.Node,
    },
    {
      selector: 'node.shock-pos',
      style: {
        'border-color': pal.up,
        'border-width': 3.2,
        'opacity': 1,
        'z-index': 25,
      } as cytoscape.Css.Node,
    },
    {
      selector: 'node.shock-neg',
      style: {
        'border-color': pal.dn,
        'border-width': 3.2,
        'opacity': 1,
        'z-index': 25,
      } as cytoscape.Css.Node,
    },
    {
      selector: 'node.shock-up',
      style: {
        'border-color': pal.actor,
        'border-width': 2.8,
        'opacity': 1,
        'z-index': 24,
      } as cytoscape.Css.Node,
    },
    {
      selector: 'edge.edge-active',
      style: {
        'opacity': 1,
        'width': 3,
        'label': 'data(label)',
        'color': pal.text,
        'z-index': 22,
      } as cytoscape.Css.Edge,
    },
  ];
}

export interface StoreBridge {
  getInstrumentsSnapshot: () => Record<string, LiveInstrumentSnapshot>;
  getNews: () => LiveNewsArticle[];
  onOpenInstrumentChart?: (id: string) => void;
  onOpenInstrumentDetail?: (id: string) => void;
}

class LiveGraphController {
  private cy: Core | null = null;
  private container: HTMLElement | null = null;
  private inspector: HTMLElement | null = null;
  private summaryEl: HTMLElement | null = null;
  private emptyEl: HTMLElement | null = null;
  private bridge: StoreBridge | null = null;

  private layoutName: LiveGraphLayoutName = 'fcose';
  private filters: LiveGraphFilterOptions = {
    layers: { market: true, derived: true, actors: true, news: true, corr: true },
    corrThreshold: 0.45,
    newsWindowHours: 72,
    maxNewsNodes: 6,
    searchQuery: '',
  };

  private currentGraph: LiveGraphOutput | null = null;
  private selectedNodeId: string | null = null;
  private selectedEdgeId: string | null = null;
  private originShock: 1 | -1 = 1;
  private lastTopologyKey = '';
  private hasRunInitialLayout = false;
  private resizeObserver: ResizeObserver | null = null;

  public mount(opts: {
    container: HTMLElement;
    inspector: HTMLElement;
    summaryEl?: HTMLElement | null;
    emptyEl?: HTMLElement | null;
    bridge: StoreBridge;
  }) {
    ensurePlugins();
    this.container = opts.container;
    this.inspector = opts.inspector;
    this.summaryEl = opts.summaryEl ?? null;
    this.emptyEl = opts.emptyEl ?? null;
    this.bridge = opts.bridge;

    if (!this.cy) {
      this.cy = cytoscape({
        container: this.container,
        elements: [],
        style: buildCytoscapeStyles(getThemePalette()),
        minZoom: 0.28,
        maxZoom: 2.8,
      });

      this.cy.on('tap', 'node[nodeKind = "item"]', (ev) => {
        const id = String(ev.target.id());
        this.selectNode(id, this.originShock);
      });

      this.cy.on('tap', 'edge', (ev) => {
        const id = String(ev.target.id());
        this.selectEdge(id);
      });

      this.cy.on('tap', (ev) => {
        if (ev.target === this.cy || (ev.target.isNode && ev.target.data('nodeKind') === 'cluster')) {
          this.clearSelection();
        }
      });

      this.resizeObserver = new ResizeObserver(() => {
        if (this.cy && this.container && this.container.offsetWidth > 20 && this.container.offsetHeight > 20) {
          this.cy.resize();
        }
      });
      this.resizeObserver.observe(this.container);
    }

    this.syncFromBridge(true);
  }

  public onTabActivated() {
    if (!this.cy || !this.container) return;
    requestAnimationFrame(() => {
      if (!this.cy) return;
      this.cy.resize();
      if (!this.hasRunInitialLayout && this.cy.nodes('[nodeKind = "item"]').length > 0) {
        this.runLayout(true);
      } else {
        this.syncFromBridge(false);
      }
    });
  }

  public refreshTheme() {
    if (!this.cy) return;
    this.cy.style(buildCytoscapeStyles(getThemePalette()));
  }

  public setLayout(name: LiveGraphLayoutName) {
    const prevClustered = this.layoutName === 'fcose';
    const nextClustered = name === 'fcose';
    this.layoutName = name;
    if (this.cy && this.currentGraph && prevClustered !== nextClustered) {
      const elements = this.toCytoscapeElements(this.currentGraph, nextClustered);
      this.cy.batch(() => {
        this.cy!.elements().remove();
        this.cy!.add(elements);
      });
      this.lastTopologyKey = this.computeTopologyKey(this.currentGraph, nextClustered);
    }
    this.runLayout(true);
    this.applyHighlight();
    if (this.selectedNodeId) {
      this.focusSelectedNeighborhood();
    }
  }

  public setFilterPatch(patch: Partial<LiveGraphFilterOptions> & { layer?: keyof LiveGraphFilterOptions['layers']; layerValue?: boolean }) {
    if (patch.layer !== undefined && patch.layerValue !== undefined) {
      this.filters.layers[patch.layer] = patch.layerValue;
    }
    if (patch.corrThreshold !== undefined) this.filters.corrThreshold = patch.corrThreshold;
    if (patch.newsWindowHours !== undefined) this.filters.newsWindowHours = patch.newsWindowHours;
    if (patch.searchQuery !== undefined) this.filters.searchQuery = patch.searchQuery;
    this.syncFromBridge(false);
  }

  public fit() {
    if (!this.cy) return;
    this.cy.fit(undefined, 20);
  }

  public resize(refit = false) {
    if (!this.cy || !this.container) return;
    requestAnimationFrame(() => {
      if (!this.cy || !this.container) return;
      if (this.container.offsetWidth > 20 && this.container.offsetHeight > 20) {
        this.cy.resize();
        if (refit) {
          if (this.selectedNodeId) this.focusSelectedNeighborhood();
          else this.cy.fit(undefined, 20);
        }
      }
    });
  }

  public zoomBy(factor: number) {
    if (!this.cy) return;
    const z = this.cy.zoom() * factor;
    this.cy.zoom({
      level: Math.max(0.28, Math.min(2.8, z)),
      renderedPosition: { x: this.cy.width() / 2, y: this.cy.height() / 2 },
    });
  }

  public clearSelection() {
    this.selectedNodeId = null;
    this.selectedEdgeId = null;
    this.applyHighlight();
    this.renderInspector();
    if (this.container) this.container.dataset.selected = '';
    if (this.cy && this.container && this.container.offsetWidth > 20) {
      this.cy.fit(undefined, 20);
    }
  }

  public selectNode(nodeId: string, shock: 1 | -1 = 1) {
    this.selectedNodeId = nodeId;
    this.selectedEdgeId = null;
    this.originShock = shock;
    this.applyHighlight();
    this.renderInspector();
    if (this.container) this.container.dataset.selected = nodeId;
    this.focusSelectedNeighborhood();
  }

  public selectEdge(edgeId: string) {
    this.selectedEdgeId = edgeId;
    this.selectedNodeId = null;
    this.applyHighlight();
    this.renderInspector();
    if (this.container) this.container.dataset.selected = edgeId;
    if (this.cy && this.container && this.container.offsetWidth > 20) {
      const active = this.cy.elements('.shock-origin, .edge-active');
      if (active.nonempty()) {
        this.cy.fit(active, 64);
        if (this.cy.zoom() > 1.25) {
          this.cy.zoom(1.25);
          this.cy.center(active);
        }
      }
    }
  }

  private focusSelectedNeighborhood() {
    if (!this.cy || !this.container || this.container.offsetWidth < 20) return;
    const active = this.cy.nodes('[nodeKind = "item"]').filter('.shock-origin, .shock-pos, .shock-neg, .shock-up');
    if (active.empty()) return;
    this.cy.fit(active, 44);
    if (this.cy.zoom() > 1.25) {
      this.cy.zoom(1.25);
      this.cy.center(active);
    }
  }

  private computeTopologyKey(graph: LiveGraphOutput, includeClusters: boolean): string {
    return [
      includeClusters ? 'C' : 'F',
      ...graph.nodes.map((n) => n.id).sort(),
      '|',
      ...graph.edges.map((e) => e.id).sort(),
    ].join(',');
  }

  public syncFromBridge(forceRelayout = false) {
    if (!this.bridge || !this.cy) return;
    const graph = buildLiveKnowledgeGraph({
      instruments: this.bridge.getInstrumentsSnapshot(),
      news: this.bridge.getNews(),
      filters: this.filters,
      nowMs: Date.now(),
    });
    this.currentGraph = graph;
    this.updateSummaryAndAttrs(graph);

    if (this.emptyEl) {
      this.emptyEl.hidden = graph.nodes.length > 0;
    }

    const includeClusters = this.layoutName === 'fcose';
    const elements = this.toCytoscapeElements(graph, includeClusters);
    const topologyKey = this.computeTopologyKey(graph, includeClusters);

    const isVisible = !!this.container && this.container.offsetWidth > 20 && this.container.offsetHeight > 20;

    if (topologyKey !== this.lastTopologyKey) {
      this.lastTopologyKey = topologyKey;
      const prevPos: Record<string, { x: number; y: number }> = {};
      this.cy.nodes('[nodeKind = "item"]').forEach((n) => {
        prevPos[n.id()] = { ...n.position() };
      });

      this.cy.batch(() => {
        this.cy!.elements().remove();
        this.cy!.add(elements);
        // Restore existing coordinates so small news/corr updates don't scramble user layout
        this.cy!.nodes('[nodeKind = "item"]').forEach((n) => {
          const p = prevPos[n.id()];
          if (p) n.position(p);
        });
      });

      const placedCount = Object.keys(prevPos).length;
      if (isVisible && (!this.hasRunInitialLayout || forceRelayout || placedCount < graph.nodes.length * 0.55)) {
        this.runLayout(true);
      }
    } else {
      // Diff-only in-place attribute update without moving nodes or resetting pan/zoom
      this.cy.batch(() => {
        for (const el of elements) {
          const id = el.data?.id;
          if (!id) continue;
          const existing = this.cy!.getElementById(String(id));
          if (existing.nonempty()) {
            existing.data(el.data);
          }
        }
      });
    }

    if (this.selectedNodeId && !graph.nodes.some((n) => n.id === this.selectedNodeId)) {
      this.selectedNodeId = null;
    }
    if (this.selectedEdgeId && !graph.edges.some((e) => e.id === this.selectedEdgeId)) {
      this.selectedEdgeId = null;
    }

    this.applyHighlight();
    this.renderInspector();
  }

  public runLayout(fitAfter = true) {
    if (!this.cy || !this.container) return;
    if (this.container.offsetWidth < 20 || this.container.offsetHeight < 20) return;
    const itemCount = this.cy.nodes('[nodeKind = "item"]').length;
    if (itemCount === 0) return;

    const wasInitialized = this.hasRunInitialLayout;
    this.hasRunInitialLayout = true;

    let layoutConfig: cytoscape.LayoutOptions;
    if (this.layoutName === 'dagre') {
      layoutConfig = {
        name: 'dagre',
        rankDir: 'LR',
        nodeSep: 22,
        rankSep: 64,
        edgeSep: 12,
        padding: 18,
        animate: false,
        fit: fitAfter,
      } as unknown as cytoscape.LayoutOptions;
    } else if (this.layoutName === 'concentric') {
      layoutConfig = {
        name: 'concentric',
        fit: fitAfter,
        padding: 20,
        minNodeSpacing: 24,
        concentric: (node: cytoscape.NodeSingular) => Number(node.data('degree')) || 1,
        levelWidth: () => 2,
        animate: false,
      } as cytoscape.LayoutOptions;
    } else {
      layoutConfig = {
        name: 'fcose',
        quality: 'default',
        randomize: !wasInitialized,
        animate: false,
        fit: fitAfter,
        padding: 18,
        nodeSeparation: 34,
        idealEdgeLength: 74,
        edgeElasticity: 0.45,
        nodeRepulsion: 3400,
        nestingFactor: 0.35,
        gravity: 0.55,
        gravityRange: 2.0,
        numIter: 1800,
        tile: true,
        tilingPaddingVertical: 8,
        tilingPaddingHorizontal: 10,
      } as unknown as cytoscape.LayoutOptions;
    }

    const layout = this.cy.layout(layoutConfig);
    layout.run();
    if (fitAfter) {
      this.cy.fit(undefined, 18);
    }
  }

  private toCytoscapeElements(graph: LiveGraphOutput, includeClusters = true): ElementDefinition[] {
    const out: ElementDefinition[] = [];

    if (includeClusters) {
      for (const c of graph.clusters) {
        out.push({
          data: {
            id: c.id,
            label: c.label,
            nodeKind: 'cluster',
          },
        });
      }
    }

    for (const n of graph.nodes) {
      const chgDir = n.chgPct == null ? 'flat' : n.chgPct > 0.01 ? 'up' : n.chgPct < -0.01 ? 'dn' : 'flat';
      const isEvent = n.category === 'event';
      out.push({
        data: {
          id: n.id,
          ...(includeClusters ? { parent: n.cluster } : {}),
          nodeKind: 'item',
          category: n.category,
          label: n.label,
          short: n.short,
          nodeLabel: formatNodeDisplayLabel(n),
          alertLevel: n.alertLevel,
          chgDir,
          degree: n.degree,
          nodeW: isEvent ? 152 : Math.min(154, Math.max(106, 94 + n.heatScore * 34 + Math.min(20, n.degree * 2))),
          nodeH: isEvent ? 54 : Math.min(64, Math.max(46, 44 + n.heatScore * 14)),
        },
      });
    }

    for (const e of graph.edges) {
      out.push({
        data: {
          id: e.id,
          source: e.source,
          target: e.target,
          category: e.category,
          sign: e.sign,
          label: e.label,
          edgeW: e.category === 'corr' ? Math.max(1.5, Math.min(4, Math.abs(e.corrR || 0.5) * 4.2)) : Math.max(1.4, 1 + e.weight * 1.8),
        },
      });
    }

    return out;
  }

  private updateSummaryAndAttrs(graph: LiveGraphOutput) {
    if (this.container) {
      this.container.dataset.nodeCount = String(graph.stats.totalNodes);
      this.container.dataset.edgeCount = String(graph.stats.totalEdges);
      this.container.dataset.corrCount = String(graph.stats.corrEdges);
      this.container.dataset.newsCount = String(graph.stats.newsNodes);
    }
    if (this.summaryEl) {
      const s = graph.stats;
      this.summaryEl.textContent = `${s.totalNodes} گره · ${s.totalEdges} یال · ${s.corrEdges} همبستگی · ${s.newsNodes} خبر · ${s.activeAlerts} هشدار`;
    }
  }

  private applyHighlight() {
    if (!this.cy || !this.currentGraph) return;
    this.cy.batch(() => {
      this.cy!.elements().removeClass('dimmed shock-origin shock-pos shock-neg shock-up edge-active');

      if (this.selectedNodeId) {
        const res: ShockPropagationResult = computeShockPropagation(
          this.currentGraph!.edges,
          this.selectedNodeId,
          this.originShock,
          2,
        );
        const keepNodes = new Set<string>([this.selectedNodeId, ...Object.keys(res.impacts)]);
        const keepEdges = new Set<string>(res.highlightedEdgeIds);

        this.cy!.nodes('[nodeKind = "item"]').forEach((n) => {
          const id = n.id();
          if (id === this.selectedNodeId) {
            n.addClass('shock-origin');
          } else if (keepNodes.has(id)) {
            const imp = res.impacts[id];
            if (imp.direction === 'upstream') n.addClass('shock-up');
            else if (imp.effectiveSign === '+') n.addClass('shock-pos');
            else if (imp.effectiveSign === '-') n.addClass('shock-neg');
            else n.addClass('shock-up');
          } else {
            n.addClass('dimmed');
          }
        });

        this.cy!.edges().forEach((e) => {
          if (keepEdges.has(e.id())) e.addClass('edge-active');
          else e.addClass('dimmed');
        });
      } else if (this.selectedEdgeId) {
        const edge = this.currentGraph!.edges.find((e) => e.id === this.selectedEdgeId);
        if (edge) {
          this.cy!.nodes('[nodeKind = "item"]').forEach((n) => {
            if (n.id() === edge.source || n.id() === edge.target) n.addClass('shock-origin');
            else n.addClass('dimmed');
          });
          this.cy!.edges().forEach((e) => {
            if (e.id() === edge.id) e.addClass('edge-active');
            else e.addClass('dimmed');
          });
        }
      }
    });
  }

  private renderInspector() {
    if (!this.inspector || !this.currentGraph) return;
    const graph = this.currentGraph;
    const nodeById = new Map(graph.nodes.map((n) => [n.id, n]));

    if (this.selectedEdgeId) {
      const edge = graph.edges.find((e) => e.id === this.selectedEdgeId);
      if (edge) {
        this.renderEdgeInspector(edge, nodeById);
        return;
      }
    }

    if (this.selectedNodeId) {
      const node = nodeById.get(this.selectedNodeId);
      if (node) {
        this.renderNodeInspector(node, graph, nodeById);
        return;
      }
    }

    this.renderOverviewInspector(graph, nodeById);
  }

  private renderOverviewInspector(graph: LiveGraphOutput, nodeById: Map<string, GraphNodeSpec>) {
    if (!this.inspector) return;
    const alerts = graph.nodes
      .filter((n) => n.alertLevel === 'red' || n.alertLevel === 'yellow')
      .slice(0, 6);
    const topCorrs = graph.edges
      .filter((e) => e.category === 'corr')
      .sort((a, b) => Math.abs(b.corrR || 0) - Math.abs(a.corrR || 0))
      .slice(0, 6);
    const newsNodes = graph.nodes.filter((n) => n.category === 'event').slice(0, 6);

    const catMap: Record<string, string> = {
      red: 'قرمز',
      yellow: 'زرد',
      ok: 'عادی',
      info: 'اطلاع',
    };

    const hubIds = ['LME_3M', 'LME_CASH', 'SHFE_AL', 'SHFE_AO', 'IMPORT_ARB', 'BRENT', 'DXY', 'IRR_FREE', 'EQ_AA'];
    const hubs = hubIds.map((id) => nodeById.get(id)).filter((x): x is GraphNodeSpec => !!x);

    this.inspector.innerHTML = `
      <div class="lg-ins-sec">
        <span class="over">LIVE NETWORK INTELLIGENCE</span>
        <h3>خلاصهٔ زندهٔ شبکهٔ بازار</h3>
        <p class="fine">روی هر گره یا یال در شبکه کلیک کنید تا مسیر انتشار شوک (تا ۲ لایه)، محرک‌های بالادستی، همبستگی آماری زنده و اخبار متصل نمایش داده شود.</p>
        <div class="t-kv" style="margin-top:8px;border:1px solid var(--line)">
          <div><small>گره‌های فعال</small><b>${graph.stats.totalNodes}</b></div>
          <div><small>کل یال‌ها</small><b>${graph.stats.totalEdges}</b></div>
          <div><small>همبستگی زنده</small><b>${graph.stats.corrEdges}</b></div>
          <div><small>اخبار RSS</small><b>${graph.stats.newsNodes}</b></div>
        </div>
        ${hubs.length ? `
          <div class="lg-hubs" aria-label="گره‌های کانونی">
            ${hubs.map((h) => `<button class="chip" data-lg-node="${esc(h.id)}">${esc(h.short)}</button>`).join('')}
          </div>` : ''}
      </div>

      <div class="lg-ins-sec">
        <h4>شاخص‌های دارای هشدار یا جهش</h4>
        ${alerts.length
          ? alerts.map((n) => `
              <button class="lg-rowbtn" data-lg-node="${esc(n.id)}">
                <span><i class="lvl lvl-${esc(n.alertLevel)}"></i><b>${esc(n.short)}</b> · ${esc(n.label)}</span>
                <span class="num">${esc(n.valueText)} · ${esc(catMap[n.alertLevel] || n.freshCode)}</span>
              </button>`).join('')
          : '<p class="fine">در حال حاضر هشدار قرمز یا زرد فعالی وجود ندارد.</p>'}
      </div>

      <div class="lg-ins-sec">
        <h4>قوی‌ترین همبستگی‌های آماری زنده</h4>
        ${topCorrs.length
          ? topCorrs.map((e) => {
              const a = nodeById.get(e.source);
              const b = nodeById.get(e.target);
              return `
                <button class="lg-rowbtn" data-lg-edge="${esc(e.id)}">
                  <span>${esc(a?.short || e.source)} ⇄ ${esc(b?.short || e.target)}</span>
                  <span class="num ${e.sign === '+' ? 'up' : 'dn'}">${esc(e.label)} (n=${e.corrN || 0})</span>
                </button>`;
            }).join('')
          : '<p class="fine">همبستگی بالای آستانهٔ فعلی یافت نشد؛ اسلایدر آستانهٔ |r| را کاهش دهید.</p>'}
      </div>

      <div class="lg-ins-sec">
        <h4>اخبار زندهٔ متصل به شبکه (RSS)</h4>
        ${newsNodes.length
          ? newsNodes.map((n) => `
              <button class="lg-rowbtn" data-lg-node="${esc(n.id)}">
                <span>${esc(n.short)}</span>
                <span class="num">${esc(n.src)}</span>
              </button>`).join('')
          : '<p class="fine">در بازهٔ زمانی انتخابی خبر مرتبطی یافت نشد.</p>'}
      </div>
    `;
  }

  private renderNodeInspector(
    node: GraphNodeSpec,
    graph: LiveGraphOutput,
    nodeById: Map<string, GraphNodeSpec>,
  ) {
    if (!this.inspector) return;
    const catLabels: Record<GraphNodeSpec['category'], string> = {
      price: 'قیمت و کالای زنده',
      macro: 'متغیر کلان و ارز',
      derived: 'شاخص محاسباتی / اسپرد',
      actor: 'بازیگر / تولیدکننده / بورس',
      event: 'خبر / رویداد زنده RSS',
    };

    const prop = computeShockPropagation(graph.edges, node.id, this.originShock, 2);
    const impactList = Object.values(prop.impacts).sort((a, b) => a.hop - b.hop || b.strength - a.strength);
    const upstream = impactList.filter((x) => x.direction === 'upstream');
    const downstream = impactList.filter((x) => x.direction === 'downstream');
    const corrs = impactList.filter((x) => x.direction === 'corr');

    const connectedNews = graph.edges
      .filter((e) => e.category === 'news' && (e.target === node.id || e.source === node.id))
      .map((e) => nodeById.get(e.source === node.id ? e.target : e.source))
      .filter((x): x is GraphNodeSpec => !!x);

    const chgCls = node.chgPct == null ? 'flat' : node.chgPct > 0 ? 'up' : node.chgPct < 0 ? 'dn' : 'flat';

    const impactRow = (item: typeof impactList[number]) => {
      const target = nodeById.get(item.nodeId);
      if (!target) return '';
      const signText = item.effectiveSign === '+' ? 'صعودی (+)' : item.effectiveSign === '-' ? 'نزولی (−)' : 'مشروط';
      const signCls = item.effectiveSign === '+' ? 'up' : item.effectiveSign === '-' ? 'dn' : 'flat';
      return `
        <button class="lg-rowbtn" data-lg-node="${esc(target.id)}" title="${esc(item.mechanism)}">
          <span><b>${esc(target.short)}</b> · ${esc(target.label)} <small>(گام ${item.hop})</small></span>
          <span class="num ${signCls}">${esc(signText)}</span>
        </button>`;
    };

    this.inspector.innerHTML = `
      <div class="lg-ins-sec">
        <div class="split">
          <span class="over">${esc(catLabels[node.category])}</span>
          <button data-lg-clear="1">نمایش کل شبکه</button>
        </div>
        <h3>${esc(node.label)}</h3>
        <p class="fine">${esc(node.subtitle)}</p>

        <div class="t-kv" style="margin-top:8px;border:1px solid var(--line)">
          <div><small>مقدار فعلی</small><b>${esc(node.valueText)}${node.unit ? ` ${esc(node.unit)}` : ''}</b></div>
          <div><small>تغییر / وضعیت</small><b class="${chgCls}">${esc(node.chgText)}</b></div>
          <div><small>Z-score 60d</small><b>${node.zScore != null ? node.zScore.toFixed(2) : '—'}</b></div>
          <div><small>تازگی داده</small><b>${esc(node.freshCode)}</b></div>
        </div>

        ${node.alertText ? `<p class="hint" style="margin-top:8px"><i class="lvl lvl-${esc(node.alertLevel)}"></i>${esc(node.alertText)}</p>` : ''}

        <div class="lg-shock-row">
          <button class="${this.originShock === 1 ? 'primary' : ''}" data-lg-shock="1">شوک صعودی (+)</button>
          <button class="${this.originShock === -1 ? 'primary' : ''}" data-lg-shock="-1">شوک نزولی (−)</button>
        </div>

        ${node.instrumentId ? `
          <div class="formrow">
            <button data-lg-gp="${esc(node.instrumentId)}">نمودار قیمت GP</button>
            <button data-lg-des="${esc(node.instrumentId)}">منشأ و تیک‌ها DES</button>
          </div>` : ''}
        ${node.url ? `<div class="formrow"><a class="ref" href="${esc(node.url)}" target="_blank" rel="noopener noreferrer">مشاهده متن کامل خبر ↗</a></div>` : ''}
      </div>

      <div class="lg-ins-sec">
        <h4>اثرات موجی پایین‌دستی (${downstream.length})</h4>
        ${downstream.length ? downstream.slice(0, 10).map(impactRow).join('') : '<p class="fine">گره انتهایی زنجیره است یا هدف فعالی در فیلتر فعلی ندارد.</p>'}
      </div>

      <div class="lg-ins-sec">
        <h4>محرک‌های بالادستی (${upstream.length})</h4>
        ${upstream.length ? upstream.slice(0, 8).map(impactRow).join('') : '<p class="fine">ورودی علّی مستقیمی ثبت نشده است.</p>'}
      </div>

      <div class="lg-ins-sec">
        <h4>همبستگی آماری زنده (${corrs.length})</h4>
        ${corrs.length ? corrs.slice(0, 8).map(impactRow).join('') : '<p class="fine">همبستگی آماری بالاتر از آستانهٔ فعلی وجود ندارد.</p>'}
      </div>

      ${connectedNews.length ? `
        <div class="lg-ins-sec">
          <h4>اخبار زنده مرتبط (${connectedNews.length})</h4>
          ${connectedNews.map((ev) => `
            <div class="lg-newsline">
              <button class="lg-rowbtn" data-lg-node="${esc(ev.id)}">
                <span>${esc(ev.label)}</span>
                <span class="num">${esc(ev.src)}</span>
              </button>
            </div>`).join('')}
        </div>` : ''}
    `;
  }

  private renderEdgeInspector(edge: GraphEdgeSpec, nodeById: Map<string, GraphNodeSpec>) {
    if (!this.inspector) return;
    const src = nodeById.get(edge.source);
    const tgt = nodeById.get(edge.target);
    const typeMap: Record<GraphEdgeSpec['category'], string> = {
      causal: 'رابطهٔ علّی / اقتصادی زنجیره',
      derived: 'ورودی مستقیم فرمول محاسباتی',
      corr: 'همبستگی آماری زنده (Rolling Pearson)',
      news: 'اثر خبر زندهٔ RSS بر گره',
    };
    const signLabel = edge.sign === '+' ? 'هم‌جهت (+)' : edge.sign === '-' ? 'خلاف‌جهت (−)' : 'خنثی / اطلاع';

    this.inspector.innerHTML = `
      <div class="lg-ins-sec">
        <div class="split">
          <span class="over">${esc(typeMap[edge.category])}</span>
          <button data-lg-clear="1">نمایش کل شبکه</button>
        </div>
        <h3>${esc(src?.short || edge.source)} ⟶ ${esc(tgt?.short || edge.target)}</h3>
        <p class="fine">${esc(src?.label || edge.source)} ← ${esc(tgt?.label || edge.target)}</p>
        <div class="t-kv" style="margin-top:8px;border:1px solid var(--line)">
          <div><small>جهت رابطه</small><b class="${edge.sign === '+' ? 'up' : edge.sign === '-' ? 'dn' : 'flat'}">${esc(signLabel)}</b></div>
          <div><small>برچسب</small><b>${esc(edge.label)}</b></div>
          ${edge.corrR != null ? `<div><small>ضریب r</small><b>${edge.corrR.toFixed(3)}</b></div><div><small>تعداد جفت</small><b>${edge.corrN || 0}</b></div>` : ''}
        </div>
        <p class="hint" style="margin-top:10px">${esc(edge.mechanism)}</p>
        <div class="formrow" style="margin-top:8px">
          <button data-lg-node="${esc(edge.source)}">تمرکز روی ${esc(src?.short || edge.source)}</button>
          <button data-lg-node="${esc(edge.target)}">تمرکز روی ${esc(tgt?.short || edge.target)}</button>
        </div>
      </div>
    `;
  }
}

export const liveGraphController = new LiveGraphController();

declare global {
  interface Window {
    AlxLiveGraph?: {
      mount: typeof liveGraphController.mount;
      onTabActivated: () => void;
      refreshTheme: () => void;
      syncFromBridge: (force?: boolean) => void;
      setLayout: (name: LiveGraphLayoutName) => void;
      setFilterPatch: typeof liveGraphController.setFilterPatch;
      selectNode: (id: string, shock?: 1 | -1) => void;
      selectEdge: (id: string) => void;
      clearSelection: () => void;
      fit: () => void;
      resize: (refit?: boolean) => void;
      zoomBy: (factor: number) => void;
    };
  }
}

if (typeof window !== 'undefined') {
  window.AlxLiveGraph = {
    mount: (opts) => liveGraphController.mount(opts),
    onTabActivated: () => liveGraphController.onTabActivated(),
    refreshTheme: () => liveGraphController.refreshTheme(),
    syncFromBridge: (force) => liveGraphController.syncFromBridge(force),
    setLayout: (name) => liveGraphController.setLayout(name),
    setFilterPatch: (patch) => liveGraphController.setFilterPatch(patch),
    selectNode: (id, shock) => liveGraphController.selectNode(id, shock),
    selectEdge: (id) => liveGraphController.selectEdge(id),
    clearSelection: () => liveGraphController.clearSelection(),
    fit: () => liveGraphController.fit(),
    resize: (refit) => liveGraphController.resize(refit),
    zoomBy: (f) => liveGraphController.zoomBy(f),
  };
  window.dispatchEvent(new CustomEvent('alx-live-graph-ready'));
}
