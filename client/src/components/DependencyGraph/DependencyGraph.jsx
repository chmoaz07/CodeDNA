import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ReactFlow,
  ReactFlowProvider,
  useNodesState,
  useEdgesState,
  useReactFlow,
  MiniMap,
  Controls,
  Background,
  Handle,
  Position,
  MarkerType,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import dagre from 'dagre';
import {
  Maximize2,
  Search,
  X,
  ArrowRight,
  Focus,
  ArrowRightLeft,
  ArrowUpDown,
  FileCode2,
} from 'lucide-react';
import {
  ARCH_LAYERS,
  ARCH_LAYER_ORDER,
  OVERSIZED_WARNING,
  classifyNodeLayer,
} from '../../constants/designTokens.js';
import './DependencyGraph.css';

const TEST_PATH_RE = /(?:^|\/)(?:__tests__|__mocks__|tests?|specs?|e2e)\//i;
const TEST_FILE_RE = /\.(?:test|spec|e2e)\.(?:js|jsx|ts|tsx|mjs|cjs)$/i;

function isTestFilePath(filePath = '') {
  const norm = String(filePath || '').replace(/\\/g, '/');
  return TEST_PATH_RE.test(norm) || TEST_FILE_RE.test(norm);
}

const NODE_WIDTH = 224;
const NODE_HEIGHT = 68;

function getLayoutedElements(nodes, edges, direction = 'TB') {
  const g = new dagre.graphlib.Graph();
  g.setDefaultEdgeLabel(() => ({}));

  const isLR = direction === 'LR';
  g.setGraph({
    rankdir: direction,
    nodesep: isLR ? 32 : 48,
    ranksep: isLR ? 130 : 90,
    marginx: 24,
    marginy: 24,
  });

  nodes.forEach((node) => {
    g.setNode(node.id, { width: NODE_WIDTH, height: NODE_HEIGHT });
  });

  edges.forEach((edge) => {
    g.setEdge(edge.source, edge.target);
  });

  dagre.layout(g);

  const layoutedNodes = nodes.map((node, idx) => {
    const pos = g.node(node.id);
    const rawX = pos && Number.isFinite(pos.x) ? pos.x - NODE_WIDTH / 2 : (idx % 4) * (NODE_WIDTH + 32);
    const rawY = pos && Number.isFinite(pos.y) ? pos.y - NODE_HEIGHT / 2 : Math.floor(idx / 4) * (NODE_HEIGHT + 32);
    const x = Number.isFinite(rawX) ? Math.round(rawX) : 0;
    const y = Number.isFinite(rawY) ? Math.round(rawY) : 0;

    return {
      ...node,
      width: NODE_WIDTH,
      height: NODE_HEIGHT,
      initialWidth: NODE_WIDTH,
      initialHeight: NODE_HEIGHT,
      targetPosition: isLR ? Position.Left : Position.Top,
      sourcePosition: isLR ? Position.Right : Position.Bottom,
      position: { x, y },
    };
  });

  return { nodes: layoutedNodes, edges };
}

