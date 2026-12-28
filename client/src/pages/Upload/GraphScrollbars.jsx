import { useReactFlow, useStore, useViewport } from '@xyflow/react'

const width = state => state.width
const height = state => state.height
const clamp = (value, min, max) => Math.min(max, Math.max(min, value))

function Scrollbar({ axis, size, start, end, offset, zoom, onScroll }) {
  // The camera translates in the opposite direction to a scrollbar's thumb.
  const content = (end - start) * zoom
  const travel = content - size
  const enabled = size > 0 && travel > 1
  const origin = -start * zoom
  const value = enabled ? clamp((origin - offset) / travel * 100, 0, 100) : 0

  return <input
    type="range"
    className={'viz-scrollbar viz-scrollbar-' + axis}
    aria-label={axis === 'x' ? 'Scroll graph horizontally' : 'Scroll graph vertically'}
    aria-orientation={axis === 'x' ? 'horizontal' : 'vertical'}
    min={0}
    max={100}
    value={value}
    disabled={!enabled}
    style={{'--thumb-size': enabled ? size / content * 100 + '%' : '100%'}}
    onChange={event => onScroll(origin - Number(event.target.value) / 100 * travel)}
  />
}

export default function GraphScrollbars({ extent }) {
  const viewport = useViewport()
  const { setViewport } = useReactFlow()
  const canvasWidth = useStore(width)
  const canvasHeight = useStore(height)
  const [[left, top], [right, bottom]] = extent

  return <>
    <Scrollbar axis="x" size={canvasWidth} start={left} end={right} offset={viewport.x} zoom={viewport.zoom}
      onScroll={x => setViewport({...viewport, x})}/>
    <Scrollbar axis="y" size={canvasHeight} start={top} end={bottom} offset={viewport.y} zoom={viewport.zoom}
      onScroll={y => setViewport({...viewport, y})}/>
  </>
}