const CustomCodeNode = ({ data, selected }) => {
  const {
    filename,
    dirLabel,
    layerMeta,
    isGod,
    loc,
    inCount,
    outCount,
    dimmed,
    highlighted,
    direction,
  } = data;

  const isLR = direction === 'LR';
  const borderColor = selected
    ? '#6366f1'
    : isGod
    ? OVERSIZED_WARNING.hex
    : highlighted
    ? layerMeta.hex
    : '#27272a';

  return (
    <div
      style={{
        width: NODE_WIDTH,
        height: NODE_HEIGHT,
        borderColor,
      }}
      className={`relative rounded-lg border bg-[#18181b] hover:border-[#3f3f46] transition-colors flex overflow-hidden select-none ${
        dimmed ? 'opacity-25' : 'opacity-100'
      }`}
    >
      {/* Fixed 3px Left Layer Accent Strip */}
      <div
        className="w-[3px] shrink-0 h-full"
        style={{ backgroundColor: layerMeta.hex }}
      />

      <Handle
        type="target"
        position={isLR ? Position.Left : Position.Top}
        className="!w-2 !h-2 !bg-[#52525b] !border-0"
      />

      <div className="flex-1 min-w-0 px-3 py-2 flex flex-col justify-between">
        <div className="flex items-center justify-between gap-1.5">
          <span className="text-xs font-semibold text-[#fafafa] truncate" title={filename}>
            {filename}
          </span>
          {isGod ? (
            <span className="px-1.5 py-0.5 rounded text-[9px] font-semibold uppercase tracking-wide bg-rose-500/15 text-rose-300 border border-rose-500/40 shrink-0">
              Oversized
            </span>
          ) : (
            <span
              className="px-1.5 py-0.5 rounded text-[9px] font-mono text-[#a1a1aa] bg-[#111114] border border-[#27272a] shrink-0"
              title={`${inCount} incoming · ${outCount} outgoing`}
            >
              {inCount + outCount}e
            </span>
          )}
        </div>

        <div className="flex items-center justify-between gap-2 text-[10px] font-mono">
          <span className="text-[#71717a] truncate" title={dirLabel}>
            {dirLabel || 'root'} · {loc || 0}L
          </span>
          <span className="font-medium shrink-0" style={{ color: layerMeta.hex }}>
            {layerMeta.shortLabel}
          </span>
        </div>
      </div>

      <Handle
        type="source"
        position={isLR ? Position.Right : Position.Bottom}
        className="!w-2 !h-2 !bg-[#52525b] !border-0"
      />
    </div>
  );
};

const nodeTypes = {
  customCodeNode: CustomCodeNode,
};

function DependencyGraphInner({
  fileAnalyses = [],
  dependencyGraph = null,
  onNodeClick,
  standalone = false,
  reportId = null,
}) {
  const [nodes, setNodes, onNodesChange] = useNodesState([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState([]);
  const [mounted, setMounted] = useState(false);
  const [containerReady, setContainerReady] = useState(false);
  const containerRef = useRef(null);

  const [layerFilter, setLayerFilter] = useState(null); // null => auto-decide once graph loads
  const [directionOverride, setDirectionOverride] = useState(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedNodeId, setSelectedNodeId] = useState(null);

  const { fitView } = useReactFlow();
  const navigate = useNavigate();

  // Monitor canvas container size safely so MiniMap only mounts with finite dimensions
  useEffect(() => {
    setMounted(true);
    const el = containerRef.current;
    if (!el) return;

    const checkSize = () => {
      const rect = el.getBoundingClientRect();
      setContainerReady(rect.width > 40 && rect.height > 40);
    };
    checkSize();

    let ro;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(checkSize);
      ro.observe(el);
    }
    return () => {
      if (ro) ro.disconnect();
    };
  }, []);

  // Build normalized full graph topology from backend dependencyGraph or fileAnalyses
  const topology = useMemo(() => {
    const faByPath = new Map();
    (fileAnalyses || []).forEach((fa) => {
      const clean = String(fa.filePath || '').replace(/\\/g, '/');
      if (clean && !isTestFilePath(clean)) {
        faByPath.set(clean, fa);
      }
    });

    const nodeMap = new Map();
    if (dependencyGraph?.nodes?.length) {
      dependencyGraph.nodes.forEach((n) => {
        const id = String(n.id || '').replace(/\\/g, '/');
        if (!id || isTestFilePath(id)) return;
        const fa = faByPath.get(id);
        const filename = n.filename || id.split('/').pop();
        const parts = id.split('/');
        const dirLabel = parts.length > 1 ? parts.slice(-2, -1)[0] : 'root';
        const layerKey = classifyNodeLayer(id, fa?.moduleRoles);
        nodeMap.set(id, {
          id,
          filename,
          dirLabel,
          layerKey,
          layerMeta: ARCH_LAYERS[layerKey] || ARCH_LAYERS.utility,
          isGod: Boolean(n.isGod ?? fa?.isGodModule),
          loc: n.loc ?? fa?.linesOfCode ?? 0,
          fa: fa || null,
          incoming: [],
          outgoing: [],
        });
      });
    } else {
      faByPath.forEach((fa, id) => {
        const filename = id.split('/').pop();
        const parts = id.split('/');
        const dirLabel = parts.length > 1 ? parts.slice(-2, -1)[0] : 'root';
        const layerKey = classifyNodeLayer(id, fa?.moduleRoles);
        nodeMap.set(id, {
          id,
          filename,
          dirLabel,
          layerKey,
          layerMeta: ARCH_LAYERS[layerKey] || ARCH_LAYERS.utility,
          isGod: Boolean(fa.isGodModule),
          loc: fa.linesOfCode || 0,
          fa,
          incoming: [],
          outgoing: [],
        });
      });
    }

    const rawEdges = [];
    const seenEdges = new Set();

    if (dependencyGraph?.edges?.length) {
      dependencyGraph.edges.forEach((e) => {
        const src = String(e.source || '').replace(/\\/g, '/');
        const tgt = String(e.target || '').replace(/\\/g, '/');
        if (!nodeMap.has(src) || !nodeMap.has(tgt) || src === tgt) return;
        const key = `${src}->${tgt}`;
        if (seenEdges.has(key)) return;
        seenEdges.add(key);
        rawEdges.push({ source: src, target: tgt });
      });
    } else {
      const nodesArr = Array.from(nodeMap.values());
      faByPath.forEach((fa, src) => {
        (fa.imports || []).forEach((imp) => {
          const impBase = String(imp).toLowerCase().split('/').pop().replace(/\.(js|jsx|ts|tsx)$/, '');
          const match = nodesArr.find(
            (cand) => cand.filename.toLowerCase().replace(/\.(js|jsx|ts|tsx)$/, '') === impBase
          );
          if (match && match.id !== src) {
            const key = `${src}->${match.id}`;
            if (!seenEdges.has(key)) {
              seenEdges.add(key);
              rawEdges.push({ source: src, target: match.id });
            }
          }
        });
      });
    }

    rawEdges.forEach(({ source, target }) => {
      nodeMap.get(source)?.outgoing.push(target);
      nodeMap.get(target)?.incoming.push(source);
    });

    const allNodes = Array.from(nodeMap.values());
    const connectedCount = allNodes.filter((n) => n.incoming.length + n.outgoing.length > 0).length;
    const backendCount = allNodes.filter((n) => n.layerMeta.tier === 'backend').length;
    const frontendCount = allNodes.filter((n) => n.layerMeta.tier === 'frontend').length;

    return {
      nodeMap,
      allNodes,
      rawEdges,
      counts: {
        all: allNodes.length,
        connected: connectedCount,
        backend: backendCount,
        frontend: frontendCount,
      },
    };
  }, [fileAnalyses, dependencyGraph]);

  // Auto-select smart default filter on large graphs (>35 nodes with connected core)
  const effectiveFilter = useMemo(() => {
    if (layerFilter !== null) return layerFilter;
    if (topology.counts.all > 35 && topology.counts.connected > 0 && topology.counts.connected < topology.counts.all) {
      return 'connected';
    }
    return 'all';
  }, [layerFilter, topology]);

  const filteredData = useMemo(() => {
    const visibleNodes = topology.allNodes.filter((n) => {
      if (effectiveFilter === 'connected') return n.incoming.length + n.outgoing.length > 0;
      if (effectiveFilter === 'backend') return n.layerMeta.tier === 'backend';
      if (effectiveFilter === 'frontend') return n.layerMeta.tier === 'frontend';
      return true;
    });
    const visibleIds = new Set(visibleNodes.map((n) => n.id));
    const visibleEdges = topology.rawEdges.filter((e) => visibleIds.has(e.source) && visibleIds.has(e.target));
    return { visibleNodes, visibleEdges };
  }, [topology, effectiveFilter]);

  const effectiveDirection = useMemo(() => {
    if (directionOverride) return directionOverride;
    return filteredData.visibleNodes.length > 16 ? 'LR' : 'TB';
  }, [directionOverride, filteredData.visibleNodes.length]);

  const selectedNodeMeta = selectedNodeId ? topology.nodeMap.get(selectedNodeId) || null : null;

  // 1. Apply Dagre geometry layout ONLY when visible topology or direction changes (preserves user-dragged positions during search/select)
  useEffect(() => {
    const { visibleNodes, visibleEdges } = filteredData;
    if (visibleNodes.length === 0) {
      setNodes([]);
      setEdges([]);
      return;
    }

    const rfNodes = visibleNodes.map((n) => ({
      id: n.id,
      type: 'customCodeNode',
      width: NODE_WIDTH,
      height: NODE_HEIGHT,
      initialWidth: NODE_WIDTH,
      initialHeight: NODE_HEIGHT,
      selected: false,
      data: {
        filename: n.filename,
        dirLabel: n.dirLabel,
        layerMeta: n.layerMeta,
        layerColor: n.isGod ? OVERSIZED_WARNING.hex : n.layerMeta.hex,
        isGod: n.isGod,
        loc: n.loc,
        inCount: n.incoming.length,
        outCount: n.outgoing.length,
        dimmed: false,
        highlighted: false,
        direction: effectiveDirection,
        fa: n.fa,
      },
      position: { x: 0, y: 0 },
    }));

    const rfEdges = visibleEdges.map((e, idx) => {
      const sNode = topology.nodeMap.get(e.source);
      const tNode = topology.nodeMap.get(e.target);
      const isGodEdge = Boolean(sNode?.isGod || tNode?.isGod);
      const stroke = isGodEdge ? OVERSIZED_WARNING.hex : '#52525b';
      const opacity = isGodEdge ? 0.75 : 0.45;
      const strokeWidth = isGodEdge ? 1.8 : 1.2;

      return {
        id: `e-${e.source}-${e.target}-${idx}`,
        source: e.source,
        target: e.target,
        type: 'smoothstep',
        animated: false,
        style: { stroke, strokeWidth, opacity },
        markerEnd: { type: MarkerType.ArrowClosed, color: stroke, width: 14, height: 14 },
      };
    });

    const { nodes: layoutedNodes, edges: layoutedEdges } = getLayoutedElements(
      rfNodes,
      rfEdges,
      effectiveDirection
    );
    setNodes(layoutedNodes);
    setEdges(layoutedEdges);
  }, [filteredData, effectiveDirection, topology.nodeMap, setNodes, setEdges]);

  // 2. Apply search & selection dimming/highlighting cleanly WITHOUT re-running Dagre layout
  useEffect(() => {
    const { visibleNodes } = filteredData;
    const q = searchTerm.trim().toLowerCase();
    const matchedIds = new Set();
    if (q) {
      visibleNodes.forEach((n) => {
        if (n.filename.toLowerCase().includes(q) || n.id.toLowerCase().includes(q)) {
          matchedIds.add(n.id);
        }
      });
    }

    const activeNeighbors = new Set();
    if (selectedNodeMeta) {
      activeNeighbors.add(selectedNodeMeta.id);
      selectedNodeMeta.incoming.forEach((id) => activeNeighbors.add(id));
      selectedNodeMeta.outgoing.forEach((id) => activeNeighbors.add(id));
    }

    setNodes((prev) =>
      prev.map((rfNode) => {
        const matchesSearch = q ? matchedIds.has(rfNode.id) : true;
        const inSelectedSubgraph = selectedNodeMeta ? activeNeighbors.has(rfNode.id) : true;
        const dimmed = Boolean((q && !matchesSearch) || (selectedNodeMeta && !inSelectedSubgraph));
        const highlighted = Boolean((q && matchesSearch) || (selectedNodeMeta && inSelectedSubgraph));
        const isSelected = rfNode.id === selectedNodeId;
        if (
          rfNode.selected === isSelected &&
          rfNode.data?.dimmed === dimmed &&
          rfNode.data?.highlighted === highlighted
        ) {
          return rfNode;
        }
        return {
          ...rfNode,
          selected: isSelected,
          data: {
            ...rfNode.data,
            dimmed,
            highlighted,
          },
        };
      })
    );

    setEdges((prev) =>
      prev.map((rfEdge) => {
        const sNode = topology.nodeMap.get(rfEdge.source);
        const tNode = topology.nodeMap.get(rfEdge.target);
        const isGodEdge = Boolean(sNode?.isGod || tNode?.isGod);
        const connectsSelected =
          selectedNodeMeta && (rfEdge.source === selectedNodeMeta.id || rfEdge.target === selectedNodeMeta.id);

        let stroke = isGodEdge ? OVERSIZED_WARNING.hex : '#52525b';
        let opacity = isGodEdge ? 0.75 : 0.45;
        let strokeWidth = isGodEdge ? 1.8 : 1.2;

        if (selectedNodeMeta) {
          if (connectsSelected) {
            stroke = '#6366f1';
            opacity = 0.95;
            strokeWidth = 2;
          } else {
            opacity = 0.12;
          }
        }

        return {
          ...rfEdge,
          style: { stroke, strokeWidth, opacity },
          markerEnd: { type: MarkerType.ArrowClosed, color: stroke, width: 14, height: 14 },
        };
      })
    );
  }, [filteredData, searchTerm, selectedNodeId, selectedNodeMeta, topology.nodeMap, setNodes, setEdges]);

  // Smooth fitView when topology structure / filter / direction changes
  useEffect(() => {
    if (!nodes.length) return;
    const t = setTimeout(() => {
      try {
        fitView({ padding: 0.16, duration: 300 });
      } catch {
        // Guard against unmounted flow
      }
    }, 60);
    return () => clearTimeout(t);
  }, [effectiveFilter, effectiveDirection, nodes.length, fitView]);

  // Pan to matching nodes when searching
  useEffect(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q || !nodes.length) return;
    const matched = nodes.filter(
      (n) => n.data?.filename?.toLowerCase().includes(q) || n.id.toLowerCase().includes(q)
    );
    if (!matched.length) return;
    const t = setTimeout(() => {
      try {
        fitView({ nodes: matched.slice(0, 6), padding: 0.4, duration: 350 });
      } catch {
        // Safe guard
      }
    }, 200);
    return () => clearTimeout(t);
  }, [searchTerm, nodes, fitView]);

  // Listen to global Escape & Fit shortcuts from DashboardLayout
  useEffect(() => {
    const onEsc = () => setSelectedNodeId(null);
    const onFit = () => {
      try {
        fitView({ padding: 0.16, duration: 300 });
      } catch {
        // Safe guard
      }
    };
    window.addEventListener('app:escape', onEsc);
    window.addEventListener('app:fit-bounds', onFit);
    return () => {
      window.removeEventListener('app:escape', onEsc);
      window.removeEventListener('app:fit-bounds', onFit);
    };
  }, [fitView]);

  const handleNodeClickInternal = useCallback(
    (_event, node) => {
      setSelectedNodeId((prev) => (prev === node.id ? null : node.id));
      if (onNodeClick && node.data?.fa) {
        onNodeClick(node.data.fa);
      }
    },
    [onNodeClick]
  );

  const focusModuleById = useCallback(
    (targetId) => {
      setSelectedNodeId(targetId);
      const targetNode = nodes.find((n) => n.id === targetId);
      if (targetNode) {
        try {
          fitView({ nodes: [targetNode], padding: 0.45, duration: 320 });
        } catch {
          // Safe fallback if filtered out
        }
      } else {
        setLayerFilter('all');
      }
    },
    [nodes, fitView]
  );

  const canRenderMiniMap =
    standalone &&
    mounted &&
    containerReady &&
    nodes.length > 0 &&
    nodes.every(
      (n) =>
        Number.isFinite(n.position?.x) &&
        Number.isFinite(n.position?.y) &&
        Number.isFinite(n.width) &&
        Number.isFinite(n.height)
    );

  const filterButtons = [
    { key: 'all', label: `All (${topology.counts.all})` },
    { key: 'connected', label: `Core Connected (${topology.counts.connected})` },
    { key: 'backend', label: `Backend (${topology.counts.backend})` },
    { key: 'frontend', label: `Frontend (${topology.counts.frontend})` },
  ];

  return (
    <div
      className={`bg-[#18181b] border border-[#27272a] rounded-xl flex flex-col relative w-full min-w-0 overflow-hidden ${
        standalone ? 'flex-1 h-full min-h-[580px]' : 'h-[560px]'
      }`}
    >
      {/* Top Enterprise Control Toolbar */}
      <div className="px-4 py-3 border-b border-[#27272a] bg-[#111114] flex flex-wrap items-center justify-between gap-2.5 shrink-0">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          {!standalone && (
            <div className="mr-2">
              <h3 className="text-xs font-semibold text-[#fafafa]">Architectural Dependency Map</h3>
              <p className="text-[11px] text-[#71717a]">
                Click any module node to inspect edges &amp; jump to source.
              </p>
            </div>
          )}

          {/* Layer Filter Pills */}
          <div className="flex flex-wrap items-center gap-1 bg-[#09090b] p-1 rounded-lg border border-[#27272a]">
            {filterButtons.map((btn) => {
              const active = effectiveFilter === btn.key;
              return (
                <button
                  key={btn.key}
                  type="button"
                  onClick={() => setLayerFilter(btn.key)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-[#6366f1] text-white'
                      : 'text-[#a1a1aa] hover:text-[#fafafa] hover:bg-[#18181b]'
                  }`}
                >
                  {btn.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Search, Layout Direction & Actions */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#71717a] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Filter / focus module..."
              aria-label="Filter or focus module"
              className="pl-8 pr-7 py-1.5 rounded-lg bg-[#09090b] border border-[#27272a] focus:border-[#6366f1] focus:outline-none text-xs text-[#fafafa] placeholder:text-[#71717a] w-44 sm:w-52"
            />
            {searchTerm && (
              <button
                type="button"
                onClick={() => setSearchTerm('')}
                aria-label="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-[#71717a] hover:text-[#fafafa]"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => setDirectionOverride(effectiveDirection === 'LR' ? 'TB' : 'LR')}
            className="px-2.5 py-1.5 rounded-lg bg-[#09090b] border border-[#27272a] hover:border-[#3f3f46] text-xs font-medium text-[#a1a1aa] hover:text-[#fafafa] inline-flex items-center gap-1.5 transition-colors"
            title="Switch layout direction"
          >
            {effectiveDirection === 'LR' ? (
              <>
                <ArrowRightLeft className="w-3.5 h-3.5 text-[#6366f1]" /> LR
              </>
            ) : (
              <>
                <ArrowUpDown className="w-3.5 h-3.5 text-[#6366f1]" /> TB
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => fitView({ padding: 0.16, duration: 300 })}
            className="px-2.5 py-1.5 rounded-lg bg-[#09090b] border border-[#27272a] hover:border-[#3f3f46] text-xs font-medium text-[#a1a1aa] hover:text-[#fafafa] inline-flex items-center gap-1.5 transition-colors"
            title="Fit graph in view"
          >
            <Focus className="w-3.5 h-3.5" /> Fit
          </button>

          {!standalone && reportId && (
            <button
              type="button"
              onClick={() => navigate(`/map?reportId=${reportId}`)}
              className="px-3 py-1.5 rounded-lg bg-[#6366f1] hover:bg-[#4f46e5] text-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors"
            >
              <Maximize2 className="w-3.5 h-3.5" /> Fullscreen
            </button>
          )}
        </div>
      </div>

      {/* Main Graph Viewport + Optional Node Slide-Over Inspector */}
      <div
        ref={containerRef}
        className="flex-1 w-full relative min-w-0 min-h-0 bg-[#09090b] overflow-hidden"
      >
        {filteredData.visibleNodes.length === 0 ? (
          <div className="w-full h-full flex flex-col items-center justify-center text-center p-6 text-xs text-[#71717a] gap-2">
            <p className="text-sm font-medium text-[#a1a1aa]">No modules match this filter</p>
            <button
              type="button"
              onClick={() => {
                setLayerFilter('all');
                setSearchTerm('');
              }}
              className="px-3 py-1.5 rounded-lg bg-[#18181b] border border-[#27272a] text-[#fafafa] text-xs font-medium hover:border-[#3f3f46]"
            >
              Show All Modules
            </button>
          </div>
        ) : (
          <ReactFlow
            nodes={nodes}
            edges={edges}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onNodeClick={handleNodeClickInternal}
            onPaneClick={() => setSelectedNodeId(null)}
            nodeTypes={nodeTypes}
            fitView={true}
            fitViewOptions={{ padding: 0.16, duration: 300 }}
            panOnDrag={true}
            panOnScroll={false}
            zoomOnScroll={true}
            zoomOnPinch={true}
            zoomOnDoubleClick={true}
            minZoom={0.12}
            maxZoom={2.5}
            proOptions={{ hideAttribution: true }}
            className="dependency-react-flow"
          >
            <Background variant="dots" gap={24} size={1} color="#27272a" />
            <Controls showInteractive={false} />
            {canRenderMiniMap && !selectedNodeMeta && (
              <MiniMap
                position="bottom-right"
                maskColor="rgba(9, 9, 11, 0.72)"
                nodeColor={(n) => n.data?.layerColor || '#71717a'}
                className="!bg-[#111114] !border !border-[#27272a] !rounded-lg"
              />
            )}
          </ReactFlow>
        )}

        {/* Click-Node Docked Slide-Over Inspector */}
        {selectedNodeMeta && (
          <aside
            aria-label="Selected module inspector"
            className="absolute top-3 right-3 bottom-3 w-72 sm:w-80 bg-[#18181b]/95 backdrop-blur border border-[#27272a] rounded-xl p-4 z-30 flex flex-col gap-3 overflow-y-auto"
          >
            <div className="flex items-start justify-between gap-2 pb-3 border-b border-[#27272a]">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <FileCode2
                    className="w-4 h-4 shrink-0"
                    style={{ color: selectedNodeMeta.layerMeta.hex }}
                  />
                  <h4 className="text-sm font-semibold text-[#fafafa] truncate">
                    {selectedNodeMeta.filename}
                  </h4>
                </div>
                <p className="text-[11px] font-mono text-[#71717a] break-all mt-1">
                  {selectedNodeMeta.id}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedNodeId(null)}
                aria-label="Close node inspector"
                className="p-1 rounded-md text-[#71717a] hover:text-[#fafafa] hover:bg-[#111114]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              <span
                className={`px-2 py-0.5 rounded font-medium border ${selectedNodeMeta.layerMeta.bgClass} ${selectedNodeMeta.layerMeta.textClass} ${selectedNodeMeta.layerMeta.borderClass}`}
              >
                {selectedNodeMeta.layerMeta.label}
              </span>
              <span className="px-2 py-0.5 rounded bg-[#111114] border border-[#27272a] text-[#a1a1aa] font-mono">
                {selectedNodeMeta.loc} LOC
              </span>
              {selectedNodeMeta.isGod && (
                <span className="px-2 py-0.5 rounded bg-rose-500/15 border border-rose-500/40 text-rose-300 font-medium">
                  Oversized Module
                </span>
              )}
            </div>

            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[#71717a]">
                Imported By ({selectedNodeMeta.incoming.length})
              </div>
              {selectedNodeMeta.incoming.length === 0 ? (
                <p className="text-xs text-[#71717a]">Entry point or no inbound local imports.</p>
              ) : (
                <div className="flex flex-col gap-1 max-h-32 overflow-y-auto">
                  {selectedNodeMeta.incoming.map((incId) => (
                    <button
                      key={incId}
                      type="button"
                      onClick={() => focusModuleById(incId)}
                      className="text-left px-2 py-1 rounded bg-[#111114] border border-[#27272a] hover:border-[#6366f1] text-[11px] font-mono text-[#a1a1aa] hover:text-[#fafafa] truncate"
                      title={incId}
                    >
                      {incId}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[#71717a]">
                Imports ({selectedNodeMeta.outgoing.length})
              </div>
              {selectedNodeMeta.outgoing.length === 0 ? (
                <p className="text-xs text-[#71717a]">Leaf module (no local project imports).</p>
              ) : (
                <div className="flex flex-col gap-1 max-h-32 overflow-y-auto">
                  {selectedNodeMeta.outgoing.map((outId) => (
                    <button
                      key={outId}
                      type="button"
                      onClick={() => focusModuleById(outId)}
                      className="text-left px-2 py-1 rounded bg-[#111114] border border-[#27272a] hover:border-[#6366f1] text-[11px] font-mono text-[#a1a1aa] hover:text-[#fafafa] truncate"
                      title={outId}
                    >
                      {outId}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {reportId && (
              <div className="mt-auto pt-3 border-t border-[#27272a]">
                <button
                  type="button"
                  onClick={() =>
                    navigate(
                      `/dashboard?reportId=${reportId}&tab=health&file=${encodeURIComponent(selectedNodeMeta.id)}`
                    )
                  }
                  className="w-full px-3 py-2 rounded-lg bg-[#6366f1] hover:bg-[#4f46e5] text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors"
                >
                  Inspect Code in Dashboard <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </aside>
        )}
      </div>

      {/* Zero-Duplication 6-Color Legend Bar */}
      <div className="px-4 py-2 border-t border-[#27272a] bg-[#111114] flex flex-wrap items-center justify-between gap-3 text-[11px] shrink-0">
        <div className="flex flex-wrap items-center gap-3.5">
          {ARCH_LAYER_ORDER.map((key) => {
            const meta = ARCH_LAYERS[key];
            return (
              <span key={key} className="inline-flex items-center gap-1.5 text-[#a1a1aa]">
                <span
                  className="w-2.5 h-2.5 rounded-sm shrink-0"
                  style={{ backgroundColor: meta.hex }}
                />
                {meta.label}
              </span>
            );
          })}
          <span className="inline-flex items-center gap-1.5 text-rose-300">
            <span
              className="w-2.5 h-2.5 rounded-sm shrink-0"
              style={{ backgroundColor: OVERSIZED_WARNING.hex }}
            />
            Oversized
          </span>
        </div>
        <span className="text-[11px] font-mono text-[#71717a]">
          {filteredData.visibleNodes.length} modules · {filteredData.visibleEdges.length} edges
        </span>
      </div>
    </div>
  );
}

export default function DependencyGraph(props) {
  return (
    <ReactFlowProvider>
      <DependencyGraphInner {...props} />
    </ReactFlowProvider>
  );
}
